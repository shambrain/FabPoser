"""Normalize supported See-through outputs into FabPoser's source-aligned package.

This module only transforms files produced by the pinned upstream pipeline or
synthetic test captures. It never runs a model and never fabricates layer pixels.
The package manifest is the explicit contract consumed by FabPoser's native importer.

Pinned upstream revision: fc4440db7c076518e313f378e28b1504e9886a95
Actual quantized PSD output contract (verified from pinned source):
  <save_dir>/<source_stem>.psd            # RGBA pixel layers, bottom-to-top iteration
  <save_dir>/<source_stem>_depth.psd      # matching grayscale depth layers
  <save_dir>/<source_stem>.psd.json       # parts metadata + frame_size [H, W]
  <save_dir>/<source_stem>/src_img.png    # square resolution inference canvas
Frame size is the square inference resolution. FabPoser records and applies the
inverse of upstream center_square_pad_resize (resize square back to max(source
dimensions), crop the centered source rectangle) and labels it source-aligned.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import shutil
from pathlib import Path
from typing import Any

try:  # Pillow is an upstream requirement; tests run with the installed Pillow.
    from PIL import Image
except Exception:  # pragma: no cover - reported by preflight
    Image = None  # type: ignore[assignment]

PACKAGE_SCHEMA_VERSION = 1
PACKAGE_KIND = "fabposer-seethrough-package"
MAX_LAYERS = 23
MAX_LAYER_FILE_BYTES = 32 * 1024 * 1024
MAX_TOTAL_PACKAGE_BYTES = 128 * 1024 * 1024
UPSTREAM_REPOSITORY = "https://github.com/shitagaki-lab/see-through"
UPSTREAM_REVISION = "fc4440db7c076518e313f378e28b1504e9886a95"
PINNED_MODEL_REVISIONS: dict[str, dict[str, str]] = {
    "nf4": {
        "layerdiff3d": "96f9311ff449dc86cfaba101ce4dfb4fd4958b80",
        "marigold": "e53b344b5aa5beec7c141bd5601decaaff0898c9",
    },
    "none": {
        "layerdiff3d": "4477e6ce529bc6a141732e1a55a4932176db3b89",
        "marigold": "4f4ffc46050b6feb764b628859968a26e76e6b6a",
    },
}
SAFE_TAG_RE = re.compile(r"^[a-z0-9 _.-]{1,64}$")


class NormalizerError(ValueError):
    """Deterministic, user-actionable normalization failure."""


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def safe_join(base: Path, relative: str) -> Path:
    if not isinstance(relative, str) or not relative or len(relative) > 200 or "\x00" in relative:
        raise NormalizerError(f"Unsafe relative asset path: {relative!r}")
    rel = Path(relative)
    if rel.is_absolute() or any(part in ("", ".", "..") for part in rel.parts):
        raise NormalizerError(f"Unsafe relative asset path: {relative!r}")
    if "\\" in relative or ":" in relative or relative.startswith("/"):
        raise NormalizerError(f"Unsafe relative asset path: {relative!r}")
    root = base.resolve()
    target = (root / rel).resolve()
    if root not in target.parents and target != root:
        raise NormalizerError(f"Asset path escapes package root: {relative!r}")
    if target.is_symlink():
        raise NormalizerError(f"Symlinks are not allowed in packages: {relative!r}")
    return target


def _require_pillow() -> None:
    if Image is None:
        raise NormalizerError("Pillow is required to normalize See-through image outputs.")


def _validate_source_dims(width: Any, height: Any) -> tuple[int, int]:
    if (
        not isinstance(width, int)
        or isinstance(width, bool)
        or not isinstance(height, int)
        or isinstance(height, bool)
        or width < 1
        or height < 1
        or width > 8192
        or height > 8192
        or width * height > 32_000_000
    ):
        raise NormalizerError("Source dimensions are outside FabPoser limits.")
    return width, height


def _alignment(source_w: int, source_h: int, inference_canvas: int) -> dict[str, Any]:
    _validate_source_dims(source_w, source_h)
    if inference_canvas < 64 or inference_canvas > 8192:
        raise NormalizerError("Inference canvas is outside limits.")
    padded = max(source_w, source_h)
    return {
        "mode": "source-aligned",
        "sourceWidth": source_w,
        "sourceHeight": source_h,
        "inferenceCanvas": inference_canvas,
        "padX": (padded - source_w) // 2,
        "padY": (padded - source_h) // 2,
        "scale": padded / float(inference_canvas),
        "method": "Pillow bilinear resize of square inference canvas to padded square, then centered crop to source dimensions (inverse of upstream center_square_pad_resize; approximate resampling, original inference canvas retained by upstream)",
    }


def _align_to_source(
    src: "Image.Image",
    source_w: int,
    source_h: int,
    inference_canvas: int,
    *,
    mode: str = "RGBA",
) -> "Image.Image":
    _require_pillow()
    if src.size != (inference_canvas, inference_canvas):
        raise NormalizerError(
            f"Layer image dimensions {src.size[0]}x{src.size[1]} do not match inference canvas {inference_canvas}x{inference_canvas}."
        )
    padded = max(source_w, source_h)
    resized = src.resize((padded, padded), Image.Resampling.BILINEAR)
    pad_x = (padded - source_w) // 2
    pad_y = (padded - source_h) // 2
    out = resized.crop((pad_x, pad_y, pad_x + source_w, pad_y + source_h))
    if mode == "L":
        return out.convert("L")
    return out.convert("RGBA")


def _write_png(image: "Image.Image", path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="PNG")


def _package_model_revisions(quantization: str, supplied: Any = None) -> dict[str, str]:
    if quantization not in PINNED_MODEL_REVISIONS:
        raise NormalizerError("Quantization mode must be nf4 or none.")
    expected = dict(PINNED_MODEL_REVISIONS[quantization])
    if supplied is not None:
        if not isinstance(supplied, dict):
            raise NormalizerError("Upstream modelRevisions must be an object when provided.")
        normalized = {str(k): str(v).strip() for k, v in supplied.items()}
        if normalized != expected:
            raise NormalizerError("Upstream modelRevisions do not match the pinned revisions for this quantization mode.")
    return expected


def normalize_raw_capture(
    *,
    source_path: Path,
    capture_dir: Path,
    package_dir: Path,
    job_id: str,
    upstream_metadata: dict[str, Any],
    quantization: str,
    resolution: int,
    depth_resolution: int,
    steps: int,
    seed: int,
    max_layers: int = MAX_LAYERS,
    source_width: int | None = None,
    source_height: int | None = None,
) -> dict[str, Any]:
    """Normalize a synthetic/fixture capture layout for protocol tests.

    This helper is used by fixture tests, not by the real worker's PSD path. It
    requires an explicit bottom-to-top ``layer_order`` in ``info.json`` (the
    synthetic fixture provides it; real upstream info.json does not). The real
    worker path is ``psd_normalizer.normalize_psd_output`` which uses the actual
    pinned PSD layer order. No pixels are fabricated: each layer must exist and
    have an opaque-or-translucent alpha channel with at least one visible pixel.
    """
    _require_pillow()
    if package_dir.exists():
        raise NormalizerError(f"Package directory already exists; refusing to overwrite: {package_dir}")
    info_path = capture_dir / "info.json"
    if not info_path.is_file():
        raise NormalizerError("Upstream capture is missing info.json.")
    info = json.loads(info_path.read_text(encoding="utf-8"))
    if not isinstance(info, dict):
        raise NormalizerError("Upstream info.json must be an object.")
    order = info.get("layer_order")
    parts = info.get("parts")
    if not isinstance(order, list) or not order or not isinstance(parts, dict):
        raise NormalizerError("Upstream capture info.json has no explicit layer_order/parts.")
    if not isinstance(max_layers, int) or isinstance(max_layers, bool) or max_layers < 1 or max_layers > MAX_LAYERS:
        raise NormalizerError("max_layers is outside 1..23.")
    if len(order) > max_layers:
        raise NormalizerError(f"Upstream layer_order exceeds the requested {max_layers}-layer limit.")
    normalized_order: list[tuple[str, str]] = []
    seen_tags: set[str] = set()
    for tag_raw in order:
        tag = str(tag_raw).strip().lower()
        if not SAFE_TAG_RE.match(tag):
            raise NormalizerError(f"Upstream layer tag is invalid: {tag_raw!r}")
        if tag in seen_tags:
            raise NormalizerError(f"Upstream layer_order contains duplicate tag: {tag!r}")
        seen_tags.add(tag)
        normalized_order.append((str(tag_raw), tag))
    if not isinstance(resolution, int) or isinstance(resolution, bool) or resolution < 64 or resolution > 2048:
        raise NormalizerError("Resolution is outside limits.")
    repository = upstream_metadata.get("repository", UPSTREAM_REPOSITORY)
    revision = upstream_metadata.get("revision", UPSTREAM_REVISION)
    if repository != UPSTREAM_REPOSITORY or revision != UPSTREAM_REVISION:
        raise NormalizerError("Upstream metadata is not the pinned See-through revision.")
    model_revisions = _package_model_revisions(quantization, upstream_metadata.get("modelRevisions"))
    with Image.open(source_path) as source_file:
        if source_file.format != "PNG":
            raise NormalizerError("Source file must be a PNG.")
        source = source_file.convert("RGBA")
    sw, sh = source.size
    _validate_source_dims(sw, sh)
    if source_width is not None or source_height is not None:
        if (source_width, source_height) != (sw, sh):
            raise NormalizerError(f"Source {sw}x{sh} does not match recorded dimensions {source_width}x{source_height}.")
    src_img_path = capture_dir / "src_img.png"
    if not src_img_path.is_file():
        raise NormalizerError("Upstream capture is missing src_img.png.")
    with Image.open(src_img_path) as src_img:
        if src_img.format != "PNG":
            raise NormalizerError("Upstream src_img.png is not a PNG file.")
        if src_img.width != src_img.height:
            raise NormalizerError("Upstream src_img.png is not a square inference canvas.")
        inference_canvas = src_img.width
    if inference_canvas != resolution:
        raise NormalizerError(
            f"Upstream inference canvas {inference_canvas} differs from requested resolution {resolution}."
        )
    alignment = _alignment(sw, sh, inference_canvas)
    source_sha = sha256_file(source_path)
    package_dir.mkdir(parents=True)
    try:
        (package_dir / "layers").mkdir(parents=True, exist_ok=True)
        manifest_layers: list[dict[str, Any]] = []
        for order_index, (tag_raw, tag) in enumerate(normalized_order):
            part = parts.get(tag_raw)
            if part is None:
                part = parts.get(tag)
            if not isinstance(part, dict):
                raise NormalizerError(f"Upstream capture has no metadata for layer {tag!r}.")
            png_path = capture_dir / f"{tag_raw}.png"
            if not png_path.is_file():
                png_path = capture_dir / f"{tag}.png"
            if not png_path.is_file():
                raise NormalizerError(f"Upstream capture is missing layer image: {tag}.png")
            with Image.open(png_path) as im:
                if im.format != "PNG":
                    raise NormalizerError(f"Upstream layer {tag!r} is not a PNG file.")
                aligned_rgba = _align_to_source(im.convert("RGBA"), sw, sh, inference_canvas, mode="RGBA")
            if aligned_rgba.getchannel("A").getbbox() is None:
                raise NormalizerError(f"Upstream layer {tag!r} is fully transparent.")
            rgba_rel = f"layers/{order_index:02d}-{tag.replace(' ', '-')}.png"
            _write_png(aligned_rgba, package_dir / rgba_rel)
            entry: dict[str, Any] = {
                "tag": tag,
                "displayName": str(part.get("displayName") or part.get("name") or tag.replace("-", " ").title())[:80],
                "order": order_index,
                "rgba": rgba_rel,
                "rgbaSha256": sha256_file(package_dir / rgba_rel),
            }
            if part.get("visible") is False:
                entry["visible"] = False
            if isinstance(part.get("opacity"), (int, float)) and not isinstance(part.get("opacity"), bool) and 0 <= float(part["opacity"]) <= 1:
                entry["opacity"] = float(part["opacity"])
            depth_src = capture_dir / f"{tag_raw}_depth.png"
            if not depth_src.is_file():
                depth_src = capture_dir / f"{tag}_depth.png"
            if depth_src.is_file():
                with Image.open(depth_src) as d:
                    if d.format != "PNG":
                        raise NormalizerError(f"Upstream depth for {tag!r} is not a PNG file.")
                    depth_aligned = _align_to_source(d.convert("L"), sw, sh, inference_canvas, mode="L")
                depth_rel = f"layers/{order_index:02d}-{tag.replace(' ', '-')}-depth.png"
                _write_png(depth_aligned, package_dir / depth_rel)
                entry["depth"] = depth_rel
                entry["depthSha256"] = sha256_file(package_dir / depth_rel)
            manifest_layers.append(entry)
        manifest: dict[str, Any] = {
            "schemaVersion": PACKAGE_SCHEMA_VERSION,
            "kind": PACKAGE_KIND,
            "source": {"width": sw, "height": sh, "sha256": source_sha, "filename": source_path.name},
            "job": {"id": job_id},
            "upstream": {
                "repository": UPSTREAM_REPOSITORY,
                "revision": UPSTREAM_REVISION,
                "backend": str(upstream_metadata.get("backend", "local"))[:80],
                "quantization": quantization,
                "resolution": resolution,
                "depthResolution": depth_resolution,
                "steps": steps,
                "seed": seed,
                "modelRevisions": model_revisions,
            },
            "frame": {"width": sw, "height": sh},
            "alignment": alignment,
            "layers": manifest_layers,
            "stats": {"fixtureCaptureHelper": True},
        }
        (package_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
        validate_normalized_package(package_dir, expected_source_sha=source_sha, expected_dimensions=(sw, sh))
        return manifest
    except Exception:
        # Never leave a partially normalized package at the destination.
        shutil.rmtree(package_dir, ignore_errors=True)
        raise


def _validate_manifest_header(
    manifest: Any,
    *,
    expected_source_sha: str | None,
    expected_dimensions: tuple[int, int] | None,
) -> tuple[dict[str, Any], int, int, list[dict[str, Any]]]:
    if not isinstance(manifest, dict) or manifest.get("schemaVersion") != PACKAGE_SCHEMA_VERSION or manifest.get("kind") != PACKAGE_KIND:
        raise NormalizerError("Package manifest schema/kind is invalid.")
    src = manifest.get("source")
    if not isinstance(src, dict):
        raise NormalizerError("Package source metadata is missing.")
    sw, sh = _validate_source_dims(src.get("width"), src.get("height"))
    if expected_dimensions and (sw, sh) != tuple(expected_dimensions):
        raise NormalizerError("Package source dimensions do not match expected source.")
    source_sha = src.get("sha256")
    if not isinstance(source_sha, str) or not re.fullmatch(r"[0-9a-f]{64}", source_sha):
        raise NormalizerError("Package source sha256 is invalid.")
    if expected_source_sha and source_sha != expected_source_sha:
        raise NormalizerError("Package source SHA-256 does not match expected source.")
    if manifest.get("frame") != {"width": sw, "height": sh}:
        raise NormalizerError("Package frame does not match source dimensions.")
    upstream = manifest.get("upstream")
    if not isinstance(upstream, dict):
        raise NormalizerError("Package upstream metadata is missing.")
    if upstream.get("repository") != UPSTREAM_REPOSITORY:
        raise NormalizerError("Package upstream repository is not pinned.")
    if upstream.get("revision") != UPSTREAM_REVISION:
        raise NormalizerError("Package upstream revision is not pinned.")
    quantization = upstream.get("quantization")
    if quantization not in PINNED_MODEL_REVISIONS:
        raise NormalizerError("Package quantization must be nf4 or none.")
    expected_revs = PINNED_MODEL_REVISIONS[quantization]
    supplied_revs = upstream.get("modelRevisions")
    if not isinstance(supplied_revs, dict) or {str(k): str(v) for k, v in supplied_revs.items()} != expected_revs:
        raise NormalizerError("Package modelRevisions do not match the pinned revisions for its quantization mode.")
    alignment = manifest.get("alignment")
    if not isinstance(alignment, dict) or alignment.get("mode") != "source-aligned":
        raise NormalizerError("Package alignment must be source-aligned.")
    if alignment.get("sourceWidth") != sw or alignment.get("sourceHeight") != sh:
        raise NormalizerError("Package alignment dimensions do not match source.")
    canvas = alignment.get("inferenceCanvas")
    if not isinstance(canvas, int) or isinstance(canvas, bool) or canvas < 64 or canvas > 8192:
        raise NormalizerError("Package alignment inferenceCanvas is invalid.")
    if canvas != upstream.get("resolution"):
        raise NormalizerError("Package alignment inferenceCanvas does not match upstream.resolution.")
    padded = max(sw, sh)
    expected_pad_x = (padded - sw) // 2
    expected_pad_y = (padded - sh) // 2
    pad_x, pad_y = alignment.get("padX"), alignment.get("padY")
    if (
        not isinstance(pad_x, int)
        or isinstance(pad_x, bool)
        or not isinstance(pad_y, int)
        or isinstance(pad_y, bool)
        or pad_x != expected_pad_x
        or pad_y != expected_pad_y
    ):
        raise NormalizerError("Package alignment padding does not match the source/inference canvas geometry.")
    scale = alignment.get("scale")
    expected_scale = padded / float(canvas)
    if (
        not isinstance(scale, (int, float))
        or isinstance(scale, bool)
        or not math.isfinite(float(scale))
        or abs(float(scale) - expected_scale) > 1e-9
    ):
        raise NormalizerError("Package alignment scale does not match the source/inference canvas geometry.")
    layers = manifest.get("layers")
    if not isinstance(layers, list) or not layers or len(layers) > MAX_LAYERS:
        raise NormalizerError("Package layer list is empty or exceeds limits.")
    return src, sw, sh, layers


def validate_normalized_package(
    package_dir: Path,
    *,
    expected_source_sha: str | None = None,
    expected_dimensions: tuple[int, int] | None = None,
) -> dict[str, Any]:
    """Independently validate a normalized package with Pillow + manifest checks."""
    _require_pillow()
    manifest_path = package_dir / "manifest.json"
    if not manifest_path.is_file() or manifest_path.is_symlink():
        raise NormalizerError("Package manifest.json is missing.")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise NormalizerError(f"Package manifest.json is not valid JSON: {exc}") from exc
    src, sw, sh, layers = _validate_manifest_header(
        manifest,
        expected_source_sha=expected_source_sha,
        expected_dimensions=expected_dimensions,
    )
    referenced = {"manifest.json"}
    file_total = 0
    for path in package_dir.rglob("*"):
        if path.is_symlink():
            raise NormalizerError(f"Symlinks are not allowed in packages: {path.relative_to(package_dir)}")
        if path.is_file():
            rel = path.relative_to(package_dir).as_posix()
            if rel.startswith("/") or ".." in rel.split("/") or "\\" in rel:
                raise NormalizerError(f"Unsafe file in package: {rel}")
            size = path.stat().st_size
            if size > MAX_LAYER_FILE_BYTES:
                raise NormalizerError(f"Package file exceeds 32 MB limit: {rel}")
            file_total += size
    if file_total > MAX_TOTAL_PACKAGE_BYTES:
        raise NormalizerError("Package exceeds the 128 MB total asset limit.")
    tags: set[str] = set()
    orders: set[int] = set()
    manifest_groups = manifest.get("groups", [])
    if manifest_groups is not None:
        if not isinstance(manifest_groups, list) or len(manifest_groups) > 128:
            raise NormalizerError("Package groups list is invalid or exceeds limits.")
        group_ids: set[str] = set()
        for group in manifest_groups:
            if not isinstance(group, dict) or not isinstance(group.get("id"), str) or not group["id"] or group["id"] in group_ids:
                raise NormalizerError("Package group entry is invalid or duplicated.")
            group_ids.add(group["id"])
            parent = group.get("parentId")
            if parent is not None and (not isinstance(parent, str) or parent not in group_ids):
                # Parent may appear later in the list; check fully after collecting ids below.
                pass
            if group.get("visible") is not None and not isinstance(group["visible"], bool):
                raise NormalizerError("Package group visible must be boolean.")
            gopacity = group.get("opacity")
            if gopacity is not None and (
                not isinstance(gopacity, (int, float)) or isinstance(gopacity, bool) or not (0 <= float(gopacity) <= 1)
            ):
                raise NormalizerError("Package group opacity is invalid.")
        for group in manifest_groups:
            parent = group.get("parentId")
            if parent is not None and (not isinstance(parent, str) or parent not in group_ids or parent == group["id"]):
                raise NormalizerError("Package group parentId is invalid.")
            if not isinstance(group.get("name"), str) or not group["name"].strip():
                raise NormalizerError("Package group name is invalid.")
        by_id = {g["id"]: g for g in manifest_groups}
        for group in manifest_groups:
            seen = {group["id"]}
            cur = group.get("parentId")
            while cur is not None:
                if cur in seen:
                    raise NormalizerError("Package group parent cycle is invalid.")
                seen.add(cur)
                cur = by_id.get(cur, {}).get("parentId")
    else:
        group_ids = set()
    for layer in layers:
        if not isinstance(layer, dict):
            raise NormalizerError("Package layer entry is invalid.")
        tag = layer.get("tag")
        if not isinstance(tag, str) or not SAFE_TAG_RE.match(tag) or tag in tags:
            raise NormalizerError("Package has an invalid or duplicate tag.")
        tags.add(tag)
        order = layer.get("order")
        if not isinstance(order, int) or isinstance(order, bool) or order < 0 or order > 10000 or order in orders:
            raise NormalizerError("Package has an invalid or duplicate drawing order.")
        orders.add(order)
        rgba_rel = layer.get("rgba")
        if not isinstance(rgba_rel, str):
            raise NormalizerError(f"Package layer {tag} has no rgba path.")
        rgba_path = safe_join(package_dir, rgba_rel)
        referenced.add(rgba_rel)
        if not rgba_path.is_file():
            raise NormalizerError(f"Package layer file is missing: {rgba_rel}")
        if layer.get("rgbaSha256") is not None:
            expected_hash = layer.get("rgbaSha256")
            if not isinstance(expected_hash, str) or sha256_file(rgba_path) != expected_hash:
                raise NormalizerError(f"Package layer {tag} rgba has no valid matching SHA-256.")
        with Image.open(rgba_path) as im:
            if im.format != "PNG":
                raise NormalizerError(f"Package layer {tag} must be a PNG file.")
            if im.size != (sw, sh) or im.mode != "RGBA":
                raise NormalizerError(f"Package layer {tag} must be a source-aligned RGBA PNG.")
            if im.getchannel("A").getbbox() is None:
                raise NormalizerError(f"Package layer {tag} is fully transparent.")
        for field, mode in (("depth", "L"), ("mask", "L")):
            rel = layer.get(field)
            if rel is None:
                continue
            if not isinstance(rel, str):
                raise NormalizerError(f"Package layer {tag} {field} path is invalid.")
            asset_path = safe_join(package_dir, rel)
            referenced.add(rel)
            if not asset_path.is_file():
                raise NormalizerError(f"Package {field} file is missing: {rel}")
            hash_key = f"{field}Sha256"
            if layer.get(hash_key) is not None:
                expected_hash = layer.get(hash_key)
                if not isinstance(expected_hash, str) or sha256_file(asset_path) != expected_hash:
                    raise NormalizerError(f"Package layer {tag} {field} has no valid matching SHA-256.")
            with Image.open(asset_path) as asset:
                if asset.format != "PNG" or asset.size != (sw, sh) or asset.mode != mode:
                    raise NormalizerError(f"Package {field} {tag} must be a source-aligned grayscale PNG.")
        visible = layer.get("visible")
        if visible is not None and not isinstance(visible, bool):
            raise NormalizerError(f"Package layer {tag} visible must be boolean.")
        layer_group = layer.get("groupId")
        if layer_group is not None and (not isinstance(layer_group, str) or layer_group not in group_ids):
            raise NormalizerError(f"Package layer {tag} groupId is invalid.")
        opacity = layer.get("opacity")
        if opacity is not None and (
            not isinstance(opacity, (int, float)) or isinstance(opacity, bool) or not math.isfinite(float(opacity)) or not 0 <= float(opacity) <= 1
        ):
            raise NormalizerError(f"Package layer {tag} opacity is invalid.")
    composite = manifest.get("composite")
    if composite is not None:
        if not isinstance(composite, str):
            raise NormalizerError("Package composite path is invalid.")
        composite_path = safe_join(package_dir, composite)
        referenced.add(composite)
        if not composite_path.is_file():
            raise NormalizerError("Package composite file is missing.")
        with Image.open(composite_path) as comp:
            if comp.format != "PNG" or comp.size != (sw, sh) or comp.mode != "RGBA":
                raise NormalizerError("Package composite must be a source-aligned RGBA PNG.")
    for path in package_dir.rglob("*"):
        if path.is_file():
            rel = path.relative_to(package_dir).as_posix()
            if rel not in referenced:
                raise NormalizerError(f"Package contains an unreferenced file: {rel}")
    return manifest
