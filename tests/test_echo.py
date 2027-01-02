"""Two clients on a server with echo-message: nothing twice, and FiSH with key exchange."""
import base64
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest
import yaml
from echo_ircd import EchoIrcd
from test_e2e import PASSWORD, App, free_port, wait_port

from ngpre_gateway.crypto import ensure_certificate


@pytest.fixture(scope="module")
def pair(tmp_path_factory):
    top = tmp_path_factory.mktemp("echo")
    ensure_certificate(top / "irc.pem", top / "irc.key", ["localhost"])
    irc = free_port()
    ircd, apps, procs = EchoIrcd(irc, top / "irc.pem", top / "irc.key"), [], []
    for nick in ("anna", "bernd"):
        d, port = top / nick, free_port()
        (d / "config").mkdir(parents=True)
        (d / "config/gateway.yaml").write_text(f"listen: {{host: 127.0.0.1, port: {port}}}\n")
        (d / "config/client.yaml").write_text(yaml.safe_dump({"identity": {"nick": nick}, "networks": [
            {"name": "Echo", "servers": [f"localhost:+{irc}"], "channels": ["#lobby"], "autoconnect": True}]}))
        env = {**os.environ, "NGPRE_CONFIG": str(d / "config"), "NGPRE_DATA": str(d / "data"), "NGPRE_KEYS": str(d / "keys"),
               "NGPRE_PASSWORD": PASSWORD, "SSL_CERT_FILE": str(top / "irc.pem"),
               "PYTHONPATH": str(Path(__file__).resolve().parent.parent / "gateway")}
        def start(env=env, log=d / "log", port=port):
            procs.append(subprocess.Popen([sys.executable, "-m", "ngpre_gateway"], env=env,
                                          stdout=log.open("a"), stderr=subprocess.STDOUT))
            wait_port(port)
            return procs[-1]
        proc = start()
        app = App(port, password=PASSWORD)
        app.port, app.proc, app.start = port, proc, start
        assert "NGpre-IRC-Server 0.6.3 startet" in (d / "log").read_text().splitlines()[0]
        if not any(b["name"] == "#lobby" for b in app.state["open"]):
            app.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "#lobby")
        apps.append(app)
    time.sleep(1)
    yield (*apps, ircd)
    for p in procs:
        p.terminate()
        p.wait(15)
    ircd.close()


def texts(app, buffer, seconds=1.5):
    """Everything in this window after a short rest."""
    time.sleep(seconds)
    return [ln["text"] for ln in app.ask("history", buffer=buffer, limit=500)["lines"]]


def test_nothing_appears_twice(pair):
    anna, bernd, _ = pair
    lobby = anna.buffer("#lobby")
    anna.ask("input", buffer=lobby, text="hallo zusammen")
    anna.ask("input", buffer=lobby, text="/notice bernd psst")
    for app in (anna, bernd):
        assert sum("hallo zusammen" in t for t in texts(app, app.buffer("#lobby"))) == 1
    every = [t for a in (anna,) for b in a.state["open"] + [e for e in a.seen if e["ev"] == "buffer.open"]
             for t in texts(a, b["buffer"], 0)]
    assert sum("psst" in t for t in set(every)) == 1


def test_counter_per_window_is_kept(pair):
    anna, _, _ = pair
    lobby = anna.buffer("#lobby")
    for on in (True, False, None):
        assert anna.ask("counter", buffer=lobby, on=on)["ok"]
        assert [e["on"] for e in anna.seen if e["ev"] == "counter"][-1] is on
    assert not anna.ask("counter", buffer=lobby, on="ja")["ok"]


def test_lines_name_their_kind(pair):
    anna, bernd, _ = pair
    lobby = anna.buffer("#lobby")
    bernd.ask("input", buffer=bernd.buffer("#lobby"), text="sorte eins")
    bernd.ask("input", buffer=bernd.buffer("#lobby"), text="/notice #lobby sorte zwei")
    bernd.ask("input", buffer=bernd.buffer("#lobby"), text="/me sorte drei")
    anna.ask("input", buffer=lobby, text="sorte vier")
    anna.line("sorte drei")
    kinds = {ln["text"].split("sorte ")[1].strip("\x0f"): ln["kind"] for ln in anna.ask("history", buffer=lobby, limit=50)["lines"]
             if "sorte " in ln["text"]}
    assert kinds == {"eins": "say", "zwei": "announce", "drei": "action", "vier": "own"}


