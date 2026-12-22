#!/usr/bin/env python3
"""v0.8.1 complete-corpus reconstruction evaluator.

Evaluates every completed baseline run in the v0.8.1 corpus run manifest with
fixed, documented thresholds. It never overwrites v0.7/v0.8 evaluation files;
per-run metrics are written to eval-v081.json and the corpus aggregation to
docs/evidence/v081-evaluation-results.json / v081-quality-scorecard.md.

Reference-mask provenance:
- Transparent PNG sources: the artist-authored source alpha channel is used as
  an authored reference foreground mask (threshold 128). It is independent of
  the model but is NOT described as a manually painted pixel-perfect mask.
- Opaque sources: no reference foreground mask exists; IoU/precision/recall are
  reported as unavailable rather than substituting an estimated mask.

All metrics are deterministic image measurements. Agent qualitative visual review
(not an independent human panel) is stored separately in
docs/evidence/v081-qualitative-visual-review.json and merged by id.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
CORPUS_PATH = ROOT / "docs" / "evidence" / "v080-evaluation-corpus.json"
RUN_MANIFEST = ROOT / "tests" / "e2e-output" / "real-inference" / "corpus-v081-run-manifest.json"
OUT_ROOT = ROOT / "tests" / "e2e-output" / "real-inference"
EVIDENCE = ROOT / "docs" / "evidence"
QUALITATIVE_REVIEW_PATH = EVIDENCE / "v081-qualitative-visual-review.json"
TEMP = Path(os.environ.get("TEMP", ""))

THRESHOLD = 128
ALPHA_IOU_THRESHOLD = 10 / 255.0
BOUNDARY_TOLERANCES = (1, 2, 4)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def source_path_for(entry: dict[str, Any]) -> Path:
    for base in (TEMP / "opencode" / "benchmark-corpus-v080", TEMP / "opencode" / "artwork"):
        candidate = base / entry["filename"]
        if candidate.is_file():
            return candidate
    raise FileNotFoundError(entry["filename"])


def load_rgba(path: Path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGBA"))


def boundary_mask(mask: np.ndarray) -> np.ndarray:
    eroded = ndimage.binary_erosion(mask, structure=np.ones((3, 3), dtype=bool), border_value=0)
    return mask & ~eroded


def dilate(mask: np.ndarray, iterations: int) -> np.ndarray:
    return ndimage.binary_dilation(mask, structure=np.ones((3, 3), dtype=bool), iterations=iterations)


def connected_components_stats(mask: np.ndarray) -> dict[str, Any]:
    total = int(mask.sum())
    if total == 0:
        return {
            "componentCount": 0,
            "largestComponentFraction": 0.0,
            "smallComponentCount": 0,
            "smallComponentAreaFraction": 0.0,
            "smallComponentDefinition": "components < 0.2% of foreground pixels (and < 2000 px) flagged as small; observation only",
        }
    labels, count = ndimage.label(mask, structure=np.ones((3, 3), dtype=int))
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    ordered = np.sort(sizes)[::-1]
    small_limit = min(2000, max(1, int(total * 0.002)))
    small_count = int(((sizes > 0) & (sizes < small_limit)).sum())
    small_area = int(sizes[(sizes > 0) & (sizes < small_limit)].sum())
    return {
        "componentCount": int(count),
        "largestComponentFraction": round(float(ordered[0]) / total, 6),
        "smallComponentCount": small_count,
        "smallComponentAreaFraction": round(small_area / total, 6),
        "smallComponentDefinition": "components < 0.2% of foreground pixels (and < 2000 px) flagged as small; observation only",
    }


def rgb_mae(a: np.ndarray, b: np.ndarray, mask: np.ndarray | None = None) -> float:
    diff = np.abs(a[:, :, :3].astype(np.float64) - b[:, :, :3].astype(np.float64))
    if mask is not None:
        if not mask.any():
            return 0.0
        diff = diff[mask]
    return round(float(diff.mean()), 3)


def evaluate_mask_metrics(src: np.ndarray, composite: np.ndarray, transparent: bool) -> dict[str, Any]:
    src_a = src[:, :, 3].astype(np.float64) / 255.0
    pred_a = composite[:, :, 3].astype(np.float64) / 255.0
    if not transparent:
        return {
            "available": False,
            "reason": "Opaque source has no authored/reference foreground mask; no estimated mask is substituted as ground truth.",
        }
    ref = src[:, :, 3] >= THRESHOLD
    pred = composite[:, :, 3] >= THRESHOLD
    tp = int((ref & pred).sum())
    fp = int((~ref & pred).sum())
    fn = int((ref & ~pred).sum())
    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    iou = tp / max(1, tp + fp + fn)
    rb = boundary_mask(ref)
    pb = boundary_mask(pred)
    boundary: dict[str, Any] = {}
    for tol in BOUNDARY_TOLERANCES:
        rb_d = dilate(rb, tol)
        pb_d = dilate(pb, tol)
        bp = float((pb & rb_d).sum() / max(1, pb.sum()))
        br = float((rb & pb_d).sum() / max(1, rb.sum()))
        boundary[f"precisionAt{tol}px"] = round(bp, 6)
        boundary[f"recallAt{tol}px"] = round(br, 6)
        boundary[f"f1At{tol}px"] = round(2 * bp * br / max(1e-9, bp + br), 6)
    # Thin-structure proxy: reference pixels within 2 px of the reference boundary.
    dist_in = ndimage.distance_transform_edt(ref)
    thin_ref = ref & (dist_in <= 2.0)
    thin_recall = float((thin_ref & pred).sum() / max(1, thin_ref.sum()))
    # Background contamination split: near-boundary halo vs far background.
    ref_bg = ~ref
    near_bg = ref_bg & dilate(rb, 2)
    far_bg = ref_bg & ~dilate(rb, 4)
    comp_stats = connected_components_stats(pred)
    ref_stats = connected_components_stats(ref)
    return {
        "available": True,
        "referenceMaskProvenance": "artist-authored source alpha channel (transparent PNG), threshold 128; independent of the model, not a manually painted pixel-perfect mask",
        "threshold": THRESHOLD,
        "foregroundPrecision": round(precision, 6),
        "foregroundRecall": round(recall, 6),
        "foregroundIoU": round(iou, 6),
        "boundary": boundary,
        "thinStructureRecallAtWithin2pxOfReferenceEdge": round(thin_recall, 6),
        "thinReferencePixelFraction": round(float(thin_ref.sum() / max(1, ref.sum())), 6),
        "backgroundContaminationFractionOfPredicted": round(fp / max(1, tp + fp), 6),
        "missingForegroundFractionOfReference": round(fn / max(1, tp + fn), 6),
        "haloMeanAlphaInReferenceBackgroundWithin2pxOfBoundary": round(float(pred_a[near_bg].mean()) if near_bg.any() else 0.0, 6),
        "backgroundMeanAlphaInFarReferenceBackground": round(float(pred_a[far_bg].mean()) if far_bg.any() else 0.0, 6),
        "predictedConnectedComponents": comp_stats,
        "referenceConnectedComponents": ref_stats,
    }


def evaluate_composite(src: np.ndarray, composite: np.ndarray, transparent: bool) -> dict[str, Any]:
    if composite.shape[:2] != src.shape[:2]:
        composite = np.asarray(Image.fromarray(composite).resize((src.shape[1], src.shape[0]), Image.Resampling.BILINEAR))
    src_a = src[:, :, 3].astype(np.float64) / 255.0
    pred_a = composite[:, :, 3].astype(np.float64) / 255.0
    union = (src_a > 0) | (pred_a > 0)
    both_alpha = (src_a > 0) & (pred_a > 0)
    # Alpha bands: edge/partial-alpha pixels vs opaque interior.
    edge = ((src_a > 0) & (src_a < 0.98)) | ((pred_a > 0) & (pred_a < 0.98))
    interior = (src_a >= 0.98) & (pred_a >= 0.98)
    metrics = {
        "compositeRgbMaeUnion0To255": rgb_mae(composite, src, union),
        "compositeRgbMaeAll0To255": rgb_mae(composite, src),
        "compositeRgbMaeBothAlphaNonZero0To255": rgb_mae(composite, src, both_alpha),
        "compositeRgbMaeEdgeBand0To255": rgb_mae(composite, src, edge),
        "compositeRgbMaeOpaqueInterior0To255": rgb_mae(composite, src, interior),
        "sourceForegroundFractionAt128": round(float((src[:, :, 3] >= THRESHOLD).mean()), 6),
        "compositeForegroundFractionAt128": round(float((composite[:, :, 3] >= THRESHOLD).mean()), 6),
        "alphaMae": round(float(np.abs(pred_a - src_a).mean()), 6),
        "alphaEdgeBandMae": round(float(np.abs(pred_a - src_a)[edge].mean()) if edge.any() else 0.0, 6),
        "alphaIouAtThreshold10": round(
            float(((pred_a > ALPHA_IOU_THRESHOLD) & (src_a > ALPHA_IOU_THRESHOLD)).sum() / max(1, ((pred_a > ALPHA_IOU_THRESHOLD) | (src_a > ALPHA_IOU_THRESHOLD)).sum())),
            6,
        ),
        "sourceTransparent": transparent,
        "sourceOpaqueFraction": round(float((src_a >= 0.98).mean()), 6),
        "compositeOpaqueFraction": round(float((pred_a >= 0.98).mean()), 6),
    }
    if not transparent:
        # Opaque sources should remain fully opaque unless content was dropped.
        metrics["opaqueSourceDroppedAlphaFraction"] = round(float((pred_a < 0.98).mean()), 6)
        metrics["opaqueSourceTransparentOrPartialFraction"] = round(float((pred_a < 0.98).mean()), 6)
    return metrics


def evaluate_layers(pkg: Path, manifest: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    layer_reports: list[dict[str, Any]] = []
    depth_medians: list[dict[str, Any]] = []
    integrity_ok = True
    integrity_issues: list[str] = []
    for meta in manifest["layers"]:
        rgba_path = pkg / meta["rgba"]
        depth_path = pkg / meta["depth"] if meta.get("depth") else None
        mask_path = pkg / meta["mask"] if meta.get("mask") else None
        rgba = load_rgba(rgba_path)
        depth = np.asarray(Image.open(depth_path).convert("L")) if depth_path and depth_path.is_file() else None
        for label, rel, expected in (
            ("rgba", meta.get("rgba"), meta.get("rgbaSha256")),
            ("depth", meta.get("depth"), meta.get("depthSha256")),
            ("mask", meta.get("mask"), meta.get("maskSha256")),
        ):
            if rel and expected:
                if not (pkg / rel).is_file():
                    integrity_ok = False
                    integrity_issues.append(f"missing {label}: {rel}")
                elif sha256_file(pkg / rel) != expected:
                    integrity_ok = False
                    integrity_issues.append(f"hash mismatch {label}: {rel}")
        a = rgba[:, :, 3]
        ys, xs = np.nonzero(a > 0)
        cov = float((a >= THRESHOLD).mean())
        bbox = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None
        med = float(np.median(depth[a >= THRESHOLD])) if depth is not None and (a >= THRESHOLD).any() else None
        if med is not None:
            depth_medians.append({"tag": meta["tag"], "order": meta["order"], "median": med})
        depth_report: dict[str, Any] = {
            "present": depth is not None,
            "medianOverAlpha": None if med is None else round(med, 3),
        }
        if depth is not None and (a >= THRESHOLD).any():
            vals = depth[a >= THRESHOLD].astype(np.float64)
            depth_report.update(
                {
                    "p05OverAlpha": round(float(np.percentile(vals, 5)), 3),
                    "p95OverAlpha": round(float(np.percentile(vals, 95)), 3),
                    "rangeOverAlpha": round(float(vals.max() - vals.min()), 3),
                    "constantOrNearConstant": bool(float(vals.max() - vals.min()) <= 2.0),
                    "meanAbsoluteHorizontalGradient": round(float(np.abs(np.diff(depth.astype(np.float64), axis=1))[a[:, 1:] >= THRESHOLD].mean()), 3),
                    "meanAbsoluteVerticalGradient": round(float(np.abs(np.diff(depth.astype(np.float64), axis=0))[a[1:, :] >= THRESHOLD].mean()), 3),
                }
            )
            grad = np.abs(np.diff(depth.astype(np.float64), axis=1))[a[:, 1:] >= THRESHOLD]
            depth_report["p95AbsoluteHorizontalGradient"] = round(float(np.percentile(grad, 95)), 3)
            depth_report["highDiscontinuityFlag"] = bool(float(np.percentile(grad, 95)) > 24.0)
        if depth is None:
            depth_report["missingDepthFlag"] = True
        elif not (a >= THRESHOLD).any():
            depth_report["noOpaquePixelsAt128"] = True
        layer_reports.append(
            {
                "order": meta["order"],
                "tag": meta["tag"],
                "displayName": meta.get("displayName"),
                "coverageAt128": round(cov, 6),
                "alphaNonZeroFraction": round(float((a > 0).mean()), 6),
                "boundingBoxXYXY": bbox,
                "depth": depth_report,
                "depthFilePresent": bool(meta.get("depth")),
            }
        )
    ordering: dict[str, Any] = {
        "medianDepthByLayer": [
            {"tag": x["tag"], "order": x["order"], "median": round(x["median"], 3)} for x in depth_medians
        ],
        "convention": "In the pinned upstream/package convention lower depth values are nearer/front and higher values farther/back; draw order 0 is bottom/back and increasing order is nearer/top.",
    }
    if len(depth_medians) >= 2:
        orders = np.array([x["order"] for x in depth_medians], dtype=np.float64)
        meds = np.array([x["median"] for x in depth_medians], dtype=np.float64)
        # Spearman rank correlation without external dependency.
        def rank(v: np.ndarray) -> np.ndarray:
            order_idx = np.argsort(v)
            ranks = np.empty_like(order_idx, dtype=np.float64)
            ranks[order_idx] = np.arange(len(v), dtype=np.float64)
            return ranks

        ro = rank(orders)
        rm = rank(meds)
        if ro.std() > 0 and rm.std() > 0:
            rho = float(np.corrcoef(ro, rm)[0, 1])
        else:
            rho = 0.0
        # Expected: order increases toward the viewer, median depth decreases.
        inversions = 0
        total_pairs = 0
        for i in range(len(depth_medians)):
            for j in range(i + 1, len(depth_medians)):
                total_pairs += 1
                if depth_medians[i]["median"] < depth_medians[j]["median"]:
                    inversions += 1
        ordering["spearmanOrderVsMedianDepth"] = round(rho, 4)
        ordering["pairwiseDepthOrderInversionFraction"] = round(inversions / max(1, total_pairs), 6)
        ordering["note"] = "Order/depth consistency is a heuristic observation; semantic layer order and depth are inferred, not ground truth."
    return layer_reports, {"integrityVerified": integrity_ok, "integrityIssues": integrity_issues, "layers": layer_reports, "ordering": ordering}


def semantic_observations(layers: list[dict[str, Any]], transparent: bool, composite_metrics: dict[str, Any]) -> dict[str, Any]:
    tags = [l["tag"] for l in layers]
    by_tag = {l["tag"]: l for l in layers}
    wing = by_tag.get("wings")
    objects = by_tag.get("objects")
    flags: list[str] = []
    if wing is not None and not transparent and wing["alphaNonZeroFraction"] > 0.15:
        flags.append("large_wings_layer_on_opaque_source_human_review")
    if objects is not None and objects["alphaNonZeroFraction"] > 0.15:
        flags.append("large_objects_layer_human_review")
    if not transparent and composite_metrics.get("opaqueSourceDroppedAlphaFraction", 0) > 0.05:
        flags.append("opaque_source_background_or_content_dropped")
    if len(layers) <= 3:
        flags.append("very_low_layer_count")
    return {
        "layerCount": len(layers),
        "tags": tags,
        "wingsLayerPresent": wing is not None,
        "wingsLayerCoverageAt128": None if wing is None else wing["coverageAt128"],
        "wingsLayerAlphaNonZeroFraction": None if wing is None else wing["alphaNonZeroFraction"],
        "objectsLayerPresent": objects is not None,
        "objectsLayerAlphaNonZeroFraction": None if objects is None else objects["alphaNonZeroFraction"],
        "observationFlags": flags,
        "note": "Semantic flags are observation flags for manual review only; no automatic class suppression or deletion is applied. Genuine wings/objects remain possible.",
    }


def evaluate_run(entry: dict[str, Any], run: dict[str, Any]) -> dict[str, Any] | None:
    run_dir = OUT_ROOT / run["runId"]
    pkg = run_dir / "package"
    manifest_path = pkg / "manifest.json"
    if not manifest_path.is_file():
        return None
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    source = source_path_for(entry)
    if sha256_file(source) != entry["sha256"]:
        raise RuntimeError(f"source hash mismatch {entry['id']}")
    src = load_rgba(source)
    transparent_alpha_fraction = float((src[:, :, 3] < 128).mean())
    # Authored alpha is a usable foreground reference only when the source has a
    # meaningful transparent background; an almost-opaque image with a few antialiased
    # edge pixels (e.g. red-suit temple thumbnail, min alpha 243) has no character mask.
    transparent = transparent_alpha_fraction >= 0.01
    composite_path = pkg / manifest.get("composite", "composite.png")
    composite = load_rgba(composite_path)
    composite_metrics = evaluate_composite(src, composite, transparent)
    mask_metrics = evaluate_mask_metrics(src, composite, transparent)
    layer_reports, layer_section = evaluate_layers(pkg, manifest)
    semantic = semantic_observations(layer_reports, transparent, composite_metrics)
    result_doc = json.loads((run_dir / "result.json").read_text(encoding="utf-8")) if (run_dir / "result.json").is_file() else {}
    package_bytes = sum(p.stat().st_size for p in pkg.rglob("*") if p.is_file())
    flags: list[str] = list(semantic["observationFlags"])
    if not mask_metrics["available"]:
        flags.append("no_reference_mask_metrics_unavailable")
    else:
        if mask_metrics["foregroundRecall"] < 0.75:
            flags.append("foreground_recall_below_0.75")
        if mask_metrics["backgroundContaminationFractionOfPredicted"] > 0.05:
            flags.append("background_contamination_above_5pct")
        if mask_metrics["boundary"]["f1At1px"] < 0.5:
            flags.append("boundary_f1_at_1px_below_0.5")
        if mask_metrics["predictedConnectedComponents"]["smallComponentCount"] > 5:
            flags.append("multiple_small_disconnected_foreground_components")
    if not layer_section["integrityVerified"]:
        flags.append("package_asset_integrity_failed")
    if any(l["depth"].get("missingDepthFlag") for l in layer_reports):
        flags.append("missing_depth_layer")
    if any(l["depth"].get("highDiscontinuityFlag") for l in layer_reports):
        flags.append("depth_high_discontinuity_observation")
    if layer_section["ordering"].get("pairwiseDepthOrderInversionFraction", 0) > 0.25:
        flags.append("depth_order_inversion_observation")
    doc = {
        "schemaVersion": 1,
        "kind": "fabposer-v081-artwork-evaluation",
        "evaluationId": run["runId"],
        "artworkId": entry["id"],
        "source": {
            "filename": entry["filename"],
            "width": int(src.shape[1]),
            "height": int(src.shape[0]),
            "sha256": entry["sha256"],
            "license": entry["license"],
            "licenseUrl": entry["licenseUrl"],
            "sourcePage": entry["sourcePage"],
            "transparent": transparent,
            "sourceAlphaTransparentFractionBelow128": round(transparent_alpha_fraction, 6),
            "referenceMaskCaveat": None
            if transparent
            else "Authored alpha is absent or covers <1% of pixels (effectively opaque source); no reference foreground mask is substituted.",
        },
        "run": {
            "runId": run["runId"],
            "status": run.get("status"),
            "config": run.get("config"),
            "wallSeconds": result_doc.get("wallSeconds", run.get("wallSeconds")),
            "peakProcessRssMb": result_doc.get("sampledPeakProcessTreeRssMb", run.get("peakProcessRssMb")),
            "upstreamStats": result_doc.get("upstreamStats", run.get("upstreamStats")),
            "layerCount": len(manifest.get("layers", [])),
            "packageBytes": package_bytes,
            "manifestSha256": sha256_file(manifest_path),
            "compositeSha256": sha256_file(composite_path),
            "upstream": manifest.get("upstream"),
        },
        "compositeMetrics": composite_metrics,
        "maskMetrics": mask_metrics,
        "layerAndDepthMetrics": layer_section,
        "semanticObservations": semantic,
        "observationFlags": flags,
        "methodology": {
            "thresholds": "foreground alpha >= 128; alpha IoU threshold 10/255; boundary tolerance 1/2/4 px; thin-structure proxy = reference pixels within 2 px of reference boundary; fixed across all artworks",
            "referenceMasks": "authored source alpha for transparent PNGs only; unavailable for opaque sources",
            "qualitativeReview": "separate agent visual review notes in docs/evidence/v081-qualitative-visual-review.json (no independent human panel)",
        },
        "note": "Automated measurements and observations only; no overall score and no per-artwork tuning. Poor cases are retained explicitly.",
    }
    (run_dir / "eval-v081.json").write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return doc


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-manifest", type=Path, default=RUN_MANIFEST)
    ap.add_argument("--out-json", type=Path, default=EVIDENCE / "v081-evaluation-results.json")
    ap.add_argument("--out-md", type=Path, default=EVIDENCE / "v081-quality-scorecard.md")
    args = ap.parse_args()
    corpus = json.loads(CORPUS_PATH.read_text(encoding="utf-8"))
    by_artwork = {a["id"]: a for a in corpus["artworks"]}
    manifest = json.loads(args.run_manifest.read_text(encoding="utf-8"))
    qualitative_review: dict[str, Any] = {}
    if QUALITATIVE_REVIEW_PATH.is_file():
        try:
            qualitative_review = json.loads(QUALITATIVE_REVIEW_PATH.read_text(encoding="utf-8")).get("artworks", {})
        except Exception:  # noqa: BLE001
            qualitative_review = {}
    evals: list[dict[str, Any]] = []
    missing: list[str] = []
    for run in manifest.get("runs", []):
        entry = by_artwork.get(run.get("artworkId"))
        if not entry:
            continue
        if run.get("status") not in ("succeeded", "reused-existing-baseline", "resumed-completed"):
            missing.append(run.get("runId", "?"))
            continue
        doc = evaluate_run(entry, run)
        if doc is None:
            missing.append(run.get("runId", "?"))
            continue
        if entry["id"] in qualitative_review:
            doc["qualitativeReview"] = qualitative_review[entry["id"]]
        evals.append(doc)
    evals.sort(key=lambda d: d["artworkId"])
    # Corpus-level summary: report distributions and worst cases; never hide poor cases.
    transparent_cases = [e for e in evals if e["maskMetrics"]["available"]]
    opaque_cases = [e for e in evals if not e["maskMetrics"]["available"]]
    def vals(cases: list[dict[str, Any]], getter) -> list[float]:
        out = []
        for e in cases:
            try:
                v = getter(e)
                if v is not None and math.isfinite(v):
                    out.append(float(v))
            except Exception:  # noqa: BLE001
                pass
        return out

    def summary(v: list[float]) -> dict[str, Any]:
        if not v:
            return {"count": 0}
        a = np.array(v)
        return {
            "count": len(v),
            "mean": round(float(a.mean()), 6),
            "median": round(float(np.median(a)), 6),
            "min": round(float(a.min()), 6),
            "max": round(float(a.max()), 6),
        }

    corpus_summary = {
        "evaluatedArtworkCount": len(evals),
        "corpusArtworkCount": len(corpus["artworks"]),
        "missingOrFailedRuns": missing,
        "transparentAuthoredMaskCases": len(transparent_cases),
        "opaqueNoReferenceMaskCases": len(opaque_cases),
        "distributions": {
            "compositeRgbMaeUnion0To255": summary(vals(evals, lambda e: e["compositeMetrics"]["compositeRgbMaeUnion0To255"])),
            "alphaMae": summary(vals(evals, lambda e: e["compositeMetrics"]["alphaMae"])),
            "layerCount": summary(vals(evals, lambda e: e["run"]["layerCount"])),
            "foregroundIoU": summary(vals(transparent_cases, lambda e: e["maskMetrics"]["foregroundIoU"])),
            "foregroundRecall": summary(vals(transparent_cases, lambda e: e["maskMetrics"]["foregroundRecall"])),
            "foregroundPrecision": summary(vals(transparent_cases, lambda e: e["maskMetrics"]["foregroundPrecision"])),
            "boundaryF1At1px": summary(vals(transparent_cases, lambda e: e["maskMetrics"]["boundary"]["f1At1px"])),
            "thinStructureRecall": summary(vals(transparent_cases, lambda e: e["maskMetrics"]["thinStructureRecallAtWithin2pxOfReferenceEdge"])),
            "backgroundContaminationFractionOfPredicted": summary(vals(transparent_cases, lambda e: e["maskMetrics"]["backgroundContaminationFractionOfPredicted"])),
        },
        "worstCases": {
            "byCompositeRgbMaeUnion": sorted(
                [{"artworkId": e["artworkId"], "value": e["compositeMetrics"]["compositeRgbMaeUnion0To255"]} for e in evals],
                key=lambda x: x["value"],
                reverse=True,
            )[:5],
            "byForegroundRecall": sorted(
                [
                    {"artworkId": e["artworkId"], "value": e["maskMetrics"]["foregroundRecall"]}
                    for e in transparent_cases
                ],
                key=lambda x: x["value"],
            )[:5],
            "byAlphaMae": sorted(
                [{"artworkId": e["artworkId"], "value": e["compositeMetrics"]["alphaMae"]} for e in evals],
                key=lambda x: x["value"],
                reverse=True,
            )[:5],
        },
        "opaqueCases": [
            {
                "artworkId": e["artworkId"],
                "layerCount": e["run"]["layerCount"],
                "compositeRgbMaeUnion0To255": e["compositeMetrics"]["compositeRgbMaeUnion0To255"],
                "opaqueSourceDroppedAlphaFraction": e["compositeMetrics"].get("opaqueSourceDroppedAlphaFraction"),
                "observationFlags": e["observationFlags"],
            }
            for e in opaque_cases
        ],
        "flagCounts": {},
    }
    for e in evals:
        for f in e["observationFlags"]:
            corpus_summary["flagCounts"][f] = corpus_summary["flagCounts"].get(f, 0) + 1
    out = {
        "schemaVersion": 1,
        "kind": "fabposer-v081-complete-corpus-evaluation",
        "generatedAt": "2026-12-21",
        "baselineConfig": manifest.get("baseline"),
        "preservedPreviousEvidence": [
            "v080-evaluation-results.json",
            "tests/e2e-output/real-inference/anime-girl-512-s30c/eval-v080.json",
            "tests/e2e-output/real-inference/red-suit-512-s30/eval-v080.json",
            "v0.7 eval/evaluation.json files",
        ],
        "methodology": {
            "referenceMasks": "Transparent PNG authored alpha is an authored reference foreground mask (independent of model); not manual pixel-perfect ground truth. Opaque sources have no reference mask; IoU/precision/recall unavailable.",
            "qualitativeReview": "Agent visual review of contact sheets is recorded separately in docs/evidence/v081-qualitative-visual-review.json; no independent human panel was available and automated metrics are not described as human judgment.",
            "aggregation": "Distributions and worst-case lists are reported; no single average hides poor cases.",
            "incomparableRuns": "angry-girl-768-s30 (768/512) is retained separately as a negative resolution finding and is not included in the 512/512 baseline aggregation.",
        },
        "corpusSummary": corpus_summary,
        "artworks": evals,
    }
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    # Markdown scorecard
    lines = [
        "# v0.8.1 Complete Corpus Quality Scorecard",
        "",
        "**Generated from fixed-threshold measurements; poor cases are retained explicitly. Authored source alpha is used as a reference mask only for transparent PNGs; opaque sources have no reference mask and IoU/precision/recall are not reported as objective accuracy.**",
        "",
        f"Evaluated: **{len(evals)}/{len(corpus['artworks'])}** baseline 512/512, 30-step, NF4, seed 42 runs.",
        "",
        "| Artwork | Run | Transparent | Layers | RGB MAE union | Alpha MAE | FG precision | FG recall | FG IoU | Boundary F1@1px | Thin recall | Contam. | Opaque dropped | Flags |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for e in evals:
        m = e["maskMetrics"]
        cm = e["compositeMetrics"]
        if m["available"]:
            vals_row = [
                f"{m['foregroundPrecision']:.3f}",
                f"{m['foregroundRecall']:.3f}",
                f"{m['foregroundIoU']:.3f}",
                f"{m['boundary']['f1At1px']:.3f}",
                f"{m['thinStructureRecallAtWithin2pxOfReferenceEdge']:.3f}",
                f"{m['backgroundContaminationFractionOfPredicted']:.3f}",
            ]
        else:
            vals_row = ["n/a", "n/a", "n/a", "n/a", "n/a", "n/a"]
        dropped = cm.get("opaqueSourceDroppedAlphaFraction")
        lines.append(
            "| {id} | `{run}` | {tr} | {layers} | {mae:.2f} | {amae:.3f} | {prec} | {rec} | {iou} | {bf1} | {thin} | {cont} | {drop} | {flags} |".format(
                id=e["artworkId"],
                run=e["run"]["runId"],
                tr="yes" if e["source"]["transparent"] else "no",
                layers=e["run"]["layerCount"],
                mae=cm["compositeRgbMaeUnion0To255"],
                amae=cm["alphaMae"],
                prec=vals_row[0],
                rec=vals_row[1],
                iou=vals_row[2],
                bf1=vals_row[3],
                thin=vals_row[4],
                cont=vals_row[5],
                drop="n/a" if dropped is None else f"{dropped:.3f}",
                flags=", ".join(e["observationFlags"]) or "none",
            )
        )
    lines += [
        "",
        "## Agent qualitative visual review (NOT an independent human panel)",
        "",
    ]
    for e in evals:
        q = e.get("qualitativeReview") or {}
        if q:
            lines.append(f"- **{e['artworkId']}**: {q.get('overall', 'n/a')} ? {'; '.join((q.get('notes') or '').split('; ')[:1])}")
    lines += [
        "",
        "## Corpus distributions (no single average hides poor cases)",
        "",
        "```json",
        json.dumps(corpus_summary["distributions"], indent=2),
        "```",
        "",
        "## Worst cases",
        "",
        "```json",
        json.dumps(corpus_summary["worstCases"], indent=2),
        "```",
        "",
        "## Opaque-source cases (no reference mask)",
        "",
        "```json",
        json.dumps(corpus_summary["opaqueCases"], indent=2),
        "```",
        "",
        "Per-artwork full metrics: `docs/evidence/v081-evaluation-results.json`; per-run files: ignored `tests/e2e-output/real-inference/<run>/eval-v081.json`.",
        "",
    ]
    args.out_md.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(json.dumps({"evaluated": len(evals), "missing": missing, "out": str(args.out_json)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
