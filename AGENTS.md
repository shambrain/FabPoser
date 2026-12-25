# FabPoser — Agent Operating Instructions

These instructions apply to every coding agent working in this repository, including OpenCode agents launched through OpenChamber and Oh My OpenCode Slim (OMO Slim).

## Mission

Build FabPoser into a reliable, polished, local-first desktop application that lets an artist change the viewing camera of an existing 2D character illustration without regenerating the original artwork.

The source image is immutable. Masking, inferred depth, layer decomposition, inpainting, meshes and optional generated 3D are derived project assets. Camera manipulation must render from those assets deterministically; it must never re-prompt or regenerate the source character.

Read these documents before implementation:

1. docs/PRODUCT-SPEC.md — user experience, product requirements and invariants.
2. docs/RESEARCH.md — competing tools, community evidence, candidate models, runtime and licensing caveats.
3. docs/TIEFLING-ADAPTATION.md — exact upstream workflow, renderer behavior, port scope, parity gates and improvement requirements.
4. docs/adr/0001-tiefling-first-rendering.md — accepted rendering and polyglot architecture decision.
5. docs/adr/0005-motion-map-artist-first-authoring.md — Motion Map and artist-first authoring requirements.
6. docs/adr/0006-polyglot-motion-engine-language-strategy.md — production language boundaries and Lobster/Goose evaluation gates.
7. docs/directives/FABPOSER-v0.11.0-MOTION-MAP-MASTER-DIRECTIVE.md — v0.11 execution protocol and acceptance gates.
8. docs/IMPLEMENTATION-ROADMAP.md — ordered milestones, acceptance gates and tests.
9. docs/MASTER-EXECUTION-DIRECTIVE.md — execution protocol and first working renderer.
10. THIRD-PARTY-NOTICES.md — upstream code/model/dependency attribution obligations.

Keep these documents synchronized with implementation and decisions. Use an ADR for material architecture changes.

## Execution behaviour

- Work autonomously from the real repository state. Inspect branch, working tree, history, files, toolchain and existing tests before changing anything.
- Do not stop after producing a plan. Implement the highest-priority incomplete milestone that can be completed safely, build it, run the relevant tests, inspect the actual application where possible, and document evidence.
- Do not claim an acceptance gate passed unless its commands and results were observed.
- Do not ask the user to repeat information already present in the repository or the active task. When a detail is non-blocking, choose the safest reversible default and document it.
- Make small, reviewable commits. Never rewrite published history, force-push, delete unrelated files, reset user work, or overwrite untracked data.
- Before editing, inspect the exact files and their callers. Before finalizing, inspect the diff and run formatting, static analysis, unit tests, integration tests and the relevant build.
- If a required tool/model/hardware backend is unavailable, implement and test the graceful fallback instead of leaving the app unusable.

## Product invariants

1. **Source immutability:** retain the original imported bytes or a lossless canonical source asset. Derived assets never replace it. The user can always revert to the original.
2. **Deterministic camera:** camera changes are ordinary scene transforms and renders, not AI generation calls. Reprocessing is explicit and separately undoable.
3. **Truthful reconstruction:** identify source pixels, keyed/masked pixels, depth-warped pixels, inpainted pixels and generated geometry. Never describe inferred back/side geometry as recovered truth.
4. **Exact front view:** the unmodified flat/original view is pixel-identical to the source wherever no edit was requested. Establish golden-image tests before adding reconstruction.
5. **Alpha correctness:** preserve transparency through import, mask edits, scene rendering and export. Do not premultiply/unpremultiply alpha incorrectly.
6. **Non-destructive editing:** preserve original masks, depth maps and imported layers. Store edits as project state or derived versions.
7. **No silent omission:** report unsupported formats, dropped PSD features, model failures, export failures and missing assets clearly.
8. **Local-first privacy:** source art stays on the user's device by default. No remote inference, telemetry upload or external image request without an explicit user action and clear disclosure.
9. **Model licensing:** audit code license, weight license, source model licenses, redistribution rights, commercial-use restrictions and acceptable-use terms independently. Never infer weight permission from a repository's code license.
10. **Graceful hardware:** editor, viewport, manual mask/depth editing, project save/load and export remain available when no supported GPU exists.

## Architecture boundaries

