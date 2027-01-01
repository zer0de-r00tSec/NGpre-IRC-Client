"""The phone's side: the same interface as a web app, over HTTPS and a WebSocket, on a port of its own.

Off by default. It may be reached from the internet, so nothing but the login page is served without a login.
"""
from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import json
import logging
import mimetypes
import re
import ssl
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from aiohttp import WSMsgType, web

from . import __version__
from .server import CLIENT_LINE, MAX_QUEUE, MAX_WAITING, Client, Gateway, Refused

log = logging.getLogger("ngpre.web")
ROOT = Path(__file__).resolve().parents[2]      # the repository, or /opt/ngpre in the image
COOKIE = "__Host-ngpre"                         # browsers accept this name only with Secure and Path=/
MIN_PASSWORD = 10
CHECK_LOGIN = 60                                # seconds between two looks at a silent app's login

HEAD = """<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="theme-color" content="#1e2126">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="NGpre IRC">
<meta name="format-detection" content="telephone=no">
<link rel="manifest" href="/web/app.webmanifest">
<link rel="icon" href="/web/icon-192.png">
<link rel="apple-touch-icon" href="/web/icon-180.png">"""


def load_files(root: Path) -> dict[str, tuple[bytes, str]]:
    """Every file the port may serve, read once. Requests never touch the disk."""
    ui = root / "app/src/ui"
    wanted = {f"/{p.name}": p for p in ui.iterdir() if p.suffix in (".js", ".css")}
    wanted |= {f"/web/{p.name}": p for p in (root / "web").iterdir() if p.is_file()}
    wanted["/web/check-style.js"] = root / "app/src/style.js"
    wanted["/build/icon.png"] = root / "app/build/icon.png"
    kinds = {".js": "text/javascript", ".webmanifest": "application/manifest+json"}
    files = {url: (p.read_bytes(), kinds.get(p.suffix) or mimetypes.guess_type(p.name)[0] or "application/octet-stream")
             for url, p in wanted.items()}
    page = (ui / "index.html").read_text("utf-8")
    # the app's own policy forbids any connection; here the header below takes its place
    page, policies = re.subn(r'<meta http-equiv="Content-Security-Policy"[^>]*>', HEAD, page)
    page, styles = re.subn(r'(<link rel="stylesheet" href="style.css">)', r'\1\n<link rel="stylesheet" href="/web/touch.css">', page)
    page, scripts = re.subn(r'(<script type="module" src="app.js">)', r'<script type="module" src="/web/bridge.js"></script>\n\1', page)
    if (policies, styles, scripts) != (1, 1, 1):
        raise RuntimeError("index.html passt nicht mehr zu web.py")
    files["/"] = (page.encode(), "text/html")
    return files


class WebClient(Client):
    """A WebSocket behind the same interface as a TLS connection of the desktop app."""

    def __init__(self, ws: web.WebSocketResponse, transport: asyncio.Transport, token: str):
        self.ws, self.transport, self.token = ws, transport, token
        self.queue: asyncio.Queue[bytes | None] = asyncio.Queue()
        self.size, self.ended = 0, False

    def send_raw(self, data: bytes) -> None:
        if self.ended:
            return
        self.size += len(data)
        if self.size > MAX_QUEUE:           # too slow: it reconnects and reads the history
            self.ended = True
            self.queue = asyncio.Queue()
            self.transport.abort()
            return
        self.queue.put_nowait(data)

    def close(self) -> None:
        if not self.ended:
            self.ended = True
            self.queue.put_nowait(None)     # after everything that still has to go out

    async def pump(self, valid) -> None:
        queue = self.queue
        while True:
            try:
                data = await asyncio.wait_for(queue.get(), CHECK_LOGIN)
            except asyncio.TimeoutError:
                if not valid(self.token):
                    self.send({"ev": "logout"})
                    self.close()
                continue
            if data is None:
                break
            try:
                await self.ws.send_str(data.decode())
            except (ConnectionError, RuntimeError):     # the phone is gone
                self.ended = True
                return
            self.size -= len(data)
        await self.ws.close()


