"""Tests for the explicit pinned model installer (no network/model execution)."""
from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import install_models as im  # noqa: E402


class FakeResponse:
    def __init__(self, data: bytes, status: int = 200):
        self._bio = io.BytesIO(data)
        self.status = status

    def read(self, n: int = -1) -> bytes:
        return self._bio.read(n)

    def getcode(self) -> int:
        return self.status

    def close(self) -> None:
        self._bio.close()


class InstallerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.models = self.root / "models"
        self.files = {
            "seethrough-layerdiff3d-nf4": {
                "config.json": b'{"model":"fixture-a"}',
                "weights.safetensors": b"fake weights a" * 100,
            },
            "seethrough-marigold-nf4": {
                "config.json": b'{"model":"fixture-b"}',
                "weights.safetensors": b"fake weights b" * 100,
            },
            "seethrough-l2d-sam-iter2": {
                "checkpoint-18000.pt": b"fake parser checkpoint" * 50,
            },
        }
        models = {}
        for component, files in self.files.items():
            models[component] = {
                "repo": f"example/{component}",
                "revision": "a" * 40,
                "files": [
                    {"path": path, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                    for path, data in files.items()
                ],
            }
        # Quality profile needs the non-NF4 component names too for component validation tests.
        for component in ("seethrough-layerdiff3d", "seethrough-marigold"):
            base = component + "-nf4"
            models[component] = json.loads(json.dumps(models[base]))
        self.pins = self.root / "pins.json"
        self.pins.write_text(json.dumps({"schemaVersion": 1, "models": models}), encoding="utf-8")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def opener(self, requests_log, *, corrupt_once=False, ignore_range=False):
        def open_fn(request, timeout=60):
            url = request.full_url
            path = url.split("/resolve/" + "a" * 40 + "/", 1)[1]
            comp = url.split("/")[-2] if False else None
            # Map url to component via repo segment.
            repo = url.split("https://huggingface.co/")[1].split("/resolve/")[0]
            comp_name = repo.split("/", 1)[1]
            data = self.files[comp_name][path]
            range_header = request.get_header("Range")
            requests_log.append({"url": url, "range": range_header})
            if range_header and not ignore_range:
                start = int(range_header.split("=")[1].split("-")[0])
                return FakeResponse(data[start:], 206)
            return FakeResponse(data, 200)
        return open_fn

    def test_dry_run_plans_pinned_files_and_report_progress(self):
        events = []
        receipt = im.install_models(
            models_dir=self.models,
            profile="low",
            dry_run=True,
            progress=events.append,
            pins_path=self.pins,
        )
        self.assertTrue(receipt["dryRun"])
        self.assertEqual(receipt["profile"], "low")
        self.assertEqual(len(receipt["files"]), 4)
        self.assertEqual(len(events), 4)
        self.assertTrue(all(e["bytes"] > 0 for e in events))
        self.assertFalse(self.models.exists())

    def test_installs_verifies_hashes_writes_receipt_and_skips_matching_files(self):
        log = []
        progress = []
        receipt = im.install_models(
            models_dir=self.models,
            profile="low",
            opener=self.opener(log),
            progress=progress.append,
            free_bytes_fn=lambda _p: 10**12,
            pins_path=self.pins,
        )
        self.assertFalse(receipt["dryRun"])
        self.assertEqual(len(receipt["files"]), 4)
        self.assertTrue((self.models / "install-receipt.json").is_file())
        for comp, files in self.files.items():
            if comp == "seethrough-l2d-sam-iter2":
                continue
            for path, data in files.items():
                self.assertEqual((self.models / comp / path).read_bytes(), data)
        self.assertTrue(any("downloaded" in str(e.get("path", "")) or "bytes" in e for e in progress))
        # Second run skips all matching files without network calls.
        log2 = []
        receipt2 = im.install_models(
            models_dir=self.models,
            profile="low",
            opener=self.opener(log2),
            free_bytes_fn=lambda _p: 10**12,
            pins_path=self.pins,
        )
        self.assertEqual(log2, [])
        self.assertTrue(all(r["status"] == "skipped" for r in receipt2["files"]))

    def test_include_parser_selects_pinned_parser_component(self):
        receipt = im.install_models(
            models_dir=self.models,
            profile="low",
            include_parser=True,
            opener=self.opener([]),
            free_bytes_fn=lambda _p: 10**12,
            pins_path=self.pins,
        )
        paths = {(r["component"], r["path"]) for r in receipt["files"]}
        self.assertIn(("seethrough-l2d-sam-iter2", "checkpoint-18000.pt"), paths)
        self.assertEqual(len(receipt["files"]), 5)

    def test_checks_free_disk_space_before_download(self):
        with self.assertRaises(im.ModelInstallError) as ctx:
            im.install_models(
                models_dir=self.models,
                profile="low",
                free_bytes_fn=lambda _p: 100,
                pins_path=self.pins,
            )
        self.assertEqual(ctx.exception.code, "insufficient-disk")
        self.assertEqual(ctx.exception.exit_code, 3)

    def test_existing_mismatch_requires_explicit_repair_and_repair_replaces_it(self):
        target = self.models / "seethrough-layerdiff3d-nf4" / "config.json"
        target.parent.mkdir(parents=True)
        target.write_bytes(b"tampered")
        with self.assertRaises(im.ModelInstallError) as ctx:
            im.install_models(models_dir=self.models, profile="low", free_bytes_fn=lambda _p: 10**12, pins_path=self.pins)
        self.assertEqual(ctx.exception.code, "existing-hash-mismatch")
        receipt = im.install_models(
            models_dir=self.models,
            profile="low",
            repair=True,
            opener=self.opener([]),
            free_bytes_fn=lambda _p: 10**12,
            pins_path=self.pins,
        )
        self.assertEqual(target.read_bytes(), self.files["seethrough-layerdiff3d-nf4"]["config.json"])
        self.assertEqual(len(receipt["files"]), 4)

    def test_resume_range_request_and_retry_after_partial_failure(self):
        calls = []
        comp = "seethrough-layerdiff3d-nf4"
        path = "weights.safetensors"
        data = self.files[comp][path]
        target = self.models / comp / path
        row = {
            "component": comp,
            "repo": f"example/{comp}",
            "revision": "a" * 40,
            "path": path,
            "url": im.pinned_file_url(f"example/{comp}", "a" * 40, path),
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "target": target,
            "status": "missing",
        }

        class InterruptOnce:
            def __init__(self, should_interrupt: bool):
                self.should_interrupt = should_interrupt

            def read(self, n: int = -1) -> bytes:
                if self.should_interrupt:
                    self.should_interrupt = False
                    return data[: len(data) // 2]
                return data[len(data) // 2 :] if calls[-1]["range"] == f"bytes={len(data)//2}-" else data

            def close(self) -> None:
                pass

        def open_fn(request, timeout=60):
            calls.append({"range": request.get_header("Range")})
            if len(calls) == 1:
                # Simulate a dropped connection after writing only a prefix.
                part = target.with_name(target.name + ".part")
                part.parent.mkdir(parents=True, exist_ok=True)
                part.write_bytes(data[: len(data) // 2])
                raise OSError("simulated transient disconnect")
            return FakeResponse(data[len(data) // 2 :] if request.get_header("Range") else data, 206 if request.get_header("Range") else 200)

        outcome = im.download_file(row, opener=open_fn, retries=2)
        self.assertFalse(outcome["skipped"])
        self.assertIn({"range": f"bytes={len(data)//2}-"}, calls)
        self.assertEqual(target.read_bytes(), data)
        self.assertFalse(target.with_name(target.name + ".part").exists())

    def test_hash_mismatch_is_rejected_and_partial_removed(self):
        comp = "seethrough-layerdiff3d-nf4"
        path = "config.json"
        target = self.models / comp / path
        row = {
            "component": comp,
            "repo": f"example/{comp}",
            "revision": "a" * 40,
            "path": path,
            "url": im.pinned_file_url(f"example/{comp}", "a" * 40, path),
            "bytes": 100,
            "sha256": "0" * 64,
            "target": target,
            "status": "missing",
        }
        with self.assertRaises(im.ModelInstallError) as ctx:
            im.download_file(row, opener=lambda req, timeout=60: FakeResponse(b"x" * 100), retries=2)
        self.assertEqual(ctx.exception.code, "sha-mismatch")
        self.assertFalse(target.exists())
        self.assertFalse(target.with_name(target.name + ".part").exists())

    def test_unsafe_pin_path_is_rejected(self):
        bad = json.loads(self.pins.read_text(encoding="utf-8"))
        bad["models"]["seethrough-layerdiff3d-nf4"]["files"][0]["path"] = "../escape.json"
        self.pins.write_text(json.dumps(bad), encoding="utf-8")
        with self.assertRaises(im.ModelInstallError) as ctx:
            im.install_models(models_dir=self.models, profile="low", dry_run=True, pins_path=self.pins)
        self.assertEqual(ctx.exception.code, "pins-invalid")

    def test_server_pairing_rejects_unimplemented_client_certificate_pin_config(self):
        import server

        pairing = self.root / "pairing.json"
        pairing.write_text(
            json.dumps({"endpointId": "worker-1", "workerName": "Test", "pairingToken": "a" * 40, "clientCertificateSha256": "b" * 64}),
            encoding="utf-8",
        )
        if os.name != "nt":
            os.chmod(pairing, 0o600)
        with self.assertRaises(server.ServerConfigError):
            server.load_pairing(pairing)
        pairing.write_text(
            json.dumps({"endpointId": "worker-1", "workerName": "Test", "pairingToken": "a" * 40, "endpointHost": "127.0.0.1:8443"}),
            encoding="utf-8",
        )
        if os.name != "nt":
            os.chmod(pairing, 0o600)
        loaded = server.load_pairing(pairing)
        self.assertEqual(loaded["endpointId"], "worker-1")


if __name__ == "__main__":
    unittest.main()
