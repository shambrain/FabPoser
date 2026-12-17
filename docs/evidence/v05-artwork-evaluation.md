# FabPoser v0.5 real-illustration evaluation (2026-12-17)

## Authorization, privacy and scope

- Corpus location: local, untracked **`FposerLabs/`** directory in the user's workspace. These are
  user-supplied project-local art files, explicitly used only for this local evaluation. No
  third-party license is asserted by this document; originals remain with their author/owner.
- **No source artwork is committed, copied into `public/`, uploaded or redistributed by this
  evaluation.** The evaluation harness writes exports, app screenshots and review sheets only to
  git-ignored `tests/e2e-output/artwork-eval/`. Only hashes, dimensions, alpha statistics and
  metrics are stored under `docs/evidence/`.
- Excluded from the evaluation corpus: `FposerLabs/projectfile.png` (branding/project icon asset,
  not an illustration) and `FposerLabs/GenerateImage_lxs2vhmh_parallax_view.png` (an existing app
  export, not a source illustration).
- Environment: Windows 10 build 19045, AMD Ryzen 5 7600X, AMD Radeon RX 6700 XT 12 GB, Chrome 159
  headless (`ANGLE (AMD, AMD Radeon RX 6700 XT ... Direct3D11 vs_5_0 ps_5_0)`), WebGPU adapter
  `amd` / `rdna-2`, production `dist/` served by `vite preview` at `http://localhost:4173/`.
- Method: `scripts/evaluate-artwork.mjs` drives the actual built app through Playwright for each
  source: import via the image picker path, wait for automatic Depth Anything V2 Small FP16 WebGPU
  depth generation, capture an app screenshot, export native Exact Front PNG, then export
  Tiefling Parallax Full, stereo HSBS, stereo Anaglyph and Orbitable 2.5D three-quarter at the 50%
  export preset (transparent background). `scripts/build-artwork-sheets.py` independently compares
  every Exact Front export against the source with Pillow, computes telemetry and builds local
  visual review sheets.
- Source integrity: for every item the original file SHA-256, byte size and mtime were unchanged
  after the session (`7/7`), with `0` page errors.

## Corpus and scenarios

| ID | Local source | Dimensions | Bytes | SHA-256 (first 16) | Source alpha (transparent fraction / partial px) | Scenario | Status / authorization |
|---|---|---|---|---|---|---|---|
| `champ` | `FposerLabs/champ.png` | 1024×1024 | 585,868 | `3cc098130d241128` | 0.0000 / 0 | Opaque square RGB illustration | User-supplied local / evaluation-only |
| `default-large` | `FposerLabs/DEFAULT.png` | 2164×2159 | 3,221,358 | `ed268ee3aa71e96c` | 0.0000 / 0 | Large opaque RGBA illustration | User-supplied local / evaluation-only |
| `full-test-wide` | `FposerLabs/Full test by auto assignign and creating objects with masking.png` | 2063×1286 | 2,114,777 | `d42a8ac7bdcfc308` | 0.0000 / 0 | Wide opaque RGBA illustration | User-supplied local / evaluation-only |
| `tempjet` | `FposerLabs/tempjet.png` | 1024×1024 | 747,146 | `a344c9f76573076e` | 0.5358 / 4,410 | Transparent vehicle cutout | User-supplied local / evaluation-only |
| `sss2` | `FposerLabs/sss2.png` | 768×768 | 359,885 | `f61ae2264573e967` | 0.5903 / 2,881 | Non-power-of-two transparent illustration | User-supplied local / evaluation-only |
| `benjamin` | `FposerLabs/rabbit with objects/Benjamin.png` | 1024×1024 | 259,700 | `72b80a5c7a42a464` | 0.8311 / 5,259 | Transparent character with objects | User-supplied local / evaluation-only |
| `hammer` | `FposerLabs/rabbit with objects/hammer.png` | 1024×1024 | 236,730 | `f6507f32627522b7` | 0.7715 / 63,598 | Transparent prop/character with soft partial-alpha edges | User-supplied local / evaluation-only |

Full SHA-256 values, source paths, export hashes/dimensions, alpha counts and per-item metrics are
in `docs/evidence/v05-artwork-eval-results.json`.

## Observed results (actual built app)

All seven items completed import → automatic depth → camera/stereo/orbit export with `59.9 fps`
live preview, `0` uncaught page errors, and unchanged source hashes. Auto depth used
`da2-vits-fp16 (fp16)` with `WebGPU validated`; the first cold inference took 3.53 s wall and warm
runs 0.60–1.09 s wall (reported model inference 0.51–0.58 s, output 512×512 for 1024 inference,
inferred at 1024×1024).

