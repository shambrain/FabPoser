# FabPoser v0.5.1 hierarchical layers & isolated group opacity evidence (2026-12-19)

## Scope

Branch `feat/v0.5.1-nested-layers-ora` builds a real hierarchical layer editor on the existing
`LayerScene` / `SceneGroup` / unified scene-command history. No second hierarchy or parallel history
was added. Source immutability, exact-front pixel identity, transparency, stereo presentation and
schema v1/v2/v3 project readability are preserved.

## Model, validation and history

- `SceneGroup.opacity` is persisted as a finite normalized `0..1` value (default `1`).
  Tolerant `sanitizeScene` normalizes malformed values; strict project load rejects malformed
  persisted opacity. `selectedNodeIds` persists multi-selection in schema v4; v1/v2/v3 projects
  migrate with default group opacity and default selection; v3 scene-hash verification accepts the
  legacy v3 serialization so older `Group` entries remain readable.
- `src/lib/layerHierarchy.ts` owns the single canonical hierarchy mutation API used by tree buttons,
  drag/drop, right-click menu actions and keyboard shortcuts:
  `applyHierarchyMutation(scene, { kind: 'create-group' | 'group-selection' | 'ungroup' | 'reparent' |
  'reorder' | 'delete' | 'duplicate' | 'rename' | 'set-visibility' | 'set-lock' | 'set-opacity', ... })`.
  It validates before commit: unique ids, existing/invalid parents, no self-parent or ancestor cycle,
  locked/source movement/deletion/edit rules (including locked ancestor groups), cross-parent
  selection, non-contiguous grouping/reordering that would alter the composite, and scene/group limits.
  Any failed operation returns the unchanged input scene and a descriptive error code/message.
- Every successful operation is a single `SET_SCENE` scene command in the existing unified bounded
  history; undo/redo restores hierarchy, order, visibility, lock, opacity and selection before/after.
  Drag cancellation clears drag state without dispatching; one drop = one history entry.
- Unit coverage: `src/lib/layerHierarchy.test.ts` (16 tests: safe ids/names, nested create, group
  selection ordering/contiguity/cross-parent/locks/source, ungroup, reparent inside/before/after/root,
  multi-select preservation, cycle rejection, reorder bounds, duplicate layer/group subtree, rename,
  visibility/lock/opacity malformed-value rejection, delete locked/source protection, malformed input,
  tree flatten/collapse/visibility cascade, non-contiguous detection and sanitize/serialize opacity).
  Reducer/project tests cover v4 round-trip, legacy v3 scene hash migration, multi-selection
  undo/redo and malformed schema data.

## Isolated group compositing

The compositor renders a visible group's children bottom→top into a transparent group buffer, applies
the group's opacity **once** to the completed stack alpha, and composites the buffer onto its parent
(`src/lib/compositor.ts`). Nested groups recurse independently; hidden groups and hidden ancestors
contribute nothing; group opacity 0 contributes nothing; depth output is composited with the same
alpha weights and remains bounded `0..255`. The untouched default single-source scene still returns
the original `sourceRgba` by reference (`isDefault: true`), preserving exact-front pixel identity.

Measured evidence is in `docs/evidence/v051-compositor-validation.json`:

- Hidden source, two overlapping layers at opacity 0.5 each inside an inner group 0.5 and outer group
  0.8: isolated alpha = `(1 - (1 - 0.5)^2) * 0.5 * 0.8 = 0.3` (merged alpha 77/255; naive per-child
  multiplication would be 0.36), validator reconstruction max channel diff **0** over 16 pixels.
- App-exported nested group ORA (`tests/e2e-output/v051-hierarchy-export.ora`, SHA-256
  `ea370ab822e53f1136c72a28d4b97e310a55cd66c291259469667b667066626d` after the review nested-stack indentation cleanup; the Krita/GIMP GUI evidence consumed
the pre-cleanup byte snapshot `b3197fa4b6c6ff2741af6cc6d5bde8b392475159a3acb10d5ef2b90caab358c6` with identical layers/attributes and only whitespace indentation differing) preserves group opacity
  attributes and passes the independent validator.
- Krita GUI round-trip vs FabPoser recomposed composite: max channel diff 1, 0 pixels over tolerance
  2 on 262,144 pixels, identical non-zero alpha pixel count 96,500.

## UI delivered

`src/components/LayersPanel.tsx` (`data-testid="layers-panel"`, `layer-tree`) implements:

- Indented hierarchical rows with per-group expand/collapse arrows + `aria-expanded`, Expand all /
  Collapse all, group icon/ID badge, per-layer source thumbnail, visibility eye, lock, opacity badge,
  selected/multi/hidden/dragged classes, long-name ellipsis with title.
- Search/filter matching names or ids plus ancestors; individual and all expand/collapse; tree
  role/treeitem, `aria-multiselectable`, `tabIndex=0`, visible focus ring.
- Click select, Ctrl/Cmd-click toggle, Shift-click range multi-selection; selected-node ids stay
  synchronized with the inspector and canonical mutations.
