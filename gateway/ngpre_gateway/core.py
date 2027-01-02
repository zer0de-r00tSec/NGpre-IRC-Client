"""Runs the headless ZoiteChat core and keeps a live picture of it."""
from __future__ import annotations

import asyncio
import configparser
import json
import logging
import os
import re
import socket
from pathlib import Path
from typing import Any, Callable, Iterable

from .config import ClientConfig
from .crypto import write_private
from .kinds import kind_of
from .store import Store

log = logging.getLogger("ngpre.core")
KINDS = {1: "server", 2: "channel", 3: "query", 4: "notices", 5: "snotices"}
LINE_LIMIT = 8 * 1024 * 1024
SCRIPTS = (".py", ".lua")
MAX_SCRIPT = 512 * 1024
# events the app gets as they are, apart from sid -> buffer
PASS = {"typing", "clear", "beep", "flash", "focus", "input", "message", "open_url", "open_networks",
        "chanlist.start", "chanlist.item", "chanlist.end", "rawlog", "search", "dcc", "dcc.del", "ask",
        "menu", "menu.del"}


class Core:
    def __init__(self, binary: str, data: Path, config: ClientConfig, store: Store,
                 emit: Callable[[dict[str, Any]], None]):
        self.binary, self.config, self.store, self.emit = binary, config, store, emit
        self.dir = data / "core"
        self.addons = data / "addons"
        self.downloads = data / "downloads"
        self.writer: asyncio.StreamWriter | None = None
        self.proc: asyncio.subprocess.Process | None = None
        self.stopping = False
        self.ready = asyncio.Event()
        self.version = ""
        self.plugdir: Path | None = None        # where the built-in modules are
        self._reset()

    def _reset(self) -> None:
        self.sessions: dict[int, dict[str, Any]] = {}     # sid -> live state
        self.servers: dict[int, dict[str, Any]] = {}
        self.modules: list[dict[str, Any]] = []
        self.menus: dict[tuple, dict[str, Any]] = {}
        self.asks: dict[int, dict[str, Any]] = {}
        self.dccs: dict[int, dict[str, Any]] = {}

    # --- files the core reads at start
    def _prepare(self) -> None:
        for path in (self.dir, self.addons, self.downloads, self.dir / "certs", self.dir / "sounds"):
            path.mkdir(mode=0o700, parents=True, exist_ok=True)
        link = self.dir / "addons"
        if not link.exists():
            link.symlink_to(self.addons, target_is_directory=True)
        conf = self.dir / "zoitechat.conf"
        keep: dict[str, str] = {}
        if conf.exists():
            for line in conf.read_text("utf-8", "replace").splitlines():
                if " = " in line:
                    key, value = line.split(" = ", 1)
                    keep[key] = value
        keep.setdefault("dcc_dir", str(self.downloads))
        keep.update({k: str(v) for k, v in self.config.core_prefs().items()})
        write_private(conf, "".join(f"{k} = {v}\n" for k, v in keep.items()).encode())

    async def run(self) -> None:
        """Keep the core alive until stop()."""
        delay, again = 1.0, None
        while not self.stopping:
            started = asyncio.get_running_loop().time()
            try:
                await self._run_once(again)
            except OSError as exc:
                log.error("Kern startet nicht: %s", exc)
            if self.stopping:
                break
            again = {s["network"] for s in self.servers.values() if s["connected"] or s["connecting"]}
            delay = 1.0 if asyncio.get_running_loop().time() - started > 60 else min(delay * 2, 60)
            log.error("Kern wurde beendet, Neustart in %.0f s", delay)
            self._reset()
            self.emit({"ev": "core", "running": False})
            await asyncio.sleep(delay)

    async def _run_once(self, reconnect: set[str] | None) -> None:
        self._prepare()
        ours, theirs = socket.socketpair()
        ours.setblocking(False)
        env = {k: os.environ[k] for k in ("PATH", "LANG", "TZ", "HOME", "SSL_CERT_FILE", "SSL_CERT_DIR")
               if k in os.environ}
        env.update(NGPRE_CORE_FD=str(theirs.fileno()), NGPRE_FISH_PASSWORD=self.config.vault.fish_password)
        env.setdefault("LANG", "C.UTF-8")
        try:
            args = [self.binary, "--cfgdir", str(self.dir)]
            self.proc = await asyncio.create_subprocess_exec(*args, env=env, pass_fds=(theirs.fileno(),),
                                                             stdin=asyncio.subprocess.DEVNULL, cwd=self.addons)
        except OSError:
            ours.close()
            raise
        finally:
            theirs.close()
        reader, self.writer = await asyncio.open_connection(sock=ours, limit=LINE_LIMIT)
        try:
            while line := await reader.readline():
                try:
                    self._handle(json.loads(line), reconnect)
                except Exception:       # one bad event must not stop the client
                    log.exception("Ereignis nicht verarbeitet")
        finally:
            self.ready.clear()
            self.writer.close()
            self.writer = None
            if self.proc.returncode is None:
                try:
                    await asyncio.wait_for(self.proc.wait(), 10)
                except asyncio.TimeoutError:
                    self.proc.kill()
                    await self.proc.wait()

    async def stop(self) -> None:
        self.stopping = True
        self.send({"op": "quit"})

    def send(self, msg: dict[str, Any]) -> bool:
        if not self.writer:
            return False
        self.writer.write(json.dumps(msg, ensure_ascii=False).encode() + b"\n")
        return True

    # --- configuration
    def push_networks(self) -> None:
        self.send({"op": "networks.set", "networks": self.config.core_networks()})

    def push_prefs(self) -> None:
        for key, value in self.config.core_prefs().items():
            self.send({"op": "input", "sid": 0, "text": f"/set -quiet {key} {value}"})

    # --- events
    def _bind(self, ev: dict[str, Any]) -> dict[str, Any]:
        """Attach a core session to its stored buffer; the name decides, not the sid."""
        sid, kind = ev["sid"], KINDS.get(ev["type"], "channel")
        sess = self.sessions.setdefault(sid, {"users": {}, "topic": "", "modes": ""})
        name = "" if kind == "server" else ev["name"]
        if not name and kind != "server" and sess.get("buffer"):
            return sess             # parted: the tab keeps its history
        buffer = self.store.buffer(ev["network"], name, kind)
        moved = sess.get("buffer") not in (None, buffer)
        if moved:
            self.emit({"ev": "buffer.close", "buffer": sess["buffer"]})
        sess.update(srv=ev["srv"], buffer=buffer, network=ev["network"], name=name, kind=kind,
                    joined=kind != "channel" or bool(name))
        self.emit({"ev": "buffer.open", **self.buffer_state(sid)})
        return sess

    def buffer_state(self, sid: int) -> dict[str, Any]:
        s = self.sessions[sid]
        return {k: s[k] for k in ("buffer", "srv", "network", "name", "kind", "joined", "topic", "modes")}

    def sid_for(self, buffer: int) -> int:
        return next((sid for sid, s in reversed(self.sessions.items()) if s["buffer"] == buffer), 0)

    def server_sid(self, network: str) -> int:
        return next((sid for sid, s in self.sessions.items() if s["network"] == network and s["kind"] == "server"), 0)

    def status_sid(self, sid: int) -> int:
        """The server window for this window; messages about modules belong there."""
        return self.server_sid(self.sessions[sid]["network"]) or sid if sid in self.sessions else sid

    def _handle(self, ev: dict[str, Any], reconnect: set[str] | None) -> None:
        kind = ev["ev"]
        if kind == "hello":
            self.version = ev["version"]
        elif kind == "ready":
            self.ready.set()
            self.push_networks()
            for net in self.config.data["networks"]:
                if net["name"] in reconnect if reconnect is not None else net.get("autoconnect"):
                    self.send({"op": "connect", "network": net["name"]})
            self.emit({"ev": "core", "running": True, "version": self.version})
        elif kind in ("session.new", "session.update"):
            self._bind(ev)
        elif kind in ("server", "nick", "server.close"):
            if kind == "server.close":
                self.servers.pop(ev["srv"], None)
            else:
                self.servers.setdefault(ev["srv"], {}).update({k: v for k, v in ev.items() if k != "ev"})
            self.emit(ev)
        elif kind == "lag":
            if ev["srv"] in self.servers:
                self.servers[ev["srv"]]["lag"] = ev["ms"]
                self.emit(ev)
        elif kind == "modules":
            self.modules = ev["modules"]
            for m in self.modules:
                path = Path(m["file"] or "")
                if path.suffix == ".so" and path.is_absolute() and path.parent != self.addons:
                    self.plugdir = path.parent
            self.emit({"ev": "modules"})
        elif "sid" in ev:
            self._session_event(kind, ev)
        elif kind in PASS:
            self._remember(kind, ev)
            self.emit(ev)

    def _session_event(self, kind: str, ev: dict[str, Any]) -> None:
        sess = self.sessions.get(ev["sid"])
        if not sess:
            return
        buffer, users = sess["buffer"], sess["users"]
        out = {k: v for k, v in ev.items() if k != "sid"} | {"buffer": buffer}
        if kind == "print":
            what = kind_of(ev.get("event"))
            for text in ev["text"].rstrip("\n").split("\n"):
                line = self.store.add_line(buffer, ev["ts"], ev["level"], text, what)
                self.emit({"ev": "line", "buffer": buffer, "id": line, "ts": ev["ts"],
                           "level": ev["level"], "kind": what, "text": text})
            return
        if kind == "session.close":
            del self.sessions[ev["sid"]]
            self.emit({"ev": "buffer.close", "buffer": buffer})
            return
        if kind in ("topic", "modes"):
            if sess[kind] == (ev[kind] or ""):
                return
            sess[kind] = ev[kind] or ""
        elif kind == "parted":
            sess["joined"] = False
            users.clear()
        elif kind in ("user.add", "user.update"):
            user = {k: ev[k] for k in ("nick", "prefix", "host", "account", "away", "me")}
            if users.get(ev["nick"]) == user:
                return
            users[ev["nick"]] = user
        elif kind == "user.del":
            users.pop(ev["nick"], None)
        elif kind == "user.clear":
            users.clear()
        elif kind not in PASS:
            return
        self.emit(out)

    def _remember(self, kind: str, ev: dict[str, Any]) -> None:
        if kind == "menu":
            self.menus[(ev["path"], ev["label"])] = ev
        elif kind == "menu.del":
            self.menus.pop((ev["path"], ev["label"]), None)
        elif kind == "ask":
            self.asks[ev["id"]] = ev
        elif kind == "dcc":
            self.dccs[ev["id"]] = ev
        elif kind == "dcc.del":
            self.dccs.pop(ev["id"], None)

    def module_state(self) -> dict[str, Any]:
        """Loaded modules, files that could be loaded, and who has a FiSH key (never the key)."""
        loaded = [{**m, "own": Path(m["file"] or "").suffix in SCRIPTS, "file": Path(m["file"] or "").name}
                  for m in self.modules]
        names = {m["file"] for m in loaded}
        builtin = sorted(str(p) for p in self.plugdir.glob("*.so") if p.name not in names) if self.plugdir else []
        files = sorted(p.name for p in self.addons.iterdir() if p.suffix in SCRIPTS and p.name not in names)
        keys = configparser.RawConfigParser(strict=False, interpolation=None, delimiters=("=",))
        try:
            keys.read_string((self.dir / "addon_fishlim.conf").read_text("utf-8", "replace"))
        except (OSError, configparser.Error):
            pass
        return {"modules": loaded, "files": files, "builtin": builtin,
                "fish": [{"target": s.replace("~", "[").replace("!", "]"), "mode": "CBC" if keys.get(s, "mode", fallback="1") == "2" else "ECB"}
                         for s in keys.sections()]}

    def add_script(self, name: Any, text: Any, replace: bool) -> None:
        """Store a script from the app in data/addons."""
        if not isinstance(name, str) or not re.fullmatch(r"[\w][\w.+-]{0,80}\.(py|lua)", name):
            raise ValueError("Nur .py- und .lua-Dateien ohne Leerzeichen im Namen.")
        if not isinstance(text, str) or len(text.encode()) > MAX_SCRIPT:
            raise ValueError("Das Skript ist größer als 512 KB.")
        path = self.addons / name
        if path.exists() and not replace:
            raise FileExistsError(f"{name} gibt es schon.")
        write_private(path, text.encode())

    def load_scripts(self, buffer: int = 0, renew: Iterable[str] = ()) -> None:
        """Load every script in data/addons that is not running yet; renew restarts changed ones."""
        sid = self.status_sid(self.sid_for(buffer) or next(iter(self.sessions), 0))
        if not sid:
            return
        for name in sorted(p.name for p in self.addons.iterdir() if p.suffix in SCRIPTS):
            on = any(Path(m["file"] or "").name == name for m in self.modules)
            if not on or name in renew:
                self.send({"op": "input", "sid": sid, "text": f"/{'reload' if on else 'load'} {name}"})

    def add_fish_keys(self, keys: dict[str, tuple[str, str]]) -> int:
        """Store imported keys through the plugin, which encrypts them. Keys that exist stay."""
        sid = next(iter(self.sessions), 0)
        known = {f["target"].lower() for f in self.module_state()["fish"]}
        new = {t: k for t, k in keys.items() if t.lower() not in known}
        for target, (mode, key) in new.items():
            if not sid or not self.send({"op": "input", "sid": sid, "text": f"/setkey {target} {mode}:{key}"}):
                return 0
        return len(new)

    def snapshot(self) -> dict[str, Any]:
        return {"running": self.ready.is_set(), "version": self.version,
                "open": [self.buffer_state(sid) for sid in self.sessions],
                "servers": list(self.servers.values()), "menus": list(self.menus.values()),
                "asks": list(self.asks.values()), "dccs": list(self.dccs.values())}
