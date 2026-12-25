# FabPoser Execution State

**Last updated:** 2026-12-25
**Repository:** https://github.com/shambrain/FabPoser  
**Default branch:** main

## Current checkpoint

- **Product/research foundation:** committed (`db166d2`).
- **FigCraft design source + handoff:** repository `design/FabPoser.figcraft` remains untouched (configured FigCraft automation root `C:\Users\Administrator\I-Total-Transfer-FigCraft` excludes the repository); compatible companion authored in the authorized root during v0.10 (`docs/design/v010-animation-workspace-handoff.md`, `docs/design/v010-*.png`); v0.11 did not modify FigCraft files.
- **Current application implementation:** **v0.11.0 rendered skeletal animation + Motion Map first slice** on `feat/v0.11-rendered-rig-animation` from verified main `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0`: hierarchical FK bones with bind/inverse-bind/limits; linear-blend-skinned stored weighted meshes plus deterministic implicit rigid-region mesh; two-bone IK with target/reachability/limits; rig/bone/joint/weight/influence editing with direct stage handles; bone+camera track recording/playback; existing `OrbitSettings` flat-scene affine camera applied to stage/hit-testing/exports; transparent evaluated PNG frame-sequence export; binary v5 save/reopen; public synthetic humanoid/aircraft/creature fixtures + contact sheets; private FposerLabs character/aircraft inspection; measured performance; CI portability repairs (TLS key perms/Python pins/fetch ordering; software WebGPU adapters route to WASM fallback). **Motion Map first slice (2026-12-25):** Artist mode default with hidden bone hierarchy; persistent `fabposer-motion-profile` v1 in the existing binary v5 animation bundle; stable Body/Head/Hand/Foot handles; direct hand drag through existing two-bone IK; bend preference; Stay in Place planted contacts; searchable Settings-based Advanced controls and existing rig editor on the same data. Version `0.11.0`; default Camera editor and v0.10 features retained. Last full pre-slice CI run `51614400705` passed web + Windows; slice CI/review closeout tracked below.
- **Current release gate (2026-12-25 v0.11.0 + Motion Map slice):** format/typecheck PASS; unit **54 files / 373 tests**; build PASS (97 modules); desktop build 0 warnings/0 errors; v0.10 Animation E2E **43/43**; v0.11 Animation E2E **45/45**; Motion Map E2E **18/18**; desktop Animation Lab smoke **12/12**; existing browser E2E **165/165** local WebGPU rerun after early-paint poll fix; private corpus **12/12** baseline evidence retained. Evidence: `docs/evidence/v011-motion-map-README.md`, `v011-motion-map-e2e.json`, `v011-motion-map-*.png`, existing v0.11 evidence. Final CI outcome on slice commit is recorded in `v011-final-regression.md` / PR #2.
- **Next highest-priority action:** obtain green CI + independent read-only review for Motion Map slice, then implement Motion Board/Beat Strip (Gate 3) with canonical pose/key conversion and save/reopen tests; continue Frame Deck/Motion Recipes/optional licensed AI adapters; close external release gates (production signing, clean-VM, second-PC remote TLS, human panel, NVIDIA/Linux/CUDA/BF16, literal VHD disk-full/power-loss); obtain FigCraft repository sync authorization.

## Current product decisions

- Product promise: **Move the camera. Keep the artwork.**
- First renderer: Tiefling-compatible fast depth parallax using Three.js, a dense textured mesh, per-vertex depth and focus-relative shader displacement.
- First automatic depth candidate: Depth Anything V2 Small ONNX via ONNX Runtime Web worker; WebGPU after a real capability/inference probe, WASM fallback.
- Tiefling Parallax remains available after true orbit is implemented.
- Second renderer: actual bounded 2.5D camera orbit around a pivot using the same image/depth assets.
- Later anime path: See-through semantic layer decomposition.
- Source artwork is immutable; camera changes never call image generation.
- CPU/custom-depth/flat editing/export remain available if no AI model or accelerator is available.
- Desktop shell: Tauri 2/Rust is provisional, not a mandate. A measured .NET 10 WinUI/WPF + WebView2 host comparison is allowed.
- Visual Studio is installed/enabled and is a first-class debugging/profiling/native engineering tool.
- FigCraft is installed/enabled; use the existing agent/MCP connection to author the actual design and developer handoff. No installation/path discovery task is needed.
- Superpowers is installed/enabled in OpenChamber; use its skills for planning, TDD, worktrees, parallel agents, review, debugging and completion.
- No automatic source-image upload, no Catbox/PHP sharing port, no random remote example at startup.

## Verified Tiefling source baseline

- Upstream repository: https://github.com/combatwombat/tiefling
- Inspected upstream revision: 90095524e6f7b7b806e67a7379054c66d1b64a44
- Upstream license: MIT, Copyright (c) 2024 Robert Gerlach.
- Source files inspected: site/public/js/tiefling/tiefling.js, site/public/js/worker.js, site/public/js/main.js, site/public/index.html, info.md, README.md and package.json.
- Renderer behavior verified from source: fixed-position PerspectiveCamera, dense plane with per-vertex depth, custom shader displacement driven by eased pointer coordinates and focus-relative depth. This is a parallax effect, not actual full camera orbit.
- Worker behavior documented upstream: ONNX Runtime Web, WebGPU path where available, quantized WASM fallback.
- Adapted source must preserve MIT attribution and must not include upstream node_modules, unlicensed artwork or unrelated upload functionality.

## Foundation and adaptation files

| File | Purpose |
|---|---|
| README.md | Product introduction and current implementation order |
| AGENTS.md | Persistent OpenCode/OMO/Superpowers/FigCraft/Visual Studio instructions |
| docs/RESEARCH.md | Market, community, models, licensing, hardware and Tiefling source research |
| docs/TIEFLING-ADAPTATION.md | Feature-by-feature Tiefling port and improvement contract |
| docs/adr/0001-tiefling-first-rendering.md | Accepted rendering and polyglot architecture decision |
| THIRD-PARTY-NOTICES.md | Tiefling MIT attribution and planned dependency notices |
| design/README.md | FigCraft editable source design and UI prototype requirements |
| docs/design/README.md | FigCraft review exports and developer handoff requirements |
| docs/PRODUCT-SPEC.md | User workflows and product requirements |
| docs/IMPLEMENTATION-ROADMAP.md | Milestones, tests and acceptance gates |
| docs/MASTER-EXECUTION-DIRECTIVE.md | OpenChamber autonomous implementation instructions |
| docs/EXECUTION-STATE.md | Persistent checkpoint and verification evidence |

## Implementation ledger

No application implementation, desktop build, test suite, renderer benchmark or manual app run has been verified yet.

Append one section per actual implementation checkpoint:

### Checkpoint YYYY-MM-DD — <milestone>

- Branch:
- Commit:
- Goal:
- Implemented:
- Build commands:
- Build results:
- Test commands:
- Test results:
- Actual app launch / manual QA:
- FigCraft design file and review artifacts:
- Tiefling parity evidence:
- Source hash / exact export pixel checks:
- Backend/model revision/hash:
- Hardware/runtime/provider:
- Time and peak RAM/VRAM:
- Known issues:
- Remaining acceptance criteria:
- Next task:

### Checkpoint 2026-12-15 — v0.2.0 vertical slice: Tiefling Parallax + Orbitable 2.5D

