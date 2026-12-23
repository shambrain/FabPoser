"""Unit tests for v0.9 worker certificate-rotation configuration helpers."""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import server  # noqa: E402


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
