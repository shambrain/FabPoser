# FabPoser Implementation Roadmap

**Baseline:** 2026-12-15  
**Repository:** `shambrain/FabPoser`  
**Current state:** product foundation committed; application implementation has not started.

This roadmap is gate-driven. Each milestone must produce a runnable, testable product increment. Do not begin expensive model integration before the deterministic image/camera pipeline works.

## Milestone 0 — Repository and engineering foundation

### Objective

Create a buildable, testable Windows-first desktop application skeleton with stable module boundaries.

### Work

- Inspect current machine/repo toolchain and choose pinned compatible versions.
- Bootstrap Tauri 2, Rust, React, TypeScript and Three.js.
- Add formatting, lint, typecheck, unit tests and CI.
- Create a typed project model and schema version.
- Establish native/frontend command boundaries.
- Add structured application logging and a crash-safe error surface.
- Create synthetic, generated fixtures for test art; do not commit third-party character art without redistribution rights.
- Document build/run commands for Windows 10/11.
- Add an ADR for any changes from the architecture in `docs/PRODUCT-SPEC.md`.

### Gate 0 acceptance

- Clean clone can install dependencies and build in documented steps.
- App launches and displays a stable empty workspace.
- CI runs on every push and pull request.
- No credentials, private paths, user model caches or source artwork are committed.
- Test command output and build artifact are recorded.

## Milestone 1 — Exact 2D image studio

### Objective

Deliver a useful image viewer/editor foundation with exact import and export before introducing inference.

### Work

- Import PNG/JPEG/WebP/TIFF variants supported by the chosen decoder.
- Correct EXIF orientation, color handling and alpha conversion.
- Retain original source bytes/hash and a canonical source representation.
- Implement zoom, pan, fit, 100%, pixel sampling and checkerboard.
- Add background display modes and solid-color keying.
- Build mask editor: brush, erase, lasso/polygon, tolerance, feather, expand/contract, fill holes, edge refine and invert.
- Add undo/redo, history and project autosave.
- Add versioned project directory and atomic write/recovery.
- Export original and edited views as PNG RGBA and flattened background images.

### Gate 1 acceptance

- Exact import/export golden tests pass.
- Alpha edges survive round trips without fringe or halo.
- Source hash remains unchanged after all edits.
- Undo/redo restores prior mask and image state.
- Corrupt image/project and disk-write errors are handled gracefully.
- Large-image/pixel-limit tests do not crash or allocate unbounded memory.

## Milestone 2 — Manual 2.5D camera core

### Objective

Make camera manipulation work with an editable depth surface before relying on AI.

### Work

- Accept depth-map import and manual depth painting.
- Define normalized depth convention and document near/far mapping.
- Build a mesh/surface from image and depth.
- Add camera target, arcball/orbit, pan, zoom, yaw, pitch, roll, FOV and orthographic/perspective modes.
- Add front/side/three-quarter presets and validated default movement limits.
- Implement preview scaling while dragging and full-quality render after release.
- Add viewport overlays for depth, mask, camera axes and surface mesh.
- Identify cracks/holes at discontinuities and depth edges.
- Export current view from an offscreen render target with transparent alpha.
- Ensure renderer resources are disposed on project switch, resize and WebGL context loss.

### Gate 2 acceptance

- Deterministic render tests for known depth planes and camera transforms pass.
- Zero-angle exact mode remains pixel-identical to source.
- Camera interactions remain responsive at target preview dimensions on baseline hardware.
- Export preserves requested dimensions, alpha and camera transform.
- No camera operation invokes an AI generation endpoint or modifies source pixels.
- Camera-range warnings are displayed when the scene leaves validated limits.

## Milestone 3 — First AI depth and mask adapters

### Objective

Automate the first reconstruction stage without weakening the manual path.

### Work

