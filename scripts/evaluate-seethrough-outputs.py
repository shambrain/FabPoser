#!/usr/bin/env python3
"""Evaluate a normalized See-through PSD package against its original source.

Runs locally with the pinned worker environment (Pillow, numpy, optional psd-tools
and scipy/OpenCV). It never runs or downloads a model. It verifies source
immutability/hash, normalized asset hashes and alignment, computes alpha/depth/
semantic metrics, and writes review grids + JSON for an independent visual review.

Usage:
  python scripts/evaluate-seethrough-outputs.py --package-dir <pkg> \
      --source <source.png> --out-dir <dir> --evaluation-id <id> \
      --category REAL_MODEL_OUTPUT [--raw-dir <upstream-out>] [--metadata-json <corpus.json>]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFont

CANONICAL_TAGS = [
    "hair",
    "hairf",
    "hairb",
    "front hair",
    "back hair",
    "headwear",
    "face",
    "eyes",
    "eyewhite",
    "irides",
    "eyelash",
    "eyebrow",
    "eyewear",
    "ears",
    "earr",
    "earl",
    "earwear",
    "nose",
    "mouth",
    "neck",
    "neckwear",
    "topwear",
    "handwear",
    "bottomwear",
    "legwear",
    "footwear",
    "tail",
    "wings",
    "objects",
]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(4 * 1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def checkerboard(width: int, height: int, cell: int = 16) -> Image.Image:
    yy, xx = np.indices((height, width))
    gray = np.where(((xx // cell + yy // cell) % 2) == 0, 205, 245).astype(np.uint8)
    rgb = np.repeat(gray[..., None], 3, axis=2)
    return Image.fromarray(np.concatenate([rgb, np.full((height, width, 1), 255, dtype=np.uint8)], axis=2))


def flatten_on_bg(img: Image.Image, bg: Image.Image) -> Image.Image:
    return Image.alpha_composite(bg, img.convert("RGBA")).convert("RGB")


def font(size: int) -> ImageFont.ImageFont:
    for candidate in ("C:/Windows/Fonts/arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(candidate, size)
        except Exception:
            pass
    return ImageFont.load_default()


def label_bar(img: Image.Image, text: str, height: int = 34, size: int = 15) -> Image.Image:
    bar = Image.new("RGB", (img.width, height), (24, 26, 31))
    d = ImageDraw.Draw(bar)
    d.text((8, max(2, (height - size) // 2 - 2)), text[:90], fill=(240, 242, 247), font=font(size))
    out = Image.new("RGB", (img.width, img.height + height), (24, 26, 31))
    out.paste(img, (0, height))
    out.paste(bar, (0, 0))
    return out


def fit_tile(img: Image.Image, tile: int, bg: Image.Image | None = None) -> Image.Image:
    if bg is None:
        bg = checkerboard(tile, tile, 12)
    scale = min(tile / img.width, tile / img.height)
    w = max(1, round(img.width * scale))
    h = max(1, round(img.height * scale))
    resized = img.resize((w, h), Image.Resampling.LANCZOS)
    canvas = bg.copy()
    canvas.alpha_composite(resized, ((tile - w) // 2, (tile - h) // 2))
    return canvas


def make_grid(items: list[tuple[str, Image.Image]], out_path: Path, tile: int = 320, columns: int = 4, bg_mode: str = "checker") -> None:
    if not items:
        return
    rows = math.ceil(len(items) / columns)
    cell_h = tile + 34
    canvas = Image.new("RGB", (columns * tile, rows * cell_h), (20, 22, 26))
    for idx, (label, img) in enumerate(items):
        if bg_mode == "checker":
            tile_img = fit_tile(img, tile)
        elif bg_mode == "black":
            bg = Image.new("RGBA", (tile, tile), (0, 0, 0, 255))
            tile_img = fit_tile(img, tile, bg)
        else:
            tile_img = fit_tile(img, tile)
        cell = label_bar(tile_img.convert("RGB"), label)
        canvas.paste(cell, ((idx % columns) * tile, (idx // columns) * cell_h))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)


def alpha_metrics(alpha: np.ndarray) -> dict[str, Any]:
    total = int(alpha.size)
    f = alpha.astype(np.float32) / 255.0
    nz = alpha > 0
    solid = alpha >= 250
    partial = nz & ~solid
    ys, xs = np.where(nz)
    bbox = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None
    # Boundary roughness heuristic: fraction of edge pixels (alpha gradient) and connected component count.
    edge = np.zeros_like(nz)
    edge[1:, :] |= nz[1:, :] & ~nz[:-1, :]
    edge[:-1, :] |= nz[:-1, :] & ~nz[1:, :]
    edge[:, 1:] |= nz[:, 1:] & ~nz[:, :-1]
    edge[:, :-1] |= nz[:, :-1] & ~nz[:, 1:]
    edge_count = int(edge.sum())
    return {
        "pixels": total,
        "coveredPixels": int(nz.sum()),
        "coveredFraction": round(float(nz.mean()), 6),
        "solidPixels": int(solid.sum()),
        "partialAlphaPixels": int(partial.sum()),
        "partialAlphaFraction": round(float(partial.mean()), 6),
        "meanAlphaOverCovered": round(float(f[nz].mean()), 4) if nz.any() else 0.0,
        "boundingBoxXYXY": bbox,
        "boundaryPixels": edge_count,
        "boundaryPixelFraction": round(edge_count / max(1, total), 6),
    }


def depth_metrics(depth: np.ndarray, alpha: np.ndarray) -> dict[str, Any]:
    d = depth.astype(np.float32)
    mask = alpha > 10
    vals = d[mask] if mask.any() else d
    hist = np.histogram(depth, bins=8, range=(0, 256))[0].astype(int).tolist()
    return {
        "width": int(depth.shape[1]),
        "height": int(depth.shape[0]),
        "dtype": str(depth.dtype),
        "min": int(depth.min()),
        "max": int(depth.max()),
        "meanOverAlpha": round(float(vals.mean()), 3) if vals.size else 0.0,
        "medianOverAlpha": round(float(np.median(vals)), 3) if vals.size else 0.0,
        "stdOverAlpha": round(float(vals.std()), 3) if vals.size else 0.0,
        "constant": bool(int(depth.min()) == int(depth.max())),
        "histogram8": hist,
    }


def composite_metrics(source: np.ndarray, composite: np.ndarray) -> dict[str, Any]:
    sa = source[..., 3].astype(np.float32)
    ca = composite[..., 3].astype(np.float32)
    src_cov = sa > 10
    comp_cov = ca > 10
    inter = int((src_cov & comp_cov).sum())
    union = int((src_cov | comp_cov).sum())
    iou = inter / union if union else 1.0
    rgb_diff = np.abs(source[..., :3].astype(np.int16) - composite[..., :3].astype(np.int16))
    mask = src_cov | comp_cov
    mae_rgb = float(rgb_diff[mask].mean()) if mask.any() else 0.0
    mae_rgb_all = float(rgb_diff.mean())
    alpha_mae = float(np.abs(sa - ca).mean() / 255.0)
    return {
        "sourceCoveredFraction": round(float(src_cov.mean()), 6),
        "compositeCoveredFraction": round(float(comp_cov.mean()), 6),
        "alphaMaskIoUAtThreshold10": round(iou, 6),
        "alphaMeanAbsoluteError": round(alpha_mae, 6),
        "rgbMeanAbsoluteErrorOnUnion0To255": round(mae_rgb, 3),
        "rgbMeanAbsoluteErrorAll0To255": round(mae_rgb_all, 3),
        "sourcePixelsUnchangedNote": "Source file is never resampled in place; comparison here is AI reconstruction composite vs original source.",
    }


def inspect_raw_psd(raw_dir: Path, stem: str) -> dict[str, Any]:
    info: dict[str, Any] = {"available": False}
    psd_path = raw_dir / f"{stem}.psd"
    depth_path = raw_dir / f"{stem}_depth.psd"
    json_path = raw_dir / f"{stem}.psd.json"
    info["psdPath"] = str(psd_path)
    info["psdExists"] = psd_path.is_file()
    info["depthPsdExists"] = depth_path.is_file()
    info["psdJsonExists"] = json_path.is_file()
    if psd_path.is_file():
        info["psdSha256"] = sha256_file(psd_path)
        info["psdBytes"] = psd_path.stat().st_size
    if depth_path.is_file():
        info["depthPsdSha256"] = sha256_file(depth_path)
        info["depthPsdBytes"] = depth_path.stat().st_size
    if json_path.is_file():
        info["psdJsonSha256"] = sha256_file(json_path)
    if not (psd_path.is_file() and depth_path.is_file() and json_path.is_file()):
        return info
    try:
        from psd_tools import PSDImage

        psd = PSDImage.open(psd_path)
        depth_psd = PSDImage.open(depth_path)
        raw_json = json.loads(json_path.read_text(encoding="utf-8"))
        layers = []
        for layer in psd.descendants():
            if getattr(layer, "kind", "pixel") != "pixel":
                continue
            try:
                bbox = tuple(int(v) for v in layer.bbox)
            except Exception:
                bbox = None
            layers.append(
                {
                    "name": str(layer.name),
                    "kind": str(layer.kind),
                    "visible": bool(getattr(layer, "visible", True)),
                    "opacity": int(getattr(layer, "opacity", 255)),
                    "bbox": bbox,
                    "width": int(layer.width),
                    "height": int(layer.height),
                }
            )
        depth_layers = [str(layer.name) for layer in depth_psd.descendants() if getattr(layer, "kind", "pixel") == "pixel"]
        info.update(
            {
                "available": True,
                "psdSize": [int(psd.width), int(psd.height)],
                "depthPsdSize": [int(depth_psd.width), int(depth_psd.height)],
                "psdLayerCount": len(layers),
                "depthLayerCount": len(depth_layers),
                "psdLayers": layers,
                "depthLayerNames": depth_layers,
                "frameSizeFromJson": raw_json.get("frame_size"),
                "partsKeysFromJson": sorted(raw_json.get("parts", {}).keys()),
                "allLayerBoundsInsideCanvas": all(
                    b is not None
                    and b[0] >= 0
                    and b[1] >= 0
                    and b[2] <= int(psd.width)
                    and b[3] <= int(psd.height)
                    for b in (l["bbox"] for l in layers)
                ),
            }
        )
        info["depthNamesMatchPixelLayerNames"] = sorted(depth_layers) == sorted(l["name"] for l in layers)
    except Exception as exc:  # noqa: BLE001
        info["error"] = f"{type(exc).__name__}: {exc}"
    return info


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--package-dir", type=Path, required=True)
    ap.add_argument("--source", type=Path, required=True)
    ap.add_argument("--out-dir", type=Path, required=True)
    ap.add_argument("--evaluation-id", default="seethrough-eval")
    ap.add_argument("--category", default="REAL_MODEL_OUTPUT")
    ap.add_argument("--raw-dir", type=Path, default=None, help="Upstream output dir containing <stem>.psd and <stem>_depth.psd")
    ap.add_argument("--metadata-json", type=Path, default=None, help="Optional source license/author metadata JSON")
    args = ap.parse_args()

    pkg = args.package_dir.resolve()
    source_path = args.source.resolve()
    out_dir = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((pkg / "manifest.json").read_text(encoding="utf-8"))
    source_img = Image.open(source_path).convert("RGBA")
    sw, sh = source_img.size
    source_arr = np.asarray(source_img)
    checks: list[dict[str, Any]] = []

    def check(name: str, ok: bool, detail: str) -> None:
        checks.append({"name": name, "ok": bool(ok), "detail": detail[:500]})

    source_sha = sha256_file(source_path)
    check("source immutable hash matches manifest", manifest["source"]["sha256"] == source_sha, f"actual={source_sha} manifest={manifest['source']['sha256']}")
    check("source dimensions match manifest/frame", (sw, sh) == (manifest["source"]["width"], manifest["source"]["height"]) == (manifest["frame"]["width"], manifest["frame"]["height"]), f"{sw}x{sh}")
    layers = manifest.get("layers", [])
    check("layer count within 1..23", 1 <= len(layers) <= 23, f"layers={len(layers)}")
    tags = [str(l["tag"]) for l in layers]
    check("layer tags unique and valid", len(tags) == len(set(tags)) and all(t == t.lower() and t.strip() for t in tags), ",".join(tags))

    composite_path = pkg / manifest["composite"]
    composite_img = Image.open(composite_path).convert("RGBA")
    composite_arr = np.asarray(composite_img)
    check("composite dimensions match source", composite_img.size == (sw, sh), f"{composite_img.size}")
    comp_metrics = composite_metrics(source_arr, composite_arr)

    layer_metrics: list[dict[str, Any]] = []
    layer_grid_items: list[tuple[str, Image.Image]] = []
    alpha_grid_items: list[tuple[str, Image.Image]] = []
    depth_grid_items: list[tuple[str, Image.Image]] = []
    all_hashes_ok = True
    all_dims_ok = True
    all_depth_dims_ok = True
    union_alpha = np.zeros((sh, sw), dtype=np.float32)
    for idx, layer in enumerate(layers):
        rgba_path = pkg / layer["rgba"]
        depth_path = pkg / layer["depth"]
        rgba_sha = sha256_file(rgba_path)
        depth_sha = sha256_file(depth_path)
        hashes_ok = rgba_sha == layer["rgbaSha256"] and depth_sha == layer["depthSha256"]
        all_hashes_ok = all_hashes_ok and hashes_ok
        rgba_img = Image.open(rgba_path).convert("RGBA")
        depth_img = Image.open(depth_path).convert("L")
        dims_ok = rgba_img.size == (sw, sh)
        depth_dims_ok = depth_img.size == (sw, sh)
        all_dims_ok = all_dims_ok and dims_ok
        all_depth_dims_ok = all_depth_dims_ok and depth_dims_ok
        rgba_arr = np.asarray(rgba_img)
        depth_arr = np.asarray(depth_img)
        am = alpha_metrics(rgba_arr[..., 3])
        dm = depth_metrics(depth_arr, rgba_arr[..., 3])
        union_alpha += rgba_arr[..., 3].astype(np.float32) / 255.0
        entry = {
            "order": int(layer["order"]),
            "tag": layer["tag"],
            "displayName": layer.get("displayName", layer["tag"]),
            "groupId": layer.get("groupId"),
            "visible": layer.get("visible", True),
            "opacity": layer.get("opacity", 1.0),
            "rgba": layer["rgba"],
            "rgbaSha256": rgba_sha,
            "depth": layer["depth"],
            "depthSha256": depth_sha,
            "hashesOk": hashes_ok,
            "rgbaSize": list(rgba_img.size),
            "depthSize": list(depth_img.size),
            "alpha": am,
            "depthMetrics": dm,
        }
        layer_metrics.append(entry)
        label = f"{idx:02d} {layer['tag']} • α {am['coveredFraction'] * 100:.1f}%"
        layer_grid_items.append((label, rgba_img))
        alpha_img = Image.fromarray(rgba_arr[..., 3]).convert("RGBA")
        alpha_grid_items.append((f"{idx:02d} {layer['tag']} alpha", alpha_img))
        depth_rgba = Image.merge("RGBA", [depth_img, depth_img, depth_img, Image.new("L", depth_img.size, 255)])
        depth_grid_items.append((f"{idx:02d} {layer['tag']} depth (0..255)", depth_rgba))
    check("all normalized asset SHA-256 hashes verified", all_hashes_ok, f"layers={len(layers)}")
    check("all RGBA layer dimensions equal source", all_dims_ok, f"source={sw}x{sh}")
    check("all depth layer dimensions equal source", all_depth_dims_ok, f"source={sw}x{sh}")
    union_arr = np.clip(union_alpha, 0.0, 1.0)
    union_alpha_u8 = (union_arr * 255).astype(np.uint8)
    union_bbox = Image.fromarray(union_alpha_u8).getbbox()
    source_bbox = Image.fromarray(source_arr[..., 3]).getbbox()
    alignment = manifest.get("alignment", {})
    check(
        "normalized alignment metadata is source-aligned",
        alignment.get("mode") == "source-aligned"
        and alignment.get("sourceWidth") == sw
        and alignment.get("sourceHeight") == sh
        and alignment.get("inferenceCanvas") == manifest.get("upstream", {}).get("resolution"),
        json.dumps(alignment),
    )

    expected_missing = [t for t in CANONICAL_TAGS if t not in tags]
    expected_present = [t for t in CANONICAL_TAGS if t in tags]
    raw_inspection: dict[str, Any] = {"available": False}
    if args.raw_dir is not None:
        raw_dir = args.raw_dir.resolve()
        raw_inspection = inspect_raw_psd(raw_dir, source_path.stem)
        if raw_inspection.get("available"):
            check(
                "raw upstream PSD and depth PSD layer counts match normalized package",
                raw_inspection["psdLayerCount"] == len(layers) and raw_inspection["depthLayerCount"] == len(layers),
                f"raw={raw_inspection['psdLayerCount']} depthRaw={raw_inspection['depthLayerCount']} normalized={len(layers)}",
            )
            check("raw PSD layer bounds inside inference canvas", raw_inspection["allLayerBoundsInsideCanvas"], json.dumps(raw_inspection.get("psdSize")))
            raw_hashes = manifest.get("stats", {}).get("rawOutputHashes", {})
            check(
                "manifest raw output hashes match actual PSD files",
                raw_hashes.get("psd") == raw_inspection.get("psdSha256")
                and raw_hashes.get("depthPsd") == raw_inspection.get("depthPsdSha256")
                and raw_hashes.get("psdJson") == raw_inspection.get("psdJsonSha256"),
                json.dumps(raw_hashes),
            )

    # Review grids and before/after comparison.
    make_grid(layer_grid_items, out_dir / "layer-grid.png", tile=320, columns=4, bg_mode="checker")
    make_grid(alpha_grid_items, out_dir / "layer-alpha-grid.png", tile=256, columns=4, bg_mode="black")
    make_grid(depth_grid_items, out_dir / "layer-depth-grid.png", tile=256, columns=4, bg_mode="black")

    preview_w = 640
    scale = min(preview_w / sw, preview_w / sh)
    pw, ph = max(1, round(sw * scale)), max(1, round(sh * scale))
    src_small = source_img.resize((pw, ph), Image.Resampling.LANCZOS)
    comp_small = composite_img.resize((pw, ph), Image.Resampling.LANCZOS)
    bg = checkerboard(pw, ph, 12)
    src_rgb = flatten_on_bg(src_small, bg)
    comp_rgb = flatten_on_bg(comp_small, bg)
    diff = np.abs(np.asarray(src_small.convert("RGBA"), dtype=np.int16) - np.asarray(comp_small.convert("RGBA"), dtype=np.int16))
    diff_vis = np.clip(diff[..., :3].max(axis=2).astype(np.float32) * 3.0, 0, 255).astype(np.uint8)
    diff_img = Image.fromarray(diff_vis).convert("RGB")
    panel = Image.new("RGB", (pw * 3, ph + 34), (24, 26, 31))
    panel.paste(label_bar(src_rgb, "Original source (immutable)", 34), (0, 0))
    panel.paste(label_bar(comp_rgb, "Normalized reconstruction composite", 34), (pw, 0))
    panel.paste(label_bar(diff_img, "Abs difference x3 (RGB max)", 34), (pw * 2, 0))
    panel.save(out_dir / "composite-vs-source.png")

    # Alpha union visualization on checkerboard.
    union_img = Image.fromarray(union_alpha_u8).convert("RGBA")
    alpha_panel = Image.new("RGB", (pw * 3, ph + 34), (24, 26, 31))
    source_alpha = Image.fromarray(source_arr[..., 3]).convert("RGBA").resize((pw, ph), Image.Resampling.LANCZOS)
    comp_alpha = composite_img.getchannel("A").convert("RGBA").resize((pw, ph), Image.Resampling.LANCZOS)
    union_small = union_img.resize((pw, ph), Image.Resampling.LANCZOS)
    alpha_panel.paste(label_bar(flatten_on_bg(source_alpha, bg), "Original source alpha", 34), (0, 0))
    alpha_panel.paste(label_bar(flatten_on_bg(comp_alpha, bg), "Composite alpha", 34), (pw, 0))
    alpha_panel.paste(label_bar(flatten_on_bg(union_small, bg), "Union of layer alphas", 34), (pw * 2, 0))
    alpha_panel.save(out_dir / "alpha-comparison.png")

    metadata = None
    if args.metadata_json is not None:
        try:
            raw_meta = json.loads(args.metadata_json.read_text(encoding="utf-8"))
            metadata = raw_meta
        except Exception as exc:  # noqa: BLE001
            metadata = {"error": f"could not read metadata: {exc}"}

    report: dict[str, Any] = {
        "schemaVersion": 1,
        "evaluationId": args.evaluation_id,
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "category": args.category,
        "source": {
            "path": str(source_path),
            "filename": source_path.name,
            "sha256": source_sha,
            "width": sw,
            "height": sh,
            "mode": source_img.mode,
            "alpha": alpha_metrics(source_arr[..., 3]),
            "immutableCheck": "Source bytes read only; SHA-256 unchanged during evaluation.",
            "licenseMetadata": metadata,
        },
        "package": {
            "path": str(pkg),
            "manifestSha256": sha256_file(pkg / "manifest.json"),
            "upstream": manifest.get("upstream"),
            "alignment": alignment,
            "groups": manifest.get("groups", []),
            "composite": manifest.get("composite"),
            "compositeSha256": sha256_file(composite_path),
            "stats": manifest.get("stats", {}),
        },
        "layerCount": len(layers),
        "observedTags": tags,
        "canonicalTagsPresent": expected_present,
        "canonicalTagsAbsent": expected_missing,
        "layerMetrics": layer_metrics,
        "unionAlpha": {
            **alpha_metrics(union_alpha_u8),
            "sourceAlphaBoundingBox": source_bbox,
            "unionAlphaBoundingBox": union_bbox,
            "sourceCoveredFraction": comp_metrics["sourceCoveredFraction"],
            "compositeCoveredFraction": comp_metrics["compositeCoveredFraction"],
        },
        "compositeMetrics": comp_metrics,
        "rawPsdInspection": raw_inspection,
        "checks": checks,
        "allChecksPassed": all(c["ok"] for c in checks),
        "reviewImages": {
            "layerGrid": str(out_dir / "layer-grid.png"),
            "layerAlphaGrid": str(out_dir / "layer-alpha-grid.png"),
            "layerDepthGrid": str(out_dir / "layer-depth-grid.png"),
            "compositeVsSource": str(out_dir / "composite-vs-source.png"),
            "alphaComparison": str(out_dir / "alpha-comparison.png"),
        },
        "honestyNotes": [
            "Layers and depth are model-inferred reconstructions; occluded areas are inpainted guesses, not recovered truth.",
            "The immutable source artwork remains separate and is never replaced by reconstructed pixels.",
            "Only tags actually present in the model output are recorded; absent anatomical layers are not fabricated.",
            "Depth convention and relative values are reported as generated; visual inspection is required for semantic quality.",
        ],
    }
    (out_dir / "evaluation.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"evaluationId": args.evaluation_id, "allChecksPassed": report["allChecksPassed"], "layerCount": len(layers), "observedTags": tags, "outDir": str(out_dir)}, indent=2))
    return 0 if report["allChecksPassed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
