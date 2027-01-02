"""YAML configuration.

gateway.yaml  how the container itself runs; edited by hand, never rewritten
client.yaml   identity, networks, core and app settings; written by the app
"""
from __future__ import annotations

import ipaddress
import logging
import os
import re
from pathlib import Path
from typing import Any, Callable

import yaml

from .crypto import ENC_PREFIX, Vault, write_private

log = logging.getLogger("ngpre.config")

LOGIN = {"none": 0, "msg_nickserv": 1, "nickserv": 2, "sasl": 6, "pass": 7, "challengeauth": 8,
         "sasl_external": 10, "scram-sha-1": 11, "scram-sha-256": 12, "scram-sha-512": 13}

GATEWAY_DEFAULTS: dict[str, Any] = {
    "listen": {"host": "0.0.0.0", "port": 7697},
    "tls": {"cert": "", "key": "", "names": ["localhost"]},
    "auth": {"remember_days": 30, "session_hours": 12, "max_failures": 5, "lock_seconds": 60},
    "web": {"enabled": False, "port": 7698, "trusted_proxies": []},
    "history": {"keep_days": 0, "max_lines_per_buffer": 0},
}

CLIENT_DEFAULTS: dict[str, Any] = {
    "identity": {"nick": "NGpreUser", "nick2": "NGpreUser_", "nick3": "NGpreUser__",
                 "username": "ngpre", "realname": "NGpre-IRC-Client"},
    "networks": [{"name": "NGpre", "servers": ["irc.ngp.re:+6697"], "channels": ["#NGPre.Talk"],
                  "autoconnect": True}],
    "core": {},
    "ui": {},
}

IDENTITY_KEYS = {"nick": "irc_nick1", "nick2": "irc_nick2", "nick3": "irc_nick3",
                 "username": "irc_user_name", "realname": "irc_real_name"}
NET_TEXT = ("nick", "nick2", "user", "realname", "encoding")
# the frontend needs these to stay as they are
CORE_LOCKED = {"text_replay", "irc_logging", "gui_tab_server", "gui_slist_skip", *IDENTITY_KEYS.values()}


class ConfigError(ValueError):
    pass


def _clean(value: Any, what: str, limit: int = 400) -> str:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        raise ConfigError(f"{what}: Text erwartet")
    text = str(value)
    if len(text) > limit or any(ord(c) < 32 or ord(c) == 127 for c in text):
        raise ConfigError(f"{what}: zu lang oder mit Steuerzeichen")
    return text


def parse_server(value: Any) -> str:
    """'host', 'host:+6697', 'host/6697' or '[v6]:6697' -> the core's 'host/+port'."""
    text = _clean(value, "servers", 200).strip()
    m = re.fullmatch(r"\[([0-9A-Fa-f:.]+)\](?:[:/]\+?(\d+))?", text) or \
        re.fullmatch(r"([^\s:/\[\]]+)(?:[:/]\+?(\d+))?", text)
    if not m:
        raise ConfigError(f"servers: '{text}' ist keine gültige Adresse (host:+port)")
    port = int(m[2] or 6697)
    if not 1 <= port <= 65535:
        raise ConfigError(f"servers: Port {port} ist ungültig")
    return f"{m[1]}/+{port}"


