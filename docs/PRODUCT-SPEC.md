# FabPoser Product Specification

**Version:** 0.1 — founding specification  
**Date:** 2026-12-15  
**Product class:** local-first desktop image reconstruction and camera-view editor  
**Primary user:** digital illustrator / AI-art creator who has one finished character illustration and wants controlled new viewpoints without regenerating the character.

## 1. Product purpose

FabPoser converts an existing 2D character image into a user-editable scene that can be viewed from a controllable camera angle and exported as a still image.

The user should not need to rewrite a prompt, reroll a seed, tune ControlNet or accept a new interpretation of the character just to view the existing image from a slightly different perspective.

**Core promise:** *Move the camera. Keep the artwork.*

FabPoser is not a text-to-image generator. It does not regenerate the source illustration when the camera moves. Its job is to prepare editable geometry/layers from a fixed image, then render the requested view.

## 2. Product truth and quality contract

A single 2D image has incomplete information. It does not reveal the rear of a character, the hidden side of an arm, the back of clothing, or regions occluded by hair and props.

Therefore, FabPoser must not promise an exact, physically correct 360-degree turntable from one image.

Use these terms consistently:

- **Source-faithful:** pixels copied from the input.
- **Masked/keyed:** pixels selected or removed through alpha/background segmentation.
- **Depth-warped:** source pixels moved using estimated/painted depth; no new true surface is known.
- **Layer-reconstructed:** separated parts with hidden regions inferred or inpainted.
- **AI-inferred geometry:** a generated 3D shape/texture that may differ from the artist's unseen design.

The UI must make those states visible. The app should show the original and reconstructed asset side-by-side or through an overlay. Inferred pixels/meshes must be inspectable and undoable.

### 2.1 Non-negotiable quality promises

1. The source file is immutable after import.
2. Adjusting the camera does not invoke generative image models.
3. A zero-angle/original view can reproduce the original image exactly when no edit is active.
4. Camera movement is deterministic for a given project, camera state and renderer version.
5. The user can inspect and correct masks, depth and layer order.
6. Alpha is preserved through editing and export.
7. A missing or unsupported AI backend never prevents manual editing, camera control or image export.
8. The app never claims to have recovered details that were absent from the source.

## 3. Target users and primary jobs

### 3.1 Primary users

- AI-art creators who want a different still camera angle without a new prompt.
- Anime and manga illustrators who want to create reference views or thumbnails.
- Character designers who need a quick 2.5D preview from a finished illustration.
- VTuber/Live2D/2D rig artists who need a convenient way to inspect and adjust a layered character.
- Game artists creating portraits, character cards, cutouts and promotional compositions.

### 3.2 Jobs to be done

- “I have a finished image; show me a modest three-quarter view while retaining the drawing.”
- “Remove this plain green/white background and keep the fine hair edges.”
- “The automatic depth is wrong on the arm; let me paint the depth myself.”
- “The head and hair must move in front of the torso; let me edit the layer order.”
- “I need a transparent PNG at the original resolution.”
- “I want to save this setup and reopen it tomorrow without rerunning inference.”

## 4. Core user journey

**Import → Isolate → Reconstruct → Inspect → Orbit → Repair → Export**

### 4.1 Import

Initial supported input formats:
- PNG (including RGBA).
- JPEG/JPG.
- WebP (static).
- TIFF (common RGB/RGBA variants).
- PSD/PSB as a later/advanced import path; clearly report unsupported features.

Import requirements:
- Preserve original bytes or a lossless copy of the source data.
- Read image orientation and color profile correctly.
- Preserve image dimensions, bit depth and alpha where the application pipeline supports them.
- Handle malformed, truncated, enormous and unsupported images without process crashes.
- Enforce configurable memory/pixel limits and explain when the input exceeds them.
- Support drag-and-drop, file picker, recent projects and reopen.

### 4.2 Background and subject isolation

Offer three starting routes:
1. **Existing alpha:** use the image alpha channel as the initial matte.
2. **Solid-color key:** user samples a background color or chooses a preset; adjust tolerance, softness, edge spill, feather, expand/contract and holes.
3. **AI selection:** automatic foreground mask with a manual brush/eraser correction.

Manual mask tools:
- Add/erase brush with adjustable radius and hardness.
- Polygon/lasso selection for large boundaries.
- Flood/select contiguous background.
- Foreground/background toggle.
- Edge refine controls for hair and thin accessories.
- Feather, contract, expand, hole fill and edge decontamination.
- Invert, reset and compare to original.
- Show mask-only and alpha preview.
- Zoom to 100%, pan, fit-to-view and pixel sampling.

The automatic mask is only an initial suggestion. Manual user corrections always take precedence.

### 4.3 Reconstruction modes

The user selects a mode that matches the desired view range and acceptable quality trade-off. Modes must share the same immutable source asset and project data, while making their reconstruction limits explicit.

#### Mode A — Flat / Exact

- Keep source artwork as a 2D plane.
- Allow framing, scale, pan, crop, background switching and export.
- No depth inference is required.
- Source view remains pixel-accurate.

#### Mode B — Tiefling Parallax (first renderer to recreate)

- Recreate Tiefling's fast local image-to-depth-to-parallax workflow inside FabPoser.
- Import a source image and either a user-supplied depth map or a generated Depth Anything V2 Small map.
- Build a dense textured plane with UVs and per-vertex depth values.
- Use a custom shader to displace vertices according to their depth relative to an adjustable focus plane, cursor position, sensitivity and edge-preservation factor.
- Smooth pointer response through eased target values.
- Recreate Tiefling's **Camera Movement** slider, with Strafe ↔ Rotate endpoint labels, range 0–0.5 and default 0.25. This is the upstream shader-focus/effect-balance control, not a physical camera rotation.
- Expose depth-map size, movement blend, advanced numeric focus depth, sensitivity, X/Y offset, depth expansion radius and preview render quality.
- Preview raw and expanded depth separately.
- Run ONNX inference in a worker with WebGPU capability detection and WASM fallback.
- Preserve custom grayscale and supported color/Turbo depth-map import.
- Support fullscreen and clean-preview controls; optional idle movement is off by default while editing.

This is a deliberately fast pseudo-3D/parallax effect. It is not full camera orbit and cannot reveal unseen surfaces. The first FabPoser implementation must prove this mode before moving to heavier reconstruction.

#### Mode C — Orbitable Depth 2.5D

- Reuse the source image and depth data from Mode B.
- Build a perspective depth mesh with an explicit camera target/pivot.
- Provide bounded yaw/pitch orbit, pan, dolly/zoom, roll and FOV/orthographic controls.
- Separate camera transforms from depth editing and Tiefling Parallax settings.
- Use conservative movement limits by default, with visible artifact warnings outside the validated range.
- Identify disocclusion holes and stretched/ambiguous regions.
- Do not fabricate a full rear surface or claim exact unseen geometry.

This is a stronger camera mode built from one image/depth map, not a complete character model.

#### Mode D — Anime layer scene

- Import an upstream See-through result or run an installed See-through backend.
- Read semantic layers, masks, depth and drawing order.
- Provide a layer tree with visibility, lock, rename, group, reorder and depth offset.
- Show each layer's source/reconstructed status.
- Allow manual mask refinement and layer-specific depth adjustment.
- Let the user repair or replace inpainted regions.
- Retain the untouched original composite for comparison and zero-angle fallback.

This mode is the primary differentiator for anime-style illustrations.

#### Mode E — Reconstructed 3D (experimental / later)

- Accept an image-to-3D generated mesh and texture from a separately installed backend.
- Allow wider orbit only within the reconstructed mesh's useful limits.
- Mark geometry and textures as AI-inferred.
- Let the user compare reconstruction with the source.
- Never replace the original asset or claim unseen surfaces are artist-authored.
- Treat export and project persistence as separate from the 2.5D workflow.

### 4.4 Camera and viewport

The viewport is the main workspace and must feel immediate. Its input behavior is renderer-mode-specific so the fast Tiefling effect is not confused with real camera orbit.

**Tiefling Parallax mode**
- Track mouse position relative to the viewport and map it to a normalized parallax target.
- Smooth movement through eased interpolation.
- Provide the upstream-compatible Camera Movement slider labelled Strafe ↔ Rotate; explain that it controls the shader focus/effect balance and does not rotate the camera.
- Keep advanced focus depth, movement sensitivity and edge preservation as distinct controls.
- Optional idle motion is off by default while editing.
- Do not present cursor movement as actual camera rotation.

**Orbitable 2.5D mode**
- Left drag: orbit a real perspective camera around the selected camera target using a stable arcball/trackball interaction.
- Right or middle drag: pan.
- Mouse wheel: zoom/dolly.
- Shift/Alt/Ctrl modifiers may be used for alternate navigation, with visible discoverable help.
- Double-click / shortcut to frame the subject.

**Camera controls**
- Yaw, pitch and roll numeric values/sliders.
- Field of view and perspective/orthographic toggle.
- Camera target/rotation pivot, editable by drag.
- Orbit sensitivity.
- Reset camera.
- Front, left/right side and three-quarter presets.
- Optional back preset only in modes that have geometry for it; otherwise display an explanatory unavailable/low-confidence state.
- Camera range warning when movement exceeds a mode's validated limits.
- Optional grid, axes, safe frame, transparent checkerboard and render bounds.

The Tiefling Parallax mode is a depth-dependent image displacement, not a full camera orbit. The Orbitable 2.5D mode uses a perspective camera around a pivot, but remains a single-image depth surface unless semantic layers or reconstructed geometry are supplied. The viewport must not show a misleading “full 3D” label for either mode.

### 4.5 Scene and layer editing

For layered mode:
- Layer list with thumbnails and semantic labels.
- Reordering and z-depth controls must be separate concepts.
- Per-layer visibility, opacity and lock.
- Per-layer local translation, rotation and scale.
- Optional group hierarchy.
- Mask preview and isolate-layer preview.
- Layer duplication and merge as non-destructive derived operations.
- Show overlap and occlusion warnings.
- Do not automatically reorder a user-modified layer stack without explicit confirmation.

