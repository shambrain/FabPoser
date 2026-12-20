"""Normalize actual pinned See-through PSD outputs into a source-aligned package.

Verified against upstream commit fc4440db7c076518e313f378e28b1504e9886a95:
  inference/scripts/inference_psd_quantized.py -> further_extr(saved) ->
  common/utils/inference_utils.py::further_extr / dump_parts_psd

With ``--save_to_psd`` upstream writes, for source stem ``<stem>`` under
``--save_dir``:
  <save_dir>/<stem>.psd         # RGBA pixel layers in bottom-to-top PSD order
  <save_dir>/<stem>_depth.psd   # matching grayscale depth layers
  <save_dir>/<stem>.psd.json    # parts metadata + frame_size [H, W]
PSD canvas and ``frame_size`` are the square inference resolution. Layers are
cropped rectangles positioned at (left, top); this normalizer validates those
rectangles, extracts each layer onto a full square canvas, then applies the
recorded inverse of upstream ``center_square_pad_resize`` to reach source pixels.

``psd-tools==1.14.2`` (pinned upstream) iterates layers background -> foreground
(bottom -> top), matching FabPoser's ascending ``order``. This real branch is not
executed on the blocked local host because psd-tools/torch/runtime/weights are
not installed; fixture/protocol tests cover the package/importer contracts.
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from package_normalizer import (
    MAX_LAYERS,
    PACKAGE_KIND,
    PACKAGE_SCHEMA_VERSION,
    PINNED_MODEL_REVISIONS,
    SAFE_TAG_RE,
    UPSTREAM_REPOSITORY,
    UPSTREAM_REVISION,
    NormalizerError,
    _align_to_source,
    _alignment,
    _write_png,
    _package_model_revisions,
    _require_pillow,
    _validate_source_dims,
    sha256_file,
    validate_normalized_package,
)

try:
    from PIL import Image
except Exception:  # pragma: no cover
    Image = None  # type: ignore[assignment]

# Friendly display names only; the original upstream tag is always preserved.
_FRIENDLY_NAMES = {
    "hairf": "Front hair",
    "hairb": "Back hair",
    "face": "Face",
    "head": "Head",
    "neck": "Neck",
    "neckwear": "Neckwear",
    "topwear": "Topwear",
    "handwear": "Handwear",
    "bottomwear": "Bottomwear",
    "legwear": "Legwear",
    "footwear": "Footwear",
    "tail": "Tail",
    "wings": "Wings",
    "objects": "Objects",
    "headwear": "Headwear",
    "eyes": "Eyes",
    "eyer": "Right eye",
    "eyel": "Left eye",
    "browr": "Right eyebrow",
    "browl": "Left eyebrow",
    "eyewhite": "Eye white",
    "irides": "Irides",
    "eyelash": "Eyelash",
    "eyebrow": "Eyebrow",
    "eyewear": "Eyewear",
    "ears": "Ears",
    "earwear": "Earwear",
    "nose": "Nose",
    "mouth": "Mouth",
}


def _friendly_name(tag: str, parts: dict[str, Any]) -> str:
    known = parts.get(tag)
    if isinstance(known, dict) and isinstance(known.get("displayName"), str) and known["displayName"].strip():
        return known["displayName"].strip()[:80]
    return _FRIENDLY_NAMES.get(tag, tag.replace("-", " ").replace("_", " ").title())[:80]


def _collect_pixel_layers(container: Any, parent_group_id: str | None, groups: list[dict[str, Any]], label: str) -> list[tuple[Any, str | None]]:
    """Recursively collect pixel layers bottom->top while validating groups/kinds.

    No layer is silently dropped: unsupported kinds, empty pixel layers, empty
    groups and duplicate/nested naming issues raise explicit NormalizerError.
    """
    collected: list[tuple[Any, str | None]] = []
    for layer in container:
        name = str(getattr(layer, "name", "")).strip()
        kind = str(getattr(layer, "kind", "pixel"))
        if kind == "group":
            clean_name = "".join(ch for ch in name if ch >= " ").strip()[:80]
            if not clean_name:
                raise NormalizerError(f"{label} contains a group without a name.")
            group_id = f"psd-group-{len(groups) + 1}"
            group: dict[str, Any] = {"id": group_id, "name": clean_name, "visible": getattr(layer, "visible", True) is not False}
            if parent_group_id is not None:
                group["parentId"] = parent_group_id
            opacity_raw = getattr(layer, "opacity", 255)
            if isinstance(opacity_raw, int) and 0 <= opacity_raw <= 255 and opacity_raw != 255:
                group["opacity"] = round(opacity_raw / 255.0, 4)
            groups.append(group)
            children = _collect_pixel_layers(layer, group_id, groups, label)
            if not children:
                raise NormalizerError(f"{label} group {clean_name!r} is empty; refusing to silently drop it.")
            collected.extend(children)
            continue
        if kind != "pixel":
            raise NormalizerError(f"{label} contains unsupported non-pixel layer kind {kind!r} named {name!r}; refusing to silently drop it.")
        collected.append((layer, parent_group_id))
    return collected


def _depth_layer_map(container: Any, label: str) -> dict[str, Any]:
    out: dict[str, Any] = {}

    def walk(node: Any) -> None:
        for layer in node:
            kind = str(getattr(layer, "kind", "pixel"))
            if kind == "group":
                walk(layer)
                continue
            if kind != "pixel":
                raise NormalizerError(f"{label} contains unsupported layer kind {kind!r}; refusing to silently drop it.")
            tag = str(getattr(layer, "name", "")).strip().lower()
            if not tag:
                raise NormalizerError(f"{label} contains a layer without a tag name.")
            if not SAFE_TAG_RE.match(tag):
                raise NormalizerError(f"{label} contains an invalid layer tag: {tag!r}")
            if tag in out:
                raise NormalizerError(f"{label} contains duplicate layer tag: {tag}")
            out[tag] = layer

    walk(container)
    return out


def _layer_canvas_image(layer: Any, canvas_size: tuple[int, int]) -> "Image.Image":
    """Extract a positioned PSD pixel layer onto a full RGBA canvas with bounds checks."""
    _require_pillow()
    width, height = canvas_size
    name = str(getattr(layer, "name", "?"))
    try:
        layer_img = layer.topil()
    except Exception as exc:  # noqa: BLE001
        raise NormalizerError(f"Could not decode PSD layer {name!r}: {exc}") from exc
    if layer_img is None:
        raise NormalizerError(f"PSD layer {name!r} has no pixel data (unexpected non-pixel layer).")
    left = int(getattr(layer, "left", 0) or 0)
    top = int(getattr(layer, "top", 0) or 0)
    lw, lh = layer_img.size
    if lw < 1 or lh < 1 or left < 0 or top < 0 or left + lw > width or top + lh > height:
        raise NormalizerError(
            f"PSD layer {name!r} bounds ({left},{top},{lw}x{lh}) fall outside the {width}x{height} inference canvas."
        )
    rgba = layer_img.convert("RGBA")
    canvas = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    canvas.alpha_composite(rgba, (left, top))
    return canvas


def normalize_psd_output(
    *,
    psd_path: Path,
    psd_json_path: Path,
    source_path: Path,
    package_dir: Path,
    job_id: str,
    request: dict[str, Any],
) -> dict[str, Any]:
    """Extract real PSD layers/depth into a source-aligned normalized package."""
    _require_pillow()
    try:
        from psd_tools import PSDImage
    except Exception as exc:  # noqa: BLE001
        raise NormalizerError("psd-tools==1.14.2 is required to extract real upstream PSD outputs.") from exc
    if package_dir.exists():
        raise NormalizerError(f"Package directory already exists; refusing to overwrite: {package_dir}")
    if psd_json_path.stat().st_size > 4 * 1024 * 1024:
        raise NormalizerError("Upstream PSD JSON exceeds the 4 MB metadata limit.")
    meta = json.loads(psd_json_path.read_text(encoding="utf-8"))
    if not isinstance(meta, dict):
        raise NormalizerError("Upstream PSD JSON must be an object.")
    parts = meta.get("parts")
    if not isinstance(parts, dict):
        raise NormalizerError("Upstream PSD JSON is missing parts metadata.")
    frame_size = meta.get("frame_size")
    if not isinstance(frame_size, list) or len(frame_size) != 2:
        raise NormalizerError("Upstream PSD JSON is missing frame_size.")
    try:
        fh, fw = int(frame_size[0]), int(frame_size[1])
    except Exception as exc:  # noqa: BLE001
        raise NormalizerError("Upstream PSD JSON frame_size is invalid.") from exc
    if fw != fh or fw < 64 or fw > 8192:
        raise NormalizerError("Upstream PSD frame_size must be a square inference canvas.")
    options = request["options"]
    max_layers = int(options.get("maxLayers", MAX_LAYERS))
    if max_layers < 1 or max_layers > MAX_LAYERS:
        raise NormalizerError("Requested maxLayers is outside 1..23.")
    if fw != int(options["resolution"]):
        raise NormalizerError(
            f"Upstream PSD canvas {fw} does not match requested inference resolution {options['resolution']}."
        )
    inference_canvas = fw
    quantization = options["quantization"]
    model_revisions = _package_model_revisions(quantization)
    with Image.open(source_path) as source_file:
        source_rgba = source_file.convert("RGBA")
    sw, sh = source_rgba.size
    _validate_source_dims(sw, sh)
    alignment = _alignment(sw, sh, inference_canvas)
    depth_psd_path = psd_path.with_name(psd_path.stem + "_depth.psd")
    if not depth_psd_path.is_file():
        raise NormalizerError("Upstream depth PSD is missing: expected <stem>_depth.psd next to the layer PSD.")
    psd = PSDImage.open(psd_path)
    depth_psd = PSDImage.open(depth_psd_path)
    if tuple(psd.size) != (fw, fh):
        raise NormalizerError(f"Upstream PSD canvas {tuple(psd.size)} does not match recorded frame_size ({fw}, {fh}).")
    if tuple(depth_psd.size) != (fw, fh):
        raise NormalizerError(f"Upstream depth PSD canvas {tuple(depth_psd.size)} does not match recorded frame_size ({fw}, {fh}).")
    depth_layers = _depth_layer_map(depth_psd, "Upstream depth PSD")
    package_dir.mkdir(parents=True)
    try:
        (package_dir / "layers").mkdir(parents=True, exist_ok=True)
        layer_tags: set[str] = set()
        manifest_layers: list[dict[str, Any]] = []
        psd_groups: list[dict[str, Any]] = []
        ordered_layers = _collect_pixel_layers(psd, None, psd_groups, "Upstream PSD")
        if not ordered_layers:
            raise NormalizerError("Upstream PSD contains no pixel layers.")
        order_index = 0
        aligned_for_composite: list[tuple["Image.Image", bool, float]] = []
        for psd_layer, parent_group_id in ordered_layers:
            tag = str(getattr(psd_layer, "name", "")).strip().lower()
            if not tag:
                raise NormalizerError("Upstream PSD contains a layer without a semantic tag name.")
            if not SAFE_TAG_RE.match(tag):
                raise NormalizerError(f"Upstream PSD contains an invalid semantic tag: {tag!r}")
            if tag in layer_tags:
                raise NormalizerError(f"Upstream PSD contains duplicate semantic layer tag: {tag}")
            layer_tags.add(tag)
            if order_index >= max_layers:
                raise NormalizerError(f"Upstream PSD exceeds the requested {max_layers}-layer package limit.")
            full = _layer_canvas_image(psd_layer, (fw, fh))
            aligned = _align_to_source(full, sw, sh, inference_canvas, mode="RGBA")
            if aligned.getchannel("A").getbbox() is None:
                raise NormalizerError(f"Upstream PSD layer {tag!r} is fully transparent/empty; refusing to silently drop it.")
            rgba_rel = f"layers/{order_index:02d}-{tag.replace(' ', '-')}.png"
            _write_png(aligned, package_dir / rgba_rel)
            entry: dict[str, Any] = {
                "tag": tag,
                "displayName": _friendly_name(tag, parts),
                "order": order_index,
                "rgba": rgba_rel,
                "rgbaSha256": sha256_file(package_dir / rgba_rel),
            }
            if parent_group_id is not None:
                entry["groupId"] = parent_group_id
            if getattr(psd_layer, "visible", True) is False:
                entry["visible"] = False
            opacity_raw = getattr(psd_layer, "opacity", 255)
            opacity_float = 1.0
            if isinstance(opacity_raw, int) and 0 <= opacity_raw < 255:
                opacity_float = round(opacity_raw / 255.0, 4)
                entry["opacity"] = opacity_float
            if tag not in depth_layers:
                raise NormalizerError(f"Upstream depth PSD has no matching layer for tag {tag!r}.")
            depth_full = _layer_canvas_image(depth_layers[tag], (fw, fh)).convert("L")
            depth_aligned = _align_to_source(depth_full, sw, sh, inference_canvas, mode="L")
            depth_rel = f"layers/{order_index:02d}-{tag.replace(' ', '-')}-depth.png"
            _write_png(depth_aligned, package_dir / depth_rel)
            entry["depth"] = depth_rel
            entry["depthSha256"] = sha256_file(package_dir / depth_rel)
            manifest_layers.append(entry)
            aligned_for_composite.append((aligned, getattr(psd_layer, "visible", True) is not False, opacity_float))
            order_index += 1
        extra_depth = sorted(set(depth_layers) - layer_tags)
        if extra_depth:
            raise NormalizerError(f"Upstream depth PSD contains unmatched layer tag(s): {', '.join(extra_depth[:5])}")
        if not manifest_layers:
            raise NormalizerError("Upstream PSD contains no pixel layers.")
        # Composite normalized visible layers bottom->top (layer opacity applied) for review/validation.
        composite_img = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
        for aligned, visible, opacity_float in aligned_for_composite:
            if not visible or opacity_float <= 0:
                continue
            img = aligned if opacity_float >= 1 else aligned.copy()
            if opacity_float < 1:
                a = img.getchannel("A").point(lambda v: int(round(v * opacity_float)))
                img.putalpha(a)
            composite_img = Image.alpha_composite(composite_img, img)
        _write_png(composite_img, package_dir / "composite.png")
        stats = {
            "frameResolution": inference_canvas,
            "layerCount": len(manifest_layers),
            "groupCount": len(psd_groups),
            "quantization": quantization,
            "alignmentMethod": "inverse center_square_pad_resize via Pillow bilinear; source-aligned",
            "rawOutputHashes": {
                "psd": sha256_file(psd_path),
                "depthPsd": sha256_file(depth_psd_path),
                "psdJson": sha256_file(psd_json_path),
            },
        }
        manifest = {
            "schemaVersion": PACKAGE_SCHEMA_VERSION,
            "kind": PACKAGE_KIND,
            "source": {"width": sw, "height": sh, "sha256": sha256_file(source_path), "filename": source_path.name},
            "job": {"id": job_id},
            "upstream": {
                "repository": UPSTREAM_REPOSITORY,
                "revision": UPSTREAM_REVISION,
                "backend": str(options.get("backend", "local")),
                "quantization": quantization,
                "resolution": options["resolution"],
                "depthResolution": options["depthResolution"],
                "steps": options["steps"],
                "seed": options["seed"],
                "modelRevisions": model_revisions,
            },
            "frame": {"width": sw, "height": sh},
            "alignment": alignment,
            "layers": manifest_layers,
            "composite": "composite.png",
            "stats": stats,
        }
        if psd_groups:
            manifest["groups"] = psd_groups
        (package_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
        validate_normalized_package(
            package_dir,
            expected_source_sha=manifest["source"]["sha256"],
            expected_dimensions=(sw, sh),
        )
        return manifest
    except Exception:
        shutil.rmtree(package_dir, ignore_errors=True)
        raise
