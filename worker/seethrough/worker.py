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
        result = subprocess.run(["git", "-C", str(upstream_dir), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=60, check=False)
        rev = result.stdout.strip()
        if result.returncode != 0 or rev != UPSTREAM_REVISION:
            return {"name": "pinned upstream checkout", "ok": False, "detail": f"Expected {UPSTREAM_REVISION}, got {rev or 'unknown'}."}
        status = subprocess.run(
            ["git", "-C", str(upstream_dir), "status", "--porcelain", "--untracked-files=all"],
            capture_output=True,
            text=True,
            timeout=60,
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


def _nvidia_smi_info() -> dict[str, Any]:
    """Query NVIDIA GPU identity/driver/VRAM without a shell (Linux/Windows)."""
    try:
        result = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,driver_version",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"nvidia-smi unavailable: {exc}"}
    if result.returncode != 0 or not result.stdout.strip():
        return {"ok": False, "error": (result.stderr or "nvidia-smi returned no GPU rows").strip()[:240]}
    first = result.stdout.strip().splitlines()[0]
    parts = [p.strip() for p in first.split(",")]
    if len(parts) < 3:
        return {"ok": False, "error": f"Unexpected nvidia-smi row: {first[:120]}"}
    try:
        gpu_mb = float(parts[1])
        driver = parts[2]
    except Exception:  # noqa: BLE001
        return {"ok": False, "error": f"Could not parse nvidia-smi row: {first[:120]}"}
    return {"ok": True, "name": parts[0], "memoryTotalMb": gpu_mb, "driverVersion": driver}


def _system_memory_mb() -> float | None:
    """Total physical RAM in MiB using stdlib/platform facilities only."""
    try:
        if Path("/proc/meminfo").is_file():
            for line in Path("/proc/meminfo").read_text(encoding="utf-8", errors="replace").splitlines():
                if line.startswith("MemTotal:"):
                    return int(line.split()[1]) / 1024.0
        if os.name == "nt":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return stat.ullTotalPhys / (1024.0 * 1024.0)
    except Exception:  # noqa: BLE001
        return None
    return None


def _enum_accelerator_devices(torch_mod: Any) -> list[dict[str, Any]]:
    devices: list[dict[str, Any]] = []
    try:
        count = int(torch_mod.cuda.device_count())
    except Exception:  # noqa: BLE001
        return devices
    for index in range(count):
        try:
            props = torch_mod.cuda.get_device_properties(index)
            devices.append(
                {
                    "index": index,
                    "name": str(getattr(props, "name", "unknown")),
                    "gcnArchName": str(getattr(props, "gcnArchName", "") or ""),
                    "memoryBytes": int(getattr(props, "total_memory", 0) or 0),
                    "multiProcessorCount": int(getattr(props, "multi_processor_count", 0) or 0),
                }
            )
        except Exception as exc:  # noqa: BLE001
            devices.append({"index": index, "name": "unknown", "gcnArchName": "", "memoryBytes": 0, "error": str(exc)[:180]})
    return devices


def _gpu_allocation_probe(device_index: int = 0) -> dict[str, Any]:
    """Real accelerator allocation + precision/conv/attention probe (not just is_available)."""
    try:
        import torch  # type: ignore

        if not torch.cuda.is_available():
            return {"ok": False, "error": "torch.cuda.is_available() is false"}
        start = time.monotonic()
        device = torch.device(f"cuda:{int(device_index)}")
        a = torch.randn((512, 512), device=device, dtype=torch.float32)
        c32 = a @ a
        b16 = torch.randn((256, 256), device=device, dtype=torch.bfloat16)
        c16 = b16 @ b16
        conv = torch.nn.Conv2d(4, 4, 3, padding=1).to(device=device, dtype=torch.bfloat16)
        x = torch.randn((1, 4, 32, 32), device=device, dtype=torch.bfloat16)
        y = conv(x)
        q = torch.randn((1, 2, 64, 32), device=device, dtype=torch.bfloat16)
        att = torch.nn.functional.scaled_dot_product_attention(q, q, q)
        torch.cuda.synchronize(device)
        finite = all(bool(torch.isfinite(t).all().item()) for t in (c32, c16, y, att))
        del a, c32, b16, c16, conv, x, y, q, att
        torch.cuda.empty_cache()
        elapsed_ms = round((time.monotonic() - start) * 1000.0, 2)
        return {
            "ok": finite,
            "elapsedMs": elapsed_ms,
            "ops": ["fp32-matmul", "bf16-matmul", "bf16-conv2d", "bf16-sdpa"],
            "error": None if finite else "probe output was non-finite",
        }
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"Accelerator allocation/inference probe failed: {exc}"}


def _nf4_quantization_probe(device_index: int = 0) -> dict[str, Any]:
    """Real 4-bit NF4 quantization/dequantization forward probe on the selected device."""
    try:
        import torch  # type: ignore
        import bitsandbytes as bnb  # type: ignore

        start = time.monotonic()
        device = torch.device(f"cuda:{int(device_index)}")
        layer = bnb.nn.Linear4bit(
            256,
            256,
            bias=False,
            quant_type="nf4",
            compute_dtype=torch.bfloat16,
            compress_statistics=True,
        ).to(device)
        x = torch.randn((2, 256), device=device, dtype=torch.bfloat16)
        out = layer(x)
        torch.cuda.synchronize(device)
        finite = bool(torch.isfinite(out).all().item())
        del layer, x, out
        torch.cuda.empty_cache()
        return {
            "ok": finite,
            "elapsedMs": round((time.monotonic() - start) * 1000.0, 2),
            "bitsandbytesVersion": str(getattr(bnb, "__version__", "unknown")),
            "error": None if finite else "NF4 probe output was non-finite",
        }
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"NF4 quantization/dequantization probe failed: {exc}"}