For depth mode:
- Depth-map brush with near/far tools.
- Smooth, blur, sharpen and gradient tools.
- Local depth values and inversion.
- Depth profile display.
- Brush edits must be saved as project data and undoable.

### 4.6 Occlusion repair

When orbiting exposes holes:
- Display a clear warning/overlay on affected regions.
- Offer options: reduce camera angle, patch with a derived inpainted region, manually paint a patch, or leave the gap.
- Repair only the derived hidden/revealed region.
- Never repaint visible source pixels by default.
- Keep generated content as a separate layer/asset and mark it as inferred.
- Support mask clipping, edge blending and color matching without silently modifying original pixels.

The initial release may provide hole diagnostics and conservative edge-fill only. Generative inpainting can be a later opt-in operation.

## 5. Export requirements

### 5.1 First release

- PNG export with RGBA transparency.
- PNG export with a selected solid/gradient/original background.
- Preserve source aspect ratio by default.
- Export at original dimensions or user-specified width/height.
- Transparent export must contain no checkerboard or UI overlays.
- Allow selection of current camera, front/zero-angle and saved camera presets.
- Preview final export dimensions and alpha before writing.
- Export must not alter project state or source asset.

### 5.2 Later formats

- TIFF with alpha.
- Layered PSD export when a stable writer can preserve the supported layer structure.
- EXR/depth/normal outputs for downstream 3D use.
- glTF/GLB for explicit 3D scenes only.
- Project archive/package to transfer editable work.
- Batch camera preset export / contact sheet.

Do not promise complete PSD feature fidelity until blend modes, groups, masks, color profiles and layer effects have tests.

## 6. Project format and persistence

Define a versioned project format before adding advanced inference.

Suggested structure:
```
<project>.fposer/
  project.json
  source/
    original.<ext>
  derived/
    masks/
    depth/
    layers/
    meshes/
    repairs/
    previews/
  exports/
  cache/
```

The manifest must include:
- Format schema version.
- App version and renderer version.
- Original source path metadata, dimensions, content hash, color profile and source hash.
- Derived asset references and hashes.
- Mask, depth and layer editing state.
- Reconstruction mode, model ID/revision, inference parameters and runtime metadata.
- Camera and saved camera presets.
- Background and export settings.
- Undo/redo-safe edit operations or versioned checkpoints.
- Warnings for missing or unavailable model assets.

Persistence rules:
- Write to temporary files then atomically replace.
- Verify file hashes on load.
- Never deserialize untrusted project data into executable objects.
- Prevent directory traversal and arbitrary external-path writes.
- Recover the last valid autosave after an interrupted save.
- Missing derived assets must not make the source image inaccessible.
- Provide explicit “relink asset” and “rebuild derived output” actions.
- Unknown newer project versions must fail safely and explain how to open them with a newer app.

## 7. Desktop UX structure

Recommended desktop layout:

- **Top bar:** project name, undo/redo, mode switch, save, export.
- **Center:** large 2.5D viewport.
- **Left panel:** asset, subject mask, layer tree and scene hierarchy.
- **Right panel:** active tool inspector (camera, mask, depth, layer, export).
- **Bottom/status region:** processing progress, active model/backend, warnings and resource status.

Prioritize viewport area. Panels should be resizable/collapsible, and the workspace should fit 1280×720 minimum with usable scrolling. Add high-DPI support and test common Windows scaling settings.

Essential shortcuts:
- Ctrl+O: open/import.
- Ctrl+S: save project.
- Ctrl+Shift+S: save project as / export depending on platform conventions; do not overload ambiguously.
- Ctrl+Z / Ctrl+Y: undo/redo.
- Space: toggle active viewport navigation mode only when no text input has focus.
- F: frame subject.
- 0: front/zero-angle view.
- 1/2/3: saved camera presets only if discoverable; avoid hidden conflict.
- Esc: cancel active selection/operation.

All shortcuts must be discoverable in a help panel and must not steal keys from text inputs.

## 8. Technical architecture

### 8.1 Application structure

FabPoser uses a web-native rendering/editor core, because the first renderer is an adaptation of Tiefling's Three.js/ONNX Runtime Web workflow. The Windows desktop host remains polyglot-capable.

**Editor and renderer: React + TypeScript + Three.js**
- Editor workspace, panels, typed project state and undo/redo.
- Tiefling Parallax compatibility renderer (dense textured depth mesh and custom shader).
- Separate orbitable 2.5D depth-mesh renderer.
- Layered anime scene and offscreen render/export.
- Context-loss handling and explicit GPU resource disposal.

**First inference path: ONNX Runtime Web worker**
- Dedicated Web Worker for Depth Anything V2 Small ONNX inference.
- WebGPU only after checking runtime/provider/model compatibility.
- WASM fallback, and custom depth/manual editing always available.
- Model revision/hash, preprocessing transform, backend, progress and duration recorded with outputs.
- Worker sessions cached by exact model/provider key, with cancellation and stale-job rejection.

