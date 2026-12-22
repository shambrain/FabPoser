# v0.8.1 Complete-Corpus Reconstruction Quality Evaluation

**Date:** 2026-12-21  
**Corpus:** `docs/evidence/v080-evaluation-corpus.json` (15 CC0 artworks: 11 usable authored transparent references, 4 effectively opaque sources). Original artwork bytes stay outside Git.  
**Results:** `v081-evaluation-results.json`, `v081-quality-scorecard.md`, `v081-qualitative-visual-review.json`, `v081-quality-guardrails.json`, `v081-corpus-run-manifest.json`.

## Methodology and reference-mask provenance

- Fixed thresholds across every artwork: foreground alpha ≥ 128; alpha IoU threshold 10/255; boundary tolerance 1/2/4 px; thin-structure proxy = recall on reference pixels within 2 px of the reference boundary; RGB MAE on alpha union/all/edge-band/interior; connected components and small-component counts. No per-artwork tuning.
- Transparent PNG sources with at least 1% pixels below alpha 128 use the **artist-authored source alpha channel** as an authored reference foreground mask. It is independent of the model but is **not** a manually painted pixel-perfect mask.
- Four artworks have no usable reference foreground mask (`red-suit`, `red-suit-temple`, `red-suit-with-board`, `thinkchan`). `red-suit-temple` is effectively opaque (min alpha 243, 0 pixels below 128; 99.5% alpha 255), so its earlier transparent flag is corrected in the v0.8.1 evaluator; no estimated mask is substituted as ground truth. For these, IoU/precision/recall are reported **unavailable**.
- Composite/alpha measurements are automated; visual qualitative assessments are separately labeled as agent visual review of generated contact sheets (`v081-qualitative-visual-review.json`), with no independent human artist panel available. Automated metrics are not described as human judgment.

## Complete baseline outcome (512/512, 30 steps, NF4, seed 42)

Full per-artwork table: `v081-quality-scorecard.md`. Corpus distributions and worst cases are reported in `v081-evaluation-results.json`; no average hides poor cases.

| Artwork | Layers | RGB MAE union | Alpha MAE | Authored-alpha P / R / IoU | Boundary F1@1px | Qualitative review |
|---|---:|---:|---:|---|---:|---|
| publicdomainq-girl | 14 | 37.56 | 0.081 | 0.999 / 0.879 / 0.879 | 0.599 | usable; hair shadow / pale patch artifacts |
| sailor-fuku | 16 | 16.89 | 0.006 | 0.999 / 0.994 / 0.993 | 0.874 | good; shoulder blob artifact; small disconnected components |
| red-suit | 15 | 124.75 | 0.652 | n/a (opaque) | n/a | poor background/effect handling; speed lines labeled `wings`; background dropped 69.7% |
| corpus-angry-anime-girl | 5 | 137.68 | 0.411 | 1.000 / 0.132 / 0.132 | 0.004 | poor; only ears/eyes/brows fragments; most of character missing |
| corpus-chibi-st-francis | 13 | 48.26 | 0.006 | 0.990 / 0.945 / 0.936 | 0.450 | good character; halo/color artifacts; `objects` layer has only faint alpha |
| corpus-cute-girl | 13 | 17.08 | 0.025 | 0.999 / 0.967 / 0.966 | 0.808 | good except one eye rendered blank white |
| corpus-dibujo-20-2 | 9 | 86.93 | 0.178 | 1.000 / 0.629 / 0.629 | 0.313 | partial/poor; lower body/clothing missing; eyes blank |
| corpus-girl-in-sailor-fuku-publicdomainq | 14 | 12.20 | 0.004 | 1.000 / 0.996 / 0.995 | 0.882 | very good |
| corpus-gopher-anime-schoolgirl-with-green-ball | 16 | 15.55 | 0.005 | 0.998 / 0.997 / 0.995 | 0.976 | very good; extra small `wings` label present |
| corpus-kuudere-girl | 13 | 12.53 | 0.006 | 0.995 / 0.993 / 0.988 | 0.730 | very good; low-contrast flat art preserved |
| corpus-mermaid-paulliu | 16 | 69.04 | 0.242 | 0.999 / 0.519 / 0.519 | 0.510 | partial; large red mermaid tail missing, small striped object artifact instead |
| corpus-red-suit-anime-girl-temple | 13 | 85.33 | 0.736 | n/a (effectively opaque) | n/a | character cut-out good; temple scene background dropped 74.5% |
| corpus-red-suit-anime-girl-with-board | 14 | 38.20 | 0.089 | n/a (opaque) | n/a | board+character mostly kept; background partially dropped 23.2%; `objects` layer |
| corpus-slime-girl | 18 | 30.57 | 0.003 | 0.996 / 0.999 / 0.996 | 0.977 | partial with semantic hallucination: beige clothing/eye patches introduced on translucent slime; `objects` layer |
| corpus-thinkchan | 14 | 41.35 | 0.408 | n/a (opaque) | n/a | character plausible; dark starry background dropped 42.5% |

