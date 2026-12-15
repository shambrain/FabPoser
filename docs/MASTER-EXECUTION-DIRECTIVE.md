# FabPoser Master Execution Directive

**Directive ID:** FABPOSER-MASTER-EXECUTION-2026-12-15  
**Repository:** https://github.com/shambrain/FabPoser  
**Default branch:** main  
**Execution environment:** OpenChamber + OpenCode + Oh My OpenCode Slim (OMO Slim)  
**Priority:** build a working, tested desktop product; do not stop at research or planning.

## 1. Mission and product definition

FabPoser is a local-first desktop application for taking an existing 2D character illustration, building an editable 2.5D scene from it, changing the camera angle interactively with a mouse, and exporting the selected view as an image.

The core user frustration is that asking an image model for another angle changes the artwork: character identity, face, anatomy, colors, composition and line quality can drift. FabPoser exists to remove that regeneration step.

**Product promise: MOVE THE CAMERA. KEEP THE ARTWORK.**

The imported image is immutable. AI models may create derived masks, depth maps, semantic layers, inpainted hidden regions or inferred 3D geometry. The camera editor renders from those assets and never regenerates the visible source illustration as a side effect of orbiting.

Read and follow:
- `AGENTS.md`
- `docs/PRODUCT-SPEC.md`
- `docs/RESEARCH.md`
- `docs/IMPLEMENTATION-ROADMAP.md`

If this directive conflicts with a more detailed product invariant in `AGENTS.md` or `PRODUCT-SPEC.md`, preserve source immutability, deterministic rendering, safety and data integrity first; document the conflict and update the documents.

## 2. What is already established

The initial project documentation/research commits establish:
- The closest anime-specific decomposition pipeline is See-through.
- Tiefling is a strong precedent for local depth-based mouse orbit, but depth warping has bounded movement and stretch/occlusion artifacts.
- Stretchy Studio and Anime2.5DRig are useful layered-character/rigging references, but FabPoser's first focus is camera control and still export, not timeline animation.
- Depth Anything V2 Small is the first generic depth model candidate to evaluate.
- See-through is the primary anime-quality backend candidate, subject to real hardware/runtime validation and per-checkpoint license review.
- Full image-to-3D generation is optional and explicitly inferred; it is not the foundation of the MVP.
- The user's target environment includes Windows and an AMD RX 6700 XT 12 GB GPU. Current official Windows ROCm support does not list RX 6700 XT. Do not assume CUDA/ROCm availability or use VRAM capacity as a proxy for compatibility.

Research is a decision input, not an excuse to defer implementation. Build the deterministic editor first.

## 3. Execution rules

1. Inspect the actual working tree, branch, remote, commit history, files, installed toolchains and environment before making changes.
2. Do not assume the repository is still empty; later work may already exist. Preserve every unrelated change and untracked file.
3. Do not delete, reset, clean, force-push or rewrite history to create a clean starting point.
4. Create a feature branch for implementation, based on the latest main, unless an active user-provided branch is clearly intended. Never force-update the remote.
5. Implement the highest-priority incomplete roadmap milestone that can be verified in this run. Do not stop after a plan, wireframe, architecture report or empty scaffold.
6. Build and test after each meaningful slice. Fix failures introduced by the work before proceeding.
7. Keep a working product at each commit. Commit small coherent changes with descriptive messages.
8. Update the product specification, roadmap, architecture decision records and execution evidence when actual implementation changes a decision.
9. Do not ask the user to resolve non-blocking technical ambiguity. Choose a reversible, documented default and continue.
10. If a dependency, model or hardware path is unsupported, preserve the core editor and implement a graceful fallback. Do not make the whole project dependent on it.
11. Do not claim something is built/tested unless it is present in the repository and the exact validation command was run.
12. Stop only at a genuinely blocked external prerequisite or a completed, verified milestone. Document the blocker precisely and continue other independent work.

## 4. First OpenChamber session: immediate build objective

The first implementation session must deliver a **vertical slice of Milestones 0 and 1**, with the first usable portion of Milestone 2 if feasible:

1. Bootstrap a buildable Windows desktop app with Tauri 2, Rust, React, TypeScript and Three.js (verify current compatible versions and Windows support first).
2. Add automated formatting, lint/typecheck, Rust tests, frontend tests and CI.
3. Launch into a professional editor workspace, not a marketing page.
4. Import one PNG and render it in a large central viewport.
5. Handle transparent RGBA images correctly and show a checkerboard backdrop.
6. Support fit-to-view, 100%, zoom, pan and reset.
7. Preserve the input source bytes and content hash.
8. Provide a flat/exact mode that shows the original with no AI dependency.
9. Add a minimal manual background key/mask correction path only after import/display and source preservation tests pass.
10. Create a versioned project file and save/reopen one test image.
11. Export an exact transparent PNG and prove the output pixels/alpha match the source in the unchanged zero-edit state.
12. Document the actual Windows setup/build/test commands.

Do not start with branding, online accounts, cloud storage, prompt authoring, full 3D inference, timeline animation, plugin marketplace or elaborate settings.

### First session acceptance

- A clean clone builds with documented commands on the tested Windows environment.
- The app actually launches.
- A test RGBA image imports and displays.
- The source hash is unchanged after viewing, saving and exporting.
- Exact-mode export is pixel-identical to the input, including alpha and dimensions.
- Save/reopen restores a valid project.
- CI and local tests pass.
- The commit SHA, build output and test counts are recorded.

If a feature cannot be completed in the current environment, finish all independent parts, record the uncompleted portion as a gate, and do not simulate success with a mock.

## 5. Target architecture and boundaries

Initial chosen direction:
- Tauri 2 / Rust native host.
- React + strict TypeScript editor.
- Three.js / WebGL viewport and camera.
- Isolated Python model worker added when inference is introduced.
- Versioned project schema and asset store.
- Typed, versioned IPC for frontend/native and native/worker interactions.

Before creating the app, verify current versions, package compatibility, Windows 10/11 support, WebView2 requirements, and build prerequisites from official documentation. The user environment may differ; record observed tool versions.

Architecture responsibilities:

**Rust/Tauri**
- Safe file operations and dialogs.
- Project schema, atomic save and recovery.
- Asset hashing and cache.
- Worker process lifecycle and job cancellation.
- Export path management.
- Structured native errors.

**React/TypeScript**
- Workspace and panels.
- Tool state, project state and edit history.
- Typed command calls.
- Progress/error/diagnostic UI.

**Three.js**
- Source image pass.
- 2.5D depth-mesh and layer scene.
- Camera/orbit controls.
- Preview overlays.
- Offscreen render export.

**Python model worker (later milestone)**
- Isolated segmentation, matting, depth, See-through and optional image-to-3D adapters.
- Pinned model versions and weight hashes.
- Progress/cancellation/structured failures.
- No arbitrary shell access.

The app must be useful without the Python worker or an accelerator.

## 6. Core technical decisions

### 6.1 Source immutability and exact front view

This is a release-blocking invariant:
- Store the original file unchanged or store an exact lossless copy and verify it with SHA-256.
- Derived operations write new assets and do not edit the original.
- Exact/flat mode should composite the original directly when possible; do not rely on a lossy GPU round-trip to recreate its pixels.
- Add golden tests for image bytes, dimensions, RGBA values and alpha.
- Never change a visible source pixel during camera movement.
- Inpainting, if added later, must operate only on a separate derived repair layer/mesh texture.

### 6.2 Camera model

- Use a stable arcball/trackball camera around an explicit pivot.
- Default mouse: left-drag orbit; right/middle drag pan; wheel zoom.
- Expose yaw, pitch, roll, FOV, target and reset.
- Separate camera transforms from mesh/depth editing.
- Provide conservative validated movement limits per reconstruction mode.
- Display a warning when the user moves beyond the reliable range.
- Flat mode never pretends to be a full 3D character; depth mode never pretends to recover unseen surfaces.

### 6.3 Model order

Do not add all models at once.