**Native host: provisional Tauri 2 / Rust**
- Safe file dialogs, scoped file operations and project persistence.
- Atomic saves, checksums, cache/recovery and export paths.
- Process lifecycle for optional workers and structured native errors.

**Windows-native alternatives and helpers**
- Visual Studio is a first-class supported development/debugging tool.
- C#/.NET (including a measured WinUI/WPF + WebView2 host spike or DirectML worker) and C++ native components are allowed when they materially improve Windows integration, image processing or performance.
- Do not force all logic into Rust, and do not create a second native stack without an evidence-backed benefit.

**Later inference worker: Python**
- See-through, anime-specific segmentation/decomposition, matting and optional high-memory research models.
- Isolated process with typed versioned IPC, model checksums, progress, cancellation and structured errors.

**Design tool: FigCraft**
- Use the user's enabled FigCraft integration to design the application workspace, reusable components, interaction prototype and developer handoff.
- Save an editable .figcraft design source and review screenshots/specs in the repo.
- FigCraft is not shipped as an application dependency.

### 8.2 IPC protocol

Use a versioned typed protocol with:
- Request ID and job ID.
- Operation type and schema version.
- Input asset references rather than unbounded base64 image payloads.
- Progress updates with stage, fraction and user-facing status.
- Cancellation request.
- Structured error code, message, retryability and diagnostic details.
- Output asset reference, dimensions, hash and metadata.

Validate every message. Reject unexpected paths, missing fields, wrong types, oversized values and unsupported protocol versions. Do not accept shell commands or arbitrary Python snippets from the frontend.

### 8.3 Model adapter interface

Each adapter exposes:
- Capability metadata.
- Supported input dimensions/formats.
- Device/runtime requirements.
- Model ID, revision, file hashes and license metadata.
- Estimate/validate method.
- Inference with progress/cancellation.
- Typed output asset references.
- Cleanup and memory-release operation.

The renderer must not depend on one model's internal outputs. Both ONNX Runtime Web and future Python/native adapters should normalize results into versioned image/depth/layer assets.

## 9. Performance and reliability targets

Targets are initial engineering goals and must be validated on real hardware:

- UI remains interactive during model loading, image decode, inference and export.
- Camera interaction aims for smooth real-time feedback on a mainstream GPU for preview-resolution scenes.
- Preview quality can be reduced during drag and restored after release.
- Large images/layers are tiled or streamed where necessary; never allocate unbounded GPU buffers.
- Cache immutable model outputs by source hash + model hash/revision + every inference parameter that can change the result.
- Clean up GPU resources and worker processes after errors or project close.
- Never run multiple high-VRAM inference jobs simultaneously without an explicit resource scheduler.
- Keep a deterministic CPU/manual editing path.

## 10. Privacy and safety

- Process locally by default.
- No automatic uploads of image files, masks, prompts, thumbnails or project archives.
- No analytics payload that contains image content or paths.
- Any future remote model must require opt-in and preview exactly what will be uploaded.
- Store models separately from user projects.
- Use HTTPS for model downloads, verify SHA-256 and pinned revisions, and preserve license files.
- Do not execute embedded scripts or external links from a project file.
- Keep logs useful but redact user paths and image content unless the user explicitly creates a diagnostic bundle.

FabPoser is an image editor. Do not add a general content-generation pipeline or blanket content classifier as a prerequisite for ordinary local image editing. Any added model/provider must follow its own license and service terms.

## 11. Accessibility, localization and usability

- Keyboard access to all core actions.
- High-contrast mask/depth overlays and configurable colors.
- Do not use color alone to encode source vs inferred state; include labels/icons/patterns.
- Tooltips that explain technical terms in plain language.
- Responsive panel sizing and Windows display scaling.
- English-first localization-ready resource strings.
- Clear error language with a recovery action.
- New-user flow with sample project, but only use licensed/generated sample content.

## 12. Release scope

### MVP — Tiefling-based desktop image-to-parallax studio

1. Windows desktop shell and CI.
2. FigCraft-backed workspace design implemented in the real UI.
3. Image import, local drag/drop and correct alpha/orientation.
4. Tiefling Parallax renderer: dense depth plane, UV mesh, shader displacement, focus, easing, sensitivity and quality controls.
5. Custom grayscale and supported color/Turbo depth-map import.
6. Depth expansion with raw/expanded preview.
7. Depth Anything V2 Small ONNX worker with WebGPU probe and WASM fallback.
8. Flat/exact source mode and pixel-identical zero-angle view.
9. Save/reopen versioned projects and preserve source hash.
10. Transparent and background-filled PNG export.
11. Fullscreen/clean preview, progress, cancellation, diagnostics and graceful model fallback.
12. No AI requirement for custom-depth, flat view and export.

### First major update — true camera control

- Separate orbitable depth-mesh renderer with yaw/pitch/roll/pan/zoom/FOV.
- Front/side/three-quarter presets and artifact/disocclusion overlays.
- Manual depth editing and camera artifact diagnostics.
- Optional stereo display modes and saved camera presets.

