# Third-Party Notices

FabPoser integrates the components and model assets below. Code licenses, model weight licenses and
runtime notices are recorded separately.

## Tiefling (adapted source)

FabPoser adapts portions of the Tiefling renderer and inference workflow:

- Project: https://github.com/combatwombat/tiefling
- Inspected and pinned revision: `90095524e6f7b7b806e67a7379054c66d1b64a44`
- Original author notice: Copyright (c) 2024 Robert Gerlach
- License: MIT
- Upstream files inspected/adapted:
  - `site/public/js/tiefling/tiefling.js` — dense depth plane, shader displacement, pointer
    normalization/easing, focus/sensitivity controls, depth expansion and Turbo color-map concept.
  - `site/public/js/worker.js` — ONNX Runtime Web worker concept (input formatting, output
    normalization, WebGPU/WASM selection).
- FabPoser files derived from or adapted after Tiefling (each carries a provenance header):
  - `src/renderer/tiefling-compat/parallaxMath.ts`
  - `src/renderer/tiefling-compat/shaders.ts`
  - `src/renderer/depthMesh.ts`
  - `src/worker/depthWorker.ts`
  - `src/lib/preprocess.ts` (concept; rewritten with letterbox/inverse-padding math)
- Modifications: typed-array grid without nested arrays/objects, explicit Uniforms and finite guards,
  documented Strafe ↔ Rotate blend from Camera Movement, wider/documented edge preservation,
  straight-alpha RGBA passthrough, session cache keyed by model hash + provider + input size,
  validated WebGPU attempt with WASM fallback, strict tensor/output validation, stale-job and
  cancellation handling.
- Not copied from upstream: `node_modules`, minified dependencies, model binaries, sample artwork,
  PHP/Catbox sharing backend, bookmarklet, random sample startup, or automatic upload behavior.

MIT License text:

    MIT License

    Copyright (c) 2024 Robert Gerlach

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## Depth Anything V2 Small ONNX model (separate from code licenses)

- Model: Depth Anything V2 Small, quantized dynamic ONNX export
  (`public/models/depthanythingv2-vits-dynamic-quant.onnx`, git-ignored).
- Source used for download: Tiefling upstream at the pinned revision
  `90095524e6f7b7b806e67a7379054c66d1b64a44`, path
  `site/public/models/depthanythingv2-vits-dynamic-quant.onnx`.
- SHA-256: `df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22`
- Size: 27,084,785 bytes
- Recorded weight license: Apache-2.0 (Depth Anything V2 Small weights; the ONNX adaptation is
  redistributed by the MIT-licensed Tiefling project). The repository's own code license is not
  treated as the weight license. Commercial/acceptable-use terms should be reviewed against the
  official Depth Anything V2 model card before redistribution.
- Download path: `npm run fetch:model` (`scripts/fetch-model.mjs`) downloads the pinned registry file(s)
  (see the v0.9 artifact table below), verifies byte size and SHA-256, and writes them locally. The app
  starts offline with custom depth maps when the model files are absent and never uploads source art.
- Model input/output contract observed at runtime: input `image` float32 `[1,3,H,W]` RGB 0..1,
  output `depth` float32 normalized min/max; dynamic exports may return a square tensor smaller
  than the requested input (handled by inverse-letterbox resampling).

## npm dependencies (pinned in package.json / package-lock.json)

| Component | Version | Role | License (from package metadata) |
|---|---|---|---|
| three | 0.187.0 | Viewport / WebGL renderer | MIT |
| react, react-dom | 19.3.1 | Editor UI | MIT |
| onnxruntime-web | 1.31.1 | ONNX inference worker runtime (WASM/WebGPU) | MIT |
| vite | 8.4.3 | Build/dev server | MIT |
| @vitejs/plugin-react | 6.3.1 | React build plugin | MIT |
| vitest | 5.1.2 | Unit tests | MIT |
| typescript | 5.9.3 | Type checking | Apache-2.0 |
| playwright-core | 1.66.0 | Browser E2E tests using the installed system Chrome (no bundled browser) | Apache-2.0 |
| prettier | 3.10.3 | Formatting | MIT |

ONNX Runtime Web runtime files are copied from `node_modules/onnxruntime-web/dist` into
`public/ort/` by `scripts/copy-ort.mjs` (postinstall) and are git-ignored.

## Desktop host

- Microsoft.Web.WebView2 SDK `1.0.4402.50` (NuGet, Microsoft) in `desktop/FabPoser.Desktop`; uses the
  installed Evergreen WebView2 Runtime (Microsoft terms apply to the runtime). The SDK license and
  notice are shipped verbatim as `licenses/Microsoft.Web.WebView2.LICENSE.txt` and
  `licenses/Microsoft.Web.WebView2.NOTICE.txt`.
- The self-contained .NET 10 runtime shipped by the installer is covered by
  `licenses/dotnet-runtime.LICENSE.txt` and `licenses/dotnet-runtime.ThirdPartyNotices.txt`.
- Bundled frontend runtime notices are shipped verbatim under `licenses/`:
  `onnxruntime-web.LICENSE.txt` (ONNX Runtime, MIT, v1.31.1), `three.LICENSE.txt` (three.js, MIT,
  0.187.0), `react.LICENSE.txt`, `react-dom.LICENSE.txt`, `scheduler.LICENSE.txt` (React 19.3.1, MIT).
  The installer places `licenses/`, captured See-through `docs/third-party/see-through/` notices and
  `docs/evidence/v06-model-manifest.json` under the installed `docs/`/`licenses/` folders.

## v0.9.0 integrated model artifacts (separate weight licenses; no weights bundled)

| Artifact | Source URL / revision | Size (bytes) | SHA-256 | Recorded license |
|---|---|---:|---|---|
| Depth Anything V2 Small FP16 ONNX (`depthanythingv2_model_fp16.onnx`) | `https://raw.githubusercontent.com/combatwombat/tiefling/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/models/depthanythingv2_model_fp16.onnx` | 49,642,442 | `2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04` | MIT (Tiefling adaptation) / Apache-2.0 (Depth Anything V2 Small weights) |
| Depth Anything V2 Small dynamic INT8 ONNX (`depthanythingv2-vits-dynamic-quant.onnx`) | `https://raw.githubusercontent.com/combatwombat/tiefling/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/models/depthanythingv2-vits-dynamic-quant.onnx` | 27,084,785 | `df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22` | MIT (Tiefling adaptation) / Apache-2.0 (Depth Anything V2 Small weights) |
| Depth Anything 3 Small community ONNX export `model.onnx` | `https://huggingface.co/onnx-community/depth-anything-v3-small/resolve/0b6a7f3bf5595f9950b91389e0da3a0de130324c/onnx/model.onnx` | 640,691 | `396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a` | Apache-2.0 (community export metadata at pinned revision; upstream Depth Anything 3 Apache-2.0) |
| Depth Anything 3 Small community ONNX export `model.onnx_data` | `https://huggingface.co/onnx-community/depth-anything-v3-small/resolve/0b6a7f3bf5595f9950b91389e0da3a0de130324c/onnx/model.onnx_data` | 104,702,464 | `802bb24741e67f5bb2b369fc64d40afe11439cc895d676d658d65cfb75c9860f` | Apache-2.0 (same community export) |

Depth Anything V2 model card: `https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf`
(license metadata `apache-2.0`). Depth Anything 3 community export model card at the pinned revision
declares `license: apache-2.0`; its card was inspected via
`https://huggingface.co/onnx-community/depth-anything-v3-small/raw/0b6a7f3bf5595f9950b91389e0da3a0de130324c/README.md`.
The desktop host validates every download/install request against
`desktop/FabPoser.Desktop/model-catalog.json` (mirrored and test-locked to
`src/models/registry.ts`). Model weights remain explicit user downloads and are never bundled.
See-through captured license texts are shipped under `docs/third-party/see-through/` (source files:
`shitagaki-lab__see-through_fc4440db7c076518e313f378e28b1504e9886a95_LICENSE` and the paired
`*_LICENSE`/`*_NOTICE` files for the pinned model repositories), with the v0.6 model manifest at
`docs/evidence/v06-model-manifest.json`.

## v0.9.0 WebView2 bootstrapper

The installer bundles the official Microsoft Edge WebView2 Evergreen Bootstrapper downloaded from
`https://go.microsoft.com/fwlink/p/?LinkId=2124703`, verified at build time against SHA-256
`8d44f412d5e751fa5b8c894c4454897f575a9be2872d6a50a50df41bf9639309` and checked for a Microsoft
Authenticode signer. The bootstrapper is extracted temporarily only when the WebView2 Runtime is
absent; it is not part of the FabPoser license. See `docs/evidence/v090-installer-build.json` for
resolved URL, hash, and signer metadata recorded at build time.

## Turbo colormap polynomial

`src/lib/depth.ts` uses the published Turbo colormap polynomial approximation attributed to Anton
Mikhailov (gist `6a308c20e5129ac6866f3a46c6e3f078`) to build a 256-entry lookup table for detecting
and inverting Turbo-palette color depth maps. It is not used for grayscale maps. The constants are
a color-science formula reproduced here with attribution; replace with an explicit audited palette
table if strict redistribution provenance is required.

## Design and test tooling

- FigCraft: external UI design/prototyping tool used to author `design/FabPoser.figcraft`; not a
  runtime dependency and no FigCraft code is bundled.
- Test fixtures under `tests/fixtures/generated/` are synthetic images generated by
  `scripts/make-fixtures.mjs`; no third-party artwork is committed.

## v0.3.0 update (2026-12-16)

- **Depth fidelity / Tiefling parity:** Root causes of the v0.2 discrepancy were (1) the quantized ONNX model was used for WebGPU while upstream WebGPU loads the FP16 artifact; (2) FabPoser defaults differed (512 inference, sensitivity 1.0, expansion 4, 512 mesh, enhanced Strafe/edge shader) from Tiefling (1024, 0.5, 7, 1024 mesh, rotate-only shader with 0.02 edge band); (3) upstream leaves a 2–8 px zero border because model output (1022/504/756) is drawn unrescaled, while FabPoser now inverse-letterboxes properly.
- **Implemented:** provider-accurate model registry (DA2 Small FP16 WebGPU + dynamic-quantized INT8 WASM fallback, DA3 Small FP32 ONNX with external data + confidence map), artifact SHA-256 verification in worker, per-family preprocessing adapters, retained float32 raw depth + true 16-bit depth PNG export with JSON sidecar, separate inference vs output dimensions, Tiefling-compat default shader path vs Enhanced path, Tiefling-compatible defaults, automatic depth generation on import/drop with missing-model queue/auto-retry, Lock/Freeze View with immutable snapshots in both renderers, isolated offscreen export renderer (no live viewport mutation), PNG/JPEG/WebP/Depth16+sidecar/GLB 2.5D exports with resolution presets and per-project prefs, project schema v2 (v1 migration, float-depth hash verification), model manager UI, responsive fixes at 100/125/150% scaling.
- **Measured (AMD RX 6700 XT, Chrome 158 headless, Windows 10 19045):** live Tiefling deployed site tested with drag-drop local processing (no sharing/upload): 1024 fixture r=0.986 as-rendered / 0.991 after neutralising upstream's unrescaled 1022→1024 mapping; 512 fixture r=0.942 (effective upstream input clamped to 512). DA3 Small outputs inverse depth and is inverted into bright=near (r=0.88 vs DA2). Timing (WebGPU validated): DA2 FP16 1024 auto ~3.4 s wall (inference ~0.9–2.1 s), 768 0.27 s warm, 512 0.46 s; DA3 504 ~4 s cold, WASM DA3 6.5 s; DA2 INT8 WASM 1024 ~23 s. DirectML native (Microsoft.ML.OnnxRuntime.DirectML 1.24.4) session creation failed with DXGI 887A0004 (device unsupported) on this remote Win10 session; Windows ML not available on Win10 19045. No CUDA on this AMD system.
- **Excluded models:** DA3 Mono-Large (no validated ONNX export); See-through Marigold anime depth (Diffusers/PyTorch stack, OpenRAIL++ restrictions, preflight failed: no CUDA/PyTorch, Win10 AMD); Marigold V2 (Linux/CUDA + ~17 GB GPU requirement); Apple Depth Pro 2 (non-commercial research-only weights).
- **Limitations:** manual mask brush/depth painting, WebP lossless (Canvas encoder is lossy only), ORA/PSD layered export (no layer scene yet), EXR normals, native DirectML/WinML execution, stereo modes remain future work. Model manager installs via explicit 
pm run fetch:model CLI (hash-verified); no automatic downloads. GLB validated with Khronos glTF Validator (0 errors); PNG/JPEG/WebP/GLB decoded/validated in browser/tests. Independent code review requested via subagent.
- **Evidence:** docs/evidence/parity-comparison-sheet.png, parity-report.json, parity-1024.json, 03-e2e-evidence.json, 03-*.png, directml-benchmark.txt, 	ests/parity-output/live-default, live-1024. Unit tests 75/75; E2E v0.3 51/51; benchmark 60 fps avg on DA2 FP16 WebGPU 1024 with 1024 mesh. FigCraft updated (page 03, frames 03-freeze-and-model-manager, 03-export-workflow; docs/design/v03-*.png).