1. Manual mask/depth operations — no model required.
2. Depth Anything V2 Small — generic depth candidate, only after backend benchmark.
3. See-through — anime-semantic layers, PSD/masks/depth adapter.
4. Optional general segmentation/matting fallback.
5. Optional image-to-3D backend after core stability.

Audit every code license and every weight license independently. Add exact model revision and SHA-256 in the registry. Never bundle a model with unknown or incompatible terms.

### 6.4 Compute capabilities

- Use capability detection, not assumed GPU names.
- CPU/manual editing is always available.
- Verify model/runtime/provider compatibility on the actual OS and hardware.
- Do not advertise RX 6700 XT support for ROCm Windows based only on VRAM.
- A missing accelerator should reduce performance, not remove core functionality.
- Do not launch simultaneous high-VRAM jobs without resource management.

## 7. Product workflow and release order

**Release 0 — deterministic editor**
- Import, exact display, background, alpha, mask editing, manual depth, orbit, projects and PNG export.

**Release 1 — depth assistance**
- AI depth/mask adapters, artifact visualization, depth editing, camera presets and batch still exports.

**Release 2 — anime reconstruction**
- See-through adapter, semantic layer scene, PSD import, layer ordering and repair.

**Release 3 — optional 3D**
- Experimental inferred mesh, hardware preflight, provenance and advanced export.

Never let Release 3 delay Releases 0–2.

## 8. Parallel agent usage with OMO Slim

Use OMO Slim subagents for independent bounded tasks. Do not make the main agent wait on low-value delegation.

Suggested task types:
- **Explorer/research:** inspect upstream model APIs, hardware compatibility, file formats and licensing; return source links and verified facts.
- **Designer/reviewer:** evaluate UI hierarchy and provide implementable interaction notes; do not replace working implementation with a static mock.
- **Fixer/tester:** inspect a failing isolated module, add a focused regression test and propose a minimal patch.
- **Oracle/reviewer:** audit architecture, data-loss risks, security, alpha correctness, license assumptions and test coverage.
- **Primary/orchestrator:** owns integration, dependency choices, build, CI, end-to-end QA, commit and final report.

Use model IDs that the user's local OpenCode installation actually exposes. Do not hard-code guessed provider identifiers in this repository. Check `opencode --version`, `opencode models`, and OMO Slim's current `doctor` output before attributing a model to an agent. Do not rewrite the user's global OpenCode/OMO configuration.

## 9. Required engineering gates

For every milestone:
- Format/lint/typecheck.
- Rust unit tests.
- Frontend unit tests.
- Renderer/camera tests.
- Build package.
- Run an end-to-end user flow.
- Inspect app visually where possible.
- Review Git diff, file changes and project status.
- Record observed output and commit SHA.

Critical regressions:
- Imported source hash changed.
- Zero-angle/front export differs from exact source when exact mode is selected.
- Alpha is missing or premultiplied incorrectly.
- Camera interaction blocks the UI.
- A missing model/unsupported GPU crashes the app.
- Save/reopen loses source, masks, depth or camera state.
- Export includes editor UI/checkerboard unexpectedly.
- Hidden generated pixels overwrite visible source pixels.
- Project loading accepts unsafe paths or unbounded resource requests.

Any critical regression blocks the milestone.

## 10. Evidence and status ledger

Maintain `docs/EXECUTION-STATE.md` beginning in the first code milestone. It must include:
- Current branch and commit.
- Last known passing build.
- Milestone and acceptance criteria.
- Implemented features.
- Exact commands and test counts.
- Manual QA environment and observations.
- Model/backend/device and benchmark details, where applicable.
- Known failures, blockers and the next highest-priority task.

Do not put machine-specific private paths, credentials or private images in this document.

## 11. Final report requirements

When the current session reaches a verified stopping point, report:
- Branch and commit SHA.
- Files changed.
- What actually works in the running app.
- Exact build and test commands and observed results.
- Pixel/hash verification for exact-mode image operations.
- GPU/backend/OS/model used or explicitly “not used”.
- Known limitations and incomplete acceptance gates.
- The next highest-priority implementation task.

Never say “complete” when only documentation, a plan, mock UI or scaffold exists.