### Anime-specialized release

- See-through pipeline adapter.
- Layered PSD import.
- Semantic layer inspector and depth ordering.
- Manual mask/layer repair.
- Model installation manager and license manifest.
- Benchmarks on supported hardware.

### Future / experimental

- Inferred 3D model generation.
- Multi-view alignment.
- Advanced occlusion inpainting.
- PSD export with supported layers.
- glTF/GLB export.
- Plugin/adapter SDK only after core APIs stabilize.

## 13. MVP acceptance criteria

The Tiefling-based MVP is not accepted until all are true:

- A transparent character PNG imports without changing its RGBA pixel values in source storage.
- A flat-color backdrop can be keyed and corrected manually without destroying edge pixels irreversibly.
- A user can import a custom depth map and see the Tiefling Parallax depth surface.
- Cursor movement creates smooth, deterministic, focus-relative parallax without invoking image generation.
- Depth expansion and render-quality/focus/sensitivity controls work and produce finite output for constant depth maps.
- The ONNX depth worker generates a valid map using a verified WebGPU provider or the WASM fallback; model-free custom-depth operation remains available.
- Exact/flat mode at zero angle exports pixel-identically to the original source including alpha and dimensions.
- Save/reopen preserves source, depth, settings and renderer mode.
- Transparent PNG export contains no checkerboard, panel or UI overlay.
- Missing/corrupt model, failed worker or unsupported GPU does not crash or block flat/custom-depth operation.
- Automated tests and an actual desktop end-to-end QA run are recorded.

**Separate orbit acceptance gate:** the later Orbitable 2.5D release must prove that left-drag changes a real camera transform around a pivot, pan/zoom remain independent, the camera obeys measured movement limits, and disocclusion artifacts are surfaced. Do not hold Tiefling Parallax MVP acceptance hostage to the later orbit renderer.

## 14. Explicit non-goals for the first release

- Competing with full Photoshop or Clip Studio.
- Full Live2D rigging, facial tracking, lip sync or timeline animation.
- Prompt-to-image generation and character redesign.
- Guaranteed anatomically correct full-circle 3D from one image.
- Online accounts, cloud galleries or a hosted generation service.
- A mandatory large 3D generative model.
- Automatic modification of the imported source.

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


## v0.5.1 nested layers, group opacity & OpenRaster round-trip (2026-12-19)

- `.fposer` schema v4 preserves `SceneGroup.opacity` (finite normalized 0..1) and `selectedNodeIds`;
  v1/v2/v3 remain readable. Existing source/mask/depth integrity and exact-front guarantees hold.
- Layers UI is a real keyboard-accessible hierarchical tree with nested groups, New group / New
  subgroup, Group adjacent selection / Ungroup, Move into/out, Duplicate group, rename, delete with
  undo, expand/collapse individual/all, search/filter, thumbnails, visibility/lock, group opacity,
  multi-selection, context menus and Drag/Drop before/after/inside/root with clear indicators and
  auto-scroll. All operations use one canonical validated mutation function; invalid operations leave
  the scene unchanged and create no empty group.
- Group compositing is isolated: children render to a transparent group buffer, opacity applies once,
  nested groups isolate independently, visibility cascades, locks/source immutable rules are enforced.
- ORA 0.0.6 writer maps nested groups, names/order/visibility, group opacity and isolation; masks,
  transforms and layer offsets are rasterized; limits and empty-group omission are explicit in
  `docs/evidence/v051-ora-interoperability.md` (capability matrix). `.fposer` remains authoritative.
- Interactive Krita 5.3.2.1 and GIMP 3.2.8 GUI round-trip evidence is recorded under
  `docs/evidence/v051-krita/` and `docs/evidence/v051-gimp/`; GIMP 3 exporter caveats are disclosed.
- v0.6 See-through foundation is implemented (pinned provenance/license audit, isolated worker protocol/normalizer, normalized package importer, editable derived AI layers, mode 5 review UI); **real inference and real artwork evaluation remain blocked/not performed** on this host (see v0.6 section below).

## v0.6.0 Anime Reconstruction workflow & normalized package contract (2026-12-20)

**Status:** UI/protocol/importer foundation implemented and verified; **real See-through inference
and real artwork evaluation are blocked** on the current Windows 10 + RX 6700 XT host and are not
claimed. Full technical contract: `docs/SEE-THROUGH-INTEGRATION.md`.

- **Mode 5 Anime Reconstruction** is optional and does not replace Camera/Mask/Depth/Layers.
  Before processing it shows an actual source preview/name/dimensions/SHA-256, pinned
  upstream/model revisions, a clearly labeled recorded-host preflight snapshot (live host probing is
  not wired in this build), quantization/resolution expectations, license/use-restriction details
  and an explicit acknowledgment gate before revealing manual (non-auto-download) install commands
  or enabling package import.
- **Private compute:** HTTPS origin only, pairing token (session-only, never project JSON),
  endpoint/host identity, a per-job transfer summary (source filename/dims/hash, target, models,
  stages, assets, retention), explicit per-job confirmation bound to the current endpoint fields
  (editing fields resets consent/validation), clear/unpair session control, certificate validation
  caveats (pin accepted only with a native verifier), no cloud fallback, no automatic upload. Live
  submission is disabled without a paired host.
- **Normalized package input:** worker output is validated before review (source SHA-256/dims,
  pinned upstream/model revisions, source-aligned PNGs, grayscale depth/masks, unique safe tags and
  orders, file limits/path safety, no executables/unreferenced assets). Review compares original
  vs reconstructed composite and lists semantic layers; user may reject (no scene change) or
  selectively import as one undoable command.
- **Editable result:** imported layers live in one isolated `See-through Reconstruction` group
  above the immutable locked original source; provenance is `ai-inferred`/`semantic-part` with
  worker job, upstream revision, model revisions, quantization, resolution/depth/steps/seed,
  source hash and asset/depth SHA-256. Existing hierarchy/transform/visibility/opacity/lock/history
  tools, schema v4 save/reopen with derived asset integrity, camera/lock/stereo and ORA/PNG export
  apply. The v0.6 global mask/depth editors operate on the source/global working buffers; painting
  per-layer derived alpha or `layerDepth` directly is a known future requirement gap.
- **Exact Front:** shows/export the current scene composite at zero angle (pixel-identical to source
  for the untouched default scene); the immutable `Original composite` source layer remains
  available by hiding reconstruction groups. Schema remains v4 with optional derived fields;
  v0.6.0+ is required to open v0.6-derived projects (older v0.5.3 readers reject via hash mismatch).
- **Honesty:** synthetic fixtures used in tests are labeled fixture-only; hidden/back content is
  never described as recovered truth; local/private runtime stays blocked without a compatible
  environment. Exact evidence and limitations: `docs/evidence/v06-*`.

## v0.6.1 Per-layer editing and real compute integration requirements (2026-12-20)

- **Mode 6 Layer Edit (implemented):** selection of a semantic layer opens a dedicated editor whose
  inspector clearly states it is editing **that layer's local alpha** or **that layer's local depth
  surface**, never silently the global/source mask or depth. Raw imported layer image/alpha/mask/
  raw depth stay immutable; edits are separate assets with stable ids/hashes/revisions, restore-
  original commands restore raw state, and provenance remains `ai-inferred` after manual correction.
  Tools: alpha paint/erase/soft brush/hardness/opacity/flow/size/feather/grow/shrink/invert/edge
  refine/restore/import/export mask; depth near/far/set/sample/smooth/sharpen/blur/flatten/erase
  edits/region fill/remap/restore, alpha-protect, bright=near. Layer z-offset remains independent of
  local depth. Previews: composite/alpha/depth, raw vs edited, isolated selected layer, edge overlay,
  source comparison reference, row cursor/status local coords + alpha/depth sample values. Brush
  coordinates invert layer transform and editor zoom/pan; non-invertible transforms refuse painting.
  Strokes are bounded tile-patch undo transactions; Escape cancels without partial edits; save/
  reopen verifies original/edited hashes; schema remains v4 additive per v0.6 compatibility.
- **Worker deployment & model install (implemented artifacts; external environment blocked):**
  reproducible Linux/CUDA 12.8 Docker/Compose + non-Docker install route, Python 3.12, pinned
  upstream requirements, operator-run model installer (used only after the UI acknowledgment gate;
  the CLI itself does not prompt) with profiles (low NF4 1024/768,
  balanced NF4 1280/768, quality BF16 1536/1024 high-VRAM only), pinned snapshot SHA-256 manifests
  incl. `l2d_sam_iter2`, disk-space/resume/retry checks. No weights in Git or automatic downloads.
  Hardware preflight reports exact OS/arch/Python/NVIDIA GPU/driver/CUDA/VRAM/RAM/disk/dependency/
  weights checks plus real GPU allocation+inference probe; worker must not report ready otherwise.
- **Private compute UX & protocol (implemented/tested with mock worker):** user explicitly enters
  endpoint/identity/token, confirms trust to pair, sees worker identity/version/capabilities/
  hardware report/model install state, selects profile, sees exact source file/dimensions/hash and
  target worker in per-job transfer summary, explicitly confirms per job, then starts/cancels and
  sees structured stage progress; result manifest/assets are hash-verified, failure/retry states
  preserve original scene/project, default cleanup deletes temporary worker data after import/
  cancellation (plus TTL). No LAN scan, public bind by default, cloud relay, shell, arbitrary
  filesystem access, or artwork telemetry. Certificate pin requires a native TLS verifier; browser/
  WebView uses OS TLS validation when pin is empty. Mock worker output labelled fixture/mock is
  never presented as real inference.
- **PSD normalization:** actual PSD parsing validates canvas/dimensions, nested groups hierarchy,
  offsets, alpha, visibility, opacity, names/tags, depth matching; rejects unsupported/empty/
  malformed layers without silent drops; publishes groups + asset hashes + composite for importer.
  Real model-generated PSD validation remains a gate blocked on compatible compute.

## v0.6.1 real-backend validation product update (2026-12-20/21)

**Status: the real pinned See-through NF4 pipeline, PSD normalization and built-app real-package
workflow are now verified on this Windows 10 + RX 6700 XT host through a capability-probed AMD
ROCm 10.2 route; Linux/CUDA/Docker/clean-machine/BF16 and native-pin private transport remain
unverified.** Evidence: `docs/evidence/v061-real-backend-validation.md`,
`v061-real-artwork-evaluation.md`, `v061-real-preflight.json`, `v061-real-inference-results.json`,
`v061-real-ui-validation.json`.

- **Runtime/deployment:** isolated Python 3.12.10 venv; pinned `requirements-rocm102-win.txt`
  (`torch 2.14.0+rocm10.2.0`, `torchvision 0.29.0+rocm10.2.0`, ROCm 10.2.0, bitsandbytes 0.51.0),
  upstream requirements, `psd-tools[composite] 1.14.2` resolved; explicit verified pinned weights
  installed after license review (not bundled); preflight exit 0 with real GPU/NF4 probes and
  `capability-validated-community`/`vendorListed:false` reporting. RX 6700 XT/Windows 10 are not
  vendor-listed; no support claim beyond passing probes on this host.
- **Actual inference/output:** 30-step 512 px NF4 `anime-girl-512-s30c` wall 723.4 s, peak VRAM
  4.52 GB -> 14-layer normalized package; `red-suit-512-s30` wall 707.5 s -> 15-layer package;
  real `worker.py run` smoke succeeded end-to-end. Exact Front on unmodified real artwork remains
  pixel-identical (0 mismatched bytes) and the imported real package is labelled `ai-inferred`.
- **Quality honesty:** transparent CC0 artwork gives usable semantic layers with color/edge
  defects; opaque speed-line artwork preserves character parts but misclassifies background as
  `wings` and drops the background. Not ground-truth recovery or general background matting.
- **Bounded persistence update:** decoded package budget and schema v4 derived/payload caps raised
  to 768 MiB after genuine real packages/projects exceeded 256 MiB; project JSON char cap 480 MiB
  below the browser single-string limit, with explicit oversize-save error. Very large
  3203x2212 15-layer projects (~737 MB JSON) remain above the single-string cap and fail clearly.
- **UX behavior preserved:** source immutable, exact front view pixel-identical where unedited,
  raw/edited layer assets separated and hashed, undo/redo deterministic, transparent export alpha
  correct, no automatic upload/download/telemetry, and editing/export remain usable without AI/GPU.
- **Still open:** Linux/CUDA/Docker/clean-machine execution, BF16 quality profile, native
  WebView2 certificate-pin/mTLS transport, compressed/binary project container for very large
  full-resolution multi-layer scenes, and broader artwork/background quality evaluation.

## v0.8.0 product update (2026-12-21)

- Project files now default to binary `.fabposer` (schema v5) with a compact manifest and content-addressed binary assets; no large base64 buffers in JSON; bounded streaming native save is atomic; legacy JSON v1-v4 remains readable and is not silently rewritten. Real-scale stress/benchmark and corruption/atomic results are in `docs/evidence/v080-binary-container-benchmark.md`.
- Product provenance states are explicit: immutable original source, AI-inferred (uncorrected), and AI-inferred origin + USER-CORRECTED after layer-local corrections; hidden/back/background content is never described as recovered truth.
- Quality evaluation now uses a 15-artwork CC0 corpus and fixed thresholds; authored source alpha is the only reference-mask provenance (no estimated ground truth). Opaque-background speed lines can still be classified as wings upstream; the app provides review/correction rather than suppressing genuine wings or inventing confidence scores.
- Desktop private compute can use the native TLS transport with chain/hostname validation and leaf pin enforcement; browser pin is still refused without native verification. Live paired compute remains unverified.
- CUDA/Linux/BF16 deployment and full 15-artwork inference benchmark remain unverified/blocked; see `v080-cuda-linux-runbook.md`.

## v0.8.1 product update (2026-12-21)

- Complete 15-artwork CC0 evaluation baseline at 512/512 30-step NF4 is recorded with per-artwork scorecards; authored source alpha is a reference mask only for meaningfully transparent sources, and no mask metrics are claimed for opaque sources. Qualitative review is labeled separately from automated metrics.
- Candidate review now shows **review-only quality guardrails** (authored-alpha foreground retention/contamination, opaque-source alpha-drop heuristic, near-empty composite, low layer count, wings/objects review notices) before import; no automatic class suppression/deletion or source mutation occurs.
- Large binary projects (>64 MiB) save over a bounded chunked native WebView2 streaming protocol because a single >512 MB request crashed the renderer; atomic temp/move semantics, failure cleanup and orphan cleanup are verified.
- Legacy JSON compatibility is bounded to 448 MiB (64 MiB below V8 max string length; real 392 MB project supported); `.fabposer` binary remains the default save format.
- Native TLS allowlist now covers the complete private-compute header contract; live loopback real job and cancellation/security negatives are documented. Production remote-host validation remains unverified.

