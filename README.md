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
- [Tiefling adaptation contract](docs/TIEFLING-ADAPTATION.md)
- [Architecture decision](docs/adr/0001-tiefling-first-rendering.md)
- [Third-party notices](THIRD-PARTY-NOTICES.md)
- [FigCraft design requirements](design/README.md)
- [Agent instructions](AGENTS.md)

## Initial technical direction

FabPoser starts with a **Tiefling-compatible renderer**, then grows into a more capable desktop reconstruction studio.

- **Editor and viewport:** React + TypeScript + Three.js/WebGL, retaining Tiefling's dense image/depth mesh and fast shader-driven parallax as the first renderer mode.
- **Depth inference:** ONNX Runtime Web in an isolated worker, using a pinned Depth Anything V2 Small ONNX model. Probe WebGPU, fall back to WASM, and never block the UI.
- **Desktop shell:** Tauri 2/Rust remains the provisional host, but not a language mandate. A measured .NET 10 WinUI/WPF + WebView2 host or C++/C# native helper is allowed when Windows integration, image processing or DirectML profiling demonstrates a concrete advantage.
- **Windows engineering:** Visual Studio is a first-class build/debug/profiling environment. Use C#/.NET or C++ for native capabilities when they solve a measured problem; do not rewrite the Three.js renderer merely to use one language.
- **Design:** use the already-enabled FigCraft agent integration for the actual workspace design, component system, interaction prototype and developer handoff. FigCraft is a design tool, not a FabPoser runtime dependency.
- **AI evolution:** See-through for anime-specific semantic decomposition follows the Tiefling renderer and depth-inference gates.

The full decision is recorded in [ADR-0001](docs/adr/0001-tiefling-first-rendering.md). The implementation contract is in [TIEFLING-ADAPTATION.md](docs/TIEFLING-ADAPTATION.md).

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

Research last checked: **2026-12-15**. FabPoser will first recreate [Tiefling](https://github.com/combatwombat/tiefling)'s local depth-map, mesh and shader-based parallax experience. Its inspected renderer is fast but is not a true orbiting 3D character camera; that limitation is the reason FabPoser adds a separate bounded orbit renderer. [See-through (SIGGRAPH 2026)](https://github.com/shitagaki-lab/see-through) supplies the later anime-aware semantic layer path. See [RESEARCH.md](docs/RESEARCH.md), [TIEFLING-ADAPTATION.md](docs/TIEFLING-ADAPTATION.md), and [ADR-0001](docs/adr/0001-tiefling-first-rendering.md) for the evidence and implementation decisions.

## Build order

1. Recreate Tiefling Parallax and its custom-depth workflow.
2. Add Depth Anything V2 Small ONNX depth generation.
3. Complete project/save/export and Tiefling settings parity.
4. Add true bounded camera orbit.
5. Add See-through anime layers and occlusion repair.
