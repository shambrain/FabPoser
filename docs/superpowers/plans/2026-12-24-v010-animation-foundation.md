# FabPoser v0.10 Animation Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an isolated, additive animation foundation to the existing v0.9.2 local-first 2.5D editor: semantic scene graph/schema extension, deterministic object extraction/background repair, object-specific rigs, animation evaluator/recording, bounded turntable capture, research/corpus evidence, and an experimental Animation workspace without changing default editor behavior.

**Architecture:** New pure TypeScript modules under `src/animation/` own the canonical animation scene graph, extraction, rig templates, evaluation and turntable pose math. A separate React route (`?workspace=animation`) renders the experimental workspace. The existing v5 binary container gains one optional, hash-verified `animation` manifest field and content-addressed derived assets; projects without the field round-trip and render exactly as before. Existing source/depth/scene/export/model/native paths remain untouched in behavior.

**Tech Stack:** React 19 + strict TypeScript, Vite 8, Vitest, Playwright-core, Three.js existing `ViewportEngine`, Python 3.15 + Pillow/numpy only for offline corpus experiments.

**Spec:** The approved user brief `FABPOSER v0.10 — ANIMATION FOUNDATION, SEMANTIC SCENE GRAPH & RESEARCH VALIDATION.md` plus `AGENTS.md`, `docs/PRODUCT-SPEC.md`, and existing v0.9.2 evidence.

## Global Constraints

- Preserve source bytes/hash and exact front pixels; never mutate source artwork or existing project assets.
- Keep schema v5 compatible: `animation` is optional; no migration of existing projects; corrupt/newer inputs fail closed.
- Keep default editor behavior and layout unchanged; animation entry is isolated at `?workspace=animation`.
- No private FposerLabs artwork, model weights, credentials or large generated outputs committed.
- FigCraft cannot access `design/FabPoser.figcraft` (automation root is `C:\Users\Administrator\I-Total-Transfer-FigCraft`); do not bypass it; document exact authorization requirement.
- Every new module gets focused unit tests; observed RED before implementation; run typecheck, format check, full unit suite, build and E2E after changes.
- Bounded buffers/jobs: cap source work at existing 32 MP limits for projects; animation UI rejects oversized inputs clearly; no unbounded loops/allocations.

## Review Focus

- Corrupt or adversarial scene/persistence input (duplicate IDs, cycles, dangling asset refs, NaN transforms, mismatched hashes, oversized arrays) must fail safely rather than half-loading.
- Existing v5 projects and default editor workflow must remain byte/behavior compatible after adding optional animation persistence.
- Color keying must never mutate the source or automatically remove similarly colored objects; existing alpha must be preserved.
- Large missing regions must remain explicitly unresolved rather than silently stretched; low-confidence extraction must be visibly marked.
- Recording/playback and turntable capture must stay deterministic and clean up renderer/worker/object-URL resources.

---

### Task 1: Canonical animation scene graph and schema extension

**Files:** Create `src/animation/sceneGraph.ts`, `src/animation/sceneGraph.test.ts`, `src/animation/persistence.ts`, `src/animation/persistence.test.ts`; modify `src/state/projectBinary.ts`, `src/state/editorReducer.ts`, `src/App.tsx`, `src/state/projectBinary.*.test.ts`.

**Interfaces:** `AnimationScene`, `ObjectNode`, `Rig`, `RigMesh`, `AnimationClip`, `AnimationTrack`, `Keyframe`; `sanitizeAnimationScene`, `validateAnimationScene`, scene mutation helpers; `AnimationBundle`, `sanitizeAnimationBundle`; v5 manifest optional `animation` read/write with hash verification.

- [ ] Write failing tests for stable IDs, invalid refs/cycles, transform/pivot sanitization, node ops (rename/move/rotate/scale/pivot/visibility/lock/duplicate/reorder/attach/detach/delete-derived), corrupt input, and v5 round-trip with/without animation.
- [ ] Implement canonical scene model + strict/non-strict sanitizer + operations.
- [ ] Extend binary v5 container additively and preserve optional animation in editor state on open/save.
- [ ] Run targeted tests and existing project persistence tests.

### Task 2: Semantic object extraction, color key and hidden-region reconstruction

**Files:** Create `src/animation/semanticExtraction.ts`, `src/animation/semanticExtraction.test.ts`.

**Interfaces:** `analyzeSourceBackground`, `applyColorKey`, `extractObjects`, `runSemanticExtraction`, `refineMask`, `detectExposedHoles`, `reconstructExposedRegions`, `buildSceneFromExtraction`.

- [ ] Write failing tests for alpha preservation, explicit color-key tolerance/softness/spill, key safety warnings, connected components, point/box/text prompts, classification/confidence/names, depth assignment, overlap analysis, mask refinement, bounded hole reconstruction (unresolved large holes), and approved scene generation.
- [ ] Implement deterministic bounded pipeline with truthful provenance/confidence and low-confidence correction suggestions.
- [ ] Run targeted tests.

### Task 3: Rig templates, rig validation, deterministic evaluator and recording

