# v0.6.1 Real Artwork Evaluation (CC0)

**Date:** 2026-12-20  
**Scope:** qualitative + quantitative review of normalized packages produced by the genuine pinned See-through pipeline on this host (30-step NF4 runs, 512 px LayerDiff / 512 px depth). This is an honest capability evaluation, not a claim of recovered truth or production-grade matting.

## Corpus and license handling

Only CC0 1.0 public-domain artwork was used, downloaded locally into temp storage. Original artwork bytes and large evaluation grids are **not committed**; they live under git-ignored `tests/e2e-output/real-inference/` and local temp paths. Metadata:

| ID | File | License | Author / Source | SHA-256 | Size |
|---|---|---|---|---|---|
| `publicdomainq-girl` | `Anime_girl_publicdomainq.png` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | oksmith / publicdomainq.net (via Openclipart), Wikimedia Commons `File:Anime_girl_publicdomainq.png` | `d51fea3bef4cce76b07755a67de454a288be47d81a6fb87f29723ccbf8a765e2` | 1570x2400 RGBA, transparent background |
| `red-suit` | `Red_suit_anime_girl.png` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | jsks (Pixabay), Wikimedia Commons `File:Red_suit_anime_girl.png` | `0a0264ce745f8a8004fcddb84dd408c6e8549d64c29e526a2536058bf4387fb3` | 3203x2212 RGB, opaque speed-line background |

No private artwork was uploaded anywhere; all inference ran locally with Hugging Face/transformers/diffusers offline variables and telemetry disabled.

## Run summary

Both production runs used the real pinned upstream `fc4440db7c076518e313f378e28b1504e9886a95`, NF4 profile `low` weights verified by SHA-256, 30 diffusion steps, seed 42, `--save_to_psd`, and the ROCm compatibility launcher (resident GPU + chunked SDPA + clamped head crop). Full timings/hashes are in `docs/evidence/v061-real-inference-results.json` and `docs/evidence/v061-real-backend-validation.md`.

| Run | Source | Wall | Peak VRAM | Normalized layers | Composite RGB MAE on union (0-255) | Alpha IoU @10 | Alpha MAE |
|---|---|---:|---:|---:|---:|---:|---:|
| `anime-girl-512-s30c` | publicdomainq-girl | 723.4 s | 4.52 GB | 14 | 37.32 | 0.883 | 0.081 |
| `red-suit-512-s30` | red-suit | 707.5 s | 4.52 GB | 15 | 124.76 | 0.446 | 0.652 |

Layer enumeration from real PSD -> normalized packages (bottom to top):
- **publicdomainq-girl (14):** `back hair`, `headwear`, `earwear`, `neck`, `topwear`, `ears`, `face`, `mouth`, `handwear`, `eyewhite`, `irides`, `eyebrow`, `eyelash`, `front hair`.
- **red-suit (15):** `wings`, `handwear`, `topwear`, `neck`, `back hair`, `ears`, `face`, `nose`, `mouth`, `eyewhite`, `irides`, `eyebrow`, `eyelash`, `headwear`, `front hair`.

## publicdomainq-girl (transparent background) - usable semantic decomposition with defects

**Observed positives (from layer grid and composite-vs-source sheet):**
- Real semantic decomposition into 14 editable parts with recognizable hair, headwear/bow, face, eye components, mouth, skin/neck, clothing and hand layers.
- Layer bounds and depth ranges are source-aligned at 1570x2400; depth maps are non-constant and ordered plausibly (e.g. front hair median ~30 near, back hair median ~240 far).
- Normalized composite largely aligns with the original artwork position/proportions; alpha coverage closely follows the transparent source (alpha IoU 0.883). The unmodified source stays untouched separately in FabPoser; the AI-inferred reconstruction composite is accurately labelled as inferred.
- In the built app, the real 14-layer package was imported, edited (per-layer alpha/depth/transform), saved/reopened, camera-rendered and exported; see `v061-real-ui-validation.json`.

**Observed defects / honest caveats:**
- Some layers carry color/semantic bleed or stray regions (for example the back-hair layer appearance and edge halos differ from the original artwork), and fine line-art edges are not perfectly matted.
- 512 px inference is upsampled to full source resolution, so silhouettes and small features are soft compared with the 1570x2400 original.
- Composite RGB MAE 37.32/255 reflects real reconstruction differences (including layer opacity/order mixing), not pixel-exact recovery. This is a visibly good exploration result, not lossless layer recovery.

## red-suit (opaque speed-line background) - character parts useful, background handling fails

**Observed positives:**
- The pipeline still finds meaningful character semantics: face, nose, mouth, eyes (eyewhite/irides/eyelash/eyebrow), ears, front/back hair, headwear (hair clips), neck, topwear and hand/armwear regions; the head-crop clamp fix is exercised by real non-square 3203x2212 head layers.
- Character-part positions align with the original character on the full source frame; each layer has a real depth map.

**Observed defects / honest caveats:**
- The opaque radial speed-line background is interpreted as a large `wings` layer (33% coverage) instead of background; white speed-line/halo remnants appear in the composite. The normalized composite drops most of the original background, giving alpha coverage ~0.446 vs source 1.0 and high RGB MAE 124.76.
- The pointing-hand/sleeve areas split across `handwear` and `topwear` with some bleed; fine red-suit edge details are approximate.
- Conclusion: upstream See-through is not a general background-removal/matting solution for arbitrary opaque-background illustrations; transparent or pre-isolated characters are the appropriate input. The app must keep presenting these layers as AI-inferred, selectable/rejectable, and never as recovered truth.

## How metrics were produced

`scripts/evaluate-seethrough-outputs.py` loaded each normalized package and source, validated the package, recomputed per-layer alpha coverage/bounds/depth statistics, composited the layer stack bottom-to-top with alpha, and compared against the original source (RGB MAE on the alpha union and overall, alpha IoU at threshold 10, alpha MAE). It wrote `evaluation.json`, `composite-vs-source.png`, `layer-grid.png`, layer alpha/depth grids and composite/alpha comparison images under the git-ignored run directories (`tests/e2e-output/real-inference/<run>/eval/`). Values quoted above are copied from those `evaluation.json` outputs; no metric is estimated.
