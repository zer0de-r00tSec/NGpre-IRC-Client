"""End to end: real gateway, real headless core, real IRC server (ngircd), all over TLS.

Needs ngircd and a built core; set NGPRE_CORE if it is not in /opt/ngpre/bin.
"""
import json
import os
import socket
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "gateway"))
from ngpre_gateway.crypto import ensure_certificate  # noqa: E402

PASSWORD = "test-passwort-123"
NET_SECRET = "geheimes-netz-passwort"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_port(port: int, seconds: float = 15) -> None:
    end = time.time() + seconds
    while time.time() < end:
        try:
            socket.create_connection(("127.0.0.1", port), 1).close()
            return
        except OSError:
            time.sleep(0.1)
    raise AssertionError(f"port {port} never opened")


class App:
    """What the desktop app will do: TLS, login, JSON lines."""

    def __init__(self, port, **auth):
        ctx = ssl.create_default_context()
        ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
        self.sock = ctx.wrap_socket(socket.create_connection(("127.0.0.1", port), 10))
        self.buf, self.n, self.seen = b"", 0, []
        self.raw({"op": "auth", **auth})
        self.hello = self._next(10)
        self.state = self._next(10) if self.hello and self.hello["ev"] == "auth.ok" else None

    def _next(self, seconds):
        """One event, or None at the end of the connection."""
        end = time.time() + seconds
        while b"\n" not in self.buf:
            self.sock.settimeout(max(0.01, end - time.time()))
            data = self.sock.recv(65536)
            if not data:
                return None
            self.buf += data
        line, self.buf = self.buf.split(b"\n", 1)
        return json.loads(line)

    def raw(self, msg):
        self.sock.sendall(json.dumps(msg).encode() + b"\n")

    def wait(self, test, seconds=15):
        end = time.time() + seconds
        while (left := end - time.time()) > 0:
            try:
                ev = self._next(left)
            except TimeoutError:
                break
            if ev is None:
                raise AssertionError("connection closed")
            self.seen.append(ev)
            if test(ev):
                return ev
        raise AssertionError("event never came; last: " + json.dumps(self.seen[-6:], ensure_ascii=False))

    def ask(self, op, **kw):
        self.n += 1
        self.raw({"op": op, "id": self.n, **kw})
        return self.wait(lambda e: e["ev"] == "reply" and e["re"] == self.n)

    def line(self, text, seconds=15):
        return self.wait(lambda e: e["ev"] == "line" and text in e["text"], seconds)

    def buffer(self, name):
        for b in App_state(self):
            if b["name"] == name:
                return b["buffer"]
        raise AssertionError(name)

    def close(self):
        self.sock.close()


def App_state(app):
    return app.state["open"] + [e for e in app.seen if e["ev"] == "buffer.open"]


class Peer:
    """Another person on the IRC network."""

    def __init__(self, port, ca, nick):
        ctx = ssl.create_default_context(cafile=str(ca))
        self.sock = ctx.wrap_socket(socket.create_connection(("127.0.0.1", port)), server_hostname="localhost")
        self.sock.settimeout(15)
        self.file = self.sock.makefile("rb")
        self.send(f"PASS {NET_SECRET}\r\nNICK {nick}\r\nUSER {nick} 0 * :{nick}")
        self.until(" 001 ")

    def send(self, text):
        self.sock.sendall(text.encode() + b"\r\n")

    def until(self, needle):
        for raw in self.file:
            line = raw.decode().rstrip()
            if line.startswith("PING"):
                self.send("PONG" + line[4:])
            if needle in line:
                return line
        raise AssertionError(needle)


class Env:
    pass


