# FabPoser Master Execution Directive

**Directive ID:** FABPOSER-MASTER-EXECUTION-2026-12-15-TIEFLING-FIRST  
**Repository:** https://github.com/shambrain/FabPoser  
**Default branch:** main  
**Execution environment:** OpenChamber + OpenCode + OMO Slim + Superpowers + FigCraft + Visual Studio  
**Priority:** adapt Tiefling first, build a working app, then expand camera and anime reconstruction.  
**Do not stop at a plan or research report.**

## 1. Mission

FabPoser is a local-first Windows desktop application for taking an existing 2D character illustration, creating a controllable 2.5D scene from it, changing the view with the mouse and exporting the selected view as an image.

The user's frustration is that prompting an image model for a new angle often changes the character's identity, line work, anatomy, outfit, style or composition. FabPoser must remove that regeneration loop.

**Product promise: MOVE THE CAMERA. KEEP THE ARTWORK.**

The original source image is immutable. Derived depth maps, masks, layers, inpainted regions, meshes and inferred geometry are separate assets. Changing the camera must render from existing assets and never invoke image generation as a side effect.

## 2. Highest-priority decision: adapt Tiefling first

The user explicitly wants FabPoser to begin by recreating and adapting the framework of:

https://github.com/combatwombat/tiefling

Read:
- docs/TIEFLING-ADAPTATION.md
- docs/adr/0001-tiefling-first-rendering.md
- THIRD-PARTY-NOTICES.md

The upstream repository is MIT-licensed. The inspected source revision is:

90095524e6f7b7b806e67a7379054c66d1b64a44

Its useful architecture:
- Three.js viewport and textured dense plane.
- Per-vertex depth field and UVs.
- Custom shader for depth-relative pointer displacement.
- Focus plane, sensitivity, pointer normalization and easing.
- Depth-map expansion to reduce stretched outer pixels.
- ONNX Runtime Web inference inside a Web Worker.
- Depth Anything V2 Small ONNX model.
- WebGPU where actually supported, with quantized WASM fallback.
- Custom depth-map import, image drag/drop, settings, fullscreen and optional stereo modes.

**Do not misrepresent Tiefling as a full 3D camera orbit.** Its inspected renderer initializes a fixed-position perspective camera; the mouse effect is principally a depth-dependent shader displacement over a 2D plane. Reproduce this fast, successful parallax mode first and preserve it permanently as a renderer option. Then build a separate real bounded 2.5D camera-orbit renderer.

Adapt useful source behavior and code under MIT while retaining Robert Gerlach's copyright and the full MIT notice. Do not copy node_modules, minified third-party dependencies, model binaries, sample art, the PHP/Catbox uploader, browser bookmarklet, random sample startup or automatic remote upload. Fix upstream limitations rather than preserving defects.

## 3. Approved product design — do not restart requirements discovery

The product intent and initial architecture are already documented and accepted. Use the installed Superpowers methodology, but do not ask the user to repeat settled requirements or restart a redundant brainstorming interview.

Read, in order:
1. AGENTS.md
2. docs/PRODUCT-SPEC.md
3. docs/RESEARCH.md
4. docs/TIEFLING-ADAPTATION.md
5. docs/adr/0001-tiefling-first-rendering.md
6. docs/IMPLEMENTATION-ROADMAP.md
7. THIRD-PARTY-NOTICES.md

The user approved:
- Tiefling-compatible parallax as the first working renderer.
- Depth Anything V2 Small via ONNX Runtime Web as the first auto-depth candidate.
- A separate true camera-orbit mode after Tiefling parity.
- See-through for later anime-specific layer decomposition.
- A local-first application with no automatic source-image upload.
- Use of existing Superpowers, OMO Slim, Visual Studio and FigCraft integrations.
- A polyglot codebase when it offers a measurable technical advantage; do not force everything into Rust.

## 4. Required Superpowers workflow

Superpowers is already enabled in OpenChamber/OpenCode. Use the installed plugin; do not reinstall it or edit global OpenCode/plugin configuration.

