"""The web app's port: login, cookie, origin, proxy addresses and the WebSocket. The IRC core is replaced by a stub."""
import asyncio
import json
import ssl
import sys
import time
from pathlib import Path

import aiohttp
import pytest
from yarl import URL

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "gateway"))
from ngpre_gateway import server as srv  # noqa: E402
from ngpre_gateway import web as webmod  # noqa: E402
from ngpre_gateway.config import GATEWAY_DEFAULTS, ConfigError, load_gateway  # noqa: E402
from ngpre_gateway.crypto import Vault, ensure_certificate, hash_password  # noqa: E402
from ngpre_gateway.store import Store  # noqa: E402

PASSWORD = "web-test-passwort"


class Config:
    def __init__(self, path):
        self.path = path

    def public(self):
        return {}


class Core:
    def __init__(self, path):
        self.config = Config(path)

    def snapshot(self):
        return {"open": [], "servers": [], "menus": [], "asks": [], "dccs": [], "running": True, "version": "x"}


def run(tmp_path, test, trusted=(), password=PASSWORD):
    async def go():
        store = Store(tmp_path / "h.db", Vault(b"x" * 32))
        store.set_meta("password", hash_password(password))
        gateway = srv.Gateway(store, srv.Auth(store, {**GATEWAY_DEFAULTS["auth"], "max_failures": 3}))
        gateway.core = Core(tmp_path / "client.yaml")
        cert, key = tmp_path / "c.pem", tmp_path / "k.pem"
        ensure_certificate(cert, key, ["localhost"])
        cfg = {"listen": {"host": "127.0.0.1"}, "web": {"port": 0, "trusted_proxies": list(trusted)}}
        runner = await webmod.start_web(gateway, cfg, cert, key)
        base = f"https://localhost:{runner.addresses[0][1]}"
        tls = ssl.create_default_context(cafile=str(cert))
        try:
            async with aiohttp.ClientSession(base, connector=aiohttp.TCPConnector(ssl=tls)) as http:
                await test(http, gateway, base)
        finally:
            await runner.cleanup()
            store.close()
    asyncio.run(asyncio.wait_for(go(), 40))


async def login(http, base, password=PASSWORD, origin=None, **more):
    extra = more.pop("headers", {})
    return await http.post("/login", json={"password": password, **more}, headers={"Origin": origin or base, **extra})


def test_pages_and_headers(tmp_path):
    async def test(http, _, base):
        r = await http.get("/")
        page = await r.text()
        policy = r.headers["Content-Security-Policy"]
        assert "http-equiv" not in page and "/web/bridge.js" in page
        assert "default-src 'none'" in policy and "unsafe" not in policy and "frame-ancestors 'none'" in policy
        assert r.headers["Server"] == "NGpre" and "noindex" in r.headers["X-Robots-Tag"]
        for path in ("/app.js", "/dom.js", "/style.css", "/web/touch.js", "/web/check-style.js", "/web/app.webmanifest", "/web/icon-180.png"):
            r = await http.get(path)
            assert r.status == 200, path
        again = await http.get("/app.js", headers={"If-None-Match": (await http.get("/app.js")).headers["ETag"]})
        assert again.status == 304
        for path in ("/main.js", "/index.html", "/web/../app/package.json", "/%2e%2e/%2e%2e/etc/passwd", "/web/%2e%2e/%2e%2e/LICENSE"):
            r = await http.get(URL(path, encoded=True))
            assert r.status == 404, path
            assert "frame-ancestors" in r.headers["Content-Security-Policy"]
        assert await (await http.get("/session")).json() == {"ok": False}
    run(tmp_path, test)


def test_login_socket_logout(tmp_path):
    async def test(http, gateway, base):
        with pytest.raises(aiohttp.WSServerHandshakeError) as e:
            await http.ws_connect("/ws", origin=base)
        assert e.value.status == 401
        r = await login(http, base, remember=True, device="Test")
        cookie = r.headers["Set-Cookie"]
        assert r.status == 200 and all(x in cookie for x in ("__Host-ngpre=", "HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=2592000"))
        assert "token" not in await r.text()
        assert (await (await http.get("/session")).json())["ok"] is True
        with pytest.raises(aiohttp.WSServerHandshakeError) as e:
            await http.ws_connect("/ws", origin="https://evil.example")
        assert e.value.status == 403
        ws = await http.ws_connect("/ws", origin=base)
        assert (await ws.receive_json())["ev"] == "state"
        await ws.send_str('{"op":"ping","id":1}')
        assert await ws.receive_json() == {"ev": "reply", "re": 1, "ok": True}
        await ws.send_str("kaputt")
        assert (await ws.receive_json())["ok"] is False
        gateway.emit({"ev": "line", "text": "äöü"})
        assert (await ws.receive_json())["text"] == "äöü"
        await ws.send_str('{"op":"logout","id":2}')
        assert (await ws.receive_json())["ev"] == "logout"
        while (await ws.receive()).type is aiohttp.WSMsgType.TEXT:
            pass
        assert ws.closed and not gateway.clients
        r = await http.get("/session")
        assert await r.json() == {"ok": False} and "Max-Age=0" in r.headers["Set-Cookie"]
        assert "Max-Age" not in (await login(http, base)).headers["Set-Cookie"]
    run(tmp_path, test)