@pytest.fixture(scope="module")
def env(tmp_path_factory):
    e = Env()
    e.dir = tmp_path_factory.mktemp("ngpre")
    e.irc, e.plain, e.port = free_port(), free_port(), free_port()
    ensure_certificate(e.dir / "irc.pem", e.dir / "irc.key", ["localhost"])
    (e.dir / "ngircd.conf").write_text(
        f"[Global]\nName=irc.test.local\nInfo=Test\nPassword={NET_SECRET}\nListen=127.0.0.1\nPorts={e.plain}\nMotdPhrase=hi\n"
        f"[Limits]\nMaxConnectionsIP=0\nMaxJoins=20\n[Options]\nIdent=no\nPAM=no\nDNS=no\n"
        f"[SSL]\nCertFile={e.dir}/irc.pem\nKeyFile={e.dir}/irc.key\nPorts={e.irc}\n")
    e.ircd = subprocess.Popen(["ngircd", "-n", "-f", str(e.dir / "ngircd.conf")],
                              stdout=(e.dir / "ircd.log").open("w"), stderr=subprocess.STDOUT)
    wait_port(e.irc)

    (e.dir / "config").mkdir()
    (e.dir / "config/gateway.yaml").write_text(
        f"listen: {{host: 127.0.0.1, port: {e.port}}}\nauth: {{max_failures: 3, lock_seconds: 2}}\n")
    (e.dir / "config/client.yaml").write_text(yaml.safe_dump({
        "identity": {"nick": "tester"},
        "networks": [{"name": "Test", "servers": [f"localhost:+{e.irc}"], "channels": ["#lobby"],
                      "autoconnect": True, "login": "pass", "password": NET_SECRET}]}))
    addons = e.dir / "data/addons"
    addons.mkdir(parents=True)
    (addons / "hallo.py").write_text(
        "import zoitechat\n__module_name__='hallo'\n__module_version__='1'\n__module_description__='t'\n"
        "def f(w, we, u):\n    zoitechat.prnt('python sagt ' + we[1])\n    return zoitechat.EAT_ALL\n"
        "zoitechat.hook_command('PYHALLO', f)\n"
        "zoitechat.command('menu add \"Werkzeuge/Hallo\" \"pyhallo menue\"')\n")
    (addons / "hallo.lua").write_text(
        "zoitechat.register('luahallo','1','t')\n"
        "zoitechat.hook_command('LUAHALLO', function(w, we) print('lua sagt ' .. we[2]) return zoitechat.EAT_ALL end)\n")
    e.env = {**os.environ, "NGPRE_CONFIG": str(e.dir / "config"), "NGPRE_DATA": str(e.dir / "data"),
             "NGPRE_KEYS": str(e.dir / "keys"), "NGPRE_PASSWORD": PASSWORD,
             "SSL_CERT_FILE": str(e.dir / "irc.pem"),
             "PYTHONPATH": str(Path(__file__).resolve().parent.parent / "gateway")}

    def start():
        e.gw = subprocess.Popen([sys.executable, "-m", "ngpre_gateway"], env=e.env,
                                stdout=(e.dir / "gw.log").open("a"), stderr=subprocess.STDOUT)
        wait_port(e.port)
    e.start = start
    start()
    yield e
    e.gw.terminate()
    e.gw.wait(15)
    e.ircd.terminate()
    print((e.dir / "gw.log").read_text())


@pytest.fixture(scope="module")
def app(env):
    a = App(env.port, password=PASSWORD, remember=True, device="pytest")
    assert a.hello["ev"] == "auth.ok"
    if not any(b["name"] == "#lobby" for b in a.state["open"]):
        a.wait(lambda ev: ev["ev"] == "buffer.open" and ev["name"] == "#lobby")
    return a


@pytest.fixture(scope="module")
def peer(env, app):
    p = Peer(env.irc, env.dir / "irc.pem", "peer")
    p.send("JOIN #lobby")
    p.until(" 366 ")
    return p


def test_autoconnect_and_chat(app, peer):
    lobby = app.buffer("#lobby")
    assert app.ask("input", buffer=lobby, text="hallo peer")["ok"]
    assert "PRIVMSG #lobby :hallo peer" in peer.until("hallo peer")
    peer.send("PRIVMSG #lobby :hallo zurück äöü 🎉")
    assert app.line("hallo zurück äöü 🎉")["buffer"] == lobby
    peer.send("PRIVMSG #lobby :tester: schau mal")
    assert app.line("schau mal")["level"] == 3
    nicks = {u["nick"] for u in app.ask("users", buffer=lobby)["users"]}
    assert {"tester", "peer"} <= nicks