At the start of each implementation task:
- Use the Superpowers bootstrap/skill-discovery workflow.
- Check and invoke relevant skills before acting.
- Use brainstorming only to resolve a genuinely new ambiguity; the approved FabPoser requirements already exist and do not need a repeated interview.
- Use writing-plans to produce a bite-sized, file-specific implementation plan.
- Use using-git-worktrees before code implementation and preserve main.
- Use test-driven-development for code: RED → observe failure → GREEN → observe pass → REFACTOR.
- Use subagent-driven-development or executing-plans to implement the plan.
- Use dispatching-parallel-agents for independent research, implementation and test tasks.
- Use requesting-code-review between meaningful task batches and before finishing.
- Use systematic-debugging for failures and verification-before-completion before declaring success.
- Use finishing-a-development-branch for commit/PR/worktree completion.

Do not claim to have used a skill unless the installed skill was actually invoked. Follow the current installed version, not remembered instructions. Keep a task checklist and mark each implementation item complete only after observed evidence.

## 5. FigCraft is the actual UI design tool

FigCraft is installed/enabled and its agent/MCP connection is available. Use that existing integration; do not search for executable paths, reinstall it or ask the user to configure it.

Create the real FabPoser interface design, not just a text description:
- Use FigCraft to create the primary desktop workspace, dark/light design tokens, typography, spacing, panel sizing, buttons, menus, inspector controls, status states and reusable components.
- Design the main viewport plus source/depth preview, renderer mode switch, layer/depth inspector, camera controls, model/backend status, progress/error states and export flow.
- Create a prototype for import → depth → parallax → true orbit → export.
- Use Dev Mode/inspect/handoff to extract measurements, component properties and implementation references.
- Save the editable design at `design/FabPoser.figcraft`; save review screenshots and developer handoff in `docs/design/`. Follow the exact checklist in `design/README.md`. Do not substitute static screenshots for the editable document.

- Use FigCraft's existing agent/MCP tools and configured automation roots. Respect its file boundaries; do not bypass its sandbox or write-scope restrictions.
- Validate the real application against the design. Generated code from FigCraft is a handoff reference, not trusted production code. Review, implement and test real components.

If the FigCraft connection is not actually surfaced to the OpenCode session, document that exact integration blocker and continue with the rest of the work. Do not spend time looking for installation paths.

## 6. Visual Studio and polyglot engineering

Visual Studio is installed and enabled. Use it as a first-class development, build, debugging and profiling environment. Do not add path-discovery or installation-verification chores.

Do not force FabPoser into Rust-only architecture. Current choices:
- React + TypeScript + Three.js for the interactive editor and renderer.
- ONNX Runtime Web worker for Tiefling-compatible Depth Anything inference.
- Tauri 2/Rust is the provisional desktop shell.
- A small .NET 10 WinUI/WPF + WebView2 host comparison is allowed and required before deep host investment if it can be measured quickly.
- C#/.NET may host Windows-specific file/process integration or ONNX Runtime DirectML if it is superior for a verified use case.
- C++ may implement an image-processing, codec or performance-critical native component if profiling proves it necessary.
- Python is reserved for isolated adapters such as See-through and other research models, not the synchronous UI path.

The host selection must be based on a small working spike and observable criteria: WebView2/Three.js compatibility, drag/drop, native dialogs, file security, project persistence, worker lifecycle, DirectML option, debug/profiling workflow, packaging, startup/memory and maintainability. Record the result in an ADR. Do not build two complete shells or maintain duplicate implementations.

## 7. First implementation session — build the Tiefling vertical slice

The first visible app must already do the Tiefling effect. An empty desktop shell is not the milestone.

### Step A — workspace and UI
1. Create a feature worktree/branch from the latest main.
2. Implement the desktop host and React/TypeScript workspace.
3. Use the FigCraft design as the live UI specification.
4. Add CI, formatting, lint/typecheck, Rust/.NET build checks as selected, frontend tests and renderer tests.
5. Add a central viewport and settings panel.

### Step B — working Tiefling renderer
1. Import an image from file picker and drag/drop.
2. Import a custom depth map from file.
3. Build a deterministic synthetic depth map for tests.
4. Implement a dense textured Three.js plane with UVs and per-vertex depth.
5. Recreate the Tiefling-style shader displacement:
   - normalized pointer;
   - eased movement;
   - depth relative to focus;
   - sensitivity-scaled XY displacement;
   - edge-preservation factor.
6. Expose focus, sensitivity, X/Y offset and preview quality.
7. Add depth expansion and raw/expanded preview.
8. Preserve alpha and ensure renderer resources are correctly disposed.
9. Add an exact flat/front mode.

### Step C — actual Depth Anything V2 inference
1. Pin and record the exact Depth Anything V2 Small ONNX revision and SHA-256.
2. Implement the inference path in a dedicated worker using ONNX Runtime Web.
3. Probe WebGPU at runtime and validate session creation/inference; fall back to WASM.
4. Match model preprocessing, input names, output names, tensor shape and inverse padding.
5. Handle constant maps, NaN/Infinity and invalid output without crashing.
6. Add progress, job IDs, cancellation and stale-result rejection.
7. Feed the generated depth map into the Tiefling renderer.
8. Keep the user-provided depth-map path available when the model is absent.

### Step D — complete Tiefling workflow and project safety
1. Add settings defaults, schema validation and persistence.
2. Add fullscreen and hide-controls clean preview.
3. Add optional idle movement, off by default while editing.
4. Add source hash, versioned project save/reopen and cache handling.
5. Export transparent PNG and flattened PNG.
6. Verify exact zero-angle output is pixel-identical to the original source.
7. Record manual QA screenshots, app launch, benchmark and exact test results.

Do not port browser sharing/upload or the bookmarklet. Do not load random remote example art on startup.

## 8. Planned renderer progression

1. **Tiefling Parallax:** fast, lightweight, cursor-driven shader effect. This is the first renderer and remains available.
2. **Orbitable Depth 2.5D:** real perspective camera orbit around a pivot using the same image/depth assets, with conservative limits and hole/artifact warnings.
3. **Anime Layer Scene:** See-through semantic layers, independent depth planes, manual z-order and derived hidden-region repair.
4. **Reconstructed 3D:** optional experimental AI-generated geometry, explicitly labeled as inferred.

A single depth plane is not a full 3D character. Never promise an exact back view from one image.

## 9. Model and hardware rules

- First model: Depth Anything V2 Small ONNX.
- First inference runtime: ONNX Runtime Web worker.
- WebGPU is conditional on an actual successful runtime/provider/model test.
- WASM is the fallback.
- Later native DirectML/CUDA alternatives require an evidence-backed comparison.
- See-through is a later anime-quality backend with its own pinned runtime, GPU, memory and model-license audit.
- Do not infer AMD ROCm Windows compatibility from VRAM size.
- Keep manual/custom depth mode available at all times.
- Model downloads must be explicit, pinned, checksum-verified and license-aware.
- No silent source-image uploads.

## 10. Non-negotiable product invariants

1. Source bytes are immutable and their hash is recorded.
2. Camera changes never call image generation.
3. Exact mode at zero angle preserves source pixels and alpha.
4. Tiefling Parallax is deterministic for the same source, depth and settings.
5. Orbit mode is separate from Tiefling Parallax and clearly labeled.
6. Source pixels, depth-warped pixels, inpainted pixels and generated geometry remain distinguishable.
7. Manual corrections take precedence over model suggestions.
8. Alpha and color-space behavior are tested end to end.
9. No automatic uploads or telemetry containing image content.
10. Model code, weights, data and third-party dependencies have separate provenance/license records.
11. Missing models, unsupported hardware and worker failure cannot make the editor unusable.
12. Never claim features passed without observed build/test/manual evidence.

## 11. Engineering gates

For every milestone:
- Run formatter, linter, typecheck and language-specific static analysis.
- Run Rust/.NET/C++ tests for selected native components.
- Run frontend tests.
- Run shader/depth/camera math tests.
- Build the desktop app/package.
- Launch the actual application.
- Exercise the exact end-to-end workflow.
- Inspect app visuals against the FigCraft design.
- Inspect memory/resource cleanup and error paths.
- Review the full diff, tree state and commit.
- Record commands, outputs, test counts and screenshots in docs/EXECUTION-STATE.md.

Critical regressions block a milestone:
- source hash changes;
- exact front export differs in exact mode;
- alpha lost or fringed;
- shader has invalid/non-finite depth behavior;
- worker result from an old job replaces a new document;
- inference blocks the UI;
- GPU resources/worker sessions leak across project replacement;
- camera changes trigger model generation;
- missing backend crashes the app;
- save/reopen loses source/depth/settings;
- export includes checkerboard or UI overlays;
- FigCraft design and real app materially diverge without a documented reason.

## 12. Evidence and status ledger

Maintain docs/EXECUTION-STATE.md. It must include:
- branch and commit;
- milestone and acceptance criteria;
- implementation summary;
- exact build/test commands and pass/fail counts;
- actual app launch and manual QA observations;
- screenshots and output hashes;
- Tiefling compatibility measurements;
- model revision/hash, runtime, provider, device and memory/time results;
- native host comparison results;
- known failures/blockers and next task.

Do not include credentials, private image content or machine-specific user paths.

## 13. Final report

Report:
- branch and commit SHA;
- files changed;
- what actually works in the launched app;
- exact build and tests performed with counts;
- Tiefling renderer behaviors recreated and evidence;
- model/backend/hardware actually exercised;
- Visual Studio/FigCraft use and artifacts;
- exact source hash/zero-angle alpha checks;
- remaining gaps and next gate.

Never describe research, a mockup, an unlaunched scaffold or a partial renderer as a completed application.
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


## v0.5.1 hierarchical layers execution note (2026-12-19)

- Contracted rendering/node scope for this milestone was realized as the canonical hierarchy API
  (`src/lib/layerHierarchy.ts`), isolated group opacity compositor, schema v4 migration and a real
  hierarchical LayersPanel with drag/drop/context-menu/keyboard parity through one mutation function.
- Visual design stayed aligned through FigCraft page 07 (`v051-layer-tree-hierarchy`,
  `v051-layer-tree-states`) and handoff exports under `docs/design/v051-*`.
- Manual interactive Krita/GIMP GUI validation was performed (not CLI-only) with screenshots,
  hashes, version records and composite comparisons in `docs/evidence/v051-krita/` and `v051-gimp/`.
- v0.6 See-through foundation was implemented after that note (v0.6 section below); real
  inference/evaluation remains blocked on this host and is not claimed.

## v0.6.0 See-through reconstruction execution note (2026-12-20)

- **Executed foundation:** pinned upstream/model provenance + LICENSE/NOTICE audit, license-aware
  model registry and ack-gated manual install/package-import UI; isolated Python worker protocol v1
  + full snapshot file pins + normalized package normalizer/validator; TypeScript package importer
  + editable AI-inferred semantic layers with schema v4 derived persistence, compositor and ORA
  export; private-compute security/streaming transport contracts; optional Anime Reconstruction mode
  with source preview/hash, fixture-only warning, before/after review/selective import/reject/undo/
  provenance; FigCraft page 08 and handoff/evidence updates.
- **Independent review + fixes:** two separate-context reviews (code/security and licensing/honesty)
  completed; critical/high and material medium findings fixed before release. Details:
  `docs/evidence/v06-review.md`.
- **Verified after review fixes:** unit 23 files / **185 tests**; Python worker **12/12**; browser E2E
  **152/152**; real Windows desktop host **7/7** (`scripts/desktop-v06-test.mjs`); `format:check`,
  `typecheck`, `build`, `desktop:build` pass. Evidence under `docs/evidence/v06-*`,
  `docs/SEE-THROUGH-INTEGRATION.md`.
- **Blocked / not claimed:** Gate 2/4/7 - this host has Windows 10 19045 + RX 6700 XT with no
  compatible runtime/weights/private host; preflight exits 3. No real model inference, raw output
  inspection, artwork quality result, VRAM/RAM inference benchmark, live private transport or
  per-layer derived alpha/depth painting is claimed. No cloud fallback, no auto-downloads, no bundled
  weights, no private artwork committed. Schema stays v4 per requirement; older v0.5.3 readers report
  HASH_MISMATCH on derived projects, so v0.6.0+ is required.
- **Next action:** on an explicitly provided compatible GPU host (or paired private worker), follow
  `docs/SEE-THROUGH-INTEGRATION.md`/`worker/seethrough/README.md`, review the captured inherited
  OpenRAIL terms, install pinned environment/weights explicitly, run preflight, perform a real
  inference + artwork evaluation and record raw outputs/hashes/timing/memory; then continue the
  validator/exporter/tooling roadmap without fabricating results on unsupported hardware.

## v0.6.1 Per-layer editing & deployable worker execution note (2026-12-20)

- **Executed in this slice:** Gate 0 baseline; per-layer semantic layer asset ownership + alpha/depth
  editors + coordinate inversion + previews/sampling + unified bounded tile-patch history +
  schema v4 additive persistence/hash verification + UI mode 6 Layer Edit; deployable Linux/CUDA
  Docker/Compose/non-Docker installer + explicit pinned model installer + full body-parser pin +
  hardware/GPU probe preflight + profiles; paired HTTPS private transport server + TS client with
  pairing/session/replay/bounds/cancel/verified download/purge + mock-worker TLS integration tests;
  PSD normalizer real controlled fixture tests with groups/offsets/alpha/visibility/opacity/
  composite/malformed rejection and TS group import; independent review + fixes.