The chosen rendering path is deliberately web-native because Tiefling itself uses Three.js and ONNX Runtime Web. Keep the desktop host polyglot-capable.

- **Interactive frontend:** React + strict TypeScript.
- **Viewport:** Three.js/WebGL. Keep the Tiefling Parallax mesh/shader renderer as the first working mode; add genuine bounded 2.5D orbit as a separate mode.
- **First inference adapter:** ONNX Runtime Web inside a dedicated worker, Depth Anything V2 Small ONNX model, WebGPU after capability validation and WASM fallback.
- **Desktop host:** Tauri 2/Rust is provisional, not mandatory. A .NET 10 WinUI/WPF + WebView2 host spike is permitted before deep shell investment. Use Visual Studio for native debugging/profiling. C#/.NET and C++ components are allowed where they provide measurable value (for example DirectML, native image codecs or Windows integration); do not force everything into Rust.
- **Later AI worker:** a separately launched Python worker may host See-through, segmentation, matting and heavy research models. It is optional and isolated from the UI process.
- **Project persistence:** versioned project manifest, immutable source asset and hashed derived assets; atomic saves and recovery.
- **IPC:** typed, versioned, bounded messages with job IDs, cancellation, progress and structured failures. Never expose arbitrary shell execution.

FigCraft is the already-enabled UI design/prototyping tool. Use its existing agent/MCP connection to create and inspect the project design; do not embed FigCraft into the product. The app must remain useful when AI or a supported accelerator is unavailable.

Do not let frontend code reach into model internals. Keep model adapters replaceable and the renderer independent of any one model.

## Engineering requirements

- Use strict TypeScript, explicit Rust/C# error types where those languages are used, and Python type hints for inference adapters. Validate external input and deserialized project state.
- Keep modules small and single-purpose. Avoid monolithic components, duplicated state, hidden global mutable state and unnecessary abstractions.
- Bound image dimensions, decoded pixels, depth-map resolution, mesh vertices, IPC payloads, GPU buffers and concurrent inference jobs. Validate before allocating.
- Support cancellation and cleanup for every import/inference/export operation. A stale inference result must never replace a newer image or project.
- Keep model inference off the UI thread. Reuse sessions only when the full model revision and execution-provider key match.
- Cache immutable model outputs by source hash + model hash/revision + every inference parameter that affects output.
- Use typed arrays and reusable buffers for image/depth/mesh processing; avoid per-pixel/per-vertex object allocation in hot loops.
- Dispose Three.js geometry, textures, materials, render targets, workers and event listeners on replacement, close and failure.
- Preserve alpha and color-space semantics. Add pixel/golden tests for front/zero-angle mode and transparent output.
- Use Visual Studio and its installed toolchain for Windows-native debugging, profiling, C#/.NET or C++ work when useful. Do not add path-discovery or tool-installation tasks for the user's already-enabled Visual Studio environment.
- Pin and inventory dependencies/models. Record exact revision, hash, license, supported runtime and model provenance.
- Avoid network access during local import/render. Model downloads and remote URL imports must be explicit, resumable and verifiable.

## UX requirements

- Lead with a usable viewport, not a prompt box.
- Mouse: left-drag orbit, right/middle-drag pan, wheel zoom. Provide keyboard modifiers, reset/front/side/three-quarter presets and editable yaw, pitch, roll, FOV and camera target.
- Make orbit limits and perspective distortion visible and reversible. Do not imply a single-image 2.5D plane can show a physically correct back view.
- Offer mask/depth previews and editable controls. A user's correction must take precedence over automatic inference.
- Provide clear progress, cancel, retry and actionable error states.
- Provide undo/redo for user-visible destructive-looking edits.
- Export transparent PNG without UI overlays. Also support a visible background preview (checkerboard, solid/key color, original background).
- Avoid shipping sample art without documented redistribution rights. Automated tests should use generated synthetic fixtures or appropriately licensed assets.

## Test and acceptance discipline

At minimum, test:

- Source image hash remains unchanged after mask, depth, orbit, save/load and export.
- Zero-angle/original mode preserves pixels and alpha exactly.
- Camera orbit math: yaw/pitch/roll bounds, arcball stability, pan/zoom, aspect ratio and deterministic output.
- Transparent, opaque, color-keyed and partially transparent images; EXIF orientation; premultiplied alpha; hair/line-art edges.
- Large images, malformed images, corrupt projects, missing derived files, unknown project versions and disk-full/permission failures.
- Manual mask creation/refinement, depth editing, layer ordering, undo/redo and persistence.
- AI worker start/stop, unavailable backend, out-of-memory, corrupt model, cancellation, progress, restart and CPU fallback.
- Export dimensions, output color profile, alpha channel, file integrity and repeatability.
- End-to-end workflow: import → isolate → depth/layers → orbit → save → close → reopen → export.

Benchmark on actual hardware and report GPU/backend, runtime, model revision, input size, time, peak RAM/VRAM and quality observations. Never extrapolate an unsupported GPU from VRAM capacity alone.

## First implementation priority

Follow the Tiefling-first gates in docs/TIEFLING-ADAPTATION.md. Do not postpone the renderer until after an unrelated generic image editor.

1. Establish the Windows desktop workspace, frontend tests, CI and a measured host decision (Tauri 2 versus .NET + WebView2). Use the existing Visual Studio toolchain; do not waste time locating/installing it.
2. Build the Three.js viewport and import image/custom depth map.
3. Recreate Tiefling Parallax using a deterministic synthetic depth map: dense UV plane, per-vertex depth, focus-relative pointer displacement, easing, edge preservation and quality controls.
4. Add safe depth expansion, raw/expanded preview and resource disposal.
5. Integrate ONNX Runtime Web worker + Depth Anything V2 Small with WebGPU capability probe and WASM fallback.
6. Add project persistence, exact source hashing, exact front view and transparent PNG export.
7. Add the separate true-orbit 2.5D camera mode.
8. Add manual mask/depth editing, then See-through anime layer decomposition.

The first usable product must already demonstrate the core Tiefling-style mouse parallax effect, not just an empty desktop shell. The fast Tiefling mode remains available after true orbit is implemented.

Do not start with full 3D generation, accounts, cloud storage, prompt authoring, timeline animation or a plugin marketplace.

## OpenChamber, Superpowers, OMO Slim, Visual Studio and FigCraft

- Open the repository in OpenChamber and use the already-enabled Superpowers plugin. Do not install it again, change global plugin configuration, or spend time locating its files.
- At the start of a task, use Superpowers' skill-discovery/bootstrap workflow and invoke every relevant installed skill before acting. The approved product intent is already documented; do not restart a redundant brainstorming interview or ask the user to repeat settled requirements.
- Use the appropriate workflow skills: writing-plans, using-git-worktrees, test-driven-development, subagent-driven-development or executing-plans, dispatching-parallel-agents, requesting-code-review, receiving-code-review, finishing-a-development-branch, systematic-debugging and verification-before-completion.
- Follow RED/GREEN/REFACTOR: write a failing focused test, observe the failure, implement the smallest correct change, observe the pass, then refactor. Do not claim tests pass without running them.
- Use worktrees/feature branches for implementation; preserve the existing main branch and all user work. Commit coherent changes only after verification.
- Use OMO Slim's configured agents/models for bounded exploration, design, implementation, testing and independent review. Do not invent model identifiers or rewrite the user's global OpenCode/OMO configuration.
- **Visual Studio is installed and enabled.** Use its native debugger, profiler, MSBuild/.NET/C++ toolchain and diagnostics for relevant Windows work. Do not add tasks to discover or verify installation paths.
- **FigCraft is already installed/enabled.** Use the existing FigCraft MCP/agent connection; do not reinstall it, search for its executable path, or reconfigure the user's global settings. Save the editable document at `design/FabPoser.figcraft`; save human-readable handoff and reviewed exports under `docs/design/`. Follow `design/README.md` and `docs/design/README.md`. Respect existing automation roots and file-scope restrictions.

- FigCraft is a design/prototyping tool, not an app dependency. Treat generated code as a handoff reference; implement, typecheck and test the real React/TypeScript or native application code.
- Keep repository-level instructions portable. AGENTS.md is the persistent project guide; machine-specific plugin/model paths and credentials must never be committed.

## Completion report format

Report: branch and commit; changed files; milestone and acceptance criteria; exact build/test commands with pass/fail counts; observed app/runtime result; model and hardware/backend used; known limitations; and next highest-priority task. Separate verified facts from assumptions and blockers.
