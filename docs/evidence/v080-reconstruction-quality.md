# v0.8.0 Reconstruction Quality Benchmark and Corrections

**Date:** 2026-12-21
**Corpus metadata:** `docs/evidence/v080-evaluation-corpus.json` (15 CC0 artworks: 12 transparent-background, 3 opaque; sources/authors/licenses/SHA-256/dimensions/traits; original bytes not committed).
**Metrics:** `docs/evidence/v080-evaluation-results.json`; preserved v0.7 metrics remain in ignored `eval/evaluation.json` files.

## Corpus composition

- Regression cases preserved unchanged: `anime-girl-512-s30c` (publicdomainq.net CC0 transparent, 1570x2400) and `red-suit-512-s30` (jsks/Pixabay CC0 opaque speed lines, 3203x2212).
- Additional CC0 evaluation artworks downloaded locally as Wikimedia standard thumbnails or originals: Angry anime girl (transparent), Chibi st francis (transparent), Cute girl (transparent), Dibujo-20-2 (transparent), Girl in sailor fuku publicdomainq (transparent), Gopher Anime schoolgirl (transparent), Kuudere girl (transparent), Mermaid-paulliu (transparent), Red suit anime girl temple (transparent), Red suit anime girl with board (opaque), Slime girl (transparent), Thinkchan (opaque), plus existing Moe anime girl in sailor fuku (transparent). This covers transparent/opaque backgrounds, dark/flat contrast, detailed hair/clothing, effects/speed lines, and unusual silhouettes. No private artwork was used.

## Reference-mask provenance and fixed methodology

`scripts/evaluate-benchmark-v080.py` uses fixed thresholds (foreground alpha >= 128; alpha IoU threshold 10/255; boundary 1px tolerance) and does not tune per artwork. For transparent PNG sources, the **authored source alpha channel** is used as an authored reference foreground mask (explicitly not model-estimated and not manual pixel-perfect ground truth). For opaque sources, no reference mask exists; segmentation mask metrics are reported unavailable rather than substituting an estimated mask.

## Observed results

| Run | Source | Settings | Runtime / memory | Layers | Composite RGB MAE union | Alpha MAE | Seg. precision / recall / IoU (authored alpha) | Boundary F1 @1px |
|---|---|---|---:|---:|---:|---:|---|---:|
| `anime-girl-512-s30c` | publicdomainq-girl | 512/512, 30 steps, NF4, seed 42 | 723.4 s; peak VRAM 4.52 GB; peak RSS 2618 MB | 14 | 37.56 | 0.081 | 0.999 / 0.879 / 0.879 | 0.578 |
| `red-suit-512-s30` | red-suit | 512/512, 30 steps, NF4, seed 42 | 707.5 s; peak VRAM 4.52 GB; peak RSS 3039 MB | 15 | 124.76 | 0.652 | unavailable (opaque source) | — |
| `angry-girl-768-s30` | Angry anime girl | 768/512, 30 steps, NF4, seed 42 | 1519.7 s; peak VRAM 6.28 GB; peak RSS 2981 MB | 3 | 147.63 | 0.441 | 0.9998 / 0.066 / 0.066 | 0.005 |

- **512 transparent anime:** usable semantic split (hair, headwear, face, eyes, mouth, skin, clothing, hands) with color/edge halos; 12.1% of authored foreground missing; background contamination negligible. Not lossless recovery.
- **512 opaque speed-line art:** character parts found, but speed-line background was classified as `wings` (wings alpha-nonzero fraction 0.334; 9.1% at alpha>=128) and the composite dropped most background. Wings flag is a human-review observation, not an automatic deletion rule.
- **768 resolution case (real negative result):** process exited 0 and peaked at 6.28 GB VRAM, but the real PSD contained only 3 layers (`face`, `eyebrow`, `irides`); 93.4% of authored foreground was missing and composite MAE was 147.6. This shows 768/512 NF4 settings are not a quality upgrade on this host; higher resolution quality must not be inferred from 512. No 1024/1280 run was attempted (12 GB hardware/capability caution).
- Only 3 of 15 corpus artworks have real inference outputs on this host; the remaining 12 are catalogued for follow-up runs, not claimed as evaluated. No tuned thresholds or image-specific preprocessing were applied.

## Failure investigation and product correction path

- Inspected pinned upstream `inference/scripts/inference_psd_quantized.py`: the LayerDiff body pass receives the fixed tag list `['front hair','back hair','head','neck','neckwear','topwear','handwear','bottomwear','legwear','footwear','tail','wings','objects']`; wings/objects are always possible classes. Speed lines being drawn as wings is an upstream semantic-model limitation, not a FabPoser UI bug. No safe non-suppression algorithmic fix was validated across the full corpus; simplistic class suppression was deliberately **not** added because genuine wings must remain possible. No calibrated confidence score is invented.
- Implemented user-controlled correction path: review/select/reject import, hide/rename/delete/reorder/transform layers, layer-local alpha and depth edits, and a persisted `userCorrected` marker set by layer-local edits (cleared on undo to uncorrected state) so the UI distinguishes **Original source**, **AI-inferred (uncorrected)** and **AI-inferred origin · USER-CORRECTED** without altering the immutable original or erasing provenance.
