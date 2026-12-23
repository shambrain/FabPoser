# v0.9.2 Model Library ? FigCraft handoff specification

**Status:** Human-readable handoff only. `design/FabPoser.figcraft` was not modified because the configured FigCraft MCP automation root is limited to `<user>\I-Total-Transfer-FigCraft` and rejects the repository path. No FigCraft export exists for these frames; the PNGs listed below are actual runtime screenshots from `docs/evidence/`.

## Page and frames to add when FigCraft can open the repository source

Add a new page **10 ? v0.9.2 Model Library & Data Safety** to `design/FabPoser.figcraft` with full-screen frames over the existing editor shell (desktop artboards **1440?900** and **1280?720**, plus a light-theme variant):

1. **Overview** ? header with Back to Workspace, title/explanation, Installed / Active downloads / Free disk summaries, Refresh; left navigation; catalogue counts; model cache location; hardware capability; manual/custom-depth availability callout.
2. **Available Models + detail** ? search/filter toolbar; available depth cards with AVAILABLE state; details panel showing full revision, full SHA-256, source URL, code/weight licences, download size, disk preflight with 32 MB headroom, estimated peak memory, compatibility, limitations and explicit Install verified action.
3. **Installed Models** ? INSTALLED state, exact installed file paths, installed timestamp/licence/total, Verify installation, Delete cached model, and verification result (success and integrity-failure variants).
4. **Research & Unavailable** ? excluded/unavailable depth candidates and external-worker components with exact reasons, licence restrictions, repository/revision and no Install action.
5. **Storage & Paths** ? model cache root (default vs explicit), total/free capacity, manifest path, installed file list with SHA-256, partial downloads with sidecar state, restart-time-only cache relocation note (no Browse/Move control).
6. **Active download + background state** ? progress bar with byte counts and file index; Cancel download; active banner that states closing the library will not cancel; workspace background download indicator with Open Model Library / Cancel download; explicit cancel/error/retry and corrupt-partial recovery variants.
7. **Delete confirmation** ? alertdialog showing model name/ID, cache root, files to remove with exact paths, approximate storage freed, download state, saved-project retention statement, Keep model / Delete cached model actions.
8. **Recovery & unsaved-data dialogs** ? recovery snapshot prompt (project, size, time, Recover / Discard) and unsaved-changes guard (Save project / Discard changes / Cancel) on the same token system.
9. **Empty / offline / insufficient disk / integrity failure** ? explicit no-installed-models, offline preflight, insufficient disk with required/free sizes, and hash-mismatch verification failure states.
10. **Light theme** ? the full-screen library and details using light theme tokens, not just a color-inverted swatch.

## Real terminology and data

Use only authoritative registry/catalogue terms: `DEPTH_MODELS`, `SEETHROUGH_MODEL_REGISTRY`, model IDs `da2-vits-fp16`, `da2-vits-quant`, `da3-small-onnx`, `seethrough-marigold-depth`, `marigold-v2`, `apple-depth-pro-2`, `worker:seethrough-*`; full pinned revisions and SHA-256 values come from `src/models/registry.ts`; disk requirement is model bytes + 32 MB headroom; provider/runtime labels are WebGPU / WASM / external private worker. Do not invent availability, licence permission, hardware validation or storage paths.

## Runtime evidence screenshots (not FigCraft exports)

- `docs/evidence/v092-model-library-overview.png`
- `docs/evidence/v092-model-library-available.png`
- `docs/evidence/v092-model-library-installed.png`
- `docs/evidence/v092-model-library-research.png`
- `docs/evidence/v092-model-library-storage.png`
- `docs/evidence/v092-model-library-1024x768.png`
- `docs/evidence/v092-model-library-light.png`

## Access limitation (exact)

FigCraft MCP tools in this environment are confined to reads/writes under `<user>\I-Total-Transfer-FigCraft`; opening `<repo>\design\FabPoser.figcraft` is rejected. The repository instructions prohibit bypassing automation file-scope restrictions. Therefore the actual editable source was not changed; this document and `docs/design/DEVELOPER-HANDOFF.md` record the intended design update for a future FigCraft-enabled session.
