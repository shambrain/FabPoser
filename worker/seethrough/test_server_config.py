"""Unit tests for worker TLS certificate configuration helpers and test cert generation."""
from __future__ import annotations

import os
import ssl
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))

import server  # noqa: E402


def generate_test_cert(out_dir: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "make-test-cert.py"), "--out-dir", str(out_dir)],
        capture_output=True,
        text=True,
        timeout=60,
    )


class ServerRotationConfigTests(unittest.TestCase):
    def test_parser_accepts_next_cert_and_bounded_session_ttl(self):
        args = server.build_parser().parse_args(
            [
                "serve",
                "--cert",
                "leaf.pem",
                "--key",
                "leaf.key",
                "--jobs-dir",
                "./jobs",
                "--next-cert",
                "replacement.pem",
                "--session-ttl-seconds",
                "2.5",
            ]
        )
        self.assertEqual(args.next_cert, "replacement.pem")
        self.assertAlmostEqual(args.session_ttl_seconds, 2.5)

    def test_default_session_ttl_exceeds_max_job_wait_with_margin(self):
        args = server.build_parser().parse_args(
            ["serve", "--cert", "leaf.pem", "--key", "leaf.key", "--jobs-dir", "./jobs"]
        )
        self.assertEqual(args.session_ttl_seconds, 14400)
        self.assertIsNone(args.next_cert)

    def test_certificate_pin_rejects_missing_or_invalid_pem(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(server.ServerConfigError):
                server.certificate_pin(root / "missing.pem")
            bad = root / "bad.pem"
            bad.write_text("not a certificate", encoding="utf-8")
            with self.assertRaises(server.ServerConfigError):
                server.certificate_pin(bad)

    def test_generator_writes_cert_key_pin_and_posix_owner_only_mode(self):
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "certs"
            result = generate_test_cert(out)
            self.assertEqual(result.returncode, 0, result.stderr)
            pin = result.stdout.strip()
            self.assertRegex(pin, r"^[0-9a-f]{64}$")
            cert_path = out / "cert.pem"
            key_path = out / "key.pem"
            self.assertTrue(cert_path.is_file())
            self.assertTrue(key_path.is_file())
            cert = x509.load_pem_x509_certificate(cert_path.read_bytes())
            expected_pin = cert.fingerprint(hashes.SHA256()).hex()
            self.assertEqual(pin, expected_pin)
            self.assertIn(b"-----BEGIN PRIVATE KEY-----", key_path.read_bytes())
            if os.name != "nt":
                self.assertEqual(key_path.stat().st_mode & 0o777, 0o600)
                self.assertEqual(cert_path.stat().st_mode & 0o777, 0o644)
            # The generated files load in a real TLS server context.
            ctx = server.create_ssl_context(str(cert_path), str(key_path))
            self.assertIsInstance(ctx, ssl.SSLContext)

    def test_generator_fails_safely_when_output_exists_or_is_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "certs"
            out.mkdir()
            existing = out / "key.pem"
            sentinel = b"do-not-overwrite"
            existing.write_bytes(sentinel)
            result = generate_test_cert(out)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(existing.read_bytes(), sentinel)
            # A partial certificate must not survive after the key write fails.
            self.assertFalse((out / "cert.pem").exists())

            if os.name != "nt":
                link_dir = Path(tmp) / "symlink-certs"
                link_dir.mkdir()
                target = Path(tmp) / "target.txt"
                target.write_bytes(sentinel)
                try:
                    (link_dir / "key.pem").symlink_to(target)
                except OSError:
                    self.skipTest("symlink creation is not permitted in this environment")
                result = generate_test_cert(link_dir)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(target.read_bytes(), sentinel)
                self.assertFalse((link_dir / "cert.pem").exists())

    def test_worker_rejects_insecure_private_key_permissions_on_posix(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "certs"
            result = generate_test_cert(out)
            self.assertEqual(result.returncode, 0, result.stderr)
            cert_path = out / "cert.pem"
            key_path = out / "key.pem"
            if os.name == "nt":
                self.skipTest("Windows uses ACLs; POSIX mode check is intentionally skipped by the worker")
            os.chmod(key_path, 0o644)
            try:
                with self.assertRaisesRegex(server.ServerConfigError, r"owner-only|0600"):
                    server.create_ssl_context(str(cert_path), str(key_path))
            finally:
                os.chmod(key_path, 0o600)
            self.assertIsInstance(server.create_ssl_context(str(cert_path), str(key_path)), ssl.SSLContext)

    def test_worker_rejects_missing_or_invalid_certificate_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(server.ServerConfigError):
                server.create_ssl_context(str(root / "missing-cert.pem"), str(root / "missing-key.pem"))
            bad_cert = root / "bad-cert.pem"
            bad_key = root / "bad-key.pem"
            bad_cert.write_text("not a cert", encoding="utf-8")
            bad_key.write_text("not a key", encoding="utf-8")
            if os.name != "nt":
                os.chmod(bad_key, 0o600)
            with self.assertRaises(server.ServerConfigError):
                server.create_ssl_context(str(bad_cert), str(bad_key))

    def test_orphan_purge_requires_worker_marker_and_matching_job_id(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            marked = root / "job-0001"
            marked.mkdir()
            (marked / server.JOB_MARKER).write_text("fabposer-job-v1\n", encoding="utf-8")
            (marked / "data.txt").write_text("orphan", encoding="utf-8")
            unmarked = root / "user-documents"
            unmarked.mkdir()
            (unmarked / "keep.txt").write_text("preserve", encoding="utf-8")
            nonmatching = root / "job space"
            nonmatching.mkdir()
            (nonmatching / server.JOB_MARKER).write_text("fabposer-job-v1\n", encoding="utf-8")
            removed = server.purge_orphan_jobs(root)
            self.assertEqual(removed, 1)
            self.assertFalse(marked.exists())
            self.assertTrue((unmarked / "keep.txt").exists())
            self.assertTrue(nonmatching.exists())


if __name__ == "__main__":
    unittest.main()