- **Branch:** `feat/tiefling-vertical-slice` (implementation commit `f5825f428faadea5c3c41981fda27a9069acd764`; this ledger update follows in a docs commit).
- **Goal:** Build the first runnable local-first desktop experience: FigCraft workspace design, Tiefling-compatible parallax, depth expansion previews, real Depth Anything V2 ONNX worker, versioned project persistence, exact front + transparent PNG export, and the separate orbitable 2.5D camera.
- **Implemented:**
  - FigCraft editable design (`design/FabPoser.figcraft`, SHA-256 `c2ba33b198de442ef56bea584cb3c33228031f3f9622bbf95a55d87967db794f`), created with the connected FigCraft MCP integration (headless engine): pages `01 · Workspaces` (workspace dark ready, empty, light theme, camera-orbit) and `02 · Detail, states & tokens` (depth inspector, parallax controls close-up, export flow, states/tokens/components). Exported review PNGs and `docs/design/DEVELOPER-HANDOFF.md`.
  - React 19 + strict TypeScript + Vite 8 workspace matching the design tokens; dark/light themes; left document/depth/scene panel; central Three.js viewport with checkerboard; right inspector; status bar; export and help dialogs; toast; clean preview; Fullscreen button; keyboard shortcuts (`Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+E`, `Ctrl+Z/Y`, `0`, `F`, `Esc`, `?`); undo/redo with coalesced slider edits.
  - Viewport engine (`src/renderer/ViewportEngine.ts`): Three.js WebGLRenderer (alpha, straight RGBA passthrough, no color conversion), DataTexture built from exact decoded RGBA, flat preview mesh before depth import, Tiefling shader mesh, orbit mesh, opacity-masked amber gap diagnostic plate; DPR caps by quality; ResizeObserver; WebGL context-loss handling; full disposal of geometry/textures/materials/renderer on source/depth replacement and unmount; offscreen-size export by temporarily resizing the renderer at DPR 1 with no checkerboard/UI.
  - Tiefling Parallax: dense typed-array depth mesh (quality high = 512 grid; vertex cap 600k), upstream-compatible shader uniforms/pointer normalization/easing (0.05/frame), Camera Movement slider 0–0.5 default 0.25 with Strafe ↔ Rotate blend, Sensitivity, Focus depth, X/Y offsets, Edge preservation, Sensitivity X/Y, mesh depth multiplier, idle motion (off by default). Attribution headers retained; shader derived from Tiefling revision `90095524e6f7b7b806e67a7379054c66d1b64a44`.
  - Depth pipeline: exact 8-bit PNG decoder (color types 0/2/3/4/6, non-interlaced) with browser fallback for other PNG variants; JPEG/WebP via `createImageBitmap`; dimension limits 8192 px / 32 MP; custom grayscale/Turbo-palette conversion (polynomial Turbo LUT); raw depth kept immutable; deterministic separable square max-filter expansion (radius 0–24, clamped borders, alpha-mask aware, optional edge-aware 3x3 smoothing); Raw / Expanded / Diff previews and thumbnails.
  - ONNX worker (`src/worker/depthWorker.ts`, `depthClient.ts`): pinned Depth Anything V2 Small quantized dynamic model, SHA-256 checked by fetch script; letterbox preprocessing with edge replication; runtime WebGPU adapter probe then WebGPU session creation + actual validation inference, falling back to single-thread SIMD WASM on failure or absent adapter; session cache keyed by model hash + input size, stale sessions released; tensor name detection; shape/element validation; non-finite and constant output guards; inverse-letterbox crop supporting dynamic outputs smaller than requested size; progress stages; job IDs; cancellation by worker termination; stale results rejected in both client and reducer; model-missing/failed/cancelled states with retry and custom-depth fallback.
  - Project persistence: `.fposer` schema v1 JSON with source bytes + SHA-256, depth data + SHA-256 + metadata, renderer mode, exactFront, parallax, orbit and theme; strict validation, hash verification, newer-version rejection, clamping of out-of-range settings; round-trip restore verified. Native host performs atomic temp-file + move writes; browser falls back to local download.
  - Export: pixel-exact front/zero-angle PNG via deterministic internal PNG encoder (stored deflate blocks, filter 0); transparent and solid-background rendered current-view exports at chosen dimensions (bounded 8192 px / 32 MP); Orbit export hides gap diagnostic plate; solid export bypasses color-space conversion for exact CSS hex; flattened front export supported.
  - Orbitable 2.5D: pure orbit camera math (yaw ±75°, pitch ±60°, roll ±25°, FOV 20–70°, zoom 0.5–3, target/pivot, drag orbit, pan, wheel zoom, double-click reset, presets Front / ¾ / Left / Right with Back explicitly unavailable), warnings beyond recommended ±35° yaw / ±25° pitch / ±10° roll, real camera transforms + perspective projection of the same depth mesh (compressed relief 0.28), gap overlay masked by source alpha, reconstruction-truth banner, reset camera, export current camera view.
  - Desktop host `desktop/FabPoser.Desktop`: .NET 10 WPF + Microsoft.Web.WebView2 1.0.4402.50; scoped `https://fabposer.local` mapping, navigation guard, native Save dialog with atomic write for `saveFile` messages, diagnostics flags (`--log`, `--screenshot`, `--smoke-save-path`, `--web-root`, `--url`); ADR-0002 records the Tauri vs .NET comparison.
  - Tooling: Vitest unit tests for PNG/base64 codec, depth conversion/expansion/smoothing, model preprocess/postprocess, depth mesh, parallax math, orbit camera, reducer/history/stale jobs, project persistence; Playwright-core E2E script against the built app; synthetic fixtures generator (git-ignored); pinned dependency lockfile; Prettier config; GitHub Actions CI workflow (not executed on GitHub from this offline environment); `.gitignore` excludes models, ORT runtime copies, fixtures output, build outputs and screenshots scratch.
  - Attribution/notices updated in `THIRD-PARTY-NOTICES.md`; `README.md` rewritten with clean-clone commands and architecture map; `docs/TIEFLING-ADAPTATION.md` status + implementation notes updated; developer handoff updated with actual app/design alignment.
- **Build commands / results:**
  - `npm ci` / `npm install` (Node v26.12.1, npm 11.20.0): OK; postinstall copies ONNX Runtime Web runtime files to `public/ort/`.
  - `npm run fetch:model`: downloaded 27,084,785 bytes, SHA-256 verified `df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22` (file git-ignored).
  - `npm run format:check`: pass (Prettier 3.10.3, all matched files formatted).
  - `npm run typecheck` (`tsc --noEmit`): pass, 0 errors.
  - `npm run build` (tsc + Vite 8.4.3): pass; `dist/index.html`, CSS 29.7 kB, app JS 855 kB (gzip 231 kB), worker JS 417 kB, wasm asset copied via public/ort + models.
  - `npm run desktop:build` (`dotnet build desktop/FabPoser.Desktop/FabPoser.Desktop.csproj -c Release`): pass, 0 warnings, 0 errors; output 2.3 MB (14 files), host exe 159 KB.
- **Test commands / results:**
  - `npm run test` (Vitest 5.1.2, node env): 5 files, **53/53 tests passed** (PNG codec 5, depth 10, preprocess 9, renderer math 18, reducer/project 11).
  - `npm run e2e` (Playwright-core 1.66.0 + installed Chrome 158 headless, real GPU): **75/75 checks passed**; full log summary in `docs/evidence/benchmark.json`.
  - E2E coverage highlights: empty workspace; file import + drag/drop via DataTransfer; exact-front overlay; pixel-identical front export (0 mismatched RGBA bytes); missing-model 404 state + custom depth recovery; parallax pointer L/R diff 22.75/15.91 mean grid values, neutral return diff 0.17 (no drift); Camera Movement 0.00/0.25/0.50 + shader response diff 18.11; sensitivity + undo/redo + reset; raw thumb unchanged while expanded thumb changes with radius 6 and diff preview has 12,361 amber pixels; Turbo depth import conversion; WebGPU validated generation at 256 and 512 px; generated depth visibly changes renderer (diff 18.63 vs custom depth at same pointer); cancel + stale rejection + worker restart recovery; save/reopen/tampered-source rejection/future-schema rejection; project restores parallax + orbit settings; transparent export 65.4% alpha=0 / 32.3% opaque / 5,987 partial-alpha pixels, corners alpha 0; solid export fully opaque with exact color (16,32,48); orbit drag yaw 24°/pitch 8°, pan targetX 0→-0.08, wheel zoom 1→1.57, warning beyond recommended yaw, Back disabled, orbit transparent export 74.1% alpha=0 with 0 amber pixels; Tiefling mode preserved; light theme; clean preview + Esc; help + Esc; keyboard `0`/Esc; export dialog Esc; final source hash unchanged; no uncaught page errors.
- **Actual app launch / manual QA (observed):**
  - Browser app launched from `npm run preview` (built `dist/`) and exercised through 75 automated real-browser checks plus inspected screenshots: `docs/evidence/app-01-empty.png`, `app-02-exact-front.png`, `app-03-export-dialog.png`, `app-04-model-missing.png`, `app-05-parallax-ready.png`, `app-06-depth-inspector.png`, `app-07-parallax-generated.png`, `app-08-orbit.png`, `app-09-orbit-warning.png`, `app-10-light.png`.
  - Desktop host launched (`FabPoser.Desktop.exe --log=... --screenshot=... --smoke-save-path=... --exit-after-screenshot`): WebView2 runtime 158.0.4370.61 resolved; `https://fabposer.local/index.html` mapped; navigation completed (~2.0 s after navigation start); DOM probe `ready:true, hostBridge:true, dropzone:true`; `docs/evidence/desktop-app.png` captured from the real WebView2 surface (shows DPI-scaled cropping in this 125% remote session; browser layout verified at 1440×900); `saveFile` bridge smoke wrote 70-byte PNG atomically and logged `save-ok`. Native Save dialog display itself remains a manual QA step. Host idle memory: host 110 MB working set, process tree 7 processes / 480.8 MB working set (shared WebView2 runtime pages included). Desktop log: `docs/evidence/desktop-log.txt`.
  - Visual alignment: app shell/tokens/panels/dialogs match the FigCraft frames; deliberate additions documented in `docs/design/DEVELOPER-HANDOFF.md`.
- **Tiefling parity evidence:**
  - Upstream revision `90095524e6f7b7b806e67a7379054c66d1b64a44` inspected; Tiefling Parallax keeps the fixed-position perspective camera + dense depth plane + eased pointer + focus-relative displacement with explicit Strafe ↔ Rotate blend, documented edge damping and finite guards. Camera Movement 0–0.5 default 0.25 labelled Strafe ↔ Rotate; helper text states it does not rotate a camera.
  - Unit tests prove: focus plane neutral (zero displacement at depth == focus), near/far move in opposite directions and scale linearly with depth delta, flat depth at focus gives zero, neutral pointer gives zero, easing converges without overshoot/drift, edge damping reduces displacement near borders, NaN/Infinity stay finite, mesh UV/winding/depth/foreshortening deterministic and bounded.
  - WASM fallback path was also observed earlier under headless SwiftShader: 256 px inference completed in 2.59 s with status "WASM fallback" (before the final GPU/WebGPU run).
- **Source hash / exact export pixel checks:** fixture `tests/fixtures/generated/synthetic-character.png` SHA-256 `4a91b2c297260c373f83abc999396f34e8ca407a133cf2e5c8848fb1d5b1b22e`; UI/status hash matched before and after all operations and rendered-file hash rechecked in Node; exact front export `synthetic-character_front_exact.png` (1,049,236 bytes, SHA-256 `9a351f1a5824e047f77af7c1e27d91483d26e4bac69268c5990b8ad26ec0d37c`) decoded to identical 512×512 RGBA including semi-transparent pixels (0 mismatches). Rendered transparent export `..._parallax_view.png` SHA-256 `d6bd998b6aff4e211ff2b0cfc233cb7c75463d4ae8102cfd8bc962f7c9a08976` (47,147 bytes, 5,987 partial-alpha pixels); solid export SHA-256 `21c4d03145ef05c383e7f4da2b5b1a3730174f4f8e9e982e5051e49b6e6ca486`; orbit transparent export SHA-256 `e99676825a072ad8ba6fb55d44aedd6a9a73a56213399fece9ea86b9ff6f82f0` (66,527 bytes, 0 amber pixels).
- **Backend/model revision/hash:** Depth Anything V2 Small quantized dynamic ONNX (`depthanythingv2-vits-dynamic-quant.onnx`, 27,084,785 bytes, SHA-256 `df4f0df5…c4c22`, Tiefling upstream revision `90095524…`, recorded weights license Apache-2.0, ONNX adaptation MIT); ONNX Runtime Web 1.31.1 worker; provider **WebGPU validated** (AMD Radeon RX 6700 XT, rdna-2, Chrome 158 headless, ANGLE D3D11) for final E2E: 256 px 2.36 s reported / 2.93 s wall, 512 px 1.73 s reported / 1.80 s wall, post-cancel restart 256 px ~2.3 s reported; WASM single-thread SIMD fallback observed under SwiftShader (256 px 2.59 s reported / 3.89 s wall). Worker peak RAM/VRAM was not measured (not claimed).
- **Render benchmark:** Tiefling Parallax, high quality (512 mesh, DPR cap 2), 872×814 CSS viewport at DPR 1 in headless Chrome, pointer moving: 140 frames / 2.52 s, **56.3 fps average**, p95 18.1 ms, max 18.1 ms on AMD Radeon RX 6700 XT via ANGLE D3D11 (hardware GPU). No software rasterizer.
- **Host comparison:** Tauri 2/Rust could not be compiled/measured because `cargo`/`rustc` are absent from PATH (no toolchain installation attempted); .NET 10 WPF + WebView2 spike succeeded with measured build/launch/save/show numbers above. ADR-0002 selects the .NET WPF + WebView2 host for this slice and keeps the frontend portable behind `src/nativeHost.ts`.
- **Known issues / limits:**
  - Orbit mode is a bounded single-image depth surface; gap overlay shows amber where opaque regions are exposed; hidden sides/back are not reconstructed (Back preset disabled). Depth relief is intentionally compressed for orbit framing.
  - Stereo display modes, manual mask/depth painting, layer decomposition/See-through, PSD/TIFF import, EXIF orientation, occluded-region inpaint, native DirectML/CUDA inference and installer/signing are not implemented.
  - Desktop host screenshot shows DPI-scaled clipping in this remote session; native Save dialog interaction not automated (bridge + atomic write verified via smoke flag).
  - Worker peak memory/VRAM not instrumented; benchmark is headless Chrome on one GPU, not WebView2.
  - CI workflow added but not executed on GitHub Actions from this environment; all checks were run locally.
  - Model file is not committed; `npm run fetch:model` requires network access once.