def _rocm_vendor_listing(system: str, gcn_arch: str) -> bool:
    """Conservative AMD ROCm 10.2 documented support check (fetched 2026-12-20).

    Anything outside this list may still work through the real capability probe,
    but is reported as capability-validated rather than vendor-listed.
    """
    arch = (gcn_arch or "").lower()
    if system == "Windows":
        try:
            build = int(getattr(sys, "getwindowsversion", lambda: None)().build)  # type: ignore[union-attr]
        except Exception:  # noqa: BLE001
            build = 0
        return build >= 22000 and arch in {
            "gfx1030",  # Radeon PRO W6000 series
            "gfx1100",
            "gfx1101",
            "gfx1102",
            "gfx1150",
            "gfx1151",
            "gfx1200",
            "gfx1201",
        }
    if system == "Linux":
        return arch in {
            "gfx1030",
            "gfx1100",
            "gfx1101",
            "gfx1102",
            "gfx1103",
            "gfx1150",
            "gfx1151",
            "gfx1152",
            "gfx1153",
            "gfx1200",
            "gfx1201",
            "gfx1250",
            "gfx90a",
            "gfx908",
            "gfx942",
            "gfx950",
        }
    return False


def _preflight_rocm_environment(
    *,
    upstream_dir: Path | None,
    models_dir: Path | None,
    effective_quant: str,
    profile_name: str | None,
    torch_mod: Any,
) -> dict[str, Any]:
    """Capability-based AMD ROCm preflight (validated on Windows/ROCm 10.2/gfx1031)."""
    from install_models import PROFILES as _PROFILES

    system = platform.system()
    arch = platform.machine()
    torch_version = str(getattr(torch_mod, "__version__", "unknown"))
    hip_version = str(getattr(getattr(torch_mod, "version", None), "hip", None) or "")
    rocm_version = str(getattr(getattr(torch_mod, "version", None), "rocm", None) or "")
    try:
        import torchvision  # type: ignore

        torchvision_version = str(getattr(torchvision, "__version__", "unknown"))
    except Exception as exc:  # noqa: BLE001
        torchvision_version = f"missing ({exc})"

    checks: list[dict[str, Any]] = []
    checks.append(
        {
            "name": "Python 3.12 isolated environment",
            "ok": sys.version_info[:2] == (3, 12),
            "detail": f"Python {platform.python_version()} ({sys.executable}).",
        }
    )
    if system == "Windows":
        try:
            build = int(sys.getwindowsversion().build)
        except Exception:  # noqa: BLE001
            build = 0
        os_ok = arch in ("AMD64", "x86_64")
        checks.append(
            {
                "name": "AMD ROCm host platform",
                "ok": os_ok,
                "detail": (
                    f"Windows {platform.release()} build {build} ({arch}); AMD's official ROCm Windows "
                    "matrix lists Windows 11 25H2 (not Windows 10), so support here is determined only by "
                    "the real capability probe below."
                ),
            }
        )
    else:
        os_ok = system == "Linux" and arch.lower() in ("x86_64", "amd64")
        checks.append(
            {
                "name": "AMD ROCm host platform",
                "ok": os_ok,
                "detail": f"{system} {platform.release()} ({arch}); requires Linux x86_64 or validated Windows x64 ROCm runtime.",
            }
        )
    runtime_ok = (
        torch_version.startswith("2.14.")
        and torchvision_version.startswith("0.29.")
        and hip_version != ""
        and rocm_version.startswith("10.2.")
    )
    checks.append(
        {
            "name": "PyTorch ROCm runtime",
            "ok": runtime_ok,
            "detail": (
                f"torch {torch_version}; torchvision {torchvision_version}; HIP {hip_version}; ROCm {rocm_version}. "
                "Validated route: torch 2.14.0+rocm10.2.0 / torchvision 0.29.0+rocm10.2.0."
            ),
        }
    )

    devices = _enum_accelerator_devices(torch_mod)
    gpu: dict[str, Any] | None = None
    gpu_memory_bytes: int | None = None
    device_env: dict[str, str] = {}
    accelerator: dict[str, Any] | None = None
    if not devices:
        checks.append({"name": "AMD GPU identity", "ok": False, "detail": "torch.cuda.device_count() returned no devices."})
        checks.append({"name": "GPU allocation/inference probe", "ok": False, "detail": "Skipped: no accelerator device."})
        checks.append({"name": "VRAM capacity", "ok": False, "detail": "No accelerator device available."})
    else:
        selected: dict[str, Any] | None = None
        selected_probe: dict[str, Any] | None = None
        probe_errors: list[str] = []
        for device in devices:
            probe = _gpu_allocation_probe(device["index"])
            if probe["ok"]:
                selected = device
                selected_probe = probe
                break
            probe_errors.append(f"device {device['index']} ({device.get('name', '?')} / {device.get('gcnArchName', '?')}): {probe.get('error')}")
        if selected is None:
            details = "; ".join(probe_errors)[:900]
            checks.append(
                {
                    "name": "AMD GPU identity",
                    "ok": False,
                    "detail": ", ".join(f"device {d['index']}: {d.get('name')} ({d.get('gcnArchName')})" for d in devices),
                }
            )
            checks.append({"name": "GPU allocation/inference probe", "ok": False, "detail": details or "No device passed the probe."})
            checks.append({"name": "VRAM capacity", "ok": False, "detail": "No capability-probed accelerator device."})
        else:
            gpu_memory_bytes = int(selected["memoryBytes"])
            vram_gb = gpu_memory_bytes / (1024**3)
            vendor_listed = bool(os_ok and _rocm_vendor_listing(system, selected["gcnArchName"]))
            support_level = "vendor-listed" if vendor_listed else "capability-validated-community"
            support_note = (
                "AMD's published ROCm matrix lists this OS/architecture."
                if vendor_listed
                else "Not listed in AMD's published ROCm 10.2 OS/GPU support matrix; execution is allowed only because real probes passed."
            )
            gpu = {
                "ok": True,
                "name": selected["name"],
                "vendor": "AMD",
                "architecture": selected["gcnArchName"],
                "memoryTotalMb": gpu_memory_bytes / (1024 * 1024),
                "deviceIndex": selected["index"],
                "multiProcessorCount": selected.get("multiProcessorCount", 0),
                "vendorListed": vendor_listed,
                "supportLevel": support_level,
                "supportNote": support_note,
            }
            accelerator = {
                "backend": "rocm",
                "deviceIndex": selected["index"],
                "deviceName": selected["name"],
                "gcnArchName": selected["gcnArchName"],
                "torchVersion": torch_version,
                "torchvisionVersion": torchvision_version,
                "hipVersion": hip_version,
                "rocmVersion": rocm_version,
                "supportLevel": support_level,
                "vendorListed": vendor_listed,
            }
            existing_visible = os.environ.get("HIP_VISIBLE_DEVICES")
            if existing_visible is not None and existing_visible.strip() != "":
                device_env = {"HIP_VISIBLE_DEVICES": existing_visible.strip()}
            else:
                device_env = {"HIP_VISIBLE_DEVICES": str(selected["index"])}
            checks.append(
                {
                    "name": "AMD GPU identity",
                    "ok": True,
                    "detail": (
                        f"{selected['name']} ({selected['gcnArchName']}) {vram_gb:.1f} GiB VRAM, device index "
                        f"{selected['index']}; {support_note}"
                    ),
                }
            )
            min_vram_gb = 20.0 if effective_quant == "none" else 8.0
            checks.append(
                {
                    "name": "VRAM capacity",
                    "ok": vram_gb >= min_vram_gb,
                    "detail": f"{selected['name']} {vram_gb:.1f} GiB VRAM (minimum {min_vram_gb:.0f} GiB for {effective_quant} profile).",
                }
            )
            checks.append(
                {
                    "name": "GPU allocation/inference probe",
                    "ok": bool(selected_probe and selected_probe["ok"]),
                    "detail": (
                        f"{', '.join(selected_probe.get('ops', []))} on cuda:{selected['index']} succeeded and synchronized in "
                        f"{selected_probe.get('elapsedMs')} ms."
                        if selected_probe and selected_probe["ok"]
                        else str((selected_probe or {}).get("error") or "Probe failed.")
                    ),
                }
            )
            if effective_quant == "nf4":
                nf4_probe = _nf4_quantization_probe(selected["index"])
                checks.append(
                    {
                        "name": "NF4 quantization probe",
                        "ok": bool(nf4_probe["ok"]),
                        "detail": (
                            f"bitsandbytes {nf4_probe.get('bitsandbytesVersion', '?')} Linear4bit nf4 forward succeeded "
                            f"and synchronized in {nf4_probe.get('elapsedMs')} ms."
                            if nf4_probe["ok"]
                            else str(nf4_probe.get("error") or "NF4 probe failed.")
                        ),
                    }
                )

    ram_mb = _system_memory_mb()
    min_ram_gb = 32.0 if effective_quant == "none" else 16.0
    if ram_mb is None:
        checks.append({"name": "System RAM", "ok": False, "detail": "Could not determine total physical RAM."})
    else:
        checks.append({"name": "System RAM", "ok": ram_mb / 1024.0 >= min_ram_gb, "detail": f"{ram_mb / 1024.0:.1f} GiB total (minimum {min_ram_gb:.0f} GiB for {effective_quant})."})
    disk_anchor = models_dir if models_dir is not None and models_dir.exists() else Path.cwd()
    try:
        free_bytes = shutil.disk_usage(disk_anchor).free
        checks.append({"name": "Free disk space", "ok": free_bytes >= 1024 * 1024 * 1024, "detail": f"{free_bytes / (1024**3):.1f} GiB free at {disk_anchor} (minimum 1 GiB for private job temp)."})
    except Exception as exc:  # noqa: BLE001
        checks.append({"name": "Free disk space", "ok": False, "detail": f"Could not read free disk space: {exc}"})
    dep_errors: list[str] = []
    dep_versions: list[str] = []
    for module_name, expected in (("diffusers", "0.37.0"), ("transformers", "5.0.0"), ("psd_tools", "1.14.2"), ("PIL", "12.1.1"), ("numpy", "2.2.6")):
        try:
            mod = __import__(module_name)
            ver = str(getattr(mod, "__version__", "unknown"))
            dep_versions.append(f"{module_name}={ver}")
            if ver != expected:
                dep_errors.append(f"{module_name} {ver} != {expected}")
        except Exception as exc:  # noqa: BLE001
            dep_errors.append(f"{module_name} missing ({exc})")
    if effective_quant == "nf4":
        try:
            import bitsandbytes  # type: ignore  # noqa: F401

            ver = str(getattr(bitsandbytes, "__version__", "unknown"))
            dep_versions.append(f"bitsandbytes={ver}")
            if ver != "0.51.0":
                dep_errors.append(f"bitsandbytes {ver} != 0.51.0 (validated Windows/ROCm Windows wheel; 0.49.2 has no ROCm Windows binary)")
        except Exception as exc:  # noqa: BLE001
            dep_errors.append(f"bitsandbytes missing ({exc})")
    checks.append(
        {
            "name": "Pinned runtime dependencies",
            "ok": not dep_errors,
            "detail": "; ".join(dep_versions) if not dep_errors else "; ".join(dep_errors),
        }
    )
    checks.append(check_upstream_checkout(upstream_dir))
    checks.extend(_weight_checks(models_dir, effective_quant))
    available = all(c["ok"] for c in checks)
    reason = None if available else "; ".join(f"{c['name']}: {c['detail']}" for c in checks if not c["ok"])
    return {
        "protocolVersion": 1,
        "workerVersion": "0.6.1",
        "platform": platform.platform(),
        "system": system,
        "architecture": arch,
        "python": platform.python_version(),
        "profile": profile_name,
        "quantization": effective_quant,
        "backend": "rocm",
        "profileSettings": _PROFILES[profile_name] if profile_name in _PROFILES else None,
        "gpu": gpu,
        "gpuMemoryBytes": gpu_memory_bytes,
        "accelerator": accelerator,
        "deviceEnv": device_env,
        "compatibilityShims": [
            "diffusers 0.37 group/CPU offload replaced by resident GPU + chunked SDPA attention for quantized ROCm",
            "pinned upstream head-crop bounds clamped to source image edges in the compatibility launcher",
            "PYTORCH_HIP_ALLOC_CONF=expandable_segments:True default for long diffusion loops",
        ],
        "systemMemoryMb": ram_mb,
        "available": available,
        "checks": checks,
        "reason": reason,
    }


