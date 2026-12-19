#!/usr/bin/env python3
"""Isolated See-through worker (protocol v1).

This worker validates requests, preflights a pinned upstream checkout/runtime,
runs the pinned upstream pipeline in a separate subprocess without a shell,
normalizes its outputs into FabPoser's source-aligned package, validates the
package, and cleans temporary job data. It never downloads models, never
executes arbitrary command strings, and never silently falls back to cloud.

Real model inference requires the separately installed Python 3.12 + PyTorch
CUDA/ROCm environment, pinned upstream checkout and explicitly installed model
weights. On unsupported hosts the worker returns a structured backend-unavailable
failure; protocol/importer tests use fixtures and do not claim model inference.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import queue
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))
from package_normalizer import (  # noqa: E402
    MAX_LAYERS,
    PACKAGE_KIND,
    PACKAGE_SCHEMA_VERSION,
    UPSTREAM_REPOSITORY,
    UPSTREAM_REVISION,
    NormalizerError,
    normalize_raw_capture,
    sha256_file,
    validate_normalized_package,
)

PROTOCOL_VERSION = 1
STAGES = (
    "preflight",
    "validate-source",
    "load-layerdiff",
    "layerdiff",
    "write-semantic-layers",
    "unload-layerdiff",
    "load-marigold",
    "depth",
    "unload-marigold",
    "postprocess",
    "validate-outputs",
    "ready-for-import",
)
JOB_ID_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")

# Full local snapshot pins (every file diffusers/tokenizers/PSD-normalization
# reads: weights + configs + tokenizer data + LICENSE/NOTICE). Generated from
# docs/evidence/v06-model-manifest.json; no weights are bundled or downloaded.
MODEL_PINS_PATH = Path(__file__).resolve().with_name("model_pins.json")


def _load_model_pins() -> dict[str, Any]:
    data = json.loads(MODEL_PINS_PATH.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schemaVersion") != 1 or not isinstance(data.get("models"), dict):
        raise WorkerError("model-pins-invalid", "Pinned model snapshot manifest is invalid.")
    return data["models"]


class WorkerError(Exception):
    def __init__(self, code: str, message: str, *, checks: list[dict[str, Any]] | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.checks = checks or []


def _is_safe_job_id(value: Any) -> bool:
    return isinstance(value, str) and 2 <= len(value) <= 80 and value[0].isalnum() and all(c in JOB_ID_CHARS for c in value)


def validate_request(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise WorkerError("invalid-request", "Worker request must be an object.")
    if raw.get("protocolVersion") != PROTOCOL_VERSION:
        raise WorkerError("invalid-request", "Unsupported worker protocol version.")
    job_id = raw.get("jobId")
    if not _is_safe_job_id(job_id):
        raise WorkerError("invalid-request", "Worker jobId is invalid.")
    source = raw.get("source")
    if not isinstance(source, dict):
        raise WorkerError("invalid-request", "Worker source is missing.")
    w, h = source.get("width"), source.get("height")
    if (
        not isinstance(w, int)
        or isinstance(w, bool)
        or not isinstance(h, int)
        or isinstance(h, bool)
        or w < 1
        or h < 1
        or w > 8192
        or h > 8192
        or w * h > 32_000_000
    ):
        raise WorkerError("invalid-request", "Worker source dimensions are invalid or exceed limits.")
    sha = source.get("sha256")
    if not isinstance(sha, str) or len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
        raise WorkerError("invalid-request", "Worker source sha256 is invalid.")
    if not isinstance(source.get("name"), str) or not source["name"].strip() or len(source["name"]) > 200:
        raise WorkerError("invalid-request", "Worker source name is invalid.")
    options = raw.get("options")
    if not isinstance(options, dict):
        raise WorkerError("invalid-request", "Worker options are missing.")
    if options.get("backend") not in ("local", "private-compute"):
        raise WorkerError("invalid-request", "Worker backend is invalid.")
    if options.get("upstreamRepository") != UPSTREAM_REPOSITORY or options.get("upstreamRevision") != UPSTREAM_REVISION:
        raise WorkerError("invalid-request", "Worker upstream repository/revision is not pinned.")
    if options.get("quantization") not in ("nf4", "none"):
        raise WorkerError("invalid-request", "Worker quantization must be nf4 or none.")
    for key, lo, hi in (("resolution", 256, 2048), ("depthResolution", 256, 2048), ("steps", 1, 150), ("seed", -2147483648, 2147483647), ("maxLayers", 1, MAX_LAYERS)):
        v = options.get(key)
        if not isinstance(v, int) or isinstance(v, bool) or v < lo or v > hi:
            raise WorkerError("invalid-request", f"Worker option {key} is invalid.")
    if options.get("outputFormat") != PACKAGE_KIND or options.get("outputSchemaVersion") != PACKAGE_SCHEMA_VERSION:
        raise WorkerError("invalid-request", "Worker output format is invalid.")
    if not isinstance(options.get("groupOffload"), bool) or not isinstance(options.get("cpuOffload"), bool):
        raise WorkerError("invalid-request", "Worker offload flags must be boolean.")
    confirmation: dict[str, Any] | None = None
    raw_conf = raw.get("confirmation")
    if raw_conf is not None:
        if not isinstance(raw_conf, dict):
            raise WorkerError("invalid-request", "Worker confirmation must be an object.")
        explicit = raw_conf.get("explicitRemoteTransferConsent")
        if explicit is not None and not isinstance(explicit, bool):
            raise WorkerError("invalid-request", "Worker confirmation consent must be boolean.")
        cleaned: dict[str, Any] = {"explicitRemoteTransferConsent": explicit is True}
        host = raw_conf.get("endpointHost")
        if host is not None:
            if not isinstance(host, str) or not re.fullmatch(r"[A-Za-z0-9.\-:\[\]]{1,200}", host.strip()):
                raise WorkerError("invalid-request", "Worker confirmation endpointHost is invalid.")
            cleaned["endpointHost"] = host.strip()
        endpoint_id = raw_conf.get("endpointId")
        if endpoint_id is not None:
            if not isinstance(endpoint_id, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,120}", endpoint_id.strip()):
                raise WorkerError("invalid-request", "Worker confirmation endpointId is invalid.")
            cleaned["endpointId"] = endpoint_id.strip()
        confirmation = cleaned
    if options.get("backend") == "private-compute":
        if not confirmation or confirmation.get("explicitRemoteTransferConsent") is not True:
            raise WorkerError("invalid-request", "Private compute requires explicit per-job transfer confirmation.")
        if "endpointHost" not in confirmation:
            raise WorkerError("invalid-request", "Private compute requires confirmed endpoint host.")
        if "endpointId" not in confirmation:
            raise WorkerError("invalid-request", "Private compute requires confirmed endpoint id.")
    # Normalize/whitelist: never pass arbitrary request fields to the process.
    return {
        "protocolVersion": 1,
        "jobId": job_id,
        "source": {"name": source["name"].strip()[:200], "width": w, "height": h, "sha256": sha, **({"alphaPresent": bool(source["alphaPresent"])} if isinstance(source.get("alphaPresent"), bool) else {})},
        "options": {
            "backend": options["backend"],
            "upstreamRepository": UPSTREAM_REPOSITORY,
            "upstreamRevision": UPSTREAM_REVISION,
            "quantization": options["quantization"],
            "resolution": options["resolution"],
            "depthResolution": options["depthResolution"],
            "steps": options["steps"],
            "seed": options["seed"],
            "groupOffload": options["groupOffload"],
            "cpuOffload": options["cpuOffload"],
            "maxLayers": options["maxLayers"],
            "outputFormat": PACKAGE_KIND,
            "outputSchemaVersion": PACKAGE_SCHEMA_VERSION,
        },
        **({"confirmation": confirmation} if confirmation is not None else {}),
    }


def _weight_checks(models_dir: Path | None, quantization: str) -> list[dict[str, Any]]:
    if models_dir is None:
        return [{"name": "model weights", "ok": False, "detail": "No --models-dir provided; weights are never bundled/downloaded automatically."}]
    try:
        pins = _load_model_pins()
    except Exception as exc:  # noqa: BLE001
        return [{"name": "model weights", "ok": False, "detail": f"Pinned model snapshot manifest unreadable: {exc}"}]
    checks: list[dict[str, Any]] = []
    suffix = "-nf4" if quantization == "nf4" else ""
    resolved_models = Path(models_dir).resolve()
    for key in (f"seethrough-layerdiff3d{suffix}", f"seethrough-marigold{suffix}"):
        pin = pins.get(key)
        if not isinstance(pin, dict) or not isinstance(pin.get("files"), list):
            checks.append({"name": key, "ok": False, "detail": f"No pinned snapshot manifest entry for {key}."})
            continue
        root = resolved_models / key
        if not root.is_dir():
            checks.append({"name": key, "ok": False, "detail": f"Missing pinned snapshot directory {key}; install explicitly after license review."})
            continue
        expected = {str(f["path"]): (int(f["bytes"]), str(f["sha256"])) for f in pin["files"]}
        errors: list[str] = []
        for rel in sorted(expected):
            size, sha = expected[rel]
            path = root / rel
            if path.is_symlink() or not path.is_file():
                errors.append(f"missing {key}/{rel}")
                continue
            if path.stat().st_size != size:
                errors.append(f"size mismatch {key}/{rel}")
                continue
            if sha256_file(path) != sha:
                errors.append(f"SHA-256 mismatch {key}/{rel}")
        actual_files = {
            p.relative_to(root).as_posix()
            for p in root.rglob("*")
            if p.is_file() or p.is_symlink()
        }
        unexpected = sorted(actual_files - set(expected))
        if unexpected:
            errors.append(f"unexpected files in {key}: {', '.join(unexpected[:5])}")
        if errors:
            checks.append({"name": key, "ok": False, "detail": "; ".join(errors[:6])[:900]})
        else:
            checks.append(
                {
                    "name": key,
                    "ok": True,
                    "detail": f"{len(expected)} pinned snapshot files verified by byte size + SHA-256; no unexpected files.",
                }
            )
    return checks


def check_upstream_checkout(upstream_dir: Path | None) -> dict[str, Any]:
    if upstream_dir is None or not upstream_dir.is_dir():
        return {"name": "pinned upstream checkout", "ok": False, "detail": "No upstream See-through checkout configured."}
    if not (upstream_dir / "LICENSE").is_file() or not (upstream_dir / "inference" / "scripts" / "inference_psd_quantized.py").is_file():
        return {"name": "pinned upstream checkout", "ok": False, "detail": "Upstream checkout is incomplete or not the pinned See-through tree."}
    try:
        result = subprocess.run(["git", "-C", str(upstream_dir), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10, check=False)
        rev = result.stdout.strip()
        if result.returncode != 0 or rev != UPSTREAM_REVISION:
            return {"name": "pinned upstream checkout", "ok": False, "detail": f"Expected {UPSTREAM_REVISION}, got {rev or 'unknown'}."}
        status = subprocess.run(
            ["git", "-C", str(upstream_dir), "status", "--porcelain", "--untracked-files=all"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if status.returncode != 0 or status.stdout.strip():
            return {
                "name": "pinned upstream checkout",
                "ok": False,
                "detail": "Upstream checkout has local modifications or untracked files; refusing to run a dirty pinned checkout.",
            }
        return {"name": "pinned upstream checkout", "ok": True, "detail": f"Upstream checkout at pinned {rev} (clean)."}
    except Exception as exc:  # noqa: BLE001
        return {"name": "pinned upstream checkout", "ok": False, "detail": f"Could not verify upstream revision: {exc}"}


def preflight_environment(
    *,
    upstream_dir: Path | None = None,
    models_dir: Path | None = None,
    quantization: str = "nf4",
    require_runtime: bool = True,
) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []
    py_ok = sys.version_info[:2] == (3, 12)
    checks.append({"name": "Python 3.12 isolated environment", "ok": py_ok, "detail": f"Python {platform.python_version()} ({sys.executable})."})
    torch_version = None
    cuda_available = False
    try:
        import torch  # type: ignore

        torch_version = getattr(torch, "__version__", None)
        cuda_available = bool(torch.cuda.is_available())
    except Exception as exc:  # noqa: BLE001
        checks.append({"name": "PyTorch CUDA/ROCm runtime", "ok": False, "detail": f"torch/diffusers runtime not importable: {exc}"})
    else:
        torch_ok = isinstance(torch_version, str) and torch_version.startswith("2.8.") and cuda_available
        checks.append(
            {
                "name": "PyTorch CUDA/ROCm runtime",
                "ok": torch_ok,
                "detail": f"torch {torch_version}; accelerator available={cuda_available}.",
            }
        )
        if not torch_ok:
            checks.append({"name": "supported accelerator", "ok": False, "detail": "Requires PyTorch 2.8 CUDA/ROCm wheel and a validated supported GPU; current host is not validated."})
    if quantization == "nf4":
        try:
            import bitsandbytes  # type: ignore  # noqa: F401

            checks.append({"name": "bitsandbytes NF4", "ok": True, "detail": "bitsandbytes importable."})
        except Exception as exc:  # noqa: BLE001
            checks.append({"name": "bitsandbytes NF4", "ok": False, "detail": f"bitsandbytes not importable: {exc}"})
    checks.append(check_upstream_checkout(upstream_dir))
    checks.extend(_weight_checks(models_dir, quantization))
    available = all(c["ok"] for c in checks) if require_runtime else True
    reason = None if available else "; ".join(f"{c['name']}: {c['detail']}" for c in checks if not c["ok"])
    return {
        "protocolVersion": 1,
        "platform": platform.platform(),
        "python": platform.python_version(),
        "available": available,
        "checks": checks,
        "reason": reason,
    }


def emit(events: list[dict[str, Any]] | Callable[[dict[str, Any]], None] | None, job_id: str, stage: str, status: str, message: str | None = None, *, fraction: float | None = None, elapsed_ms: int | None = None) -> None:
    event: dict[str, Any] = {"protocolVersion": 1, "jobId": job_id, "stage": stage, "status": status, "fraction": fraction}
    if message:
        event["message"] = message[:280]
    if elapsed_ms is not None:
        event["elapsedMs"] = elapsed_ms
    if callable(events):
        events(event)
    elif isinstance(events, list):
        events.append(event)


def isolated_argv(
    *,
    python_exe: str,
    upstream_dir: Path,
    models_dir: Path,
    source_path: Path,
    save_dir: Path,
    request: dict[str, Any],
) -> list[str]:
    """Explicit argv array (no shell) pointing at the pinned script and verified local weights."""
    o = request["options"]
    suffix = "-nf4" if o["quantization"] == "nf4" else ""
    layerdiff_dir = models_dir.resolve() / f"seethrough-layerdiff3d{suffix}"
    marigold_dir = models_dir.resolve() / f"seethrough-marigold{suffix}"
    return [
        python_exe,
        str(upstream_dir.resolve() / "inference" / "scripts" / "inference_psd_quantized.py"),
        "--srcp",
        str(source_path.resolve()),
        "--save_dir",
        str(save_dir.resolve()),
        "--seed",
        str(o["seed"]),
        "--resolution",
        str(o["resolution"]),
        "--resolution_depth",
        str(o["depthResolution"]),
        "--num_inference_steps",
        str(o["steps"]),
        "--quant_mode",
        o["quantization"],
        "--repo_id_layerdiff",
        str(layerdiff_dir),
        "--repo_id_depth",
        str(marigold_dir),
        "--save_to_psd",
        "--group_offload" if o["groupOffload"] else "--no_group_offload",
        "--cpu_offload" if o["cpuOffload"] else "--no_cpu_offload",
    ]


def isolated_env(home_dir: Path) -> dict[str, str]:
    """Minimal allowlisted environment with offline/telemetry-off model loading."""
    home_dir = home_dir.resolve()
    env = {
        "PATH": os.environ.get("PATH", ""),
        "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
        "WINDIR": os.environ.get("WINDIR", ""),
        "HOME": str(home_dir),
        "USERPROFILE": str(home_dir),
        "TEMP": str(home_dir / "tmp"),
        "TMP": str(home_dir / "tmp"),
        "HF_HOME": str(home_dir / "hf-home"),
        "XDG_CACHE_HOME": str(home_dir / "cache"),
        "TORCH_HOME": str(home_dir / "torch-home"),
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "DIFFUSERS_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "DO_NOT_TRACK": "1",
        "PYTHONNOUSERSITE": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONPYCACHEPREFIX": str(home_dir / "pycache"),
        "OMP_NUM_THREADS": "8",
        "MKL_NUM_THREADS": "8",
    }
    return {k: v for k, v in env.items() if v != ""}


def _terminate_process_tree(proc: subprocess.Popen[str]) -> None:
    """Terminate the child and any descendants (best effort, no shell)."""
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                capture_output=True,
                timeout=10,
                check=False,
            )
        except Exception:  # noqa: BLE001
            pass
        try:
            proc.kill()
        except Exception:  # noqa: BLE001
            pass
        return
    try:
        os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
    except Exception:  # noqa: BLE001
        try:
            proc.terminate()
        except Exception:  # noqa: BLE001
            pass
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:  # noqa: BLE001
            try:
                proc.kill()
            except Exception:  # noqa: BLE001
                pass


def run_isolated_process(
    argv: list[str],
    *,
    cwd: Path,
    env: dict[str, str],
    cancel_event: threading.Event | None = None,
    timeout_s: float = 1800,
    on_line: Callable[[str], None] | None = None,
) -> tuple[int | None, str]:
    """Run a bounded child process without a shell. Returns (returncode, status)."""
    popen_kwargs: dict[str, Any] = {}
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    else:
        popen_kwargs["start_new_session"] = True
    proc = subprocess.Popen(
        argv,
        cwd=str(cwd),
        env=env,
        shell=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        **popen_kwargs,
    )
    lines: queue.Queue[str | None] = queue.Queue()
    tail: list[str] = []

    def reader() -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            lines.put(line.rstrip("\r\n"))
        lines.put(None)

    thread = threading.Thread(target=reader, daemon=True)
    thread.start()
    start = time.monotonic()
    status = "completed"
    while proc.poll() is None:
        if cancel_event is not None and cancel_event.is_set():
            status = "cancelled"
            _terminate_process_tree(proc)
            break
        if time.monotonic() - start > timeout_s:
            status = "timeout"
            _terminate_process_tree(proc)
            break
        time.sleep(0.05)
        while True:
            try:
                line = lines.get_nowait()
            except queue.Empty:
                break
            if line is None:
                break
            tail.append(line[:1000])
            if len(tail) > 60:
                tail.pop(0)
            if on_line:
                on_line(line)
    if status != "completed":
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            try:
                proc.wait(timeout=5)
            except Exception:  # noqa: BLE001
                pass
    else:
        proc.wait()
        while True:
            try:
                line = lines.get_nowait()
            except queue.Empty:
                break
            if line is None:
                break
            tail.append(line[:1000])
            if len(tail) > 60:
                tail.pop(0)
            if on_line:
                on_line(line)
    try:
        if proc.stdout is not None:
            proc.stdout.close()
    except Exception:  # noqa: BLE001
        pass
    return proc.returncode, status


def _publish_package(staging_package: Path, package_dir: Path) -> None:
    """Publish a validated package by same-filesystem rename without deleting existing targets."""
    target_parent = package_dir.parent
    temp_dir = Path(tempfile.mkdtemp(prefix=".fabposer-publish-", dir=str(target_parent)))
    # copytree expects a non-existent destination; the mkdtemp reservation is ours and empty.
    shutil.rmtree(temp_dir)
    try:
        shutil.copytree(staging_package, temp_dir)
        if package_dir.exists() or package_dir.is_symlink():
            raise WorkerError("invalid-request", "Output package directory already exists; refusing to overwrite.")
        try:
            os.rename(temp_dir, package_dir)
        except OSError as exc:
            raise WorkerError(
                "invalid-request",
                f"Output package could not be published without replacing an existing target: {exc}",
            ) from exc
        temp_dir = None  # type: ignore[assignment]
    finally:
        if temp_dir is not None and temp_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)


def run_job(
    request_raw: Any,
    *,
    source_path: Path,
    package_dir: Path,
    upstream_dir: Path | None = None,
    models_dir: Path | None = None,
    job_dir: Path | None = None,
    events: list[dict[str, Any]] | Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
    timeout_s: float = 1800,
    dry_run_preflight: bool = False,
) -> dict[str, Any]:
    raw_job = request_raw.get("jobId") if isinstance(request_raw, dict) else None
    job_id = raw_job if _is_safe_job_id(raw_job) else "invalid"
    current_stage = "preflight"
    passed_job_dir = job_dir is not None
    if job_dir is None:
        job_dir = Path(tempfile.mkdtemp(prefix="fabposer-st-job-")).resolve()
    else:
        job_dir = Path(job_dir).resolve()
    package_dir = Path(package_dir).resolve()
    own_job_dir = not passed_job_dir
    try:
        if passed_job_dir:
            if job_dir.exists():
                raise WorkerError(
                    "invalid-request",
                    "Job directory already exists; refusing to reuse or delete an existing directory.",
                )
            job_dir.mkdir(parents=True, exist_ok=True)
            own_job_dir = True
        emit(events, job_id, "preflight", "started", "Validating request and isolated runtime.")
        req = validate_request(request_raw)
        job_id = req["jobId"]
        emit(events, job_id, "preflight", "completed", "Request validated.")
        if req["options"]["backend"] == "private-compute":
            raise WorkerError(
                "unsupported-backend",
                "Private compute requests require a paired native private-host transport; this local worker does not execute them.",
            )
        if package_dir.exists() or package_dir.is_symlink():
            raise WorkerError("invalid-request", "Output package directory already exists; refusing to overwrite.")
        if not package_dir.parent.is_dir():
            raise WorkerError("invalid-request", "Output package parent directory does not exist.")
        current_stage = "validate-source"
        emit(events, job_id, "validate-source", "started", "Checking source file hash and dimensions.")
        source_path = Path(source_path).resolve()
        if not source_path.is_file():
            raise WorkerError("invalid-source", "Source image file does not exist.")
        if source_path.stat().st_size > 128 * 1024 * 1024:
            raise WorkerError("invalid-source", "Source image exceeds size limit.")
        actual_sha = sha256_file(source_path)
        if actual_sha != req["source"]["sha256"]:
            raise WorkerError("hash-mismatch", "Source image SHA-256 does not match request.")
        try:
            from PIL import Image

            with Image.open(source_path) as im:
                if im.size != (req["source"]["width"], req["source"]["height"]):
                    raise WorkerError("invalid-source", f"Source dimensions {im.size} do not match request.")
        except WorkerError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise WorkerError("invalid-source", f"Source image could not be decoded: {exc}") from exc
        emit(events, job_id, "validate-source", "completed", "Source verified.")
        current_stage = "preflight"
        pre = preflight_environment(
            upstream_dir=upstream_dir,
            models_dir=models_dir,
            quantization=req["options"]["quantization"],
        )
        if dry_run_preflight:
            return {"protocolVersion": 1, "jobId": job_id, "status": "preflight", "preflight": pre}
        if not pre["available"]:
            raise WorkerError(
                "backend-unavailable",
                pre["reason"] or "No compatible See-through runtime is installed.",
                checks=pre["checks"],
            )
        assert upstream_dir is not None
        assert models_dir is not None
        if cancel_event is not None and cancel_event.is_set():
            raise WorkerError("cancelled", "Job cancelled before model load.")
        source_stem = source_path.stem
        upstream_out = job_dir / "upstream"
        upstream_out.mkdir(parents=True, exist_ok=True)
        # Copy the source into the per-job directory so upstream never writes next to the user source.
        staged_source = job_dir / "source" / source_path.name
        staged_source.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source_path, staged_source)
        argv = isolated_argv(
            python_exe=sys.executable,
            upstream_dir=upstream_dir,
            models_dir=models_dir,
            source_path=staged_source,
            save_dir=upstream_out,
            request=req,
        )
        env = isolated_env(job_dir)
        for sub in ("tmp", "hf-home", "cache", "torch-home", "pycache"):
            (job_dir / sub).mkdir(parents=True, exist_ok=True)

        stage_markers = {
            "Building LayerDiff3D pipeline": "load-layerdiff",
            "Running LayerDiff3D": "layerdiff",
            "Building Marigold depth pipeline": "load-marigold",
            "Running Marigold depth": "depth",
            "Running PSD assembly": "postprocess",
        }

        def on_line(line: str) -> None:
            nonlocal current_stage
            for marker, stage in stage_markers.items():
                if marker in line:
                    current_stage = stage
                    emit(events, job_id, stage, "started", line.strip())
                    break

        current_stage = "load-layerdiff"
        emit(events, job_id, "load-layerdiff", "started", "Launching pinned upstream pipeline.")
        code, proc_status = run_isolated_process(
            argv,
            cwd=upstream_dir,
            env=env,
            cancel_event=cancel_event,
            timeout_s=timeout_s,
            on_line=on_line,
        )
        if proc_status == "cancelled":
            raise WorkerError("cancelled", "Job cancelled while upstream inference was running.")
        if proc_status == "timeout":
            raise WorkerError("timeout", "Upstream inference exceeded the allowed time budget.")
        if code != 0:
            raise WorkerError("inference-failed", f"Upstream inference exited with code {code}. See isolated worker log.")
        current_stage = "validate-outputs"
        emit(events, job_id, "validate-outputs", "started", "Normalizing and validating actual upstream outputs.")
        # Actual upstream output contract with --save_to_psd: <save_dir>/<stem>.psd + .psd.json.
        psd_path = upstream_out / f"{source_stem}.psd"
        psd_json = upstream_out / f"{source_stem}.psd.json"
        if not psd_path.is_file() or not psd_json.is_file():
            raise WorkerError("invalid-output", "Upstream completed without the expected PSD/JSON outputs.")
        staging_package = job_dir / "package-staging"
        try:
            from psd_normalizer import normalize_psd_output

            manifest = normalize_psd_output(
                psd_path=psd_path,
                psd_json_path=psd_json,
                source_path=staged_source,
                package_dir=staging_package,
                job_id=job_id,
                request=req,
            )
        except Exception as exc:  # noqa: BLE001
            raise WorkerError("invalid-output", f"Output normalization failed: {exc}") from exc
        try:
            validate_normalized_package(
                staging_package,
                expected_source_sha=req["source"]["sha256"],
                expected_dimensions=(req["source"]["width"], req["source"]["height"]),
            )
        except Exception as exc:  # noqa: BLE001
            raise WorkerError("invalid-output", f"Normalized package validation failed: {exc}") from exc
        manifest_bytes = (staging_package / "manifest.json").read_bytes()
        manifest_sha = hashlib.sha256(manifest_bytes).hexdigest()
        layer_count = len(manifest["layers"])
        emit(events, job_id, "validate-outputs", "completed", f"Validated {layer_count} semantic layers.")
        # Publish only after complete validation via same-filesystem rename; existing targets are never deleted.
        _publish_package(staging_package, package_dir)
        emit(events, job_id, "ready-for-import", "completed", "Normalized source-aligned package ready for FabPoser import.")
        return {
            "protocolVersion": 1,
            "jobId": job_id,
            "status": "succeeded",
            "packageManifest": "manifest.json",
            "manifestSha256": manifest_sha,
            "layerCount": layer_count,
            "stats": manifest.get("stats", {}),
        }
    except WorkerError as err:
        if err.code == "cancelled":
            emit(events, job_id, current_stage, "cancelled", err.message)
            return {"protocolVersion": 1, "jobId": job_id, "status": "cancelled", "error": {"code": "cancelled", "message": err.message}}
        emit(events, job_id, current_stage, "failed", err.message)
        return {
            "protocolVersion": 1,
            "jobId": job_id,
            "status": "failed",
            "error": {"code": err.code, "message": err.message[:400]},
            **({"checks": err.checks} if err.checks else {}),
        }
    except Exception as exc:  # noqa: BLE001
        emit(events, job_id, current_stage, "failed", str(exc))
        return {"protocolVersion": 1, "jobId": job_id, "status": "failed", "error": {"code": "worker-failed", "message": str(exc)[:400]}}
    finally:
        if own_job_dir and job_dir.exists():
            try:
                shutil.rmtree(job_dir)
            except Exception:  # noqa: BLE001
                pass

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="FabPoser isolated See-through worker protocol v1")
    sub = parser.add_subparsers(dest="command", required=True)
    p_pre = sub.add_parser("preflight", help="Report runtime/model/upstream availability without running inference")
    p_pre.add_argument("--upstream-dir", type=Path, default=None)
    p_pre.add_argument("--models-dir", type=Path, default=None)
    p_pre.add_argument("--quantization", choices=["nf4", "none"], default="nf4")
    p_run = sub.add_parser("run", help="Run a validated See-through job (requires compatible installed runtime/weights)")
    p_run.add_argument("--request", type=Path, required=True)
    p_run.add_argument("--source", type=Path, required=True)
    p_run.add_argument("--package-dir", type=Path, required=True)
    p_run.add_argument("--upstream-dir", type=Path, default=None)
    p_run.add_argument("--models-dir", type=Path, default=None)
    p_run.add_argument("--job-dir", type=Path, default=None)
    p_run.add_argument("--timeout", type=float, default=1800)
    args = parser.parse_args(argv)
    if args.command == "preflight":
        report = preflight_environment(upstream_dir=args.upstream_dir, models_dir=args.models_dir, quantization=args.quantization)
        print(json.dumps(report, indent=2))
        return 0 if report["available"] else 3
    if args.command == "run":
        try:
            raw = json.loads(args.request.read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            print(json.dumps({"protocolVersion": 1, "jobId": "unknown", "status": "failed", "error": {"code": "invalid-request", "message": f"Request JSON invalid: {exc}"}}))
            return 2

        def output_event(e: dict[str, Any]) -> None:
            print(json.dumps(e, ensure_ascii=False), flush=True)

        result = run_job(
            raw,
            source_path=args.source,
            package_dir=args.package_dir,
            upstream_dir=args.upstream_dir,
            models_dir=args.models_dir,
            job_dir=args.job_dir,
            events=output_event,
            timeout_s=args.timeout,
        )
        print(json.dumps(result, ensure_ascii=False), flush=True)
        return 0 if result.get("status") == "succeeded" else 1
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
