#!/usr/bin/env python3
"""Paired private HTTPS worker service for FabPoser See-through reconstruction.

Security model
--------------
- TLS 1.2+ with a user-provided certificate/key; native clients pin the leaf
  certificate SHA-256 with their own TLS stack before any job is sent.
- Explicit operator-configured pairing file (mode 0600): endpoint id, worker
  name and a >=24 character pairing token. POST /v1/pair exchanges the token for
  a bounded in-memory session token (2 hours, matching the 120-minute maximum job
  wait window); no long-lived secret is ever written to a project file.
- Every authenticated request carries a unique X-FabPoser-Request-Id and a
  timestamp (validated for skew); replays are rejected.
- Fixed API surface only. No shell, no arbitrary file paths, no public bind by
  default (the server refuses non-loopback --host unless --allow-non-loopback is
  explicitly passed, e.g. inside a container with a loopback-only publish).
- Bounded JSON/source/response sizes, private per-job directories, atomic
  uploads, cancellation, cleanup on cancel/failure, client DELETE purge and a
  bounded retention TTL for successful jobs.
- ``--mode mock`` is ONLY for protocol/TLS tests: it emits a synthetic package
  labelled fixture/mock and never executes a model or claims inference.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import http.server
import io
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import sys
import threading
import time
import traceback
import urllib.parse
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import worker  # noqa: E402
from install_models import PROFILES  # noqa: E402
from package_normalizer import (  # noqa: E402
    PACKAGE_KIND,
    PACKAGE_SCHEMA_VERSION,
    PINNED_MODEL_REVISIONS,
    UPSTREAM_REPOSITORY,
    UPSTREAM_REVISION,
    sha256_file,
)

PROTOCOL_VERSION = 1
WORKER_VERSION = "0.6.1"
MAX_JSON_BODY = 4 * 1024 * 1024
MAX_SOURCE_BYTES = 128 * 1024 * 1024
MAX_FILE_BYTES = 32 * 1024 * 1024
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
SESSION_TTL_S = 4 * 60 * 60  # > client 120-minute max job wait + preflight/upload/cleanup margin
REQUEST_MAX_AGE_MS = 5 * 60 * 1000
JOB_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$")
JOB_MARKER = ".fabposer-job"


def purge_orphan_jobs(jobs_dir: Path) -> int:
    """Delete only worker-owned job directories (marker file required)."""
    removed = 0
    try:
        for child in jobs_dir.iterdir():
            if (
                child.is_dir()
                and not child.is_symlink()
                and JOB_ID_RE.match(child.name)
                and (child / JOB_MARKER).is_file()
            ):
                shutil.rmtree(child, ignore_errors=True)
                removed += 1
    except Exception:  # noqa: BLE001
        pass
    return removed
ENDPOINT_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,120}$")
SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9-]{8,80}$")
JOB_STATUSES = {"created", "ready", "running", "cancelling", "succeeded", "failed", "cancelled"}


class ServerConfigError(RuntimeError):
    pass


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def safe_rel_path(rel: str) -> Path:
    if not isinstance(rel, str) or not rel or len(rel) > 200 or rel.startswith("/") or "\\" in rel or "\x00" in rel:
        raise ValueError("Unsafe file path")
    parts = rel.split("/")
    if any(p in ("", ".", "..") or not SAFE_SEGMENT_RE.match(p) for p in parts):
        raise ValueError("Unsafe file path")
    return Path(*parts)


def load_pairing(path: Path) -> dict[str, Any]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise ServerConfigError(f"Pairing file could not be read: {exc}") from exc
    if os.name != "nt":
        try:
            mode = path.stat().st_mode & 0o777
            if mode & 0o077:
                raise ServerConfigError("Pairing file permissions are too open; use mode 0600 (owner read/write only).")
        except OSError as exc:
            raise ServerConfigError(f"Could not inspect pairing file permissions: {exc}") from exc
    if not isinstance(raw, dict):
        raise ServerConfigError("Pairing file must contain a JSON object.")
    endpoint_id = raw.get("endpointId")
    worker_name = raw.get("workerName")
    token = raw.get("pairingToken")
    if not isinstance(endpoint_id, str) or not ENDPOINT_ID_RE.match(endpoint_id):
        raise ServerConfigError("Pairing file endpointId is invalid.")
    if not isinstance(worker_name, str) or not worker_name.strip() or len(worker_name) > 200:
        raise ServerConfigError("Pairing file workerName is required.")
    if not isinstance(token, str) or not (24 <= len(token) <= 256) or not re.fullmatch(r"[A-Za-z0-9._~+/=-]+", token):
        raise ServerConfigError("Pairing file pairingToken must be 24..256 URL-safe characters.")
    if "clientCertificateSha256" in raw:
        raise ServerConfigError(
            "clientCertificateSha256 is not supported: mutual-TLS client certificate enforcement is not implemented; use the pairing token, short-lived session and client-side leaf certificate pin."
        )
    endpoint_host = raw.get("endpointHost")
    if endpoint_host is not None and (not isinstance(endpoint_host, str) or not re.fullmatch(r"[A-Za-z0-9.\-:\[\]]{1,200}", endpoint_host)):
        raise ServerConfigError("endpointHost is invalid when provided.")
    return {
        "endpointId": endpoint_id,
        "workerName": worker_name.strip(),
        "pairingToken": token,
        "endpointHost": endpoint_host,
    }


def load_pins() -> dict[str, Any]:
    try:
        raw = json.loads((HERE / "model_pins.json").read_text(encoding="utf-8"))
        return raw["models"]
    except Exception:  # noqa: BLE001
        return {}


def is_loopback_host(host: str) -> bool:
    if host in ("127.0.0.1", "localhost", "::1"):
        return True
    try:
        infos = socket.getaddrinfo(host, None)
        return bool(infos) and all(info[4][0] in ("127.0.0.1", "::1") or info[4][0].startswith("127.") for info in infos)
    except Exception:  # noqa: BLE001
        return False


class Job:
    def __init__(self, job_id: str, request: dict[str, Any], job_root: Path):
        self.job_id = job_id
        self.request = request
        self.job_root = job_root
        self.work_dir = job_root / "work"
        self.package_dir = job_root / "package"
        self.source_path: Path | None = None
        self.status = "created"
        self.created_at = time.time()
        self.updated_at = self.created_at
        self.events: list[dict[str, Any]] = []
        self.result: dict[str, Any] | None = None
        self.cancel_event = threading.Event()
        self.thread: threading.Thread | None = None
        self.cleanup_at: float | None = None
        self.source_sha: str | None = None

    def add_event(self, event: dict[str, Any]) -> None:
        if len(self.events) >= 500:
            self.events = self.events[-400:]
        self.events.append(event)
        self.updated_at = time.time()

    def set_status(self, status: str) -> None:
        self.status = status
        self.updated_at = time.time()


class WorkerState:
    def __init__(self, config: argparse.Namespace):
        self.config = config
        self.pairing = load_pairing(Path(config.pairing_file))
        self.current_cert_pin = certificate_pin(config.cert)
        self.next_cert_pin = certificate_pin(config.next_cert) if getattr(config, "next_cert", None) else None
        self.jobs_dir = Path(config.jobs_dir).expanduser().resolve()
        self.models_dir = Path(config.models_dir).expanduser().resolve() if config.models_dir else None
        self.upstream_dir = Path(config.upstream_dir).expanduser().resolve() if config.upstream_dir else None
        self.jobs_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(self.jobs_dir, 0o700)
        self.lock = threading.RLock()
        self.request_log_path = Path(config.request_log).resolve() if getattr(config, "request_log", None) else None
        self.request_log_lock = threading.Lock()
        self.sessions: dict[str, dict[str, Any]] = {}
        self.seen_requests: dict[str, float] = {}
        self.pair_failures: dict[str, tuple[int, float]] = {}
        self.jobs: dict[str, Job] = {}
        self.stop_event = threading.Event()
        self.pins = load_pins()
        self._purge_orphans()
        self._reaper = threading.Thread(target=self._reap_loop, daemon=True)
        self._reaper.start()

    def _purge_orphans(self) -> None:
        purge_orphan_jobs(self.jobs_dir)

    def _reap_loop(self) -> None:
        while not self.stop_event.wait(1.0):
            self.reap_expired()

    def reap_expired(self) -> None:
        now = time.time()
        with self.lock:
            for key, sess in list(self.sessions.items()):
                if sess["expiresAt"] <= now:
                    del self.sessions[key]
            for key, ts in list(self.seen_requests.items()):
                if now - ts > REQUEST_MAX_AGE_MS / 1000.0 * 2:
                    del self.seen_requests[key]
            abandon_seconds = max(30, int(getattr(self.config, "abandon_seconds", 900)))
            cleanup_jobs: list[Job] = []
            for idx, job in list(self.jobs.items()):
                if job.status in ("created", "ready") and job.thread is None and now - job.updated_at > abandon_seconds:
                    job.cancel_event.set()
                    job.result = {"protocolVersion": 1, "jobId": job.job_id, "status": "cancelled", "error": {"code": "abandoned", "message": "Job expired before completion."}}
                    job.status = "cancelled"
                    cleanup_jobs.append(job)
                    self.jobs.pop(idx, None)
                    continue
                if job.cleanup_at is not None and job.cleanup_at <= now:
                    cleanup_jobs.append(job)
                    self.jobs.pop(idx, None)
        for job in cleanup_jobs:
            self._cleanup_job_files(job)

    def _cleanup_job_files(self, job: Job) -> None:
        try:
            if job.job_root.exists() and job.job_root.parent == self.jobs_dir:
                shutil.rmtree(job.job_root, ignore_errors=True)
        except Exception:  # noqa: BLE001
            pass

    def purge_job(self, job: Job) -> None:
        with self.lock:
            self.jobs.pop(job.job_id, None)
        self._cleanup_job_files(job)

    def shutdown(self) -> None:
        self.stop_event.set()
        with self.lock:
            for job in self.jobs.values():
                job.cancel_event.set()
            jobs = list(self.jobs.values())
        for job in jobs:
            if job.thread and job.thread.is_alive():
                job.thread.join(timeout=5)
        for job in jobs:
            self._cleanup_job_files(job)

    def session_valid(self, token: str | None) -> dict[str, Any] | None:
        if not token:
            return None
        key = sha256_bytes(token.encode("utf-8"))
        with self.lock:
            sess = self.sessions.get(key)
            if not sess:
                return None
            if sess["expiresAt"] <= time.time():
                self.sessions.pop(key, None)
                return None
            return sess

    def check_request_replay(self, request_id: str, timestamp_ms: int, now_ms: float | None = None) -> str | None:
        now = now_ms if now_ms is not None else time.time() * 1000.0
        if abs(now - timestamp_ms) > REQUEST_MAX_AGE_MS:
            return "stale-timestamp"
        with self.lock:
            if request_id in self.seen_requests:
                return "replayed-request"
            self.seen_requests[request_id] = time.time()
        return None


def make_mock_package(job: Job, request: dict[str, Any]) -> dict[str, Any]:
    """Create a clearly-labelled synthetic normalized package for protocol tests only."""
    from PIL import Image

    assert job.source_path is not None
    with Image.open(job.source_path) as src_img:
        src = src_img.convert("RGBA")
        sw, sh = src.size
    package_dir = job.package_dir
    package_dir.mkdir(parents=True, exist_ok=False)
    (package_dir / "layers").mkdir()
    opts = request["options"]
    resolution = int(opts["resolution"])
    padded = max(sw, sh)
    pad_x = (padded - sw) // 2
    pad_y = (padded - sh) // 2
    alignment = {
        "mode": "source-aligned",
        "sourceWidth": sw,
        "sourceHeight": sh,
        "inferenceCanvas": resolution,
        "padX": pad_x,
        "padY": pad_y,
        "scale": padded / float(resolution),
        "note": "synthetic mock protocol worker package; not model inference",
    }
    tags = [("face", (235, 205, 175, 255)), ("topwear", (60, 90, 150, 255))]
    layers = []
    for index, (tag, color) in enumerate(tags):
        rgba = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
        depth = Image.new("L", (sw, sh), 0)
        x0 = max(0, sw // 5 + index * max(1, sw // 12))
        x1 = max(x0 + 1, sw - sw // 5)
        y0 = max(0, sh // 5 + index * max(1, sh // 8))
        y1 = max(y0 + 1, sh - sh // 5)
        for y in range(y0, y1):
            for x in range(x0, x1):
                rgba.putpixel((x, y), color)
                depth.putpixel((x, y), min(255, 90 + index * 80 + (y * 30 // max(1, sh))))
        rgba_rel = f"layers/{index:02d}-{tag}.png"
        depth_rel = f"layers/{index:02d}-{tag}-depth.png"
        rgba.save(package_dir / rgba_rel, format="PNG")
        depth.save(package_dir / depth_rel, format="PNG")
        layers.append(
            {
                "tag": tag,
                "displayName": tag.title(),
                "order": index,
                "rgba": rgba_rel,
                "rgbaSha256": sha256_file(package_dir / rgba_rel),
                "depth": depth_rel,
                "depthSha256": sha256_file(package_dir / depth_rel),
            }
        )
    quantization = opts["quantization"]
    manifest = {
        "schemaVersion": PACKAGE_SCHEMA_VERSION,
        "kind": PACKAGE_KIND,
        "source": {"width": sw, "height": sh, "sha256": request["source"]["sha256"], "filename": request["source"]["name"]},
        "job": {"id": request["jobId"]},
        "upstream": {
            "repository": UPSTREAM_REPOSITORY,
            "revision": UPSTREAM_REVISION,
            "backend": "fixture-mock-protocol-worker",
            "quantization": quantization,
            "resolution": resolution,
            "depthResolution": int(opts["depthResolution"]),
            "steps": int(opts["steps"]),
            "seed": int(opts["seed"]),
            "modelRevisions": dict(PINNED_MODEL_REVISIONS[quantization]),
            "groupOffload": bool(opts["groupOffload"]),
            "cpuOffload": bool(opts["cpuOffload"]),
        },
        "frame": {"width": sw, "height": sh},
        "alignment": alignment,
        "layers": layers,
        "stats": {"fixtureOnly": True, "mockWorker": True, "note": "Synthetic protocol test package; not See-through inference."},
    }
    (package_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
    manifest_bytes = (package_dir / "manifest.json").read_bytes()
    return {
        "protocolVersion": 1,
        "jobId": job.job_id,
        "status": "succeeded",
        "packageManifest": "package/manifest.json",
        "manifestSha256": sha256_bytes(manifest_bytes),
        "layerCount": len(layers),
        "stats": {"fixtureOnly": True, "mockWorker": True, "backend": "fixture-mock-protocol-worker"},
    }


def build_job_runner(state: WorkerState, job: Job):
    config = state.config

    def emit(event: dict[str, Any]) -> None:
        with state.lock:
            job.add_event(event)

    def finish(result: dict[str, Any]) -> None:
        cleanup_terminal = False
        with state.lock:
            job.result = result
            job.set_status(result.get("status", "failed"))
            if job.status in ("failed", "cancelled"):
                cleanup_terminal = True
                # Keep small terminal metadata briefly for result/cancel polling, then drop from memory.
                job.cleanup_at = time.time() + 300.0
            else:
                job.cleanup_at = time.time() + max(0, int(config.retention_seconds))
            job.updated_at = time.time()
        if cleanup_terminal:
            state._cleanup_job_files(job)

    def run_mock() -> None:
        delay = max(0.0, float(config.mock_delay_ms)) / 1000.0
        stages = list(worker.STAGES)
        try:
            assert job.source_path is not None
            for stage in stages:
                if job.cancel_event.is_set():
                    emit({"protocolVersion": 1, "jobId": job.job_id, "stage": stage, "status": "cancelled", "fraction": None, "message": "Mock job cancelled."})
                    finish({"protocolVersion": 1, "jobId": job.job_id, "status": "cancelled", "error": {"code": "cancelled", "message": "Job cancelled."}})
                    return
                emit({"protocolVersion": 1, "jobId": job.job_id, "stage": stage, "status": "started", "fraction": None, "message": f"Mock protocol stage {stage}"})
                if delay > 0:
                    if job.cancel_event.wait(delay / 2):
                        emit({"protocolVersion": 1, "jobId": job.job_id, "stage": stage, "status": "cancelled", "fraction": None, "message": "Mock job cancelled."})
                        finish({"protocolVersion": 1, "jobId": job.job_id, "status": "cancelled", "error": {"code": "cancelled", "message": "Job cancelled."}})
                        return
                if stage in ("validate-source", "preflight"):
                    if stage == "validate-source":
                        sha = sha256_file(job.source_path)
                        if sha != job.request["source"]["sha256"]:
                            raise RuntimeError("Mock source hash mismatch")
                emit({"protocolVersion": 1, "jobId": job.job_id, "stage": stage, "status": "completed", "fraction": None, "message": f"Mock protocol stage {stage} completed."})
            result = make_mock_package(job, job.request)
            emit({"protocolVersion": 1, "jobId": job.job_id, "stage": "ready-for-import", "status": "completed", "fraction": None, "message": "Mock fixture package ready (not real inference)."})
            finish(result)
        except Exception as exc:  # noqa: BLE001
            emit({"protocolVersion": 1, "jobId": job.job_id, "stage": "validate-outputs", "status": "failed", "fraction": None, "message": str(exc)[:280]})
            finish({"protocolVersion": 1, "jobId": job.job_id, "status": "failed", "error": {"code": "mock-failed", "message": str(exc)[:400]}})

    def run_real() -> None:
        try:
            assert job.source_path is not None
            if not state.upstream_dir or not state.models_dir:
                finish(
                    {
                        "protocolVersion": 1,
                        "jobId": job.job_id,
                        "status": "failed",
                        "error": {"code": "backend-unavailable", "message": "Worker was started without --upstream-dir/--models-dir."},
                    }
                )
                return
            result = worker.run_job(
                job.request,
                source_path=job.source_path,
                package_dir=job.package_dir,
                upstream_dir=state.upstream_dir,
                models_dir=state.models_dir,
                job_dir=job.work_dir,
                events=emit,
                cancel_event=job.cancel_event,
                timeout_s=float(config.timeout_seconds),
                allow_private_backend=True,
                retain_job_dir=True,
                profile=config.profile if config.profile in PROFILES else None,
            )
            if result.get("packageManifest") == "manifest.json":
                result["packageManifest"] = "package/manifest.json"
            finish(result)
        except Exception as exc:  # noqa: BLE001
            finish({"protocolVersion": 1, "jobId": job.job_id, "status": "failed", "error": {"code": "worker-failed", "message": str(exc)[:400]}})

    return run_mock if config.mode == "mock" else run_real


class FabPoserHTTPServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr: tuple[str, int], state: WorkerState, ssl_context: ssl.SSLContext | None):
        self.state = state
        self.ssl_context = ssl_context
        max_conns = max(1, int(getattr(state.config, "max_connections", 16)))
        self._conn_slots = threading.BoundedSemaphore(max_conns)
        super().__init__(addr, Handler)

    def get_request(self):
        # TLS handshake is performed in the worker thread (process_request_thread), not
        # on the accept thread, so a stalled handshake cannot block new connections.
        return super().get_request()

    def process_request(self, request, client_address):
        if not self._conn_slots.acquire(blocking=False):
            try:
                request.close()
            except Exception:  # noqa: BLE001
                pass
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._conn_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        wrapped = None
        try:
            request.settimeout(10.0)
            if self.ssl_context is not None:
                try:
                    wrapped = self.ssl_context.wrap_socket(request, server_side=True)
                except Exception:  # noqa: BLE001
                    try:
                        request.close()
                    except Exception:  # noqa: BLE001
                        pass
                    return
            else:
                wrapped = request
            wrapped.settimeout(30.0)
            try:
                super().process_request_thread(wrapped, client_address)
            except Exception:  # noqa: BLE001
                pass
        finally:
            self._conn_slots.release()

    def finish_request(self, request, client_address):
        try:
            super().finish_request(request, client_address)
        except Exception:  # noqa: BLE001
            pass


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "FabPoserWorker/" + WORKER_VERSION
    sys_version = ""

    def log_message(self, fmt: str, *args: Any) -> None:
        # Never log tokens, paths or payloads.
        if getattr(self.server.state.config, "verbose", False):
            sys.stderr.write("[worker] " + (fmt % args) + "\n")

    def log_request(self, code: int | str = "-", size: int | str = "-") -> None:
        # Optional metadata-only access log (method/path/status; never headers or tokens).
        log_path = getattr(self.state, "request_log_path", None)
        if log_path is not None:
            try:
                line = f"{now_iso()}\t{self.command}\t{self.path}\t{code}\n"
                with self.state.request_log_lock:
                    with log_path.open("a", encoding="utf-8") as fh:
                        fh.write(line)
            except Exception:  # noqa: BLE001
                pass
        if getattr(self.server.state.config, "verbose", False):
            sys.stderr.write(f"[worker] {self.command} {self.path} {code}\n")

    @property
    def state(self) -> WorkerState:
        return self.server.state  # type: ignore[attr-defined]

    def _send_json(self, status: int, obj: dict[str, Any]) -> None:
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        if len(data) > MAX_RESPONSE_BYTES:
            status = 500
            data = json.dumps({"protocolVersion": 1, "error": {"code": "response-too-large", "message": "Response exceeded worker limit."}}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        self.wfile.write(data)

    def _send_bytes(self, status: int, data: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        delay_ms = int(getattr(self.state.config, "download_delay_ms", 0) or 0)
        try:
            if delay_ms > 0 and len(data) > 0:
                for offset in range(0, len(data), 65536):
                    # Throttle every chunk (including the first) so diagnostic
                    # cancellation tests can cancel small package files reliably.
                    time.sleep(delay_ms / 1000.0)
                    self.wfile.write(data[offset : offset + 65536])
                    self.wfile.flush()
            else:
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _error(self, status: int, code: str, message: str) -> None:
        self._send_json(status, {"protocolVersion": PROTOCOL_VERSION, "error": {"code": code, "message": message[:400]}})

    def _read_json(self) -> dict[str, Any] | None:
        length_raw = self.headers.get("Content-Length")
        if length_raw is None:
            self._error(411, "invalid-request", "Content-Length is required.")
            return None
        try:
            length = int(length_raw)
        except ValueError:
            self._error(400, "invalid-request", "Content-Length is invalid.")
            return None
        if length < 0 or length > MAX_JSON_BODY:
            self._error(413, "request-too-large", "JSON request body exceeds the 4 MB limit.")
            return None
        body = self.rfile.read(length)
        if len(body) != length:
            self._error(400, "invalid-request", "Request body was truncated.")
            return None
        try:
            parsed = json.loads(body.decode("utf-8"))
        except Exception:  # noqa: BLE001
            self._error(400, "invalid-request", "Request body is not valid JSON.")
            return None
        if not isinstance(parsed, dict):
            self._error(400, "invalid-request", "Request body must be a JSON object.")
            return None
        return parsed

    def _request_metadata(self) -> tuple[str, int, str] | None:
        request_id = (self.headers.get("X-FabPoser-Request-Id") or "").strip()
        ts_raw = (self.headers.get("X-FabPoser-Timestamp") or "").strip()
        endpoint_id = (self.headers.get("X-FabPoser-Endpoint-Id") or "").strip()
        if not REQUEST_ID_RE.match(request_id):
            self._error(400, "invalid-request", "X-FabPoser-Request-Id is missing or invalid.")
            return None
        try:
            ts = int(ts_raw)
        except ValueError:
            self._error(400, "invalid-request", "X-FabPoser-Timestamp is missing or invalid.")
            return None
        if endpoint_id != self.state.pairing["endpointId"]:
            self._error(401, "wrong-endpoint", "Worker endpoint id does not match.")
            return None
        replay = self.state.check_request_replay(request_id, ts)
        if replay:
            self._error(401, replay, "Request was replayed or is outside the allowed timestamp window.")
            return None
        return request_id, ts, endpoint_id

    def _bearer(self) -> str | None:
        auth = self.headers.get("Authorization") or ""
        if not auth.startswith("Bearer "):
            return None
        token = auth[len("Bearer ") :].strip()
        return token or None

    def _require_session(self) -> dict[str, Any] | None:
        token = self._bearer()
        sess = self.state.session_valid(token)
        if not sess:
            self._error(401, "unauthenticated", "Pairing session is missing, invalid or expired.")
            return None
        meta = self._request_metadata()
        if meta is None:
            return None
        return sess

    def _job_id_from_path(self, parts: list[str]) -> str | None:
        if len(parts) < 3 or parts[0] != "v1" or parts[1] != "jobs":
            return None
        job_id = parts[2]
        if not JOB_ID_RE.match(job_id):
            return None
        return job_id

    def _job_for_request(self, job_id: str) -> Job | None:
        with self.state.lock:
            job = self.state.jobs.get(job_id)
        if not job:
            self._error(404, "job-not-found", "Job id was not found or was already deleted.")
            return None
        header_job = (self.headers.get("X-FabPoser-Job-Id") or "").strip()
        if header_job != job_id:
            self._error(400, "invalid-request", "X-FabPoser-Job-Id does not match the API path.")
            return None
        return job

    def do_GET(self) -> None:  # noqa: N802
        try:
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.query or parsed.fragment:
                self._error(400, "invalid-request", "Query strings and fragments are not allowed.")
                return
            path = parsed.path
            if path == "/v1/health":
                self._send_json(200, {"protocolVersion": PROTOCOL_VERSION, "status": "ok", "service": "fabposer-seethrough-worker", "workerVersion": WORKER_VERSION, "tlsRequired": True})
                return
            if not path.startswith("/v1/"):
                self._error(404, "not-found", "Unknown endpoint.")
                return
            sess = self._require_session()
            if sess is None:
                return
            parts = path.strip("/").split("/")
            if path == "/v1/trust/rotation":
                if not self.state.next_cert_pin:
                    self._error(404, "rotation-unavailable", "No authenticated certificate rotation is configured.")
                    return
                self._send_json(
                    200,
                    {
                        "protocolVersion": PROTOCOL_VERSION,
                        "currentPinSha256": self.state.current_cert_pin,
                        "nextPinSha256": self.state.next_cert_pin,
                    },
                )
                return
            if path == "/v1/preflight":
                if self.state.config.mode == "mock":
                    report = {
                        "protocolVersion": 1,
                        "workerVersion": WORKER_VERSION,
                        "mockMode": True,
                        "available": True,
                        "quantization": "nf4",
                        "checks": [{"name": "Mock protocol worker", "ok": True, "detail": "Synthetic protocol test mode; no model inference is performed."}],
                        "reason": None,
                    }
                else:
                    profile = (self.headers.get("X-FabPoser-Profile") or "").strip() or (self.state.config.profile if self.state.config.profile in PROFILES else None)
                    if profile is not None and profile not in PROFILES:
                        self._error(400, "invalid-request", "Unknown profile header.")
                        return
                    quant = PROFILES[profile]["quantization"] if profile else "nf4"
                    report = worker.preflight_environment(
                        upstream_dir=self.state.upstream_dir,
                        models_dir=self.state.models_dir,
                        quantization=quant,
                        profile=profile,
                    )
                report["models"] = {key: {"repo": val.get("repo"), "revision": val.get("revision"), "fileCount": len(val.get("files", []))} for key, val in self.state.pins.items()}
                report["profiles"] = PROFILES
                self._send_json(200, report)
                return
            if len(parts) == 3 and parts[1] == "jobs":
                job = self._job_for_request(parts[2])
                if not job:
                    return
                with self.state.lock:
                    result = job.result
                    status = job.status
                    if status == "succeeded":
                        summary = {k: result.get(k) for k in ("packageManifest", "manifestSha256", "layerCount", "stats") if result and k in result}
                    elif status in ("failed", "cancelled") and result:
                        summary = {"error": result.get("error")}
                    else:
                        summary = {}
                    payload = {
                        "protocolVersion": PROTOCOL_VERSION,
                        "jobId": job.job_id,
                        "status": status,
                        "createdAt": job.created_at,
                        "updatedAt": job.updated_at,
                        "eventCount": len(job.events),
                        **summary,
                    }
                self._send_json(200, payload)
                return
            if len(parts) == 4 and parts[1] == "jobs" and parts[3] == "result":
                job = self._job_for_request(parts[2])
                if not job:
                    return
                with self.state.lock:
                    status = job.status
                    result = job.result
                if status not in ("succeeded", "failed", "cancelled") or not result:
                    self._error(409, "not-finished", "Job is not finished yet.")
                    return
                self._send_json(200, result)
                return
            if len(parts) == 4 and parts[1] == "jobs" and parts[3] == "events":
                job = self._job_for_request(parts[2])
                if not job:
                    return
                try:
                    after = int(self.headers.get("X-FabPoser-After-Event") or "0")
                except ValueError:
                    self._error(400, "invalid-request", "X-FabPoser-After-Event is invalid.")
                    return
                if after < 0:
                    self._error(400, "invalid-request", "X-FabPoser-After-Event must be non-negative.")
                    return
                with self.state.lock:
                    events = job.events[after:][:200]
                    page = {"protocolVersion": 1, "jobId": job.job_id, "status": job.status, "events": events, "nextIndex": after + len(events)}
                self._send_json(200, page)
                return
            if len(parts) >= 4 and parts[1] == "jobs" and parts[3] == "manifest":
                self._download_manifest(parts[2], parts[4:] if len(parts) > 4 else [])
                return
            if len(parts) >= 5 and parts[1] == "jobs" and parts[3] == "files":
                self._download_file(parts[2], "/".join(parts[4:]))
                return
            self._error(404, "not-found", "Unknown endpoint.")
        except Exception:  # noqa: BLE001
            if getattr(self.server.state.config, "verbose", False):
                traceback.print_exc()
            try:
                self._error(500, "server-error", "Worker encountered an internal error.")
            except Exception:  # noqa: BLE001
                pass

    def _download_manifest(self, job_id: str, extra: list[str]) -> None:
        job = self._job_for_request(job_id)
        if not job:
            return
        if extra:
            self._error(404, "not-found", "Files must use /files/<path>.")
            return
        with self.state.lock:
            if job.status != "succeeded" or not job.result:
                status_error: tuple[int, str, str] | None = (409, "not-finished", "Job is not finished successfully.")
            else:
                status_error = None
            manifest_path = job.package_dir / "manifest.json"
        if status_error:
            self._error(*status_error)
            return
        if not manifest_path.is_file() or manifest_path.is_symlink():
            self._error(404, "file-not-found", "Manifest is no longer retained.")
            return
        try:
            data = manifest_path.read_bytes()
        except OSError:
            self._error(404, "file-not-found", "Manifest is no longer retained.")
            return
        if len(data) > MAX_RESPONSE_BYTES:
            self._error(500, "response-too-large", "Manifest exceeds limit.")
            return
        self._send_bytes(200, data, "application/json")

    def _download_file(self, job_id: str, rel: str) -> None:
        try:
            rel_path = safe_rel_path(rel)
        except ValueError:
            self._error(400, "invalid-path", "Invalid package file path.")
            return
        job = self._job_for_request(job_id)
        if not job:
            return
        status_error: tuple[int, str, str] | None = None
        data: bytes | None = None
        ctype = "application/octet-stream"
        target: Path | None = None
        rel_str = rel_path.as_posix()
        with self.state.lock:
            if job.status != "succeeded" or not job.result:
                status_error = (409, "not-finished", "Job is not finished successfully.")
            else:
                package_dir = job.package_dir
                manifest_path = package_dir / "manifest.json"
                if not manifest_path.is_file() or manifest_path.is_symlink():
                    status_error = (404, "file-not-found", "Job files are no longer retained.")
                else:
                    try:
                        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                    except Exception:  # noqa: BLE001
                        status_error = (500, "invalid-manifest", "Stored manifest is invalid.")
                        manifest = None
                    if manifest is not None:
                        allowed: set[str] = set()
                        for layer in manifest.get("layers", []):
                            for key in ("rgba", "depth", "mask"):
                                if isinstance(layer.get(key), str):
                                    allowed.add(layer[key])
                        if isinstance(manifest.get("composite"), str):
                            allowed.add(manifest["composite"])
                        candidate = (package_dir / rel_path).resolve()
                        if rel_str not in allowed:
                            status_error = (404, "file-not-found", "Package file is not referenced by the normalized manifest.")
                        elif package_dir not in candidate.parents or candidate.is_symlink():
                            status_error = (404, "file-not-found", "Package file is missing.")
                        else:
                            target = candidate
        if status_error is None and target is not None:
            try:
                if not target.is_file():
                    status_error = (404, "file-not-found", "Package file is missing.")
                elif target.stat().st_size > MAX_FILE_BYTES:
                    status_error = (413, "response-too-large", "Package file exceeds the 32 MB limit.")
                else:
                    data = target.read_bytes()
                    tamp = getattr(self.state.config, "tamper_download_file", None)
                    if tamp and rel_str == tamp:
                        corrupted = bytearray(data)
                        if corrupted:
                            corrupted[len(corrupted) // 2] ^= 0xFF
                        data = bytes(corrupted)
                    ctype = "image/png" if target.name.lower().endswith(".png") else "application/octet-stream"
            except OSError:
                status_error = (404, "file-not-found", "Package file is missing.")
        if status_error:
            self._error(*status_error)
            return
        self._send_bytes(200, data or b"", ctype)

    def do_POST(self) -> None:  # noqa: N802
        try:
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.query or parsed.fragment:
                self._error(400, "invalid-request", "Query strings and fragments are not allowed.")
                return
            path = parsed.path
            parts = path.strip("/").split("/")
            if path == "/v1/pair":
                self._pair()
                return
            sess = self._require_session()
            if sess is None:
                return
            if path == "/v1/jobs":
                self._create_job(sess)
                return
            if len(parts) == 3 and parts[1] == "jobs":
                job = self._job_for_request(parts[2])
                if not job:
                    return
                if job.status != "ready":
                    self._error(409, "invalid-state", f"Job is in state {job.status}; source must be uploaded before start.")
                    return
                body = self._read_json()
                if body is None:
                    return
                if body.get("action") != "start":
                    self._error(400, "invalid-request", "Only {action:'start'} is allowed here.")
                    return
                start_error: tuple[int, str, str] | None = None
                with self.state.lock:
                    if job.status != "ready":
                        start_error = (409, "invalid-state", "Job already started.")
                    else:
                        job.set_status("running")
                        job.thread = threading.Thread(target=build_job_runner(self.state, job), daemon=True)
                        job.thread.start()
                if start_error:
                    self._error(*start_error)
                    return
                self._send_json(200, {"protocolVersion": 1, "jobId": job.job_id, "status": "running"})
                return
            if len(parts) == 4 and parts[1] == "jobs" and parts[3] == "source":
                self._upload_source(sess, parts[2])
                return
            if len(parts) == 4 and parts[1] == "jobs" and parts[3] == "cancel":
                self._cancel_job(parts[2])
                return
            self._error(404, "not-found", "Unknown endpoint.")
        except Exception:  # noqa: BLE001
            if getattr(self.server.state.config, "verbose", False):
                traceback.print_exc()
            try:
                self._error(500, "server-error", "Worker encountered an internal error.")
            except Exception:  # noqa: BLE001
                pass

    def do_DELETE(self) -> None:  # noqa: N802
        try:
            parsed = urllib.parse.urlsplit(self.path)
            if parsed.query or parsed.fragment:
                self._error(400, "invalid-request", "Query strings and fragments are not allowed.")
                return
            sess = self._require_session()
            if sess is None:
                return
            path = parsed.path
            parts = path.strip("/").split("/")
            if path == "/v1/pair":
                key = sha256_bytes((self._bearer() or "").encode("utf-8"))
                with self.state.lock:
                    self.state.sessions.pop(key, None)
                self._send_json(200, {"protocolVersion": 1, "revoked": True})
                return
            if len(parts) == 3 and parts[1] == "jobs":
                job = self._job_for_request(parts[2])
                if not job:
                    return
                delete_error: tuple[int, str, str] | None = None
                with self.state.lock:
                    if job.status in ("created", "ready", "running", "cancelling"):
                        job.cancel_event.set()
                        if job.thread and job.thread.is_alive():
                            delete_error = (409, "job-active", "Cancel the job and wait for it to stop before deleting.")
                    if delete_error is None:
                        self.state.jobs.pop(job.job_id, None)
                if delete_error:
                    self._error(*delete_error)
                    return
                self.state._cleanup_job_files(job)
                self._send_json(200, {"protocolVersion": 1, "jobId": job.job_id, "deleted": True})
                return
            self._error(404, "not-found", "Unknown endpoint.")
        except Exception:  # noqa: BLE001
            if getattr(self.server.state.config, "verbose", False):
                traceback.print_exc()
            try:
                self._error(500, "server-error", "Worker encountered an internal error.")
            except Exception:  # noqa: BLE001
                pass

    def _pair(self) -> None:
        client_ip = self.client_address[0] if self.client_address else "unknown"
        now = time.time()
        rate_limited = False
        with self.state.lock:
            failures, until = self.state.pair_failures.get(client_ip, (0, 0.0))
            if until > now:
                rate_limited = True
            elif failures and until and now >= until:
                # Lockout window elapsed: reset cumulative failure count.
                failures = 0
                self.state.pair_failures[client_ip] = (0, 0.0)
        if rate_limited:
            self._error(429, "pairing-rate-limited", "Too many failed pairing attempts; try again later.")
            return
        meta = self._request_metadata()
        if meta is None:
            return
        token = self._bearer()
        pairing = self.state.pairing
        if not token or not hmac.compare_digest(token, pairing["pairingToken"]):
            with self.state.lock:
                failures, _ = self.state.pair_failures.get(client_ip, (0, 0.0))
                failures += 1
                self.state.pair_failures[client_ip] = (failures, now + 60.0 if failures >= 10 else 0.0)
            self._error(401, "unauthenticated", "Pairing token was rejected.")
            return
        body = self._read_json()
        if body is None:
            return
        if body.get("protocolVersion") != PROTOCOL_VERSION:
            self._error(400, "version-mismatch", f"Protocol version {PROTOCOL_VERSION} is required.")
            return
        client_name = body.get("clientName")
        if client_name is not None and (not isinstance(client_name, str) or len(client_name) > 120):
            self._error(400, "invalid-request", "clientName is invalid.")
            return
        session_token = secrets.token_urlsafe(32)
        ttl_seconds = float(getattr(self.state.config, "session_ttl_seconds", SESSION_TTL_S) or SESSION_TTL_S)
        expires_at = time.time() + max(1.0, min(ttl_seconds, 24 * 60 * 60.0))
        with self.state.lock:
            self.state.sessions[sha256_bytes(session_token.encode("utf-8"))] = {
                "endpointId": pairing["endpointId"],
                "createdAt": time.time(),
                "expiresAt": expires_at,
                "clientName": (client_name or "")[:120],
            }
        self._send_json(
            200,
            {
                "protocolVersion": PROTOCOL_VERSION,
                "endpointId": pairing["endpointId"],
                "workerName": pairing["workerName"],
                "workerVersion": WORKER_VERSION,
                "sessionToken": session_token,
                "expiresAt": int(expires_at * 1000),
                "mockMode": self.state.config.mode == "mock",
            },
        )

    def _create_job(self, sess: dict[str, Any]) -> None:
        body = self._read_json()
        if body is None:
            return
        header_job = (self.headers.get("X-FabPoser-Job-Id") or "").strip()
        if not isinstance(body.get("jobId"), str) or body.get("jobId") != header_job:
            self._error(400, "invalid-request", "Job id header and body must match.")
            return
        try:
            request = worker.validate_request(body)
        except worker.WorkerError as exc:
            self._error(400, exc.code if exc.code == "invalid-request" else "invalid-request", exc.message)
            return
        opts = request["options"]
        if opts["backend"] != "private-compute":
            self._error(400, "invalid-request", "Private worker jobs require options.backend='private-compute'.")
            return
        profile_name = self.state.config.profile if self.state.config.profile in PROFILES else None
        if profile_name and opts["quantization"] != PROFILES[profile_name]["quantization"]:
            self._error(
                400,
                "invalid-request",
                f"Job quantization {opts['quantization']!r} must match worker profile {profile_name!r} ({PROFILES[profile_name]['quantization']!r}).",
            )
            return
        confirmation = request.get("confirmation") or {}
        if confirmation.get("endpointId") != self.state.pairing["endpointId"]:
            self._error(400, "wrong-endpoint", "Job confirmation endpointId does not match this worker.")
            return
        expected_host = self.state.pairing.get("endpointHost") or (self.headers.get("Host") or "").strip()
        if confirmation.get("endpointHost") != expected_host:
            self._error(400, "wrong-endpoint", "Job confirmation endpointHost does not match this worker.")
            return
        job_id = request["jobId"]
        create_error: tuple[int, str, str] | None = None
        with self.state.lock:
            if job_id in self.state.jobs:
                create_error = (409, "job-exists", "Job id already exists; ids are never reused.")
            else:
                active = sum(1 for j in self.state.jobs.values() if j.status in ("created", "ready", "running", "cancelling"))
                if active >= max(1, int(self.state.config.max_concurrent_jobs)):
                    create_error = (429, "worker-busy", "Worker already has the maximum number of active jobs.")
                else:
                    job_root = self.state.jobs_dir / job_id
                    if job_root.exists():
                        create_error = (409, "job-exists", "Job directory already exists.")
                    else:
                        job_root.mkdir(mode=0o700)
                        (job_root / JOB_MARKER).write_text("fabposer-job-v1\n", encoding="utf-8")
                        job = Job(job_id, request, job_root)
                        self.state.jobs[job_id] = job
        if create_error:
            self._error(*create_error)
            return
        self._send_json(200, {"protocolVersion": 1, "jobId": job_id, "status": "created"})

    def _upload_source(self, sess: dict[str, Any], job_id: str) -> None:
        job = self._job_for_request(job_id)
        if not job:
            return
        upload_state_error: tuple[int, str, str] | None = None
        with self.state.lock:
            if job.status != "created":
                upload_state_error = (409, "invalid-state", f"Job is in state {job.status}; source upload is only valid before transfer completes.")
        if upload_state_error:
            self._error(*upload_state_error)
            return
        length_raw = self.headers.get("Content-Length")
        if length_raw is None:
            self._error(411, "invalid-request", "Content-Length is required.")
            return
        try:
            length = int(length_raw)
        except ValueError:
            self._error(400, "invalid-request", "Content-Length is invalid.")
            return
        if length < 1 or length > MAX_SOURCE_BYTES:
            self._error(413, "request-too-large", "Source image exceeds the 128 MB upload limit or is empty.")
            return
        content_type = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0].strip().lower()
        if not (content_type.startswith("image/") or content_type == "application/octet-stream"):
            self._error(415, "invalid-request", "Only image uploads are accepted for source transfer.")
            return
        expected_sha = job.request["source"]["sha256"]
        upload_tmp = job.job_root / f"source.{secrets.token_hex(8)}.uploading"
        final_path = job.job_root / "source.bin"
        hasher = hashlib.sha256()
        received = 0
        try:
            with upload_tmp.open("xb") as fh:
                os.chmod(upload_tmp, 0o600)
                upload_delay_ms = int(getattr(self.state.config, "upload_delay_ms", 0) or 0)
                while received < length:
                    if job.cancel_event.is_set() or job.status != "created":
                        raise ValueError("Upload cancelled by client.")
                    chunk = self.rfile.read(min(256 * 1024, length - received))
                    if not chunk:
                        break
                    received += len(chunk)
                    fh.write(chunk)
                    hasher.update(chunk)
                    if upload_delay_ms > 0:
                        time.sleep(upload_delay_ms / 1000.0)
                fh.flush()
                os.fsync(fh.fileno())
            if received != length:
                raise ValueError("Upload body was truncated before Content-Length was reached.")
            if hasher.hexdigest() != expected_sha:
                raise ValueError("Uploaded source SHA-256 does not match the job request.")
            os.replace(upload_tmp, final_path)
            os.chmod(final_path, 0o600)
        except Exception as exc:  # noqa: BLE001
            try:
                if upload_tmp.exists():
                    upload_tmp.unlink()
            except OSError:
                pass
            if job.cancel_event.is_set():
                # Job was cancelled/deleted while upload was in flight; remove any
                # partial job directory that could not be deleted while the temp
                # upload file was still open.
                self.state._cleanup_job_files(job)
            self._error(400, "upload-failed", f"Source transfer failed and was discarded: {exc}")
            return
        publish_error: tuple[int, str, str] | None = None
        with self.state.lock:
            if job.status != "created":
                # Never delete an already-published source from a concurrent winner; only clean our temp.
                if job.source_path is None:
                    try:
                        final_path.unlink()
                    except OSError:
                        pass
                publish_error = (409, "invalid-state", "Job state changed during upload.")
            else:
                job.source_path = final_path
                job.source_sha = expected_sha
                job.set_status("ready")
        if publish_error:
            self._error(*publish_error)
            return
        self._send_json(200, {"protocolVersion": 1, "jobId": job_id, "status": "ready", "sourceSha256": expected_sha, "bytes": length})

    def _cancel_job(self, job_id: str) -> None:
        job = self._job_for_request(job_id)
        if not job:
            return
        cleanup_now = False
        with self.state.lock:
            if job.status in ("succeeded", "failed", "cancelled"):
                status = job.status
            else:
                job.cancel_event.set()
                if job.status in ("created", "ready"):
                    job.set_status("cancelled")
                    job.result = {"protocolVersion": 1, "jobId": job_id, "status": "cancelled", "error": {"code": "cancelled", "message": "Job cancelled before inference."}}
                    job.cleanup_at = time.time() + 300.0
                    cleanup_now = True
                else:
                    job.set_status("cancelling")
                    if job.thread is None:
                        job.set_status("cancelled")
                        job.result = {"protocolVersion": 1, "jobId": job_id, "status": "cancelled", "error": {"code": "cancelled", "message": "Job cancelled."}}
                        job.cleanup_at = time.time() + 300.0
                        cleanup_now = True
                status = job.status
        if cleanup_now:
            self.state._cleanup_job_files(job)
        self._send_json(200, {"protocolVersion": 1, "jobId": job_id, "status": status})


CERT_PEM_RE = re.compile(r"-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----", re.DOTALL)


def certificate_pin(cert_path: str | Path) -> str:
    """Return the lowercase SHA-256 of the first PEM certificate's DER encoding."""
    try:
        text = Path(cert_path).read_text(encoding="ascii")
        match = CERT_PEM_RE.search(text)
        if not match:
            raise ValueError("no PEM certificate block found")
        der = ssl.PEM_cert_to_DER_cert(match.group(0))
        if not der:
            raise ValueError("empty certificate DER")
        return sha256_bytes(der)
    except ServerConfigError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ServerConfigError(f"Could not read TLS certificate for pinning: {exc}") from exc


