"""python -m ngpre_gateway [run|passwd|fingerprint|health]"""
from __future__ import annotations

import asyncio
import getpass
import logging
import os
import secrets
import signal
import socket
import ssl
import sys
from pathlib import Path

from . import __version__
from .config import ClientConfig, ConfigError, load_gateway
from .core import Core
from .crypto import Vault, ensure_certificate, fingerprint, hash_password
from .server import CLIENT_LINE, Auth, Gateway
from .store import Store
from .web import start_web

log = logging.getLogger("ngpre")


def paths() -> tuple[Path, Path, Path]:
    return tuple(Path(os.environ.get(k, d)) for k, d in
                 (("NGPRE_CONFIG", "/config"), ("NGPRE_DATA", "/data"), ("NGPRE_KEYS", "/keys")))


def tls_files(cfg: dict, data: Path) -> tuple[Path, Path]:
    tls = cfg["tls"]
    if bool(tls["cert"]) != bool(tls["key"]):
        raise ConfigError("gateway.yaml: tls.cert und tls.key gehören zusammen")
    if tls["cert"]:
        return Path(tls["cert"]), Path(tls["key"])
    cert, key = data / "tls/cert.pem", data / "tls/key.pem"
    ensure_certificate(cert, key, tls["names"])
    return cert, key


def check_writable(*folders: Path) -> None:
    for folder in folders:
        try:
            folder.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass
        if not os.access(folder, os.W_OK):
            raise ConfigError(f"{folder} ist für Benutzer {os.getuid()} nicht beschreibbar. "
                              "Ordner vor dem ersten Start anlegen oder PUID/PGID in .env anpassen.")


def drop_root(*folders: Path) -> None:
    """Started as root (Unraid creates missing folders as root): hand the folders over and give root up for good."""
    if os.getuid() != 0 or "PUID" not in os.environ:
        return
    try:
        uid, gid = int(os.environ["PUID"]), int(os.environ.get("PGID", "100"))
    except ValueError:
        raise ConfigError("PUID und PGID müssen Zahlen sein") from None
    if uid <= 0 or gid <= 0:
        raise ConfigError("PUID und PGID müssen größer als 0 sein")
    for folder in folders:
        folder.mkdir(parents=True, exist_ok=True)
        if (info := folder.stat()).st_uid == uid and info.st_gid == gid:
            continue
        for root, dirs, files in os.walk(folder):
            for name in (*dirs, *files):
                os.chown(os.path.join(root, name), uid, gid, follow_symlinks=False)
        os.chown(folder, uid, gid)          # last, so that an interrupted run starts over
    os.setgroups([])
    os.setgid(gid)
    os.setuid(uid)
    os.umask(0o077)
    os.environ["HOME"] = "/tmp"


def healthy(cfg: dict) -> bool:
    context = ssl.create_default_context()
    context.check_hostname, context.verify_mode = False, ssl.CERT_NONE      # only asks: does it answer?
    try:
        with socket.create_connection(("127.0.0.1", cfg["listen"]["port"]), 5) as raw:
            context.wrap_socket(raw).close()
        return True
    except OSError:
        return False


def first_password(store: Store) -> None:
    if store.meta("password"):
        return
    given = os.environ.get("NGPRE_PASSWORD", "")
    if file := os.environ.get("NGPRE_PASSWORD_FILE"):
        given = Path(file).read_text("utf-8").strip()
    password = given or secrets.token_urlsafe(15)
    store.set_meta("password", hash_password(password))
    if not given:
        print(f"\n  Erstes Passwort für die App: {password}\n"
              "  Es wird nur dieses eine Mal angezeigt. Bitte in der App ändern.\n", flush=True)


async def run() -> None:
    config_dir, data, keys = paths()
    cfg = load_gateway(config_dir / "gateway.yaml")
    check_writable(config_dir, data, keys)
    vault = Vault.open(keys / "master.key", data_exists=(data / "history.db").exists())
    store = Store(data / "history.db", vault)
    client_config = ClientConfig(config_dir / "client.yaml", vault)
    first_password(store)
    for name in ("NGPRE_PASSWORD", "NGPRE_PASSWORD_FILE"):
        os.environ.pop(name, None)

    gateway = Gateway(store, Auth(store, cfg["auth"]))
    gateway.core = core = Core(os.environ.get("NGPRE_CORE", "/opt/ngpre/bin/ngpre-core"), data,
                               client_config, store, gateway.emit)

    cert, key = tls_files(cfg, data)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_3
    context.load_cert_chain(cert, key)
    server = await asyncio.start_server(gateway.handle, cfg["listen"]["host"], cfg["listen"]["port"],
                                        ssl=context, limit=CLIENT_LINE, ssl_handshake_timeout=10)
    log.info("Bereit auf Port %s (nur TLS 1.3)", cfg["listen"]["port"])
    log.info("Fingerabdruck des Zertifikats: %s", fingerprint(cert))

    days, lines = cfg["history"]["keep_days"], cfg["history"]["max_lines_per_buffer"]
    log.info("Verlauf: %s, %s", f"{days} Tage" if days > 0 else "ohne Zeitgrenze",
             f"höchstens {lines} Zeilen je Fenster" if lines > 0 else "ohne Zeilengrenze")

    web = await start_web(gateway, cfg, cert, key) if cfg["web"]["enabled"] else None

    async def housekeeping() -> None:
        tick = 0
        while True:
            if tick % 21600 == 0:
                store.prune(**{"keep_days": cfg["history"]["keep_days"],
                               "max_lines": cfg["history"]["max_lines_per_buffer"]})
            tick += 1
            await asyncio.sleep(1)
            store.commit()

    stop = asyncio.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    core_task, keeper = asyncio.create_task(core.run()), asyncio.create_task(housekeeping())
    stopper = asyncio.create_task(stop.wait())
    done, _ = await asyncio.wait({core_task, keeper, stopper}, return_when=asyncio.FIRST_COMPLETED)
    server.close()
    if web:
        await web.cleanup()
    await core.stop()
    await asyncio.wait({core_task}, timeout=8)
    for client in list(gateway.clients):
        client.close()
    keeper.cancel()
    store.close()
    for task in done - {stopper}:
        task.result()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
    command = sys.argv[1] if len(sys.argv) > 1 else "run"
    config_dir, data, keys = paths()
    try:
        drop_root(config_dir, data, keys)
        if command == "run":
            log.info("NGpre-IRC-Server %s startet", __version__)
            asyncio.run(run())
        elif command == "fingerprint":
            print(fingerprint(tls_files(load_gateway(config_dir / "gateway.yaml"), data)[0]))
        elif command == "health":
            sys.exit(0 if healthy(load_gateway(config_dir / "gateway.yaml")) else 1)
        elif command == "passwd":
            password = getpass.getpass("Neues Passwort: ") if sys.stdin.isatty() else sys.stdin.readline().strip()
            if len(password) < 10:
                sys.exit("Das Passwort braucht mindestens 10 Zeichen.")
            store = Store(data / "history.db", Vault.open(keys / "master.key", (data / "history.db").exists()))
            store.set_meta("password", hash_password(password))
            store.drop_tokens()
            store.close()
            print("Gespeichert. Bitte den Container neu starten, dann müssen sich alle Geräte neu anmelden.")
        else:
            sys.exit(__doc__)
    except ConfigError as exc:
        sys.exit(f"Konfiguration: {exc}")


if __name__ == "__main__":
    main()