def test_query_opens_and_closes(app, peer):
    peer.send("PRIVMSG tester :psst")
    b = app.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "peer")
    assert b["kind"] == "query"
    app.line("psst")
    app.ask("close", buffer=b["buffer"])
    assert "psst" in json.dumps(app.ask("history", buffer=b["buffer"])["lines"])


def test_history_pages_and_search(app, peer):
    lobby = app.buffer("#lobby")
    for i in range(12):
        app.ask("input", buffer=lobby, text=f"/echo zeile {i:02}")
    app.line("zeile 11")
    page = app.ask("history", buffer=lobby, limit=5)
    assert [ln["text"][-8:] for ln in page["lines"]] == [f"zeile {i:02}" for i in range(7, 12)]
    older = app.ask("history", buffer=lobby, limit=5, before=page["lines"][0]["id"])
    assert older["lines"][-1]["text"].endswith("zeile 06") and older["more"]
    assert len(app.ask("search", text="ZEILE 0", limit=50)["lines"]) == 10


def test_python_lua_and_menu(app):
    lobby = app.buffer("#lobby")
    app.ask("input", buffer=lobby, text="/pyhallo eins")
    app.line("python sagt")
    app.ask("input", buffer=lobby, text="/luahallo zwei")
    app.line("lua sagt zwei")
    fresh = App(app.sock.getpeername()[1], token=app.hello["token"])
    assert any(m["label"] == "Hallo" for m in fresh.state["menus"])
    fresh.close()


def test_fish(app, peer, env):
    lobby = app.buffer("#lobby")
    app.ask("input", buffer=lobby, text="/setkey #lobby cbc:MeinFishKey")
    app.line("Stored key")
    app.ask("input", buffer=lobby, text="streng geheim")
    wire = peer.until("PRIVMSG #lobby")
    assert "+OK *" in wire and "geheim" not in wire
    app.line("streng geheim")
    peer.send("PRIVMSG #lobby :" + wire.split(" :", 1)[1])      # same key, so it must decrypt
    app.wait(lambda e: e["ev"] == "line" and "peer" in e["text"] and "streng geheim" in e["text"])
    assert "MeinFishKey" not in (env.dir / "data/core/addon_fishlim.conf").read_text()
    app.ask("input", buffer=lobby, text="/delkey #lobby")
    app.line("Deleted key")


def test_core_never_speaks_plaintext(app):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(15)
        port = listener.getsockname()[1]
        app.ask("input", buffer=app.buffer("#lobby"), text=f"/newserver -insecure 127.0.0.1 {port}")
        conn, _ = listener.accept()
        conn.settimeout(10)
        first = conn.recv(5)
        conn.close()
    assert first[:2] == b"\x16\x03", first       # a TLS handshake, not NICK/USER


def test_bad_certificate_is_refused(app, env):
    ensure_certificate(env.dir / "evil.pem", env.dir / "evil.key", ["localhost"])
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(env.dir / "evil.pem", env.dir / "evil.key")
    got = []
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]

        def serve():
            conn, _ = listener.accept()
            try:
                got.append(ctx.wrap_socket(conn, server_side=True).recv(100))
            except OSError:
                pass
        t = threading.Thread(target=serve, daemon=True)
        t.start()
        app.ask("input", buffer=app.buffer("#lobby"), text=f"/newserver -ssl localhost {port}")
        t.join(15)
    assert not any(b"NICK" in g for g in got)


def test_networks_are_checked_and_passwords_hidden(app, env):
    assert NET_SECRET not in json.dumps(app.state)
    assert app.state["config"]["networks"][0]["has_password"] is True
    assert NET_SECRET not in (env.dir / "config/client.yaml").read_text()
    nets = app.state["config"]["networks"]
    bad = app.ask("config.set", networks=nets + [{"name": "x", "servers": ["a b\r\nQUIT"]}])
    assert not bad["ok"]
    assert app.ask("config.set", networks=nets + [{"name": "Zwei", "servers": ["irc.example.org"]}])["ok"]
    saved = yaml.safe_load((env.dir / "config/client.yaml").read_text())
    assert [n["name"] for n in saved["networks"]] == ["Test", "Zwei"]
    assert saved["networks"][0]["password"].startswith("enc:")


