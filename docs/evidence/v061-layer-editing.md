# v0.6.1 Per-Layer Reconstruction Editing — Evidence

**Date:** 2026-12-20  
**Branch:** `feat/v0.6.1-layer-editing` (base local `main` `3440439` / verified v0.6 feature `7cacf3c`)  
**Status summary:** implemented; automated-test verified; browser E2E verified; real Windows desktop verified.  
**Not claimed:** painting raw RGB pixels of an imported layer image (`derivedRgba` stays immutable); See-through model inference (blocked, no compatible host).

## Implemented model

- `SceneLayer` gains immutable original ownership fields and metadata while remaining schema v4:
  - `rawMask?: Uint8Array | null` (present after first alpha edit; `null` records that the imported layer had no separate mask and its alpha came from image alpha).
  - `rawLayerDepth?: Uint8Array | null` (present after first local-depth edit; `null` records fallback scene depth).
  - `assetRefs` (`LayerAssetRefs`): stable slot ids and SHA-256 hashes for `originalImage`, `originalAlpha`, `originalMask`, `rawDepth`, `editedAlpha`, `editedDepth`, alpha/depth edited flags and per-asset revisions.
- Raw imported layer image (`derivedRgba`) and raw imported depth remain immutable. User edits are separate assets:
  - alpha edits live in `layer.mask` while `rawMask` preserves the original imported mask (or its absence);
  - local depth edits live in `layer.layerDepth` while `rawLayerDepth` preserves raw depth;
  - restore-original commands drop edited ownership refs and restore exact raw state;
  - `ai-inferred` provenance is never reclassified to source-authored after manual correction.
- Coordinate convention documented in `src/state/layerEditing.ts`:
  - **layer-local pixels**: full source-dimension canvas before transform, used by alpha matte (`layer.mask`), raw RGBA (`derivedRgba`) and local depth (`layerDepth`); brush sizes are layer-local pixels.
  - **source/world pixels**: `p_world = R(rotation) · (p_local − center) · scale + center + (x, y)` with `center = (width/2, height/2)`.
  - **rendered viewport pixels**: `computeImageView` source→screen transform, then `worldToLayerLocal` inverse layer transform. Painting refuses non-invertible/non-finite transforms (`|scale| < 1e-4`, NaN/Infinity) rather than guessing bounding boxes.
  - `depthOffset` only shifts scene depth; it is independent of the local depth surface and never affects pixel coordinates.
- Alpha editor (selected layer) reuses soft brush engine: paint/erase, soft preset, size, hardness, opacity, flow, feather, grow, shrink, invert, edge refine, restore original alpha, import grayscale/alpha mask image, export effective layer alpha PNG. `Layer Edit` canvas and inspector explicitly label **LAYER-LOCAL ALPHA — NOT global/source mask**. Global Mask mode remains unchanged.
- Local depth editor: near/far/set/sample/smooth/sharpen/blur/flatten/erase edits, region fill, remap, smooth/sharpen/blur filters, alpha protect, restore raw depth. Bright = near; layer z-offset unchanged; sample tool reports layer-local depth and local coordinates in toast/status bar.
- Visual inspection: composite / alpha / depth previews transformed through the selected layer, raw-vs-edited toggle, selected-layer isolation, edge overlay, original source thumbnail/hash comparison reference, local coordinate/alpha/depth sampling readout, asset ownership/hash inspector.
- Unified history reuses existing `UNDO`/`REDO`:
  - new `layer-patch` command stores bounded 64-px tile before/after patches plus `layerId`, `assetId`, `target`, region, before/after revisions, before/after edited flags and asset refs;
  - `layer-buffer` stores whole-plane buffers only for whole-image filters/import/restore;
  - each stroke is one transaction; Escape cancellation discards uncommitted working buffer with no partial state;
  - history bytes count layer patches/buffers; existing scene history/memory budget remains.
- Save/reopen (schema v4 additive fields):
  - persists `rawMaskBase64`, `rawLayerDepthBase64`, `assetRefs` and edited buffers;
  - load re-verifies original image/alpha/mask/raw-depth hashes and edited alpha/depth hashes; tampering throws `HASH_MISMATCH` / `INVALID_MANIFEST`;
  - strict payload limits include raw + edited arrays (`MAX_SCENE_PAYLOAD_BYTES` 256 MB, derived limit 256 MB);
  - selected Layer Edit mode/layer persists across save/reopen.
- UI: new mode 6 `Layer Edit` (`src/components/LayerEditPanel.tsx`), openable from Layers inspector button or mode tab; imported See-through package group hierarchy (PSD groups) now imports too.

## Automated verification observed (this host: Windows 10 19045, AMD RX 6700 XT, Node 26.12.1)

- `npm run typecheck`: pass (0 errors).
- `npm test` (final run): see final report; all 25 test files (206 tests; includes new layerEditing + paired transport + package group/hash tests) pass (includes new `src/state/layerEditing.test.ts` with 13 tests covering coordinate inversion incl. zoom/pan, non-invertible refusal, transformed painting isolation, alpha tile patches/undo/redo, filters/restore/import, bounded history, local depth/offset independence, nested group lock/opacity, schema v4 save/reopen hashes, tamper rejection, legacy scene without refs, plus package group/hash tests and paired transport tests).
- `npm run build`: pass.
- `npm run e2e`: **163/163 checks passed**. New v0.6.1 checks in section `[8g2]` verify:
  - explicit Layer Alpha scope (not global mask), raw/hash inspector and original source reference;
  - transformed layer alpha erase stroke through inverse transform, hash update, undoable history;
  - Escape cancel leaves committed hash unchanged;
  - restore original alpha buffer command + undo to edited state; PNG export dimensions/mode;
  - composite/alpha/depth, raw-vs-edited, isolation and edge overlay toggles;
  - local depth set/sample at local coordinates; z-offset/raw retained; restore/undo;
  - unified undo/redo restores both alpha and depth edit hashes deterministically;
  - layer transform changed after painting; global mask export SHA unchanged before/after;
  - save persists raw/original/edited asset refs and hashes (rawMask null for no-imported-mask fixture, raw depth + edited depth present), transform and layer mode;
  - close/reopen restores edits, hashes, transform and byte-identical exact-front PNG render.
- `node scripts/desktop-v06-test.mjs`: **9/9 checks passed** on real `FabPoser.Desktop.exe` + WebView2, including reopening `v061-layer-edits-saved.fposer`, verifying raw/edited hashes and transform, performing an actual desktop pointer layer-alpha stroke, and undo restoring the prior edited hash.
- `docs/evidence/v061-layer-editing.png`, `docs/evidence/v061-desktop-layer-editing.png`, `docs/evidence/v061-e2e-evidence.json`.

## Residual limitations

- Painting/altering raw RGB pixels of imported layer images is not implemented; semantic layers' alpha matte and local depth are editable, while raw `derivedRgba` stays immutable.
- Effective alpha remains `pixelAlpha × mask/255`; painting a zero-alpha pixel of the raw image cannot fabricate opaque content beyond the imported image's alpha (transparency-preserving; honest).
- Groups currently have visibility/lock/opacity but no group-level transform in the existing scene model; per-layer transforms and nested-group locks/opacity are respected.
- Live real-model inference and real-artwork quality remain blocked by external host requirements (`v061-inference-results.json`).