### v0.4 See-through boundary notice (no bundled weights)
- See-through code (https://github.com/shitagaki-lab/see-through): Apache-2.0.
- See-through anime Marigold weights (layerdifforg/seethroughv0.0.1_marigold): Apache-2.0 for authors' contribution; inherits OpenRAIL++-M restrictions.
- LayerDiff 3D weights (layerdifforg/seethroughv0.0.2_layerdiff3d): Apache-2.0 for authors' contribution; inherits CreativeML Open RAIL++-M / Open RAIL-M restrictions; commercial use permitted subject to inherited restrictions.
- Body-part parser (24yearsold/l2d_sam_iter2): Apache-2.0 (verify LICENSE/NOTICE at pinned revision before distribution).
No See-through weights are bundled, downloaded automatically, or uploaded; integration is descriptor/preflight only.


## v0.4.0 update (2026-12-17)

### Implemented
- Worker lifecycle hardening (protocol v3): init handshake, generation-tagged requests/responses, job IDs, stale generation/job rejection, recoverable vs fatal error classification, timeout/cancel by worker termination, init-timeout restart, busy-job guard in the worker, fresh generation after restart. Unit tests cover handshake, fatal restart, recoverable reuse, timeout restart, init timeout, stale events and model switching.
- Manual mask editor: immutable source pixels/alpha, separate mask buffer initialized from source alpha (or opaque fallback), soft 0-255 alpha, brush/eraser with size/hardness/opacity/flow and interpolated strokes, invert/threshold/feather/grow/shrink/edge-refine/background-key, import/export mask PNG, overlay previews, canonical pointer<->source transform independent of viewport/zoom/pan, 64 px tile before/after patches (single undoable op per stroke, bounded history), Escape cancels an in-progress stroke.
- Manual depth editor: raw/imported/user-edited/filtered/expanded/confidence assets kept separate; working depth map seeded from immutable raw; near/far/set/sample/smooth/sharpen/blur/flatten/erase brushes; source + depth-discontinuity + mask-guided edge-aware filters that do not leak across boundaries; region fill, remap/invert, cursor depth readout, near/far/edges overlays; 2K filter and 4K remap signature tests.
- Unified edit history: camera snapshots and mask/depth/scene commands share one deterministic undo/redo stack; scene commands store before/after clones; tiled patch commands restore only touched tiles; lock/freeze view still blocks camera undo while allowing edit undo.
- Layered 2.5D scene graph: versioned validated LayerScene with stable IDs, node types, provenance labels, per-layer visibility/lock/opacity/mask ref/source asset ref/transform/depth offset/revision/group, locked immutable original composite layer, cutout layer from mask using original pixels only, duplicate-by-reference, reorder/group/ungroup/delete, deterministic compositor, exact-front default-scene pass-through by reference, transparent disocclusion + amber gap diagnostic. Hidden pixels are never invented.
- Project schema v3: stores edited mask/working depth with SHA-256 hashes, scene graph, mode and selection alongside v2 fields; v1 and v2 fixtures migrate safely; future versions rejected; tampered/missing hashes and wrong buffer lengths rejected; source asset hash remains unchanged across edit/save/reopen/export.
- OpenRaster layered export (.ora): stored ZIP with mimetype first, stack.xml 0.0.3, per-layer RGBA PNGs (top-to-bottom order, names, opacity, visibility, lock), mergedimage.png and thumbnail. E2E verifies mergedimage.png RGBA equals FabPoser exact-front composite (0 mismatched bytes). PSD was not validated for real round-trip and EXR has no writer, so neither is claimed.
- See-through integration boundary: descriptor with pinned repo/component revisions, per-component licenses and inherited use restrictions, local preflight; current environment (Win10 19045, RX 6700 XT, no CUDA, ROCm not validated, Python 3.15 not 3.12 isolated) fails preflight honestly. No weights bundled/downloaded, no cloud fallback.
- UI: dedicated Camera/Viewport, Mask, Depth, Layers modes with mode bar, asset/layer tree on the left, 2D editor canvas in the center (zoom/pan/fit/100%/coordinate readout/overlay controls), tool/layer inspector on the right, undo/redo/Export, status bar with mode/tool/zoom/coordinates/unsaved; shortcuts 1-4, [ ], B, Esc, Ctrl+Z/Y. Existing v0.3 camera, freeze view, export dialog and exact-front behavior preserved.
- FigCraft page 04 added: v04-mask-editor, v04-depth-editor, v04-layers-ora frames; exports under docs/design/v04-*.png; editable file design/FabPoser.figcraft saved.

### Verification (observed)
- `npm run typecheck`: pass, 0 errors.
- `npm run test`: 16 files, 111/111 tests passed (new suites: canvasTransform, maskEditor, depthEditor, compositor, openRaster, seeThrough, editing/project v3; expanded worker lifecycle).
- `npm run build`: pass (tsc + Vite 8.4.3; app JS ~969 kB, worker ~426 kB, CSS ~38 kB).
- `npm run e2e` against preview build: **65/65 checks passed** (v0.3 regressions + v0.4 mask/depth/layers/ORA/schema v3 checks).
- `npm run desktop:build`: pass, 0 warnings, 0 errors; desktop host launch/smoke evidence in docs/evidence/v04-desktop-log.txt.
- Headless Chrome benchmark: 60 fps average on AMD RX 6700 XT (ANGLE D3D11), DA2 FP16 WebGPU 1024 depth, 1024 mesh, Tiefling-compat.
- Unit signature tests ran edge-aware 2048x2048 filter and 4096x4096 remap in the Vitest Node process; canvas interaction stays responsive via dirty-rect overlay uploads and tiled history patches (full-image copy only at stroke commit boundaries, not per pointer event).

### Evidence
- docs/evidence/v04-e2e-evidence.json (65/65 checks, exports, benchmark, env)
- docs/evidence/v04-01-depth-editor.png, v04-02-layers.png
- docs/evidence/v04-verification.md, docs/evidence/v04-review.md
- docs/design/v04-mask-editor.png, v04-depth-editor.png, v04-layers-ora.png
- tests/e2e-output/v04-saved.fposer, v04-tampered-mask.fposer

### Known limitations
- Manual 2D editing and layer transforms are deterministic 2D/2.5D operations on a single source image; they do not recover hidden geometry. Disocclusion is shown honestly as transparency/gap diagnostics.
- See-through real inference is not available/validated on this machine; only the adapter boundary, preflight, license metadata and tests are shipped. No Torch/CUDA/ROCm stack was installed.
- PSD/EXR export not claimed; no Blender/Krita round-trip was performed for ORA beyond archive/XML/PNG/composite validation inside this environment.
- Desktop host native Save dialog interaction still remains a manual QA step; atomically written smoke save and WebView2 launch are verified.

## v0.5 branding, themes & settings update (2026-12-17)

### Added
- **Branding assets:** Fposer icon now drives the browser favicon, titlebar mark, empty dropzone, Settings/About hero and Windows `.exe`/window icon (`public/branding/fposer-icon.png`, `favicon.png`, desktop `.ico`). The supplied `projectfile.png` is the project icon in the titlebar/empty document card/drop hint and is packaged as `desktop/FabPoser.Desktop/Assets/project-file.ico` + `.png`. The supplied `3dman_upscaled_4x.png` is optimized to `public/branding/app-background.jpg` and rendered as a blurred, slowly drifting backdrop behind glass panels with a theme-aware veil. The supplied `DEVEG LOGO.png` is trimmed to `public/branding/deveg-logo.png` and shown on a light plate under **"FabPoser created by"** in Settings → About.
- **Settings dialog:** new `Settings` titlebar action with Themes / Background / About tabs (Esc closes; Help also links to About). Background tab controls motion toggle, blur 0–16 px and visibility 20–100%, persisted in `localStorage["fabposer-backdrop"]`; `prefers-reduced-motion` disables drift automatically.
- **Themes (6):** new default **Fposer Ember** sampled from the Fposer icon (charcoal `#101114`/`#1d1e22`, orange `#ff9f1c`/`#fd8f04`, yellow `#f5c542`/`#fdc319`, warm cream `#f2ebd8`), classic **Dark** and **Light** kept as-is, plus Dribbble-research-inspired **Midnight Aurora** (violet dusk + cyan), **Ledger Warmth** (paper cream + sage + terracotta) and **Obsidian & Gilt** (black lacquer + editorial gold + muted jade). Themes stored per project and locally; unknown/missing values migrate to Ember; old projects keep Dark/Light. Research sources and palette rationale are documented in `docs/design/BRANDING-AND-THEMES.md`.
- **Tests/E2E:** new theme/backdrop/theme-persistence unit tests and E2E checks for default Ember theme, branding assets, 6 themes switching, background motion/reset and About credit/DEVEG logo. Unit tests 17 files / 115/115 pass; E2E 70/70 checks pass (60 fps benchmark); typecheck/build/format pass; desktop build + launch verified.
- **Evidence:** `docs/evidence/v05-settings-themes.png`, `v05-settings-about.png`, `v05-app-ember.png`, `docs/design/BRANDING-AND-THEMES.md`, and updated `design/FabPoser.figcraft` page 05.
## Branding assets (v0.5, user-supplied)

The app icon (`Fposer Icon.jpeg`), project icon (`projectfile.png`), background artwork (`3dman_upscaled_4x.png`) and credit wordmark (`DEVEG LOGO.png`) were supplied locally by the project author for use in FabPoser. Optimized derivatives live under `public/branding/` and `desktop/FabPoser.Desktop/Assets/`. Dribbble pages listed in `docs/design/BRANDING-AND-THEMES.md` were used only as design research references; no third-party imagery or theme files are bundled.

## v0.5 stereo & OpenRaster validation update (2026-12-17)

- **Tiefling stereo adaptation:** `src/renderer/stereo.ts` and the stereo compositor/live eye-target
  paths in `src/renderer/ViewportEngine.ts` adapt the dual-view stereo display concept from
  https://github.com/combatwombat/tiefling at the pinned revision noted above (MIT, Copyright (c)
  2024 Robert Gerlach): display modes Full/HSBS/FSBS/Anaglyph, two views with opposing horizontal
  pointer offsets, and 3D strength/eye-offset behavior. FabPoser uses separate eye render targets
  and its own shader for HSBS/FSBS/anaglyph composition, union-alpha red/cyan composition, lock
  snapshots, export and persistence; no upstream node_modules, build output, artwork or backend
  code is copied. The MIT notice earlier in this file remains applicable.