- Add the isolated Python worker and versioned IPC schema.
- Implement process start/stop, heartbeat, job IDs, progress, cancellation and structured errors.
- Add model install/verification/registry flow.
- Benchmark Depth Anything V2 Small and segmentation candidates on an anime-specific test corpus.
- Test ONNX Runtime CPU and DirectML on supported Windows configurations; use only verified execution providers.
- Compare automatic depth with manually annotated reference maps.
- Add optional AI subject mask generation, then send output into the manual mask refinement tool.
- Cache outputs by source hash, exact model hash/revision and all inference parameters.
- Implement memory estimation and one-at-a-time high-memory job scheduling.

### Gate 3 acceptance

- Worker failure/restart does not crash or corrupt the UI.
- Cancellation stops work and cleans up temporary files.
- CPU path produces a usable output.
- DirectML or CUDA is enabled only when runtime/provider/model compatibility is verified.
- Benchmark records device, OS, runtime, model revision, dimensions, duration, RAM/VRAM and observed quality.
- Model/license metadata is visible and exact.

## Milestone 4 — Anime-specific See-through integration

### Objective

Provide semantic layers and anime-trained depth, masks and inpainted hidden regions.

### Work

- Reproduce See-through setup with pinned upstream commit and recorded environment.
- Test official sample inputs and FabPoser-approved fixtures.
- Measure peak VRAM/RAM and runtime at multiple resolutions and offload options.
- Verify which outputs are available for the selected upstream revision (PSD, PNG layers, masks, depth, metadata).
- Implement an adapter that converts outputs into FabPoser's versioned layer-scene model.
- Implement layered PSD import with documented supported/unsupported features.
- Add layer visibility, rename/group/reorder, z-depth and mask correction.
- Separate visible source pixels from inpainted/derived areas.
- Build comparison view and diagnostics for ordering errors, missing parts and segmentation leakage.
- Complete checkpoint-by-checkpoint license audit before any bundled weights or distribution.
- Do not require ROCm/CUDA support on unsupported GPUs; support installation only for validated backends.

### Gate 4 acceptance

- A fixed evaluation corpus can be processed reproducibly.
- Every output part retains source/model/provenance metadata.
- Layer ordering and alpha compositing pass golden tests.
- Missing or corrupt model weights produce a clear actionable error and flat/manual functionality stays usable.
- Source is never overwritten.
- Model installation and commercial-distribution status are explicitly verified.
- At least one Windows configuration is tested end-to-end; all other backends are marked experimental until separately validated.

## Milestone 5 — Occlusion repair and production exports

### Objective

Improve the visual quality of modest camera movement and complete the artist workflow.

### Work

- Detect newly exposed gaps as the camera moves.
- Add manual patch/inpaint layer workflow restricted to derived regions.
- Add patch provenance and visible/inferred overlay.
- Add edge color decontamination, seam blending and depth discontinuity tools.
- Add saved camera presets and batch export.
- Add PNG/TIFF exports and supported layered PSD export after round-trip verification.
- Implement project archive import/export and portability checks.
- Add crash recovery, autosave status, cache manager and disk usage inspector.

### Gate 5 acceptance

- No automatic repair alters visible source regions.
- User can accept, reject and edit any generated patch.
- PNG alpha, TIFF alpha and PSD layer behavior are covered by round-trip fixtures.
- Reopening an archived project on a clean machine correctly resolves assets or reports missing ones.
- Exported images are deterministic for the same app/model/renderer versions.

## Milestone 6 — Optional reconstructed 3D

### Objective

Offer a clearly marked higher-cost option for wider views when users accept generated geometry.

### Work

- Evaluate TRELLIS.2 and alternative image-to-3D candidates on permitted hardware.
- Test anime style retention, hair, open clothing surfaces, facial line art and transparent materials.
- Require a capability preflight for OS, GPU, driver, CUDA/runtime and VRAM.
- Keep model execution outside the editor process.
- Add explicit inferred-geometry label and source comparison.
- Support camera export from imported/generated mesh; only add GLB/glTF export after scene material semantics are tested.
- Do not make this feature necessary to use FabPoser.

### Gate 6 acceptance

- Backend can be installed/uninstalled independently.
- Unsupported hardware is rejected before large downloads or memory allocation.
- Geometry and texture provenance is clear.
- Reconstructed output is compared against original and is not represented as source-identical.
- 2.5D path remains functional if 3D generation fails.

