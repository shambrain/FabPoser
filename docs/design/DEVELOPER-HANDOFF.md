# FabPoser — FigCraft Developer Handoff

**Design source:** `design/FabPoser.figcraft` (native editable FigCraft document at the v0.9.1 baseline: 9 pages, 24 top-level frames; **v0.9.2 Model Library page was NOT added — see access limitation below**)
**Authoring tool:** connected FigCraft MCP integration (created 2026-12-15, headless engine session)
**Exported review images:** this directory (`fabposer-*.png`)
**v0.9.2 runtime screenshots (not FigCraft exports):** `docs/evidence/v092-model-library-*.png`

## Pages and frames

| Page | Frame | Size | Purpose |
|---|---|---|---|
| 01 · Workspaces | `fabposer-workspace` | 1440×862 content inside 1440×900 | Ready state, dark theme: Tiefling Parallax active |
| 01 · Workspaces | `fabposer-empty` | 1440×900 | First-run blank project and dropzone |
| 01 · Workspaces | `fabposer-light` | 1440×900 | Ready state, light theme |
| 01 · Workspaces | `fabposer-camera-orbit` | 1440×900 | Orbitable 2.5D active, camera inspector, reconstruction warning |
| 02 · Detail, states & tokens | `fabposer-depth-inspector` | 960×760 | Raw vs expanded depth, expansion controls |
| 02 · Detail, states & tokens | `fabposer-parallax-controls` | 420×860 | Close-up of parallax inspector + Camera Movement tooltip |
| 02 · Detail, states & tokens | `fabposer-export-flow` | 1280×820 | Export PNG dialog and workflow stepper |
| 02 · Detail, states & tokens | `fabposer-states-tokens` | 1440×900 | Loading, worker failure, model missing, cancelled states; tokens and component variants |

## Layout

- Desktop artboard 1440×900. Minimum usable window 1280×720.
- Title bar: 48 px. Renderer mode switch (radio group): Tiefling Parallax | Orbitable 2.5D. Right actions: Undo, Redo, Save, Export PNG (primary).
- Left panel: 248 px fixed — Document cards (source, depth map), Scene list, Depth Engine card.
- Center viewport: flexible width (872 px at 1440). Image fit by contain with 16 px safe gutter. Checkerboard is UI-only.
- Right inspector: 320 px fixed (collapse below 1360 px). Contains renderer card, parallax controls (Tiefling) or camera controls (Orbit).
- Status bar: 40 px. Document readiness, source hash state, depth backend, performance.

## Design tokens

### Dark (default)
| Token | Value |
|---|---|
| `--bg-app` | `#0E1116` |
| `--bg-titlebar` | `#12161D` |
| `--bg-panel` | `#12161D` |
| `--bg-card` | `#171D26` |
| `--bg-raised` | `#1A212B` |
| `--bg-inset` | `#0B0E13` |
| `--border` | `#222A35` |
| `--border-strong` | `#2B3542` |
| `--text` | `#E6ECF3` |
| `--text-strong` | `#F2F5F9` |
| `--text-muted` | `#7C8798` |
| `--accent` (ember) | `#FF7A45` (hover `#FF9366`, on-accent `#1A0D08`) |
| `--accent-orbit` (blue) | `#5B8DEF` (`#9CC0FF` text, `#07101F` on-accent) |
| `--success` | `#3DD68C` |
| `--warning` | `#F5A524` |
| `--danger` | `#F05252` |

### Light
`#F4F6F9` app, `#FFFFFF` panels, `#F7F9FC` cards, `#E3E8EF` borders, `#18212D` text, `#677488` muted, `#1F6FEB` accent, `#12A66B` success.

### Typography
Segoe UI (Windows system UI font). Display 22/700, Title 20/700, Section 16/700, Body 12–12.5/400–500, UI control 11–11.5/600, Caption 10–10.5, Overline 10/700 with +1.1 px tracking. Numeric values use tabular figures.