- **OpenRaster conformance tooling (not runtime dependencies):** OpenRaster 0.0.6 layout/layer-stack
  specifications and the official layer edit-locking extension were used to check the ZIP/XML/PNG
  output. `scripts/validate-ora.py` is an evaluation-only independent parser using Python stdlib
  and Pillow (Pillow is not bundled in the desktop app). Krita 5.3.2.1 was used locally through
  its non-interactive CLI to open/export and round-trip ORA fixtures; Krita is not bundled or
  redistributed. `scripts/evaluate-artwork.mjs` uses the already-installed Playwright/Chrome
  environment for local evaluation; no user artwork or review sheets are committed.


## v0.5.1 OpenRaster GUI validation tooling (2026-12-19)

- OpenRaster 0.0.6 layout/layer-stack specification remains the writer conformance target
  (evaluation only; no code bundled).
- Krita 5.3.2.1 (`C:\Program Files\Krita (x64)`) and GIMP 3.2.8
  (`C:\Users\Administrator\AppData\Local\Programs\GIMP 3`) were used as locally installed
  interactive GUI validation targets on FabPoser-exported ORA fixtures. Neither application is
  bundled, redistributed, linked as a dependency, or configured globally by FabPoser. Their own ORA
  export quirks (Krita 0.0.1 draft-style stack fields/thumbnail; GIMP missing version attribute and
  merged-image discrepancy) are documented in `docs/evidence/v051-ora-interoperability.md`.
