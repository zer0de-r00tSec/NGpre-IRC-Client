"""Command menus from YAML: the shipped ones plus config/menus. A file there replaces the shipped one of the same name."""
from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

import yaml

from .crypto import write_private

log = logging.getLogger("ngpre.menus")
SHIPPED = Path(__file__).parent / "menus"
PLACES = ("bar", "text", "nick")
MAX_BYTES, MAX_ENTRIES, MAX_DEPTH = 256 * 1024, 2000, 4


class MenuError(ValueError):
    pass


def _text(value: Any, what: str, limit: int = 400) -> str:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)) or not str(value).strip():
        raise MenuError(f"{what}: Text erwartet")
    text = str(value)
    if len(text) > limit or any(ord(c) < 32 or ord(c) == 127 for c in text):
        raise MenuError(f"{what}: zu lang oder mit Steuerzeichen")
    return text


def _entries(raw: Any, where: str, left: list[int], depth: int = 1) -> list[Any]:
    if not isinstance(raw, list):
        raise MenuError(f"{where}: items muss eine Liste sein")
    if depth > MAX_DEPTH:
        raise MenuError(f"{where}: höchstens {MAX_DEPTH} Ebenen")
    out: list[Any] = []
    for item in raw:
        left[0] -= 1
        if left[0] < 0:
            raise MenuError(f"höchstens {MAX_ENTRIES} Einträge")
        if item == "-":
            out.append("-")
            continue
        if not isinstance(item, dict):
            raise MenuError(f"{where}: Eintrag braucht label und cmd oder items")
        label = _text(item.get("label"), f"{where}: label", 80)
        if unknown := set(item) - {"label", "cmd", "help", "items", "nicks", "channel", "send"}:
            raise MenuError(f"{label}: unbekannt: {', '.join(sorted(map(str, unknown)))}")
        if ("cmd" in item) == ("items" in item):
            raise MenuError(f"{label}: entweder cmd oder items")
        entry: dict[str, Any] = {"label": label}
        for key in ("cmd", "help", "channel"):
            if key in item:
                entry[key] = _text(item[key], f"{label}: {key}")
        if "send" in item:
            if not isinstance(item["send"], bool) or "cmd" not in item:
                raise MenuError(f"{label}: send ist true oder false und gehört zu cmd")
            entry["send"] = item["send"]
        if "nicks" in item:
            if not isinstance(item["nicks"], list) or "items" not in item:
                raise MenuError(f"{label}: nicks ist eine Liste und gehört zu items")
            entry["nicks"] = [_text(n, f"{label}: nicks", 64) for n in item["nicks"]]
        if "items" in item:
            entry["items"] = _entries(item["items"], label, left, depth + 1)
        out.append(entry)
    return out


def _read(path: Path) -> dict[str, Any] | None:
    with path.open("rb") as file:
        return parse(file.read(MAX_BYTES + 1))


def parse(data: bytes) -> dict[str, Any] | None:
    if len(data) > MAX_BYTES:
        raise MenuError("Datei ist zu groß")
    raw = yaml.safe_load(data.decode("utf-8"))
    if raw is None:
        return None                     # an empty file switches the shipped one off
    if not isinstance(raw, dict) or set(raw) - {"menu", "where", "items"}:
        raise MenuError("erlaubt sind menu, where und items")
    where = raw.get("where", ["bar"])
    if not isinstance(where, list) or not where or any(p not in PLACES for p in where):
        raise MenuError(f"where: Liste aus {', '.join(PLACES)}")
    return {"menu": _text(raw.get("menu"), "menu", 40), "where": where,
            "items": _entries(raw.get("items"), "items", [MAX_ENTRIES])}


def _merge(into: list[Any], new: list[Any]) -> None:
    """Submenus with the same label become one, so that an extra file can add to a bot."""
    for entry in new:
        same = next((e for e in into if isinstance(e, dict) and isinstance(entry, dict) and "items" in e
                     and "items" in entry and e["label"] == entry["label"]), None)
        if same:
            _merge(same["items"], entry["items"])
            same.update({k: v for k, v in entry.items() if k in ("nicks", "channel", "help")})
        else:
            into.append(entry)


def load_menus(own: Path, shipped: Path = SHIPPED) -> dict[str, Any]:
    files = {p.name: p for folder in (shipped, own) for p in sorted(folder.glob("*.yaml"))}
    menus: dict[tuple, dict[str, Any]] = {}
    errors = []
    for name in sorted(files):
        try:
            menu = _read(files[name])
        except (MenuError, OSError, UnicodeDecodeError, yaml.YAMLError, RecursionError) as exc:
            mark = getattr(exc, "problem_mark", None)
            reason = f"Zeile {mark.line + 1}: YAML-Fehler" if mark else str(exc)
            errors.append(f"{name}: {reason}")
            log.warning("Menü %s", errors[-1])
            continue
        if menu:
            key = (menu["menu"], tuple(sorted(set(menu["where"]))))
            if key in menus:
                _merge(menus[key]["items"], menu["items"])
            else:
                menus[key] = menu
    return {"menus": list(menus.values()), "errors": errors}


def add_menus(own: Path, files: dict[str, Any]) -> None:
    """Store menu files from the app; all are checked first, so a bad one changes nothing."""
    for name, text in files.items():
        if not re.fullmatch(r"\w[\w.-]{0,80}\.yaml", name) or not isinstance(text, str):
            raise ValueError(f"{name}: Nur .yaml-Dateien ohne Leerzeichen im Namen.")
        try:
            parse(text.encode())
        except (MenuError, yaml.YAMLError, RecursionError) as exc:
            raise ValueError(f"{name}: {exc}")
    own.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        write_private(own / name, text.encode())
