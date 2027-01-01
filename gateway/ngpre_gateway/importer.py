"""Takes over networks, nicks and FiSH keys from other IRC clients.

Formats, checked against the sources and docs of the clients:
  ZoiteChat, HexChat, XChat   servlist.conf, *chat.conf, addon_fishlim.conf
  mIRC                        mirc.ini, servers.ini, perform.ini, channels.ini, blow.ini
  irssi                       config, blow.ini
  WeeChat                     irc.conf, sec.conf

Passwords never leave this module except sealed. What the app gets to see comes from Import.preview().
"""
from __future__ import annotations

import base64
import codecs
import hashlib
import re
import warnings
from dataclasses import dataclass, field
from typing import Any, Callable

from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from .config import LOGIN, ConfigError, check_network, parse_server

with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    try:
        from cryptography.hazmat.decrepit.ciphers.algorithms import Blowfish
    except ImportError:
        Blowfish = algorithms.Blowfish

MAX_NETWORKS, MAX_SERVERS, MAX_KEYS = 1000, 20, 2000
PLAIN_PORTS = {194, 7000, *range(6660, 6670)}
LOGIN_NAMES = {number: name for name, number in LOGIN.items()} | {3: "nickserv", 4: "msg_nickserv"}
# everything else could run programs, load files or needs the scripting of the other client
COMMANDS = {"msg", "notice", "mode", "umode", "ctcp", "away", "quote", "raw", "nickserv", "ns", "chanserv", "cs", "hostserv", "hs",
            "memoserv", "ms", "botserv", "bs"}
SECRET = re.compile(r"pass|identify|\b(?:oper|auth|login|register|ghost|recover|regain|release|invite|key|secret|token|setkey)\b", re.I)
IDENTIFY = re.compile(r"(?:(?:msg|quote|raw|privmsg)\s+)*(?:nickserv|ns)(?:@\S+)?\s+:?(?:identify|id)\s+(\S+(?:\s+\S+)?)\s*", re.I)


class ImportFailed(ValueError):
    pass


@dataclass
class Net:
    name: str
    data: dict[str, Any] = field(default_factory=dict)
    password: str = ""
    notes: list[str] = field(default_factory=list)
    used: bool = False              # set up by the person, not only part of a shipped list

    def note(self, text: str) -> None:
        if text not in self.notes:
            self.notes.append(text)

    def server(self, host: str, port: int = 0, tls: bool = False) -> None:
        """Everything here runs over TLS, so a plain port needs another one."""
        host = host.strip("[] ")
        if not host:
            return
        if not tls and (not port or port in PLAIN_PORTS):
            self.note(f"War ohne TLS{f' auf Port {port}' if port else ''} eingetragen, jetzt mit TLS auf Port 6697.")
            port = 6697
        elif not tls:
            self.note(f"War ohne TLS eingetragen. Port {port} muss TLS können, sonst bitte anpassen.")
        value = f"[{host}]:+{port or 6697}" if ":" in host else f"{host}:+{port or 6697}"
        try:
            parse_server(value)
        except ConfigError:
            self.note("Eine Serveradresse war ungültig und fehlt.")
            return
        servers = self.data.setdefault("servers", [])
        if value not in servers and len(servers) < MAX_SERVERS:
            servers.append(value)

    def channel(self, name: str, key: str = "") -> None:
        name, key = name.strip(), key.strip()
        if not name or re.search(r"[\s,\x00-\x1f]", name):
            return
        if name[0] not in "#&+!":
            name = "#" + name
        channels = self.data.setdefault("channels", [])
        if name.lower() not in {c.split(",")[0].lower() for c in channels}:
            channels.append(f"{name},{key}" if key and not re.search(r"[\s,]", key) else name)
            self.used = True

    def channels(self, names: str, keys: str = "") -> None:
        given = keys.split(",")
        for i, name in enumerate(names.split(",")):
            self.channel(name, given[i] if i < len(given) else "")

    def login(self, kind: str, password: str) -> None:
        if password and self.data.get("login"):
            self.note("Es gab zwei Passwörter. Übernommen ist nur das erste.")
            return
        self.data["login"], self.password, self.used = kind, password, True

    def command(self, text: str) -> None:
        text = text.strip().lstrip("/^-").strip()
        if not text:
            return
        self.used = True
        words = text.split()
        verb = words[0].lower()
        if found := IDENTIFY.fullmatch(text):
            self.login("msg_nickserv", found[1])
        elif verb in ("join", "j") and len(words) > 1 and not re.search(r"[$%|]", text):
            self.channels(words[1], words[2] if len(words) > 2 else "")
        elif verb not in COMMANDS or re.search(r"[$%|{}]", text) or SECRET.search(text):
            target = f" {words[1]}" if verb in ("msg", "notice") and len(words) > 1 else ""
            why = "enthält vielleicht ein Passwort" if SECRET.search(text) else "läuft hier so nicht"
            self.note(f"Befehl /{verb[:20]}{target[:40]} fehlt, er {why}.")
        else:
            self.data.setdefault("commands", []).append(text)

    def text(self, key: str, value: str | None) -> None:
        if value and value.strip():
            self.data[key] = value.strip()

    def encoding(self, value: str) -> None:
        name = (value.split() or [""])[0]
        try:
            if name and codecs.lookup(name).name != "utf-8":
                self.data["encoding"] = name
        except LookupError:
            pass


