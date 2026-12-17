# Tiefling Framework Adaptation — FabPoser

**Decision baseline:** 2026-12-15  
**Upstream:** https://github.com/combatwombat/tiefling  
**Inspected upstream revision:** 90095524e6f7b7b806e67a7379054c66d1b64a44  
**Upstream license:** MIT — Copyright (c) 2024 Robert Gerlach  
**Status:** source inspected; Tiefling Parallax implemented in the v0.2.0 vertical slice (Gates T0–T1, T2 single-view/T3 core/T4 project+export partial; see `docs/EXECUTION-STATE.md` for evidence and remaining gates).

Implementation notes (2026-12-15): the adapted renderer lives in `src/renderer/tiefling-compat/` (`shaders.ts`, `parallaxMath.ts`) and `src/renderer/depthMesh.ts`; the worker lives in `src/worker/depthWorker.ts` with job management in `depthClient.ts`. The shader keeps the upstream Rotate formula `mouseDelta * sensitivity * (1 - cameraMovement) * (depth - focusDepth * meshDepth) * vec2(-1, 1)` and blends it with a horizontal Strafe term by `cameraMovement / 0.5`; Camera Movement 0–0.5 drives both the blend and the default focus plane, while the separate Focus depth control can override the neutral plane. Edge preservation widens the damped border band. Depth expansion is a deterministic separable square max filter (bright = near) with optional alpha-mask awareness; the raw map is never mutated. The worker validates WebGPU with a real session + inference run and falls back to single-thread SIMD WASM; dynamic ONNX outputs smaller than the requested input are inverse-letterboxed. Stereo presentation modes (Full/HSBS/FSBS/Anaglyph) were implemented in v0.5 (see the v0.5 section at the end); not yet implemented: URL import, full fullscreen OS integration (clean preview + Fullscreen button exist), and native model manager UI (fetch script + missing-model state exist).

## 1. Direction

FabPoser will begin by recreating Tiefling's core image-to-depth-to-parallax workflow as a first-class FabPoser feature, not as an external link, optional plugin, or later model integration.

The first working renderer must reproduce the useful Tiefling experience:
- Drop an image into the viewport.
- Generate a depth map locally, or load the user's own grayscale/color depth map.
- Build a dense textured surface from image and depth.
- Render immediate mouse-controlled depth parallax.
- Adjust depth inference resolution, focus, movement sensitivity, render quality and depth expansion.
- Keep inference off the UI thread.
- Run locally/offline after model assets are installed.

Then FabPoser extends that foundation with true bounded perspective orbit, editable depth, subject isolation, layered anime decomposition and reliable project/export behavior.

**Important technical distinction:** the inspected Tiefling implementation is a fast pseudo-3D/parallax renderer, not a fully orbitable 3D character. Its TieflingView creates a THREE.PerspectiveCamera at a fixed position and a PlaneGeometry carrying per-vertex depth. Mouse coordinates are normalized and eased; a vertex shader offsets XY according to the vertex depth relative to a focus depth, sensitivity and an edge-preservation factor. The upstream UI exposes this focus parameter as a 0–0.5 slider labelled **Camera Movement**, with **Strafe** and **Rotate** at its endpoints and 0.25 as the default. In the inspected source, that slider changes shader focus/effect balance; it does not rotate the Three.js camera. This is why the effect feels immediate while not providing a physically complete camera orbit or unseen surfaces.

FabPoser keeps this fast mode as a compatibility renderer and adds a genuinely orbitable 2.5D scene mode. The two modes have separate labels and controls so users understand what the image can and cannot reveal.

## 2. Upstream implementation inspected

The upstream repository at the inspected revision contains a compact static web application:

| Upstream path | Responsibility | FabPoser treatment |
|---|---|---|
| site/public/index.html | Canvas host, controls, image and depth-map input, settings UI | Rebuild as FabPoser's desktop workspace; do not copy the old page wholesale |
| site/public/js/main.js | Alpine state, image/drop handling, settings persistence, loading flow, fullscreen and sharing | Port the useful workflow into typed React state and project commands |
| site/public/js/tiefling/tiefling.js | Three.js renderer, dense mesh, depth expansion, custom shaders, cursor movement, stereo views | Port/restructure into isolated renderer modules and retain upstream MIT attribution |
| site/public/js/worker.js | ONNX Runtime Web inference in a worker; WebGPU or WASM session | Rebuild as a robust model worker with capability detection, caching, cancellation and typed results |
| site/public/js/tiefling/package.json | Three.js and ONNX Runtime Web dependencies | Pin reviewed compatible versions in FabPoser's own package graph |
| site/public/models/depthanythingv2-vits-dynamic-quant.onnx | Quantized Depth Anything V2 Small ONNX model | Treat as a separately versioned model asset; do not copy a large binary blindly into Git |