- **Remaining acceptance criteria (future gates):** stereo modes (T2); manual mask/depth editing (Milestone 6); See-through anime layer scene; layered occlusion repair; installers/signing/SBOM; measured memory/VRAM per backend; WebView2-hosted E2E beyond launch/bridge smoke.
- **Next task:** implement manual depth/mask editing and stereo modes, then evaluate See-through integration; before host investment deepens, rerun ADR-0002 comparison with a provisioned Rust toolchain or confirm .NET host for packaging/signing.

## v0.3.0 update (2026-12-16)

- **Depth fidelity / Tiefling parity:** Root causes of the v0.2 discrepancy were (1) the quantized ONNX model was used for WebGPU while upstream WebGPU loads the FP16 artifact; (2) FabPoser defaults differed (512 inference, sensitivity 1.0, expansion 4, 512 mesh, enhanced Strafe/edge shader) from Tiefling (1024, 0.5, 7, 1024 mesh, rotate-only shader with 0.02 edge band); (3) upstream leaves a 2–8 px zero border because model output (1022/504/756) is drawn unrescaled, while FabPoser now inverse-letterboxes properly.
- **Implemented:** provider-accurate model registry (DA2 Small FP16 WebGPU + dynamic-quantized INT8 WASM fallback, DA3 Small FP32 ONNX with external data + confidence map), artifact SHA-256 verification in worker, per-family preprocessing adapters, retained float32 raw depth + true 16-bit depth PNG export with JSON sidecar, separate inference vs output dimensions, Tiefling-compat default shader path vs Enhanced path, Tiefling-compatible defaults, automatic depth generation on import/drop with missing-model queue/auto-retry, Lock/Freeze View with immutable snapshots in both renderers, isolated offscreen export renderer (no live viewport mutation), PNG/JPEG/WebP/Depth16+sidecar/GLB 2.5D exports with resolution presets and per-project prefs, project schema v2 (v1 migration, float-depth hash verification), model manager UI, responsive fixes at 100/125/150% scaling.
- **Measured (AMD RX 6700 XT, Chrome 158 headless, Windows 10 19045):** live Tiefling deployed site tested with drag-drop local processing (no sharing/upload): 1024 fixture r=0.986 as-rendered / 0.991 after neutralising upstream's unrescaled 1022→1024 mapping; 512 fixture r=0.942 (effective upstream input clamped to 512). DA3 Small outputs inverse depth and is inverted into bright=near (r=0.88 vs DA2). Timing (WebGPU validated): DA2 FP16 1024 auto ~3.4 s wall (inference ~0.9–2.1 s), 768 0.27 s warm, 512 0.46 s; DA3 504 ~4 s cold, WASM DA3 6.5 s; DA2 INT8 WASM 1024 ~23 s. DirectML native (Microsoft.ML.OnnxRuntime.DirectML 1.24.4) session creation failed with DXGI 887A0004 (device unsupported) on this remote Win10 session; Windows ML not available on Win10 19045. No CUDA on this AMD system.
- **Excluded models:** DA3 Mono-Large (no validated ONNX export); See-through Marigold anime depth (Diffusers/PyTorch stack, OpenRAIL++ restrictions, preflight failed: no CUDA/PyTorch, Win10 AMD); Marigold V2 (Linux/CUDA + ~17 GB GPU requirement); Apple Depth Pro 2 (non-commercial research-only weights).
- **Limitations:** manual mask brush/depth painting, WebP lossless (Canvas encoder is lossy only), ORA/PSD layered export (no layer scene yet), EXR normals, native DirectML/WinML execution, stereo modes remain future work. Model manager installs via explicit 
pm run fetch:model CLI (hash-verified); no automatic downloads. GLB validated with Khronos glTF Validator (0 errors); PNG/JPEG/WebP/GLB decoded/validated in browser/tests. Independent code review requested via subagent.
- **Evidence:** docs/evidence/parity-comparison-sheet.png, parity-report.json, parity-1024.json, 
03-e2e-evidence.json, 
03-*.png, directml-benchmark.txt, 	ests/parity-output/live-default, live-1024. Unit tests 75/75; E2E v0.3 51/51; benchmark 60 fps avg on DA2 FP16 WebGPU 1024 with 1024 mesh. FigCraft updated (page 03, frames 
03-freeze-and-model-manager, 
03-export-workflow; docs/design/v03-*.png).

### v0.3.0 independent review hardening (2026-12-16)
Independent oracle review returned 4 high / 2 medium findings; all addressed: (1) renderer premultipliedAlpha now true for correct straight-alpha edge colours on export/composite; (2) GLB UV v flipped (glTF top-left) and normals negated to +Z; (3) project limits aligned with 32 MP sources (400M char guard, 32 MP depth cap) so saved legal projects reopen; (4) renderQuality uses own-property check (prototype keys rejected); (5) schema v2 requires rawFloatSha256 + new confidenceSha256 hashes and verifies both; (6) orbit snapshots store captureAspect and refit framing for other output/viewport aspects while keeping yaw/pitch/roll/zoom/pan/FOV. Added regression tests; 77/77 unit tests and 51/51 E2E checks pass after fixes; build passes. DirectML/WinML and other limitations unchanged.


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

## v0.5 quality gate: stereo parity, OpenRaster 0.0.6 & real-art evaluation (2026-12-17; fixes 2026-12-18)

**Baseline note:** work was done on branch `feat/v0.5-stereo-parity` from local `5b270ad` (v0.5.3),
preserving the earlier branding/themes, Light-theme, Ctrl+wheel picture zoom and `.fposer`
extension commits. The gate was originally described against an older `bd9713c` baseline;
history was not rewritten and all prior user-requested features remain intact.

### Tiefling stereo presentation (Tiefling Parallax only)

- Added `src/renderer/stereo.ts` with pure, tested stereo math: Full (mono unchanged), HSBS
  (horizontally compressed half side-by-side), FSBS (full-resolution eyes adjacent at 2× combined
  width) and Anaglyph (red/cyan); strength default 0.04, range 0–0.4, eye swap, reset. Upstream
  Tiefling stereo display modes and opposing horizontal eye offsets are adapted under MIT
  attribution (see `THIRD-PARTY-NOTICES.md`).
- Live renderer renders two eye passes from the shared immutable source/depth geometry and texture
  into separate eye render targets, compositing in one shader. Anaglyph takes red from the left eye
  and green/blue from the right eye in straight colour space with union alpha, then re-premultiplies
  for the drawing buffer. Target textures/geometry are disposed on resize/replacement/close.
- Inspector gains a Stereo Display panel (mode, 3D strength, swap eyes, reset, effective
  combined/per-eye dimensions, honest "presentation not reconstructed binocular 3D" note); viewport
  gains a compact stereo mode bar. Controls are Tiefling-only, disabled while locked, and disabled
  with a "Depth map required" note when no depth map is loaded (state resets to Full mono).
- Export dialog shows the stereo selector (current view), effective combined/per-eye dimensions,
  combined-size limit validation, `_hsbs`/`_fsbs`/`_anaglyph` filename suffix and summary lines;
  without a depth map it hides stereo and stays Full mono.
- Lock View captures both eased eye states + stereo settings in `TieflingViewSnapshot`; locked export
  renders the exact frozen stereo state, survives viewport resize and is repeat-byte-identical.
  Exact Front ignores stereo and stays pixel-identical at source dimensions. Full returns to the
  byte-identical mono output path. Stereo mode/strength/swap persist in projects (old projects
  default to Full/0.04/false; invalid values sanitized) and are frozen while locked.
- `docs/evidence/v05-performance.json`: Chrome 159 headless, RX 6700 XT ANGLE D3D11, built app,
  512² synthetic fixture + DA2 FP16 WebGPU depth; all four modes measured 59.9 fps average,
  p95 16.8–16.9 ms, browser JS heap ~32.5–41.3 MB during the run (heap, not GPU VRAM).
- `docs/evidence/v05-stereo-e2e.json` + `docs/evidence/v05-stereo-comparison.png`: 29 stereo E2E
  checks passed (Full/HSBS/FSBS/Anaglyph, exact swap of HSBS halves with neutral pointer, FSBS live
  preview complete-character alpha bounds, effective dims/filenames, transparency, swap, lock
  freeze/repeatability, Exact Front invariance, reset, `.fposer` persistence/reopen, depthless
  fallback, comparison sheet built from actual exports).

