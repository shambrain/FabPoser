# FabPoser v0.6.0 See-through Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or subagent-driven-development. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Ship the largest safely verifiable See-through integration foundation on this unsupported-GPU workstation: pinned upstream/model provenance and licenses, isolated worker protocol + private-compute safety contracts, a native normalized-output importer into editable FabPoser scenes, an Anime Reconstruction review UI, and honest evidence that real inference is blocked by missing compatible hardware/runtime.

**Architecture:** Reuse FabPoser's existing `LayerScene`/unified `SET_SCENE` history and project schema v4. Extend `SceneLayer` compatibly with optional derived raster RGBA, layer depth, and See-through provenance/meta, rendered by the existing compositor and ORA writer. Python worker/normalizer scripts under `worker/seethrough/` own upstream invocation, preflight, staging, manifest validation, and cleanup; TypeScript modules define/validate the versioned worker protocol, normalized package contract, backend security checks, and scene import. `ReconstructionPanel` exposes honest unavailable-backend status, private-compute configuration/confirmation, local package review, selectable layer import, before/after preview and undoable acceptance.

**Tech Stack:** React 19 + strict TypeScript + Vite 8, Vitest, Playwright E2E, Python 3.11/3.15 stdlib worker tests (optional torch/upstream runtime for real GPU hosts), existing Pillow ORA validator, .NET 10 WinUI/WPF WebView2 host, FigCraft.

**Spec:** User v0.6.0 brief and `docs/SEE-THROUGH-INTEGRATION.md` (created by this plan), `AGENTS.md`.

## Global Constraints

- No supported inference host verified on this machine: do not install Torch/CUDA/ROCm/drivers, do not fabricate inference results, do not claim real See-through inference worked.
- Upstream pin `shitagaki-lab/see-through@fc4440db7c076518e313f378e28b1504e9886a95`; model repos pinned at HF revisions in `docs/evidence/v06-model-manifest.json`; no weights bundled or auto-downloaded; never commit artwork/weights/private outputs.
- Preserve source immutability, exact-front pixel identity, schema v4 compatibility, v1/v2/v3 migration, nested groups/group opacity, stereo, ORA, desktop host.
- No default network upload, no cloud fallback; private compute requires explicit endpoint, auth pairing, TLS/system trust, per-job confirmation, bounded assets and cleanup.
- All generated/imported layers carry `ai-inferred` provenance and stay distinguishable from source-faithful pixels.

## Review Focus

- Normalized package tampering: path traversal, absolute paths, duplicate tags/ids, wrong dimensions, corrupt/oversized PNGs, invalid depth/alpha, mismatched source hash/dims, partial output — importer must reject before any scene mutation.
- Project persistence/hash: optional derived RGBA/depth assets must round-trip, validate sizes, reject corruption, preserve old v4 projects without new fields, and keep undo/redo/history byte accounting bounded.
- Rendering/export: derived semantic layers must composite with existing group opacity/visibility/order and export through ORA/PNG; untouched original source must remain byte-identical and exact-front default unchanged.
- Worker/private-compute security: request validation, path confinement, explicit confirmation, token/endpoint validation, stale job rejection, cancellation, cleanup on failure; no arbitrary shell strings/network fallback.
- Honesty: UI/docs/evidence must clearly distinguish blocked inference from fixture-based protocol/importer tests; GIMP/Krita/v0.5.1 regressions remain untouched.

---

### Task 1: Provenance, license audit and integration contract

**Files:** `docs/third-party/see-through/*`, `docs/evidence/v06-model-manifest.json`, `docs/SEE-THROUGH-INTEGRATION.md`, `docs/evidence/v06-backend-preflight.md`, `docs/evidence/v06-inference-results.json`, `docs/evidence/v06-performance.json`, `THIRD-PARTY-NOTICES.md`, `src/models/seeThrough.ts`, `src/models/seeThrough.test.ts`, `src/models/registry.ts`, `src/models/registry.test.ts`.

- [x] Pin upstream commit + HF revisions; capture LICENSE/NOTICE texts and weight LFS SHA-256/size in manifest.
- [x] Add TS constants for pinned revisions/components/license terms + real upstream output tags; keep legacy boundary tests compatible.
- [x] Record real environment preflight and blocked inference evidence.

### Task 2: Derived semantic layer model + compositor/ORA + schema v4 persistence

**Files:** `src/state/editing.ts`, `src/state/project.ts`, `src/lib/compositor.ts`, `src/lib/openRaster.ts`, tests in `src/state/editing.test.ts`, `src/lib/compositor.test.ts`, `src/lib/openRaster.test.ts`, `src/lib/layerHierarchy.ts`.

