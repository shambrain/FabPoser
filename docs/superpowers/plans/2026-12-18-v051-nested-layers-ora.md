# FabPoser v0.5.1 Nested Layers & OpenRaster Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a real hierarchical layer editor with correct isolated group opacity compositing, schema v4 persistence/migration, and verified interactive Krita OpenRaster round-tripping.

**Architecture:** Keep `LayerScene` (`layers` bottom→top plus `groups` with `parentId`) as the single persisted model. Put every hierarchy mutation behind one pure, validated function in `src/lib/layerHierarchy.ts`; add `opacity` to groups and isolated-stack traversal to the compositor and ORA writer; extend the existing unified scene-command history for multi-selection; build a keyboard-accessible, drag/drop hierarchical `LayersPanel` on top of the canonical mutations.

**Tech Stack:** React 19, strict TypeScript, Vite 8, Three.js, Vitest, Playwright-core E2E, Python/Pillow independent ORA validator, Krita 5.3.2.1, .NET/WPF WebView2 desktop host, FigCraft.

**Spec:** `AGENTS.md`, task brief (v0.5.1 nested layers/ORA), `docs/PRODUCT-SPEC.md`, `docs/TIEFLING-ADAPTATION.md`, `docs/IMPLEMENTATION-ROADMAP.md`.

## Global Constraints

- Source image bytes/SHA never change; untouched default scene returns the source RGBA by reference (exact front).
- Group opacity is finite and normalized `0..1`; group compositing is isolated: render children to a transparent group target, apply group opacity once, composite onto parent; nested isolated groups visible/hidden cascade; locked/source rules respected.
- Every hierarchy mutation is validated before commit: no self/ancestor/descendant cycles, no invalid parents, locked layers/groups/source cannot be moved/deleted/edited, sibling order preserved, empty selection/group failure leaves the scene untouched and creates no empty group.
- One canonical mutation function serves drag/drop, context menus and keyboard shortcuts; no `npm install` of new dependencies.
- Preserve v1/v2/v3 project readability; introduce schema v4 for group opacity + selected node IDs; malformed saved group opacity is rejected in strict load and normalized in tolerant sanitize.
- ORA 0.0.6 writer maps nested groups, names, visibility, stack opacity, child order, layer opacity/offsets/locks; non-contiguous fallback stays flat; `.fposer` remains authoritative.
- Do not overwrite historical `docs/evidence/v05-*` success evidence; write new `docs/evidence/v051-*` evidence.
- Do not push; no remote; preserve ignored/untracked user artwork.

## Review Focus

- Malformed persisted values: non-finite/negative/>1 group opacity, invalid group parent IDs, cycles, duplicate IDs — strict load rejects or tolerant sanitize normalizes without crashing or corrupting the scene hash migration for v3.
- Invalid hierarchy operations: grouping non-contiguous/cross-parent/locked selections, moving a group into its own descendant, dropping outside root, deleting a group containing source/locked layers — result must be an unchanged scene and one clear error, never a dangling group or empty group.
- Group opacity/compositing: overlapping partially transparent children inside an opacity < 1 isolated group must not double-apply opacity; nested groups apply each opacity once; hidden ancestor hides everything; depth output remains bounded.
- ORA round-trip: group opacity/isolation and nested visibility emitted in `stack.xml`; independent validator and Krita GUI reconstruct the same composite; non-contiguous and control-character fixtures still pass.
- UI interaction integrity: one drop/reorder/group/ungroup/rename/delete/opacity/visibility/lock is one undo step; cancelled drag leaves state untouched; multi-selection survives reparenting; deep trees/narrow windows at 100/125/150% scaling remain usable without losing selected layer/inspector sync.

---

### Task 1: Model, schema v4, selection state, canonical hierarchy mutations

**Files:**
- Modify: `src/state/editing.ts`, `src/state/project.ts`, `src/state/editorReducer.ts`, `src/App.tsx`
- Create: `src/lib/layerHierarchy.ts`
- Tests: `src/lib/layerHierarchy.test.ts`, extend `src/state/editing.test.ts`, `src/state/editorReducer.test.ts`

- [ ] Add failing tests for group opacity sanitize/serialize (finite clamp tolerant, strict reject malformed), v4 serialize/parse, v3 legacy hash migration, v1/v2 readability, `selectedNodeIds` round-trip and reducer history restore.
- [ ] Add failing tests for canonical mutations: new group/subgroup, group selection preserving order/rejecting non-contiguous/cross-parent/locked/source/empty, ungroup, reparent into/inside/before/after/root, cycle/invalid-parent rejection, delete locked/source, duplicate group, rename/visibility/lock/opacity validation, reorder up/down, deterministic flattened tree rows.
- [ ] Implement `SceneGroup.opacity`, `sanitizeScene`/`serializeScene`/legacy v3 serialization, schema v4 parsing with `selectedNodeIds`, and `applyHierarchyMutation` plus tree helpers in `src/lib/layerHierarchy.ts`.
- [ ] Extend reducer/state with `selectedNodeIds`, `SELECT_NODES`, scene command selection before/after IDs, PROJECT_LOADED restoration; keep `SELECT_LAYER`/`selectedLayerId` compatibility.
- [ ] Run `npx vitest run src/lib/layerHierarchy.test.ts src/state/editing.test.ts src/state/editorReducer.test.ts`; pass; commit.