**Files:** Create `src/animation/rigTemplates.ts`, `src/animation/rigTemplates.test.ts`, `src/animation/evaluator.ts`, `src/animation/evaluator.test.ts`, `src/animation/recording.ts`, `src/animation/recording.test.ts`.

**Interfaces:** `RIG_TEMPLATES`, `createRigForNode`, `validateRig`, `selectRigTemplateForCategory`; `evaluateAnimation`, `evaluateAtFrame`, linear/step/cubic-bezier interpolation, `createEmptyClip`, `addTextTrack/keyframes`; `beginRecording`, `recordNodeTransformAt`, `finalizeRecording`.

- [ ] Write failing tests for humanoid/aircraft/prop/creature templates, rigid/hybrid/weighted modes, structural/cycle/weights/constraint validation, non-applicable categories, linear/step/bezier/loop/boolean/bone/mesh/camera evaluation, deterministic frame sampling, record/stop keys and undo-friendly scene transitions.
- [ ] Implement templates, validation, evaluator and recording helpers.
- [ ] Add structural + rendered-motion validation test (Rig-C lesson: compile and motion assertion).
- [ ] Run targeted tests.

### Task 4: Turntable pose math and existing renderer capture helper

**Files:** Create `src/animation/turntable.ts`, `src/animation/turntable.test.ts`.

**Interfaces:** `TURNTABLE_VIEW_COUNTS` 8/16/24/36, deterministic symmetric bounded poses, front pose, `captureTurntablePreview` using isolated `ViewportEngine`, `verifyExactFront`.

- [ ] Write failing tests for 8/16/24/36 unique deterministic poses, bounds, no true-3D mislabeling, front exact pose and source preservation.
- [ ] Implement pure pose math and isolated engine capture helper with cleanup.
- [ ] Run targeted tests.

### Task 5: Isolated Animation workspace UI

**Files:** Create `src/animation/AnimationWorkspace.tsx`, `src/animation/animationWorkspace.css`, `src/animation/renderScene.ts`, `src/main.tsx` route branch, `scripts/animation-e2e.mjs`, package script. Modify only additive persistence/carry-through in existing files.

- [ ] Build workspace: import artwork/depth, open/save `.fposer`, extraction controls (color key, prompt/point/box, proposals, approve, preview), scene hierarchy, selectable canvas, manipulation/attach/detach/duplicate/reorder/delete/undo/redo, object-specific rigs, simple motion record/stop/play/loop/auto-key and advanced timeline disclosure, turntable 8/16/24/36 with front comparison, export frame, FigCraft/ArtCraft capability status.
- [ ] Write Playwright E2E covering full workflow including save/reopen animation clip, exact front check, default editor route unaffected, no page errors.
- [ ] Build, run E2E, inspect screenshots.

### Task 6: FposerLabs corpus manifest, experiments, benchmarks and research docs

**Files:** Create `docs/research/animation-studio-landscape-2026.md`, `docs/research/animation-model-registry.md`, `docs/research/v010-license-provenance-matrix.md`, `docs/research/v010-artcraft-application-inspection.md`, `docs/adr/0004-animation-scene-graph.md`, `docs/research/v010-scene-graph-schema-proposal.md`, `docs/evidence/v010-corpus-manifest.json`, `docs/evidence/v010-benchmark.md` + JSON, `docs/evidence/v010-independent-reviews.md`, `docs/evidence/v010-final-regression.md`; create and run `scripts/animation-corpus-experiment.py`; outputs only under `FposerLabs/AnimationResearch`, `Segmentation`, `LayerReconstruction`, `Rigging`, `Animation`, `Turntable`, `3D`, `Reports`.

- [ ] Generate corpus manifest with dimensions/mode/alpha/hash/categories/experiment suitability; verify source hashes unchanged after experiments.
- [ ] Run extraction/reconstruction/rig/turntable experiments on actual corpus; save contact sheets, structured metrics, failures and source/output hashes under ignored FposerLabs folders.
- [ ] Research official sources/licences/model provenance with retrieval dates and actual execution status; write landscape, registry, licence matrix, ArtCraft inspection and architecture/schema ADR.
- [ ] Create actual FigCraft v0.10 workspace design in authorized root (`I-Total-Transfer-FigCraft`), export review PNGs/handoff; document repository design source access limitation exactly.

### Task 7: Regression, independent review and evidence closeout

- [ ] Run format, typecheck, full unit suite, build, desktop build, existing browser E2E, new animation E2E, corpus benchmark reproducibility.
- [ ] Obtain independent code/research review; fix Critical/Important findings via TDD and record dispositions.
- [ ] Update `docs/EXECUTION-STATE.md`, `docs/ROADMAP.md`, `docs/research/`, `docs/evidence/`, `FposerLabs/Reports/`, README/design handoff/third-party notices as applicable.
- [ ] Verify git diff/worktree/user files preserved; commit on feature branch. Do not merge/push until all gates pass; if gates pass, fast-forward/push only with evidence, otherwise report exact pending gate.