- [x] Add failing tests for optional `derivedRgba`/`layerDepth`/`seeThrough` layer metadata: clone, sanitize strict validation, serialize/scene hash, project round-trip, malformed length reject, old v4 scene without fields still valid.
- [x] Add failing compositor/ORA tests: derived layers replace source pixels where present, respect order/opacity/groups/mask/depth, source layer exact-front unchanged, ORA layer PNG uses derived pixels.
- [x] Implement fields in model/sanitize/serialize/clone/hierarchy flatten; compositor and ORA render derived pixels; history bytes include derived/depth arrays.
- [x] Run targeted + full tests.

### Task 3: Worker protocol, private compute contract & isolated Python worker

**Files:** `src/models/seeThroughProtocol.ts`, `src/models/seeThroughProtocol.test.ts`, `worker/seethrough/worker.py`, `worker/seethrough/package_normalizer.py`, `worker/seethrough/test_worker.py`, maybe `worker/seethrough/README.md`.

- [x] Add failing TS tests for versioned request/result validation, progress events with job id/stage, score/state guards, endpoint/confirmation safety, path safety, token/pairing validation, stale result rejection.
- [x] Add failing Python tests for preflight, request validation, path confinement, hashing, cleanup, cancellation, normalized manifest generation from synthetic upstream-layout fixture (explicitly fixture-only, no model inference).
- [x] Implement protocol + Python worker core: pinned upstream invocation argv (no shell), isolated env/model_dir/job dir, staged outputs, cleanup, package normalization from upstream raw/psd contract; mark real model execution unavailable without runtime/weights.
- [x] Run `python -m pytest worker/seethrough/test_worker.py` or `unittest`, plus vitest; no network in tests.

### Task 4: Normalized package importer + persistence/reopen

**Files:** `src/models/seeThroughPackage.ts`, `src/models/seeThroughPackage.test.ts`, `src/models/seeThrough.ts`, `src/state/editorReducer.ts`, `src/App.tsx`.

- [x] Add failing tests: manifest schema/path validation, duplicate tags, dimension/source hash checks, PNG decode, layer order/group/provenance, selective import, rollback on failure, undo/redo one scene command, v4 save/reopen with derived assets, exact source unchanged.
- [x] Implement package types/validator/decoder `buildSeeThroughSceneFromPackage` using existing hierarchy/group conventions; import root group `seethrough-reconstruction` + semantic layers with derivedRgba/layerDepth/seethrough metadata; reject bad packages unchanged.
- [x] Add fixture generator for synthetic See-through package (generated, not private art); test import + export/reopen.
- [x] Run targeted tests.

### Task 5: Anime Reconstruction UI mode + docs/FigCraft/evidence

**Files:** `src/components/ReconstructionPanel.tsx`, `src/styles.css`, `src/App.tsx`, `scripts/e2e.mjs`, `docs/*`, `design/FabPoser.figcraft`, `docs/design/*`, `docs/evidence/v06-*`.

- [x] Build panel: honest preflight/blocked local backend, private compute endpoint/token/confirmation form with validation, package directory input, before/after preview, semantic layer review list, select/rename? Acceptance/import selected/reject, progress/error/cancel state; integrate mode tab key 5 and EditorCanvas preview.
- [x] E2E new v0.6 section using generated normalized package fixture: switch mode, load package, verify preview/layer list, reject retains scene, import selected creates group + derived layers, undo/redo, save/reopen, ORA export includes derived layers, source hash unchanged, 100/125/150% layout, desktop build/host validation.
- [x] Update FigCraft page 08 with reconstruction workflow frames/exports; update all required docs/evidence files with exact verified/unverified claims.
- [x] Final verification: format:check, typecheck, test, build, e2e, desktop:build, desktop host; independent review from separate context and fix critical/high; fast-forward merge into local main; do not push.

## Outcome (2026-12-20)

- Tasks 1-5 foundation implemented and verified; real inference/evaluation explicitly blocked on this host.
- Two independent separate-context reviews completed and findings applied (code/security + licensing/honesty); disposition in `docs/evidence/v06-review.md`.
- Observed tests after review fixes: unit 23 files / **185 tests**; Python worker **12/12**; format:check/typecheck/build pass; E2E **152/152**; desktop:build pass + real host checks **7/7**.
- Evidence: `docs/SEE-THROUGH-INTEGRATION.md`, `docs/evidence/v06-*`, `docs/design/v06-*.png`, `design/FabPoser.figcraft` page 08.
- Schema stays v4 per the v0.6 requirement; older v0.5.3 readers report HASH_MISMATCH on derived projects (use v0.6.0+). Feature branch commit is fast-forwarded into local `main` as the final release step (no remote configured, nothing pushed).