@dataclass
class Import:
    client: str = ""
    nets: dict[str, Net] = field(default_factory=dict)
    identity: dict[str, str] = field(default_factory=dict)
    keys: dict[str, tuple[str, str]] = field(default_factory=dict)      # target -> (mode, key)
    notes: list[str] = field(default_factory=list)

    def net(self, name: str) -> Net:
        name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()[:100] or "Ohne Namen"
        if len(self.nets) >= MAX_NETWORKS and name.lower() not in self.nets:
            raise ImportFailed(f"Mehr als {MAX_NETWORKS} Netze")
        return self.nets.setdefault(name.lower(), Net(name))

    def find(self, name: str) -> Net | None:
        return self.nets.get(name.strip().lower())

    def fish(self, target: str, value: str, cbc: bool = False) -> None:
        key = unlock_fish(value)
        if key and key[:4].lower() in ("cbc:", "ecb:"):
            cbc, key = key[:4].lower() == "cbc:", key[4:]
        target = target.strip()
        if not key or not target or re.search(r"\s", target) or re.search(r"[\x00-\x1f]|^\s|\s$", key):
            self.notes.append(f"FiSH-Schlüssel für {target[:60] or '?'} ließ sich nicht lesen.")
        elif target.lower() in {t.lower() for t in self.keys}:
            self.notes.append(f"Für {target[:60]} gab es mehrere FiSH-Schlüssel. Übernommen ist nur der erste.")
        elif len(self.keys) < MAX_KEYS:
            self.keys[target] = ("cbc" if cbc else "ecb", key)

    def finish(self) -> "Import":
        for name, net in list(self.nets.items()):
            if not net.data.get("servers"):
                if net.used:
                    self.notes.append(f"{net.name}: Es steht kein Server dabei, darum fehlt das Netz.")
                del self.nets[name]
                continue
            # the core only uses a network's own user name together with its own nick
            if net.data.get("login", "").startswith(("sasl", "scram")):
                net.data.setdefault("nick", self.identity.get("nick", ""))
                net.data.setdefault("user", self.identity.get("username", ""))
            net.data = {k: v for k, v in net.data.items() if v}
            try:
                check_network({"name": net.name, **net.data})
            except ConfigError as exc:
                self.notes.append(f"{net.name}: {exc}")
                del self.nets[name]
        self.identity = {k: v[:120] for k, v in self.identity.items() if v and (k == "realname" or " " not in v)
                         and not re.search(r"[\x00-\x1f\x7f]", v)}
        if not (self.nets or self.keys or self.identity):
            raise ImportFailed("In diesen Dateien steht nichts, was sich übernehmen lässt.")
        return self

    def preview(self, known: set[str], known_keys: set[str]) -> dict[str, Any]:
        """Names and numbers only, never a password or a key."""
        nets = []
        for net in self.nets.values():
            channels = net.data.get("channels", [])
            nets.append({"name": net.name, "servers": net.data["servers"], "used": net.used, "exists": net.name.lower() in known,
                         "channels": [c.split(",")[0] for c in channels], "channel_keys": sum("," in c for c in channels),
                         "commands": len(net.data.get("commands", [])), "nick": net.data.get("nick", ""), "autoconnect": bool(net.data.get("autoconnect")),
                         "password": bool(net.password), "notes": net.notes})
        return {"client": self.client, "networks": nets, "identity": self.identity, "notes": self.notes,
                "fish": [{"target": t, "mode": m.upper(), "exists": t.lower() in known_keys} for t, (m, _) in self.keys.items()]}

    def merge(self, current: list[dict[str, Any]], names: set[str], seal: Callable[[str], str]) -> list[dict[str, Any]]:
        """The network list with the chosen networks. Existing ones are only added to."""
        out = [dict(n) for n in current]
        by_name = {n["name"].lower(): n for n in out}
        for net in self.nets.values():
            if net.name not in names:
                continue
            old = by_name.get(net.name.lower())
            if old is None:
                old = {"name": net.name}
                out.append(old)
            for key, value in net.data.items():
                if key == "login":
                    continue
                if key == "channels":
                    have = {c.split(",")[0].lower() for c in old.get(key, [])}
                    old[key] = old.get(key, []) + [c for c in value if c.split(",")[0].lower() not in have]
                elif isinstance(value, list):
                    old[key] = old.get(key, []) + [v for v in value if v not in old.get(key, [])]
                elif old is not by_name.get(net.name.lower()) or key not in ("allow_invalid_cert", "autoconnect"):
                    old.setdefault(key, value)
            if net.data.get("login") and not old.get("password") and old.get("login", "none") == "none":
                old["login"] = net.data["login"]
                if net.password:
                    old["password"] = seal(net.password)        # sealed here, so "env:..." stays plain text
        return out


# ---------- Secrets ----------
FISH64 = "./0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"


def unlock_fish(value: str, password: bytes = b"blowinikey") -> str | None:
    """FiSH stores keys as '+OK ...', encrypted with a password that is the same everywhere."""
    if not value.startswith("+OK "):
        return value.strip() or None
    raw = value[4:].strip()
    try:
        if raw.startswith("*"):
            blob = base64.b64decode(raw[1:], validate=True)
            plain = _blowfish(password, modes.CBC(blob[:8]), blob[8:])
        else:
            if not raw or len(raw) % 12:
                return None
            blob = b""
            for i in range(0, len(raw), 12):
                right, left = (sum(FISH64.index(c) << (6 * n) for n, c in enumerate(part)) for part in (raw[i:i + 6], raw[i + 6:i + 12]))
                blob += (left & 0xffffffff).to_bytes(4, "big") + (right & 0xffffffff).to_bytes(4, "big")
            plain = _blowfish(password, modes.ECB(), blob)
        text = plain.split(b"\0")[0].decode()
    except (ValueError, UnicodeDecodeError):
        return None
    return text if text and text.isprintable() else None


def _blowfish(password: bytes, mode: Any, blob: bytes) -> bytes:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        d = Cipher(Blowfish(password), mode).decryptor()
    return d.update(blob) + d.finalize()


def unlock_zoitechat(value: str, user: str, folder: str) -> str | None:
    """ZoiteChat encrypts with the login name and its settings folder (servlist_password_encrypt_for_storage)."""
    if not value.startswith("enc:"):
        return value
    try:
        blob = base64.b64decode(value[4:], validate=True)
        if len(blob) <= 32 or not user or not folder:
            return None
        key = hashlib.pbkdf2_hmac("sha256", f"{user}|{folder}".encode(), blob[:16], 300000)
        d = Cipher(algorithms.AES(key), modes.CBC(blob[16:32])).decryptor()
        unpad = padding.PKCS7(128).unpadder()
        return (unpad.update(d.update(blob[32:]) + d.finalize()) + unpad.finalize()).decode()
    except (ValueError, UnicodeDecodeError):
        return None


# ---------- Readers ----------
def decode(data: bytes) -> str:
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", "replace")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", "replace")


def sections(text: str) -> dict[str, dict[str, str]]:
    """Forgiving INI reader: keeps '=', ';' and '%' in values, lower case names of sections and keys."""
    out: dict[str, dict[str, str]] = {}
    now = out.setdefault("", {})
    for line in text.splitlines():
        line = line.strip()
        if len(line) > 2 and line[0] == "[" and line[-1] == "]":
            now = out.setdefault(line[1:-1].strip(), {})
        elif "=" in line and line[0] not in "#;":
            key, value = line.split("=", 1)
            now.setdefault(key.strip().lower(), value.strip())
    return out


def section(ini: dict[str, dict[str, str]], name: str) -> dict[str, str]:
    return next((v for k, v in ini.items() if k.lower() == name), {})


def number(text: str) -> int:
    return int(text) if re.fullmatch(r"\d{1,5}", text or "") else 0


NEW_PASSWORD = "Passwort bitte neu eintragen"


def read_xchat(files: dict[str, str], out: Import, user: str, folder: str) -> None:
    for name, client in (("zoitechat.conf", "ZoiteChat"), ("hexchat.conf", "HexChat"), ("xchat.conf", "XChat")):
        if name in files:
            out.client = client
            prefs = dict(re.findall(r"^(\w+) = ?(.*?)\r?$", files[name], re.M))
            for key, old in (("nick", "irc_nick1"), ("nick2", "irc_nick2"), ("nick3", "irc_nick3"),
                             ("username", "irc_user_name"), ("realname", "irc_real_name")):
                out.identity[key] = prefs.get(old, prefs.get({"irc_user_name": "irc_username", "irc_real_name": "irc_realname"}.get(old, ""), ""))
            break
    out.client = out.client or "HexChat"
    for block in re.split(r"^N=", files.get("servlist.conf") or files.get("servlist_.conf") or "", flags=re.M)[1:]:
        title, *rest = block.splitlines()
        net = out.net(title)
        rows = [(r[0], r[2:].strip()) for r in rest if r[1:2] == "="]
        last = dict(rows)
        flags, kind = number(last.get("F", "")), number(last.get("L", ""))
        for code, value in rows:
            if code == "S":
                host, _, port = value.partition("/")
                net.server(host, number(port.lstrip("+")), port.startswith("+") or bool(flags & 4))
            elif code == "J":
                net.channels(*value.split(",", 1)) if value.count(",") == 1 else net.channel(value)
            elif code == "A":                                       # XChat: "#a,#b key1,key2"
                net.channels(*value.split(" ", 1))
        if not flags & 2:
            net.text("nick", last.get("I")), net.text("nick2", last.get("i"))
            net.text("user", last.get("U")), net.text("realname", last.get("R"))
        net.encoding(last.get("E", ""))
        if flags & 8:
            net.data["autoconnect"] = net.used = True
        if flags & 32:
            net.data["allow_invalid_cert"] = True
        net.used |= bool(flags & 64)
        login = LOGIN_NAMES.get(kind or 7)
        if last.get("P"):
            password = unlock_zoitechat(last["P"], user, folder)
            if login is None:
                net.note(f"Die Art der Anmeldung gibt es hier nicht. {NEW_PASSWORD}.")
            elif password is None:
                net.login(login, "")
                net.note(f"{NEW_PASSWORD}, es ist verschlüsselt und "
                         + ("ließ sich nicht lesen." if folder else "nur im Programm auf deinem Rechner lesbar."))
            else:
                net.login(login, password)
        elif last.get("B"):
            net.login("msg_nickserv", last["B"])
        elif flags & 128:
            net.login(login or "pass", "")
            net.note(f"{NEW_PASSWORD}, es liegt im Schlüsselbund des Systems.")
        elif flags & 256:
            net.login(login or "pass", "")
            net.note(f"{NEW_PASSWORD}, es wurde bisher jedes Mal abgefragt.")
        elif kind in (8, 10):
            net.login(login, "")
            if kind == 10:
                net.note("Das Zertifikat für die Anmeldung bitte selbst nach data/core/certs kopieren.")
        for code, value in rows:                # after the login, so that its password comes first
            if code == "C":
                net.command(value)
    for target, values in sections(files.get("addon_fishlim.conf", "")).items():
        if values.get("key"):
            out.fish(target.replace("~", "[").replace("!", "]"), values["key"], values.get("mode") == "2")