**Stereo parity notes:** (1) FabPoser's default strength 0.04 (range 0–0.4) is intentionally
subtler than upstream Tiefling's dual-view raw pointer offset (`mouseXOffset` 0.2 on view 2 becomes
`2 * mouseXOffset` = 0.4 raw separation before focus/sensitivity scaling). At 0.04 the default
separation is roughly 10× subtler than upstream's default; 0.4 is the top of FabPoser's range and
approaches upstream's default. (2) HSBS and Anaglyph geometry match upstream; FSBS export keeps two
unsqueezed full-resolution eyes adjacent at 2× combined width (rather than upstream's CSS
`scale(0.5)` squeeze), and the live FSBS preview fits that 2×-wide combined image into the viewport
at half height. These presentation choices are documented under "Tiefling parity" rather than
claimed as pixel-identical CSS layout.

### OpenRaster 0.0.6 conformance & nested groups

- Writer now emits OpenRaster `version="0.0.6"` with root stack attributes omitted and nested
  `<stack name visibility isolation="isolate">` groups via optional `SceneGroup.parentId` (validated;
  cycles/dangling parents dropped). Hidden ancestor groups hide descendants in both XML and
  compositor; empty scenes emit a single transparent placeholder layer so the baseline stack is
  non-empty. Non-contiguous hand-built group members fall back to a flat stack (propagating hidden
  ancestor visibility) rather than silently reordering layers. XML 1.0 illegal control characters
  are stripped and apostrophes escaped in XML names/document title and scene sanitization/rename,
  so names round-trip through the scene hash and cannot produce malformed `stack.xml`.
- `scripts/validate-ora.py` independently parses archives with Python stdlib + Pillow (no FabPoser
  code): checks layout/XML/PNG/thumbnail/baseline attributes and rebuilds the isolated layer stack
  to compare `mergedimage.png`. Seven conformance fixtures (single, empty placeholder, multi
  opacity/mask/transform/hidden, nested groups hidden/visible at depth 2, large 1024×512 transparent,
  control-character names, non-contiguous groups) all pass with composite maxΔ 0; app E2E export
  passes with maxΔ 1 and 0 pixels over tolerance 2 (`docs/evidence/v05-ora-export-validation.json`,
  `v05-ora-independent-validation.json`).
- Krita 5.3.2.1 CLI opened and exported all seven fixtures pixel-identically (`maxΔ 0` vs merged),
  and nested-group ORA round-trip preserved group names, hidden visibility, opacity, x/y offsets
  and `edit-locked`. Krita's own output uses legacy draft 0.0.1 stack fields and an upscaled
  thumbnail (documented as a Krita caveat). Manual GUI click-through and GIMP/MyPaint/Scribus were
  not tested. Full details: `docs/evidence/v05-ora-interoperability.md`.

### Real-illustration evaluation

- Seven user-authorized local illustrations from untracked `FposerLabs/` (opaque square, large
  2164×2159, wide 2063×1286, transparent cutouts, 768² NPOT, soft partial-alpha) were imported into
  the built app with auto DA2 FP16 WebGPU depth. All 7 Exact Front exports were pixel-identical to
  source RGBA at native dimensions (0 mismatched bytes), source SHA-256/size/mtime stayed unchanged,
  `0` page errors, 59.9 fps live, bounded Orbit warning shown with `0` amber overlay pixels exported.
- Local visual review sheets and raw exports live only under ignored
  `tests/e2e-output/artwork-eval/` (private art is not committed); metrics/hashes/scenarios/license
  status are recorded in `docs/evidence/v05-artwork-evaluation.md` and
  `docs/evidence/v05-artwork-eval-results.json`. Reusable harnesses:
  `scripts/evaluate-artwork.mjs`, `scripts/build-artwork-sheets.py`. `.gitignore` now also blocks
  `FposerLabs/` and the loose local artwork originals from accidental staging.

### Independent review & fixes (2026-12-18)

- An independent ownWork reviewer session (separate context, configured model/agent; reviewed commit
  `8f5b512` vs `5b270ad`) returned "Approve with fixes": no Critical findings, 1 High (ORA
  malformed XML on control-character names), 1 Medium-High (FSBS live preview crop hypothesis),
  3 Medium, 3 Low. Findings and resolutions are recorded in `docs/evidence/v05-review.md`.
- Fixed: ORA XML control-character stripping/apostrophe escaping + scene name sanitization; stereo
  disabled/reset to Full without depth (reducer/UI/export/engine) and tested; non-contiguous ORA
  group flat fallback; `.gitignore` hardening for local artwork. The FSBS live crop hypothesis was
  independently re-measured (live canvas alpha bounds y 304–750 of 1024, uniform 0.5× height of the
  Full-mode character with source margins intact) and **not reproduced**; no crop fix was applied,
  and a live FSBS bounds regression check + screenshot `docs/evidence/v05-stereo-fsbs.png` were
  added. Low parity notes (upstream default strength scale, FSBS CSS-layout difference) are recorded
  above; apostrophe escaping was added.

### Design & FigCraft

- Page 06 "v0.5 Stereo, ORA & Evaluation" added to `design/FabPoser.figcraft` with frames
  `v05-stereo-parallax` and `v05-ora-nested-groups`; exported to
  `docs/design/v05-stereo-parallax.png` and `docs/design/v05-ora-nested-groups.png`.
- Final verification: `npm test` 19 files / 138 tests passed; `npm run format:check`, `typecheck`,
  `build`, `e2e` 110/110 (v0.3/v0.4/v0.5 regressions + stereo + ORA independent validation),
  `desktop:build` and desktop host launch/smoke save passed after the review fixes.


## v0.5.1 state (2026-12-19)

- Branch `feat/v0.5.1-nested-layers-ora` implements schema v4 group opacity/selectedNodeIds with
  v1/v2/v3 migration, canonical validated hierarchy mutations, isolated group compositor, ORA
  nested-stack group opacity/isolation, and the real hierarchical LayersPanel (multi-select,
  drag/drop indicators/auto-scroll/cancel, context menu, search, collapse/expand, thumbnails,
  inline rename, keyboard, group/layer opacity sliders) with unified undo/redo.
- Interactive Krita 5.3.2.1 and GIMP 3.2.8 GUI validation completed on actual FabPoser ORA; evidence
  under `docs/evidence/v051-krita/` (Krita round-trip vs recomposed max channel diff 1) and
  `docs/evidence/v051-gimp/` (GIMP exporter caveats disclosed). See-through remained v0.6 planning at that checkpoint (later foundation implemented ? see 2026-12-20 checkpoint)
  only. FigCraft page 07 added and exported.
- Fresh E2E 134/134 (24 new v0.5.1 checks), unit suite and final verification commands recorded in
  the completion report; historical v05 evidence preserved under v05 files, new evidence under v051.

## Checkpoint 2026-12-20 ? v0.6.0 See-through Anime Reconstruction foundation

- **Branch:** `feat/v0.6.0-see-through` from local `main` `8b8272e` (v0.5.1); committed as the v0.6
  feature commit, with the local fast-forward merge to `main` as the final release step after
  verification (no remote configured, nothing pushed).
- **Goal:** implement the largest safely verifiable See-through integration foundation on this
  unsupported-GPU host and report the exact blocker without fabricating inference.
- **Implemented:**
  - Pinned upstream `shitagaki-lab/see-through@fc4440db7c076518e313f378e28b1504e9886a95` and five
    model repositories/revisions with SHA-256 weight pins in `docs/evidence/v06-model-manifest.json`;
    captured verbatim LICENSE/NOTICE files under `docs/third-party/see-through/`;
    `THIRD-PARTY-NOTICES.md` and model registry exact provenance; issue #43 clarification documented.
  - Isolated Python worker (`worker/seethrough/`): protocol v1 request validation, hashing,
    pinned weight verification, explicit argv/no shell, offline minimal env, private job dirs,
    named stages, timeout/cancel, real upstream PSD normalizer code + fixture validator,
    staging/validation/same-filesystem staged publish/cleanup/rollback + full snapshot pins/cancel tree; 12/12 unit tests using synthetic fixtures.
  - TypeScript contracts (`seeThroughProtocol.ts`, `seeThroughTransport.ts`): versioned worker
    request/progress/result validation, stale-job rejection, pinned upstream/model enforcement,
    private endpoint HTTPS/token/consent/pin validation, allowlisted API transport over injected
    fetch with unauthenticated/TLS/cancel/response-size handling; tests via mocks only.
  - Normalized package importer (`seeThroughPackage.ts`): manifest/path/PNG/alpha/depth/source
    SHA/dimension/order/duplicate/unreferenced validation before mutation; one undoable
    `See-through Reconstruction` group with `ai-inferred` semantic-part layers, derived RGBA/depth
    and full provenance above immutable locked source; tampered packages rejected unchanged.
  - Schema v4 additive derived fields (`derivedRgbaBase64`, `layerDepthBase64`, `seeThrough`) with
    strict validation/hash verification/old-v4 compatibility; deterministic compositor and
    OpenRaster export use derived pixels/depth; unit + E2E save/reopen/ORA checks.
  - Optional Anime Reconstruction mode 5 (`ReconstructionPanel`): honest blocked local preflight,
    exact provenance/license details + ack-gated manual install commands, private compute contract
    validation/consent, package folder review (before/after previews/semantic layers), selective
    import/reject/undo, existing layer/camera/save/export integration, 100/125/150% layout.
  - FigCraft page 08 (`v06-anime-reconstruction`, `v06-reconstruction-imported`) + exports
    `docs/design/v06-anime-reconstruction.png`, `docs/design/v06-reconstruction-imported.png`;
    handoff/doc updates.
- **Review + fixes:** two separate-context independent reviews (code/security + licensing/honesty)
  completed and findings applied before release: scene-revision texture cache refresh (H1), exact
  front overlay/export consistency, refusal of local private-compute execution, full snapshot file
  pins/config verification, decoded-package memory budget and pre-read UI file limits, streaming
  private transport bounds + native pin verifier hook, same-filesystem rename publish without
  deleting existing targets, immutable-source derived-field rejection, endpoint/consent/header
  validation, shared immutable scene history within a bounded payload, APP_VERSION/package 0.6.0,
  provenance validation on load, reconstruct-mode reload, license-ack-gated import, source preview,
  fixture-only UI warning and corrected/verbatim license/documentation claims. Details:
  `docs/evidence/v06-review.md`.
- **Observed verification after review fixes:**
  - `npm run format:check`, `npm run typecheck`: pass (0 errors).
  - `npm test`: **23 files / 185 tests passed**.
  - `python -m unittest worker/seethrough/test_worker.py -v`: **12/12 passed**.
  - `npm run build`: pass (Vite 8.4.3).
  - `npm run e2e`: **152/152 checks passed** (v0.3-v0.5.1 regressions + v0.6 checks incl. camera
    texture refresh, exact-front consistency, transfer summary/consent reset/unpair, fixture warning).
  - `npm run desktop:build`: pass 0 warnings/0 errors; `node scripts/desktop-v06-test.mjs`:
    **7/7 checks passed** on real FabPoser.Desktop.exe/WebView2 (v4 reconstructed reopen/provenance,
    edit/undo, camera lock, license gate, v0.5.1 hierarchy regression).
  - Worker preflight CLI on host: exit 3, `available:false`.
- **Backend/runtime:** Windows 10 19045, Ryzen 5 7600X, 31.1 GB RAM, RX 6700 XT 12 GB, Python
  3.15.1/3.11 (no 3.12 isolated env, no torch/diffusers/bitsandbytes/psd-tools), no WSL/Docker/SSH
  or configured private host. **No real model inference, no real artwork quality evaluation, no
  VRAM/RAM inference benchmark, no live private-compute transport.** No weights or private artwork
  committed.
- **Evidence:** `docs/evidence/v06-*` (E2E/desktop logs/screenshots, backend preflight, inference
  results, model manifest, scene import validation, artwork evaluation, performance),
  `docs/SEE-THROUGH-INTEGRATION.md`, `docs/design/v06-*.png`, `design/FabPoser.figcraft`.
- **Next task:** Gate 2/4/7 on an explicitly provisioned compatible CUDA/ROCm host or paired
  private worker: install pinned runtime/weights after license review, run real inference,
  inspect raw outputs, evaluate authorized artwork, record hashes/timing/memory in v0.6 evidence.

### Checkpoint 2026-12-20 — v0.6.1 per-layer reconstruction editing & deployable See-through compute

- **Branch/commit:** `feat/v0.6.1-layer-editing` from local `main` `3440439` (includes v0.6 `7cacf3c`); implementation committed on feature branch after verification/review, fast-forward merged into local `main`; not pushed.
- **Implemented:**
  - Layer asset ownership (`rawMask`, `rawLayerDepth`, `assetRefs`, stable ids/hashes/revisions),
    per-layer alpha/depth buttons/filters/import/export/restore, transform/zoom/pan coordinate
    inversion with non-invertible refusal, previews (composite/alpha/depth/raw/isolate/edges),
    depth sampling/status readout, unified tile-patch `layer-patch`/`layer-buffer` history with
    cancel/undo/redo, schema v4 additive persistence + tamper hash verification.
  - Deployable Linux/CUDA worker files (`worker/seethrough/deploy/`), explicit pinned installer
    `install_models.py` (profiles/disk/resume/retry/hash/receipt), full `l2d_sam_iter2` snapshot
    pins, expanded hardware/GPU-probe preflight, worker server flags for paired private jobs.
  - Paired HTTPS server `worker/seethrough/server.py` + client `src/models/seeThroughClient.ts` +
    expanded protocol/transport; mock TLS worker integration tests; ReconstructionPanel live
    connect/pair/preflight/profile/consent/start/cancel/progress/result/retry/cleanup UI.
  - PSD normalizer real-fixture hardening (nested groups, canvas validation, no silent drops,
    asset hashes, composite, manifest groups + TS nested-group scene import).
  - Docs/evidence/design updates; independent review and fixes (`docs/evidence/v061-review.md`).
- **Verification observed (final runs):** `npm run format:check` pass; `npm run typecheck` pass;
  `npm test` 25 files / **206 tests** pass; `npm run build` pass; `npm run e2e` **163/163**;
  `npm run desktop:build` pass 0 warnings/errors; `node scripts/desktop-v06-test.mjs` **9/9** on
  real desktop executable/WebView2; isolated Python tests **23/23** (12 worker + 9 installer +
  2 real controlled PSD with psd-tools 1.28.0 temp env); worker preflight CLI exit **3**
  (`available:false`, full `docs/evidence/v061-preflight.json`); installer dry-run exit 0
  (45 files / 6,988,103,205 bytes, `docs/evidence/v061-installer-dry-run.json`).
- **Host:** Windows 10 19045, Ryzen 5 7600X, 31.1 GB RAM, RX 6700 XT 12 GB; Node 26.12.1,
  Python 3.15.1, dotnet 11.0.100; no NVIDIA GPU/CUDA/Linux/Docker/SSH/remote host; no torch/
  diffusers/transformers/bitsandbytes installed; no weights installed.
- **Blocked / not claimed:** Linux/CUDA Docker image build/run or install script execution;
  real `available:true` preflight; real model downloads/inference; real upstream PSD output
  normalization; real-artwork quality evaluation; GPU inference timing/VRAM/RAM; native desktop
  cert-pin bridge; live UI job against real GPU worker. Pinned `psd-tools==1.14.2` unavailable
  from configured PyPI index (recorded caveat; controlled fixtures used 1.28.0 temp target).
  Mock worker results are fixture/mock only and explicitly not real inference.
- **Evidence:** `docs/evidence/v061-layer-editing.md`, `v061-worker-deployment.md`,
  `v061-private-transport.json`, `v061-psd-validation.md`, `v061-inference-results.json`,
  `v061-performance.json`, `v061-review.md`, `v061-e2e-evidence.json`,
  `v061-desktop-validation.json`, `v061-preflight.json`, `v061-installer-dry-run.json`,
  screenshots `v061-layer-editing.png`, `v061-desktop-layer-editing.png`; docs/design handoff and
  FigCraft page 09; no weights/private art/certs committed.
- **Next task:** Gate 2/4/5/6/7 on an authorized Linux/CUDA host or paired worker: resolve exact
  psd-tools pin, install weights explicitly after license review, build/run worker, reach
  preflight exit 0, run real inference on authorized art, normalize/import real PSD, and record
  raw outputs/hashes/timing/peak RAM/VRAM.

### Checkpoint 2026-12-20/21 - v0.6.1 real See-through backend validation (AMD ROCm capability route)

- **Branch/integration:** `feat/v0.7-real-backend-validation` built from local `main` `4c17103991c102a4be62b63de339e8f10708ed05`; all work committed on the branch and fast-forwarded into local `main`; **not pushed**. Existing untracked user briefs/image preserved.
- **Goal:** move from blocked-host foundation evidence to genuine pinned See-through inference/PSD evaluation on available hardware, validate the real package through the built app and desktop host, and harden limits/launchers/docs honestly.
- **Implemented/changed:**
  - `worker/seethrough/run_upstream_quantized.py`: ROCm-only compatibility launcher (resident GPU + custom chunked SDPA bounded to 160M score elements; fixes quantized group-offload NaNs, CPU-offload device mismatch, stock "max" slicing `HIPBLAS_STATUS_ALLOC_FAILED`), in-memory pinned `_crop_head()` bounds clamp, `PYTORCH_HIP_ALLOC_CONF=expandable_segments:True`; CUDA offload untouched.
  - `worker.py`: capability-probed ROCm preflight (real GPU allocation/ops + NF4 probes, device selection `HIP_VISIBLE_DEVICES`, vendor-listing caveat `capability-validated-community`, compatibilityShims, sanitized deviceEnv), wrapper argv, default timeout 7200 s; `server.py` timeout default 7200 s; UI/result timeout raised to 120 min.
  - `deploy/requirements-rocm102-win.txt` validated pins; `Dockerfile` now copies the compatibility launcher; worker deploy/install messages updated.
  - Real package-size defect fixes in app: `SEETHROUGH_MAX_DECODED_BYTES` 256->768 MiB (tests cover real-scale 3203x2212x15 fit, oversized 4096x4096x23 rejection); schema v4 `MAX_DERIVED_SCENE_BYTES`/`MAX_SCENE_PAYLOAD_BYTES` 256->768 MiB, history budget `2*payload+64 MiB`, `MAX_PROJECT_CHARS` 400->480 MiB (< V8 single-string cap) and explicit oversize-save error.
  - UI/registry static text updated for capability-probed ROCm route, resolved psd-tools 1.14.2 and 768 MiB budgets; desktop host gained explicit `--remote-debugging-port=<port>` diagnostics flag with NavigationCompleted handler attached before navigate for robust automated validation.
  - Scripts/tools: `scripts/evaluate-seethrough-outputs.py` (package metrics/grids), `scripts/real-package-e2e.mjs` (real package through built UI), `scripts/desktop-real-package-test.mjs` (real saved project through WebView2), `scripts/desktop-v06-test.mjs` updated to explicit debug port with generous cold-start waits/tests.
  - Docs/evidence synchronized: `docs/evidence/v061-real-backend-validation.md`, `v061-real-artwork-evaluation.md`, `v061-real-preflight.json`, `v061-real-inference-results.json`, `v061-real-ui-validation.json`, `v061-real-desktop-validation.json`, `v061-real-regression-e2e.json`, `v061-real-regression-desktop.json`; README/worker README/SEE-THROUGH-INTEGRATION/ROADMAP/RESEARCH/PRODUCT-SPEC/NOTICES/design handoff updated. No weights, CC0 originals, large outputs or certs committed.
- **Observed preflight:** isolated Python 3.12.10 venv, torch 2.14.0+rocm10.2.0, torchvision 0.29.0+rocm10.2.0, ROCm 10.2.0, HIP 7.17.26434, bitsandbytes 0.51.0, diffusers 0.37.0, transformers 5.0.0, psd-tools 1.14.2, Pillow 12.1.1, numpy 2.2.6; worker preflight exit **0**, `available:true`; GPU RX 6700 XT gfx1031 12 GB (device 1), vendorListed false, supportLevel capability-validated-community; real op probe 1422 ms, NF4 probe 47 ms; pinned weights 45 files / 6,988,103,205 bytes verified; clean pinned checkout.
- **Observed real inference (pinned upstream fc4440db, NF4, 512 px LayerDiff/depth, 30 steps, seed 42):**
  - `anime-girl-512-s30c` (CC0 transparent 1570x2400): exit 0, wall 723.4 s, LayerDiff 554.3 s, Marigold 93.5 s, peak VRAM 4.52 GB, peak tree RSS 2617.8 MB -> real PSD/_depth.psd/json -> normalized 14-layer package manifest SHA `cf7c61f7...`, composite SHA `bb089d62...`.
  - `red-suit-512-s30` (CC0 opaque speed-line 3203x2212): exit 0, wall 707.5 s, LayerDiff 562.1 s, Marigold 93.8 s, peak VRAM 4.52 GB, peak RSS 3038.9 MB -> 15-layer package manifest SHA `93f440f2...`.
  - `worker.py run` end-to-end real smoke exit 0, 23 layers published atomically. Earlier 1-step/4-step runs real; failed historical 30-step slicing attempts recorded honestly in results JSON.