class WebApp:
    def __init__(self, gateway: Gateway, trusted: list[str], files: dict[str, tuple[bytes, str]]):
        self.gateway, self.auth, self.files = gateway, gateway.auth, files
        self.trusted = [ipaddress.ip_network(t, strict=False) for t in trusted]
        self.waiting = 0

    def app(self) -> web.Application:
        app = web.Application(client_max_size=8192)
        app.on_response_prepare.append(self.headers)
        app.on_shutdown.append(self.shutdown)
        app.router.add_get("/session", self.session)
        app.router.add_post("/login", self.login)
        app.router.add_get("/ws", self.socket)
        app.router.add_get("/{path:.*}", self.file)
        return app

    # --- who is asking
    def ip(self, request: web.Request) -> str:
        """The sender. X-Forwarded-For counts only as far as trusted proxies wrote it, read from the right."""
        ip = request.remote or "?"
        hops = ",".join(request.headers.getall("X-Forwarded-For", [])).split(",")
        while hops and self._trusts(ip):
            try:
                ip = str(ipaddress.ip_address(hops.pop().strip()))
            except ValueError:
                break
        try:
            # one line has a whole IPv6 network, so the lock has to count that
            return ip if ipaddress.ip_address(ip).version == 4 else str(ipaddress.ip_network(f"{ip}/64", strict=False))
        except ValueError:
            return ip

    def _trusts(self, ip: str) -> bool:
        try:
            return any(ipaddress.ip_address(ip) in net for net in self.trusted)
        except ValueError:
            return False

    @staticmethod
    def own_page(request: web.Request) -> bool:
        """Other websites must not log in or open a socket with the user's cookie."""
        origin = urlsplit(request.headers.get("Origin", ""))
        if origin.scheme == "https" and origin.netloc.lower() == request.host.lower():
            return True
        log.warning("Abgelehnt: Die Seite nennt sich %r, der Proxy aber %r. Reicht er den Host-Header durch?",
                    origin.netloc, request.host)
        return False

    async def headers(self, request: web.Request, response: web.StreamResponse) -> None:
        # older Safari versions do not count wss: as 'self'
        socket = f" wss://{request.host}" if re.fullmatch(r"[\w.:\[\]-]+", request.host) else ""
        response.headers.update({
            "Server": "NGpre",
            "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; "
                                       f"connect-src 'self'{socket}; manifest-src 'self'; base-uri 'none'; "
                                       "form-action 'self'; frame-ancestors 'none'",
            "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow",
            "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin"})
        response.headers.setdefault("Cache-Control", "no-store")

    # --- pages
    async def file(self, request: web.Request) -> web.Response:
        if request.path not in self.files:
            raise web.HTTPNotFound(text="Nicht gefunden")
        body, kind = self.files[request.path]
        tag = hashlib.sha256(body).hexdigest()[:20]
        fresh = any(t.value == tag for t in request.if_none_match or ())
        response = web.Response(status=304) if fresh else web.Response(body=body, content_type=kind)
        if kind.startswith("text/") and not fresh:
            response.charset = "utf-8"
            response.enable_compression()
        response.etag = tag
        response.headers["Cache-Control"] = "no-cache"      # ask every time, so that updates show at once
        return response

    async def session(self, request: web.Request) -> web.Response:
        token = request.cookies.get(COOKIE, "")
        ok = bool(token) and self.auth.valid(token)
        # the version only after the login; strangers need not know it
        response = web.json_response({"ok": ok, **({"version": __version__} if ok else {})})
        if token and not ok:
            response.set_cookie(COOKIE, "", path="/", secure=True, httponly=True, samesite="Strict", max_age=0)
        return response

    async def login(self, request: web.Request) -> web.Response:
        def refuse(text: str, status: int = 403) -> web.Response:
            return web.json_response({"ok": False, "text": text}, status=status)

        if not self.own_page(request) or request.content_type != "application/json":
            return refuse("Anfrage abgelehnt. Der Grund steht im Log des Dockers.")
        if self.waiting >= MAX_WAITING:
            return refuse("Gerade wollen sich zu viele anmelden. Bitte gleich noch einmal.", 503)
        self.waiting += 1
        try:
            msg = json.loads(await asyncio.wait_for(request.read(), 15))
            password = msg.get("password")
            if not isinstance(password, str) or not password:
                raise ValueError
            if len(password) < MIN_PASSWORD:
                return refuse(f"Auf diesem Weg gelten nur Passwörter mit mindestens {MIN_PASSWORD} Zeichen. "
                              "Ändern kannst du es in der Desktop-App unter NGpre > Docker-Passwort ändern.")
            keep = msg.get("remember") is True
            ok = await self.auth.login({"password": password, "remember": keep, "device": str(msg.get("device", ""))},
                                       self.ip(request))
        except Refused as exc:
            return refuse(str(exc))
        except (ValueError, AttributeError, asyncio.TimeoutError):
            return refuse("Ungültige Anfrage", 400)
        finally:
            self.waiting -= 1
        response = web.json_response({"ok": True})
        # not readable by scripts; without "remember" the phone forgets it together with the app
        response.set_cookie(COOKIE, ok["token"], path="/", secure=True, httponly=True, samesite="Strict",
                            max_age=self.auth.cfg["remember_days"] * 86400 if keep else None)
        return response

    # --- the connection
    async def socket(self, request: web.Request) -> web.StreamResponse:
        token = request.cookies.get(COOKIE, "")
        if not self.own_page(request):
            raise web.HTTPForbidden(text="Nicht erlaubt")
        if not token or not self.auth.valid(token):
            raise web.HTTPUnauthorized(text="Bitte anmelden")
        ws = web.WebSocketResponse(heartbeat=30, max_msg_size=CLIENT_LINE)
        await ws.prepare(request)
        client = WebClient(ws, request.transport, token)
        pump = asyncio.create_task(client.pump(self.auth.valid))
        self.gateway.join(client)
        try:
            async for msg in ws:
                if msg.type is not WSMsgType.TEXT or not await self.gateway.answer(client, msg.data):
                    break
        finally:
            self.gateway.clients.discard(client)
            client.close()
            await asyncio.wait({pump}, timeout=5)
            pump.cancel()
        return ws

    async def shutdown(self, _: web.Application) -> None:
        for client in [c for c in self.gateway.clients if isinstance(c, WebClient)]:
            client.close()


async def start_web(gateway: Gateway, cfg: dict[str, Any], cert: Path, key: Path) -> web.AppRunner:
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_3
    context.load_cert_chain(cert, key)
    runner = web.AppRunner(WebApp(gateway, cfg["web"]["trusted_proxies"], load_files(ROOT)).app(),
                           access_log=None, handle_signals=False, shutdown_timeout=3)
    await runner.setup()
    await web.TCPSite(runner, cfg["listen"]["host"], cfg["web"]["port"], ssl_context=context).start()
    log.info("Web-App fürs Handy auf Port %s (nur HTTPS)", cfg["web"]["port"])
    return runner