def read_mirc(files: dict[str, str], out: Import) -> None:
    out.client = "mIRC"
    main = sections(files.get("mirc.ini", ""))
    me = section(main, "mirc")
    out.identity = {"nick": me.get("nick", ""), "nick2": me.get("anick", ""), "username": me.get("email", "").split("@")[0],
                    "realname": me.get("user", "")}
    entry = re.compile(r"(.*?)SERVER:(\[[^\]]+\]|[^:]+)(?::([+\d,\s-]*))?(?::(.*?))?GROUP:(.*)")
    lines = [*section(sections(files.get("servers.ini", "")), "servers").values(), *section(main, "servers").values()]
    for line in [*lines, me.get("host", "")]:
        if not (m := entry.fullmatch(line)):
            continue
        net = out.net(m[5].split(":")[0] or m[1].split(":")[0] or m[2])
        ports = [p.strip() for p in (m[3] or "").split(",") if p.strip()]
        port = next((p for p in ports if p[0] == "+"), ports[0] if ports else "")
        net.server(m[2], number(port.lstrip("+").split("-")[0]), port.startswith("+"))
        if line == me.get("host"):
            net.used = True
        if secret := (m[4] or "").strip():
            if re.fullmatch(r"[A-Za-z0-9+/]{22,}={0,2}", secret) and len(secret) % 4 == 0:
                net.used = True                         # encoded since mIRC 7.33, the format is not public
                net.note(f"{NEW_PASSWORD}, mIRC speichert es verschlüsselt.")
            else:
                net.login("pass", secret)
    skipped = 0
    for ini in (main, sections(files.get("channels.ini", ""))):
        for title, values in ini.items():
            if title.lower() not in ("chanfolder", "channels"):
                continue
            for value in values.values():
                # n0=#channel,"description",password,"network",join on connect,minimize
                part = [p.strip().strip('"') for p in re.findall(r'(?:^|,)("[^"]*"|[^,]*)', value)] + [""] * 5
                net = out.find(part[3])
                if part[0][:1] not in ("#", "&"):
                    continue
                if part[4] == "1" and net:
                    net.channel(part[0], part[2])
                else:
                    skipped += 1
    if skipped:
        out.notes.append(f"{skipped} Channel-Favoriten ohne automatisches Betreten oder ohne Netz fehlen.")
    for value in section(sections(files.get("perform.ini", "")), "perform").values():
        name, _, commands = value.partition(",")
        if net := out.find(name):
            for command in re.split(r"\s\|\s", commands):
                net.command(command)
        elif commands.strip():
            out.notes.append(f"Perform für „{name[:60]}“ fehlt, hier gehören Befehle zu einem Netz.")


def read_blowini(text: str, out: Import) -> None:
    for title, values in sections(text).items():
        if not values.get("key"):
            continue
        target = title.rsplit(":", 1)[-1]               # "network:#channel"; here a key counts for all networks
        if target[:1] not in "#&":
            target = target.translate(str.maketrans("()~!", "[][]"))
        out.fish(target, values["key"], values.get("cbc") == "1")


