#!/usr/bin/env python3
"""Generate a test-only CA + leaf/wrong-host/expired/untrusted TLS certificates.

Only for automated native transport tests. Never use these files in production.
Prints JSON with paths and leaf DER SHA-256 pins.
"""
from __future__ import annotations
import argparse, datetime, hashlib, ipaddress, json
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID


def key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def name(cn: str):
    return x509.Name([
        x509.NameAttribute(NameOID.COUNTRY_NAME, "US"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "FabPoser Test Only"),
        x509.NameAttribute(NameOID.COMMON_NAME, cn),
    ])


def write_pair(out: Path, prefix: str, cert, private_key):
    (out / f"{prefix}.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (out / f"{prefix}.key").write_bytes(private_key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return hashlib.sha256(cert.public_bytes(serialization.Encoding.DER)).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    now = datetime.datetime.now(datetime.timezone.utc)
    ca_key = key()
    ca_name = name("FabPoser Test CA")
    ca_cert = (
        x509.CertificateBuilder().subject_name(ca_name).issuer_name(ca_name).public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=7))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False, data_encipherment=False, key_agreement=False, key_cert_sign=True, crl_sign=True, encipher_only=False, decipher_only=False), critical=True)
        .sign(ca_key, hashes.SHA256())
    )
    write_pair(out, "ca", ca_cert, ca_key)

    def leaf(prefix: str, cn: str, sans: list, not_before, not_after, issuer_cert=ca_cert, issuer_key=ca_key):
        k = key()
        cert = (
            x509.CertificateBuilder().subject_name(name(cn)).issuer_name(issuer_cert.subject)
            .public_key(k.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(not_before).not_valid_after(not_after)
            .add_extension(x509.SubjectAlternativeName(sans), critical=False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .sign(issuer_key, hashes.SHA256())
        )
        return write_pair(out, prefix, cert, k)

    good_sans = [x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]
    leaf_pin = leaf("leaf", "127.0.0.1", good_sans, now - datetime.timedelta(minutes=5), now + datetime.timedelta(days=2))
    wrong_pin = leaf("wronghost", "wrong.example", [x509.DNSName("wrong.example")], now - datetime.timedelta(minutes=5), now + datetime.timedelta(days=2))
    expired_pin = leaf("expired", "127.0.0.1", good_sans, now - datetime.timedelta(days=3), now - datetime.timedelta(days=1))
    # Self-signed leaf from an unrelated issuer.
    unrelated_key = key()
    unrelated_name = name("FabPoser Untrusted Test Root")
    unrelated_cert = (
        x509.CertificateBuilder().subject_name(unrelated_name).issuer_name(unrelated_name).public_key(unrelated_key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=2))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(unrelated_key, hashes.SHA256())
    )
    untrusted_pin = leaf("untrusted", "127.0.0.1", good_sans, now - datetime.timedelta(minutes=5), now + datetime.timedelta(days=2), unrelated_cert, unrelated_key)
    # Valid replacement leaf signed by the same controlled CA for authenticated certificate-rotation tests.
    replacement_pin = leaf("replacement", "127.0.0.1", good_sans, now - datetime.timedelta(minutes=5), now + datetime.timedelta(days=2))
    print(json.dumps({
        "dir": str(out), "caPem": str(out / "ca.pem"), "pin": leaf_pin,
        "replacement": {"cert": str(out / "replacement.pem"), "key": str(out / "replacement.key"), "pin": replacement_pin},
        "wrongHost": {"cert": str(out / "wronghost.pem"), "key": str(out / "wronghost.key"), "pin": wrong_pin},
        "expired": {"cert": str(out / "expired.pem"), "key": str(out / "expired.key"), "pin": expired_pin},
        "untrusted": {"cert": str(out / "untrusted.pem"), "key": str(out / "untrusted.key"), "pin": untrusted_pin},
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
