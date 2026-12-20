"""Stdlib/Pillow unit tests for the isolated See-through worker foundation.

These tests use synthetic capture fixtures and mocked runtime boundaries; they
do not run model inference or claim real See-through output.
"""
from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import threading
import time
import subprocess
import types
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from package_normalizer import (  # noqa: E402
    NormalizerError,
    normalize_raw_capture,
    safe_join,
    sha256_file,
    validate_normalized_package,
)
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location('st_worker', HERE / 'worker.py')
worker = importlib.util.module_from_spec(_spec)
assert _spec and _spec.loader
_spec.loader.exec_module(worker)


def make_capture(root: Path, *, source_size=(3, 2), canvas=64, tags=("hair", "face")) -> tuple[Path, Path]:
    from PIL import Image

    capture = root / "capture"
    capture.mkdir(parents=True)
    source_path = root / "source.png"
    src = Image.new("RGBA", source_size, (100, 50, 200, 255))
    src.save(source_path)
    Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0)).save(capture / "src_img.png")
    colors = {"hair": (240, 20, 30, 255), "face": (250, 230, 200, 255)}
    depth_values = {"hair": 200, "face": 90}
    parts = {}
    for tag in tags:
        Image.new("RGBA", (canvas, canvas), colors[tag]).save(capture / f"{tag}.png")
        Image.new("L", (canvas, canvas), depth_values[tag]).save(capture / f"{tag}_depth.png")
        parts[tag] = {"depth_median": 0.5, "displayName": tag.title()}
    (capture / "info.json").write_text(
        json.dumps({"parts": parts, "layer_order": list(tags), "frame_size": [canvas, canvas]}, indent=2),
        encoding="utf-8",
    )
    return source_path, capture


class WorkerProtocolTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def request(self, **overrides):
        req = {
            "protocolVersion": 1,
            "jobId": "job-001",
            "source": {"name": "source.png", "width": 3, "height": 2, "sha256": "a" * 64},
            "options": {
                "backend": "local",
                "upstreamRepository": "https://github.com/shitagaki-lab/see-through",
                "upstreamRevision": "fc4440db7c076518e313f378e28b1504e9886a95",
                "quantization": "nf4",
                "resolution": 1280,
                "depthResolution": 768,
                "steps": 30,
                "seed": 42,
                "groupOffload": True,
                "cpuOffload": True,
                "maxLayers": 23,
                "outputFormat": "fabposer-seethrough-package",
                "outputSchemaVersion": 1,
            },
        }
        req.update(overrides)
        return req

    def test_request_validation_and_private_confirmation(self):
        req = worker.validate_request(self.request())
        self.assertEqual(req["protocolVersion"], 1)
        self.assertEqual(req["source"]["name"], "source.png")
        bad_requests = [
            self.request(protocolVersion=2),
            self.request(jobId="../bad"),
            self.request(source={"name": "x", "width": 9000, "height": 9000, "sha256": "a" * 64}),
            self.request(source={"name": "x", "width": 3, "height": 2, "sha256": "bad"}),
            self.request(options={**self.request()["options"], "upstreamRevision": "main"}),
            self.request(options={**self.request()["options"], "resolution": 4096}),
            self.request(options={**self.request()["options"], "quantization": "fp8"}),
            self.request(options={**self.request()["options"], "backend": "private-compute"}),
            self.request(
                options={**self.request()["options"], "backend": "private-compute"},
                confirmation={"explicitRemoteTransferConsent": False, "endpointHost": "10.0.0.5", "endpointId": "w1"},
            ),
        ]
        for bad in bad_requests:
            with self.assertRaises(worker.WorkerError):
                worker.validate_request(bad)
        private = worker.validate_request(
            self.request(
                options={**self.request()["options"], "backend": "private-compute"},
                confirmation={"explicitRemoteTransferConsent": True, "endpointHost": "10.0.0.5", "endpointId": "w1"},
            )
        )
        self.assertEqual(private["options"]["backend"], "private-compute")

    def test_safe_paths_and_argv_never_use_a_shell(self):
        for bad in ("../x.png", "/abs.png", "C:/x.png", "a\\b.png", "a/../../b.png"):
            with self.assertRaises(NormalizerError):
                safe_join(self.root, bad)
        self.assertEqual(safe_join(self.root, "layers/face.png"), (self.root / "layers" / "face.png").resolve())
        upstream = self.root / "upstream"
        models = self.root / "models"
        argv = worker.isolated_argv(
            python_exe=sys.executable,
            upstream_dir=upstream,
            models_dir=models,
            source_path=self.root / "source.png",
            save_dir=self.root / "out",
            request=worker.validate_request(self.request()),
        )
        self.assertEqual(argv[0], sys.executable)
        self.assertEqual(argv[1], str((HERE / "run_upstream_quantized.py").resolve()))
        self.assertIn("--upstream-dir", argv)
        self.assertEqual(argv[argv.index("--upstream-dir") + 1], str(upstream.resolve()))
        self.assertIn("--save_to_psd", argv)
        self.assertIn("nf4", argv)
        self.assertIn("--repo_id_layerdiff", argv)
        self.assertIn(str((models / "seethrough-layerdiff3d-nf4").resolve()), argv)
        self.assertIn("--repo_id_depth", argv)
        self.assertIn(str((models / "seethrough-marigold-nf4").resolve()), argv)
        self.assertNotIn("shell=True", argv)
        env = worker.isolated_env(self.root / "job")
        self.assertEqual(env["HF_HUB_OFFLINE"], "1")
        self.assertEqual(env["PYTHONPYCACHEPREFIX"], str((self.root / "job").resolve() / "pycache"))
        self.assertEqual(env["TRANSFORMERS_OFFLINE"], "1")
        self.assertEqual(env["PYTHONNOUSERSITE"], "1")
        self.assertNotIn("HF_TOKEN", env)

    def test_preflight_reports_unavailable_without_torch_or_weights(self):
        report = worker.preflight_environment(upstream_dir=None, models_dir=None, quantization="nf4")
        self.assertFalse(report["available"])
        self.assertTrue(report["checks"])
        names = {c["name"] for c in report["checks"]}
        self.assertIn("pinned upstream checkout", names)
        self.assertTrue(any("torch" in c["detail"].lower() or "weight" in c["detail"].lower() for c in report["checks"]))
        self.assertIsNotNone(report["reason"])

    def test_rocm_vendor_listing_is_conservative_until_capability_probe(self):
        # gfx1031 (RX 6700 XT) is not in AMD's published ROCm 10.2 official matrices;
        # execution is allowed only through a passing capability probe.
        self.assertFalse(worker._rocm_vendor_listing("Linux", "gfx1031"))
        self.assertFalse(worker._rocm_vendor_listing("Windows", "gfx1031"))
        self.assertTrue(worker._rocm_vendor_listing("Linux", "gfx1030"))
        self.assertTrue(worker._rocm_vendor_listing("Linux", "gfx1100"))
        self.assertFalse(worker._rocm_vendor_listing("Darwin", "gfx1100"))

    def test_upstream_compat_patch_clamps_head_crop_for_pinned_revision(self):
        spec = importlib.util.spec_from_file_location("st_compat", HERE / "run_upstream_quantized.py")
        compat = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(compat)
        sample = "        x1 = x\n        y1 = y\n        x2 = x + w\n        y2 = y + h\n        if w < iw // 2:\n"
        patched = compat._patch_upstream_source(sample)
        self.assertIn("x1 = max(0, x)", patched)
        self.assertIn("x2 = min(iw, x + w)", patched)
        self.assertIn("y2 = min(ih, y + h)", patched)
        with self.assertRaises(RuntimeError):
            compat._patch_upstream_source("unexpected upstream source")
        self.assertEqual(compat.os.environ.get("PYTORCH_HIP_ALLOC_CONF"), "expandable_segments:True")

    def test_normalize_raw_capture_aligns_resizes_and_validates_hashes(self):
        source_path, capture = make_capture(self.root, source_size=(3, 2), canvas=64)
        package = self.root / "package"
        meta = {
            "repository": "https://github.com/shitagaki-lab/see-through",
            "revision": "fc4440db7c076518e313f378e28b1504e9886a95",
            "backend": "local",
            "modelRevisions": {
                "marigold": "e53b344b5aa5beec7c141bd5601decaaff0898c9",
                "layerdiff3d": "96f9311ff449dc86cfaba101ce4dfb4fd4958b80",
            },
        }
        manifest = normalize_raw_capture(
            source_path=source_path,
            capture_dir=capture,
            package_dir=package,
            job_id="job-001",
            upstream_metadata=meta,
            quantization="nf4",
            resolution=64,
            depth_resolution=64,
            steps=2,
            seed=42,
        )
        self.assertEqual(manifest["source"]["width"], 3)
        self.assertEqual(manifest["source"]["height"], 2)
        self.assertEqual(manifest["alignment"]["padX"], 0)
        self.assertEqual([l["tag"] for l in manifest["layers"]], ["hair", "face"])
        self.assertEqual([l["order"] for l in manifest["layers"]], [0, 1])
        from PIL import Image

        for l in manifest["layers"]:
            with Image.open(package / l["rgba"]) as im:
                self.assertEqual(im.size, (3, 2))
                self.assertEqual(im.mode, "RGBA")
                self.assertIsNotNone(im.getchannel("A").getbbox())
                pixel = im.getpixel((1, 1))
            expected = (240, 20, 30, 255) if l["tag"] == "hair" else (250, 230, 200, 255)
            self.assertEqual(pixel, expected)
            with Image.open(package / l["depth"]) as dim:
                self.assertEqual(dim.size, (3, 2))
                self.assertEqual(dim.getpixel((1, 1)), 200 if l["tag"] == "hair" else 90)
        validated = validate_normalized_package(package, expected_source_sha=sha256_file(source_path), expected_dimensions=(3, 2))
        self.assertEqual(len(validated["layers"]), 2)
        # Extra/unreferenced files are rejected.
        (package / "extra.png").write_bytes(b"x")
        with self.assertRaises(NormalizerError):
            validate_normalized_package(package)
        (package / "extra.png").unlink()
        # Failed normalization does not leave partial package validation passing.
        bad_capture = self.root / "bad-capture"
        src2, cap2 = make_capture(self.root / "second", tags=("hair",))
        info = json.loads((cap2 / "info.json").read_text(encoding="utf-8"))
        info["layer_order"] = ["hair", "missing"]
        (cap2 / "info.json").write_text(json.dumps(info), encoding="utf-8")
        bad_package = self.root / "bad-package"
        with self.assertRaises(NormalizerError):
            normalize_raw_capture(
                source_path=src2,
                capture_dir=cap2,
                package_dir=bad_package,
                job_id="job-bad",
                upstream_metadata=meta,
                quantization="nf4",
                resolution=64,
                depth_resolution=64,
                steps=1,
                seed=1,
            )

    def test_run_job_unavailable_backend_is_structured_and_cleans_temp(self):
        source_path, _ = make_capture(self.root)
        sha = sha256_file(source_path)
        req = self.request(source={"name": "source.png", "width": 3, "height": 2, "sha256": sha})
        package = self.root / "out-package"
        job_dir = self.root / "job-temp"
        events = []
        with mock.patch.object(
            worker,
            "preflight_environment",
            return_value={"available": False, "reason": "no supported runtime", "checks": [{"name": "runtime", "ok": False, "detail": "no runtime"}]},
        ):
            result = worker.run_job(req, source_path=source_path, package_dir=package, job_dir=job_dir, events=events)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["error"]["code"], "backend-unavailable")
        self.assertFalse(job_dir.exists())
        self.assertFalse(package.exists())
        self.assertTrue(any(e["stage"] == "preflight" and e["status"] == "started" for e in events))
        self.assertTrue(all(e["jobId"] == "job-001" for e in events))
        # Hash mismatch is rejected before any inference preflight.
        bad = self.request(source={"name": "source.png", "width": 3, "height": 2, "sha256": "b" * 64})
        result_bad = worker.run_job(bad, source_path=source_path, package_dir=package, job_dir=job_dir)
        self.assertEqual(result_bad["error"]["code"], "hash-mismatch")
        self.assertFalse(job_dir.exists())

    def test_run_job_refuses_existing_directories_and_publishes_atomically(self):
        source_path, _ = make_capture(self.root)
        sha = sha256_file(source_path)
        req = self.request(source={"name": "source.png", "width": 3, "height": 2, "sha256": sha})
        # Existing job directory is never reused or deleted.
        existing_job = self.root / "existing-job"
        existing_job.mkdir()
        sentinel = existing_job / "keep.txt"
        sentinel.write_text("keep", encoding="utf-8")
        result = worker.run_job(req, source_path=source_path, package_dir=self.root / "out-existing-job", job_dir=existing_job)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["error"]["code"], "invalid-request")
        self.assertTrue(sentinel.is_file())
        self.assertFalse((self.root / "out-existing-job").exists())

        # Existing package directory is never overwritten.
        existing_pkg = self.root / "existing-package"
        existing_pkg.mkdir()
        keep_pkg = existing_pkg / "user.txt"
        keep_pkg.write_text("user", encoding="utf-8")
        result_pkg = worker.run_job(req, source_path=source_path, package_dir=existing_pkg)
        self.assertEqual(result_pkg["status"], "failed")
        self.assertEqual(result_pkg["error"]["code"], "invalid-request")
        self.assertTrue(keep_pkg.is_file())

        # Successful mocked host run stages, validates, publishes atomically and cleans job dir.
        capture_root = self.root / "success"
        src2, capture = make_capture(capture_root, canvas=256)
        sha2 = sha256_file(src2)
        base_opts = self.request()["options"]
        req2 = self.request(
            source={"name": "source.png", "width": 3, "height": 2, "sha256": sha2},
            options={**base_opts, "resolution": 256, "depthResolution": 256},
        )
        pkg2 = self.root / "published-package"
        job2 = self.root / "job-success"
        fake_mod = types.ModuleType("psd_normalizer")

        def fake_normalize(*, psd_path, psd_json_path, source_path, package_dir, job_id, request):
            self.assertEqual(psd_path.name, "source.psd")
            self.assertEqual(psd_json_path.name, "source.psd.json")
            return normalize_raw_capture(
                source_path=source_path,
                capture_dir=capture,
                package_dir=package_dir,
                job_id=job_id,
                upstream_metadata={
                    "repository": "https://github.com/shitagaki-lab/see-through",
                    "revision": "fc4440db7c076518e313f378e28b1504e9886a95",
                    "backend": "local",
                    "modelRevisions": {
                        "marigold": "e53b344b5aa5beec7c141bd5601decaaff0898c9",
                        "layerdiff3d": "96f9311ff449dc86cfaba101ce4dfb4fd4958b80",
                    },
                },
                quantization=request["options"]["quantization"],
                resolution=request["options"]["resolution"],
                depth_resolution=request["options"]["depthResolution"],
                steps=request["options"]["steps"],
                seed=request["options"]["seed"],
            )

        fake_mod.normalize_psd_output = fake_normalize  # type: ignore[attr-defined]
        events = []
        with mock.patch.dict(sys.modules, {"psd_normalizer": fake_mod}), mock.patch.object(
            worker,
            "preflight_environment",
            return_value={
                "available": True,
                "reason": None,
                "checks": [],
                "deviceEnv": {"HIP_VISIBLE_DEVICES": "1", "NOT_ALLOWED": "x"},
            },
        ), mock.patch.object(worker, "run_isolated_process") as proc:
            def fake_proc(argv, **kwargs):
                self.assertEqual(kwargs["env"]["HIP_VISIBLE_DEVICES"], "1")
                self.assertNotIn("NOT_ALLOWED", kwargs["env"])
                save_dir = Path(argv[argv.index("--save_dir") + 1])
                save_dir.mkdir(parents=True, exist_ok=True)
                (save_dir / "source.psd").write_bytes(b"fixture-psd")
                (save_dir / "source.psd.json").write_text("{}", encoding="utf-8")
                return 0, "completed"

            proc.side_effect = fake_proc
            ok = worker.run_job(
                req2,
                source_path=src2,
                package_dir=pkg2,
                upstream_dir=self.root / "upstream",
                models_dir=self.root / "models",
                job_dir=job2,
                events=events,
            )
        self.assertEqual(ok["status"], "succeeded", ok)
        self.assertEqual(ok["layerCount"], 2)
        self.assertEqual(ok["packageManifest"], "manifest.json")
        self.assertTrue((pkg2 / "manifest.json").is_file())
        self.assertFalse(job2.exists())
        self.assertEqual(ok["manifestSha256"], hashlib.sha256((pkg2 / "manifest.json").read_bytes()).hexdigest())
        self.assertTrue(any(e["stage"] == "ready-for-import" and e["status"] == "completed" for e in events))

    def test_failed_normalization_never_publishes_partial_package(self):
        source_path, _ = make_capture(self.root)
        sha = sha256_file(source_path)
        req = self.request(source={"name": "source.png", "width": 3, "height": 2, "sha256": sha})
        pkg = self.root / "failed-package"
        job = self.root / "job-failure"
        fake_mod = types.ModuleType("psd_normalizer")

        def fail_normalize(**kwargs):
            staging = Path(kwargs["package_dir"])
            staging.mkdir(parents=True)
            (staging / "partial.txt").write_text("partial", encoding="utf-8")
            raise NormalizerError("simulated normalization failure")

        fake_mod.normalize_psd_output = fail_normalize  # type: ignore[attr-defined]
        with mock.patch.dict(sys.modules, {"psd_normalizer": fake_mod}), mock.patch.object(
            worker,
            "preflight_environment",
            return_value={"available": True, "reason": None, "checks": []},
        ), mock.patch.object(worker, "run_isolated_process") as proc:
            def fake_proc(argv, **kwargs):
                save_dir = Path(argv[argv.index("--save_dir") + 1])
                save_dir.mkdir(parents=True, exist_ok=True)
                (save_dir / "source.psd").write_bytes(b"fixture-psd")
                (save_dir / "source.psd.json").write_text("{}", encoding="utf-8")
                return 0, "completed"

            proc.side_effect = fake_proc
            result = worker.run_job(
                req,
                source_path=source_path,
                package_dir=pkg,
                upstream_dir=self.root / "upstream",
                models_dir=self.root / "models",
                job_dir=job,
            )
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["error"]["code"], "invalid-output")
        self.assertFalse(pkg.exists())
        self.assertFalse(job.exists())

    def test_child_process_cancellation_and_timeout(self):
        cancel = threading.Event()
        hits = []

        def terminator():
            time.sleep(0.25)
            cancel.set()

        threading.Thread(target=terminator, daemon=True).start()
        # Child sleeps far longer than the assertion budget so a slow host process
        # spawn (observed multi-second Python/git startup here) cannot make a real
        # cancel/timeout look like a natural completion.
        start = time.monotonic()
        code, status = worker.run_isolated_process(
            [sys.executable, "-c", "import time; time.sleep(120)"],
            cwd=self.root,
            env=worker.isolated_env(self.root),
            cancel_event=cancel,
            timeout_s=30,
        )
        self.assertEqual(status, "cancelled")
        self.assertLess(time.monotonic() - start, 45)
        start2 = time.monotonic()
        code, status = worker.run_isolated_process(
            [sys.executable, "-c", "import time; time.sleep(120)"],
            cwd=self.root,
            env=worker.isolated_env(self.root),
            timeout_s=0.4,
        )
        self.assertEqual(status, "timeout")
        self.assertLess(time.monotonic() - start2, 45)
        code, status = worker.run_isolated_process(
            [sys.executable, "-c", "print('hello')"],
            cwd=self.root,
            env=worker.isolated_env(self.root),
            on_line=hits.append,
            timeout_s=30,
        )
        self.assertEqual(status, "completed")
        self.assertEqual(code, 0)
        self.assertIn("hello", hits)

    def test_private_compute_run_is_refused_locally_and_confirmation_is_whitelisted(self):
        source_path, _ = make_capture(self.root)
        sha = sha256_file(source_path)
        opts = self.request()["options"]
        req = self.request(
            source={"name": "source.png", "width": 3, "height": 2, "sha256": sha},
            options={**opts, "backend": "private-compute"},
            confirmation={"explicitRemoteTransferConsent": True, "endpointHost": "10.0.0.5:8443", "endpointId": "worker-1", "extra": "ignored"},
        )
        cleaned = worker.validate_request(req)
        self.assertEqual(cleaned["confirmation"], {"explicitRemoteTransferConsent": True, "endpointHost": "10.0.0.5:8443", "endpointId": "worker-1"})
        events = []
        job = self.root / "job-private"
        out = self.root / "out-private"
        res = worker.run_job(req, source_path=source_path, package_dir=out, job_dir=job, events=events)
        self.assertEqual(res["status"], "failed")
        self.assertEqual(res["error"]["code"], "unsupported-backend")
        self.assertFalse(job.exists())
        self.assertFalse(out.exists())
        self.assertTrue(any(e["stage"] == "preflight" and e["status"] == "failed" for e in events))
        for bad_conf in (
            {"explicitRemoteTransferConsent": True, "endpointHost": "bad host", "endpointId": "worker-1"},
            {"explicitRemoteTransferConsent": True, "endpointHost": "10.0.0.5:8443", "endpointId": "bad id\n"},
            {"explicitRemoteTransferConsent": "yes", "endpointHost": "10.0.0.5:8443", "endpointId": "worker-1"},
        ):
            with self.assertRaises(worker.WorkerError):
                worker.validate_request({**req, "confirmation": bad_conf})
        # Python bool is not an integer width/seed/resolution.
        with self.assertRaises(worker.WorkerError):
            worker.validate_request({**self.request(), "source": {"name": "x.png", "width": True, "height": 2, "sha256": sha}})
        with self.assertRaises(worker.WorkerError):
            worker.validate_request(self.request(source={"name": "x.png", "width": 3, "height": 2, "sha256": sha}, options={**opts, "resolution": True}))

    def test_model_snapshot_checks_verify_every_file_and_reject_unexpected_files(self):
        model_root = self.root / "models"
        key = "seethrough-marigold-nf4"
        root = model_root / key
        root.mkdir(parents=True)
        (root / "config.json").write_text("{}", encoding="utf-8")
        sha = sha256_file(root / "config.json")
        pins = {"models": {key: {"repo": "x", "revision": "y", "files": [{"path": "config.json", "bytes": 2, "sha256": sha}]}}}
        with mock.patch.object(worker, "_load_model_pins", return_value=pins["models"]):
            checks = worker._weight_checks(model_root, "nf4")
        good = next(c for c in checks if c["name"] == key)
        # LayerDiff key has no entry in the fake pins but should report missing manifest, not crash.
        self.assertTrue(any(c["name"] == "seethrough-layerdiff3d-nf4" for c in checks))
        self.assertIn("1 pinned snapshot files verified", good["detail"])
        (root / "evil.txt").write_text("x", encoding="utf-8")
        with mock.patch.object(worker, "_load_model_pins", return_value=pins["models"]):
            bad = next(c for c in worker._weight_checks(model_root, "nf4") if c["name"] == key)
        self.assertFalse(bad["ok"])
        self.assertIn("unexpected files", bad["detail"])
        (root / "evil.txt").unlink()
        (root / "config.json").write_text("tampered", encoding="utf-8")
        with mock.patch.object(worker, "_load_model_pins", return_value=pins["models"]):
            bad2 = next(c for c in worker._weight_checks(model_root, "nf4") if c["name"] == key)
        self.assertFalse(bad2["ok"])
        self.assertIn("mismatch", bad2["detail"])

    def test_upstream_checkout_rejects_untracked_and_modified_files(self):
        repo = self.root / "upstream-fake"
        (repo / "inference" / "scripts").mkdir(parents=True)
        (repo / "LICENSE").write_text("Apache-2.0", encoding="utf-8")
        script = repo / "inference" / "scripts" / "inference_psd_quantized.py"
        script.write_text("print('x')\n", encoding="utf-8")
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        subprocess.run(["git", "-C", str(repo), "config", "user.email", "test@example.invalid"], check=True)
        subprocess.run(["git", "-C", str(repo), "config", "user.name", "Test"], check=True)
        subprocess.run(["git", "-C", str(repo), "add", "."], check=True)
        subprocess.run(["git", "-C", str(repo), "commit", "-q", "-m", "pin"], check=True)
        local_rev = subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        with mock.patch.object(worker, "UPSTREAM_REVISION", local_rev):
            self.assertTrue(worker.check_upstream_checkout(repo)["ok"])
            (repo / "untracked.py").write_text("x", encoding="utf-8")
            dirty = worker.check_upstream_checkout(repo)
            self.assertFalse(dirty["ok"])
            self.assertIn("untracked", dirty["detail"])
            (repo / "untracked.py").unlink()
            script.write_text("print('changed')\n", encoding="utf-8")
            self.assertFalse(worker.check_upstream_checkout(repo)["ok"])

    def test_raw_capture_honors_requested_max_layers_limit(self):
        source_path, capture = make_capture(self.root, tags=("hair", "face"))
        meta = {
            "repository": "https://github.com/shitagaki-lab/see-through",
            "revision": "fc4440db7c076518e313f378e28b1504e9886a95",
            "backend": "local",
            "modelRevisions": {
                "marigold": "e53b344b5aa5beec7c141bd5601decaaff0898c9",
                "layerdiff3d": "96f9311ff449dc86cfaba101ce4dfb4fd4958b80",
            },
        }
        with self.assertRaises(NormalizerError):
            normalize_raw_capture(
                source_path=source_path,
                capture_dir=capture,
                package_dir=self.root / "pkg-max1",
                job_id="job-max1",
                upstream_metadata=meta,
                quantization="nf4",
                resolution=64,
                depth_resolution=64,
                steps=1,
                seed=1,
                max_layers=1,
            )
        self.assertFalse((self.root / "pkg-max1").exists())


if __name__ == "__main__":
    unittest.main()
