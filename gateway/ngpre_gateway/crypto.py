"""Keys, encryption at rest, password hashing and the TLS certificate."""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import hmac
import os
import secrets
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.x509.oid import NameOID

ENC_PREFIX = "enc:"


def write_private(path: Path, data: bytes) -> None:
    """Write a file atomically, readable by the owner only."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, path)


class Vault:
    """Encrypts stored data with keys derived from one master key file."""

    def __init__(self, master: bytes):
        if len(master) != 32:
            raise ValueError("master key must be 32 bytes")
        self._master = master
        self._lines = AESGCM(self._derive(b"history"))
        self._secrets = AESGCM(self._derive(b"secrets"))

    @classmethod
    def open(cls, path: Path, data_exists: bool) -> "Vault":
        if path.exists():
            return cls(base64.b64decode(path.read_text().strip()))
        if data_exists:
            # a new key could not read the old history, FiSH keys or passwords
            raise SystemExit(f"Schlüsseldatei {path} fehlt, es gibt aber schon Daten. "
                             "Bitte die alte Datei zurückspielen.")
        master = secrets.token_bytes(32)
        write_private(path, base64.b64encode(master) + b"\n")
        return cls(master)

    def _derive(self, purpose: bytes) -> bytes:
        return HKDF(algorithm=hashes.SHA256(), length=32, salt=None,
                    info=b"ngpre-irc/" + purpose).derive(self._master)

    @property
    def fish_password(self) -> str:
        # Blowfish takes at most 56 bytes
        return base64.b64encode(self._derive(b"fish")).decode()

    def seal_line(self, text: str, buffer_id: int) -> bytes:
        nonce = os.urandom(12)
        return nonce + self._lines.encrypt(nonce, text.encode(), str(buffer_id).encode())

    def open_line(self, blob: bytes, buffer_id: int) -> str:
        return self._lines.decrypt(blob[:12], blob[12:], str(buffer_id).encode()).decode()

    def seal_secret(self, text: str) -> str:
        nonce = os.urandom(12)
        return ENC_PREFIX + base64.b64encode(nonce + self._secrets.encrypt(nonce, text.encode(), None)).decode()

    def open_secret(self, value: str) -> str:
        """Accepts enc:..., env:NAME or plain text."""
        if value.startswith(ENC_PREFIX):
            blob = base64.b64decode(value[len(ENC_PREFIX):])
            return self._secrets.decrypt(blob[:12], blob[12:], None).decode()
        if value.startswith("env:"):
            return os.environ.get(value[4:], "")
        return value


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=2**26)
    return f"scrypt${salt.hex()}${digest.hex()}"


def check_password(password: str, stored: str) -> bool:
    _, salt, digest = stored.split("$")
    got = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**15, r=8, p=1, maxmem=2**26)
    return hmac.compare_digest(got, bytes.fromhex(digest))


def ensure_certificate(cert: Path, key: Path, names: list[str]) -> None:
    """Create a self-signed certificate once; the app pins its fingerprint."""
    if cert.exists() and key.exists():
        return
    private = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "NGpre-IRC-Client")])
    now = dt.datetime.now(dt.timezone.utc)
    built = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject)
             .public_key(private.public_key()).serial_number(x509.random_serial_number())
             .not_valid_before(now - dt.timedelta(days=1)).not_valid_after(now + dt.timedelta(days=3650))
             .add_extension(x509.SubjectAlternativeName([x509.DNSName(n) for n in names]), critical=False)
             .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
             .sign(private, hashes.SHA256()))
    write_private(key, private.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                             serialization.NoEncryption()))
    write_private(cert, built.public_bytes(serialization.Encoding.PEM))


def fingerprint(cert: Path) -> str:
    digest = x509.load_pem_x509_certificate(cert.read_bytes()).fingerprint(hashes.SHA256())
    return ":".join(f"{b:02X}" for b in digest)
