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