Additional observed metrics: among the 11 mask-available transparent cases, thin-structure recall ranged from 0.00056 (angry) to 0.953 (slime); opaque cases have no reference mask and report `n/a`. sample edge-band/alpha-edge metrics, connected-component counts, per-layer depth medians/gradients, and depth ordering consistency (Spearman order-vs-depth typically strongly negative, pairwise inversions ≤ 0.13 except none severe) are in the per-run `eval-v081.json` files and aggregated JSON. High depth-discontinuity observations occurred mostly on small facial feature layers and are flagged as observations, not ground truth.

## Failure causes investigated in pinned upstream source

1. **Opaque-background scenes and effects** (`red-suit`, temple, board, thinkchan): pinned upstream `inference/scripts/inference_psd_quantized.py` line 148 defines the body pass tags as `['front hair','back hair','head','neck','neckwear','topwear','handwear','bottomwear','legwear','footwear','tail','wings','objects']`; there is no background layer class. Background scenery/speed lines can only be dropped or absorbed into `wings`/`objects`. Removing `wings`/`objects` prompts would violate genuine wings/props, so no simplistic suppression was added.
2. **Character omission at 512** (`angry-girl`, `dibujo`): upstream LayerDiff semantic pass omitted major parts; this is the same upstream failure class seen at 768 for angry girl (only 3 layers). Not fixable by changing UI thresholds or deleting classes.
3. **Unusual silhouette / translucency** (`mermaid`, `slime`): upstream semantic assignment missed the large mermaid tail and hallucinated clothing/eye regions on translucent slime. Alpha IoU alone is high on slime (0.999) while semantic quality is wrong, demonstrating why alpha reference metrics are not semantic accuracy.
4. **Boundary/color artifacts** (`publicdomainq-girl`, `chibi`, `sailor`): resampling from 512 inference canvas to high-resolution source plus model matte edge softness produces halos/ghosts even with high alpha recall.
5. **No 768 quality improvement**: the separate preserved `angry-girl-768-s30` run (768/512, 6.28 GB VRAM, 1519.66 s, only 3 layers) remains an honest negative result; 512 quality is not extrapolated to 768/1024/1280.

## Implemented improvement and before/after comparison (same packages/settings)

Model behavior was not modified before/after comparison because no safe corpus-wide algorithmic fix was validated. Instead a deterministic **review-only quality guardrail** was implemented (`src/models/reconstructionReview.ts`, surfaced in `ReconstructionPanel` as `data-testid=reconstruct-quality-review`):

- Computes authored-source-alpha foreground retention/contamination for meaningfully transparent sources (or opaque-source alpha-drop heuristic for effectively opaque sources), near-empty composite, low layer count, and `wings`/`objects` layer presence. It is evaluated on the AI-only reconstructed composite (source layer excluded), matching the normalized package/corpus composite; the review preview "After" also shows that AI-inferred composite.
- Never deletes/suppresses semantic classes, never modifies model output or source, and never invents confidence scores; it warns the user before import so they can reject, edit or hide layers.
- **Before:** v0.8.0 review preview showed only before/after images and layer list; 0 guardrail warnings surfaced in-app.
- **After:** applied unchanged to the same 15 packages, guardrails flag 11/15 for review (levels: warnings for angry, dibujo, mermaid, temple, board, thinkchan, red-suit; cautions for chibi, gopher, slime, sailor; ok for cute, girl-in-sailor, kuudere, publicdomainq-girl; exact warning texts and alpha thresholds match the TypeScript module and `v081-quality-guardrails.json`). Details and per-artwork warnings: `v081-quality-guardrails.json`.
- **Known guardrail limits:** localized defects with high retention (cute-girl missing eye, chibi soft boundary) are not automatically flagged and remain visible in review/qualitative assessment; opaque alpha-drop is a heuristic, not semantic truth.

## Product correction path preserved

`userCorrected` provenance persists through binary v5 and legacy paths (`USER-CORRECTED` in Layer Edit/Layers); layer-local alpha/depth edits, hide/rename/delete/reorder/transform, import selection and rejection keep the original source immutable and inspectable.
