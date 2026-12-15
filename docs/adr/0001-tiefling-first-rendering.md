# ADR-0001: Tiefling-first rendering foundation

- **Status:** Accepted
- **Date:** 2026-12-15
- **Decision owners:** FabPoser product direction
- **Related:** docs/TIEFLING-ADAPTATION.md, docs/PRODUCT-SPEC.md, docs/IMPLEMENTATION-ROADMAP.md

## Context

FabPoser's primary user wants to change the apparent viewing angle of an already-created character without asking an image generator to redraw it. Tiefling already demonstrates a very fast local image-to-depth-to-parallax workflow using Three.js, ONNX Runtime Web and Depth Anything V2. Its code is MIT licensed.

The inspected Tiefling renderer does not implement a full 3D character orbit. It renders a dense textured plane with per-vertex depth and a shader that applies depth-relative screen-space displacement from eased pointer coordinates. This fast visual effect is valuable, but insufficient for stronger camera-angle changes.

FabPoser also needs a stable Windows desktop shell, reliable file/project behavior, manual editing and future anime layer support.

## Decision

1. **Recreate Tiefling's core rendering workflow first.** The initial visual milestone is a Tiefling-compatible depth-mesh/parallax viewer integrated into FabPoser, not an independent later plugin.
2. **Use Three.js as the initial viewport/rendering engine** and an isolated ONNX Runtime Web worker for the first Depth Anything V2 Small inference adapter. This minimizes unnecessary divergence from the proven upstream workflow and keeps inference responsive.
3. **Keep Tiefling Parallax as a named renderer mode** after the upgraded camera exists. Do not replace or discard the fast mode.
4. **Add real bounded 2.5D camera orbit as a separate renderer mode**, reusing the image/depth assets but with a perspective camera around an explicit pivot. Clearly disclose that a single depth surface is not a full character model.
5. **Add See-through later** for semantic anime layers, reconstructed hidden regions and improved occlusion. It is not required to prove the first renderer.
6. **Keep AI optional and local-first.** Custom depth maps, manual depth editing, viewport and export must work without an AI model or accelerator.
7. **Use a polyglot-capable desktop architecture.** The current Tauri 2/Rust host direction remains a provisional default, not a rule that all code must be Rust. React/TypeScript and Three.js own the interactive editor and renderer. Visual Studio is an approved first-class tool for debugging/profiling and for C#/.NET or C++ native components when evidence justifies them. A measured .NET/WinUI/WPF + WebView2 host spike is permitted before committing deeply to the desktop shell.
8. **Use FigCraft as the UI design/prototyping tool, not as a runtime dependency.** The connected FigCraft MCP integration may create and inspect the workspace design and generate developer handoff; FabPoser components must still be implemented and tested in their actual application framework.
9. **Preserve upstream MIT obligations.** Adapted Tiefling code must retain the original copyright and license notice. Model weights and all other dependencies have independent licensing.

## Architecture boundary

| Concern | Initial implementation |
|---|---|
| Desktop shell | Tauri 2/Rust provisional; compare with .NET desktop host where Windows integration/perf evidence warrants |
| Editor and panels | React + strict TypeScript |
| Interactive viewport | Three.js |
| Fast Tiefling-style depth parallax | Three.js mesh + custom shader, kept as its own mode |
| First depth inference | ONNX Runtime Web in a dedicated worker |
| Alternative native inference | C#/.NET ONNX Runtime DirectML or C++ only after benchmarked need |
| Project/files | Typed, versioned project model; native host owns atomic file operations |
| Anime decomposition | Separate See-through adapter at a later gate |
| UI design | FigCraft .figcraft source design and MCP handoff; no runtime dependency |

## Consequences

### Benefits

- The first product slice directly addresses the user's tested workflow and gives an early, visible result.
- Reuses an established and permissively licensed rendering algorithm instead of rebuilding a generic alternative without a baseline.
- Keeps the fast parallax experience while enabling progressively stronger camera controls.
- Makes CPU/WASM, WebGPU, DirectML and CUDA alternatives possible without tying the project to one language or vendor.
- Allows UI design to be reviewed visually through FigCraft before implementation.

### Trade-offs

- Two renderer modes require clear UI language and shared asset contracts.
- ONNX Runtime Web behavior depends on the selected WebView2/runtime version and hardware support; compatibility must be measured.
- A desktop host choice still needs a short empirical validation before the app shell becomes expensive to change.
- The MIT attribution and separate model/dependency notices must be maintained.

## Rejected alternatives

- **Skip Tiefling and start directly with See-through:** rejected because it delays a working user-visible camera workflow and imports a heavier pipeline before the renderer is proven.
- **Use only a full 3D generative model:** rejected due to hardware/runtime cost and because it can change visible identity/style while inventing unseen geometry.
- **Claim Tiefling itself provides true orbit:** rejected because its inspected core renderer is a shader-driven depth parallax view with a fixed perspective camera.
- **Force all code into Rust:** rejected. It would diverge from the existing JavaScript/Three.js renderer and unnecessarily constrain future Windows-native integration and inference backends.
- **Copy the entire upstream application and dependencies:** rejected. Port the useful architecture and behavior, improve correctness, keep the upstream MIT notice, and do not copy unrelated sharing services, node_modules or sample art.
