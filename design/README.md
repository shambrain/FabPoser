# FabPoser FigCraft Design Source

Use the already-enabled FigCraft integration in OpenChamber to create the **editable source design** for FabPoser.

## Required editable source

Save the native FigCraft document as:

`design/FabPoser.figcraft`

Do not substitute a PDF, PNG, SVG export, static HTML mockup or screenshot for the editable FigCraft project.

## Required design scope

Create a production-quality Windows desktop workspace, with:

- Main application shell, title bar, navigation and document state.
- Large central viewport with checkerboard transparency.
- First renderer mode selector: **Tiefling Parallax**.
- Later renderer mode selector: **Orbitable 2.5D** (visibly marked as a distinct camera mode).
- Left-side document/assets and depth/layer panel.
- Right-side settings inspector with focus, sensitivity, X/Y offset, depth-map size, expansion radius and render quality.
- Source image and depth-map thumbnails/previews.
- Raw versus expanded depth comparison.
- Import, custom depth import, generation, cancel, save and export actions.
- Progress, model/backend/device status, warnings, retry and error states.
- Fullscreen and clean-preview state.
- Empty, loading, ready, failed and unsupported-model states.
- Light and dark appearance themes.
- Reusable buttons, segmented controls, sliders, tooltips, panel headers, status indicators and dialogs.

## Interaction prototype

Prototype the main flow:

1. Empty workspace.
2. Import a local image.
3. Add or generate a depth map.
4. Switch into Tiefling Parallax and adjust focus/sensitivity.
5. Inspect the raw and expanded depth map.
6. Switch to the later Orbitable 2.5D mode and show camera controls.
7. Save project and export a transparent PNG.
8. Show cancellation and inference failure recovery.

## Developer handoff

Use FigCraft's inspect/developer handoff features to record:
- Frame and component dimensions.
- Typography, spacing, radii and color tokens.
- Component names, variants and interaction states.
- Responsive panel behavior and minimum window size.
- Keyboard and focus behavior.
- Exported design review screenshots.

Save exported review images and the human-readable handoff under `docs/design/`. Keep the editable `.figcraft` source in `design/`.

## Rules

- Use the existing FigCraft MCP/agent connection and configured automation roots.
- Do not search for installation paths, reinstall FigCraft, or bypass its file-scope restrictions.
- Do not commit local credentials, connection tokens or FigCraft settings.
- Do not treat mockup-generated code as production code; implement and test the actual application.
- Keep the design aligned with `docs/PRODUCT-SPEC.md`, `docs/TIEFLING-ADAPTATION.md` and `docs/IMPLEMENTATION-ROADMAP.md`.
- Update this file when the accepted interaction or design system changes.

Page 04 (v0.4) adds Mask editor, Depth editor and Layers + OpenRaster frames; review exports are under docs/design/v04-*.png.

Page 06 (v0.5) adds Tiefling Stereo display (Full / HSBS / FSBS / Anaglyph) and OpenRaster 0.0.6 nested-group validation frames; review exports are `docs/design/v05-stereo-parallax.png` and `docs/design/v05-ora-nested-groups.png`.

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

Page 09 adds `v061-layer-alpha-editor`, `v061-layer-depth-editor` and `v061-private-worker-paired` frames (exports under `docs/design/v061-*.png`; handoff in `docs/design/DEVELOPER-HANDOFF.md`). Per-layer alpha/local-depth editing and private worker pairing/preflight/job/review states are implemented as real React controls, not screenshots. **2026-12-21 update:** real pinned NF4 inference via a capability-probed ROCm worker route, real 14/15-layer packages, built-app real-package workflow 16/16 and real desktop reopen 7/7 are now verified; Linux/CUDA/Docker/BF16/native-pin transport remain unverified (see `docs/evidence/v061-real-backend-validation.md`).

## v0.9.0 production qualification handoff (2026-12-22)

The v0.9 implementation adds first-run setup (component/hardware/model readiness with manual/CPU
mode), Model Manager (explicit verified installs, progress/cancel, delete confirmation), capability
badges/fallback states, hardware-aware unsupported-accelerator messaging and the Private Worker
rotation card (fetch next pin / adopt next pin / discard). These established components and
tokens are reused from existing panels; human-readable handoff is in
`docs/design/DEVELOPER-HANDOFF.md` and evidence in `docs/evidence/v090-README.md`.

## v0.9.1 release-candidate handoff update (2026-12-22)

Model Manager source/disk metadata, live desktop progress, Windows 10 compatibility-only warning and online/offline installer/signing changes are documented in `docs/design/DEVELOPER-HANDOFF.md`. FigCraft `design/FabPoser.figcraft` was not modified because the configured FigCraft automation root rejected reading the repository path; no editable-design update is claimed.

## v0.9.2 Model Library design update status (2026-12-23)

The connected FigCraft MCP automation root is confined to `<user>\I-Total-Transfer-FigCraft` and cannot open or save the repository's `design/FabPoser.figcraft`. The editable source was therefore **not changed** for v0.9.2. The intended Model Library page specification and exact limitation are documented in `docs/design/v092-model-library-handoff.md` and `docs/design/DEVELOPER-HANDOFF.md`; runtime screenshots under `docs/evidence/v092-model-library-*.png` are application evidence, not FigCraft exports. See the untracked v0.9.2 brief requirement to add the Model Library page to the actual editable source once FigCraft can access this repository.

## v0.10 Animation Lab companion design (2026-12-24)

The configured FigCraft MCP root is still restricted to `C:\Users\Administrator\I-Total-Transfer-FigCraft`, so repository `design/FabPoser.figcraft` was **not modified**. A complete companion FigCraft document was authored and saved in the authorized root (`FabPoser-v010-animation-workspace.figcraft`) with three 1440×900 frames: Animation Lab ready workspace, empty/new project state, and tokens/components/access handoff. Review exports and human-readable handoff are `docs/design/v010-animation-workspace.png`, `v010-animation-empty.png`, `v010-animation-handoff.png` and `docs/design/v010-animation-workspace-handoff.md`; ignored backup lives under `FposerLabs/AnimationResearch/figcraft/`. Exact authorization needed before updating repository source is documented in the handoff. Runtime screenshots `docs/evidence/v010-animation-*.png` are application evidence, not FigCraft exports. Implemented workspace is the isolated route `/?workspace=animation` (default editor unchanged) in `src/animation/AnimationWorkspace.tsx`; rendered rig/mesh deformation is an explicit v0.10 limitation.
