"""Smoke test of the finished image with the hardening from docker-compose.yml.

NGPRE_IMAGE=ngpre-irc-client pytest tests/test_image.py
"""
import os
import re
import shlex
import ssl
import subprocess
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest
import yaml
from test_e2e import NET_SECRET, App, Peer, free_port, wait_port

from ngpre_gateway.crypto import ensure_certificate

IMAGE = os.environ.get("NGPRE_IMAGE")
pytestmark = pytest.mark.skipif(not IMAGE, reason="NGPRE_IMAGE is not set")


def docker(*args, check=True):
    return subprocess.run(["docker", *args], capture_output=True, text=True, check=check)


COMPOSE = ["--init", "--user", "1000:1000", "--read-only", "--tmpfs", "/tmp", "--cap-drop", "ALL",
           "--security-opt", "no-new-privileges:true"]


def unraid():
    """The options Unraid passes on from the template."""
    root = ET.parse(Path(__file__).parent.parent / "unraid/ngpre-irc.xml").getroot()
    env = [f"{c.get('Target')}={c.text or ''}" for c in root.iter("Config") if c.get("Type") == "Variable"]
    return shlex.split(root.findtext("ExtraParams")) + [a for e in env for a in ("-e", e)]


@pytest.mark.parametrize("options, owner", [(COMPOSE, 1000), (unraid(), 99)], ids=["compose", "unraid"])
def test_image(tmp_path, options, owner):
    irc, plain, port, web = free_port(), free_port(), free_port(), free_port()
    ensure_certificate(tmp_path / "irc.pem", tmp_path / "irc.key", ["localhost"])
    (tmp_path / "ngircd.conf").write_text(
        f"[Global]\nName=irc.test.local\nInfo=Test\nPassword={NET_SECRET}\nListen=127.0.0.1\nPorts={plain}\n"
        f"MotdPhrase=hi\n[Options]\nIdent=no\nPAM=no\nDNS=no\n"
        f"[SSL]\nCertFile={tmp_path}/irc.pem\nKeyFile={tmp_path}/irc.key\nPorts={irc}\n")
    for name in ("config", "data", "keys"):
        (tmp_path / name).mkdir()
    (tmp_path / "data/addons").mkdir()
    (tmp_path / "data/addons/hi.py").write_text(
        "import zoitechat\n__module_name__='hi'\n__module_version__='1'\n__module_description__='t'\n"
        "zoitechat.prnt('python laeuft')\n")
    (tmp_path / "data/addons/hi.lua").write_text("zoitechat.register('luahi','1','t')\nprint('lua laeuft')\n")
    (tmp_path / "config/gateway.yaml").write_text(f"listen: {{host: 127.0.0.1, port: {port}}}\nweb: {{port: {web}}}\n")
    (tmp_path / "config/client.yaml").write_text(yaml.safe_dump({"identity": {"nick": "tester"}, "networks": [{
        "name": "Test", "servers": [f"localhost:+{irc}"], "channels": ["#lobby"], "autoconnect": True,
        "login": "pass", "password": NET_SECRET, "allow_invalid_cert": True}]}))
    before = "0:0" if owner == 99 else "1000:1000"       # Unraid creates the folders as root
    subprocess.run(["chown", "-R", before, *(str(tmp_path / n) for n in ("config", "data", "keys"))], check=True)
    ircd = subprocess.Popen(["ngircd", "-n", "-f", str(tmp_path / "ngircd.conf")], stdout=subprocess.DEVNULL)
    name = f"ngpre-test-{port}"
    try:
        wait_port(irc)
        docker("run", "-d", "--name", name, "--network", "host", *options, "-e", "NGPRE_WEB=1",
               *(a for n in ("config", "data", "keys") for a in ("-v", f"{tmp_path / n}:/{n}")), IMAGE)
        wait_port(port)
        wait_port(web)
        tls = ssl.create_default_context(cadata=ssl.get_server_certificate(("127.0.0.1", web)))
        page = urllib.request.urlopen(f"https://localhost:{web}/", context=tls).read()
        assert b"/web/bridge.js" in page
        time.sleep(1)
        password = re.search(r"Passwort für die App: (\S+)", docker("logs", name).stdout)[1]
        app = App(port, password=password)
        assert app.hello["ev"] == "auth.ok"
        if not any(b["name"] == "#lobby" for b in app.state["open"]):
            app.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "#lobby")
        found = app.ask("search", text="laeuft")["lines"]
        assert {"python laeuft", "lua laeuft"} <= {ln["text"] for ln in found}
        peer = Peer(irc, tmp_path / "irc.pem", "peer")
        peer.send("JOIN #lobby")
        peer.until(" 366 ")
        app.ask("input", buffer=app.buffer("#lobby"), text="/setkey #lobby cbc:schluessel")
        app.ask("input", buffer=app.buffer("#lobby"), text="aus dem container")
        assert "+OK *" in peer.until("PRIVMSG #lobby")
        assert docker("exec", name, "python3", "-m", "ngpre_gateway", "health", check=False).returncode == 0
        status = docker("exec", name, "sh", "-c", "cat /proc/[0-9]*/status", check=False).stdout
        assert f"Uid:\t{owner}\t{owner}\t{owner}\t{owner}" in status
        docker("exec", "-i", name, "sh", "-c", "echo neues-passwort-123 | python3 -m ngpre_gateway passwd")
        files = [p for n in ("config", "data", "keys") for p in (tmp_path / n, *(tmp_path / n).rglob("*"))]
        assert {p.lstat().st_uid for p in files} == {owner}
        start = time.time()
        docker("stop", "-t", "20", name)
        assert time.time() - start < 12
        assert docker("inspect", "-f", "{{.State.ExitCode}}", name).stdout.strip() == "0"
    finally:
        print(docker("logs", name, check=False))
        docker("rm", "-f", name, check=False)
        ircd.terminate()
