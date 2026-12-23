# v0.9.2 Baseline Report

**Generated:** 2026-12-23 (before v0.9.2 changes)  
**Repository:** `<repo>`  
**Target:** FabPoser v0.9.2 — data safety, native security, Model Library and release hardening

## Git / working tree baseline

- **Branch:** `main`
- **HEAD:** `0c51589d1cabef064a1f3fc2f3847ec8f1cb2da7` (`feat(v0.9.1): qualify release candidate signing, installers and model manager`)
- **Origin:** `https://github.com/shambrain/FabPoser.git`; local `main` matched `origin/main` at `0c51589d1cabef064a1f3fc2f3847ec8f1cb2da7` before branching.
- **Upstream tracking:** `origin/main`
- **Feature branch created:** `feat/v0.9.2-data-safety-security-model-library` from the verified commit above.
- **Working tree before changes:** clean except six pre-existing untracked user files, preserved and never staged:
  - `FABPOSER v0.6.0 — SEE-THROUGH ANIME RECONSTRUCTION, PRIVATE COMPUTE WORKER & NATIVE SCENE IMPORT.md`
  - `FABPOSER v0.6.1 — PER-LAYER RECONSTRUCTION EDITING & DEPLOYABLE SEE-THROUGH COMPUTE.md`
  - `FABPOSER v0.8.0 — PROJECT SCALE, RECONSTRUCTION QUALITY AND SECURE COMPUTE.md`
  - `FABPOSER v0.9.2 — DATA SAFETY, NATIVE SECURITY, MODEL LIBRARY & RELEASE HARDENING.md`
  - `FabPoser v0.6.0 Anime Reconstruction Integration.jpg`
  - `Screenshot_1.jpg`
- **Ignored outputs preserved:** existing `dist/` (including v0.9.1 online/offline/signing-test installers and `dist/models` weights) was copied to `tests/e2e-output/preserved-v091-dist/` before any build that can empty `dist/`.

## Initial baseline commands and observed results

| Command | Result |
|---|---|
| `git branch --show-current; git rev-parse HEAD; git status --short --branch` | `main` at `0c51589...`; match `origin/main`; six untracked user files listed above |
| `npm run format:check` | **PASS** — all matched files use Prettier style |
| `npm run typecheck` | **PASS** — `tsc --noEmit` exit 0 |
| `npm run test` | **PASS** — 34 test files, 253 tests passed |
| FigCraft MCP `open_file("<repo>/design/FabPoser.figcraft")` | **REJECTED** — automation path is confined to `<user>\I-Total-Transfer-FigCraft`; repo design source cannot be opened or saved with the connected FigCraft tool. Actual `.figcraft` zip was inspected read-only for inventory. |

No app build was run before the baseline snapshot to avoid deleting ignored `dist/` artifacts; v0.9.1 final evidence reports build/desktop build/lifecycle passing at this commit.

## Existing Model Manager implementation

- **UI location:** embedded `<details className="model-manager" data-testid="model-manager">` inside `src/components/LeftPanel.tsx` (narrow Depth workspace side panel).
- **Ownership:** `LeftPanel` owns `modelDownload`, `modelError`, `confirmDeleteId`, `downloadAbortRef`; cleanup effect calls `downloadAbortRef.current?.abort()` on unmount. `installModel` downloads files sequentially through `downloadModelFile`, then completes through `completeModelInstall`; delete uses `deleteModelFileSet`.
- **Open state:** `src/App.tsx` has `modelManagerOpen` state and passes it to `LeftPanel` (`open={Boolean(modelManagerOpen)}`); `FirstRunDialog`'s `Continue & open Model Manager` calls `dismissFirstRun(true)` which sets `modelManagerOpen=true`.
- **Catalogue/source of truth:** `src/models/registry.ts` (`DEPTH_MODELS`, `INTEGRATED_MODELS`, `DOWNLOADABLE_MODEL_IDS`, `SEETHROUGH_MODEL_REGISTRY`):
  - Integrated downloadable: `da2-vits-fp16` (49,642,442 B), `da2-vits-quant` (27,084,785 B), `da3-small-onnx` (2 files, 104,702,464 + 640,691 B).
  - Unavailable/excluded depth candidates: `da3-mono-large-onnx`, `seethrough-marigold-depth`, `marigold-v2`, `apple-depth-pro-2`.
  - Six See-through worker/code provenance components with explicit manual-only/no-automatic-download policy and inherited weight restrictions.