- **Observed real evaluation:** `anime-girl` composite RGB MAE 37.32/255 on union, alpha IoU 0.883, alpha MAE 0.081; usable semantic split with color/edge defects. `red-suit` RGB MAE 124.76, alpha IoU 0.446; character parts found but background speed lines became `wings` layer and background was lost. Not ground-truth recovery/matting.
- **Observed app/desktop workflow:** built-app real package UI validation **16/16** (import, no fixture warning, 14 AI-inferred layers, undo/redo, transform, layer-local alpha erase, depth set/sample 230, schema v4 392 MB save/reopen identical front export SHA `bb0c34bf...`, WebGL camera/orbit renders, 1570x2400 PNG, ORA 15 layer PNGs validator exit 0); real desktop WebView2 validation **7/7** (392 MB project loaded in 9.0 s, 14 layers + immutable source, edited hashes/provenance/transform, edit/undo 5->7->5, camera lock).
- **Final verification commands/results:** `npm run format:check` pass; `npm run typecheck` pass; `npm test` 25 files / **206 tests** pass; `npm run build` pass; `npm run e2e` **163/163** (record `v061-real-regression-e2e.json`); `npm run desktop:build` 0 warnings/0 errors; `node scripts/desktop-v06-test.mjs` **9/9** (record `v061-real-regression-desktop.json`); isolated Python `unittest discover` **25/25** (14 worker/protocol/ROCm/compat + 9 installer/deploy + 2 real controlled PSD, psd-tools 1.14.2); worker preflight exit 0; real `worker.py run` exit 0; real package UI 16/16; real package desktop 7/7.
- **Known limits/blockers:** Linux x86_64 NVIDIA CUDA 12.8 route implemented but not executed (no NVIDIA GPU/Linux/Docker here); Docker image/compose/install-worker.sh unbuilt/unrun; clean-machine/Windows 11 vendor-listed test not done; BF16 quality profile not run (baseline weight download partial; 20 GiB VRAM threshold); native WebView2 certificate-pin/mTLS transport remains unimplemented (mock TLS contract only); very large 3203x2212 15-layer project JSON ~737 MB exceeds the 480 MiB single-string cap (now clear error; needs compressed/binary container); upstream model background handling/matting quality is limited.
- **Next highest-priority action:** validate Linux/CUDA/Docker + clean-machine install with explicit weights, implement native pin/mTLS bridge if private compute is pursued, and add a compressed/binary project container for very large full-resolution multi-layer projects; broaden CC0/consented artwork evaluation.

### Checkpoint 2026-12-21 - v0.8.0 project scale, reconstruction benchmark and native secure transport

- **Branch:** `feat/v0.8-project-scale-quality-secure-compute` from local `main` `a9ea9b8f52b0f3dd2456cfff12ee518f15fac297`; merged fast-forward into local `main` after verification; **not pushed**. Four pre-existing untracked user files preserved.
- **Implemented:** binary `FPOSBIN1` container schema v5 (`src/state/projectBinary.ts`, `serializeSceneBinary`/binary `sanitizeScene`, `parseProjectBlob` migration) with content-addressed dedupe/bounds/hash/size/depth validation; App save/open with progress/cancel banner; native WebView2 intercepted streaming save (`MainWindow.OnWebResourceRequested`, `ProjectFileWriter` atomic temp+flush+move) with CORS preflight; `userCorrected` persisted state set by layer-local edits and shown as `USER-CORRECTED`; native TLS transport (`NativeTlsTransport.cs`) + chunked WebView2 bridge + JS `nativeTlsFetch` + automatic desktop private-compute transport + pin UI enabled on desktop; native TLS test harness and desktop WebView2 bridge test; evaluation corpus (15 CC0), `evaluate-benchmark-v080.py`, real 768/512 run; CUDA static runbook; docs/ADR/evidence.
- **Observed results:** real v4 392 MB migration -> 294 MB binary (identical buffers/hashes); 3203x2212 15-layer stress -> 533 MB binary, build/parse 365/505 ms, Node RSS ~2.8 GB; desktop native streaming save 294,155,522 B in 4,415 ms; real desktop real-package validation **9/9** (load 9,439 ms); native TLS C# **15/15** and desktop WebView2 bridge **4/4**; real 768/512 30-step `angry-girl-768-s30` exit 0, wall 1519.7 s, peak VRAM 6.28 GB, peak RSS 2981 MB but only 3 layers / foreground recall 0.066 (honest quality regression); v0.7 artifacts/hashes re-verified and preserved; ROCm provenance recorded (`v080-rocm-environment-provenance.json`).
- **Tests (final observed):** `npm run format:check` pass; `npm run typecheck` pass; `npm test` 26 passed / 1 skipped files, **210 passed / 2 skipped tests** (real-data binary suite runs opt-in: 2/2 passed with `FABPOSER_REAL_BINARY_TEST=1`); `npm run build` pass; `npm run e2e` **164/164** (`v080-regression-e2e.json`); `npm run desktop:build` 0 warnings/0 errors; `node scripts/desktop-v06-test.mjs` **9/9** (`v080-regression-desktop.json`); `node scripts/desktop-real-package-test.mjs` **9/9** (`v080-desktop-real-package-validation.json`, load 11.1 s, native streaming save 294,155,522 B in 4.6 s); isolated Python worker/installer/PSD tests **25/25**; native TLS C# **15/15** (`v080-native-tls-validation.json`) and actual WebView2 bridge **4/4** (`v080-desktop-native-tls-validation.json`).
- **Blocked/unverified:** Linux/CUDA/Docker/clean-machine/BF16 execution; live paired real compute server over native transport; actual disk-full/process-kill cancellation in native project save; full 15-artwork inference benchmark (only 3 real runs evaluated; remaining corpus catalogued); safe algorithmic fix for opaque-background wings confusion not found, user correction path implemented instead; 768 quality degradation documented rather than hidden.

- **Independent review (2026-12-21):** independent read-only reviewer inspected binary container/native TLS/writer and reported 5 High findings (truncated stream replaced destination before length check; unbounded pending TLS requests/bodies and pre-decode base64; unsynchronized pending map/ID reuse; `--tls-test-root` accepted for non-loopback URLs; unbounded legacy JSON text decode). All 5 fixed and re-verified; dispositions in `docs/evidence/v080-independent-review.md`. Final rerun after fixes: format/typecheck/test 210 passed/2 skipped; build; browser E2E 164/164; desktop 9/9; real-package desktop 9/9; native TLS C# 15/15; WebView2 bridge 4/4; opt-in real binary 2/2.

### Checkpoint 2026-12-22 - v0.8.1 real-workflow validation and persistence closeout

- **Branch:** `feat/v0.8.1-real-workflow-validation` from local `main` `8cb0811`; committed on the feature branch, fast-forwarded into local `main`, then pushed to `origin/main` (implementation commit `676f7f0`; docs sync follows). Pre-existing untracked user files preserved byte-for-byte.
- **Corpus completed:** all 15 CC0 artworks have real pinned upstream 512/512, 30-step, NF4, seed 42 runs through `worker.py` (2 preserved baselines, 13 new runs recovered from completed packages after a runner monitor bug; raw PSD/depth/package assets verified). Separate 768/512 run preserved as incomparable negative result. Records: `v081-corpus-run-manifest.json`, `v081-baseline-audit.{json,md}`, `v081-evaluation-results.json`, `v081-quality-scorecard.md`, `v081-qualitative-visual-review.json`, `v081-reconstruction-quality.md`.
- **Quality improvement:** review-only guardrails (`src/models/reconstructionReview.ts`, `reconstruct-quality-review`) evaluated unchanged against the same 15 packages (flags 11/15 for review; no model/output suppression); before/after in `v081-quality-guardrails.json`. Upstream failure causes investigated in pinned `inference_psd_quantized.py` (no background class; tail/wings/objects semantics).
- **Persistence and recovery:** 3203x2212 15-layer desktop fixture (561,119,721 B) opened/saved/relaunched/reopened/exported exact-front byte-identically; native streaming save chunked above 64 MiB because single 561 MB WebView2 XHR closed the renderer; saved 568,205,291 B in 7,700 ms; desktop 10/10; writer crash/failure/process-kill recovery 10/10. Legacy JSON cap lowered 512→448 MiB after V8 max-string headroom audit; desktop boundary **6/6** (real 392 MB open ~9.5 s; valid 440 MiB near-limit open ~9.9 s; 450 MiB rejected in 356 ms). Evidence: `v081-large-project-desktop-validation.json`, `v081-project-writer-recovery.json`, `v081-legacy-json-boundary.json`, `v081-large-project-desktop.md`, `v081-project-writer-recovery.md`, `v081-legacy-json-boundary.md`.
- **Native TLS security, cancellation and live workflow:** private-compute header allowlist completed (live test caught missing `X-FabPoser-*Endpoint/Job/Request/Timestamp` headers); security/altered-download suite **15/15**, cancellation suite **5/5**, C# controlled-certificate suite **15/15**, desktop WebView2 bridge **4/4**. Final live real loopback UI workflow **18/18** (`v081-live-loopback-native-tls.json`): built desktop/WebView2 + C# native TLS + real `server.py` + pinned upstream inference on CC0 artwork completed in 2,840.7 s (12 layers, 2 raw PSDs, 24 asset hashes), purged remote data, saved a 74,662,766 B binary v5 project, and reopened source + 12 derived layers + group. Two real issues found by live attempts were fixed: session TTL 30 min → 2 h, and native preflight timeout 30 s → explicit 180 s for `/v1/preflight` only (regression test; ordinary requests keep 30 s). One intermediate attempt failed on a host AMD display-driver reset (Windows Display event 4101) and a clean rerun succeeded. `v081-live-loopback-native-tls.md` labels this as single-host loopback integration, not production remote-host validation.
- **Independent reviews:** three separate read-only reviews (persistence/recovery, native TLS/lifecycle/buffers, evaluation/quality claims) reported 11 High + 1 Medium findings; all fixed and affected suites rerun. Dispositions in `v081-independent-reviews.md`.
- **Final observed verification (2026-12-22 after product-code fixes):** `npm run format:check` PASS; `npm run typecheck` PASS; `npm run test` **28 files / 217 tests passed, 0 skipped** (includes new native preflight timeout regression and real-data binary tests); `npm run build` PASS; `npm run desktop:build` 0 warnings/0 errors; `npm run e2e` **164/164**; desktop synthetic/regression **9/9**; desktop real 392 MB package **9/9**; isolated Python worker/installer/PSD **25/25**. Details and exact rerun scope in `v081-final-regression.md`. Historical `v06*`/`v061*`/`v080*` evidence preserved.
- **Hardware/unverified limits:** AMD ROCm remains `capability-validated-community`; CUDA/Linux/Docker/BF16 are unexecuted with static audit and external-host runbook (`v081-cuda-linux-runbook.md`, `v081-hardware-capability-matrix.md`). Production remote-host native TLS/certificate rotation, a second physical machine, independent human artist panel, literal OS disk-full and uncontrolled power loss were not performed and are explicitly not claimed.

### Checkpoint 2026-12-22 - v0.9.0 production qualification

- **Branch:** `feat/v0.9.0-production-qualification` from local/remote `main` `6e04a89`; final merge/push/tag state is recorded in the completion report and commit history. Five pre-existing untracked user files preserved untouched and never staged; historical `v06*`/`v061*`/`v080*`/`v081*` evidence preserved/restored.
- **Distribution:** real self-contained .NET 10 win-x64 + Inno Setup 6.7.3 per-user installer (no admin) with WebView2 detection, official bootstrapper pin+Microsoft signer verification and `dontcopy`/`ExtractTemporaryFile` missing-runtime path, `.fposer`/`.fabposer` associations, shortcuts, upgrade/uninstall, shipped runtime licenses + See-through notices + worker source templates; host lifecycle **16/16**. Artifact (ignored) `dist/installer/FabPoser-Setup-0.9.0-x64.exe` 64,082,679 bytes SHA-256 `c07a4154a706131bcd1f72fe6d280cad134ba5b4a167fe335573f1b23b42acbf`. Clean-VM, missing-runtime execution and code signing remain pending.
- **First-run/capability/models:** first-run hardware/component setup + manual/CPU path; capability registry from real probes; separate user model cache (`%LOCALAPPDATA%\FabPoser\Models`), resumable/hash-verified downloads, host-side embedded pinned catalog validation, serialized metadata, background model verification, explicit delete confirmation; desktop **13/13**; C# model cache **11/11**.
- **Reconstruction review:** review-only guardrails add opaque-source background caution + transparent-edge color warning; immutable 15-run CC0 baseline 11/15 flagged; blind human-review package/form ready; **human panel pending**; heuristic limits disclosed.
- **Native TLS rotation/security:** authenticated `/v1/trust/rotation` advertisement with current-pin check and explicit adoption; controlled certificate replacement/revocation/expiry suite **15/15**; origin-bound WebView messaging/resources, packaged dev-URL/debug gating, health auth omission, cancellation timeouts, worker purge marker, POSIX key-mode check; security suite **15/15** alone (parallel WebView contention caveat recorded). Second-PC/production validation pending.
- **Persistence:** deterministic 737,047,368-byte 3694?2320 15-layer stress container build 635 ms / warm-cache write 446 ms / read 312 ms / parse 1,014 ms; baseline RSS 63.9 MB, whole-test-process peak 3,849.8 MB; scene-graph and reopened-source flat-composite hashes identical; writer/parser symmetry and strict scene validation + PNG deflate-bomb/dimension bounds + chunked-upload lifecycle hardening; writer recovery **12/12**. Literal VHD disk-full/electrical power-loss pending.
- **Independent reviews:** five read-only reviews, no Critical findings; High findings fixed (build validation symmetry, PNG bomb/dimension, shipped licenses/notices, WebView2 bootstrapper extraction order); Medium dispositions in `docs/evidence/v090-independent-reviews.md`.
- **Final observed regression:** format/typecheck/build pass; `npm run test` **33 files / 243 tests** pass; E2E **164/164**; desktop first-run/manual **13/13**; installer lifecycle **16/16**; native TLS rotation **15/15**; security **15/15**; desktop v0.6 regression **9/9**; Python worker **29/29**; C# writer **12/12**, model cache **11/11**. Full details in `docs/evidence/v090-final-regression.md`.
- **Pending/blocked:** disposable clean-machine VM, real second authorized PC/production remote TLS + live cert rotation, independent human artist panel, NVIDIA/Linux/CUDA/Docker/BF16 execution, literal constrained-VHD disk-full + electrical power loss, code signing, live multi-MB desktop model download. No unexecuted capability is claimed.

### Checkpoint 2026-12-23 - v0.9.1 release-candidate qualification

- **Branch/base:** `feat/v0.9.1-release-candidate-qualification` from local/remote `main` `855d163260c8dedef1c42df0f98d6de6c7cf5d9e`. Five pre-existing untracked user files preserved byte-for-byte and never staged; historical `v06*`/`v061*`/`v080*`/`v081*`/`v090*` evidence untouched; v0.9.1 evidence uses `v091-*`.
- **Distribution/signing:** fail-closed Authenticode signing architecture (Artifact Signing or cert-store; explicit `--unsigned-development`), Signtool + Inno Setup SignTool signing of exe/dll/installer/uninstaller/self-copies with SHA-256 + RFC 3161 timestamps; online (~2 MB bootstrapper) and offline (~295 MB Microsoft standalone x64 installer) WebView2 variants built and verified; `release:verify` binds build evidence + WebView2 pins + all staged PE signatures. Final unsigned development artifacts (ignored): online `FabPoser-Setup-0.9.1-x64.exe` 64,072,778 bytes SHA-256 `f49433501ff848ac277caf60f813e92e727680d5398a56705843f61d3d60d185`; offline `FabPoser-Setup-0.9.1-offline-x64.exe` 357,301,596 bytes SHA-256 `65ccd554b23e4753b69263e5aa6854da9322946523f2bfd35c56fb9f86d72ffe`. Dev-cert integration **8/8** with ephemeral cert removed and `productionReady:false`; production signing credentials remain pending.
- **Model manager:** live built-desktop real-network download **10/10** (`v091-live-desktop-model-download.json`): UI source/revision/license/SHA/disk-headroom, progress, concurrent-action disable, cancel, close/restart, HTTP Range resume, SHA/size + installed metadata, delete confirmation, corrupt/untrusted partial sidecar discarded before resume. C# model-cache tests **18/18** (`v091-model-cache-tests.json`) cover sidecar verification, strict Content-Range, transient 5xx preservation, pinned-catalog deletion validation, active-download/delete coordination, tampered metadata refusal, and exact CDN-host redirect allowlist.
- **Persistence/recovery:** writer/parser symmetry validation for depth/mask/rawFloat/confidence/scene round-trip; native max size matches parser; C# writer recovery **13/13** including three consecutive failed saves followed by successful atomic save. Literal constrained-VHD disk-full/electrical power-loss pending; autosave/close dirty guard and browser save semantics remain deferred/documented.
- **Native TLS/remote:** chunked upload cancel/reaper/disposal gated, duplicate first-chunk creation serialized, default worker session TTL 4 h with margin, prepared/active pin cleanup on adoption/expiry; controlled single-host rotation **15/15**, security/altered-download **15/15**, cancellation **5/5**. Second authorized PC/production remote host remains pending.
- **Quality/compatibility:** review composite uses only newly imported package layers; guardrail contamination parity fixed (regenerated `v091-quality-guardrails.json` byte-identical 11/15 flagged); fresh v091 blind review package manifest omits seed/order/per-art hashes and organizer key stays ignored; historical v090 package labeled not repo-aware blind. Hardware taxonomy distinguishes vendor-certified/capability-validated/community/experimental/fallback/unavailable; Windows 10 22H2 compatibility-only warning added. Human panel, NVIDIA/CUDA/Linux/BF16, vendor certification and Windows 11 remain pending.
- **Independent reviews:** six read-only reviews (installer/WebView2/signing, native transport, persistence, model manager, reconstruction quality, compatibility claims); no unresolved Critical/High; all High and reliability/security Medium findings fixed and affected suites rerun; residual/deferred Medium limits recorded in `docs/evidence/v091-independent-reviews.md`.
- **Final observed regression:** format/typecheck/build/desktop build pass; `npm run test` **34 files / 253 tests**; browser E2E **164/164**; desktop first-run/manual **13/13**; live model download **10/10**; online/offline lifecycle **16/16** each; native TLS **15/15**, **15/15**, **5/5**; C# model cache **18/18**, writer **13/13**; desktop real-package **9/9**, large-project **10/10**; Python worker **29/29**; evidence sanitization 0 issues. Full details in `docs/evidence/v091-final-regression.md`.
- **Pending/blocked:** production signing credentials, disposable clean-VM/missing-WebView2 execution, second authorized PC/production remote TLS, independent human artist panel, NVIDIA/Linux/CUDA/Docker/BF16, literal VHD disk-full/electrical power loss, Windows 11/vendor certification, deferred autosave/browser-save and native-TLS Medium hardening. No v1.0 production tag.

### Checkpoint 2026-12-23 ? v0.9.2 data safety, native security, Model Library & release hardening

- **Branch:** `feat/v0.9.2-data-safety-security-model-library` from verified `main`/`origin/main` `0c51589d1cabef064a1f3fc2f3847ec8f1cb2da7`; version `0.9.2` across package/package-lock/APP_VERSION/csproj/Inno.
- **Implemented:** dedicated full-screen accessible Model Library with independent navigation, search/filters, full metadata/SHA/revision/licence/URL copy, exact installed paths, Verify, delete confirmation, storage honesty and background download survival; application-owned ModelDownloadManager; native model library/verify/open APIs; dirty/save status, bounded browser/native autosave recovery, startup recovery via normal parser, New/Open/Import/close Save-Discard-Cancel guards and honest unconfirmed browser download semantics; aggregate native TLS request/response memory budget; protected least-privilege ACLs with owner checks; canonical path/ADS/reparse/reserved-name/destination checks; isolated deterministic installer staging with full sorted stage manifest binding, evidence-first atomic publish, failure cleanup and hardened release verification.
- **Verification (after review fixes):** format:check PASS; typecheck PASS; Vitest **39 files / 276 tests**; web build PASS (final `dist/assets/index-C7u0btu4.js` or later build hash); desktop build 0 warnings/0 errors; browser E2E **165/165**; Model Library browser **15/15**; browser data safety **13/13**; desktop first-run/manual **13/13**; live desktop model download **16/16**; desktop data safety **12/12**; real-package **9/9**; large-project **10/10**; C# security **15/15**, model cache **22/22**, writer/recovery **17/17**; Python worker **29 tests OK** (2 skipped); native TLS rotation **15/15**, security/altered-download **15/15**, cancellation **5/5**; signing integration **8/8**; installer build online/offline PASS; release:verify online/offline PASS (248 files, 3 unsigned dev + 245 Microsoft valid, `productionReady:false`); online/offline lifecycle **16/16** each; installer staging negative **4/4**.
- **Evidence:** `docs/evidence/v092-README.md`, `v092-final-regression.md`, `v092-independent-reviews.md`, `v092-live-desktop-model-download.json`, `v092-desktop-data-safety.json`, `v092-model-library-e2e.json`, `v092-security-tests.json`, `v092-model-cache-tests.json`, `v092-release-verify*.json`, `v092-installer-*.json` and runtime screenshots `v092-model-library-*.png`. Seven independent review passes dispositioned in `v092-independent-reviews.md`; all Critical/High and security-relevant Medium fixed, deferred UX/timing/scope items documented.
- **FigCraft:** configured automation root excludes repository; `design/FabPoser.figcraft` unchanged (9 pages/24 frames baseline, no Model Library page). Intended handoff in `docs/design/v092-model-library-handoff.md`; screenshots are app runtime evidence, not FigCraft exports.
- **Final unsigned dev artifacts (ignored):** online `FabPoser-Setup-0.9.2-x64.exe` 64,105,452 B SHA-256 `eea5591617266e42fd632761b50215a20fe9c33f1711797a665f5b5a3c19fd33`; offline `FabPoser-Setup-0.9.2-offline-x64.exe` 357,317,546 B SHA-256 `4331844a9a21b4a076403559eaa9d8e154e35c766981b8ac5d9c5f69da3c318e`. Production signing, clean-VM/Windows 11/missing-WebView2, second-PC/production remote TLS, human panel, NVIDIA/CUDA/Linux/BF16 and literal VHD disk-full/power-loss remain pending; no v1.0 tag.


### Checkpoint 2026-12-24 - v0.10.0 animation foundation

- **Branch/base:** `feat/v0.10-animation-foundation` from verified `main`/`origin/main` baseline `6f4716e62385e4977f8924811249254474626dcd`; version `0.10.0` across package/package-lock/APP_VERSION/csproj/Inno. Default Camera editor route unchanged; Animation Lab isolated at `/?workspace=animation` (`#animation`).
- **Implemented:** canonical `src/animation/sceneGraph.ts` (stable IDs, object/rig/bone/mesh/clip/track/key/event model, strict/lenient sanitize, pure mutation APIs with immutable-reference/lock/provenance-hash enforcement); additive optional `animation` manifest inside binary v5 container with content-addressed hash-verified derived assets and canonical parse symmetry (existing v5 projects unchanged; animation-bearing files fail closed in v0.9.2); deterministic `semanticExtraction.ts` (alpha/background analysis, explicit color key tolerance/softness/spill/defringe, bounded mask grow/shrink/feather, components, text/point/box prompts, heuristic naming/classification/confidence/correction, depth assignment, bounded occlusion analysis, exposed holes, bounded nearby-source fill with explicit transparent unresolved masks, honest unrepaired-background provenance, approved scene builder); `rigTemplates.ts` (humanoid/mechanical-aircraft/prop-pivot/creature; all default rigid-cutout, mesh modes opt-in; finite/cycle/weight/reference/lock validation); deterministic `evaluator.ts` + `recording.ts` (linear/step/cubic-bezier, loop, transform/bone/mesh/camera/visibility/opacity, events); `turntable.ts` (8/16/24/36 bounded 2.5D poses, isolated ViewportEngine capture with timeout/abort and exact-front RGBA comparison); workspace UI (`AnimationWorkspace.tsx`, `AnimationStage.tsx`, `renderScene.ts`, `animationWorkspace.css`) with extraction previews/refinement/approval, hierarchy, canvas click/drag/keyboard nudge, inspector edits/rig setup/validation, record/stop/play/auto-key + advanced timeline, turntable capture, overlay-free frame export, exact-front source download (MIME extension), save/reopen `.fposer`.
- **Review fixes:** two independent read-only reviews; all Critical/High and actionable Medium/Low fixed (reference/lock/provenance invariants, unrepaired-hole truthfulness, dangling attachments, canonical parse symmetry, heavy-loop bounds, creature default rigid-cutout, overlay-free frame export, stale async/preview URL/save-dirty races, NaN constraint checks, turntable timeout/abort, sub-threshold drag, strengthened E2E assertions, stage keyboard nudge, exact-front extension). One explicit deferred Medium: rendered rig skin deformation/bone-mesh-camera playback remains data/evaluation-only in v0.10 workspace, noted in UI/docs.
- **FposerLabs corpus:** 9 private assets, 9 succeeded, 0 failed, source hashes unchanged; 8 rigs structural+playback valid; 8 deterministic clips; holes 10,480,636 exposed / 311,076 bounded-filled / 10,169,560 unresolved; IoU null (no ground truth); 0 corpus turntable captures (no depth maps); 0 3D executions. Metadata copied to `docs/evidence/v010-benchmark.*` and `v010-corpus-manifest.*`; private outputs/contact sheets remain ignored under `FposerLabs/`.
- **FigCraft/ArtCraft:** actual FigCraft companion authored/saved in authorized `C:\Users\Administrator\I-Total-Transfer-FigCraft` root with 3 exported frames under `docs/design/v010-*.png` and `v010-animation-workspace-handoff.md`; repository `design/FabPoser.figcraft` NOT modified (configured root excludes repository; exact authorization documented). Installed ArtCraft apps/CLIs at `C:\Program Files\ArtCraft` inspected; PhotoCraft 0.24.6 and AniCraft 0.3.0 exercised offline via `scripts/artcraft-handoff-probe.py` on synthetic frames (PhotoCraft PNG?pcraft/PSD roundtrip 0 differing pixels; AniCraft 2-frame bitmap handoff rendered pixel-identical + 2-frame APNG/GIF); no runtime dependency/native rig transfer claimed.
- **Final verification observed:** format:check PASS; typecheck PASS; Vitest **46 files / 322 tests passed**; web build PASS (91 modules; `index-BowYua3M.js` 1,489.05 kB); existing browser E2E **165/165**; Animation E2E **43/43**; desktop build 0 warnings/0 errors; desktop first-run/manual **13/13**; corpus benchmark 9/9; ArtCraft probe PASS. Records: `docs/evidence/v010-final-regression.md`, `v010-independent-reviews.md`, `v010-animation-e2e.json`, `v010-regression-e2e.json`, `v010-desktop-first-run.json`, `v010-benchmark.json`, `v010-artcraft-cli-handoff.json`.
- **Preserved/limits:** pre-existing untracked user briefs/images untouched and never staged; `FposerLabs/` and `tests/e2e-output/` ignored; no model weights/private art committed. Pending/unverified: learned animation models, rendered rig deformation/camera tracks, animation templates/interchange, FigCraft repository sync authorization, production signing/clean-VM/Windows 11/second-PC remote TLS/human panel/NVIDIA-Linux-CUDA-BF16/literal VHD power-loss, v0.9.2.1 CI portability patch, no v1.0 tag.

### Checkpoint 2026-12-24 - v0.11.0 rendered skeletal animation, weighted mesh deformation & camera playback

- **Branch/base:** `feat/v0.11-rendered-rig-animation` from verified `main` baseline `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0`; version `0.11.0` across package/package-lock/APP_VERSION/csproj/Inno. Default Camera editor/ViewportEngine/depth/Model Library/binary v5/export/desktop/installer paths retained.
- **CI repairs:** certificate generator/key use exclusive owner-only creation and POSIX 0600 verification; Python 3.12 + pinned `cryptography==50.0.2`/`Pillow==13.0.0` installed and used via `PYTHON`; all pinned test models (DA2 + DA3) fetched before preview build; software WebGPU adapters (WARP/SwiftShader/llvmpipe/fallback) rejected by worker preflight so GPU-less CI uses portable WASM fallback; browser E2E supports hardware WebGPU (1024 input) and forced-WASM fallback (512 input on CI software renderer, 600 s timeout); CI runs v0.10 + v0.11 Animation Lab E2E and contact-sheet generation. CI fix commits include `75e0a94`, `2aa0be6`, `343e618`, `3c377cd` plus later E2E robustness commits; final GitHub Actions results recorded in `v011-final-regression.md`.
- **Skeletal/animation implementation:** `src/animation/skeletal.ts` (FK, bind/inverse-bind, limits, LBS, implicit rigid mesh, two-bone IK), integrated into evaluator; Canvas2D affine triangle skinning renderer with shared-edge expansion and exact bind fast path; camera affine matrix applied to stage/hit-testing/exports; rig editing pure API + `RigEditorPanel.tsx`; direct stage bone/joint/IK drag; bone/camera recording helpers + workspace record/auto-key/play/seek/loop; transparent evaluated PNG frame-sequence export (<=600 frames); sanitizer/validator hardening for mesh/IK/persistence.
- **Evidence:** E2E 45/45 checks with rendered pixel diffs, save/reopen of bone/IK/camera tracks, source hash checks; desktop smoke 12/12; private corpus 12/12; fixture contact sheets; performance JSON. Not claimed: keyframed IK, general IK/pin constraints, learned models/segmentation/pose, depth-based camera orbit in Animation Lab, sprite-sheet/video export, large-margin >24 fps at 1024+ (measured ~24.6 fps final clean run, ~23.9 fps under concurrent load). Private outputs stay ignored under `FposerLabs/Reports/v011-corpus/`; untracked user briefs/images were never staged or modified.
