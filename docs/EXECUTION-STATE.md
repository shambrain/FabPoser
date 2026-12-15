# FabPoser Execution State

**Last updated:** 2026-12-15  
**Repository:** https://github.com/shambrain/FabPoser  
**Default branch:** main

## Current checkpoint

- **Latest user-reported local implementation commit:** e30f208 on local main.
- **User-reported verification:** all build, automated test, E2E and desktop checks passed on that committed tree.
- **Preview server:** intentionally stopped after verification. Its shutdown exit code is expected cleanup, not a failed build/test/E2E/desktop check.
- **Remote GitHub checkpoint observed during ledger update:** 33418a30cd92cc7fa61eb913bb678e941e7280af on origin/main. The GitHub connector could not resolve/search for e30f208, so the reported implementation commit is not yet independently visible in this remote repository view.
- **Evidence status:** successful checks above are recorded from the user's report. Exact commands, test counts, CI links, screenshots and full commit SHA were not included in the status message and have not been independently inspected here. Do not invent missing evidence.
- **Next highest-priority action:** reconcile/publish the e30f208 implementation tree to GitHub main (or provide its full SHA/remote branch if already pushed), then inspect its diff and test evidence. Continue implementation from that exact tree rather than the older documentation-only remote checkpoint.
- **No new build/test run was performed during this ledger update.** The intentional preview-server shutdown must not be mistaken for a product verification failure.

## Latest reported verification checkpoint

### Checkpoint 2026-12-15 — first desktop implementation verification (user-reported)

- **Branch:** main (as reported by user).
- **Commit:** e30f208 (short SHA as reported; full SHA not yet available in the connected GitHub repository view).
- **Goal:** verify the first committed FabPoser desktop implementation.
- **Implemented:** implementation details are present in the reported commit tree; inspect its diff after that tree is available remotely before enumerating features.
- **Build:** passed, according to user report.
- **Automated tests:** passed, according to user report.
- **E2E:** passed, according to user report.
- **Desktop checks:** passed, according to user report.
- **Preview server:** deliberately stopped at the end of verification; resulting process exit code represents expected shutdown and is not a test failure.
- **Independent verification in this assistant session:** not performed; e30f208 was not found in the currently visible remote GitHub history.
- **Full commands / test counts / CI URLs:** not supplied in the status update; add them from the implementation report or workflow evidence without guessing.
- **Next action:** reconcile the full e30f208 commit with remote GitHub, inspect its exact files and test evidence, then continue the next incomplete milestone.

## Current product decisions

- Product promise: **Move the camera. Keep the artwork.**
- First renderer: Tiefling-compatible fast depth parallax using Three.js, a dense textured mesh, per-vertex depth and focus-relative shader displacement.
- Preserve Tiefling's Camera Movement Strafe ↔ Rotate slider semantics (upstream shader focus/effect-balance control); do not misrepresent it as physical camera rotation.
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
- The upstream UI labels the 0–0.5 focus/effect control "Camera Movement", with Strafe and Rotate endpoints and a 0.25 default; it does not rotate the camera in the inspected renderer source.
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

## Evidence ledger

For each implementation checkpoint, record:
- Full commit SHA and branch/remote.
- Changed files and user-visible behavior.
- Build commands and exact exit codes.
- Test commands, passed/failed/skipped counts and result links.
- E2E scenario names and reports.
- Actual desktop launch/manual QA observations.
- Preview server startup and cleanup as separate lifecycle events; intentional server termination after tests is not a failed check.
- FigCraft design file and inspected review artifacts.
- Tiefling parity evidence.
- Source hash / exact export pixel checks.
- Backend/model revision/hash.
- Hardware/runtime/provider.
- Time and peak RAM/VRAM.
- Known issues, remaining acceptance criteria and next task.