### Spacing and radii
Spacing scale 4, 8, 12, 16, 20, 24, 32. Corner radii: chips 5–6, buttons/inputs 7–8, cards 8–10, panels/dialogs 12–16, illustration plate 24. Primary button height 34–36; toolbar buttons 30; inputs 28–30.

## Components and variants

- **Button**: primary (ember fill, dark label), secondary (raised fill + border), disabled (muted fill, `#5F6B7C` text), focus (2 px `#5B8DEF` ring), hover (lighter fill).
- **Segmented control**: inset track `#0B0E13`, active pill ember for parallax / blue for orbit, 3 px inset.
- **Slider**: label row (label left, tabular value right) + 4–6 px track + 14–20 px thumb; 24–30 px row pitch.
- **Stepper**: − value + in 96×28 inset control.
- **Toggle**: 28×14 (compact) or 44×24 (touch), on = accent, off = `#2A3340`.
- **Chips / badges**: status dot + text; SOURCE (green), RAW (neutral), DERIVED (amber), SHADER (neutral), REAL CAMERA (blue).
- **Cards**: renderer mode card, source image card, depth map card (raw + expanded side-by-side), depth engine card, warning card.
- **Dialog**: 720×624 export dialog over dimmed scene; Esc/Close; Cancel + primary Export.
- **Tooltips**: amber-tinted explanation card for Camera Movement (Strafe ↔ Rotate focus balance, not camera rotation).

## Interaction prototype (implemented flow)

1. Empty workspace: dropzone; `Open image` / `Import depth map`; disabled Export.
2. Import local image: source thumbnail, dimensions/format metadata, source SHA-256 recorded and source bytes kept immutable.
3. Add depth: `Import custom depth map` (grayscale or Turbo palette) or `Generate depth` (worker, progress + Cancel). Model missing, error and cancellation states keep the editor usable.
4. Tiefling Parallax: Camera Movement slider 0–0.5 default 0.25, sensitivity, focus depth, X/Y offset, edge preservation; pointer drives eased shader displacement.
5. Depth inspection: raw vs expanded (derived), expansion radius stepper, mask-aware toggle, edge-aware smoothing toggle, preview mode segmented (Raw / Expanded / Diff).
6. Orbitable 2.5D: separate blue camera mode; yaw/pitch/roll, FOV, target pivot, presets (Front, Three-quarter, Left, Right, Back unavailable), orbit limits warning, gap overlay toggle.
7. Save project (versioned `.fposer` JSON) and Export PNG dialog with scope (current view / front exact), background (transparent / solid / original), dimensions, alpha summary.
8. Failure recovery: loading, worker failure with Retry / Use custom depth, model missing with explicit install, cancelled with Generate again.

## Keyboard and focus

Ctrl+O open image, Ctrl+S save project, Ctrl+Shift+E export dialog, Ctrl+Z / Ctrl+Y undo/redo, F frame, 0 front/zero-angle, Esc cancel/close dialog. Shortcuts are ignored while a text input has focus. 2 px `#5B8DEF` focus ring. Controls expose labels, values and units.

## Implementation alignment notes

- The React/TypeScript application implements the same shell, tokens, renderer modes, inspector sections and export dialog. Runtime-only additions follow the same token system.
- Deliberate additions/changes versus the design frames (recorded here to keep design and app synchronized):
  - Viewport chips add **Exact front** and **Fullscreen** next to Clean preview; Brief also shows **Exact Front** in the active-renderer chip. Exact front renders the untouched source overlay and is exported through the pixel-exact PNG path.
  - Title bar includes **Open project / New / Light–Dark / Help** alongside the designed Save and Export PNG actions (all local file actions).
  - The 3-tab renderer switch remains **Tiefling Parallax | Orbitable 2.5D**; Exact Front is a viewport toggle, not a third renderer.
  - Right inspector keeps Camera Movement, Sensitivity, Focus depth, X/Y offset, Edge preservation, Depth map size, Expansion radius, Render quality, Idle movement and Depth preview visible; X/Y sensitivity, mask-aware expansion and edge-aware smoothing live in a collapsed **Advanced** disclosure so primary actions stay above the fold at 1440×900.
  - Orbit inspector adds an explicit **Zoom** slider and **Orbit sensitivity** slider (degrees per pixel) so wheel zoom and drag sensitivity are both discoverable.
  - Left depth card shows a larger selected preview with Raw / Expanded / Diff mode chips under the raw+expanded thumbnails.
  - Runtime state screenshots (dark ready, exact front, export dialog, missing model, depth inspector, generated depth, orbit, orbit warning, light theme, empty) are recorded in `docs/evidence/app-*.png`.
