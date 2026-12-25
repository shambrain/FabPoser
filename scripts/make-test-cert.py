#!/usr/bin/env python3
"""Generate a test-only self-signed localhost/127.0.0.1 TLS certificate.

This script is only for automated protocol tests. It writes cert.pem, key.pem and
prints the leaf DER SHA-256 pin (lowercase hex). Never use these files in production.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import ipaddress
import os
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID


def write_exclusive(path: Path, data: bytes, mode: int, *, verify_owner_only: bool = False) -> None:
    """Create a new test file without following symlinks or reusing existing data.

    Private keys are created with O_EXCL and mode 0600; on POSIX the opened file
    descriptor is checked after fchmod to guarantee owner-only permissions.
    Windows keeps its native ACL model while still using exclusive creation.
    """
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    if hasattr(os, "O_BINARY"):
        flags |= os.O_BINARY
    fd = os.open(path, flags, mode)
    try:
        if os.name != "nt":
            os.fchmod(fd, mode)
            if verify_owner_only and (os.fstat(fd).st_mode & 0o777) != mode:
                raise RuntimeError(f"Could not set owner-only permissions {oct(mode)} on {path}.")
        with os.fdopen(fd, "wb") as handle:
            fd = -1
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
    except Exception:
        if fd >= 0:
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            path.unlink()
        except OSError:
            pass
        raise
    finally:
        if fd >= 0:
            os.close(fd)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--common-name", default="127.0.0.1")
    args = parser.parse_args()
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COUNTRY_NAME, "US"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "FabPoser Test Only"),
            x509.NameAttribute(NameOID.COMMON_NAME, args.common_name),
        ]
    )
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=2))
        .add_extension(
            x509.SubjectAlternativeName(
                [
                    x509.DNSName("localhost"),
                    x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
                ]
            ),
            critical=False,
        )
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    cert_pem = cert.public_bytes(serialization.Encoding.PEM)
    key_pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    created: list[Path] = []
    try:
        cert_path = out / "cert.pem"
        key_path = out / "key.pem"
        write_exclusive(cert_path, cert_pem, 0o644)
        created.append(cert_path)
        write_exclusive(key_path, key_pem, 0o600, verify_owner_only=os.name != "nt")
        created.append(key_path)
    except Exception:
        for path in created:
            try:
                path.unlink()
            except OSError:
                pass
        raise
    pin = hashlib.sha256(cert.public_bytes(serialization.Encoding.DER)).hexdigest()
    print(pin)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