def check_network(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ConfigError("networks: jeder Eintrag braucht name und servers")
    known = {"name", "servers", "channels", "commands", "autoconnect", "login", "password",
             "allow_invalid_cert", "proxy", *NET_TEXT}
    if unknown := set(raw) - known:
        raise ConfigError(f"networks: unbekannt: {', '.join(sorted(map(str, unknown)))}")
    net: dict[str, Any] = {"name": _clean(raw.get("name", ""), "name", 100).strip()}
    if not net["name"]:
        raise ConfigError("networks: name fehlt")
    for key in ("servers", "channels", "commands"):
        items = raw.get(key) or []
        if not isinstance(items, list):
            raise ConfigError(f"{key}: Liste erwartet")
        net[key] = [_clean(i, key).strip() for i in items]
    if not net["servers"]:
        raise ConfigError(f"{net['name']}: mindestens ein Server fehlt")
    for server in net["servers"]:
        parse_server(server)
    for key in NET_TEXT:
        if raw.get(key):
            net[key] = _clean(raw[key], key, 200)
    for key in ("autoconnect", "allow_invalid_cert", "proxy"):
        if not isinstance(raw.get(key, False), bool):
            raise ConfigError(f"{key}: true oder false erwartet")
        if raw.get(key):
            net[key] = True
    login = raw.get("login", "none")
    if login not in LOGIN:
        raise ConfigError(f"login: '{login}' unbekannt, möglich: {', '.join(LOGIN)}")
    if login != "none":
        net["login"] = login
    if raw.get("password"):
        net["password"] = _clean(raw["password"], "password", 2000)
    return net


def check_client(raw: Any) -> dict[str, Any]:
    raw = raw or {}
    if not isinstance(raw, dict):
        raise ConfigError("client.yaml: Zuordnung erwartet")
    if unknown := set(raw) - set(CLIENT_DEFAULTS):
        raise ConfigError(f"client.yaml: unbekannt: {', '.join(sorted(map(str, unknown)))}")
    for key, kind in (("identity", dict), ("networks", list), ("core", dict), ("ui", dict)):
        if raw.get(key) is not None and not isinstance(raw[key], kind):
            raise ConfigError(f"{key}: falscher Aufbau")
    identity = dict(CLIENT_DEFAULTS["identity"])
    for key, value in (raw.get("identity") or {}).items():
        if key not in IDENTITY_KEYS:
            raise ConfigError(f"identity: '{key}' unbekannt")
        identity[key] = _clean(value, key, 120)
    if identity["realname"] == "NGpre IRC Client":      # the default before 0.3
        identity["realname"] = CLIENT_DEFAULTS["identity"]["realname"]
    for key in ("nick", "nick2", "nick3", "username"):
        if not identity[key] or " " in identity[key]:
            raise ConfigError(f"identity: {key} darf nicht leer sein oder Leerzeichen enthalten")
    nets = raw.get("networks")
    nets = [check_network(n) for n in (CLIENT_DEFAULTS["networks"] if nets is None else nets)]
    names = [n["name"].lower() for n in nets]
    if len(set(names)) != len(names):
        raise ConfigError("networks: Namen müssen eindeutig sein")
    core = {}
    for key, value in (raw.get("core") or {}).items():
        if not re.fullmatch(r"[a-z0-9_]+", str(key)) or key in CORE_LOCKED:
            raise ConfigError(f"core: '{key}' ist nicht einstellbar")
        core[key] = int(value) if isinstance(value, bool) else _clean(value, key)
    return {"identity": identity, "networks": nets, "core": core, "ui": raw.get("ui") or {}}


def load_gateway(path: Path) -> dict[str, Any]:
    raw = (yaml.safe_load(path.read_text("utf-8")) if path.exists() else None) or {}
    if not isinstance(raw, dict):
        raise ConfigError("gateway.yaml: Zuordnung erwartet")
    merged = {}
    for section, defaults in GATEWAY_DEFAULTS.items():
        given = raw.get(section) or {}
        if not isinstance(given, dict) or set(given) - set(defaults):
            raise ConfigError(f"gateway.yaml: {section} prüfen")
        for key, value in given.items():
            if type(value) is not type(defaults[key]):
                raise ConfigError(f"gateway.yaml: {section}.{key} hat den falschen Typ")
        merged[section] = {**defaults, **given}
    for proxy in merged["web"]["trusted_proxies"]:
        try:
            ipaddress.ip_network(str(proxy), strict=False)
        except ValueError:
            raise ConfigError(f"gateway.yaml: web.trusted_proxies: '{proxy}' ist keine Adresse") from None
    if (wanted := os.environ.get("NGPRE_WEB", "").strip().lower()) in ("1", "true", "yes", "on", "ja"):
        merged["web"]["enabled"] = True
    elif wanted in ("0", "false", "no", "off", "nein"):
        merged["web"]["enabled"] = False
    for name, key in (("NGPRE_HISTORY_DAYS", "keep_days"), ("NGPRE_HISTORY_LINES", "max_lines_per_buffer")):
        if not (given := os.environ.get(name, "").strip()):
            continue            # empty: gateway.yaml decides
        good = given.isascii() and given.isdigit() and len(given) < 10
        if not good:            # a typo must never delete anything
            log.warning("%s=%s ist keine ganze Zahl ab 0. Diese Grenze bleibt aus.", name, given)
        merged["history"][key] = int(given) if good else 0
    if unknown := set(raw) - set(GATEWAY_DEFAULTS):
        raise ConfigError(f"gateway.yaml: unbekannt: {', '.join(sorted(map(str, unknown)))}")
    return merged


class ClientConfig:
    def __init__(self, path: Path, vault: Vault):
        self.path = path
        self.vault = vault
        raw = yaml.safe_load(path.read_text("utf-8")) if path.exists() else None
        self.data = check_client(raw)
        plain = any(self._is_plain(n.get("password", "")) for n in self.data["networks"])
        for net in self.data["networks"]:
            keys = [c.partition(",")[2] for c in net["channels"]]
            plain |= any(self._is_plain(k) for k in keys)
            net["channels"] = [self._channel(c, vault.open_secret) if k.startswith(ENC_PREFIX) else c
                               for c, k in zip(net["channels"], keys)]
        if not path.exists() or plain:
            self.save()         # also replaces plain text passwords by encrypted ones

    @staticmethod
    def _is_plain(value: str) -> bool:
        return bool(value) and not value.startswith((ENC_PREFIX, "env:"))

    @staticmethod
    def _channel(entry: str, change: Callable[[str], str]) -> str:
        name, _, key = entry.partition(",")
        return f"{name},{change(key)}" if key else name

    def save(self) -> None:
        for net in self.data["networks"]:
            if self._is_plain(net.get("password", "")):
                net["password"] = self.vault.seal_secret(net["password"])
        text = "# Wird von der App geschrieben. Von Hand ändern geht auch, danach den Container neu starten.\n"
        # channel keys are encrypted in the file only, the app shows and edits them
        nets = [{**n, "channels": [self._channel(c, self.vault.seal_secret) for c in n["channels"]]} for n in self.data["networks"]]
        text += yaml.safe_dump({**self.data, "networks": nets}, allow_unicode=True, sort_keys=False)
        write_private(self.path, text.encode())

    def update(self, changes: dict[str, Any]) -> None:
        """Apply changes from the app. A network without 'password' keeps its old one."""
        if "networks" in changes and isinstance(changes["networks"], list):
            old = {n["name"]: n.get("password") for n in self.data["networks"]}
            nets = []
            for net in changes["networks"]:
                if isinstance(net, dict):
                    net = {k: v for k, v in net.items() if k != "has_password"}
                    was = net.pop("old_name", net.get("name"))
                    if "password" not in net and old.get(was):
                        net["password"] = old[was]
                nets.append(net)
            changes = {**changes, "networks": nets}
        self.data = check_client({**self.data, **changes})
        self.save()

    def public(self) -> dict[str, Any]:
        """What the app may see: everything except passwords."""
        nets = [{**{k: v for k, v in n.items() if k != "password"}, "has_password": bool(n.get("password"))}
                for n in self.data["networks"]]
        return {**self.data, "networks": nets}

    def core_networks(self) -> list[dict[str, Any]]:
        out = []
        for net in self.data["networks"]:
            item = {**net, "servers": [parse_server(s) for s in net["servers"]],
                    "login": LOGIN[net.get("login", "none")]}
            if net.get("password"):
                item["password"] = self.vault.open_secret(net["password"])
            out.append(item)
        return out

    def core_prefs(self) -> dict[str, Any]:
        prefs = {"dcc_auto_recv": 0, **self.data["core"]}
        prefs.update({IDENTITY_KEYS[k]: v for k, v in self.data["identity"].items()})
        return prefs