def create_ssl_context(cert: str, key: str) -> ssl.SSLContext:
    if os.name != "nt":
        try:
            mode = os.stat(key).st_mode & 0o777
        except OSError as exc:
            raise ServerConfigError(f"Could not inspect TLS private key permissions: {exc}") from exc
        if mode & 0o077:
            raise ServerConfigError(f"TLS private key {key} must be owner-only (mode 0600; found {oct(mode)}).")
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.options |= ssl.OP_NO_COMPRESSION
    try:
        ctx.load_cert_chain(cert, key)
    except Exception as exc:  # noqa: BLE001
        raise ServerConfigError(f"Could not load TLS certificate/key: {exc}") from exc
    return ctx


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="FabPoser paired private See-through worker (protocol v1)")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("serve", help="Run paired HTTPS worker service")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--allow-non-loopback", action="store_true", help="Explicitly allow binding a non-loopback interface (e.g. container internal 0.0.0.0)")
    p.add_argument("--port", type=int, default=8443)
    p.add_argument("--cert", required=True, help="PEM TLS certificate (leaf chain, not private key)")
    p.add_argument("--key", required=True, help="PEM TLS private key (mode 0600)")
    p.add_argument(
        "--next-cert",
        default=None,
        help="Optional next leaf certificate PEM whose SHA-256 pin is advertised only over an authenticated pinned session",
    )
    p.add_argument("--pairing-file", default="/run/secrets/pairing.json", help="JSON pairing file mounted mode 0600")
    p.add_argument("--upstream-dir", default=None)
    p.add_argument("--models-dir", default=None)
    p.add_argument("--jobs-dir", required=True)
    p.add_argument("--mode", choices=["real", "mock"], default="real", help="mock = protocol/TLS tests only (no inference)")
    p.add_argument("--profile", choices=["low", "balanced", "quality"], default="balanced")
    p.add_argument("--retention-seconds", type=int, default=900, help="Retention for successful job data before automatic deletion (client DELETE purges immediately)")
    p.add_argument("--session-ttl-seconds", type=float, default=SESSION_TTL_S, help="Pairing-session lifetime (default 4 hours; bounded 1 second..24 hours)")
    p.add_argument("--timeout-seconds", type=float, default=7200)
    p.add_argument("--max-concurrent-jobs", type=int, default=1)
    p.add_argument("--max-connections", type=int, default=16)
    p.add_argument("--abandon-seconds", type=int, default=900, help="Cleanup abandoned created/ready jobs after this idle age")
    p.add_argument("--mock-delay-ms", type=int, default=120, help="Mock mode stage delay for tests")
    p.add_argument("--upload-delay-ms", type=int, default=0, help="Diagnostic throttling for upload-cancellation tests (default 0)")
    p.add_argument("--download-delay-ms", type=int, default=0, help="Diagnostic throttling for download-cancellation tests (default 0)")
    p.add_argument("--tamper-download-file", default=None, help="Diagnostic negative test: corrupt one package file during download without changing manifest")
    p.add_argument("--request-log", default=None, help="Optional metadata-only access log path (method/path/status; no tokens or headers)")
    p.add_argument("--verbose", action="store_true")
    sub.add_parser("health", help="Print worker script version")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "health":
        print(json.dumps({"workerVersion": WORKER_VERSION, "protocolVersion": PROTOCOL_VERSION}))
        return 0
    if not is_loopback_host(args.host) and not args.allow_non_loopback:
        print("Refusing to bind non-loopback host without --allow-non-loopback (public bind is never a default).", file=sys.stderr)
        return 2
    try:
        ssl_context = create_ssl_context(args.cert, args.key)
        state = WorkerState(args)
    except ServerConfigError as exc:
        print(f"Worker configuration error: {exc}", file=sys.stderr)
        return 2
    server = FabPoserHTTPServer((args.host, args.port), state, ssl_context)
    address = server.server_address
    print(
        json.dumps(
            {
                "service": "fabposer-seethrough-worker",
                "protocolVersion": PROTOCOL_VERSION,
                "workerVersion": WORKER_VERSION,
                "endpointId": state.pairing["endpointId"],
                "workerName": state.pairing["workerName"],
                "listen": f"{address[0]}:{address[1]}",
                "mode": args.mode,
                "mockMode": args.mode == "mock",
                "tls": True,
            }
        ),
        flush=True,
    )
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        state.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