- Inline rename (F2 / double-click / context menu), right-click context menu (New subgroup, Group
  selected, Ungroup, Move up/down, Move out of group, Duplicate, Rename, Delete), toolbar New group,
  New subgroup, Move up/down, Duplicate, Delete, Group, Ungroup, Move into group selector + Move out
  of group. Group inspector has name, visibility/lock buttons, opacity slider, isolation note and id /
  parent metadata; layer inspector keeps existing transform/depth/name/opacity controls (new
  `layer-opacity-slider` in addition to the legacy opacity toggle button).
- Real HTML5 drag/drop for layers and groups: before/after/inside targets with clear `drop-before`
  (inset top line), `drop-after` (inset bottom line) and `drop-inside` (dashed outline) indicators,
  root drop zone and empty-tree drop, edge auto-scroll, drag ghost class, cancelled drag cleanup.
  Invalid drops (e.g., group into its own descendant) are rejected before commit with a toast and
  no scene/history change.
- Keyboard on the tree: ArrowUp/Down/Home/End navigation, ArrowRight/Left expand/enter/collapse/
  parent, Alt+ArrowUp/Down reorder, Ctrl/Cmd+G group, Ctrl/Cmd+Shift+G ungroup, F2 rename, Delete
  delete, Escape cancels inline rename. App global shortcuts are untouched.

### Layout scaling checks

E2E measures the complex reopened tree at 1440×900 (100%), 1536×864 (125%) and 1280×720 (150%):
no horizontal document overflow, visible panel/search/tree, and `tree.scrollWidth <= clientWidth + 2`.
Evidence: `docs/evidence/v051-01-nested-layers.png`, `docs/evidence/v051-e2e-evidence.json`.

## E2E (new v0.5.1 section, 24 new checks in a 134/134 run)

`npm run e2e` against the built app on Chrome 159 / AMD RX 6700 XT / WebGPU DA2 FP16 passed
**134/134** checks. Historical `docs/evidence/v03/v04/v05-*` evidence files were preserved; the new
run writes v0.5.1-prefixed evidence under `docs/evidence/v051-*` (and ignored `tests/e2e-output/`).
The v0.5.1 section verifies: duplicate + multi-select grouping/indent depths; new subgroup;
move into nested group; group opacity slider 50%/80% display; real DragEvent inside/before/after/root
with indicators; one drop = one undo/redo; invalid cycle rejection + toast + unchanged scene;
cancelled drag; context New subgroup, inline rename, duplicate group subtree, delete + undo;
keyboard reorder/group/ungroup; move out of group + undo; search filter with ancestors, individual
collapse, collapse all/expand all; locked ancestor disables child transform edits; nested ORA export → independent validator PASS; schema v4 save
(three groups, opacities 0.8/0.5, selectedNodeIds) + reopen restores names/opacity/depth; 100/125/150%
layout; camera lock/unlock round-trip preserves nested hierarchy.

## Known limitations / honesty

- Empty groups are valid in FabPoser and visible in the tree, but OpenRaster 0.0.6 stacks must be
  non-empty, so the ORA writer omits empty groups from `stack.xml` (they remain in `.fposer`).
- Group isolation is implemented for all groups as standard isolated source-over stacks; pass-through
  groups, blend modes beyond `svg:src-over`, and ORA/PSD layer masks/transforms as native structures
  are not implemented or advertised.
- Manual interactive Krita and GIMP validation evidence is recorded separately in
  `docs/evidence/v051-krita/` and `docs/evidence/v051-gimp/`.

## Actual Windows desktop host validation (WebView2)

`FabPoser.Desktop` Release build (`npm run desktop:build`: 0 warnings, 0 errors) was launched from
`desktop/FabPoser.Desktop/bin/Release/net10.0-windows/FabPoser.Desktop.exe` with the built `dist/`.
`scripts/desktop-v051-test.mjs` connected to the real WebView2 process over a temporary local
DevTools port and exercised the live desktop window (not a browser substitute):

1. Native host bridge present; `tests/e2e-output/v051-hierarchy-saved.fposer` reopened the complex
   nested hierarchy: `Group 1` (depth 0, 80%), `Lighting FX` (depth 1, 50%), `Face cutout copy copy`
   (depth 2), empty `Group 2` subgroup (depth 2), `Face cutout`/`Face cutout copy` (depth 1), and
   locked `Original composite`.
2. Multi-select two adjacent layers → Group → undo removed the new group via unified history.
3. Group 1 opacity slider changed to 65% and reflected in tree/inspector.
4. Camera/Viewport mode: Lock View toggled locked/unlocked; switching back to Layers preserved the
   nested tree and 65% group opacity.
5. Reopened the stereo project: stereo controls present/enabled (`Anaglyph` mode, 0.125 strength,
   FSBS etc.), Export dialog mode controls enabled before lock; after Lock View, stereo mode controls
   became disabled and the dialog disclosed the locked state.
6. **6/6 desktop checks passed** (`docs/evidence/v051-desktop-validation.json`), screenshots
   `v051-desktop-hierarchy.png`, `v051-desktop-camera-locked.png`, `v051-desktop-stereo-locked.png`,
   host startup screenshot `v051-desktop-app.png`, log `v051-desktop-log.txt` and interactive log
   `v051-desktop-interactive-log.txt`.

