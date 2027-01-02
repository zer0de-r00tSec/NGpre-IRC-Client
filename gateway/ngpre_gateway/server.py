"""The app's side: one JSON object per line over TLS 1.3. There is no HTTP on this port; web.py has its own."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import secrets
import ssl
import time
from typing import Any

from . import __version__, importer
from .config import ConfigError
from .core import Core
from .crypto import check_password, hash_password
from .menus import add_menus, load_menus
from .sysinfo import sysinfo
from .store import Store, token_hash

MODULE_COMMAND = re.compile(r"/(?:load|unload|reload) +[^-\s].*", re.I)      # "/load -e" runs a file in this window

log = logging.getLogger("ngpre.server")
PROTOCOL = 1
AUTH_LINE, AUTH_SECONDS, MAX_WAITING = 8192, 15, 50
CLIENT_LINE = 1024 * 1024
MAX_QUEUE = 16 * 1024 * 1024        # bytes a slow app may fall behind


class Refused(Exception):
    pass


class Auth:
    def __init__(self, store: Store, settings: dict[str, Any]):
        self.store, self.cfg = store, settings
        self.sessions: dict[str, float] = {}            # tokens of logins without "remember"
        self.failures: dict[str, tuple[int, float]] = {}
        self.hashing = asyncio.Semaphore(2)

    def _check_lock(self, ip: str) -> None:
        count, last = self.failures.get(ip, (0, 0.0))
        over = count - self.cfg["max_failures"]
        if over >= 0:
            wait = min(self.cfg["lock_seconds"] * 2 ** min(over, 6), 3600) - (time.monotonic() - last)
            if wait > 0:
                raise Refused(f"Zu viele Fehlversuche. Bitte {int(wait) + 1} Sekunden warten.")

    def _count(self, ip: str) -> None:
        now = time.monotonic()
        self.failures = {k: v for k, v in self.failures.items() if now - v[1] < 7200}
        self.failures[ip] = (self.failures.get(ip, (0, 0.0))[0] + 1, now)

    async def verify(self, password: Any) -> bool:
        stored = self.store.meta("password")
        if not isinstance(password, str) or not stored:
            return False
        async with self.hashing:
            return await asyncio.to_thread(check_password, password, stored)

    async def login(self, msg: dict[str, Any], ip: str) -> dict[str, Any]:
        token = msg.get("token")
        if isinstance(token, str):
            expires = self.store.token_expiry(token) or self._session(token)
            if expires:
                return {"token": token, "expires": int(expires)}
            # 256 random bits need no lock, and behind Docker all apps may share one address
            raise Refused("Anmeldung abgelaufen. Bitte neu anmelden.")
        self._check_lock(ip)
        # count first, so that parallel tries cannot slip past the lock
        self._count(ip)
        if not await self.verify(msg.get("password")):
            log.warning("Anmeldung fehlgeschlagen von %s", ip)
            raise Refused("Passwort ist falsch.")
        self.failures.pop(ip, None)
        token = secrets.token_urlsafe(32)
        if msg.get("remember") is True:
            expires = int(time.time()) + self.cfg["remember_days"] * 86400
            self.store.add_token(token, str(msg.get("device", ""))[:80], expires)
        else:
            expires = int(time.time()) + self.cfg["session_hours"] * 3600
            self.sessions[token_hash(token)] = expires
        return {"token": token, "expires": expires}

    def _session(self, token: str) -> float:
        self.sessions = {k: v for k, v in self.sessions.items() if v > time.time()}
        return self.sessions.get(token_hash(token), 0)

    def valid(self, token: str) -> bool:
        return bool(self.store.token_expiry(token) or self._session(token))

    def logout(self, token: str | None) -> None:
        self.store.drop_tokens(token)
        if token is None:
            self.sessions.clear()
        else:
            self.sessions.pop(token_hash(token), None)


class Client:
    def __init__(self, writer: asyncio.StreamWriter, token: str):
        self.writer, self.token = writer, token

    def send(self, msg: dict[str, Any]) -> None:
        self.send_raw(json.dumps(msg, ensure_ascii=False).encode() + b"\n")

    def send_raw(self, data: bytes) -> None:
        if self.writer.is_closing():
            return
        if self.writer.transport.get_write_buffer_size() > MAX_QUEUE:
            self.writer.transport.abort()           # it reconnects and reads the history
            return
        self.writer.write(data)

    def close(self) -> None:
        self.writer.close()


class Gateway:
    def __init__(self, store: Store, auth: Auth):
        self.store, self.auth = store, auth
        self.core: Core = None                      # type: ignore[assignment]  # set by __main__
        self.clients: set[Client] = set()
        self.waiting = 0

    def emit(self, ev: dict[str, Any]) -> None:
        if self.clients:
            data = json.dumps(ev, ensure_ascii=False).encode() + b"\n"
            for client in list(self.clients):
                client.send_raw(data)

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        ip = (writer.get_extra_info("peername") or ("?",))[0]
        client = None
        try:
            if self.waiting >= MAX_WAITING:
                return
            self.waiting += 1
            try:
                client = await asyncio.wait_for(self._login(reader, writer, ip), AUTH_SECONDS)
            finally:
                self.waiting -= 1
            if client:
                await self._serve(client, reader)
        except (asyncio.TimeoutError, ConnectionError, ssl.SSLError, ValueError, asyncio.LimitOverrunError):
            pass
        finally:
            if client:
                self.clients.discard(client)
            writer.close()

    async def _login(self, reader, writer, ip: str) -> Client | None:
        def reply(msg):
            writer.write(json.dumps(msg, ensure_ascii=False).encode() + b"\n")

        line = await reader.readline()
        if len(line) > AUTH_LINE or not line.startswith(b"{"):
            return None                             # a browser or a scanner: no answer at all
        msg = json.loads(line)
        if msg.get("op") != "auth":
            return None
        try:
            ok = await self.auth.login(msg, ip)
        except Refused as exc:
            reply({"ev": "auth.failed", "text": str(exc)})
            await writer.drain()
            return None
        reply({"ev": "auth.ok", "protocol": PROTOCOL, **ok})
        client = Client(writer, ok["token"])
        self.join(client)
        return client

    def join(self, client: Client) -> None:
        client.send(self.state())
        self.clients.add(client)                    # no await since state(): nothing gets lost

    def state(self) -> dict[str, Any]:
        return {"ev": "state", "gateway": __version__, "buffers": self.store.buffers(), "config": self.core.config.public(),
                "commands": self.commands(), **self.core.snapshot()}

    def commands(self) -> dict[str, Any]:
        return load_menus(self.core.config.path.parent / "menus")

    async def _serve(self, client: Client, reader: asyncio.StreamReader) -> None:
        while line := await reader.readline():
            if not await self.answer(client, line):
                return
            await client.writer.drain()
            if client.writer.is_closing():
                return

    async def answer(self, client: Client, line: bytes | str) -> bool:
        """Runs one request. False: the login is over."""
        if not self.auth.valid(client.token):
            client.send({"ev": "logout"})
            return False
        msg = {}
        try:
            msg = json.loads(line)
            if not isinstance(msg, dict):
                raise Refused("Objekt erwartet")
            result = await self._op(client, msg)
            if result is not None or "id" in msg:
                client.send({"ev": "reply", "re": msg.get("id"), "ok": True, **(result or {})})
        except (Refused, ConfigError) as exc:
            client.send({"ev": "reply", "re": msg.get("id"), "ok": False, "text": str(exc)})
        except (KeyError, TypeError, ValueError, OverflowError):
            re = msg.get("id") if isinstance(msg, dict) else None
            client.send({"ev": "reply", "re": re, "ok": False, "text": "Ungültige Anfrage"})
        return True

    def _sid(self, msg: dict[str, Any]) -> int:
        sid = self.core.sid_for(int(msg["buffer"]))
        if not sid:
            raise Refused("Dieses Fenster ist nicht offen.")
        return sid

    async def _op(self, client: Client, msg: dict[str, Any]) -> dict[str, Any] | None:
        op, core, store = msg.get("op"), self.core, self.store
        if op == "input":
            text = msg["text"]
            if not isinstance(text, str):
                raise Refused("Text fehlt")
            sid, plain = self._sid(msg), msg.get("plain") is True
            if not plain and MODULE_COMMAND.fullmatch(text):
                sid = core.status_sid(sid)
            if not core.send({"op": "input", "sid": sid, "text": text, "plain": plain}):
                raise Refused("Der IRC-Kern startet gerade neu.")
        elif op == "history":
            return store.history(int(msg["buffer"]), int(msg.get("before", 0)), int(msg.get("after", 0)),
                                 int(msg.get("limit", 200)))
        elif op == "search":
            return store.search(str(msg["text"]), int(msg.get("buffer", 0)), int(msg.get("before", 0)),
                                int(msg.get("limit", 100)))
        elif op == "users":
            return {"users": list(core.sessions[self._sid(msg)]["users"].values())}
        elif op == "read":
            store.mark_read(int(msg["buffer"]), int(msg["line"]))
            self.emit({"ev": "read", "buffer": int(msg["buffer"]), "line": int(msg["line"])})
        elif op == "counter":
            on = msg.get("on")
            if on not in (True, False, None):
                raise Refused("Ungültige Angabe")
            store.set_counter(int(msg["buffer"]), on)
            self.emit({"ev": "counter", "buffer": int(msg["buffer"]), "on": on})
        elif op in ("focus", "close"):
            core.send({"op": op, "sid": self._sid(msg)})
        elif op == "buffer.delete":
            if core.sid_for(int(msg["buffer"])):
                raise Refused("Erst das Fenster schließen.")
            store.delete_buffer(int(msg["buffer"]))
            self.emit({"ev": "buffer.delete", "buffer": int(msg["buffer"])})
        elif op == "connect":
            core.send({"op": "connect", "network": str(msg["network"])})
        elif op == "disconnect":
            if sid := core.server_sid(str(msg["network"])):
                core.send({"op": "input", "sid": sid, "text": "/discon"})
        elif op == "config.set":
            changes = {k: msg[k] for k in ("identity", "networks", "core", "ui") if k in msg}
            core.config.update(changes)
            if "networks" in changes:
                core.push_networks()
            if "identity" in changes or "core" in changes:
                core.push_prefs()
            self.emit({"ev": "config", "config": core.config.public()})
        elif op in ("import.preview", "import.apply"):
            try:
                found = await asyncio.to_thread(importer.read, msg.get("files"), str(msg.get("user", "")), str(msg.get("folder", "")))
            except importer.ImportFailed as exc:
                raise Refused(str(exc))
            nets = core.config.data["networks"]
            if op == "import.preview":
                return found.preview({n["name"].lower() for n in nets}, {f["target"].lower() for f in core.module_state()["fish"]})
            wanted, changes = msg.get("networks"), {}
            if not isinstance(wanted, list):
                raise Refused("Auswahl fehlt")
            if wanted:
                changes["networks"] = found.merge(nets, {str(n) for n in wanted}, core.config.vault.seal_secret)
            if msg.get("identity") is True:
                changes["identity"] = {**core.config.data["identity"], **found.identity}
            if changes:
                core.config.update(changes)
                core.push_networks()
                core.push_prefs()
                self.emit({"ev": "config", "config": core.config.public()})
            return {"fish": core.add_fish_keys(found.keys) if msg.get("fish") is True else 0}
        elif op == "modules":
            return core.module_state()
        elif op == "addon.add":
            try:
                core.add_script(msg.get("name"), msg.get("text"), msg.get("replace") is True)
            except FileExistsError as exc:
                return {"exists": True, "text": str(exc)}
            except (ValueError, OSError) as exc:
                raise Refused(str(exc))
        elif op == "pack.add":
            menus, addons = msg.get("menus") or {}, msg.get("addons") or {}
            if not isinstance(menus, dict) or not isinstance(addons, dict):
                raise Refused("Das Paket ist beschädigt.")
            try:
                add_menus(core.config.path.parent / "menus", menus)
                for name, text in addons.items():
                    core.add_script(name, text, True)
            except (ValueError, OSError) as exc:
                raise Refused(str(exc))
            core.load_scripts(int(msg.get("buffer", 0)), addons)
            self.emit({"ev": "commands", "commands": self.commands()})
        elif op == "sysinfo":
            return {"info": await sysinfo(core.addons)}
        elif op == "menus.reload":
            core.load_scripts(int(msg.get("buffer", 0)))
            self.emit({"ev": "commands", "commands": self.commands()})
        elif op == "answer":
            core.asks.pop(int(msg["ask"]), None)
            core.send({"op": "answer", "id": int(msg["ask"]), "cancel": msg.get("cancel") is True,
                       "value": str(msg.get("value", ""))})
            self.emit({"ev": "ask.done", "id": int(msg["ask"])})
        elif op in ("dcc.accept", "dcc.abort"):
            core.send({"op": op, "id": int(msg["dcc"])})
        elif op == "rawlog":
            core.send({"op": "rawlog", "on": msg.get("on") is True})
        elif op == "password":
            if not await self.auth.verify(msg.get("old")):
                raise Refused("Das alte Passwort ist falsch.")
            new = msg.get("new")
            if not isinstance(new, str) or len(new) < 10:
                raise Refused("Das neue Passwort braucht mindestens 10 Zeichen.")
            store.set_meta("password", await asyncio.to_thread(hash_password, new))
            self._logout_all()
        elif op == "logout":
            if msg.get("all") is True:
                self._logout_all()
            else:
                self.auth.logout(client.token)
                client.send({"ev": "logout"})
                client.close()
        elif op != "ping":
            raise Refused("Unbekannter Befehl")
        return None

    def _logout_all(self) -> None:
        self.auth.logout(None)
        for other in list(self.clients):
            other.send({"ev": "logout"})
            other.close()
