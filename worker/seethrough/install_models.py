#!/usr/bin/env python3
"""Explicit, verifiable model installer for the isolated See-through worker.

No weights are bundled in git. This tool is only run by the operator after they
have reviewed the captured LICENSE/NOTICE terms. It downloads only the pinned
snapshots for the chosen profile from Hugging Face at their exact revisions,
verifies byte size and SHA-256 of every file against model_pins.json, supports
resume/retry/progress and checks free disk space before writing.

Nothing here is invoked by the FabPoser client or by worker jobs. Worker jobs
always run offline against the verified local directories.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable

HERE = Path(__file__).resolve().parent
MODEL_PINS_PATH = HERE / "model_pins.json"
UPSTREAM_REVISION = "fc4440db7c076518e313f378e28b1504e9886a95"
INSTALLER_VERSION = "0.6.1"
MIN_FREE_DISK_MARGIN = 512 * 1024 * 1024
CHUNK_SIZE = 1024 * 1024

PROFILES: dict[str, dict[str, Any]] = {
    # Conservative resolution + group/CPU offload; sequential model loading is
    # performed by the pinned upstream script which frees LayerDiff before loading Marigold.
    "low": {
        "quantization": "nf4",
        "components": ["seethrough-layerdiff3d-nf4", "seethrough-marigold-nf4"],
        "resolution": 1024,
        "depthResolution": 768,
        "steps": 30,
        "groupOffload": True,
        "cpuOffload": True,
        "description": "NF4, group + CPU offload, 1024 px LayerDiff / 768 px depth, sequential loading.",
    },
    "balanced": {
        "quantization": "nf4",
        "components": ["seethrough-layerdiff3d-nf4", "seethrough-marigold-nf4"],
        "resolution": 1280,
        "depthResolution": 768,
        "steps": 30,
        "groupOffload": True,
        "cpuOffload": True,
        "description": "NF4, upstream normal 1280 px resolution, group + CPU offload.",
    },
    "quality": {
        "quantization": "none",
        "components": ["seethrough-layerdiff3d", "seethrough-marigold"],
        "resolution": 1536,
        "depthResolution": 1024,
        "steps": 30,
        "groupOffload": False,
        "cpuOffload": False,
        "description": "BF16 (no quantization), higher resolution — only on explicitly validated high-VRAM CUDA hardware.",
    },
}
PARSER_COMPONENT = "seethrough-l2d-sam-iter2"


class ModelInstallError(RuntimeError):
    def __init__(self, code: str, message: str, exit_code: int = 4):
        super().__init__(message)
        self.code = code
        self.message = message
        self.exit_code = exit_code


def load_pins(path: Path = MODEL_PINS_PATH) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise ModelInstallError("pins-unreadable", f"Could not read model pin manifest: {exc}", 2) from exc
    if not isinstance(data, dict) or data.get("schemaVersion") != 1 or not isinstance(data.get("models"), dict):
        raise ModelInstallError("pins-invalid", "Model pin manifest schema is invalid.", 2)
    return data["models"]


def validate_pins(models: dict[str, Any], components: list[str]) -> None:
    for key in components:
        pin = models.get(key)
        if not isinstance(pin, dict):
            raise ModelInstallError("component-unknown", f"No pinned model snapshot for component {key!r}.", 2)
        repo = pin.get("repo")
        revision = pin.get("revision")
        files = pin.get("files")
        if not isinstance(repo, str) or "/" not in repo or not repo.replace("/", "").replace("-", "").replace("_", "").replace(".", "").isalnum():
            raise ModelInstallError("pins-invalid", f"Invalid repository pin for {key}.", 2)
        if not isinstance(revision, str) or len(revision) != 40 or any(c not in "0123456789abcdef" for c in revision):
            raise ModelInstallError("pins-invalid", f"Invalid revision pin for {key}.", 2)
        if not isinstance(files, list) or not files:
            raise ModelInstallError("pins-invalid", f"No pinned files for {key}.", 2)
        seen: set[str] = set()
        for entry in files:
            rel = entry.get("path")
            sha = entry.get("sha256")
            size = entry.get("bytes")
            parts = rel.split("/")
            if (
                not isinstance(rel, str)
                or not rel
                or rel.startswith("/")
                or "\\" in rel
                or ":" in rel
                or any(seg in ("", ".", "..") for seg in parts)
                or rel in seen
            ):
                raise ModelInstallError("pins-invalid", f"Unsafe or duplicate pinned path in {key}: {rel!r}.", 2)
            seen.add(rel)
            if not isinstance(sha, str) or len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
                raise ModelInstallError("pins-invalid", f"Invalid SHA-256 pin for {key}/{rel}.", 2)
            if not isinstance(size, int) or isinstance(size, bool) or size < 0:
                raise ModelInstallError("pins-invalid", f"Invalid byte size pin for {key}/{rel}.", 2)


def resolve_components(profile: str, include_parser: bool) -> list[str]:
    if profile not in PROFILES:
        raise ModelInstallError("profile-unknown", f"Unknown profile {profile!r}; choose low, balanced or quality.", 2)
    components = list(PROFILES[profile]["components"])
    if include_parser and PARSER_COMPONENT not in components:
        components.append(PARSER_COMPONENT)
    return components


def pinned_file_url(repo: str, revision: str, rel_path: str) -> str:
    quoted = urllib.parse.quote(rel_path, safe="/")
    return f"https://huggingface.co/{repo}/resolve/{revision}/{quoted}"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(CHUNK_SIZE), b""):
            h.update(chunk)
    return h.hexdigest()


def _existing_status(path: Path, expected_size: int, expected_sha: str) -> str:
    if not path.exists():
        return "missing"
    if path.is_symlink() or not path.is_file():
        return "invalid"
    if path.stat().st_size != expected_size:
        return "mismatch"
    return "ok" if sha256_file(path) == expected_sha else "mismatch"


def plan_install(models: dict[str, Any], models_dir: Path, components: list[str], *, allow_mismatch: bool = False) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for component in components:
        pin = models[component]
        root = (models_dir / component).resolve()
        if models_dir.resolve() not in root.parents:
            raise ModelInstallError("path-escape", f"Component directory escapes models dir: {component}", 2)
        if root.exists() and (root.is_symlink() or not root.is_dir()):
            raise ModelInstallError("path-invalid", f"Component path is not a directory: {root}", 2)
        for entry in pin["files"]:
            rel = entry["path"]
            target = (root / rel).resolve()
            if root not in target.parents:
                raise ModelInstallError("path-escape", f"Pinned file escapes component directory: {rel}", 2)
            # Existing symlinks inside the snapshot are rejected; installer writes regular files only.
            cursor = root
            for part in Path(rel).parts:
                cursor = cursor / part
                if cursor.is_symlink():
                    raise ModelInstallError("path-invalid", f"Refusing symlink inside model snapshot: {cursor}", 2)
            status = _existing_status(target, entry["bytes"], entry["sha256"]) if target.exists() else "missing"
            if status == "mismatch" and not allow_mismatch:
                raise ModelInstallError(
                    "existing-hash-mismatch",
                    f"Existing file does not match pinned bytes/SHA-256: {component}/{rel}. Repair it explicitly with --repair before installing.",
                    4,
                )
            rows.append(
                {
                    "component": component,
                    "repo": pin["repo"],
                    "revision": pin["revision"],
                    "path": rel,
                    "url": pinned_file_url(pin["repo"], pin["revision"], rel),
                    "bytes": entry["bytes"],
                    "sha256": entry["sha256"],
                    "target": target,
                    "status": status,
                }
            )
    return rows


def check_disk_space(models_dir: Path, rows: list[dict[str, Any]], free_bytes_fn: Callable[[Path], int] | None = None) -> None:
    models_dir.mkdir(parents=True, exist_ok=True)
    needed = sum(r["bytes"] for r in rows if r["status"] != "ok") + MIN_FREE_DISK_MARGIN
    free = free_bytes_fn(models_dir) if free_bytes_fn else shutil.disk_usage(models_dir).free
    if free < needed:
        raise ModelInstallError(
            "insufficient-disk",
            f"Insufficient free disk space in {models_dir}: need {needed} bytes (downloads + 512 MiB safety margin), have {free} bytes.",
            3,
        )


def _remove_part(part: Path) -> None:
    try:
        if part.exists():
            part.unlink()
    except OSError:
        pass


def download_file(
    row: dict[str, Any],
    *,
    opener: Callable[..., Any] | None = None,
    retries: int = 3,
    force: bool = False,
    progress: Callable[[dict[str, Any]], None] | None = None,
    repair: bool = False,
    timeout: int = 60,
) -> dict[str, Any]:
    target: Path = row["target"]
    expected_size: int = row["bytes"]
    expected_sha: str = row["sha256"]
    if row["status"] == "ok" and not force:
        return {"skipped": True, "bytes": expected_size, "sha256": expected_sha}
    if row["status"] != "missing" and not force and not repair:
        raise ModelInstallError("existing-hash-mismatch", f"Refusing to overwrite mismatched file: {target}", 4)
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    # A previously interrupted .part file may be resumed, but never trusted without final verify.
    if force:
        _remove_part(part)
    if part.exists() and part.stat().st_size > expected_size:
        _remove_part(part)
    open_fn = opener or urllib.request.urlopen
    attempts = max(1, retries)
    last_error: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            offset = part.stat().st_size if part.exists() else 0
            if offset == expected_size:
                # Already complete; proceed directly to verification.
                pass
            else:
                request = urllib.request.Request(row["url"], headers={"User-Agent": f"FabPoser-model-installer/{INSTALLER_VERSION}"})
                if offset > 0:
                    request.add_header("Range", f"bytes={offset}-")
                response = open_fn(request, timeout=timeout)
                try:
                    status = getattr(response, "status", None)
                    if status is None:
                        status = response.getcode() if hasattr(response, "getcode") else 200
                    if offset > 0 and status not in (206,):
                        # Server ignored Range: restart from scratch.
                        offset = 0
                        _remove_part(part)
                    mode = "ab" if offset > 0 else "wb"
                    downloaded = offset
                    with part.open(mode) as fh:
                        while True:
                            chunk = response.read(CHUNK_SIZE)
                            if not chunk:
                                break
                            fh.write(chunk)
                            downloaded += len(chunk)
                            if downloaded > expected_size:
                                raise ModelInstallError("oversize-download", f"Downloaded more bytes than pinned for {row['path']}.", 4)
                            if progress:
                                progress(
                                    {
                                        "component": row["component"],
                                        "path": row["path"],
                                        "downloaded": downloaded,
                                        "bytes": expected_size,
                                        "attempt": attempt,
                                    }
                                )
                finally:
                    close = getattr(response, "close", None)
                    if callable(close):
                        close()
            if not part.exists():
                raise ModelInstallError("truncated-download", f"Downloaded stream ended early for {row['path']}.", 4)
            if part.stat().st_size < expected_size:
                raise ModelInstallError("truncated-download", f"Downloaded size is short for {row['path']}; resuming.", 4)
            if part.stat().st_size != expected_size:
                raise ModelInstallError("size-mismatch", f"Downloaded size mismatch for {row['path']}.", 4)
            actual = sha256_file(part)
            if actual != expected_sha:
                _remove_part(part)
                raise ModelInstallError("sha-mismatch", f"SHA-256 mismatch for {row['path']} (expected {expected_sha}, got {actual}).", 4)
            os.replace(part, target)
            return {"skipped": False, "bytes": expected_size, "sha256": expected_sha}
        except ModelInstallError as exc:
            last_error = exc
            if exc.code in ("sha-mismatch", "size-mismatch", "oversize-download"):
                _remove_part(part)
                break
            # truncated-download keeps its partial file so the next attempt can resume with Range.
            if attempt >= attempts:
                break
            time.sleep(min(2.0, 0.2 * attempt))
        except Exception as exc:  # noqa: BLE001
            last_error = exc
            if attempt >= attempts:
                break
            time.sleep(min(2.0, 0.2 * attempt))
    _remove_part(part)
    if isinstance(last_error, ModelInstallError) and last_error.code in ("sha-mismatch", "size-mismatch", "oversize-download"):
        raise last_error
    raise ModelInstallError("download-failed", f"Download failed for {row['component']}/{row['path']}: {last_error}", 4)


def install_models(
    *,
    models_dir: Path,
    profile: str = "low",
    include_parser: bool = False,
    dry_run: bool = False,
    force: bool = False,
    repair: bool = False,
    retries: int = 3,
    opener: Callable[..., Any] | None = None,
    progress: Callable[[dict[str, Any]], None] | None = None,
    free_bytes_fn: Callable[[Path], int] | None = None,
    pins_path: Path = MODEL_PINS_PATH,
) -> dict[str, Any]:
    models = load_pins(pins_path)
    components = resolve_components(profile, include_parser)
    validate_pins(models, components)
    models_dir = models_dir.expanduser().resolve()
    rows = plan_install(models, models_dir, components, allow_mismatch=force or repair)
    if not dry_run:
        check_disk_space(models_dir, rows, free_bytes_fn)
    result_rows: list[dict[str, Any]] = []
    for index, row in enumerate(rows, 1):
        if progress:
            progress(
                {
                    "component": row["component"],
                    "path": row["path"],
                    "downloaded": row["bytes"] if row["status"] == "ok" else 0,
                    "bytes": row["bytes"],
                    "index": index,
                    "total": len(rows),
                    "dryRun": dry_run,
                }
            )
        if dry_run:
            result_rows.append({"component": row["component"], "path": row["path"], "bytes": row["bytes"], "sha256": row["sha256"], "status": row["status"]})
            continue
        if row["status"] == "mismatch" and not force and not repair:
            raise ModelInstallError("existing-hash-mismatch", f"Existing file does not match pinned hash: {row['component']}/{row['path']}", 4)
        outcome = download_file(
            row,
            opener=opener,
            retries=retries,
            force=(force or (repair and row["status"] == "mismatch")),
            progress=progress,
        )
        result_rows.append(
            {
                "component": row["component"],
                "path": row["path"],
                "bytes": row["bytes"],
                "sha256": row["sha256"],
                "status": "skipped" if outcome["skipped"] else "downloaded",
            }
        )
    # Ensure no unexpected files remain in component dirs (worker preflight rejects them).
    if not dry_run:
        for component in components:
            expected = {entry["path"] for entry in models[component]["files"]}
            root = models_dir / component
            actual = {p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file() or p.is_symlink()}
            unexpected = sorted(actual - expected)
            if unexpected:
                raise ModelInstallError("unexpected-files", f"Unexpected files in {component}: {', '.join(unexpected[:5])}", 4)
    receipt = {
        "schemaVersion": 1,
        "installerVersion": INSTALLER_VERSION,
        "installedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "profile": profile,
        "profileSettings": PROFILES[profile],
        "includeParser": include_parser,
        "components": [
            {
                "component": component,
                "repo": models[component]["repo"],
                "revision": models[component]["revision"],
                "files": models[component]["files"],
            }
            for component in components
        ],
        "upstreamRevision": UPSTREAM_REVISION,
        "dryRun": dry_run,
        "files": result_rows,
    }
    if not dry_run:
        receipt_path = models_dir / "install-receipt.json"
        tmp = receipt_path.with_name(receipt_path.name + ".tmp")
        tmp.write_text(json.dumps(receipt, indent=2, sort_keys=True), encoding="utf-8")
        os.replace(tmp, receipt_path)
    return receipt


def _print_progress(event: dict[str, Any]) -> None:
    if "index" in event:
        mb = event["bytes"] / (1024 * 1024)
        print(f"[{event['index']}/{event['total']}] {event['component']}/{event['path']} ({mb:.1f} MiB) {event.get('status', '')}", flush=True)
    else:
        pct = 100.0 * event["downloaded"] / max(1, event["bytes"])
        if event["downloaded"] == event["bytes"] or event["downloaded"] % (64 * 1024 * 1024) < CHUNK_SIZE:
            print(f"    {event['component']}/{event['path']}: {pct:5.1f}% ({event['downloaded']}/{event['bytes']} bytes)", flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Explicit pinned See-through model installer (no weights bundled in git).")
    parser.add_argument("--models-dir", required=True, help="Destination models directory mounted read-only by the worker")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="low", help="Model/inference profile to install")
    parser.add_argument("--include-parser", action="store_true", help="Also install pinned l2d_sam_iter2 body parser snapshot")
    parser.add_argument("--dry-run", action="store_true", help="Print pinned files/bytes without downloading")
    parser.add_argument("--force", action="store_true", help="Re-download and replace files (deletes only .part and target files)")
    parser.add_argument("--repair", action="store_true", help="Replace mismatched existing files using verified pinned downloads")
    parser.add_argument("--retries", type=int, default=3, help="Download retry attempts (default 3)")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable receipt JSON")
    args = parser.parse_args(argv)
    if args.retries < 1 or args.retries > 10:
        parser.error("--retries must be between 1 and 10")
    try:
        receipt = install_models(
            models_dir=Path(args.models_dir),
            profile=args.profile,
            include_parser=args.include_parser,
            dry_run=args.dry_run,
            force=args.force,
            repair=args.repair,
            retries=args.retries,
            progress=None if args.json else _print_progress,
        )
    except ModelInstallError as exc:
        if args.json:
            print(json.dumps({"ok": False, "code": exc.code, "message": exc.message}))
        else:
            print(f"ERROR [{exc.code}]: {exc.message}", file=sys.stderr)
        return exc.exit_code
    except KeyboardInterrupt:
        print("Interrupted; incomplete .part files may be resumed by re-running the installer.", file=sys.stderr)
        return 130
    if args.json:
        print(json.dumps(receipt, indent=2, sort_keys=True))
    else:
        total = sum(f["bytes"] for f in receipt["files"])
        print(f"OK: profile={receipt['profile']} files={len(receipt['files'])} bytes={total} dryRun={receipt['dryRun']}")
        if not receipt["dryRun"]:
            print("All pinned files verified (byte size + SHA-256). Run worker.py preflight next.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
