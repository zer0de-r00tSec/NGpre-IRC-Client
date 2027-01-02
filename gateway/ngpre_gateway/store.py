"""Encrypted history, buffers and login tokens in SQLite."""
from __future__ import annotations

import hashlib
import json
import sqlite3
import time
from pathlib import Path
from typing import Any

from .crypto import Vault

SCHEMA = """
CREATE TABLE IF NOT EXISTS buffers(
  id INTEGER PRIMARY KEY, network TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
  key TEXT NOT NULL UNIQUE, last_read INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS lines(
  id INTEGER PRIMARY KEY AUTOINCREMENT, buffer INTEGER NOT NULL REFERENCES buffers(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL, level INTEGER NOT NULL, body BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS lines_buffer ON lines(buffer, id);
CREATE TABLE IF NOT EXISTS tokens(
  hash TEXT PRIMARY KEY, device TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Store:
    def __init__(self, path: Path, vault: Vault):
        self.vault = vault
        path.touch(mode=0o600, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;")
        self.db.executescript(SCHEMA)
        if "counter" not in {r["name"] for r in self.db.execute("PRAGMA table_info(buffers)")}:       # since 0.6.1
            self.db.execute("ALTER TABLE buffers ADD COLUMN counter INTEGER")
        if "kind" not in {r["name"] for r in self.db.execute("PRAGMA table_info(lines)")}:            # since 0.6.3
            self.db.execute("ALTER TABLE lines ADD COLUMN kind TEXT NOT NULL DEFAULT ''")

    def commit(self) -> None:
        self.db.commit()

    def close(self) -> None:
        self.db.commit()
        self.db.close()

    # --- buffers
    def buffer(self, network: str, name: str, kind: str) -> int:
        key = json.dumps([network.lower(), name.lower(), kind], ensure_ascii=False)
        row = self.db.execute("SELECT id FROM buffers WHERE key=?", (key,)).fetchone()
        if row:
            return row["id"]
        cur = self.db.execute("INSERT INTO buffers(network,name,kind,key) VALUES(?,?,?,?)",
                              (network, name, kind, key))
        return cur.lastrowid

    def buffers(self) -> list[dict[str, Any]]:
        return [dict(r) for r in self.db.execute(
            """SELECT b.id, b.network, b.name, b.kind, b.last_read, b.counter,
                 COALESCE((SELECT MAX(id) FROM lines WHERE buffer=b.id), 0) AS last_line,
                 (SELECT COUNT(*) FROM lines WHERE buffer=b.id AND id>b.last_read AND level>=2) AS unread,
                 (SELECT COUNT(*) FROM lines WHERE buffer=b.id AND id>b.last_read AND level=3) AS highlights
               FROM buffers b ORDER BY b.network, b.kind='server' DESC, b.name""")]

    def mark_read(self, buffer: int, line: int) -> None:
        self.db.execute("UPDATE buffers SET last_read=MAX(last_read,?) WHERE id=?", (line, buffer))

    def set_counter(self, buffer: int, on: bool | None) -> None:
        """Show the number of unread lines for this window; None follows the setting for all."""
        self.db.execute("UPDATE buffers SET counter=? WHERE id=?", (None if on is None else int(on), buffer))

    def delete_buffer(self, buffer: int) -> None:
        self.db.execute("DELETE FROM buffers WHERE id=?", (buffer,))

    # --- lines
    def add_line(self, buffer: int, ts: int, level: int, text: str, kind: str = "") -> int:
        return self.db.execute("INSERT INTO lines(buffer,ts,level,kind,body) VALUES(?,?,?,?,?)",
                               (buffer, ts, level, kind, self.vault.seal_line(text, buffer))).lastrowid

    def _line(self, r: sqlite3.Row) -> dict[str, Any]:
        return {"id": r["id"], "ts": r["ts"], "level": r["level"], "kind": r["kind"],
                "text": self.vault.open_line(r["body"], r["buffer"])}

    def history(self, buffer: int, before: int = 0, after: int = 0, limit: int = 200) -> dict[str, Any]:
        """Lines in reading order. Without before/after: the newest ones."""
        limit = max(1, min(limit, 500))
        if after:
            rows = self.db.execute("SELECT * FROM lines WHERE buffer=? AND id>? ORDER BY id LIMIT ?",
                                   (buffer, after, limit + 1)).fetchall()
            return {"lines": [self._line(r) for r in rows[:limit]], "more": len(rows) > limit}
        rows = self.db.execute("SELECT * FROM lines WHERE buffer=? AND id<? ORDER BY id DESC LIMIT ?",
                               (buffer, before or 2**62, limit + 1)).fetchall()
        return {"lines": [self._line(r) for r in reversed(rows[:limit])], "more": len(rows) > limit}

    def search(self, text: str, buffer: int = 0, before: int = 0, limit: int = 100,
               scan: int = 20000) -> dict[str, Any]:
        """Newest matches first. Lines are encrypted, so this reads them one by one, 'scan' per call."""
        needle = text.casefold()
        where, args = "id<?", [before or 2**62]
        if buffer:
            where += " AND buffer=?"
            args.append(buffer)
        hits, seen, last = [], 0, 0
        for row in self.db.execute(f"SELECT * FROM lines WHERE {where} ORDER BY id DESC LIMIT ?", (*args, scan)):
            seen, last = seen + 1, row["id"]
            line = self._line(row)
            if needle in line["text"].casefold():
                hits.append({**line, "buffer": row["buffer"]})
                if len(hits) >= max(1, min(limit, 500)):
                    break
        return {"lines": hits, "next": last if seen == scan or len(hits) >= limit else 0}

    def prune(self, keep_days: int, max_lines: int) -> None:
        if keep_days > 0:
            self.db.execute("DELETE FROM lines WHERE ts<?", (int(time.time()) - keep_days * 86400,))
        if max_lines > 0:
            for row in self.db.execute("SELECT id FROM buffers").fetchall():
                self.db.execute("""DELETE FROM lines WHERE buffer=? AND id<=COALESCE(
                    (SELECT id FROM lines WHERE buffer=? ORDER BY id DESC LIMIT 1 OFFSET ?), 0)""",
                                (row["id"], row["id"], max_lines))
        self.db.execute("DELETE FROM tokens WHERE expires<?", (int(time.time()),))
        self.commit()

    # --- login
    def meta(self, key: str) -> str | None:
        row = self.db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row["value"] if row else None

    def set_meta(self, key: str, value: str) -> None:
        self.db.execute("INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        (key, value))
        self.commit()

    def add_token(self, token: str, device: str, expires: int) -> None:
        self.db.execute("INSERT INTO tokens VALUES(?,?,?,?)", (token_hash(token), device, int(time.time()), expires))
        self.commit()

    def token_expiry(self, token: str) -> int:
        row = self.db.execute("SELECT expires FROM tokens WHERE hash=? AND expires>?",
                              (token_hash(token), int(time.time()))).fetchone()
        return row["expires"] if row else 0

    def drop_tokens(self, token: str | None = None) -> None:
        if token is None:
            self.db.execute("DELETE FROM tokens")
        else:
            self.db.execute("DELETE FROM tokens WHERE hash=?", (token_hash(token),))
        self.commit()