def preflight_environment(
    *,
    upstream_dir: Path | None = None,
    models_dir: Path | None = None,
    quantization: str = "nf4",
    require_runtime: bool = True,
    profile: str | None = None,
) -> dict[str, Any]:
    """Hardware/runtime/model preflight. Never relies on VRAM capacity alone.

    Checks OS/arch, Python 3.12, accelerator identity + driver, supported
    PyTorch runtime, real allocation+operation+NF4 probes, VRAM/RAM, free disk,
    pinned dependencies, clean upstream checkout and all weight hashes.

    The NVIDIA CUDA route retains the strict upstream 2.8.0+cu128 checks; the AMD
    ROCm route is capability-driven and validated on Windows/ROCm 10.2/gfx1031.
    """
    from install_models import PROFILES as _PROFILES

    profile_name = profile if profile in _PROFILES else None
    effective_quant = _PROFILES[profile_name]["quantization"] if profile_name else quantization
    try:
        import torch as _torch_probe  # type: ignore
    except Exception:
        _torch_probe = None
    if _torch_probe is not None:
        try:
            _avail = bool(_torch_probe.cuda.is_available())
            _hip = getattr(getattr(_torch_probe, "version", None), "hip", None)
        except Exception:  # noqa: BLE001
            _avail = False
            _hip = None
        if _avail and _hip is not None:
            return _preflight_rocm_environment(
                upstream_dir=upstream_dir,
                models_dir=models_dir,
                effective_quant=effective_quant,
                profile_name=profile_name,
                torch_mod=_torch_probe,
            )

    checks: list[dict[str, Any]] = []
    system = platform.system()
    arch = platform.machine()
    checks.append({"name": "Supported Linux x86_64 OS", "ok": system == "Linux" and arch.lower() in ("x86_64", "amd64"), "detail": f"{system} {platform.release()} ({arch})"})
    checks.append({"name": "Python 3.12 isolated environment", "ok": sys.version_info[:2] == (3, 12), "detail": f"Python {platform.python_version()} ({sys.executable})."})
    smi = _nvidia_smi_info()
    if smi["ok"]:
        checks.append({"name": "NVIDIA GPU identity", "ok": True, "detail": f"{smi['name']} · {smi['memoryTotalMb']:.0f} MiB reported · driver {smi['driverVersion']}"})
        try:
            driver_major = float(str(smi["driverVersion"]).split(".")[0])
        except Exception:  # noqa: BLE001
            driver_major = 0.0
        checks.append({"name": "NVIDIA driver for CUDA 12.8", "ok": driver_major >= 570.0, "detail": f"driver {smi['driverVersion']} (requires >= 570 for CUDA 12.8)"})
    else:
        checks.append({"name": "NVIDIA GPU identity", "ok": False, "detail": smi["error"]})
        checks.append({"name": "NVIDIA driver for CUDA 12.8", "ok": False, "detail": "No NVIDIA GPU/driver detected via nvidia-smi."})
    torch_version = None
    cuda_available = False
    torch_cuda_version = None
    gpu_memory_bytes = None
    try:
        import torch  # type: ignore

        torch_version = getattr(torch, "__version__", None)
        torch_cuda_version = getattr(getattr(torch, "version", None), "cuda", None)
        cuda_available = bool(torch.cuda.is_available())
    except Exception as exc:  # noqa: BLE001
        checks.append({"name": "PyTorch CUDA/ROCm runtime", "ok": False, "detail": f"torch/diffusers runtime not importable: {exc}"})
        checks.append({"name": "GPU allocation/inference probe", "ok": False, "detail": "Skipped: torch is not importable."})
    else:
        torch_ok = (
            isinstance(torch_version, str)
            and torch_version.startswith("2.8.")
            and cuda_available
            and isinstance(torch_cuda_version, str)
            and torch_cuda_version.startswith("12.8")
        )
        checks.append(
            {
                "name": "PyTorch CUDA/ROCm runtime",
                "ok": torch_ok,
                "detail": f"torch {torch_version}; torch.version.cuda={torch_cuda_version}; accelerator available={cuda_available}.",
            }
        )
        if cuda_available:
            try:
                props = torch.cuda.get_device_properties(0)
                gpu_memory_bytes = int(props.total_memory)
                vram_gb = gpu_memory_bytes / (1024**3)
                min_vram_gb = 20.0 if effective_quant == "none" else 8.0
                checks.append(
                    {
                        "name": "VRAM capacity",
                        "ok": vram_gb >= min_vram_gb,
                        "detail": f"{props.name} {vram_gb:.1f} GiB VRAM (minimum {min_vram_gb:.0f} GiB for {effective_quant} profile).",
                    }
                )
            except Exception as exc:  # noqa: BLE001
                checks.append({"name": "VRAM capacity", "ok": False, "detail": f"Could not read device properties: {exc}"})
        else:
            checks.append({"name": "VRAM capacity", "ok": False, "detail": "No CUDA device available."})
        probe = _gpu_allocation_probe() if cuda_available else {"ok": False, "error": "No CUDA device available."}
        checks.append(
            {
                "name": "GPU allocation/inference probe",
                "ok": bool(probe["ok"]),
                "detail": (
                    f"512x512 matmul on cuda:0 succeeded and synchronized in {probe.get('elapsedMs')} ms."
                    if probe["ok"]
                    else str(probe.get("error"))
                ),
            }
        )
    ram_mb = _system_memory_mb()
    min_ram_gb = 32.0 if effective_quant == "none" else 16.0
    if ram_mb is None:
        checks.append({"name": "System RAM", "ok": False, "detail": "Could not determine total physical RAM."})
    else:
        checks.append({"name": "System RAM", "ok": ram_mb / 1024.0 >= min_ram_gb, "detail": f"{ram_mb / 1024.0:.1f} GiB total (minimum {min_ram_gb:.0f} GiB for {effective_quant})."})
    disk_anchor = models_dir if models_dir is not None and models_dir.exists() else Path.cwd()
    try:
        free_bytes = shutil.disk_usage(disk_anchor).free
        checks.append({"name": "Free disk space", "ok": free_bytes >= 1024 * 1024 * 1024, "detail": f"{free_bytes / (1024**3):.1f} GiB free at {disk_anchor} (minimum 1 GiB for private job temp)."})
    except Exception as exc:  # noqa: BLE001
        checks.append({"name": "Free disk space", "ok": False, "detail": f"Could not read free disk space: {exc}"})
    dep_errors: list[str] = []
    dep_versions: list[str] = []
    for module_name, expected in (("diffusers", "0.37.0"), ("transformers", "5.0.0"), ("psd_tools", "1.14.2"), ("PIL", "12.1.1"), ("numpy", "2.2.6")):
        try:
            mod = __import__(module_name)
            ver = str(getattr(mod, "__version__", "unknown"))
            dep_versions.append(f"{module_name}={ver}")
            if ver != expected:
                dep_errors.append(f"{module_name} {ver} != {expected}")
        except Exception as exc:  # noqa: BLE001
            dep_errors.append(f"{module_name} missing ({exc})")
    if effective_quant == "nf4":
        try:
            import bitsandbytes  # type: ignore  # noqa: F401

            ver = str(getattr(bitsandbytes, "__version__", "unknown"))
            dep_versions.append(f"bitsandbytes={ver}")
            if ver != "0.49.2":
                dep_errors.append(f"bitsandbytes {ver} != 0.49.2")
        except Exception as exc:  # noqa: BLE001
            dep_errors.append(f"bitsandbytes missing ({exc})")
    checks.append(
        {
            "name": "Pinned runtime dependencies",
            "ok": not dep_errors,
            "detail": "; ".join(dep_versions) if not dep_errors else "; ".join(dep_errors),
        }
    )
    checks.append(check_upstream_checkout(upstream_dir))
    checks.extend(_weight_checks(models_dir, effective_quant))
    available = all(c["ok"] for c in checks) if require_runtime else True
    reason = None if available else "; ".join(f"{c['name']}: {c['detail']}" for c in checks if not c["ok"])
    return {
        "protocolVersion": 1,
        "workerVersion": "0.6.1",
        "platform": platform.platform(),
        "system": system,
        "architecture": arch,
        "python": platform.python_version(),
        "profile": profile_name,
        "quantization": effective_quant,
        "gpu": smi if smi["ok"] else None,
        "gpuMemoryBytes": gpu_memory_bytes,
        "systemMemoryMb": ram_mb,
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
    wrapper = Path(__file__).resolve().with_name("run_upstream_quantized.py")
    return [
        python_exe,
        str(wrapper),
        "--upstream-dir",
        str(upstream_dir.resolve()),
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
    timeout_s: float = 7200,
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
    timeout_s: float = 7200,
    dry_run_preflight: bool = False,
    allow_private_backend: bool = False,
    retain_job_dir: bool = False,
    profile: str | None = None,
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
    deadline = time.monotonic() + max(1.0, float(timeout_s))

    def check_cancel_or_timeout(message: str) -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise WorkerError("cancelled", message)
        if time.monotonic() > deadline:
            raise WorkerError("timeout", "Job exceeded the allowed overall time budget.")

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
        if profile is not None:
            from install_models import PROFILES as _PROFILES

            if profile in _PROFILES and req["options"]["quantization"] != _PROFILES[profile]["quantization"]:
                raise WorkerError(
                    "invalid-request",
                    f"Request quantization {req['options']['quantization']!r} does not match worker profile {profile!r} "
                    f"({_PROFILES[profile]['quantization']!r}); refusing to bypass pinned weight checks.",
                )
        emit(events, job_id, "preflight", "completed", "Request validated.")
        if req["options"]["backend"] == "private-compute" and not allow_private_backend:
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
        check_cancel_or_timeout("Job cancelled after source validation.")
        current_stage = "preflight"
        pre = preflight_environment(
            upstream_dir=upstream_dir,
            models_dir=models_dir,
            quantization=req["options"]["quantization"],
            profile=profile,
        )
        if dry_run_preflight:
            return {"protocolVersion": 1, "jobId": job_id, "status": "preflight", "preflight": pre}
        check_cancel_or_timeout("Job cancelled during preflight.")
        if not pre["available"]:
            raise WorkerError(
                "backend-unavailable",
                pre["reason"] or "No compatible See-through runtime is installed.",
                checks=pre["checks"],
            )
        assert upstream_dir is not None
        assert models_dir is not None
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
        for key, value in (pre.get("deviceEnv") or {}).items():
            if key == "HIP_VISIBLE_DEVICES" and isinstance(value, str) and re.fullmatch(r"[0-9A-Za-z,._-]{1,64}", value):
                env[key] = value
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
            timeout_s=max(0.1, deadline - time.monotonic()),
            on_line=on_line,
        )
        if proc_status == "cancelled":
            raise WorkerError("cancelled", "Job cancelled while upstream inference was running.")
        if proc_status == "timeout":
            raise WorkerError("timeout", "Upstream inference exceeded the allowed time budget.")
        if code != 0:
            raise WorkerError("inference-failed", f"Upstream inference exited with code {code}. See isolated worker log.")
        check_cancel_or_timeout("Job cancelled after upstream inference.")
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
        check_cancel_or_timeout("Job cancelled during output normalization.")
        try:
            validate_normalized_package(
                staging_package,
                expected_source_sha=req["source"]["sha256"],
                expected_dimensions=(req["source"]["width"], req["source"]["height"]),
            )
        except Exception as exc:  # noqa: BLE001
            raise WorkerError("invalid-output", f"Normalized package validation failed: {exc}") from exc
        check_cancel_or_timeout("Job cancelled before publishing the normalized package.")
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
        if own_job_dir and not retain_job_dir and job_dir.exists():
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
    p_pre.add_argument("--profile", choices=["low", "balanced", "quality"], default=None)
    p_run = sub.add_parser("run", help="Run a validated See-through job (requires compatible installed runtime/weights)")
    p_run.add_argument("--request", type=Path, required=True)
    p_run.add_argument("--source", type=Path, required=True)
    p_run.add_argument("--package-dir", type=Path, required=True)
    p_run.add_argument("--upstream-dir", type=Path, default=None)
    p_run.add_argument("--models-dir", type=Path, default=None)
    p_run.add_argument("--job-dir", type=Path, default=None)
    p_run.add_argument("--retain-job-dir", action="store_true", help="Retain the per-job directory for evidence inspection (default: clean up)")
    p_run.add_argument("--timeout", type=float, default=7200)
    args = parser.parse_args(argv)
    if args.command == "preflight":
        report = preflight_environment(
            upstream_dir=args.upstream_dir,
            models_dir=args.models_dir,
            quantization=args.quantization,
            profile=args.profile,
        )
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
            retain_job_dir=args.retain_job_dir,
        )
        print(json.dumps(result, ensure_ascii=False), flush=True)
        return 0 if result.get("status") == "succeeded" else 1
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