- FigCraft is a design/handoff tool only; none of its generated output is bundled at runtime.

## v0.3 additions (2026-12-16)
Frames on page 03: v03-freeze-and-model-manager (locked view, model manager, candidate statuses) and v03-export-workflow (format/resolution/depth-channel export). Exports: docs/design/v03-*.png. App implements all of these; installs are explicit via npm run fetch:model.

## v0.4 additions (2026-12-17)
Page 04 "v0.4 Mask, Depth, Layers & OpenRaster" added in FabPoser.figcraft with three frames:
- v04-mask-editor: mode bar (Camera / Viewport, Mask, Depth, Layers, Export), left immutable assets + separate mask assets + tiled history, center 2D canvas with source silhouette + soft magenta mask overlay + brush ring + zoom controls, right brush/refine/background key/overlay/import-export/cutout inspector, status bar (unsaved, source hash, tool/zoom/coords, model, fps).
- v04-depth-editor: depth assets (raw/imported/user-edited/derived/expanded/confidence), center depth overlay with brush ring, right near/far/set/sample/smooth/sharpen/blur/flatten/erase tools, boundary-aware filters, mask protect, remap, visualization, status bar depth readout.
- v04-layers-ora: left scene graph summary + OpenRaster export contents, center composite with selected boundary + gap/disocclusion legend, right layer tree (source locked, cutout selected, group), ops, provenance/meta, name + transform controls, status bar selection.
Exported review PNGs: docs/design/v04-mask-editor.png, v04-depth-editor.png, v04-layers-ora.png. App implements these modes with real canvas editing, layer scene graph and OpenRaster export.

## v0.5 branding, Settings & themes (2026-12-17)
Page 05 "v0.5 Branding, Settings & Themes" added to `design/FabPoser.figcraft`:
- `v05-settings-themes`: Ember workspace shell behind the Settings modal (Themes tab) showing all six theme cards with previews, swatches and research notes.
- `v05-about-credits`: Settings → About panel with Fposer icon, local-first copy, "FabPoser created by" above the DEVEG wordmark plate, and Local first / Open formats / Branding notes.
Exports: `docs/design/v05-settings-themes.png`, `docs/design/v05-about-credits.png`.
App alignment: default Ember theme sampled from the Fposer icon palette; classic Dark and Light preserved; Midnight Aurora, Ledger Warmth and Obsidian & Gilt added; Settings tabs Themes / Background / About; backdrop blur/motion controls; Fposer app icon, project file icon and DEVEG logo wired as described in `docs/design/BRANDING-AND-THEMES.md`. App verification screenshots: `docs/evidence/v05-app-ember.png`, `v05-settings-themes.png`, `v05-settings-about.png`.
## v0.5.2 zoom interaction update
- Added viewport zoom HUD, Inspector View zoom slider and status-bar zoom; Ctrl+wheel / Ctrl+/- now zoom the active picture (Tiefling, Orbit, 2D canvas) and never the interface; WebView2 page zoom disabled. Research and implementation details: `docs/design/INTERACTION-AND-ZOOM.md`.

