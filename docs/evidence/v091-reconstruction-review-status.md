# v0.9.1 Reconstruction Review Status

**Human panel:** **PENDING — no independent human artists were available in this session.** Agent/code-review evidence is not human artist review; no reviewer identities, scores or consensus were fabricated. The blind package and blank form remain ready for actual independent reviewers.

## Baseline and methodology

The immutable v0.8.1/v0.9.0 baseline remains unchanged: 15 CC0 artworks, real pinned See-through 512/512 30-step NF4 seed-42 packages (`docs/evidence/v081-evaluation-results.json`, preserved byte-for-byte). No model, prompt, semantic class suppression, renaming or output was changed in v0.9.1. Review-only guardrails remain in `src/models/reconstructionReview.ts` and `scripts/evaluate-quality-guardrails-v090.py`; v0.9.0 flagged 11/15 for review. The 11 flagged cases were previously investigated in `v090-quality-review.md`:
- opaque-background speed-line/effect ambiguity (`wings`/`objects`, no upstream background class) — no safe category suppression; human review/user correction required;
- low authored-alpha recall/cutout omissions (angry-girl, dibujo);
- semantic/layer hallucination or mislabeling (mermaid tail, slime, etc.);
- edge/halo color distortion warnings (chibi, sailor) — review-only heuristic with disclosed limitations.

No deterministic, measurable, non-destructive improvement across the fixed corpus was implemented in v0.9.1 beyond v0.9.0's warnings; changing guardrails/thresholds without human validation risks masking defects. Known heuristic limits remain disclosed in `v090-quality-review.md` and `v090-independent-reviews.md` (empty foreground contamination parity, edge-color undefined RGB, alpha<250 drop label, non-spatial placeholder maps for opaque sources). The production intent remains review-only warnings + user correction, not suppressing genuine parts.

## Blind review package ready (fresh v091, hash-free committed manifest)

- Fresh session/package manifest: `docs/evidence/v091-human-review-package.json` (15 anonymized artwork directories under ignored `tests/e2e-output/human-review-v091/package/` with original, reconstructed composite, individual layers, alpha/depth, false-positive/missing maps, metadata; new randomized presentation order; organizer key under ignored `tests/e2e-output/human-review-v091/organizer-key.json`). The committed manifest intentionally **withholds the randomization seed, presentation order and per-artwork joining hashes**; only anonymized counts/sizes are committed. Historical v0.9.0 manifest `v090-human-review-package.json` already published a seed + per-art hashes and is therefore treated as **not repo-aware blind**; do not use it for a strict blind panel.
- Reviewer form: `docs/evidence/v091-human-review-form.json` (blank 15-response form) and `docs/evidence/v091-human-quality-review.md` covering face/hair/clothing/accessories/limbs/wings-tails/background/false objects/missing/duplicate/color-alpha/depth ordering/usefulness/manual correction and requiring exact defective layer/region.
- Privacy/status: no private artwork or model settings in reviewer package; deliver only the ignored `human-review-v091/package/` directory, never the organizer key or repository evidence/mapping.

## Review methodology fix

- Reconstruction preview/review composite now composes only newly imported package layers (`full.layerIds`), excluding pre-existing non-source scene layers, so prior edits cannot mask candidate missing parts/contamination (`ReconstructionPanel.tsx`). Existing `reviewReconstructionQuality` metric parity limits are documented; no destructive suppression.

## How to close this gate

Recruit 3+ independent reviewers (supersedes the 2-reviewer minimum in the original v0.9.0 package instruction) with illustration/digital-art/editing experience; deliver only the blind package + blank form; collect per-artwork defective-layer/region responses, usefulness ratings and correction effort; record identities only with consent in organizer key; compute consensus/metrics without exposing model profile/settings during blind review. Until then human evaluation is explicitly **pending** and does not block engineering completion, per release brief.