- **Manager policy:** `src/models/modelManager.ts` provides disk requirement + 32 MB headroom, byte formatting, install-state classification, preflight (excluded/unavailable/browser-only/offline/insufficient-disk).
- **Host bridge:** `src/nativeHost.ts` exposes `getHostEnvironment`, `downloadModelFile` (progress/cancel via `modelCancel`), `completeModelInstall`, `deleteModelFileSet`, plus `HostEnvironmentInfo.modelsRoot/freeDiskBytes`.
- **Native cache:** `desktop/FabPoser.Desktop/ModelCacheManager.cs` (embedded pinned `model-catalog.json`, HTTPS host allowlist, partial `.part.meta` prefix SHA-256 verification, strict `Content-Range`, transient HTTP partial retention, mutation-gate coordination, pinned-catalog delete validation, verify-on-complete); `MainWindow.xaml.cs` handles `modelDownload`/`modelCancel`/`modelComplete`/`modelDelete`, active download map, UI-thread progress dispatch.
- **Baseline tests/evidence:** `v091-model-cache-tests.json` **18/18**; `v091-live-desktop-model-download.json` **10/10** real desktop network download/cancel/restart/Range resume/corrupt-sidecar/delete; `v091-desktop-first-run.json` **13/13** includes old Model Manager delete flow. These will be preserved and extended, not overwritten.

## Existing FigCraft design source inventory (read-only archive inspection)

`design/FabPoser.figcraft` is a zip containing `document.json` and `thumbnail.png`; 9 pages and 24 top-level frames were observed:

| Page | Top-level frames |
|---|---|
| 01 · Workspaces | `fabposer-workspace`, `fabposer-empty`, `fabposer-light`, `fabposer-camera-orbit` |
| 02 · Detail, states & tokens | `fabposer-depth-inspector`, `fabposer-parallax-controls`, `fabposer-export-flow`, `fabposer-states-tokens` |
| 03 · v0.3 Depth, Freeze & Export | `v03-freeze-and-model-manager`, `v03-export-workflow` |
| 04 · v0.4 Mask, Depth, Layers & OpenRaster | `v04-mask-editor`, `v04-depth-editor`, `v04-layers-ora` |
| 05 · v0.5 Branding, Settings & Themes | `v05-settings-themes`, `v05-about-credits` |
| 06 · v0.5 Stereo, ORA & Evaluation | `v05-stereo-parallax`, `v05-ora-nested-groups` |
| 07 · v0.5.1 Hierarchical Layers | `v051-layer-tree-hierarchy`, `v051-layer-tree-states` |
| 08 · v0.6 See-through Anime Reconstruction | `v06-anime-reconstruction`, `v06-reconstruction-imported` |
| 09 · v0.6.1 Per-layer Editing & Private Compute | `v061-layer-alpha-editor`, `v061-layer-depth-editor`, `v061-private-worker-paired` |

No Model Library page exists. `docs/design/DEVELOPER-HANDOFF.md` header still says 2 pages/8 frames, which is stale relative to the actual 9 pages/24 frames.

**FigCraft access limitation:** `tools.figcraft.open_file` rejects the repository path because the configured automation root permits reads/writes only under `<user>\I-Total-Transfer-FigCraft`. Under the repository rule against bypassing automation roots, the actual editable `design/FabPoser.figcraft` cannot be updated with the connected FigCraft tool in this environment. This limitation will be reported honestly; handoff/design documentation will describe the required Model Library frames and status.

## Existing release blockers and deferred issues inherited from v0.9.1

- Production Authenticode signing credentials/publisher identity/SmartScreen reputation remain pending; current artifacts are explicitly unsigned development builds (`productionReady:false`).
- Disposable clean-VM/Windows 11/missing-WebView2-runtime execution pending.
- Second authorized PC and production remote TLS/certificate rotation pending.
- Independent human artist panel pending; v091 blind package is ready under ignored output.
- NVIDIA/CUDA/Linux/Docker/BF16 and vendor certification pending/not tested.
- Literal constrained-VHD disk-full and electrical power-loss tests pending.
- Deferred Medium/product limits recorded in `v091-independent-reviews.md`: unsaved-work autosave/close dirty guard and browser download/save semantics; concurrent native TLS response-memory accounting and Windows ACL enforcement; online/offline installer builds share one staging directory and cannot be safely built concurrently; FigCraft repo source inaccessible.

## v0.9.2 scope derived from baseline

Implement a dedicated full-screen Model Library (Overview, Available Models, Installed Models, Research & Unavailable, Storage & Paths; search/filters; details; copy paths; persistent background download manager; delete/integrity verification; responsive/accessible light/dark), extend native host model/storage APIs and path/ACL hardening, add project autosave/recovery/dirty-close protection, centralize native TLS aggregate memory accounting, fix browser save confirmation semantics, isolate online/offline installer staging with manifest-bound release verification, bump to 0.9.2, add tests/evidence/independent reviews, and keep external release gates explicitly pending.
