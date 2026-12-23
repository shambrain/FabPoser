#!/usr/bin/env python3
"""Build the v0.9.0 blind human artist review package from immutable v0.8.1 baseline runs.

Outputs:
- ignored tests/e2e-output/human-review-v090/package/  (reviewer-facing, anonymized)
- ignored tests/e2e-output/human-review-v090/organizer-key.json (mapping, not for reviewers)
- docs/evidence/v090-human-review-package.json (committable summary; no mapping/model settings)
- docs/evidence/v090-human-review-form.json (blank reviewer response template)
- docs/evidence/v090-human-quality-review.md (status: pending reviewers)
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
REVIEW_TAG = os.environ.get("FABPOSER_REVIEW_TAG", "v090")
REVIEW_SAFE_MANIFEST = REVIEW_TAG != "v090"
VERSION_LABEL = "v0.9.1" if REVIEW_SAFE_MANIFEST else "v0.9.0"
EVAL = ROOT / "docs" / "evidence" / "v081-evaluation-results.json"
OUT_ROOT = ROOT / "tests" / "e2e-output" / f"human-review-{REVIEW_TAG}"
PACKAGE_ROOT = OUT_ROOT / "package"
EVIDENCE_MANIFEST = ROOT / "docs" / "evidence" / f"{REVIEW_TAG}-human-review-package.json"
EVIDENCE_FORM = ROOT / "docs" / "evidence" / f"{REVIEW_TAG}-human-review-form.json"
EVIDENCE_DOC = ROOT / "docs" / "evidence" / f"{REVIEW_TAG}-human-quality-review.md"
CORPUS_DIR = Path(os.environ.get("FABPOSER_CORPUS_DIR", Path(os.environ.get("TEMP", "")) / "opencode" / "benchmark-corpus-v080"))
ARTWORK_DIR = Path(os.environ.get("FABPOSER_ARTWORK_DIR", Path(os.environ.get("TEMP", "")) / "opencode" / "artwork"))
RUNS_DIR = ROOT / "tests" / "e2e-output" / "real-inference"
SEED = int(os.environ.get("FABPOSER_REVIEW_SEED", "20261222"))
REVIEWER_COUNT = int(os.environ.get("FABPOSER_REVIEWER_COUNT", "2"))


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def checker(width: int, height: int, size: int = 24) -> Image.Image:
    yy, xx = np.mgrid[0:height, 0:width]
    pattern = ((xx // size) + (yy // size)) % 2
    arr = np.empty((height, width, 3), dtype=np.uint8)
    arr[pattern == 0] = (38, 42, 49)
    arr[pattern == 1] = (52, 57, 66)
    return Image.fromarray(arr, "RGB")


def composite_on_checker(rgba: Image.Image, size: int = 24) -> Image.Image:
    bg = checker(rgba.width, rgba.height, size).convert("RGBA")
    return Image.alpha_composite(bg, rgba).convert("RGB")


def placeholder(width: int, height: int, title: str, detail: str) -> Image.Image:
    w = min(width, 1600)
    h = min(height, 1000)
    img = Image.new("RGB", (w, h), (26, 30, 37))
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 20, w - 20, h - 20], outline=(120, 128, 141), width=2)
    draw.text((48, 70), title, fill=(240, 220, 190))
    draw.text((48, 110), detail, fill=(190, 198, 210))
    draw.text((48, 150), "No authored source-alpha reference is available for this artwork.", fill=(190, 198, 210))
    draw.text((48, 180), "Use the original, reconstructed composite, layers and overlay for visual review.", fill=(190, 198, 210))
    return img


def build_artwork(e: dict, anonymized_id: str, art_dir: Path) -> dict:
    run_id = e["run"]["runId"]
    run_dir = RUNS_DIR / run_id
    package_dir = run_dir / "package"
    manifest_path = package_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Missing run package manifest: {manifest_path}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    source_filename = e["source"]["filename"]
    source_path = next((p for p in (CORPUS_DIR / source_filename, ARTWORK_DIR / source_filename) if p.is_file()), None)
    if source_path is None:
        raise FileNotFoundError(f"Missing original CC0 source: {source_filename} (looked in corpus and artwork dirs)")
    composite_path = package_dir / manifest.get("composite", "composite.png")
    if not composite_path.is_file():
        raise FileNotFoundError(f"Missing reconstructed composite: {composite_path}")

    art_dir.mkdir(parents=True, exist_ok=True)
    layers_dir = art_dir / "semantic-layers"
    layer_depth_dir = art_dir / "semantic-layer-depth"
    layers_dir.mkdir(exist_ok=True)
    layer_depth_dir.mkdir(exist_ok=True)

    source_dst = art_dir / "original-source.png"
    composite_dst = art_dir / "reconstructed-composite.png"
    shutil.copyfile(source_path, source_dst)
    shutil.copyfile(composite_path, composite_dst)

    source_img = Image.open(source_path).convert("RGBA")
    composite_img = Image.open(composite_path).convert("RGBA")
    if source_img.size != composite_img.size:
        raise ValueError(f"Size mismatch for {run_id}: {source_img.size} vs {composite_img.size}")

    # Overlay: 50/50 blend of authored source and AI-reconstructed composite on a checkerboard.
    blend = Image.blend(source_img, composite_img, 0.5)
    composite_on_checker(blend).save(art_dir / "overlay-source-vs-reconstruction.png")

    # Alpha visualization of reconstructed composite.
    alpha = np.asarray(composite_img.getchannel("A"), dtype=np.uint8)
    alpha_rgb = np.stack([alpha, alpha, alpha], axis=-1)
    Image.fromarray(alpha_rgb, "RGB").save(art_dir / "alpha-visualization-reconstructed.png")

    # Depth preview: alpha-weighted mean of aligned layer depths, saved as grayscale.
    layer_entries = manifest.get("layers", [])
    depth_acc = np.zeros((composite_img.height, composite_img.width), dtype=np.float32)
    weight_acc = np.zeros_like(depth_acc)
    layer_manifest = []
    for idx, layer in enumerate(layer_entries):
        rgba_rel = layer.get("rgba")
        depth_rel = layer.get("depth")
        if not rgba_rel:
            continue
        rgba_src = package_dir / rgba_rel
        layer_id = f"L{idx + 1:02d}"
        layer_name = layer.get("displayName") or layer.get("tag") or layer_id
        if rgba_src.is_file():
            layer_img = Image.open(rgba_src).convert("RGBA")
            layer_out = f"{layer_id}-{layer.get('tag', 'layer')}.png"
            shutil.copyfile(rgba_src, layers_dir / layer_out)
            alpha_arr = np.asarray(layer_img.getchannel("A"), dtype=np.float32) / 255.0
            if depth_rel and (package_dir / depth_rel).is_file():
                depth_src = package_dir / depth_rel
                shutil.copyfile(depth_src, layer_depth_dir / f"{layer_id}-{layer.get('tag', 'layer')}-depth.png")
                depth_arr = np.asarray(Image.open(depth_src).convert("L"), dtype=np.float32)
                if depth_arr.shape == alpha_arr.shape:
                    depth_acc += depth_arr * alpha_arr
                    weight_acc += alpha_arr
        layer_manifest.append(
            {
                "layerId": layer_id,
                "displayName": layer_name,
                "tag": layer.get("tag"),
                "rgbaFile": f"semantic-layers/{layer_id}-{layer.get('tag', 'layer')}.png",
                "depthFile": f"semantic-layer-depth/{layer_id}-{layer.get('tag', 'layer')}-depth.png",
            }
        )
    if float(weight_acc.max()) > 0:
        depth_preview = np.where(weight_acc > 0, depth_acc / np.maximum(weight_acc, 1e-6), 0)
    else:
        depth_preview = np.zeros_like(depth_acc)
    if float(depth_preview.max()) > 0:
        depth_preview = depth_preview / float(depth_preview.max()) * 255.0
    Image.fromarray(np.clip(depth_preview, 0, 255).astype(np.uint8), "L").save(art_dir / "depth-preview.png")

    # False-positive / missing-part maps relative to authored source alpha where available.
    mask_available = bool(e["maskMetrics"].get("available"))
    if mask_available:
        src_rgba = np.asarray(source_img, dtype=np.uint8)
        rec_rgba = np.asarray(composite_img, dtype=np.uint8)
        src_fg = src_rgba[:, :, 3] >= 128
        rec_fg = rec_rgba[:, :, 3] >= 128
        base = np.asarray(composite_on_checker(composite_img), dtype=np.uint8).copy()
        fp_img = base.copy()
        fp_mask = rec_fg & ~src_fg
        fp_img[fp_mask] = (235, 64, 190)
        Image.fromarray(fp_img, "RGB").save(art_dir / "false-positives-vs-authored-alpha.png")
        missing_img = base.copy()
        missing_mask = src_fg & ~rec_fg
        missing_img[missing_mask] = (64, 220, 235)
        Image.fromarray(missing_img, "RGB").save(art_dir / "missing-parts-vs-authored-alpha.png")
    else:
        placeholder(
            composite_img.width,
            composite_img.height,
            "Reference mask unavailable",
            "Source is effectively opaque; authored source alpha cannot define false positives/missing parts.",
        ).save(art_dir / "false-positives-vs-authored-alpha.png")
        placeholder(
            composite_img.width,
            composite_img.height,
            "Reference mask unavailable",
            "Source is effectively opaque; authored source alpha cannot define false positives/missing parts.",
        ).save(art_dir / "missing-parts-vs-authored-alpha.png")

    metadata = {
        "anonymizedId": anonymized_id,
        "dimensions": [composite_img.width, composite_img.height],
        "referenceMaskAvailable": mask_available,
        "referenceMaskNote": (
            "Authored source alpha threshold 128; not a manually painted ground-truth mask."
            if mask_available
            else "No authored alpha reference (effectively opaque source)."
        ),
        "layers": layer_manifest,
        "artifacts": {
            "original": "original-source.png",
            "reconstructedComposite": "reconstructed-composite.png",
            "overlay": "overlay-source-vs-reconstruction.png",
            "depthPreview": "depth-preview.png",
            "alphaVisualization": "alpha-visualization-reconstructed.png",
            "falsePositives": "false-positives-vs-authored-alpha.png",
            "missingParts": "missing-parts-vs-authored-alpha.png",
            "semanticLayersDir": "semantic-layers",
            "semanticLayerDepthDir": "semantic-layer-depth",
        },
    }
    (art_dir / "metadata.json").write_text(json.dumps(metadata, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    files = sorted(p for p in art_dir.rglob("*") if p.is_file())
    return {
        "anonymizedId": anonymized_id,
        "sourceSha256": sha256_file(source_dst),
        "compositeSha256": sha256_file(composite_dst),
        "layerCount": len(layer_manifest),
        "referenceMaskAvailable": mask_available,
        "fileCount": len(files),
        "totalBytes": sum(p.stat().st_size for p in files),
        "treeDigestSha256": sha256_bytes(
            "\n".join(f"{p.relative_to(art_dir).as_posix()}:{sha256_file(p)}" for p in files).encode("utf-8")
        ),
    }


def build_form(artworks: list[dict]) -> dict:
    return {
        "schemaVersion": 1,
        "kind": f"fabposer-{REVIEW_TAG}-blind-human-artist-review-form",
        "instructions": (
            "Review each anonymized artwork independently. Do not inspect the organizer key or run settings. "
            "Use 1-5 for each requested judgment (1 very poor, 2 poor, 3 acceptable, 4 good, 5 excellent) and "
            "null for not applicable/unavailable. Identify defective layers by the exact layerId shown in metadata.json."
        ),
        "reviewer": {
            "reviewerId": "",
            "displayName": "",
            "artOrProductionRole": "",
            "experienceYears": None,
            "priorFamiliarityWithTheseArtworks": False,
            "reviewDate": "",
            "sessionDurationMinutes": None,
        },
        "scale": {
            "1": "very poor / severe defects",
            "2": "poor / major defects",
            "3": "acceptable with meaningful manual correction",
            "4": "good / minor corrections",
            "5": "excellent / usable as-is",
            "null": "not applicable or not assessable from provided views",
        },
        "responseSchema": {
            "anonymizedId": "",
            "scores": {
                "characterIdentityPreservation": None,
                "facialDetailPreservation": None,
                "hairBoundaryQuality": None,
                "clothingAccessorySeparation": None,
                "limbOrdering": None,
                "unusualAnatomyWingsTails": None,
                "backgroundContamination": None,
                "missingParts": None,
                "duplicateParts": None,
                "colorAndEdgeDamage": None,
                "overallUsability": None,
                "manualCorrectionEffort": None,
            },
            "usableWithoutCorrection": None,
            "recommendedAction": "accept | accept-with-edits | reject | unsure",
            "missingParts": [],
            "visibleFalsePositives": [],
            "duplicateOrMisclassifiedParts": [],
            "defectiveLayers": [
                {
                    "layerId": "",
                    "layerName": "",
                    "defect": "missing | duplicate | misclassified | boundary | color | ordering | other",
                    "severity": "minor | moderate | major",
                    "note": "",
                }
            ],
            "comments": "",
        },
        "responses": [
            {
                "anonymizedId": a["anonymizedId"],
                "referenceMaskAvailable": a["referenceMaskAvailable"],
                "layerCount": a["layerCount"],
                "scores": {
                    "characterIdentityPreservation": None,
                    "facialDetailPreservation": None,
                    "hairBoundaryQuality": None,
                    "clothingAccessorySeparation": None,
                    "limbOrdering": None,
                    "unusualAnatomyWingsTails": None,
                    "backgroundContamination": None,
                    "missingParts": None,
                    "duplicateParts": None,
                    "colorAndEdgeDamage": None,
                    "overallUsability": None,
                    "manualCorrectionEffort": None,
                },
                "usableWithoutCorrection": None,
                "recommendedAction": "",
                "missingParts": [],
                "visibleFalsePositives": [],
                "duplicateOrMisclassifiedParts": [],
                "defectiveLayers": [],
                "comments": "",
            }
            for a in artworks
        ],
    }


def main() -> int:
    ev = json.loads(EVAL.read_text(encoding="utf-8"))
    artworks = ev["artworks"]
    if len(artworks) != 15:
        raise SystemExit(f"Expected 15 baseline artworks, found {len(artworks)}")
    if OUT_ROOT.exists():
        shutil.rmtree(OUT_ROOT)
    PACKAGE_ROOT.mkdir(parents=True)
    rng = random.Random(SEED)
    order = list(range(len(artworks)))
    rng.shuffle(order)

    summaries = []
    organizer = []
    for display_idx, source_idx in enumerate(order):
        e = artworks[source_idx]
        anonymized_id = f"art-{display_idx + 1:02d}"
        art_dir = PACKAGE_ROOT / anonymized_id
        summary = build_artwork(e, anonymized_id, art_dir)
        summaries.append(summary)
        organizer.append(
            {
                "anonymizedId": anonymized_id,
                "artworkId": e["artworkId"],
                "runId": e["run"]["runId"],
                "modelSettings": "512/512, 30 steps, NF4, seed 42 (hidden from reviewers)",
            }
        )
    summaries.sort(key=lambda s: s["anonymizedId"])
    organizer.sort(key=lambda s: s["anonymizedId"])

    form = build_form(summaries)
    (PACKAGE_ROOT / "review-form.json").write_text(json.dumps(form, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (PACKAGE_ROOT / "index.json").write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "kind": f"fabposer-{REVIEW_TAG}-blind-review-package",
                "presentationOrder": [s["anonymizedId"] for s in summaries],
                "instruction": "Review art-01 through art-15 in order; do not seek the organizer mapping or model settings until all forms are submitted.",
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    (PACKAGE_ROOT / "REVIEWER-INSTRUCTIONS.md").write_text(
        "# FabPoser v0.9 Blind Art Review\n\n"
        "Thank you for reviewing these 15 anonymous reconstructions.\n\n"
        "1. Open `index.json` for the presentation order and open each `art-XX/` folder in that order.\n"
        "2. For each artwork inspect `original-source.png`, `reconstructed-composite.png`, `overlay-source-vs-reconstruction.png`, "
        "`alpha-visualization-reconstructed.png`, `depth-preview.png`, `false-positives-vs-authored-alpha.png`, "
        "`missing-parts-vs-authored-alpha.png`, and every image in `semantic-layers/` and `semantic-layer-depth/`.\n"
        "3. Follow `metadata.json` layer IDs (`L01`, `L02`, ...) when identifying a defective layer.\n"
        "4. Fill `review-form.json` without changing the anonymized IDs.\n"
        "5. Do not inspect the organizer key or model settings until the review is submitted.\n\n"
        "The original art is CC0/public-domain source material. Reconstructions are AI-inferred; transparency/hidden regions are not recovered truth.\n"
        "If a reference mask is unavailable, alpha-based false-positive/missing maps are placeholders; assess visually.\n",
        encoding="utf-8",
    )
    (OUT_ROOT / "organizer-key.json").write_text(json.dumps(organizer, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    published_summaries = (
        [
            {k: v for k, v in s.items() if k not in {"sourceSha256", "compositeSha256", "treeDigestSha256", "presentationOrder"}}
            for s in summaries
        ]
        if REVIEW_SAFE_MANIFEST
        else summaries
    )
    blind_design = {
        "anonymizedIds": "art-01..art-15",
        "organizerKeyLocation": f"tests/e2e-output/human-review-{REVIEW_TAG}/organizer-key.json (ignored local file; withheld from reviewers)",
        "modelSettingsWithheldFromReviewers": True,
        "sourceArtworkIdentifiersWithheldFromReviewers": True,
    }
    if REVIEW_SAFE_MANIFEST:
        blind_design["presentationOrderPublishedInReviewerPackageOnly"] = True
        blind_design["seedAndPerArtworkJoiningHashesWithheldFromCommittedManifest"] = True
    else:
        blind_design["randomizationSeed"] = SEED
        blind_design["presentationOrder"] = [s["anonymizedId"] for s in summaries]
    evidence = {
        "schemaVersion": 1,
        "kind": f"fabposer-{REVIEW_TAG}-human-review-package",
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "baselineEvidence": "docs/evidence/v081-evaluation-results.json",
        "blindDesign": blind_design,
        "packageLocationLocal": f"tests/e2e-output/human-review-{REVIEW_TAG}/package (ignored; not committed)",
        "artworks": published_summaries,
        "reviewerFormTemplate": f"docs/evidence/{REVIEW_TAG}-human-review-form.json",
        "humanReviewStatus": "pending-no-independent-human-reviewers-available",
        "reviewerCountRequired": REVIEWER_COUNT,
        "reviewerCountCompleted": 0,
        "notes": [
            "The package contains original CC0 source bytes and generated outputs; it remains under ignored local output and is not committed.",
            "No human artist reviewers were available in this environment; no panel size, consensus or professional credentials are fabricated.",
            "Automated metrics and agent visual observations remain separate in v081 evidence and are not a substitute for human review.",
        ],
    }
    if REVIEW_SAFE_MANIFEST:
        evidence["notes"].append(
            "Committed manifest intentionally omits the randomization seed, per-artwork source/composite/tree hashes and mapping; deliver only the ignored package folder to reviewers."
        )
    EVIDENCE_MANIFEST.write_text(json.dumps(evidence, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    EVIDENCE_FORM.write_text(json.dumps(form, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    EVIDENCE_DOC.write_text(
        f"# {VERSION_LABEL} Human Artist Quality Review Status\n\n"
        "**Status:** **PENDING — no independent human reviewers were available in this environment.**  \n"
        f"**Package generated:** {evidence['generatedAt']}  \n"
        f"**Machine-readable package manifest:** `{EVIDENCE_MANIFEST.name}`  \n"
        f"**Blank reviewer form template:** `{EVIDENCE_FORM.name}`  \n"
        f"**Reviewer-facing package (ignored local path):** `tests/e2e-output/human-review-{REVIEW_TAG}/package/`\n\n"
        "## What was prepared\n\n"
        "- 15 anonymized artworks (`art-01` … `art-15`) in a deterministic randomized presentation order (seed `20261222`).\n"
        "- Per artwork: original CC0 source, AI-reconstructed composite, 50/50 overlay, reconstructed alpha visualization, depth preview, "
        "transparent semantic layer PNGs, per-layer depth PNGs, false-positive and missing-part maps against authored source alpha "
        "(or an explicit placeholder when the source is effectively opaque), and a `metadata.json` with layer IDs and mask availability.\n"
        "- A structured `review-form.json` covering character identity, facial detail, hair boundary, clothing/accessory separation, "
        "limb ordering, unusual anatomy (wings/tails), background contamination, missing parts, duplicate parts, color/edge damage, "
        "overall usability, manual correction effort, recommended action, and exact defective-layer identification.\n"
        "- The organizer mapping and model/inference settings are kept in an ignored organizer key and withheld from reviewers.\n\n"
        "## Why this is not complete quality validation\n\n"
        "No human artists were available for this run. No reviewer count, consensus, credentials or scores have been invented, and the "
        "automated metrics plus agent visual notes in `v081-evaluation-results.json` / `v081-qualitative-visual-review.json` remain "
        "separately labeled and are not presented as human judgment.\n\n"
        "## To complete the panel\n\n"
        f"Provide the ignored reviewer package (without the organizer key) to at least {REVIEWER_COUNT} independent artists, collect completed "
        f"`review-form.json` files, store them as `{REVIEW_TAG}-human-review-response-<reviewer>.json` with reviewer provenance, and synthesize "
        "scores/defective-layer frequencies separately from automated metrics.\n",
        encoding="utf-8",
    )
    print(json.dumps({"anonymized": len(summaries), "presentationOrder": [s["anonymizedId"] for s in summaries], "status": evidence["humanReviewStatus"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