def test_key_exchange_and_encrypted_query(pair):
    anna, bernd, ircd = pair
    anna.ask("input", buffer=anna.buffer("#lobby"), text="/query bernd")
    anna.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "bernd")
    anna.ask("input", buffer=anna.buffer("bernd"), text="/keyx bernd")
    # bernd has no window for anna yet: it must open, so that the exchange is seen
    bernd.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "anna")
    bernd.line("Stored new key for anna")
    anna.line("Stored new key for bernd")
    anna.ask("input", buffer=anna.buffer("bernd"), text="geheim eins")
    bernd.line("geheim eins")
    bernd.ask("input", buffer=bernd.buffer("anna"), text="geheim zwei")
    anna.line("geheim zwei")
    for app, other in ((anna, "bernd"), (bernd, "anna")):
        seen = texts(app, app.buffer(other))
        assert [sum(w in t for t in seen) for w in ("geheim eins", "geheim zwei")] == [1, 1], seen
        assert not any("\ufffd" in t or "+OK" in t for t in seen), seen
        assert sum("Received public key" in t for t in seen) == (app is bernd)
    wire = [line for _, line in ircd.log if "PRIVMSG" in line and "+OK" in line]
    assert len(wire) == 2 and not any("geheim" in w for w in wire)


def test_user_list_modes_lag_name_and_modules(pair):
    anna, _, _ = pair
    lobby = anna.buffer("#lobby")
    users = {u["nick"]: u["prefix"] for u in anna.ask("users", buffer=lobby)["users"]}
    assert users == {"anna": "@", "bernd": ""}
    anna.ask("input", buffer=lobby, text="/sysinfo client")
    assert "NGpre-IRC-Client 0.6.3" in anna.line("Client")["text"]
    anna.ask("input", buffer=lobby, text="/setkey #extra cbc:geheim")
    anna.line("Stored key for #extra")
    state = anna.ask("modules")
    assert {"FiSHLiM", "Sysinfo"} <= {m["name"] for m in state["modules"]}
    assert {"target": "#extra", "mode": "CBC"} in state["fish"] and "geheim" not in json.dumps(state)


def test_modules_unload_upload_and_sysinfo(pair):
    anna, _, _ = pair
    lobby = anna.buffer("#lobby")
    run = lambda text: anna.ask("input", buffer=lobby, text=text)
    def until(check):
        for _ in range(40):
            state = anna.ask("modules")
            if check({m["file"] for m in state["modules"]}, state):
                return state
            time.sleep(0.1)
        raise AssertionError(state)
    for name in ("checksum.so", "sysinfo.so", "fishlim.so", "lua.so", "python.so"):
        run(f"/unload {name}")
        path, = until(lambda on, st: name not in on and len(st["builtin"]) == 1)["builtin"]
        run(f"/load {path}")
        until(lambda on, st: name in on and not st["builtin"])
        run(f"/reload {name}")
        until(lambda on, st: name in on)
    script = {"name": "neu.py", "text": "import hexchat\n__module_name__='Neu'\n__module_version__='1'\n__module_description__='x'\n"}
    assert not anna.ask("addon.add", **script).get("exists")
    assert anna.ask("addon.add", **script)["exists"]
    run("/load neu.py")
    until(lambda on, st: "neu.py" in on)
    for bad in ("../x.py", "x.so", "a b.py"):
        assert not anna.ask("addon.add", name=bad, text="")["ok"]
    info = anna.ask("sysinfo")["info"]
    assert info["cpu"]["threads"] and info["mem"]["total"] > info["mem"]["used"] > 0 and info["uptime"]


def test_package_scripts_run_without_a_load_command(pair):
    anna, _, _ = pair
    lobby = anna.buffer("#lobby")
    script = ("import zoitechat\n__module_name__='paket'\n__module_version__='1'\n__module_description__='t'\n"
              "zoitechat.hook_command('PAKETTEST', lambda *a: zoitechat.prnt('antwort VERSION') or zoitechat.EAT_ALL)\n")
    for version in ("eins", "zwei"):        # the second time the running script is replaced
        anna.ask("pack.add", menus={}, addons={"paket.py": script.replace("VERSION", version)})
        end = time.time() + 10
        while not any(f"antwort {version}" in t for t in texts(anna, lobby, 0)):
            assert time.time() < end, "script is not running"
            anna.ask("input", buffer=lobby, text="/pakettest")
            time.sleep(.3)
    anna.ask("input", buffer=lobby, text="/unload checksum.so")
    server = next(b["buffer"] for b in anna.state["open"] + [e for e in anna.seen if e["ev"] == "buffer.open"] if (b["kind"], b["network"]) == ("server", "Echo"))
    where = [sum("Checksum plugin unloaded" in t for t in texts(anna, b)) for b in (lobby, server)]
    assert where[0] == 0 and where[1] > 0                        # status goes to the server window