def read_irssi(text: str, out: Import) -> None:
    out.client = "irssi"
    conf = _libconfig(text)
    core = (conf.get("settings") or {}).get("core") or {}
    out.identity = {"nick": core.get("nick", ""), "nick2": core.get("alternate_nick", ""), "username": core.get("user_name", ""),
                    "realname": core.get("real_name", "")}
    yes = lambda v: str(v).lower() in ("yes", "true", "on", "1")        # noqa: E731
    for raw in conf.get("servers") or []:
        net = out.net(raw.get("chatnet") or raw.get("ircnet") or raw.get("address", ""))
        tls = yes(raw.get("use_tls", raw.get("use_ssl", "no")))
        net.server(raw.get("address", ""), number(raw.get("port", "")), tls)
        if raw.get("password"):
            net.login("pass", raw["password"])
        if yes(raw.get("autoconnect")):
            net.data["autoconnect"] = net.used = True
        if tls and "tls_verify" in raw and not yes(raw["tls_verify"]):
            net.data["allow_invalid_cert"] = True
    for name, raw in (conf.get("chatnets") or conf.get("ircnets") or {}).items():
        net = out.net(name)
        net.text("nick", raw.get("nick")), net.text("user", raw.get("username")), net.text("realname", raw.get("realname"))
        kind = {"plain": "sasl", "external": "sasl_external"}.get(raw.get("sasl_mechanism", "").lower(), raw.get("sasl_mechanism", "").lower())
        if kind in LOGIN and (raw.get("sasl_password") or kind == "sasl_external"):
            net.login(kind, raw.get("sasl_password", ""))
            net.text("user", raw.get("sasl_username"))
        for command in re.split(r"(?<!\\);", raw.get("autosendcmd", "")):
            if not re.match(r"\s*/?\^?wait\b", command):
                net.command(command)
    for raw in conf.get("channels") or []:
        if yes(raw.get("autojoin")) and (net := out.find(raw.get("chatnet") or raw.get("ircnet") or "")):
            net.channel(raw.get("name", ""), raw.get("password", ""))


def _libconfig(text: str) -> dict[str, Any]:
    """irssi's config: key = "value"; groups in { } and lists in ( )."""
    tokens = re.findall(r'"(?:\\.|[^"\\])*"|#[^\n]*|[{}()=;,]|[^\s{}()=;,"#]+', text)
    tokens = [t for t in tokens if t[0] != "#"]
    at = 0

    def value(depth: int) -> Any:
        nonlocal at
        if depth > 20 or at >= len(tokens):
            raise ImportFailed("Die Datei von irssi ist beschädigt.")
        token = tokens[at]
        at += 1
        if token == "{":
            return group(depth + 1)
        if token == "(":
            items = []
            while at < len(tokens) and tokens[at] != ")":
                if tokens[at] in ",;":
                    at += 1
                else:
                    items.append(value(depth + 1))
            at += 1
            return items
        return re.sub(r"\\(.)", r"\1", token[1:-1]) if token[0] == '"' else token

    def group(depth: int) -> dict[str, Any]:
        nonlocal at
        found: dict[str, Any] = {}
        while at < len(tokens) and tokens[at] != "}":
            if tokens[at] in ",;":
                at += 1
                continue
            key = value(depth)
            if at < len(tokens) and tokens[at] == "=":
                at += 1
                found[str(key)] = value(depth)
        at += 1
        return found
    return _shape(group(0))


def _shape(conf: dict[str, Any]) -> dict[str, Any]:
    """Only what the reader expects: lists of groups of texts."""
    flat = lambda d: {k: v for k, v in d.items() if isinstance(v, str)}      # noqa: E731
    out: dict[str, Any] = {}
    for key, value in conf.items():
        if key in ("servers", "channels") and isinstance(value, list):
            out[key] = [flat(v) for v in value if isinstance(v, dict)]
        elif key in ("chatnets", "ircnets", "settings") and isinstance(value, dict):
            out[key] = {k: flat(v) for k, v in value.items() if isinstance(v, dict)}
    return out