- Python Pillow used by `scripts/validate-ora.py` is an evaluation-only dependency, not shipped in
  the desktop app. FabPoser source art/model weights are unchanged and no third-party model was
  added for v0.5.1. See-through v0.6 licensing audit is recorded in the v0.6 section below; no
  See-through weights are bundled or downloaded by FabPoser.

## v0.6.0 See-through Anime Reconstruction - exact provenance & license audit (2026-12-20)

**No See-through code archive, model weights, artwork or temporary worker output is bundled,
committed, redistributed or auto-downloaded by FabPoser.** The material below is a provenance and
terms audit for an explicit, user-installed optional backend plus the pinned constants/manifest in
`src/models/seeThrough.ts`, `src/models/registry.ts`, `worker/seethrough/` and
`docs/evidence/v06-model-manifest.json`. Real inference is blocked on the current host; see
`docs/evidence/v06-backend-preflight.md`. This is not legal advice.

### Upstream code (inspected/reference only; not bundled)

- Component: See-through (`https://github.com/shitagaki-lab/see-through`)
- Pinned revision: `fc4440db7c076518e313f378e28b1504e9886a95`
- License: Apache-2.0. The LICENSE file was retrieved from the pinned raw upstream file and saved
  LF-verbatim at `docs/third-party/see-through/shitagaki-lab__see-through_fc4440db7c076518e313f378e28b1504e9886a95_LICENSE`
  (11,357 bytes, SHA-256 `c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4`).
- Attribution: retain copyright, license text and NOTICE requirements when reusing code. The
  worker calls a user-installed upstream checkout at the pinned revision; FabPoser does not
  vendor or redistribute upstream code.
- Actual paths at this revision: `inference/scripts/inference_psd_quantized.py`,
  `common/utils/inference_utils.py`, `common/utils/io_utils.py`, `common/utils/cv.py`,
  `common/assets/bodytags_v3.json` (the task brief referenced older `inference/utils/` paths).

### Model weights - exact individual pins (never bundled; explicit manual install only)

All repository IDs, revisions, file paths, byte sizes and SHA-256 values are recorded in
`docs/evidence/v06-model-manifest.json` (including every config/tokenizer/LICENSE/NOTICE file) and
mirrored in `worker/seethrough/model_pins.json`. Verbatim LICENSE/NOTICE files fetched at each
pinned model revision are stored under `docs/third-party/see-through/` using exact file names
`<org>__<repo>_<revision>_LICENSE` and `..._NOTICE`.

1. **Anime Marigold depth (baseline)** - `layerdifforg/seethroughv0.0.1_marigold` @
   `4f4ffc46050b6feb764b628859968a26e76e6b6a`
   - See-through authors' contribution: Apache-2.0.
   - Inherited terms: Marigold Depth v1.1 **OpenRAIL++-M** and Stable Diffusion 2
     **CreativeML Open RAIL++-M** (including Attachment A use-based restrictions).
   - Captured LICENSE (39,470 bytes) and NOTICE (1,909 bytes).
   - Note: upstream `--quant_mode none` REPO_MAP aliases `24yearsold/seethroughv0.0.1_marigold`;
     Hugging Face reports the same commit `4f4ffc46050b6feb764b628859968a26e76e6b6a` for both
     repositories during this audit.
2. **Marigold depth NF4** - `24yearsold/seethroughv0.0.1_marigold_nf4` @
   `e53b344b5aa5beec7c141bd5601decaaff0898c9`
   - NF4 derivative of the pinned Marigold weights; See-through contribution Apache-2.0; inherits
     OpenRAIL++-M / SD2 Attachment A restrictions.
   - Captured LICENSE (39,476 bytes) and NOTICE (2,126 bytes).
   - Pinned weights (2.65 GB class) include `text_encoder/model.safetensors` 264,872,716 B,
     `unet/diffusion_pytorch_model.safetensors` 1,494,967,495 B and
     `vae/diffusion_pytorch_model.safetensors` 167,335,590 B (exact SHA-256 in manifest/model_pins).