## v0.9.0 product update (2026-12-22)

- Windows distribution is a per-user self-contained .NET 10 win-x64 + Inno Setup 6 installer (no admin required) with WebView2 Runtime detection/evergreen bootstrapper fallback, per-user `.fposer`/`.fabposer` associations, upgrade-safe AppId, uninstaller, and preserved user project/model-cache data under `%LOCALAPPDATA%\FabPoser`. Code signing and clean-VM validation remain pending.
- First-run setup shows component/build/WebView2/disk/hardware/model checks and offers manual/CPU mode or explicit Model Manager; the full manual editor works without a model or validated GPU.
- Hardware capabilities are classified from real probes; vendor name alone never claims GPU acceleration. The AMD RX 6700 XT Windows 10 ROCm route remains capability-validated-community. Supported local model downloads use a separate user cache with resumable verified downloads, host-side pinned catalog validation, progress/cancel, disk-space preflight and explicit delete confirmation.
- Review-only reconstruction guardrails now include transparent-edge color warning and opaque-source background caution; no destructive class suppression is added. Independent human artist review remains pending.
- Binary schema v5 save/open is symmetric (builder enforces strict parser limits/validation); embedded source image decode is dimension/bomb bounded; chunked upload handles are navigation/stale/race guarded. Legacy JSON remains capped at 448 MiB.
- Native TLS rotation is explicit and authenticated (`/v1/trust/rotation` advertised over the pinned session, client adoption only via user action, prepared pin cleared on pair/revoke/expiry); shipped desktop licenses and See-through notices are included with the installer.
- Honest pending scope: clean-machine VM, second-PC/production remote TLS, human panel, NVIDIA/Linux/CUDA/BF16, literal VHD disk-full/electrical power loss, code signing.

## v0.9.1 release-candidate qualification update (2026-12-22)

- Windows distribution supports online WebView2 bootstrapper and offline WebView2 standalone installer variants (both pinned/verified Microsoft artifacts), with missing-runtime detection/silent installation and shared-runtime-safe uninstall. Clean-VM missing-runtime execution remains pending.
- Authenticode signing is fail-closed: production requires external Artifact Signing or cert-store identity; unsigned builds require explicit development flag. SignTool signs our delivered executables, Inno Setup SignTool signs installer/uninstaller/self-copies with SHA-256 + RFC 3161 timestamp; release:verify inspects every PE and rejects wrong publisher/thumbprint/untimestamped/unsigned/unknown third-party. Production signing credentials pending; dev-cert integration verified separately and never labeled production. SmartScreen reputation is not promised.
- Model Manager displays exact model/source/revision/license/SHA/disk headroom and completes the real desktop network download flow (progress, cancel, restart, HTTP Range resume with verified prefix sidecar and strict `Content-Range`, transient HTTP partial retention, explicit delete confirmation validated against the pinned catalog, project preservation). Real desktop progress bug fixed; C# model-cache tests 18/18, live flow 10/10.
- Windows 10 22H2 is a compatibility target only (standard support ended 2025-10-14; ESU not assumed; product warning added); primary target is a currently supported Windows 11 x64 release. Compatibility matrix explicitly distinguishes vendor-certified, capability-validated-community, experimental, CPU-only, unsupported and not-tested systems.
- Persistence writer recovery includes three consecutive failed saves then successful atomic save; literal constrained-volume disk-full and electrical power-loss remain pending. Human artist panel and second-machine remote-compute validation remain pending. No class suppression or model changes for quality metrics.

## v0.9.2 implementation note (2026-12-23)

- Model management is a dedicated full-screen **Model Library** modal over the still-mounted editor with independent navigation (Overview, Available Models, Installed Models, Research & Unavailable, Storage & Paths), search/filtering across authoritative metadata, full revision/SHA-256/licences/URLs/limitations, exact host paths, Verify installation, explicit delete confirmation and restart-time-only cache relocation documentation. It replaces the narrow panel-embedded manager; active downloads survive closing the library with a compact workspace indicator and only explicit Cancel aborts.
- First-run uses the same library; the editor remains usable without models/GPU/custom depth.
- Data safety: dirty/saving/autosaving/saved/save-failed/recovery states, bounded autosave snapshot and startup recovery through the normal project parser, unsaved replacement/close guard (Save/Discard/Cancel), honesty that browser downloads are only requested (never confirmed saved), and atomic native saves that never let recovery overwrite a user destination.
- Native hardening: aggregate native TLS request/response memory budget, private-directory ACLs for app-owned model/recovery/WebView2 data, canonical path/ADS/reparse/reserved-device-name validation for managed paths and sidecars.
- Release: isolated per-variant installer staging with sorted full stage-manifest binding in release verification; production signing, clean-VM/missing-WebView2, second-PC remote TLS, human panel, NVIDIA/CUDA/Linux/BF16 and literal VHD disk-full/power-loss gates remain pending. Evidence: `docs/evidence/v092-README.md`.