## v0.5 stereo & OpenRaster 0.0.6 page
Page 06 "v0.5 Stereo, ORA & Evaluation" added to `design/FabPoser.figcraft`:
- `v05-stereo-parallax` (1280×760): stereo Inspector with mode segmented control, 3D strength slider, eye-swap toggle, reset, combined/per-eye dimensions and honest presentation note; four comparison cards (Full, HSBS, FSBS, Anaglyph) and an Export/Lock row. Matches implemented controls and effective dimensions; Full/Orbit remain unaffected and stereo is Tiefling Parallax only.
- `v05-ora-nested-groups` (1280×760): 0.0.6 nested `stack.xml` tree, nested-group/hidden/mask-transform/empty-placeholder notes, independent Python/Pillow parser summary, Krita 5.3.2.1 CLI interoperability summary and manual-GUI/GIMP/MyPaint caveats.
- Exports: `docs/design/v05-stereo-parallax.png`, `docs/design/v05-ora-nested-groups.png`. App screenshots for stereo modes: `docs/evidence/v05-stereo-hsbs.png`, `docs/evidence/v05-stereo-anaglyph.png`, `v05-stereo-fsbs.png`; comparison sheet: `docs/evidence/v05-stereo-comparison.png`.
- Editable source saved as `design/FabPoser.figcraft` (6 pages).


## v0.5.1 hierarchical Layers page (2026-12-19)

Page 07 "07 — v0.5.1 Hierarchical Layers" added to `design/FabPoser.figcraft` (7 pages total,
latest file SHA-256 `740a8191da6545306443f8e0a4c6d8ac5fe856d448fa4197c2f3e7d4770ebbe1`):
- `v051-layer-tree-hierarchy` (1280×860 → `docs/design/v051-layer-tree-hierarchy.png`): dark Ember
  shell with search/filter + Expand/Collapse all + New group/Subgroup toolbar, indented tree of
  nested groups (`Group 1` 80% `group-1`, `Lighting FX` 50% `group-2`, nested `Face cutout copy copy`,
  empty collapsed `Background FX`, multi-selected `Face cutout`, collapsed locked group, immutable
  source), drop-before/drop-inside indicators, context menu, root drop zone, selected group
  inspector (name, isolated opacity slider 50%, hide/lock, isolation semantics), keyboard/drag and
  history/validation contract notes.
- `v051-layer-tree-states` (1280×860 → `docs/design/v051-layer-tree-states.png`): tree states and
  drag/drop indicators (expanded/collapsed/empty/hidden/locked/multi-select/root zone), context menu
  actions + inline rename + New subgroup/empty-group note, isolated group opacity formula and
  nested group diagram, schema v4/ORA snippet and explicit ORA capability matrix.
Implemented UI aligns with these frames via real React/TypeScript controls, `layerHierarchy`
mutations, isolated compositor, schema v4 and undo/redo tested in E2E.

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
fixture-only E2E and real desktop host checks. (2026-12-21 update: real pinned See-through NF4
inference/evaluation is now verified through a capability-probed ROCm worker route; the blocked
statements above describe the earlier v0.6 foundation checkpoint. See
`docs/evidence/v061-real-backend-validation.md`.)

Known v0.6 limitation: per-layer derived alpha/depth painting is not implemented; existing global mask/depth editors remain source-buffer tools while imported layers support transform/visibility/locking/opacity/order/rename/undo.

## v0.6.1 Per-layer editing & private compute UI (2026-12-20)