- **Verified:** `npm run format:check`, `typecheck`, `test` (25 files / 206 tests), `build`, `e2e`
  (163/163), `desktop:build`, real `desktop-v06-test` (9/9), isolated Python (23/23: 12 worker,
  9 installer, 2 controlled PSD), worker preflight exit 3, installer dry-run exit 0 (45 files /
  6,988,103,205 bytes). Evidence `docs/evidence/v061-*`, `docs/SEE-THROUGH-INTEGRATION.md`,
  FigCraft page 09.
- **Blocked/unclaimed:** Linux/CUDA Docker build/run, real NVIDIA GPU preflight `available:true`,
  real model weight download/installation, real See-through inference/PSD output, real artwork
  evaluation and GPU RAM/VRAM performance. Pinned `psd-tools==1.14.2` was not resolvable on this
  host's PyPI index (controlled PSD tests used psd-tools 1.28.0 temp env). Browser/WebView2 lacks a
  native certificate-pin bridge; pin field is refused until a native verifier exists, while OS
  TLS validation is used with empty pin. Mock worker fixtures are never claimed as inference.
  Schema stays v4.

- **Next action:** on an explicitly authorized compatible Linux/CUDA host (or paired private
  worker), resolve/install exact pinned requirements including psd-tools 1.14.2 (or approved
  artifact mirror), review licenses, run `install_models.py` explicitly, build/run worker, make
  `worker.py preflight` exit 0, run real inference on authorized art and record raw PSD/asset
  hashes/timings/peak RAM+VRAM; validate real PSD through `psd_normalizer`/importer; then wire a
  native pinned-TLS bridge if certificate pinning is required.

## v0.9.0 production qualification directive update (2026-12-22)

v0.9 completes the distributable Windows release path on top of v0.8.1:

- Build a real self-contained .NET 10 win-x64 + Inno Setup per-user installer with WebView2 prerequisite handling, associations, shortcuts, upgrade/uninstall and preserved user data/model cache; ship license and See-through notice texts.
- Add capability-aware first-run/setup and user model-cache manager; never claim GPU support from vendor names, never bundle or silently download weights, and keep the full manual editor usable without AI.
- Extend review-only quality guardrails and prepare a blind human-review package without fabricating human results.
- Harden native TLS certificate rotation and security; verify controlled rotation on the built desktop.
- Stress binary persistence, enforce writer/parser symmetry and bounded source decode, and document literal disk-full/power-loss limits honestly.
- Run five independent read-only reviews (quality, native security, persistence, installer, licensing); fix all Critical/High findings and rerun affected suites.
- Publish only after actual gates: feature branch commit, fast-forward local main, normal fast-forward push to origin, remote verification; tag only when actual gates pass and pending items (clean VM, second PC, human panel, CUDA/Linux/BF16, literal VHD/power-loss, code signing) are clearly marked pending.

## v0.9.1 release-candidate qualification update (2026-12-22)

- Sign release binaries/installer/uninstaller with SHA-256 + RFC 3161 timestamp through configurable Artifact Signing or cert-store; fail closed when signing configuration is absent; explicitly label unsigned/development-certificate builds non-production. Run `npm run release:verify` on final artifacts.
- Build and verify both online (~2 MB bootstrapper) and offline (~295 MB standalone) WebView2 variants; never remove shared WebView2 runtime. Test clean VM when disposable environment exists; otherwise leave clean-machine gate pending.
- Test model manager through actual built desktop UI with real pinned download: progress/cancel/restart/resume/hash/delete/user-data; keep source/revision/license/disk metadata visible.
- Run full regression, six independent reviews, docs/evidence sync; do not create v1.0 production tag while clean-VM, production signing and other documented gates are pending.

## v0.9.2 execution note (2026-12-23)

v0.9.2 implementation, regression and independent review results are recorded in `docs/evidence/v092-README.md` and `docs/evidence/v092-final-regression.md`. Preserve the existing untracked user files and historical v06*/v061*/v08*/v09* evidence; external gates (production signing, clean VM/missing WebView2, second-PC remote TLS, human panel, NVIDIA/Linux/CUDA/BF16, literal VHD disk-full/power-loss) were not claimed as passed. FigCraft source update remained blocked by its configured automation root and is documented honestly.
