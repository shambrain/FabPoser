# Design handoff

This directory stores human-readable FigCraft developer handoff, review exports and design verification evidence.

The editable native FigCraft source belongs at `design/FabPoser.figcraft`.

Expected review artifacts (created by the OpenChamber agent through the already-enabled FigCraft integration):
- `fabposer-workspace.png`
- `fabposer-parallax-controls.png`
- `fabposer-depth-inspector.png`
- `fabposer-camera-orbit.png`
- `fabposer-export-flow.png`
- `DEVELOPER-HANDOFF.md`

Do not hand-author screenshots or claim a FigCraft design has been created until the actual FigCraft document and exported images are present and inspected.

## v0.4 review artifacts
- v04-mask-editor.png
- v04-depth-editor.png
- v04-layers-ora.png

## v0.5 branding, Settings & themes (2026-12-17)
Page 05 "v0.5 Branding, Settings & Themes" added to `design/FabPoser.figcraft`:
- `v05-settings-themes`: Ember workspace shell behind the Settings modal (Themes tab) showing all six theme cards with previews, swatches and research notes.
- `v05-about-credits`: Settings → About panel with Fposer icon, local-first copy, "FabPoser created by" above the DEVEG wordmark plate, and Local first / Open formats / Branding notes.
Exports: `docs/design/v05-settings-themes.png`, `docs/design/v05-about-credits.png`.
App alignment: default Ember theme sampled from the Fposer icon palette; classic Dark and Light preserved; Midnight Aurora, Ledger Warmth and Obsidian & Gilt added; Settings tabs Themes / Background / About; backdrop blur/motion controls; Fposer app icon, project file icon and DEVEG logo wired as described in `docs/design/BRANDING-AND-THEMES.md`. App verification screenshots: `docs/evidence/v05-app-ember.png`, `v05-settings-themes.png`, `v05-settings-about.png`.

## v0.5 stereo, OpenRaster 0.0.6 & evaluation (2026-12-17)
Page 06 "v0.5 Stereo, ORA & Evaluation" added to `design/FabPoser.figcraft`:
- `v05-stereo-parallax`: Tiefling-only Stereo Display inspector (Full / Half SBS / Full SBS / Anaglyph, 3D strength 0–0.4 default 0.04, swap eyes, reset, combined/per-eye dimensions, "presentation not reconstruction" note) plus four comparison cards and the Export/Lock row. Exported to `docs/design/v05-stereo-parallax.png`.
- `v05-ora-nested-groups`: OpenRaster 0.0.6 `stack.xml` nested/hidden group example, mask/transform/empty-scene honesty notes, independent parser results, Krita 5.3.2.1 CLI interoperability summary and boundary caveats. Exported to `docs/design/v05-ora-nested-groups.png`.
App verification: stereo E2E + comparison sheet, independent ORA validation and local artwork review sheets are recorded in `docs/evidence/v05-*.md/json/png` (artwork originals and review sheets remain local-only).


## v0.5.1 hierarchical layers (2026-12-19)
Page 07 "07 — v0.5.1 Hierarchical Layers" added to `design/FabPoser.figcraft`:
- `v051-layer-tree-hierarchy` exported to `docs/design/v051-layer-tree-hierarchy.png`.
- `v051-layer-tree-states` exported to `docs/design/v051-layer-tree-states.png`.
Real app validation screenshots/evidence: `docs/evidence/v051-01-nested-layers.png`,
`docs/evidence/v051-group-hierarchy.md`, `docs/evidence/v051-krita/`, `docs/evidence/v051-gimp/`.

## v0.6 Anime Reconstruction workflow (2026-12-20)

Page 08 "08 ? v0.6 See-through Anime Reconstruction" added to `design/FabPoser.figcraft`:
- `v06-anime-reconstruction` exported to `docs/design/v06-anime-reconstruction.png`: optional mode 5
  Anime Reconstruction panel with source hash, honest blocked local compute preflight, fixture-only
  before/after review, semantic layer stack selection, pinned model provenance/license terms,
  weight SHA-256 pins, acknowledgment-gated manual install commands and private-compute contract notes.