- FigCraft page 09 "09 - v0.6.1 Per-layer editing & private compute" added to `design/FabPoser.figcraft` with frames `v061-layer-alpha-editor`, `v061-layer-depth-editor`, and `v061-private-worker-paired` (source preview/hash, explicit LAYER-LOCAL ALPHA/DEPTH vs global labels, alpha/depth tool sets, preview modes, asset hashes, worker pairing consent/connect, preflight hardware report, profile selector, job progress/result/cleanup states), exported to `docs/design/v061-*.png`.
- Implemented React UI aligned with design tokens/workspace: mode 6 **Layer Edit** (`LayerEditPanel.tsx`) + `EditorCanvas` layer mode; Layers inspector `Edit layer alpha/depth...`; ReconstructionPanel live pairing/connection/preflight/profile/per-job consent/start/cancel/progress/result review/retry/cleanup controls. No screenshots substituted for controls; design files are handoff reference only.
- Known v0.6.1 limits: raw RGB pixel painting not implemented; per-layer alpha uses imported pixel alpha multiplied by layer matte; WebView2/browser UI refuses certificate pin unless native TLS verifier exists (OS TLS validation used when pin empty); mock worker fixtures explicitly labelled. **2026-12-21 update:** real GPU inference/preflight, real PSD normalization, built-app real-package workflow (16/16) and real desktop WebView2 project reopen (7/7) are now verified on this host via capability-probed AMD ROCm; Linux/CUDA/Docker/BF16/native-pin transport remain unverified. No new visual design frames were needed for this backend validation beyond the updated option/status copy; real-package checks used the existing FigCraft-aligned controls.

## v0.8.0 project scale, quality correction and native TLS (2026-12-21)

- Binary `.fabposer` schema v5 container save/open adds a compact transfer progress/cancel banner (`project-transfer`) in the shell; no new visual frames were required beyond this status control. Legacy JSON projects remain readable.
- Layer Edit / Layers panels now show `USER-CORRECTED` (AI-inferred origin retained) after layer-local corrections, distinguishing original source, uncorrected AI-inferred and user-corrected reconstruction.
- Reconstruction panel allows certificate-pin pairing on the Windows desktop native TLS transport; browser still refuses pins without native verification.
- Real 768/512 inference quality degradation and opaque-background wings confusion are documented product findings; user review/correction is the supported path, not automatic class suppression.

## v0.8.1 handoff update (2026-12-21)

- Reconstruction review candidate panel now includes a review-only quality guardrail block (`data-testid=reconstruct-quality-review`) warning about low authored-alpha retention, background contamination, opaque-source alpha drop, low layer count and wings/objects review notices; no automatic layer deletion/suppression.
- Save flow: desktop `saveLocalBlob` uses bounded 32 MiB chunked POSTs above 64 MiB to avoid WebView2 renderer closure on very large projects; native host temp cleanup and validation are covered by `scripts/project-writer-crash-test.mjs` and `scripts/desktop-large-project-test.mjs`.
- Worker-server diagnostics (`--request-log`, `--upload-delay-ms`, `--download-delay-ms`, `--tamper-download-file`) exist for integration/negative tests; defaults are off/0 and no secrets are logged.

## v0.9.0 production qualification UI handoff (2026-12-22)

- **First-run dialog** (`FirstRunDialog.tsx`, test hook `first-run-dialog`): component checks
  (build version, native host/WebView2, free disk, installed model count), hardware facts and
  capability profiles, explicit AI status, warnings, and two actions ? *Continue in manual / CPU
  mode* and *Continue & open Model Manager*. Shown once per profile; suppressed while an
  associated project launch is resolving; association open does not persist completion.
- **Model Manager** (reuses settings/reconstruction tokens): model variant/precision, size,
  revision, SHA-256 prefix, license, disk-space preflight, explicit *Install verified*, resumable
  progress/cancel, delete confirmation explaining saved projects keep embedded depth assets, and
  browser-mode CLI commands.
- **Private Worker rotation card**: pairing/consent/preflight/job states retained; adds pending
  next-certificate pin with fetch/adopt/discard actions and explicit warning that adoption
  changes trust for the next reconnect.
- **Capability/fallback** surfaces use existing badges/notices: validated vs
  capability-validated-community vs unvalidated accelerator, CPU WASM/manual fallback, low-memory
  and no-inference-runtime states.
- **Installer** ships the same built web UI plus `licenses/` and `docs/third-party/see-through/`
  acknowledgement texts. No new visual theme or component primitives were introduced; actual
  built-desktop screenshots/evidence are under `docs/evidence/v090-*`.