3. **LayerDiff 3D (baseline)** - `layerdifforg/seethroughv0.0.2_layerdiff3d` @
   `4477e6ce529bc6a141732e1a55a4932176db3b89`
   - See-through authors' contribution: Apache-2.0.
   - Inherited terms: Animagine XL 4.0 / Stable Diffusion XL 1.0 **CreativeML OpenRAIL++-M**,
     LayerDiffuse **CreativeML Open RAIL-M**, and SDXL-VAE-FP16-Fix **MIT**.
   - Captured LICENSE (43,567 bytes) and NOTICE (2,321 bytes).
4. **LayerDiff 3D NF4** - `24yearsold/seethroughv0.0.2_layerdiff3d_nf4` @
   `96f9311ff449dc86cfaba101ce4dfb4fd4958b80`
   - NF4 derivative of pinned LayerDiff 3D; inherits the same OpenRAIL++-M / Open RAIL-M / VAE MIT
     terms; See-through contribution Apache-2.0.
   - Captured LICENSE (43,573 bytes) and NOTICE (2,568 bytes).
   - Pinned weights (3.71 GB class) include `text_encoder/model.safetensors` 124,089,024 B,
     `text_encoder_2/model.safetensors` 485,089,576 B,
     `trans_vae/diffusion_pytorch_model.safetensors` 210,639,792 B,
     `unet/diffusion_pytorch_model.safetensors` 2,774,123,207 B and
     `vae/diffusion_pytorch_model.safetensors` 167,335,590 B (exact SHA-256 in manifest/model_pins).
5. **Body-part parser (optional annotator)** - `24yearsold/l2d_sam_iter2` @
   `0b0608310fb7a89e32ecd7397147a249540cf1e7`
   - Apache-2.0 per model LICENSE/NOTICE; derived from SAM-HQ (ViT-H) and SAM under Apache-2.0;
     retain attribution/NOTICE. Captured LICENSE (11,357 bytes) and NOTICE (1,672 bytes); weight
     `checkpoint-18000.pt` 1,294,766,917 B (exact SHA-256 in manifest).
   - Not loaded by `inference_psd_quantized.py` at this revision (separate optional annotators).

### Use-based restrictions / commercial-use clarification

The upstream authors' position in
`https://github.com/shitagaki-lab/see-through/issues/43` is that commercial use is permitted for
the released weights, **but the two OpenRAIL-derived model families require the applicable use
restrictions to be included in enforceable terms governing use when weights are distributed or
hosted as a service**. A generic Apache-2.0 label or README statement is not a substitute for the
inherited OpenRAIL terms and notices. FabPoser displays the terms/restrictions and captured
LICENSE/NOTICE references, requires explicit acknowledgment before revealing manual install
commands/package import, and does not bundle or silently download weights. Anyone deploying a
hosted compute service must include the applicable restrictions in their enforceable terms; consult
counsel.

### Third-party tooling referenced by optional worker/evaluation paths (not bundled)

- `psd-tools[composite]==1.14.2`, `diffusers==0.37.0`, `torch==2.8.0+cu128`,
  `bitsandbytes==0.49.2`, Python 3.12 and upstream requirements are user-installed only on a
  compatible host; none are installed by FabPoser or committed here.
- Pillow is present locally only for evaluation/worker normalization tests and is not bundled in
  the desktop application.

## v0.6.1 See-through deployment, transport and PSD normalizer notes (2026-12-20)

- No new third-party code or model weights are bundled/committed. `worker/seethrough/server.py`,
  `install_models.py`, deploy Dockerfile/compose/install script and test helpers use Python stdlib
  plus the existing pinned upstream/Python dependencies listed above; test-only TLS certificate
  generation uses the host's `cryptography` package in a temporary directory and writes no certs
  into git.
- Captured upstream requirement files from pinned `fc4440db7c076518e313f378e28b1504e9886a95` are
  committed under `worker/seethrough/deploy/` for reproducibility:
  - `upstream-requirements.txt` SHA-256 `587cccf76bea860cbfd843d2256c3f16298b482267a59bd5f95f8001c3fec915`
  - `upstream-requirements-inference-bnb.txt` SHA-256 `ce8735f1b23b20c342ea758b69fc0df3bf0ada0f9e6071ea890300c083c9098a`
  Exact pins include torch 2.8.0+cu128/torchvision 0.23.0+cu128/torchaudio 2.8.0+cu128,
  diffusers 0.37.0, transformers 5.0.0, accelerate 1.13.0, safetensors 0.7.0, numpy 2.2.6,
  pillow 12.1.1, psd-tools[composite] 1.14.2, bitsandbytes 0.49.2, and pinned timm git revision.
  **Observed external caveat:** `psd-tools[composite]==1.14.2` was not available from this host's
  configured PyPI index; controlled PSD fixture tests used psd-tools 1.28.0 in a temporary target.
  Deployment must resolve the exact pinned version or provide an approved artifact mirror.