Upstream documented dependencies include:
- Three.js (MIT).
- ONNX Runtime Web (MIT).
- Depth Anything V2 Small model weights (Apache-2.0, subject to the exact model revision/card).
- The DepthAnything-on-Browser adaptation (MIT).
- Alpine.js and Simplebar (MIT).
- Remix Icons (Apache-2.0).

FabPoser will not bring over the upstream node_modules directory, build outputs, large model binaries, example artwork, or unrelated PHP sharing backend.

## 3. Tiefling-compatible workflow contract

### 3.1 Image and depth-map inputs

Required:
- Drag/drop an image onto the viewport.
- Open image via file picker.
- Import a custom depth map.
- Accept grayscale depth maps (light/bright = near, dark = far by default).
- Detect and convert supported color depth maps, including the documented Turbo palette workflow.
- Preserve source alpha and image dimensions.
- Show image and depth-map previews and allow replacing/removing the custom depth map.
- Show the current depth-generation backend and job status.

Desktop additions:
- A blank project is the first-run state; do not randomly load an example or silently download a remote image.
- URL image/depth import is an explicit secondary action with clear remote-fetch disclosure. Local files are the default.
- Validate MIME/content, decoded dimensions and pixel limits; reject corrupt or unsupported input safely.
- Revoke temporary object URLs / release textures and decoded bitmaps on replacement and close.

### 3.2 Depth estimation

Recreate the upstream processing concept:
1. Decode input image.
2. Scale/pad to a supported square model input while tracking the exact crop/pad transform.
3. Preprocess RGB channels exactly as required by the selected pinned ONNX model (layout, normalization and channel ordering).
4. Run Depth Anything V2 Small ONNX inference off the UI thread.
5. Normalize the output depth tensor safely, including constant/near-constant maps and non-finite outputs.
6. Map the model output back to the original image coordinate system without stretching aspect ratio.
7. Return depth data, dimensions, model revision/hash, backend, duration and diagnostic metadata.
8. Cache by source hash + model hash/revision + every relevant preprocessing/inference parameter.

Backend order:
- ONNX Runtime Web WebGPU when the browser/WebView2 runtime actually exposes and passes a compatibility probe for the selected model.
- ONNX Runtime Web WASM as the dependable portable fallback.
- Later, a native ONNX Runtime DirectML or CUDA adapter may be evaluated through C#/.NET or C++ if measured performance or operator compatibility warrants it.
- CPU/manual workflow remains available if model execution is unavailable.

Do not infer WebGPU/DirectML compatibility from the GPU vendor or VRAM amount. Report the selected execution provider. Keep the worker isolated and restartable.

### 3.3 Depth-map expansion and mesh construction

Recreate the visual purpose of Tiefling's Depth Map Expansion: expand/dilate depth around unreliable outer edges to reduce stretched background fragments during parallax.

FabPoser improves the algorithm:
- Make the expansion radius an explicit integer parameter with bounded limits.
- Use a correct, deterministic morphological operation with a clearly documented near/far convention.
- Keep the original estimated depth map immutable; expansion produces a derived render map.
- Add mask-aware expansion so transparent background pixels do not become accidental foreground.
- Support a preview overlay that compares raw and expanded depth.
- Test at image borders, transparent hair edges and thin accessories.

Construct a dense image surface with:
- UVs, original texture coordinates and per-vertex depth.
- A configurable preview mesh resolution independent of source/export resolution.
- Typed arrays and predictable memory limits.
- Stable index/triangle winding and correct UV orientation.
- Edge/discontinuity handling and optional smoothing as named, independently adjustable operations.
- A deterministic mapping from depth value to scene displacement.
- Explicit disposal of geometry, materials, textures and render targets.

Do not copy inefficient object-per-grid-cell loops or implicit resolution assumptions from upstream. Use compact typed buffers, checked dimensions and reusable allocations.

### 3.4 Fast Tiefling-compatible parallax renderer

Preserve the recognizable effect:
- Cursor maps to normalized viewport coordinates.
- Mouse input updates target parallax values.
- Interpolation/easing smooths movement without laggy accumulation.
- A focus depth defines the neutral plane.
- Vertices nearer/farther than focus receive opposing depth-dependent screen displacement.
- A controllable movement sensitivity scales the effect.
- Edge-preservation reduces undesirable distortion at the outer image boundary.
- GPU shader renders the textured depth mesh in real time.
- Render pixel density / quality can be reduced during interaction.

Use explicit uniforms and a documented coordinate convention. Do not permit NaN/Infinity, stale uniforms, or frame-loop work that allocates memory.

This renderer is named **Tiefling Parallax** in FabPoser. It is the first renderer users can select and the first visual acceptance gate.

### 3.5 Interaction and settings to adapt

| Tiefling capability | FabPoser requirement |
|---|---|
| Drag image anywhere | Required |
| Image file picker | Required |
| Custom depth-map import | Required |
| Auto-generate depth | Required after the initial renderer slice |
| Maximum depth-map size | Required, with memory-aware presets |
| Camera Movement slider (Strafe ↔ Rotate; upstream focus parameter) | Required |
| Advanced numeric focus depth | Required in Advanced settings |
| Mouse sensitivity | Required |
| X/Y sensitivity and center offset | Required |
| Depth-map expansion radius | Required |
| Render quality / pixel density | Required |
| Idle movement | Optional and off by default in editing mode; may be enabled for preview |
| Fullscreen | Required |
| Hide controls / clean preview | Required |
| Saved local settings | Required; project-specific values belong in the project |
| Full / Half-SBS / Full-SBS / Anaglyph | Preserve as a later stereo-view gate, not a blocker for the first desktop single-view slice |
| Device orientation | Optional mobile/tablet extension; not a Windows desktop priority |
| URL parameters | Replace with project state and explicit command-line/deep-link import if needed |
| Bookmarklet | Do not port; it is a browser integration unrelated to the desktop core |
| Catbox share/upload API and PHP proxy | Do not port by default; FabPoser is local-first and must never upload source art silently |
| Random sample image at startup | Do not port; create an empty workspace and optional locally bundled synthetic sample |

Settings need schema validation, sensible defaults, migration, project/global scopes and a Reset to defaults action. Persist them through FabPoser's project/settings store, not unvalidated localStorage strings.

## 4. Tiefling camera limitations and FabPoser extensions

### 4.1 Preserve the fast effect

Do not discard the shader-displacement mode after adding orbit. It is a low-cost preview mode and an excellent user experience for small viewpoint changes.

### 4.2 Add true bounded orbit as a separate renderer mode

After Tiefling Parallax passes parity, construct an orbitable depth-mesh renderer:
- Use an explicit camera target/pivot.
- Orbit yaw and pitch around that target with mouse drag.
- Pan and dolly/zoom independently.
- Expose FOV and orthographic/perspective modes.
- Keep mesh depth, camera distance and source framing as separate parameters.
- Provide conservative validated movement limits per reconstruction mode and warn beyond them.
- Preserve the same source texture and depth field; camera input must never trigger regeneration.
- Use hole/disocclusion overlays where new pixels are exposed.
- Provide an exact front/flat fallback at zero angle.

A single-depth surface remains a 2.5D surface. It cannot recover a character's back, side anatomy or hidden clothing. Do not label it a full 3D turnaround.

### 4.3 Add layered orbit later

See-through semantic layers become a multi-plane/depth-ordered scene. This is the appropriate path for stronger occlusion changes and better anime character movement.

## 5. Reuse and licensing rules

Tiefling's repository declares MIT. FabPoser may adapt and redistribute covered source code under MIT, provided the MIT copyright and permission notice are retained in copies or substantial portions.

Rules:
- Pin the inspected upstream revision in the adaptation record.
- Preserve Copyright (c) 2024 Robert Gerlach and the upstream MIT text in THIRD-PARTY-NOTICES.md.
- Add a source/provenance header to files derived from upstream code, identifying the original path and the modifications made.
- Keep adapted code in a recognizable compatibility module (for example src/renderer/tiefling-compat/) so future upstream attribution and diffs remain clear.
- Do not copy upstream node_modules, minified third-party libraries, model binaries or sample art as if covered by the Tiefling MIT license.
- Audit all transitive dependencies and model weights separately.
- Prefer a reviewed, minimal port of the algorithm and feature behavior instead of wholesale copying the old UI/application shell.
- Keep a pinned upstream URL and revision in documentation so provenance is reproducible.

## 6. Correctness and performance problems to avoid while adapting

The upstream is a useful foundation, not a requirement to preserve every implementation detail or defect. Explicitly improve:
- Guard zero/constant depth range before min-max normalization.
- Validate tensor dimensions, element count and output names before indexing.
- Key inference-session caches by model revision and execution provider; close stale sessions on replacement.
- Add job IDs and cancellation so an older inference result cannot overwrite a newer imported image.
- Transfer buffers safely and avoid duplicate full-resolution RGBA/Float32 allocations.
- Preserve aspect ratio and inverse preprocessing transforms when unpadding the depth map.
- Revoke Blob/Object URLs and dispose previous Three.js assets on image change.
- Handle image-load errors and depth-load errors independently with actionable UI states.
- Bound mesh vertex count and render-target memory.
- Avoid allocating nested arrays or per-vertex objects on every geometry build.
- Ensure render loop cancellation and event-listener disposal on viewport unmount.
- Handle WebGL context loss and recovery.
- Clamp DPR/preview resolution for large/high-DPI displays.
- Preserve image alpha in the fragment shader and output render target; test premultiplication and edge fringes.
- Ensure the zero-angle path can render the original source directly for pixel-identical export.
- Keep the original depth map separate from expanded/filtered render data.

## 7. First implementation gates

### Gate T0 — Tiefling renderer shell

- Three.js viewport integrated in the FabPoser desktop workspace.
- Import image, import custom depth map and local drag/drop.
- Build depth mesh from a deterministic synthetic depth map.
- Fast Tiefling Parallax shader produces live pointer-driven perspective effect.
- The Camera Movement (Strafe ↔ Rotate) slider, advanced focus, sensitivity and render-quality controls work.
- Resource disposal on document replacement and close.
- Automated renderer/shader/math tests and a screenshot-based manual QA record.

### Gate T1 — Depth inference parity

- Isolated worker runs a pinned Depth Anything V2 Small ONNX model.
- WebGPU provider is selected only after a runtime probe; WASM fallback is verified.
- Preprocess/postprocess matches the selected model card/ONNX export.
- Inference progress, cancellation, model caching and failure recovery work.
- Generated depth feeds the T0 renderer without UI blocking.
- Custom depth maps remain usable when no model is installed.

### Gate T2 — Tiefling settings and UX parity

- Full feature settings panel and persistence.
- Depth-map expansion with raw/expanded previews.
- Image/depth replacement, reset, fullscreen and hide-controls preview.
- Optional idle motion.
- Stereo display modes and their tests after the single-view renderer is stable.

### Gate T3 — FabPoser camera upgrade

- True bounded orbit/pan/zoom camera.
- Numeric yaw/pitch/roll/FOV and view presets.
- Camera controls independent of depth editing.
- Artifact/disocclusion overlays and front exact view.
- Legacy Tiefling Parallax remains selectable.

### Gate T4 — Product-grade scene workflow

- Versioned project save/reopen, exact source hash, transparent export.
- Manual mask and depth editing.
- Anime-specific See-through layer import/inference.
- Layered camera scene, occlusion repair and export.

No gate is complete until implementation, build, automated tests and observed manual QA results are recorded in docs/EXECUTION-STATE.md.

## 8. Reference and provenance sources

- [Tiefling repository](https://github.com/combatwombat/tiefling)
- [Tiefling README](https://github.com/combatwombat/tiefling/blob/main/README.md)
- [Tiefling architecture notes](https://github.com/combatwombat/tiefling/blob/main/info.md)
- [Tiefling renderer source](https://github.com/combatwombat/tiefling/blob/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/js/tiefling/tiefling.js)
- [Tiefling inference worker](https://github.com/combatwombat/tiefling/blob/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/js/worker.js)
- [Tiefling app state and loading flow](https://github.com/combatwombat/tiefling/blob/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/js/main.js)
- [Tiefling MIT license](https://github.com/combatwombat/tiefling/blob/main/LICENSE)
- [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2)
- [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html)
- [Three.js](https://threejs.org/)

## v0.3.0 update (2026-12-16)

- **Depth fidelity / Tiefling parity:** Root causes of the v0.2 discrepancy were (1) the quantized ONNX model was used for WebGPU while upstream WebGPU loads the FP16 artifact; (2) FabPoser defaults differed (512 inference, sensitivity 1.0, expansion 4, 512 mesh, enhanced Strafe/edge shader) from Tiefling (1024, 0.5, 7, 1024 mesh, rotate-only shader with 0.02 edge band); (3) upstream leaves a 2–8 px zero border because model output (1022/504/756) is drawn unrescaled, while FabPoser now inverse-letterboxes properly.
- **Implemented:** provider-accurate model registry (DA2 Small FP16 WebGPU + dynamic-quantized INT8 WASM fallback, DA3 Small FP32 ONNX with external data + confidence map), artifact SHA-256 verification in worker, per-family preprocessing adapters, retained float32 raw depth + true 16-bit depth PNG export with JSON sidecar, separate inference vs output dimensions, Tiefling-compat default shader path vs Enhanced path, Tiefling-compatible defaults, automatic depth generation on import/drop with missing-model queue/auto-retry, Lock/Freeze View with immutable snapshots in both renderers, isolated offscreen export renderer (no live viewport mutation), PNG/JPEG/WebP/Depth16+sidecar/GLB 2.5D exports with resolution presets and per-project prefs, project schema v2 (v1 migration, float-depth hash verification), model manager UI, responsive fixes at 100/125/150% scaling.
- **Measured (AMD RX 6700 XT, Chrome 158 headless, Windows 10 19045):** live Tiefling deployed site tested with drag-drop local processing (no sharing/upload): 1024 fixture r=0.986 as-rendered / 0.991 after neutralising upstream's unrescaled 1022→1024 mapping; 512 fixture r=0.942 (effective upstream input clamped to 512). DA3 Small outputs inverse depth and is inverted into bright=near (r=0.88 vs DA2). Timing (WebGPU validated): DA2 FP16 1024 auto ~3.4 s wall (inference ~0.9–2.1 s), 768 0.27 s warm, 512 0.46 s; DA3 504 ~4 s cold, WASM DA3 6.5 s; DA2 INT8 WASM 1024 ~23 s. DirectML native (Microsoft.ML.OnnxRuntime.DirectML 1.24.4) session creation failed with DXGI 887A0004 (device unsupported) on this remote Win10 session; Windows ML not available on Win10 19045. No CUDA on this AMD system.
- **Excluded models:** DA3 Mono-Large (no validated ONNX export); See-through Marigold anime depth (Diffusers/PyTorch stack, OpenRAIL++ restrictions, preflight failed: no CUDA/PyTorch, Win10 AMD); Marigold V2 (Linux/CUDA + ~17 GB GPU requirement); Apple Depth Pro 2 (non-commercial research-only weights).
- **Limitations:** manual mask brush/depth painting, WebP lossless (Canvas encoder is lossy only), ORA/PSD layered export (no layer scene yet), EXR normals, native DirectML/WinML execution, stereo modes remain future work. Model manager installs via explicit 
pm run fetch:model CLI (hash-verified); no automatic downloads. GLB validated with Khronos glTF Validator (0 errors); PNG/JPEG/WebP/GLB decoded/validated in browser/tests. Independent code review requested via subagent.
- **Evidence:** docs/evidence/parity-comparison-sheet.png, parity-report.json, parity-1024.json, 03-e2e-evidence.json, 03-*.png, directml-benchmark.txt, 	ests/parity-output/live-default, live-1024. Unit tests 75/75; E2E v0.3 51/51; benchmark 60 fps avg on DA2 FP16 WebGPU 1024 with 1024 mesh. FigCraft updated (page 03, frames 03-freeze-and-model-manager, 03-export-workflow; docs/design/v03-*.png).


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