| ID | Exact Front export | Exact Front vs source RGBA | Native export dims | Depth ready (wall) | HSBS half mean abs diff | Orbit 3/4 (yaw/pitch · warning · amber exported) | Live fps |
|---|---|---|---|---|---|---|---|
| `champ` | `champ_front_exact.png` | **0 mismatched bytes** | 1024×1024 | 3526 ms | 5.125 | 24° / 8° · warning shown · 0 | 59.9 |
| `default-large` | `DEFAULT_front_exact.png` | **0 mismatched bytes** | 2164×2159 | 1091 ms | 5.046 | 24° / 8° · warning shown · 0 | 59.9 |
| `full-test-wide` | `..._front_exact.png` | **0 mismatched bytes** | 2063×1286 | 977 ms | 0.665 | 24° / 8° · warning shown · 0 | 59.9 |
| `tempjet` | `tempjet_front_exact.png` | **0 mismatched bytes** | 1024×1024 | 688 ms | 5.675 | 24° / 8° · warning shown · 0 | 59.9 |
| `sss2` | `sss2_front_exact.png` | **0 mismatched bytes** | 768×768 | 600 ms | 1.374 | 24° / 8° · warning shown · 0 | 59.9 |
| `benjamin` | `Benjamin_front_exact.png` | **0 mismatched bytes** | 1024×1024 | 636 ms | 2.939 | 24° / 8° · warning shown · 0 | 59.9 |
| `hammer` | `hammer_front_exact.png` | **0 mismatched bytes** | 1024×1024 | 636 ms | 2.148 | 24° / 8° · warning shown · 0 | 59.9 |

Notes from the exported artifacts:

- **Exact Front:** `7/7` exports were pixel-identical to the decoded source RGBA at native
  dimensions, including the 2164×2159 and 2063×1286 large files and transparent/partial-alpha
  sources. Source alpha and RGB channels round-tripped byte-for-byte (0 mismatched bytes in every
  case).
- **Partial alpha / transparency:** transparent and partial-alpha sources preserved alpha in
  Parallax, HSBS and Orbit exports. The orbit export contains `0` amber diagnostic-overlay pixels;
  gap diagnostics are UI-only as intended.
- **Stereo:** HSBS exports showed nonzero left/right-eye differences on all seven illustrations
  (mean absolute channel difference 0.665–5.675 between halves, consistent with strength 0.04
  default/off-center pointer steering). Anaglyph exports retained transparency union alpha without
  checkerboard/UI pixels.
- **Orbitable 2.5D:** the three-quarter preset produced yaw 24° / pitch 8°, displayed the bounded
  2.5D reconstruction warning on every item, and did not export amber gap diagnostics. Large
  opaque images and cutouts remained interactive at 59.9 fps in the preview.
- **Visual review:** local sheets were inspected for all items; opaque and wide illustrations show
  parallax planes moving relative to the character/background, cutouts preserve clean checkerboard
  edges, and the HSBS/Anaglyph panels visibly differ as dual-view presentation rather than a
  reconstructed back view. No hidden geometry or invented side content is presented as recovered
  truth.

## Local review sheets (not committed)

Per-item review sheets and the corpus contact sheet were generated from the actual exports on
this machine:

- `tests/e2e-output/artwork-eval/sheets/<id>-review-sheet.png` for all seven IDs above — each has
  six panels: original local source, Exact Front export, Full Parallax, HSBS, Anaglyph, and Orbit
  3/4, with checkerboard transparency background and measured labels.
- `tests/e2e-output/artwork-eval/sheets/corpus-contact-sheet.png` — seven Parallax contact
  thumbnails (shown to the reviewer locally).
- App screenshots: `tests/e2e-output/artwork-eval/<id>-app.png`.
- Raw local exports: `tests/e2e-output/artwork-eval/<id>-{front,parallax,hsbs,anaglyph,orbit}.png`.

These paths are inside `.gitignore`d `tests/e2e-output/` and are **not** committed because they
contain the user's private artwork.

## Reproduction and limitations

```powershell
npm run preview                 # serve built dist/ on :4173
node scripts/evaluate-artwork.mjs
python scripts/build-artwork-sheets.py
```

- Parallax/HSBS/Anaglyph/Orbit review exports use the app's 50% export preset (for example
  1024² → 512², 2164×2159 → 1082×1080) so local review sheets stay bounded; Exact Front was
  additionally exported and pixel-verified at full native resolution for every item.
- Automatic depth generation uses the app's configured 1024 inference / model output size; depth
  quality is the model's, not a manual correction. No claim is made that inferred depth is
  physically exact.
- The local artwork is authorized only for evaluation on this machine; do not redistribute the
  review sheets or originals.

Evidence: `docs/evidence/v05-artwork-eval-results.json`,
`tests/e2e-output/artwork-eval/results.json` (local detailed copy).
