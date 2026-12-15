# FabPoser

**Move the camera. Keep the artwork.**

FabPoser is a local-first desktop editor for turning a single 2D character illustration into a controllable 2.5D scene. Import an image, isolate its subject, infer or edit depth and character layers, orbit the camera with the mouse, and export the chosen view as a high-quality image.

The central promise is simple: **changing the camera must not regenerate or randomly reinterpret the original character.** The source artwork remains immutable. Reconstruction is a separate, inspectable project asset, and every camera view is rendered from that asset.

## Product direction

FabPoser is not another prompt-to-image generator and does not promise that hidden sides of a single illustration can be recovered perfectly. One image does not contain the missing back, side surfaces, or occluded anatomy. FabPoser exposes that boundary honestly through distinct workflows:

- **Flat view** — exact source image, background removal/keying and camera framing, with no inferred geometry.
- **Depth 2.5D** — a depth surface for restrained yaw, pitch, parallax and perspective.
- **Anime layer scene** — semantic, inpainted character layers with editable order and depth.
- **Reconstructed 3D (experimental)** — optional generated geometry for wider turns, explicitly marked as inferred rather than source-faithful.

The editor should make the first useful result fast, keep manual correction accessible, and preserve the original image at all times.

## Status

The GitHub repository began empty. The initial product, research, architecture, and execution documents define the first implementation gates; they are not a claim that the application is already implemented.

## Start here

- [Product specification](docs/PRODUCT-SPEC.md)
- [Research and model evaluation](docs/RESEARCH.md)
- [Implementation roadmap and release gates](docs/IMPLEMENTATION-ROADMAP.md)
- [Master execution directive for OpenCode / OpenChamber](docs/MASTER-EXECUTION-DIRECTIVE.md)
- [Agent instructions](AGENTS.md)

## Initial technical direction

A Windows-first desktop application:

- **Tauri 2 + Rust** for the native host, project/file operations, process lifecycle and reliable exports.
- **React + TypeScript** for the editor interface.
- **Three.js / WebGL** for the interactive 2.5D viewport and camera.
- **An isolated Python inference worker** for AI model adapters, with a typed, versioned IPC protocol. The worker is optional; core import, manual editing, camera control and export must remain usable without it.
- **Model adapters** so anime decomposition, general depth estimation, segmentation and future image-to-3D backends can be replaced independently.

This is the starting architecture, subject to an evidence-backed architecture decision record if implementation research demonstrates a better fit.

## Non-negotiable product principles

1. Never overwrite or silently alter the imported source image.
2. Keep camera movement deterministic; do not call image generation for each camera adjustment.
3. Clearly distinguish exact source pixels, depth-based warping, inpainted hidden regions and generated geometry.
4. Let the user inspect and correct masks, depth, layer order and camera settings.
5. Preserve alpha and export transparent PNG at the requested resolution.
6. Work offline after model assets are installed; never upload source artwork by default.
7. Verify each model's code and weight licenses separately before bundling, downloading or distributing it.
8. A missing GPU, unsupported GPU backend, failed model or corrupt project must not crash or block the deterministic editor.
9. Build and test complete user workflows, not just isolated AI demos.

## Research snapshot

Research last checked: **2026-12-15**. The closest anime-specific decomposition research is [See-through (SIGGRAPH 2026)](https://github.com/shitagaki-lab/see-through), while [Tiefling](https://github.com/combatwombat/tiefling) demonstrates local single-image depth/parallax with a camera that can rotate around a point. The opportunity is to combine anime-aware reconstruction, useful manual controls, a polished desktop camera editor and dependable exports in one coherent product. See [RESEARCH.md](docs/RESEARCH.md) for comparisons, community evidence, model choices and licensing constraints.