def test_history_on_disk_is_encrypted(app, env):
    db = sqlite3.connect(env.dir / "data/history.db")
    blob = b"".join(r[0] for r in db.execute("SELECT body FROM lines"))
    assert blob and b"hallo peer" not in blob
    for path in (env.dir / "data").rglob("*"):
        if path.is_file():
            assert b"hallo peer" not in path.read_bytes(), path


def test_browser_and_plain_connections_get_nothing(env):
    ctx = ssl.create_default_context()
    ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
    s = ctx.wrap_socket(socket.create_connection(("127.0.0.1", env.port)))
    s.sendall(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n")
    assert s.recv(100) == b""
    raw = socket.create_connection(("127.0.0.1", env.port))
    raw.sendall(json.dumps({"op": "auth", "password": PASSWORD}).encode() + b"\n")
    raw.settimeout(12)
    assert b"auth" not in raw.recv(1000)
    old = ssl.create_default_context()
    old.check_hostname, old.verify_mode = False, ssl.CERT_NONE
    old.maximum_version = ssl.TLSVersion.TLSv1_2
    with pytest.raises(ssl.SSLError):
        old.wrap_socket(socket.create_connection(("127.0.0.1", env.port)))


def test_restart_keeps_history_login_and_autoconnect(app, env):
    lobby, token = app.buffer("#lobby"), app.hello["token"]
    env.gw.terminate()
    assert env.gw.wait(15) == 0
    env.start()
    again = App(env.port, token=token)
    assert again.hello["ev"] == "auth.ok"
    assert "hallo peer" in json.dumps(again.ask("history", buffer=lobby, limit=500)["lines"])
    if not any(b["name"] == "#lobby" for b in again.state["open"]):
        again.wait(lambda ev: ev["ev"] == "buffer.open" and ev["name"] == "#lobby")
    assert again.buffer("#lobby") == lobby
    again.close()


def test_core_crash_recovers(env):
    a = App(env.port, password=PASSWORD)
    pid = subprocess.check_output(["pgrep", "-P", str(env.gw.pid), "ngpre-core"], text=True).split()[0]
    os.kill(int(pid), 9)
    a.wait(lambda e: e["ev"] == "core" and e["running"])
    a.wait(lambda e: e["ev"] == "buffer.open" and e["name"] == "#lobby")
    a.close()


def test_quit_and_connect_again(env):
    a = App(env.port, password=PASSWORD)
    a.ask("input", buffer=a.buffer("#lobby"), text="/quit")
    a.wait(lambda e: e["ev"] == "server" and not e["connected"])
    b = App(env.port, token=a.hello["token"])
    assert not any(s["connected"] or s["connecting"] for s in b.state["servers"])
    assert b.ask("connect", network="Test")["ok"]
    b.wait(lambda e: e["ev"] == "server" and e["loggedin"])
    b.wait(lambda e: e["ev"] == "user.add" and e["nick"] == "tester")


def test_health_command(env):
    assert subprocess.run([sys.executable, "-m", "ngpre_gateway", "health"], env=env.env).returncode == 0


def test_login_lock_and_logout(env):
    a = App(env.port, password=PASSWORD, remember=True)
    token = a.hello["token"]
    a.raw({"op": "logout"})
    a.wait(lambda e: e["ev"] == "logout")
    assert App(env.port, token=token).hello["ev"] == "auth.failed"
    for _ in range(3):
        assert "falsch" in App(env.port, password="nope").hello["text"]
    assert "Fehlversuche" in App(env.port, password=PASSWORD).hello["text"]
    time.sleep(2.2)
    assert App(env.port, password=PASSWORD).hello["ev"] == "auth.ok"