## Milestone 7 — Release hardening

### Work

- Windows installer/uninstaller, code signing and upgrade behavior.
- First-run experience and model manager.
- Accessibility, display scaling, translations and keyboard help.
- Security audit for project parser, image decoder, archive extraction, IPC and download verification.
- Dependency SBOM and third-party notices.
- Performance and memory soak tests.
- User test with illustrators and AI-art creators.
- Documentation, sample project licensing, issue templates and crash diagnostics.
- Automated release build and smoke test.

### Gate 7 acceptance

- Clean-install and in-place upgrade tested on supported Windows versions.
- Uninstall does not remove user projects, source images or downloaded models without explicit consent.
- Project open/save/export smoke test passes from installed build.
- No unresolved critical/high security issues.
- License register is complete for application binaries, libraries, code and model weights.
- Performance and known limitations are published honestly.

---

## Cross-cutting verification matrix

| Area | Required tests |
|---|---|
| Image input | PNG/JPEG/WebP/TIFF, malformed files, truncated data, EXIF rotation, color profiles, 8/16-bit paths, oversized dimensions |
| Alpha/masking | Transparent pixels, partial alpha, antialiased hair, keyed background, spill removal, holes, inverted mask |
| Depth | Flat plane, gradients, discontinuities, inverted depth, manually painted depth, corrupt depth import |
| Camera | Orbit, pan, zoom, pivot, yaw/pitch limits, FOV, aspect ratio, orthographic mode, reset and presets |
| Renderer | Pixel-identical front view, deterministic offscreen render, GPU context loss, disposal, resize, memory bounds |
| Projects | Save/reopen, autosave recovery, missing file, changed hash, unknown schema, corrupt JSON, disk full |
| AI worker | Backend absent, startup failure, timeout, cancellation, OOM, crash/restart, bad checkpoint, stale cache |
| Model manager | Hash mismatch, interrupted download, wrong license, wrong revision, offline mode, path traversal |
| Export | RGBA, dimensions, color profile, transparency, background flattening, repeatability, write failure |
| Privacy | No automatic image upload, no content in telemetry/logs, explicit remote opt-in only |
| User workflow | Import → isolate → depth → orbit → save → reopen → export, on a clean installed application |

## Required benchmark corpus

Create a versioned corpus with documented permissions:
- Synthetic opaque silhouette with a known depth ramp.
- Synthetic RGBA shape with antialiased edges.
- Synthetic overlapping front/back objects with known z-order.
- Public-domain or permissively licensed anime-like character fixtures.
- User-contributed images only with explicit testing permission and no redistribution by default.
- Portrait and full-body images, light/dark backgrounds, thin hair, accessories and overlapping limbs.

For every model result, store source hash, model revision/hash, inference parameters, runtime, hardware/backend, dimensions, elapsed time, peak RAM/VRAM and a human quality assessment.

## Risk register

| Risk | Mitigation |
|---|---|
| Single-image geometry is incomplete | Explicit quality modes, bounded default orbit, inferred-region overlays, multi-view future path |
| Generic depth misses anime structure | Anime-specific See-through adapter, manual depth correction and benchmark corpus |
| GPU support differs by OS/vendor | Model adapters, capability preflight, CPU fallback and verified backend matrix |
| Model license prevents commercial distribution | Registry, per-checkpoint review and optional user-installed weights |
| AI runtime blocks/crashes app | Separate worker process, job cancellation and deterministic editor fallback |
| PSD feature loss | Document supported features, warn on unsupported features, retain original PSD as source |
| Camera motion exposes holes | Gap diagnostics, bounded camera, repair layers separate from original |
| Model updates change output | Pin revision/hash and include model/renderer version in project metadata |
| Large artwork exhausts memory | Explicit limits, tiling, progressive preview, allocation checks and cleanup |
| Hidden changes damage source | Immutable source and golden hash/pixel tests |

## Execution rule

A milestone is complete only when implementation, build, automated tests, manual QA and evidence are present. A document or mock UI is not an implementation gate. Do not claim future milestones are complete because their interfaces exist.
