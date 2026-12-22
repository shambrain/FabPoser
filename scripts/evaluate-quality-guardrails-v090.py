#!/usr/bin/env python3
"""Apply the v0.9.0 review guardrail rules to the complete 15-artwork baseline.

Before/after comparison for the implemented product improvement:
- Before: v0.8.0 showed raw package previews and automated v0.8 evaluation metrics
  only outside the app; poor packages could look plausible in the review panel.
- After: reviewReconstructionQuality() (same rules implemented in TypeScript,
  mirrored here for corpus analysis) surfaces retention/contamination/opaque-drop/
  wings/objects/layer-count warnings in the UI before import. No model behavior,
  class suppression or automatic deletion was changed, so the same 15 packages
  remain directly comparable.

Reference masks are authored source alpha only for meaningfully transparent PNGs;
opaque sources use the alpha-drop heuristic. Thresholds intentionally match
src/models/reconstructionReview.ts and evaluate-corpus-v081.py (alpha >= 128 for
foreground retention/contamination; alpha < 250 for opaque-source alpha drop).
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EVAL = ROOT / "docs" / "evidence" / "v081-evaluation-results.json"
OUT = ROOT / "docs" / "evidence" / "v090-quality-guardrails.json"
RECALL_MIN = 0.75
CONTAM_MAX = 0.05
OPAQUE_DROP_MAX = 0.15
MIN_LAYERS = 4
EDGE_COLOR_MAE_MAX = 80.0


def review(e: dict) -> dict:
    m = e["maskMetrics"]
    cm = e["compositeMetrics"]
    tags = e["semanticObservations"].get("tags", [])
    layer_count = e["run"]["layerCount"]
    warnings: list[str] = []
    warning_severity = False
    if m["available"]:
        recall = m["foregroundRecall"]
        precision = m["foregroundPrecision"]
        source_fg = cm.get("sourceForegroundFractionAt128", 0)
        if source_fg > 0 and recall < RECALL_MIN:
            warnings.append(
                f"Only {round(recall * 100)}% of the authored foreground is retained (review threshold {round(RECALL_MIN * 100)}%); large parts of the character may be missing."
            )
            warning_severity = True
        contam = 1.0 - precision
        if contam > CONTAM_MAX:
            warnings.append(
                f"{round(contam * 100)}% of reconstructed foreground pixels fall outside the authored source alpha; background contamination or mislabeled effects may be present."
            )
            warning_severity = True
        edge_mae = cm.get("compositeRgbMaeEdgeBand0To255")
        if edge_mae is not None and edge_mae > EDGE_COLOR_MAE_MAX:
            warnings.append(
                f"Transparent edge color differs from the authored source by {round(edge_mae)}/255 on average; matte edge colors or halos may be distorted."
            )
            warning_severity = True
    else:
        dropped = cm.get("opaqueSourceDroppedAlphaFraction")
        if dropped is not None and dropped > OPAQUE_DROP_MAX:
            warnings.append(
                f"{round(dropped * 100)}% of the effectively opaque source became transparent; opaque backgrounds or scene elements were removed or reclassified."
            )
            warning_severity = True
        warnings.append(
            "The source is effectively opaque; authored alpha cannot verify background separation. Review background/effect leftovers and mislabeled wings/objects layers (no automatic suppression is applied)."
        )
    if cm.get("compositeOpaqueFraction", 0) < 0.005:
        warnings.append("The reconstructed composite appears nearly empty; reject it or correct the layers before relying on it.")
        warning_severity = True
    if layer_count < MIN_LAYERS:
        warnings.append(f"Only {layer_count} semantic layer{'s' if layer_count != 1 else ''} were produced; review for missing character parts.")
        warning_severity = True
    if (not m["available"]) and "wings" in tags:
        warnings.append(
            "A wings layer was inferred from an effectively opaque source; verify whether it is genuine character anatomy or background/effect misclassification (no automatic suppression is applied)."
        )
    if "objects" in tags:
        warnings.append("An objects layer is present; review whether it contains real props or background/effect regions before keeping it.")
    level = "warning" if warning_severity else ("caution" if warnings else "ok")
    return {"level": level, "warnings": warnings}


def main() -> int:
    ev = json.loads(EVAL.read_text(encoding="utf-8"))
    rows = []
    flagged = []
    for e in ev["artworks"]:
        r = review(e)
        row = {
            "artworkId": e["artworkId"],
            "runId": e["run"]["runId"],
            "level": r["level"],
            "warnings": r["warnings"],
            "qualitativeOverall": (e.get("qualitativeReview") or {}).get("overall"),
        }
        rows.append(row)
        if r["level"] != "ok":
            flagged.append(row["artworkId"])
    out = {
        "schemaVersion": 1,
        "kind": "fabposer-v090-review-guardrails-before-after",
        "sameBaseline": ev["baselineConfig"],
        "implementedChange": {
            "module": "src/models/reconstructionReview.ts",
            "uiSurface": "ReconstructionPanel candidate review (data-testid=reconstruct-quality-review); evaluated on the AI-only reconstructed composite (source layer excluded from the review composite, matching the normalized package/corpus evaluation)",
            "behavior": "Review-only warnings computed from authored source alpha and AI reconstructed composite; no model output is altered, no semantic class is suppressed or deleted automatically.",
            "thresholds": {
                "foregroundAlpha": 128,
                "opaqueAlphaBelow": 250,
                "foregroundRecallMin": RECALL_MIN,
                "backgroundContaminationMax": CONTAM_MAX,
                "opaqueSourceDroppedMax": OPAQUE_DROP_MAX,
                "edgeColorMaeMax": EDGE_COLOR_MAE_MAX,
                "minLayerCount": MIN_LAYERS,
            },
        },
        "before": {
            "description": "v0.8.1 review guardrails covered retention/contamination/opaque-drop/wings/objects but did not explain opaque-source background uncertainty or transparent-edge color distortion.",
            "automatedGuardrailFlagsInUi": None,
        },
        "after": {
            "description": "v0.9.0 review guardrails computed for the exact same immutable 15 baseline packages without rerunning or changing the model; adds review-only opaque-source background caution and transparent-edge color distortion warnings.",
            "flaggedCount": len(flagged),
            "evaluatedCount": len(rows),
            "flaggedArtworkIds": flagged,
            "perArtwork": rows,
        },
        "observedGuardrailLimits": [
            "Guardrails are review aids, not ground truth or calibrated confidence scores.",
            "They detect major alpha retention loss, background contamination, opaque background removal, transparent-edge color distortion, opaque-source background uncertainty, and wings/objects layer presence; they do not detect every localized defect (for example cute-girl's single missing eye or chibi's soft boundary) - those remain visible in the review preview and qualitative visual review.",
            "Opaque-source packages have no reference mask; the opaque-drop warning is a heuristic about alpha loss, not semantic accuracy.",
        ],
    }
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"flagged": flagged, "count": len(flagged), "of": len(rows)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