- `v06-reconstruction-imported` exported to `docs/design/v06-reconstruction-imported.png`: Layers
  mode after selective import ? `See-through Reconstruction` isolated group with `ai-inferred`
  semantic-part layers (derived RGBA + depth) above immutable locked original composite; selected
  layer provenance/transform inspector, schema v4 save/reopen and ORA export notes, undoable history,
  and explicit fixture-only/real-inference-blocked honesty banner.
App alignment: implemented in `src/components/ReconstructionPanel.tsx` (mode 5), validated by
fixture-only E2E and real desktop host checks; real See-through inference and artwork evaluation
remain blocked on this host (`docs/evidence/v06-backend-preflight.md`, `v06-artwork-evaluation.md`).

Known v0.6 limitation: per-layer derived alpha/depth painting is not implemented; existing global mask/depth editors remain source-buffer tools while imported layers support transform/visibility/locking/opacity/order/rename/undo.

## v0.6.1 per-layer editing & private compute (2026-12-20)

Page 09 "09 · v0.6.1 Per-layer Editing & Private Compute" added to `design/FabPoser.figcraft`:
- `v061-layer-alpha-editor` exported to `docs/design/v061-layer-alpha-editor.png`: mode 6 Layer Edit alpha target with explicit LAYER-LOCAL ALPHA scope, tools, previews, raw/edited asset hashes and source comparison reference.
- `v061-layer-depth-editor` exported to `docs/design/v061-layer-depth-editor.png`: local depth target with depth tool grid, sampling readout, z-offset independence, remap/restore and raw vs edited hash inspector.
- `v061-private-worker-paired` exported to `docs/design/v061-private-worker-paired.png`: worker pairing/consent, transfer summary, paired session, hardware/model preflight report, install state, job progress/cancel, failed/retry state, review/acceptance and imported layer provenance inspector.
Functional controls are implemented in React (`LayerEditPanel.tsx`, `EditorCanvas.tsx`, `ReconstructionPanel.tsx`), verified by browser E2E 163/163 and real desktop 9/9; **2026-12-21 real-backend update:** real pinned NF4 inference via capability-probed ROCm, real 14/15-layer packages, built-app real-package workflow 16/16 and real desktop reopen 7/7 are now verified; Linux/CUDA/BF16/native-pin transport remain unverified. See `docs/evidence/v061-real-backend-validation.md`.

## v0.10 Animation Lab FigCraft companion and handoff (2026-12-24)

The configured FigCraft automation root remained confined to `C:\Users\Administrator\I-Total-Transfer-FigCraft`; **repository `design/FabPoser.figcraft` was not read or modified**. A complete editable companion was authored in the authorized root as `FabPoser-v010-animation-workspace.figcraft` (ignored backup `FposerLabs/AnimationResearch/figcraft/`) with three 1440×900 frames exported to the repository:
- `v010-animation-workspace.png` — Animation Lab ready state (extraction preview/key controls, hierarchy, stage with selection/pivot/rig overlays, inspector, rig card, simple motion/advanced timeline, bounded 2.5D turntable).
- `v010-animation-empty.png` — New Animation Project empty state and 7-step checklist while the existing Camera editor remains default.
- `v010-animation-handoff.png` — tokens, component/flow contract, access limitation and exact required authorization.
Handoff: `docs/design/v010-animation-workspace-handoff.md`. Runtime application screenshots are separate under `docs/evidence/v010-animation-*.png` (not FigCraft exports). Implemented workspace route is `/?workspace=animation`; default editor unchanged. Independent review fixes and final verification are under `docs/evidence/v010-independent-reviews.md` and `v010-final-regression.md`. ArtCraft CLI offline handoff probe (PhotoCraft 0.24.6 and AniCraft 0.3.0 on synthetic exported frames) is recorded in `docs/evidence/v010-artcraft-cli-handoff.{md,json}`; no runtime dependency or native rig transfer is claimed.
