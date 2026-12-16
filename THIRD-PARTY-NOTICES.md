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
- Download path: `npm run fetch:model` (`scripts/fetch-model.mjs`) downloads only this pinned URL,
  verifies the SHA-256 and writes the file locally. The app starts offline with custom depth maps
  when the model file is absent and never uploads source art.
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
  installed Evergreen WebView2 Runtime (Microsoft terms apply to the runtime). The SDK license is
  provided by the NuGet package and should be included in distribution notices.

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