The v091 package was generated with a new seed and a committed manifest that omits seed/order/per-art hashes (`docs/evidence/v091-human-review-package.json`, form `v091-human-review-form.json`, status `v091-human-quality-review.md`); use `tests/e2e-output/human-review-v091/package/` for strict blind review. Historical v090 package/evidence remains unchanged and is not repo-aware blind. FigCraft: not modified in this session (automation scope excludes repo path).

## v0.9.1 release-candidate UI handoff (2026-12-22)

- Model Manager rows now display exact source URL(s) (`data-testid=model-source-*`) and disk preflight including 32 MB headroom (`data-testid=model-disk-*`), alongside revision/SHA/license.
- Live download progress/cancel bar now updates correctly in the real WebView2 app (host progress events dispatched on UI thread); cancel error explains partial kept for resume.
- First-run/hardware capability warnings show Windows 10 22H2 compatibility-only/ESU caveat when a Windows 10 host is detected.
- Installer now has online/offline WebView2 variants; signing/verification is release tooling and does not change UI layout. Actual FigCraft `.figcraft` source could not be edited in this session because FigCraft automation scope excludes the repo path; no FigCraft update is claimed.

## v0.9.2 Model Library ? intended FigCraft page and access limitation (2026-12-23)

**Editable source status: NOT UPDATED.** The configured FigCraft MCP integration in this environment is confined to the automation root `<user>\I-Total-Transfer-FigCraft`; it rejects `<repo>\design\FabPoser.figcraft` on open/save (the same limitation recorded in `docs/evidence/v092-baseline-report.md`). Per repository rules the automation root restriction was not bypassed. The actual editable `design/FabPoser.figcraft` therefore remains the v0.9.1-baseline archive (9 pages / 24 top-level frames) and does **not** contain the v0.9.2 Model Library page. No FigCraft export is claimed for v0.9.2.

**Human-readable handoff / intended frames:** `docs/design/v092-model-library-handoff.md` defines the intended FigCraft page, states, layouts and real terminology. Actual runtime screenshots were captured from the shipped application for evidence only (not FigCraft exports): `docs/evidence/v092-model-library-overview.png`, `v092-model-library-available.png`, `v092-model-library-installed.png`, `v092-model-library-research.png`, `v092-model-library-storage.png`, `v092-model-library-1024x768.png`, `v092-model-library-light.png`.

**Implemented application structure (source of truth: `src/components/ModelLibrary.tsx`, `ModelLibraryDetails.tsx`, `src/model-library.css`):**

- Full-screen modal (`role=dialog`, `aria-modal=true`) over the still-mounted editor; TitleBar/workspace/statusbar are inert and aria-hidden while open; Back to Workspace and Escape restore focus to the opener.
- Header: Model Library title and explanation, Installed / Active downloads / Free disk summaries, Refresh.
- Independent left navigation: Overview, Available Models, Installed Models, Research & Unavailable, Storage & Paths.
- Search across name/ID/family/task/revision/licence/metadata and Status, Family, Provider/runtime filters. Catalogue entries are never hidden by availability.
- Overview: catalogue counts, actual model-cache root or honest browser fallback, hardware capability state, always-available manual/custom-depth callout, browse shortcuts.
- Available/Installed/Research lists with detail view: full revision and full SHA-256 with copy controls, source URLs, code vs weight licences and inherited restrictions, download size, disk preflight including 32 MB headroom, estimated peak memory, compatibility, limitations, exact installed paths and verification action.
- Download state: active progress, active banner, explicit Cancel, error/retry, partial/resumable status, disabled concurrent install actions. Closing the Model Library leaves downloads running and exposes the compact background indicator in the workspace.
- Delete confirmation: explicit alertdialog with model name/ID, exact cache root and file paths, approximate freed storage, active-download state, saved-project retention statement, Keep/Delete actions and focus containment.
- Storage & Paths: host-reported cache root, default vs explicit location, total/free capacity, manifest path, installed files and SHA-256, partial files/sidecar status, restart-time relocation only (`--models-dir` / `FABPOSER_MODELS_DIR`); no fake Browse/Move control.
- Required intended FigCraft frames (not yet authored in `.figcraft`): full-screen Overview, Available catalogue + details, Installed with exact paths/verify, Research & Unavailable, Storage & Paths, active download + close-library background state, recovery/data-safety prompts, delete confirmation, empty/no-model/offline/insufficient-disk/integrity-failure states, light and dark themes, 1280?720 and 1440?900 layouts.
- Data-safety dialogs (in-app): Recovery snapshot prompt and Unsaved Changes guard reuse the same visual tokens; see `RecoveryDialog.tsx` and `UnsavedChangesDialog.tsx`.