def test_foreign_pages_cannot_log_in(tmp_path):
    async def test(http, _, base):
        assert (await login(http, base, origin="https://evil.example")).status == 403
        r = await http.post("/login", data=json.dumps({"password": PASSWORD}), headers={"Origin": base, "Content-Type": "text/plain"})
        assert r.status == 403
        for body in (b"[]", b"{", b'{"password": 5}'):
            r = await http.post("/login", data=body, headers={"Origin": base, "Content-Type": "application/json"})
            assert r.status == 400
        r = await http.post("/login", data=b"x" * 9000, headers={"Origin": base, "Content-Type": "application/json"})
        assert r.status in (400, 413)
    run(tmp_path, test)


def test_lock_cannot_be_dodged_by_a_forged_address(tmp_path):
    async def test(http, _, base):
        for i in range(3):
            assert "falsch" in (await (await login(http, base, "falsches-passwort", headers={"X-Forwarded-For": f"9.9.9.{i}"})).json())["text"]
        r = await login(http, base, headers={"X-Forwarded-For": "9.9.9.77"})
        assert "Fehlversuche" in (await r.json())["text"]
    run(tmp_path, test)


def test_trusted_proxy_locks_only_the_attacker(tmp_path):
    async def test(http, _, base):
        bad = {"X-Forwarded-For": "1.1.1.1, 2001:db8:1:2::5"}       # the left part comes from the attacker
        for i in range(3):
            bad = {"X-Forwarded-For": f"1.1.1.{i}, 2001:db8:1:2::{i + 1}"}
            assert "falsch" in (await (await login(http, base, "falsches-passwort", headers=bad)).json())["text"]
        r = await login(http, base, headers={"X-Forwarded-For": "2001:db8:1:2::99"})
        assert "Fehlversuche" in (await r.json())["text"]
        assert (await login(http, base, headers={"X-Forwarded-For": "1.1.1.1"})).status == 200
    run(tmp_path, test, trusted=["127.0.0.0/8"])


def test_short_passwords_do_not_work_here(tmp_path):
    async def test(http, _, base):
        assert "mindestens 10" in (await (await login(http, base, "kurz")).json())["text"]
    run(tmp_path, test, password="kurz")


def test_slow_phone_is_cut_off(tmp_path):
    async def test(http, gateway, base):
        await login(http, base)
        ws = await http.ws_connect("/ws", origin=base)
        await ws.receive_json()
        client = next(iter(gateway.clients))
        for _ in range(20):
            client.send({"ev": "line", "text": "x" * 1024 * 1024})
        assert client.ended
        for _ in range(100):
            if not gateway.clients:
                break
            await asyncio.sleep(0.05)
        assert not gateway.clients
        await ws.close()
    run(tmp_path, test)


def test_config(tmp_path, monkeypatch):
    path = tmp_path / "gateway.yaml"
    monkeypatch.delenv("NGPRE_WEB", raising=False)
    assert load_gateway(path)["web"]["enabled"] is False
    monkeypatch.setenv("NGPRE_WEB", "1")
    assert load_gateway(path)["web"]["enabled"] is True
    path.write_text("web: {trusted_proxies: [quatsch]}")
    with pytest.raises(ConfigError):
        load_gateway(path)


def test_history_limits_from_environment(tmp_path, monkeypatch):
    path = tmp_path / "gateway.yaml"
    path.write_text("history: {keep_days: 30, max_lines_per_buffer: 500}\n")

    def limits(days, lines):
        monkeypatch.setenv("NGPRE_HISTORY_DAYS", days)
        monkeypatch.setenv("NGPRE_HISTORY_LINES", lines)
        h = load_gateway(path)["history"]
        return h["keep_days"], h["max_lines_per_buffer"]
    assert limits("90", " 50000 ") == (90, 50000)
    assert limits("", "0") == (30, 0)
    for wrong in ("-1", "90 Tage", "1.5", "²", "9" * 30):        # never delete because of a typo
        assert limits(wrong, wrong) == (0, 0)


def test_prune_keeps_the_newest_lines(tmp_path):
    store = Store(tmp_path / "h.db", Vault(b"x" * 32))
    now = int(time.time())
    big, small = store.buffer("n", "#addpre", "channel"), store.buffer("n", "#ruhig", "channel")
    for i in range(10):
        store.add_line(big, now - 86400 * (9 - i), 2, f"zeile {i}")
    store.add_line(small, now, 2, "bleibt")

    def left(buffer):
        return [r[0] for r in store.db.execute("SELECT ts FROM lines WHERE buffer=? ORDER BY id", (buffer,))]
    store.prune(0, 0)
    assert len(left(big)) == 10
    store.prune(5, 0)
    assert left(big)[-5:] == [now - 86400 * d for d in (4, 3, 2, 1, 0)] and len(left(big)) <= 6
    store.prune(0, 2)
    assert left(big) == [now - 86400, now]
    assert len(left(small)) == 1
    store.close()
