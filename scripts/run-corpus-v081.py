#!/usr/bin/env python3
"""Resumable v0.8.1 real-inference corpus runner.

Runs the pinned upstream See-through pipeline through the actual FabPoser worker
CLI for every CC0 corpus artwork using the validated ROCm NF4 baseline:
resolution 512, depthResolution 512, 30 steps, seed 42, quantization nf4,
groupOffload/cpuOffload true, maxLayers 23.

Existing validated baseline runs (anime-girl-512-s30c, red-suit-512-s30) are
audited and reused, never overwritten. Every new run writes request.json,
source-metadata.json, run.log, events/final result, upstream raw outputs and a
normalized package into its own ignored directory under
tests/e2e-output/real-inference/. Failed attempts are preserved/quarantined so a
retry never destroys prior diagnostics. The runner is resumable: completed
runs with matching source/config/hashes are skipped.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
CORPUS_PATH = ROOT / "docs" / "evidence" / "v080-evaluation-corpus.json"
OUT_ROOT = ROOT / "tests" / "e2e-output" / "real-inference"
WORKER = ROOT / "worker" / "seethrough" / "worker.py"
UPSTREAM_REPO = "https://github.com/shitagaki-lab/see-through"
UPSTREAM_REV = "fc4440db7c076518e313f378e28b1504e9886a95"
PACKAGE_KIND = "fabposer-seethrough-package"
PACKAGE_SCHEMA_VERSION = 1
BASELINE = {
    "backend": "local",
    "upstreamRepository": UPSTREAM_REPO,
    "upstreamRevision": UPSTREAM_REV,
    "quantization": "nf4",
    "resolution": 512,
    "depthResolution": 512,
    "steps": 30,
    "seed": 42,
    "groupOffload": True,
    "cpuOffload": True,
    "maxLayers": 23,
    "outputFormat": PACKAGE_KIND,
    "outputSchemaVersion": PACKAGE_SCHEMA_VERSION,
}
EXISTING_BASELINE = {
    "publicdomainq-girl": "anime-girl-512-s30c",
    "red-suit": "red-suit-512-s30",
}
EXPECTED_MODEL_REVISIONS = {
    "layerdiff3d": "96f9311ff449dc86cfaba101ce4dfb4fd4958b80",
    "marigold": "e53b344b5aa5beec7c141bd5601decaaff0898c9",
}
TEMP = Path(os.environ.get("TEMP", ""))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def source_path_for(entry: dict[str, Any]) -> Path:
    for base in (TEMP / "opencode" / "benchmark-corpus-v080", TEMP / "opencode" / "artwork"):
        candidate = base / entry["filename"]
        if candidate.is_file():
            return candidate
    raise FileNotFoundError(f"Source artwork missing locally: {entry['filename']}")


def run_id_for(entry: dict[str, Any]) -> str:
    if entry["id"] in EXISTING_BASELINE:
        return EXISTING_BASELINE[entry["id"]]
    return f"corpus-{entry['id']}-512-s30"


def verify_package_dir(run_dir: Path, entry: dict[str, Any]) -> tuple[bool, str]:
    manifest_path = run_dir / "package" / "manifest.json"
    if not manifest_path.is_file():
        return False, "missing package/manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        return False, f"invalid manifest json: {exc}"
    if manifest.get("kind") != PACKAGE_KIND or manifest.get("schemaVersion") != PACKAGE_SCHEMA_VERSION:
        return False, "unexpected package kind/schema"
    if manifest.get("source", {}).get("sha256") != entry["sha256"]:
        return False, "package source sha mismatch"
    up = manifest.get("upstream", {})
    for key, expected in (
        ("quantization", BASELINE["quantization"]),
        ("resolution", BASELINE["resolution"]),
        ("depthResolution", BASELINE["depthResolution"]),
        ("steps", BASELINE["steps"]),
        ("seed", BASELINE["seed"]),
        ("revision", UPSTREAM_REV),
    ):
        if up.get(key) != expected:
            return False, f"upstream {key}={up.get(key)} != {expected}"
    if up.get("modelRevisions") != EXPECTED_MODEL_REVISIONS:
        return False, "model revisions mismatch"
    layers = manifest.get("layers", [])
    for layer in layers:
        for key in ("rgba", "depth"):
            rel = layer.get(key)
            if not isinstance(rel, str) or not (run_dir / "package" / rel).is_file():
                return False, f"missing package layer asset {rel}"
    return True, f"verified layers={len(layers)}"


def package_valid(run_dir: Path, entry: dict[str, Any]) -> tuple[bool, str]:
    result_path = run_dir / "result.json"
    ok, detail = verify_package_dir(run_dir, entry)
    if not ok:
        return False, detail
    if result_path.is_file():
        try:
            result = json.loads(result_path.read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            return False, f"invalid result json: {exc}"
        if result.get("status") != "succeeded" and result.get("exitCode") != 0:
            return False, f"result status {result.get('status') or result.get('exitCode')}"
    return True, detail


def salvage_completed_run(run_dir: Path, entry: dict[str, Any]) -> dict[str, Any] | None:
    """Recover a fully published package whose runner crashed before writing result.json."""
    ok, detail = verify_package_dir(run_dir, entry)
    if not ok:
        return None
    result_path = run_dir / "result.json"
    if not result_path.is_file():
        started_path = run_dir / "started.json"
        started_doc = json.loads(started_path.read_text(encoding="utf-8")) if started_path.is_file() else {}
        started_at = started_doc.get("startedAt")
        upstream_stats = None
        stats_files = list((run_dir / "upstream").glob("*/stats.json")) if (run_dir / "upstream").is_dir() else []
        if stats_files:
            try:
                upstream_stats = json.loads(stats_files[0].read_text(encoding="utf-8"))
            except Exception:  # noqa: BLE001
                upstream_stats = None
        worker_result: dict[str, Any] = {"status": "succeeded"}
        log_path = run_dir / "run.log"
        if log_path.is_file():
            for line in reversed(log_path.read_text(encoding="utf-8", errors="replace").splitlines()):
                s = line.strip()
                if s.startswith("{") and s.endswith("}"):
                    try:
                        obj = json.loads(s)
                        if isinstance(obj, dict) and obj.get("status") in ("succeeded", "failed", "cancelled"):
                            worker_result = obj
                            break
                    except Exception:  # noqa: BLE001
                        pass
        manifest = json.loads((run_dir / "package" / "manifest.json").read_text(encoding="utf-8"))
        doc = {
            "runId": run_id_for(entry),
            "artworkId": entry["id"],
            "status": "succeeded" if worker_result.get("status") == "succeeded" else "failed",
            "exitCode": 0 if worker_result.get("status") == "succeeded" else 1,
            "startedAt": started_at,
            "finishedAt": None,
            "wallSeconds": None,
            "sampledPeakProcessTreeRssMb": None,
            "upstreamStats": upstream_stats,
            "workerResult": worker_result,
            "sourceSha256": entry["sha256"],
            "config": BASELINE,
            "failureStage": None,
            "upstreamPsdExists": any((run_dir / "upstream").glob("*.psd")) if (run_dir / "upstream").is_dir() else False,
            "log": str(log_path.relative_to(ROOT)) if log_path.is_file() else None,
            "layerCount": len(manifest.get("layers", [])),
            "manifestSha256": sha256_file(run_dir / "package" / "manifest.json"),
            "compositeSha256": sha256_file(run_dir / "package" / manifest.get("composite", "composite.png")),
            "packageBytes": sum(p.stat().st_size for p in (run_dir / "package").rglob("*") if p.is_file()),
            "validation": detail,
            "recoveredFromCompletedPackageAfterRunnerInterruption": True,
            "note": "Runner interruption occurred after worker published the package; wall time/RSS unavailable for this recovered entry.",
        }
        result_path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    result = json.loads(result_path.read_text(encoding="utf-8"))
    manifest = json.loads((run_dir / "package" / "manifest.json").read_text(encoding="utf-8"))
    return {
        "runId": run_id_for(entry),
        "artworkId": entry["id"],
        "status": "resumed-completed",
        "sourceSha256": entry["sha256"],
        "config": BASELINE,
        "validation": detail,
        "layerCount": len(manifest.get("layers", [])),
        "manifestSha256": sha256_file(run_dir / "package" / "manifest.json"),
        "compositeSha256": sha256_file(run_dir / "package" / manifest.get("composite", "composite.png")),
        "wallSeconds": result.get("wallSeconds"),
        "peakProcessRssMb": result.get("sampledPeakProcessTreeRssMb"),
        "upstreamStats": result.get("upstreamStats"),
        "packageBytes": sum(p.stat().st_size for p in (run_dir / "package").rglob("*") if p.is_file()),
        "recovered": result.get("recoveredFromCompletedPackageAfterRunnerInterruption", False),
    }


def audit_existing(run_dir: Path, entry: dict[str, Any]) -> dict[str, Any] | None:
    ok, detail = package_valid(run_dir, entry)
    if not ok:
        return None
    manifest = json.loads((run_dir / "package" / "manifest.json").read_text(encoding="utf-8"))
    result = json.loads((run_dir / "result.json").read_text(encoding="utf-8"))
    return {
        "runId": run_id_for(entry),
        "artworkId": entry["id"],
        "status": "reused-existing-baseline",
        "sourceSha256": entry["sha256"],
        "sourceBytes": entry["bytes"],
        "sourceDimensions": entry["dimensions"],
        "license": entry["license"],
        "licenseUrl": entry["licenseUrl"],
        "sourcePage": entry["sourcePage"],
        "config": BASELINE,
        "validation": detail,
        "layerCount": len(manifest.get("layers", [])),
        "manifestSha256": sha256_file(run_dir / "package" / "manifest.json"),
        "compositeSha256": sha256_file(run_dir / "package" / manifest.get("composite", "composite.png")),
        "wallSeconds": result.get("wallSeconds"),
        "peakProcessRssMb": result.get("sampledPeakProcessTreeRssMb"),
        "upstreamStats": result.get("upstreamStats"),
        "packageBytes": sum(p.stat().st_size for p in (run_dir / "package").rglob("*") if p.is_file()),
        "note": "Existing v0.7/v0.8 baseline run audited and preserved byte-for-byte; not rerun.",
    }


class MemoryMonitor(threading.Thread):
    def __init__(self, pid: int, interval: float = 2.0) -> None:
        super().__init__(daemon=True)
        self.pid = pid
        self.interval = interval
        self.peak_mb = 0.0
        self._stop_event = threading.Event()
        self._psutil = None
        try:
            import psutil  # type: ignore

            self._psutil = psutil
        except Exception:  # noqa: BLE001
            pass

    def run(self) -> None:
        if self._psutil is None:
            return
        ps = self._psutil
        try:
            proc = ps.Process(self.pid)
        except Exception:  # noqa: BLE001
            return
        while not self._stop_event.is_set():
            try:
                total = proc.memory_info().rss
                for child in proc.children(recursive=True):
                    try:
                        total += child.memory_info().rss
                    except Exception:  # noqa: BLE001
                        pass
                self.peak_mb = max(self.peak_mb, total / (1024 * 1024))
            except Exception:  # noqa: BLE001
                pass
            self._stop_event.wait(self.interval)

    def stop(self) -> None:
        self._stop_event.set()
        self.join(timeout=5)


def salvage_completed_run(run_dir: Path, entry: dict[str, Any]) -> dict[str, Any] | None:
    """Recover a fully published package whose runner crashed before writing result.json."""
    ok, detail = verify_package_dir(run_dir, entry)
    if not ok:
        return None
    # Preserve raw upstream PSD/depth/stats before removing temp job directories.
    job_dir = run_dir / "job"
    if not (run_dir / "upstream").is_dir() and (job_dir / "upstream").is_dir():
        shutil.move(str(job_dir / "upstream"), str(run_dir / "upstream"))
    if job_dir.is_dir():
        shutil.rmtree(job_dir, ignore_errors=True)
    result_path = run_dir / "result.json"
    if not result_path.is_file():
        started_path = run_dir / "started.json"
        started_doc = json.loads(started_path.read_text(encoding="utf-8")) if started_path.is_file() else {}
        started_at = started_doc.get("startedAt")
        wall_seconds = None
        if started_at:
            try:
                started_ts = datetime.strptime(started_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()
                end_candidates = [
                    p.stat().st_mtime
                    for p in [run_dir / "package" / "manifest.json", run_dir / "run.log"]
                    if p.is_file()
                ]
                if end_candidates:
                    wall_seconds = round(max(end_candidates) - started_ts, 2)
            except Exception:  # noqa: BLE001
                wall_seconds = None
        upstream_stats = None
        stats_files = list((run_dir / "upstream").glob("*/stats.json")) if (run_dir / "upstream").is_dir() else []
        if stats_files:
            try:
                upstream_stats = json.loads(stats_files[0].read_text(encoding="utf-8"))
            except Exception:  # noqa: BLE001
                upstream_stats = None
        worker_result: dict[str, Any] = {"status": "succeeded"}
        log_path = run_dir / "run.log"
        if log_path.is_file():
            for line in reversed(log_path.read_text(encoding="utf-8", errors="replace").splitlines()):
                s = line.strip()
                if s.startswith("{") and s.endswith("}"):
                    try:
                        obj = json.loads(s)
                        if isinstance(obj, dict) and obj.get("status") in ("succeeded", "failed", "cancelled"):
                            worker_result = obj
                            break
                    except Exception:  # noqa: BLE001
                        pass
        manifest = json.loads((run_dir / "package" / "manifest.json").read_text(encoding="utf-8"))
        doc = {
            "runId": run_id_for(entry),
            "artworkId": entry["id"],
            "status": "succeeded" if worker_result.get("status") == "succeeded" else "failed",
            "exitCode": 0 if worker_result.get("status") == "succeeded" else 1,
            "startedAt": started_at,
            "finishedAt": None,
            "wallSeconds": wall_seconds,
            "sampledPeakProcessTreeRssMb": None,
            "upstreamStats": upstream_stats,
            "workerResult": worker_result,
            "sourceSha256": entry["sha256"],
            "config": BASELINE,
            "failureStage": None,
            "upstreamPsdExists": any((run_dir / "upstream").glob("*.psd")) if (run_dir / "upstream").is_dir() else False,
            "log": str(log_path.relative_to(ROOT)) if log_path.is_file() else None,
            "layerCount": len(manifest.get("layers", [])),
            "manifestSha256": sha256_file(run_dir / "package" / "manifest.json"),
            "compositeSha256": sha256_file(run_dir / "package" / manifest.get("composite", "composite.png")),
            "packageBytes": sum(p.stat().st_size for p in (run_dir / "package").rglob("*") if p.is_file()),
            "validation": detail,
            "recoveredFromCompletedPackageAfterRunnerInterruption": True,
            "peakProcessRssNote": "Runner monitor was interrupted before recording peak RSS; upstream peak VRAM and timings come from the real upstream stats.json.",
            "note": "Worker published the normalized package and raw upstream outputs; wall time estimated from started.json to package/log mtime.",
        }
        result_path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    result = json.loads(result_path.read_text(encoding="utf-8"))
    manifest = json.loads((run_dir / "package" / "manifest.json").read_text(encoding="utf-8"))
    return {
        "runId": run_id_for(entry),
        "artworkId": entry["id"],
        "status": "resumed-completed",
        "sourceSha256": entry["sha256"],
        "config": BASELINE,
        "validation": detail,
        "layerCount": len(manifest.get("layers", [])),
        "manifestSha256": sha256_file(run_dir / "package" / "manifest.json"),
        "compositeSha256": sha256_file(run_dir / "package" / manifest.get("composite", "composite.png")),
        "wallSeconds": result.get("wallSeconds"),
        "peakProcessRssMb": result.get("sampledPeakProcessTreeRssMb"),
        "upstreamStats": result.get("upstreamStats"),
        "packageBytes": sum(p.stat().st_size for p in (run_dir / "package").rglob("*") if p.is_file()),
        "recovered": result.get("recoveredFromCompletedPackageAfterRunnerInterruption", False),
    }


def quarantine_failed(run_dir: Path) -> None:
    if not run_dir.exists():
        return
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    target = run_dir.with_name(f"{run_dir.name}.failed-{stamp}")
    counter = 1
    while target.exists():
        target = run_dir.with_name(f"{run_dir.name}.failed-{stamp}-{counter}")
        counter += 1
    run_dir.rename(target)


def run_one(
    entry: dict[str, Any],
    *,
    upstream_dir: Path,
    models_dir: Path,
    python_exe: str,
    timeout_s: float,
) -> dict[str, Any]:
    rid = run_id_for(entry)
    run_dir = OUT_ROOT / rid
    existing = OUT_ROOT / rid
    if entry["id"] in EXISTING_BASELINE and existing.is_dir():
        audit = audit_existing(existing, entry)
        if audit:
            return audit
        raise RuntimeError(f"Existing baseline run failed audit: {rid}")

    if run_dir.is_dir():
        salvaged = salvage_completed_run(run_dir, entry)
        if salvaged:
            return salvaged
        # Preserve incomplete/failed attempt diagnostics before retrying.
        quarantine_failed(run_dir)

    src = source_path_for(entry)
    actual_sha = sha256_file(src)
    if actual_sha != entry["sha256"]:
        raise RuntimeError(f"Source SHA mismatch for {entry['id']}: {actual_sha} != {entry['sha256']}")
    if src.stat().st_size != entry["bytes"]:
        raise RuntimeError(f"Source byte-size mismatch for {entry['id']}")

    run_dir.mkdir(parents=True, exist_ok=False)
    request = {
        "protocolVersion": 1,
        "jobId": rid,
        "source": {
            "name": entry["filename"],
            "width": entry["dimensions"][0],
            "height": entry["dimensions"][1],
            "sha256": entry["sha256"],
            "alphaPresent": bool(entry["transparent"]),
        },
        "options": BASELINE,
    }
    (run_dir / "request.json").write_text(json.dumps(request, indent=2) + "\n", encoding="utf-8")
    (run_dir / "source-metadata.json").write_text(
        json.dumps(
            {
                "corpusEntry": entry,
                "corpusLicenseNote": "CC0 artwork used only for local inference/evaluation; original image bytes are not committed.",
                "localPath": str(src),
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    job_dir = run_dir / "job"
    started = now()
    t0 = time.monotonic()
    argv = [
        python_exe,
        str(WORKER),
        "run",
        "--request",
        str(run_dir / "request.json"),
        "--source",
        str(src),
        "--package-dir",
        str(run_dir / "package"),
        "--upstream-dir",
        str(upstream_dir),
        "--models-dir",
        str(models_dir),
        "--job-dir",
        str(job_dir),
        "--retain-job-dir",
        "--timeout",
        str(timeout_s),
    ]
    (run_dir / "started.json").write_text(
        json.dumps(
            {
                "argv": argv,
                "startedAt": started,
                "config": BASELINE,
                "sourceSha256": entry["sha256"],
                "upstreamRevision": UPSTREAM_REV,
                "python": python_exe,
                "note": "Real pinned upstream inference through worker.py CLI; ROCm capability-probed NF4 route.",
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    log_path = run_dir / "run.log"
    final_result: dict[str, Any] = {}
    exit_code = -1
    with log_path.open("w", encoding="utf-8", errors="replace") as log:
        log.write(f"# started {started}\n# argv: {json.dumps(argv)}\n")
        log.flush()
        proc = subprocess.Popen(
            argv,
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        monitor = MemoryMonitor(proc.pid)
        monitor.start()
        assert proc.stdout is not None
        for line in proc.stdout:
            log.write(line)
            log.flush()
            stripped = line.strip()
            if stripped.startswith("{") and stripped.endswith("}"):
                try:
                    obj = json.loads(stripped)
                    if isinstance(obj, dict) and obj.get("status") in ("succeeded", "failed", "cancelled") and "jobId" in obj:
                        final_result = obj
                except Exception:  # noqa: BLE001
                    pass
        exit_code = proc.wait()
        monitor.stop()
        peak_rss_mb = round(monitor.peak_mb, 1)
    wall = round(time.monotonic() - t0, 2)
    finished = now()

    # Preserve raw upstream outputs (PSD/depth/PSD JSON/stats) separately from temp job dirs.
    upstream_src = job_dir / "upstream"
    upstream_dst = run_dir / "upstream"
    if upstream_src.is_dir() and not upstream_dst.exists():
        shutil.move(str(upstream_src), str(upstream_dst))
    upstream_stats = None
    stats_files = list(upstream_dst.glob("*/stats.json")) if upstream_dst.is_dir() else []
    if stats_files:
        try:
            upstream_stats = json.loads(stats_files[0].read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            upstream_stats = None
    if job_dir.is_dir():
        shutil.rmtree(job_dir, ignore_errors=True)

    status = "succeeded" if exit_code == 0 and final_result.get("status") == "succeeded" else "failed"
    result_doc = {
        "runId": rid,
        "artworkId": entry["id"],
        "status": status,
        "exitCode": exit_code,
        "startedAt": started,
        "finishedAt": finished,
        "wallSeconds": wall,
        "sampledPeakProcessTreeRssMb": peak_rss_mb,
        "upstreamStats": upstream_stats,
        "workerResult": final_result,
        "sourceSha256": entry["sha256"],
        "config": BASELINE,
        "failureStage": None
        if status == "succeeded"
        else (final_result.get("error", {}) if isinstance(final_result, dict) else {}).get("code") or "worker-exit",
        "upstreamPsdExists": any(upstream_dst.glob("*.psd")) if upstream_dst.is_dir() else False,
        "log": str(log_path.relative_to(ROOT)),
    }
    if status == "succeeded":
        ok, detail = package_valid(run_dir, entry)
        if not ok:
            status = "failed"
            result_doc["status"] = "failed"
            result_doc["failureStage"] = "post-validation"
            result_doc["validationError"] = detail
        else:
            manifest = json.loads((run_dir / "package" / "manifest.json").read_text(encoding="utf-8"))
            result_doc["layerCount"] = len(manifest.get("layers", []))
            result_doc["manifestSha256"] = sha256_file(run_dir / "package" / "manifest.json")
            result_doc["compositeSha256"] = sha256_file(run_dir / "package" / manifest.get("composite", "composite.png"))
            result_doc["packageBytes"] = sum(p.stat().st_size for p in (run_dir / "package").rglob("*") if p.is_file())
            result_doc["validation"] = detail
    (run_dir / "result.json").write_text(json.dumps(result_doc, indent=2) + "\n", encoding="utf-8")
    return {
        "runId": rid,
        "artworkId": entry["id"],
        "status": status,
        "exitCode": exit_code,
        "wallSeconds": wall,
        "peakProcessRssMb": peak_rss_mb,
        "layerCount": result_doc.get("layerCount"),
        "packageBytes": result_doc.get("packageBytes"),
        "failureStage": result_doc.get("failureStage"),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="Comma-separated artwork ids to run")
    ap.add_argument("--parallel", type=int, default=1)
    ap.add_argument("--upstream-dir", type=Path, default=TEMP / "opencode" / "see-through-verify")
    ap.add_argument("--models-dir", type=Path, default=TEMP / "opencode" / "seethrough-models")
    ap.add_argument("--python", default=sys.executable)
    ap.add_argument("--timeout", type=float, default=7200)
    args = ap.parse_args()
    corpus = json.loads(CORPUS_PATH.read_text(encoding="utf-8"))
    entries = corpus["artworks"]
    if args.only:
        wanted = {x.strip() for x in args.only.split(",") if x.strip()}
        entries = [e for e in entries if e["id"] in wanted]
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    print(f"[runner] {len(entries)} artworks, parallel={args.parallel}", flush=True)
    results: list[dict[str, Any]] = []

    def task(entry: dict[str, Any]) -> dict[str, Any]:
        try:
            res = run_one(
                entry,
                upstream_dir=args.upstream_dir,
                models_dir=args.models_dir,
                python_exe=args.python,
                timeout_s=args.timeout,
            )
        except Exception as exc:  # noqa: BLE001
            res = {"runId": run_id_for(entry), "artworkId": entry["id"], "status": "error", "error": str(exc)}
        print(json.dumps({"runnerEvent": "finished", **res}, ensure_ascii=False), flush=True)
        return res

    if args.parallel <= 1:
        for entry in entries:
            results.append(task(entry))
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.parallel) as pool:
            futures = [pool.submit(task, entry) for entry in entries]
            for fut in concurrent.futures.as_completed(futures):
                results.append(fut.result())
    manifest_path = OUT_ROOT / "corpus-v081-run-manifest.json"
    existing_manifest: dict[str, Any] = {}
    if manifest_path.is_file():
        try:
            existing_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            existing_manifest = {}
    by_id = {r.get("runId"): r for r in existing_manifest.get("runs", []) if r.get("runId")}
    for r in results:
        by_id[r.get("runId")] = r
    manifest_path.write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "kind": "fabposer-v081-corpus-run-manifest",
                "generatedAt": now(),
                "baseline": BASELINE,
                "upstreamRevision": UPSTREAM_REV,
                "runs": sorted(by_id.values(), key=lambda r: str(r.get("runId"))),
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    failed = [r for r in results if r.get("status") not in ("succeeded", "reused-existing-baseline", "resumed-completed")]
    print(f"[runner] done results={len(results)} failed={len(failed)}", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