## v0.10 Animation Lab handoff (2026-12-24)

**FigCraft editable repository source status: NOT UPDATED.** The configured FigCraft MCP automation root remains confined to `C:\Users\Administrator\I-Total-Transfer-FigCraft`; repository `design/FabPoser.figcraft` was neither opened nor written. No bypass was attempted. Exact authorization to update repository source: add `C:\Users\Administrator\Documents\GitHub\FabPoser-main\design` (or repository root) to FigCraft read/write automation roots, verify `agent_folders`, then add page "10 · v0.10 Animation Workspace" from the companion.

**Actual FigCraft-authored companion:** authorized-root `FabPoser-v010-animation-workspace.figcraft` (backup `FposerLabs/AnimationResearch/figcraft/`), with three 1440×900 frames exported as `docs/design/v010-animation-workspace.png` (ready state), `v010-animation-empty.png` (empty/new project) and `v010-animation-handoff.png` (tokens/components/access). Full layout/token/component contract: `docs/design/v010-animation-workspace-handoff.md`.

**Implemented workspace (source of truth: `src/animation/AnimationWorkspace.tsx`, `AnimationStage.tsx`, `animationWorkspace.css`, `renderScene.ts`; route `/?workspace=animation` or `#animation`):** header project actions; left extraction panel (alpha/background analysis, explicit sampled color key with tolerance/softness/spill/defringe, mask grow/shrink + feather, text/point/box prompts, hole fill radius, before/after/split/holes previews, proposals with confidence/correction suggestions and approval); scene hierarchy; interactive canvas with click selection, pointer drag after threshold, keyboard arrow nudge, selection/pivot/rig debug overlays; object inspector (rename/category/validation/transform/pivot/opacity/visibility/lock/duplicate/reorder/attach/detach/delete); category-specific rig templates (humanoid, mechanical/aircraft, prop/weapon, creature; rigid cutout default, hybrid/weighted mesh opt-in); simple motion record/stop/play/loop/auto-key with progressively disclosed advanced timeline/interpolation controls; bounded 2.5D turntable 8/16/24/36 capture, exact-front pixel comparison and blob previews; overlay-free frame PNG export and immutable exact-front source download; save/reopen binary v5 `.fposer` with hash-verified optional animation bundle.

**v0.10 limitations stated honestly in UI/docs:** extraction is deterministic classical heuristics (not a learned segmentation model); background repair is bounded nearby-source fill with explicit unresolved pixels, not hidden-truth recovery; turntable is bounded 2.5D not true 3D and requires depth; 3D generation not executed; rig skeletons/weights/constraints/bone-mesh-camera evaluation are data-validated but rendered skin deformation, bone/mesh recording UI and camera-track rendering are deferred to a later milestone; animation-bearing v5 projects require v0.10+ readers. ArtCraft CLI handoff probe (PhotoCraft/AniCraft, synthetic frames only) is recorded in `docs/evidence/v010-artcraft-cli-handoff.{md,json}`; no runtime ArtCraft dependency or native rig transfer exists.