def read_weechat(files: dict[str, str], out: Import) -> None:
    out.client = "WeeChat"
    strip = lambda v: re.sub(r"\\(.)", r"\1", v[1:-1]) if len(v) > 1 and v[0] == v[-1] == '"' else v       # noqa: E731
    ini = sections(files["irc.conf"])
    base = {k: strip(v) for k, v in section(ini, "server_default").items()}
    secure = {k: strip(v) for k, v in section(sections(files.get("sec.conf", "")), "data").items()}
    locked = secure.get("__passphrase__") == "on"
    servers: dict[str, dict[str, str]] = {}
    for key, value in section(ini, "server").items():
        name, _, option = key.rpartition(".")
        servers.setdefault(name, {})[option] = strip(value)

    def secret(net: Net, value: str) -> str:
        """Passwords may point to sec.conf or to the environment."""
        if "${" not in value:
            return value
        found = re.fullmatch(r"\$\{sec\.data\.([^}]+)\}", value)
        if found and not locked and found[1].lower() in secure:
            return secure[found[1].lower()]
        net.note(f"{NEW_PASSWORD}, es ist in WeeChat mit einer Passphrase geschützt oder kommt von außerhalb.")
        return ""
    nicks = base.get("nicks", "").split(",") + [""] * 3
    out.identity = {"nick": nicks[0], "nick2": nicks[1], "nick3": nicks[2], "username": base.get("username", ""), "realname": base.get("realname", "")}
    out.identity = {k: v for k, v in out.identity.items() if "${" not in v}
    for name, own in servers.items():
        net, conf = out.net(name), {**base, **own}
        tls = conf.get("tls", conf.get("ssl", ""))
        for address in conf.get("addresses", "").split(","):
            host, _, port = address.strip().partition("/")
            net.server(host, number(port), tls == "on" or (not tls and number(port) not in PLAIN_PORTS and bool(port)))
        mine = own.get("nicks", "").split(",") + [""]
        for key, value in (("nick", mine[0]), ("nick2", mine[1]), ("user", own.get("username")), ("realname", own.get("realname"))):
            if value and "${" not in value:
                net.text(key, value)
        if conf.get("autoconnect") == "on":
            net.data["autoconnect"] = net.used = True
        if conf.get("tls_verify", conf.get("ssl_verify")) == "off":
            net.data["allow_invalid_cert"] = True
        kind = {"plain": "sasl", "external": "sasl_external"}.get(conf.get("sasl_mechanism", "plain"), conf.get("sasl_mechanism", ""))
        if kind in LOGIN and conf.get("sasl_username") and (conf.get("sasl_password") or kind == "sasl_external"):
            net.login(kind, secret(net, conf.get("sasl_password", "")))
            net.text("user", conf["sasl_username"] if "${" not in conf["sasl_username"] else "")
        if conf.get("password"):
            net.login("pass", secret(net, conf["password"]))
        if "${" not in conf.get("autojoin", ""):
            net.channels(*(conf.get("autojoin", "").split(" ", 1)))
        elif conf.get("autojoin"):
            net.note("Die Channels kommen aus einer Variable und fehlen.")
        for command in re.split(r"(?<!\\);", conf.get("command", "")):
            net.command(command)


def read(raw: Any, user: str = "", folder: str = "") -> Import:
    """raw: file name -> base64. Which client it is follows from the names."""
    if not isinstance(raw, dict) or not raw or len(raw) > 20:
        raise ImportFailed("Keine Datei gewählt")
    files: dict[str, str] = {}
    try:
        for name, data in raw.items():
            files[str(name).lower()] = decode(base64.b64decode(data, validate=True))
    except (ValueError, TypeError):
        raise ImportFailed("Die Dateien sind beschädigt angekommen.") from None
    out = Import()
    if files.keys() & {"servlist.conf", "servlist_.conf", "hexchat.conf", "zoitechat.conf", "xchat.conf", "addon_fishlim.conf"}:
        read_xchat(files, out, user, folder)
    elif "irc.conf" in files:
        read_weechat(files, out)
    elif "config" in files:
        read_irssi(files["config"], out)
    elif files.keys() & {"mirc.ini", "servers.ini", "perform.ini", "channels.ini"}:
        read_mirc(files, out)
    elif "blow.ini" not in files:
        raise ImportFailed("Diese Dateien kenne ich nicht. Es gehen servlist.conf, mirc.ini, servers.ini, perform.ini, channels.ini, "
                           "blow.ini, addon_fishlim.conf, irc.conf von WeeChat und config von irssi.")
    if "blow.ini" in files:
        out.client = out.client or "FiSH"
        read_blowini(files["blow.ini"], out)
    return out.finish()