### Task 2: Isolated group compositor with group opacity

**Files:**
- Modify: `src/lib/compositor.ts`
- Tests: `src/lib/compositor.test.ts`

- [ ] Add failing tests: isolated group opacity applied once over overlapping children vs naive per-child multiplication; nested isolated group opacity; hidden parent/child cascade; group opacity 0/normal; non-contiguous flat fallback compatibility; depth bounded.
- [ ] Implement tree recursion: render group children bottom→top to transparent group buffer, apply group opacity once on composite to parent, nested groups recursively; keep untouched default exact-front fast path and unknown asset skip.
- [ ] Run compositor tests and full `npm test`; commit.

### Task 3: ORA writer group opacity/isolation + validator fixtures

**Files:**
- Modify: `src/lib/openRaster.ts`, `src/lib/openRaster.test.ts`, `scripts/validate-ora.py` (if needed)
- Renew fixtures generated under ignored `tests/e2e-output/ora-conformance/`

- [ ] Add failing unit test asserting group stacks emit normalized `opacity`/`isolation="isolate"`, nested order/hide, merged equality, flatten fallback consistency, malformed group opacity sanitized.
- [ ] Implement group stack opacity attribute and flatten fallback chain handling; update existing expected stack XML assertions.
- [ ] Add group-opacity/nested-group-opacity fixture(s) and verify with `FABPOSER_WRITE_ORA_FIXTURES=1` + `python scripts/validate-ora.py ...` (all PASS, composite max diff ≤ tolerance), write `docs/evidence/v051-ora-independent-validation.json`.
- [ ] Run ORA tests + validator; commit.

### Task 4: Hierarchical LayersPanel UI, accessibility, drag/drop, undo integration

**Files:**
- Modify: `src/components/LayersPanel.tsx`, `src/styles.css`, `src/App.tsx`, `scripts/e2e.mjs`
- Tests: add E2E v0.5.1 hierarchy checks/evidence `docs/evidence/v051-*` without overwriting v05 evidence

- [ ] Build hierarchical rows from `flattenTreeNodes` with indentation, expand/collapse per group + expand/collapse all, thumbnails, visibility, locks, group icons, selected states, long-name handling, search filter, inline rename, right-click context menu, multi-select (Ctrl/Cmd/Shift).
- [ ] Wire toolbar/keyboard/context/drag-drop all through `applyHierarchyMutation` + one `SET_SCENE` (one history action per drop); HTML5 drag/drop target rows/root with clear before/after/inside indicators, invalid drop toast/no change, auto-scroll; keyboard Arrow navigation, Alt+Arrow reorder, Ctrl+G group, Ctrl+Shift+G ungroup, F2 rename, Delete.
- [ ] Add group opacity control (range/number, canonical `set-opacity`, undoable), isolation note, selected layer/group inspector sync; preserve legacy test IDs/buttons/behavior.
- [ ] Add CSS for tree rows/indent/drop lines/context menu/search/narrow layout.
- [ ] Run typecheck/unit/build; add E2E checks for nested groups, subgroup, group selected, move into/out, duplicate group, rename, delete+undo, drag/drop before/after/inside/root + cancelled drag + cycle rejection, multi-select, group opacity + nested opacity + composite pixel comparison, keyboard ops, undo/redo, schema v4 save/reopen + v3 migration, 100/125/150% scaling, desktop launch; run E2E and commit.

### Task 5: Independent interop, FigCraft, documentation, review

**Files:**
- Modify: `design/FabPoser.figcraft` (via FigCraft MCP), `docs/design/DEVELOPER-HANDOFF.md`, `docs/PRODUCT-SPEC.md`, `docs/IMPLEMENTATION-ROADMAP.md`, `docs/RESEARCH.md`, `docs/EXECUTION-STATE.md`, `docs/MASTER-EXECUTION-DIRECTIVE.md`, `THIRD-PARTY-NOTICES.md`, `README.md`, `scripts/e2e.mjs` evidence naming
- Create: `docs/evidence/v051-group-hierarchy.md`, `docs/evidence/v051-ora-interoperability.md`, `docs/evidence/v051-compositor-validation.json`, `docs/evidence/v051-krita/*`, `docs/evidence/v051-gimp/*`, independent review report

- [ ] Update FigCraft editable Layers states (nested groups, subgroup, drag insertion, group opacity, visibility/lock, empty group, collapsed/expanded, multi-selection, context menu, keyboard) and handoff docs; export reviewed screenshots.
- [ ] Perform mandatory interactive Krita 5.3.2.1 GUI validation with screenshots/hashes/version/pixel comparison under `docs/evidence/v051-krita/`; reopen/export new ORA, reopen in FabPoser compare hierarchy/composite; record GIMP 3 exact absent blocker under `docs/evidence/v051-gimp/`.
- [ ] Write ORA capability matrix and v0.6 See-through planning only (worker/hardware/license comparison, no model implementation).
- [ ] Run full verification (`format:check`, `typecheck`, `test`, `build`, `e2e`, `desktop:build`), launch desktop app for complex tree + stereo/camera lock, run independent separate-context review until report returns, fix critical/high findings and rerun affected checks.
- [ ] Commit on feature branch and fast-forward merge into local `main`; do not push.
