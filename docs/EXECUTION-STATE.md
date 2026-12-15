# FabPoser Execution State

**Last updated:** 2026-12-15  
**Repository:** https://github.com/shambrain/FabPoser  
**Default branch:** `main`

## Current checkpoint

- **Product foundation:** committed.
- **Application implementation:** not started.
- **Last verified GitHub state:** all foundational documents below were fetched successfully from `main`.
- **Current release gate:** Milestone 0 — repository and engineering foundation.
- **Next highest-priority action:** launch the project in OpenChamber and implement the deterministic desktop shell plus exact image import/display/export vertical slice from `docs/MASTER-EXECUTION-DIRECTIVE.md`.

## Foundation files

| File | Purpose |
|---|---|
| `README.md` | Product introduction and entry points |
| `AGENTS.md` | Persistent instructions for OpenCode and other project agents |
| `docs/RESEARCH.md` | Market, community, model, runtime and licensing research |
| `docs/PRODUCT-SPEC.md` | User workflows and product requirements |
| `docs/IMPLEMENTATION-ROADMAP.md` | Milestones, tests and acceptance gates |
| `docs/MASTER-EXECUTION-DIRECTIVE.md` | OpenChamber/OpenCode autonomous execution brief |

## Verified implementation evidence

No application implementation has been claimed or verified yet. The initial repository was empty at the time this foundation was created. Do not mark a code milestone complete until the application, build, tests and end-to-end evidence exist.

## Baseline decisions

- Product promise: **Move the camera. Keep the artwork.**
- Source image is immutable.
- Camera movement is deterministic and must not invoke image generation.
- Exact/flat, depth 2.5D, anime semantic layer scene and optional inferred 3D are separate modes with clear provenance.
- The first vertical slice is a Windows-first desktop shell, exact RGBA import/display, source hash preservation, versioned save/reopen and transparent PNG export.
- AI is optional. The editor must remain useful with no model or supported GPU.
- Initial architecture direction: Tauri 2 + Rust, React + TypeScript, Three.js, with a separately isolated Python inference worker introduced later.
- First model candidates: Depth Anything V2 Small for generic depth and See-through for anime semantic decomposition. Both require pinned revisions and runtime/license checks.
- Do not assume ROCm Windows support for RX 6700 XT.

## Execution ledger template

Append one section per implementation checkpoint using this format:

### Checkpoint YYYY-MM-DD — <milestone>

- Branch:
- Commit:
- Goal:
- Implemented:
- Build commands:
- Build results:
- Test commands:
- Test results:
- Manual QA environment:
- Source hash / export pixel checks:
- GPU/backend/model:
- Known issues:
- Remaining acceptance criteria:
- Next task:

