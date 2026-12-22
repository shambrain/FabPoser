# v0.9.0 Reconstruction Quality Review (Review-Only Guardrails)

**Date:** 2026-12-22  
**Immutable baseline:** `v081-evaluation-results.json`, 15 real pinned-upstream 512/512 NF4 30-step seed-42 packages; original outputs were not regenerated or altered.  
**New evidence:** `v090-quality-guardrails.json`.

## What changed

No model, prompt, layer tag or model output was changed. No semantic class is suppressed, renamed or deleted. The existing review-only guardrail in `src/models/reconstructionReview.ts` was extended and mirrored in `scripts/evaluate-quality-guardrails-v090.py`:

1. **Opaque-source background caution** — when authored source alpha is effectively opaque, the review explicitly states that background separation cannot be verified from alpha and asks the reviewer to inspect background/effect leftovers and possible mislabeled `wings`/`objects` layers. It never removes those layers automatically.
2. **Transparent-edge color distortion warning** — computes mean RGB difference on partial-alpha edge pixels (alpha > 0 and < 250 in source or reconstruction) and warns above `80/255` that matte edge colors or halos may be distorted.
3. Existing recall/contamination/opaque-drop/near-empty/min-layer/wings/objects warnings and thresholds remain unchanged.

## Result on the same 15 packages

- Flagged for review: **11/15** (same artwork set as v0.8.1): angry-girl, chibi, dibujo, gopher, mermaid, red-suit-temple, red-suit-board, slime, thinkchan, red-suit, sailor-fuku.
- New edge-color warning fired for `corpus-chibi-st-francis` (82/255) and `sailor-fuku` (90/255).
- New opaque-source caution attached to all four opaque-source cases (red-suit, temple, board, thinkchan).
- Clean/no-warning cases remain cute-girl, girl-in-sailor-fuku-publicdomainq, kuudere-girl, publicdomainq-girl.

## Defect classes and why no destructive fix was added

- **Opaque speed lines become wings / background disappears:** pinned upstream body tags include `wings`, `objects`, `tail` but no background class. Removing those tags would harm genuine wings/props; review warnings + user correction remain the safe path.
- **Missing character parts:** angry-girl and dibujo show low authored-alpha recall (13%/63%); this is model omission, not a threshold artifact.
- **Mermaid tail/slime hallucination:** semantic errors can coexist with high alpha recall; blind human review asks for exact-layer defect identification.
- **Edge/halo color damage:** new edge warning surfaces chibi/sailor-like distortion; interior/alpha metrics remain in the immutable v0.8.1 evaluation.

## Human review and heuristic limits

The blind package and form are ready (`v090-human-review-package.json`, `v090-human-quality-review.md`), but **no independent human artists were available**. Human panel results are pending and are not fabricated or replaced with agent judgment.

Independent review noted these review-only heuristic limits (none is used for destructive classification; all remain Medium/disclosed rather than silent):
- For an empty reconstructed foreground, TS contamination reports `0` while the Python mirror's `1 - precision` reports `1.0`; no corpus case exercises this. Treat the metric as review-only.
- The edge-color warning compares raw RGB on pixels where either side is partial transparency, including undefined RGB at alpha 0; it cannot by itself distinguish matte distortion from coverage/halo differences.
- The opaque-source drop warning counts candidate pixels with alpha < 250 (including partial alpha) as dropped and uses a near-opaque threshold; wording and documentation should not be read as a precise matte-quality measurement.
- Localization maps are alpha-difference maps; for opaque-source cases they are explicitly non-spatially-aligned placeholder maps, not semantic defect masks. Per-artwork semantic defect localization remains a human review task.