def test_restart_is_quiet_and_keeps_fish(pair):
    anna, bernd, ircd = pair
    for app in (anna, bernd):
        app.ask("input", buffer=app.buffer("#lobby"), text="/setkey #lobby cbc:geheim")
    def goodbyes(app):
        windows = {b["buffer"] for b in app.state["open"] + [e for e in app.seen if e["ev"] == "buffer.open"]}
        return sum("plugin unloaded" in t for b in windows for t in texts(app, b, 0))
    before = goodbyes(anna)
    anna.proc.terminate()
    anna.proc.wait(15)
    anna.proc = anna.start()
    again = App(anna.port, password=PASSWORD)
    if not any(b["name"] == "#lobby" for b in again.state["open"]):
        again.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "#lobby")
    time.sleep(2)                 # until anna is back in the channel
    again.ask("input", buffer=again.buffer("#lobby"), text="nach dem neustart")
    bernd.line("nach dem neustart")
    assert "fishlim.so" in {m["file"] for m in again.ask("modules")["modules"]}
    assert not any("nach dem neustart" in line for _, line in ircd.log)
    assert goodbyes(again) == before          # no "FiSHLiM plugin unloaded" from the exit
    for app in (again, bernd):
        app.ask("input", buffer=app.buffer("#lobby"), text="/delkey #lobby")
    anna.__dict__.update(again.__dict__ | {"start": anna.start, "proc": anna.proc, "port": anna.port})


def test_import_from_another_client(pair):
    anna, bernd, ircd = pair
    b64 = lambda text: base64.b64encode(text.encode()).decode()
    files = {"servlist.conf": b64("N=Importiert\nI=anna9\nP=streng\nL=6\nS=irc.test/+6697\nJ=#eins\n"),
             "addon_fishlim.conf": b64("[#lobby]\nkey=importschluessel\nmode=2\n")}
    shown = anna.ask("import.preview", files=files)
    assert shown["ok"] and shown["networks"][0]["password"] and "streng" not in str(shown) and "importschluessel" not in str(shown)
    assert anna.ask("import.apply", files=files, networks=["Importiert"], fish=True)["fish"] == 1
    config = [e for e in anna.seen if e["ev"] == "config"][-1]["config"]["networks"][1]
    assert config["has_password"] and config["channels"] == ["#eins"] and "password" not in config
    bernd.ask("input", buffer=bernd.buffer("#lobby"), text="/setkey #lobby cbc:importschluessel")
    time.sleep(.5)
    anna.ask("input", buffer=anna.buffer("#lobby"), text="mit importiertem schluessel")
    bernd.line("mit importiertem schluessel")
    assert not any("mit importiertem" in line for _, line in ircd.log)
    assert {"target": "#lobby", "mode": "CBC", "exists": True} in anna.ask("import.preview", files=files)["fish"]
    assert not anna.ask("import.preview", files={"a": "b"})["ok"]
    for app in (anna, bernd):
        app.ask("input", buffer=app.buffer("#lobby"), text="/delkey #lobby")
    anna.ask("config.set", networks=anna.state["config"]["networks"][:1])


def test_each_network_disconnects_alone(pair):
    anna, _, _ = pair
    net = anna.state["config"]["networks"][0]
    anna.ask("config.set", networks=[{**net, "old_name": "Echo"}, {**net, "name": "Zwei", "channels": ["#zwei"], "nick": "anna2"}])
    anna.ask("connect", network="Zwei")
    anna.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "#zwei")
    anna.ask("disconnect", network="Echo")
    anna.wait(lambda e: e["ev"] == "server" and e.get("connected") is False)
    anna.ask("input", buffer=anna.buffer("#zwei"), text="bin noch da")
    assert any("bin noch da" in t for t in texts(anna, anna.buffer("#zwei"), 1))
    online = {s["network"]: bool(s.get("connected")) for s in App(anna.port, password=PASSWORD).state["servers"]}
    assert online == {"Echo": False, "Zwei": True}


def test_every_event_of_the_core_has_a_known_kind():
    from ngpre_gateway.kinds import BY_EVENT, KINDS, kind_of
    assert len(BY_EVENT) == sum(len(v) for v in KINDS.values())
    assert [kind_of(e) for e in ("WhoIs End", "DCC Stall", "Irgendwas", None)] == ["info", "error", "server", ""]