- `model_pins.json` now also records the complete pinned `24yearsold/l2d_sam_iter2` snapshot at
  revision `0b0608310fb7a89e32ecd7397147a249540cf1e7` (Apache-2.0 LICENSE/NOTICE retained and pinned;
  `checkpoint-18000.pt` 1,294,766,917 B / SHA-256
  `dda82b916f6c340bc5a6c3a077ff1214f9906906abe3707b1076d55b508f253f`). Weights are never bundled;
  `install_models.py` downloads only after explicit operator action.
- Inherited OpenRAIL++-M / Open RAIL-M use restrictions still apply to Marigold/LayerDiff weights;
  see the v0.6.0 sections above and captured LICENSE/NOTICE texts. No legal advice is provided.

### v0.6.1 real-backend validation additions (2026-12-20/21)

- No additional weights, artwork, binaries or packaged third-party runtime libraries are added to
  Git by the validation work. The validated Windows ROCm environment (`torch 2.14.0+rocm10.2.0`,
  `torchvision 0.29.0+rocm10.2.0`, ROCm 10.2.0 runtime components, `bitsandbytes 0.51.0`, AMD
  device wheels, diffusers/transformers/psd-tools etc.) was installed outside the repository into
  a temporary isolated venv from public indexes; `worker/seethrough/deploy/requirements-rocm102-win.txt`
  records only pins and index URLs, not redistributed code. Operators remain responsible for
  those packages' licenses and notices.
- The compatibility launcher `worker/seethrough/run_upstream_quantized.py` executes the pinned
  Apache-2.0 upstream script with an in-memory bounds clamp and ROCm-only diffusers attention/offload
  shims; the chunked SDPA processor follows diffusers 0.37.0 (`Apache-2.0`) `AttnProcessor2_0`
  structure. Upstream See-through and diffusers attribution remains as recorded in the v0.6.0
  sections above.
- Evaluation artwork used locally was limited to CC0 1.0 public-domain files (`Anime_girl_publicdomainq.png`
  by oksmith/publicdomainq.net via Wikimedia Commons/Openclipart; `Red_suit_anime_girl.png` by jsks/
  Pixabay via Wikimedia Commons). Original bytes and large evaluation outputs are not committed or
  redistributed in this repository; hashes, license metadata and observed quality notes are in
  `docs/evidence/v061-real-artwork-evaluation.md`. Model outputs remain subject to the inherited
  weights terms above; no recovered-truth claim is made.

## v0.9.1 WebView2 offline standalone installer and signing tooling

- **Offline WebView2 Evergreen Standalone Installer x64** is staged only in the separate `-offline` installer variant from the official Microsoft link `https://go.microsoft.com/fwlink/?LinkId=2124701`, resolved to `MicrosoftEdgeWebView2RuntimeInstallerX64.exe` (295,200,992 bytes, file/product version 1.3.329.19, SHA-256 `3676000d661ef2532b384d985c4e508862f3f7c0426a9e7c66895c28d9f0c8ac`, Authenticode signer Microsoft Corporation). It is a separate larger Microsoft runtime installer, not a renamed online bootstrapper; it is not covered by FabPoser's license and is installed only when WebView2 Runtime is absent. The shared Runtime is never uninstalled by FabPoser.
- **Windows SDK SignTool** is used only at build time for Authenticode signing if configured; it is not redistributed with FabPoser. No signing private keys or certificates are included in the repository or installer; production signing credentials are external/operator-provided.

## v0.9.2 update (2026-12-23)

No new third-party libraries, model weights or artwork were added in v0.9.2. The Model Library projects the existing registry and the native host retains the same embedded model-catalog pin; WebView2/.NET/Inno Setup packaging terms above are unchanged. The offline/online installers still ship no model weights, credentials or private certificates.

## v0.10.0 update (2026-12-24)

No new third-party runtime libraries, model weights, code or artwork were added in v0.10.0. The animation foundation (`src/animation/`) is original FabPoser TypeScript code using the existing React/Three.js toolchain; research-only upstream repositories/models (Rigby2D, 2DAutoRigger, Rig-C, AniCraft/PhotoCraft/VectorCraft inspection references, Depth Anything/SAM/BiRefNet/LaMa/RTMPose/DWPose/TRELLIS/Hunyuan3D/UniRig etc.) were audited by citation/link only in `docs/research/` with no code or weights copied. Installed ArtCraft applications/CLIs under `C:\Program Files\ArtCraft` (PhotoCraft 0.24.6, AniCraft 0.3.0, VectorCraft 0.27.0, DesignCraft, FilmCraft; TextureCraft/Craft Anything outside that folder) remain operator-installed tools, not bundled or invoked by the application; the optional offline CLI handoff probe (`scripts/artcraft-handoff-probe.py`) writes only ignored synthetic outputs under `FposerLabs/` and redistributes nothing. Offline corpus/contact-sheet processing uses locally installed Python/Pillow/numpy only and never commits private `FposerLabs/` artwork or model weights. FigCraft companion design is authored in the authorized `I-Total-Transfer-FigCraft` root; repository `design/FabPoser.figcraft` was not modified. Prior attribution and OpenRAIL/Apache/MIT notices remain unchanged.
