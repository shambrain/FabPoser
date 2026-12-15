# FabPoser Execution State

**Last updated:** 2026-12-15  
**Repository:** https://github.com/shambrain/FabPoser  
**Default branch:** main

## Current checkpoint

- **Product/research foundation:** committed.
- **Tiefling source analysis and adaptation plan:** committed.
- **Application implementation:** not started.
- **Current release gate:** Milestone 0, followed immediately by Milestone 1 (Tiefling Parallax renderer).
- **Next highest-priority action:** open FabPoser in OpenChamber, invoke the installed Superpowers workflow, use the existing FigCraft agent integration to create the actual workspace design, and build the first runnable Tiefling Parallax vertical slice.
- **No application build/test is claimed yet.** The documentation updates must not be mistaken for implemented renderer code.

## Current product decisions

- Product promise: **Move the camera. Keep the artwork.**
- First renderer: Tiefling-compatible fast depth parallax using Three.js, a dense textured mesh, per-vertex depth and focus-relative shader displacement.
- First automatic depth candidate: Depth Anything V2 Small ONNX via ONNX Runtime Web worker; WebGPU after a real capability/inference probe, WASM fallback.
- Tiefling Parallax remains available after true orbit is implemented.
- Second renderer: actual bounded 2.5D camera orbit around a pivot using the same image/depth assets.
- Later anime path: See-through semantic layer decomposition.
- Source artwork is immutable; camera changes never call image generation.
- CPU/custom-depth/flat editing/export remain available if no AI model or accelerator is available.
- Desktop shell: Tauri 2/Rust is provisional, not a mandate. A measured .NET 10 WinUI/WPF + WebView2 host comparison is allowed.
- Visual Studio is installed/enabled and is a first-class debugging/profiling/native engineering tool.
- FigCraft is installed/enabled; use the existing agent/MCP connection to author the actual design and developer handoff. No installation/path discovery task is needed.
- Superpowers is installed/enabled in OpenChamber; use its skills for planning, TDD, worktrees, parallel agents, review, debugging and completion.
- No automatic source-image upload, no Catbox/PHP sharing port, no random remote example at startup.

## Verified Tiefling source baseline

- Upstream repository: https://github.com/combatwombat/tiefling
- Inspected upstream revision: 90095524e6f7b7b806e67a7379054c66d1b64a44
- Upstream license: MIT, Copyright (c) 2024 Robert Gerlach.
- Source files inspected: site/public/js/tiefling/tiefling.js, site/public/js/worker.js, site/public/js/main.js, site/public/index.html, info.md, README.md and package.json.
- Renderer behavior verified from source: fixed-position PerspectiveCamera, dense plane with per-vertex depth, custom shader displacement driven by eased pointer coordinates and focus-relative depth. This is a parallax effect, not actual full camera orbit.
- Worker behavior documented upstream: ONNX Runtime Web, WebGPU path where available, quantized WASM fallback.
- Adapted source must preserve MIT attribution and must not include upstream node_modules, unlicensed artwork or unrelated upload functionality.

## Foundation and adaptation files

| File | Purpose |
|---|---|
| README.md | Product introduction and current implementation order |
| AGENTS.md | Persistent OpenCode/OMO/Superpowers/FigCraft/Visual Studio instructions |
| docs/RESEARCH.md | Market, community, models, licensing, hardware and Tiefling source research |
| docs/TIEFLING-ADAPTATION.md | Feature-by-feature Tiefling port and improvement contract |
| docs/adr/0001-tiefling-first-rendering.md | Accepted rendering and polyglot architecture decision |
| THIRD-PARTY-NOTICES.md | Tiefling MIT attribution and planned dependency notices |
| design/README.md | FigCraft editable source design and UI prototype requirements |
| docs/design/README.md | FigCraft review exports and developer handoff requirements |
| docs/PRODUCT-SPEC.md | User workflows and product requirements |
| docs/IMPLEMENTATION-ROADMAP.md | Milestones, tests and acceptance gates |
| docs/MASTER-EXECUTION-DIRECTIVE.md | OpenChamber autonomous implementation instructions |
| docs/EXECUTION-STATE.md | Persistent checkpoint and verification evidence |

## Implementation ledger

No application implementation, desktop build, test suite, renderer benchmark or manual app run has been verified yet.

Append one section per actual implementation checkpoint:

### Checkpoint YYYY-MM-DD — <milestone>

- Branch:
- Commit:
- Goal:
- Implemented:
- Build commands:
- Build results:
- Test commands:
- Test results:
- Actual app launch / manual QA:
- FigCraft design file and review artifacts:
- Tiefling parity evidence:
- Source hash / exact export pixel checks:
- Backend/model revision/hash:
- Hardware/runtime/provider:
- Time and peak RAM/VRAM:
- Known issues:
- Remaining acceptance criteria:
- Next task:
