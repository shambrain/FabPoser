# v0.10 Animation Workspace — FigCraft Handoff

**Date:** 2026-12-24  
**Status:** Dedicated Animation workspace designed with the connected FigCraft MCP tools in the **authorized automation root**; repository `design/FabPoser.figcraft` was **not modified** because the configured FigCraft automation root does not include the repository.

## 1. FigCraft access result (exact)

`tools.figcraft.agent_folders()` returned:

```json
{
  "confined": true,
  "read_folder": "C:\\Users\\Administrator\\I-Total-Transfer-FigCraft",
  "write_folder": "C:\\Users\\Administrator\\I-Total-Transfer-FigCraft",
  "roots": {
    "read": ["C:\\Users\\Administrator\\I-Total-Transfer-FigCraft"],
    "write": ["C:\\Users\\Administrator\\I-Total-Transfer-FigCraft"]
  }
}
```

Therefore the repository source `C:\Users\Administrator\Documents\GitHub\FabPoser-main\design\FabPoser.figcraft` could not be opened or saved through FigCraft. The configured boundary was respected (no bypass, no replacement of the repository source with screenshots).

### Authorization required to update `design/FabPoser.figcraft`

1. In FigCraft / ArtCraft Launcher Preferences → AI agents / automation roots, add the repository design directory (or the repository root) as an allowed **read and write** folder:
   `C:\Users\Administrator\Documents\GitHub\FabPoser-main\design` (or `C:\Users\Administrator\Documents\GitHub\FabPoser-main`).
2. Re-run `tools.figcraft.agent_folders()` and verify the read/write folders include that path.
3. Open `design/FabPoser.figcraft`, add a page (suggested: **10 · v0.10 Animation Workspace**) and copy/recreate the three frames described below from the companion file; save and export review PNGs into `docs/design/`.
4. Until then, the companion editable source below is the only FigCraft-authored v0.10 design; repository source remains at the v0.9.2 state.

## 2. Authorized editable companion + exports

- **Editable FigCraft source (authorized root):** `C:\Users\Administrator\I-Total-Transfer-FigCraft\FabPoser-v010-animation-workspace.figcraft`
- **Ignored backup copy:** `FposerLabs/AnimationResearch/figcraft/FabPoser-v010-animation-workspace.figcraft` (SHA-256 recorded in final evidence)
- **Exported review images (copied from FigCraft exports, not screenshots):**
  - `docs/design/v010-animation-workspace.png` — frame **Animation Lab / Ready · Extraction + Rig + Motion** (1440×900)
  - `docs/design/v010-animation-empty.png` — frame **Animation Lab / New Animation Project · Empty** (1440×900)
  - `docs/design/v010-animation-handoff.png` — frame **Animation Lab / Handoff · Tokens, Components & Access** (1440×900)
- **Runtime evidence (real app screenshots, separate from FigCraft):**
  `docs/evidence/v010-animation-empty.png`, `v010-animation-objects.png`, `v010-animation-motion-rig.png`, `v010-animation-turntable.png`, `v010-animation-reopened.png`.

## 3. Designed workspace structure (aligned with implementation)

Route: `/?workspace=animation` (or `#animation`) — isolated from the default Camera editor.

1. **Header:** brand, status/unsaved state, New Animation Project, Import Artwork, Import Depth, Open .fposer, Save .fposer, Undo, Redo, Camera Editor link.
2. **Left sidebar:**
   - **2 · Object Extraction:** source/after/split/holes preview canvas (click samples backdrop or places prompt point), explicit key enable/colour, tolerance, softness, spill removal, defringe, text/point/box prompts, mask grow/shrink and feather refinement, hole fill radius, Analyze Objects, proposal cards with approve checkboxes, confidence/correction text, Approve all, Add approved objects.
   - **Scene Hierarchy:** nodes by draw order with parent indentation, role/category, visibility/lock toggles and selection state; approved objects, reconstructed background and locked/immutable Original composite reference.
   - **Source immutable note:** source bytes/hash never replaced; all extracted layers/background/rigs/clips are derived.
3. **Center stage + motion:**
   - Stage toolbar with project name, source/depth dimensions/hash and Exact front PNG / Export frame PNG.
   - Checkerboard canvas: selectable objects by mask/alpha hit test, drag to move, dashed selection outline, pivot crosshair, cyan rig bones/sockets. Immutable reference cannot be moved; lock disables editing.
   - **3 · Simple Motion workspace:** New clip, clip selector, Record/Stop, Play/Pause, seconds/frame readout (`0.21s / 0.33s · 5 @ 24 fps`), loop + auto-key toggles, scrubber, progressively disclosed **Advanced timeline** (`<details>`) with tracks, keys and interpolation controls (linear/step/bezier).
   - Notes clarify automatic keying is optional and evaluation is deterministic.
4. **Right sidebar:**
   - **3 · Object Inspector:** name, category, validation state, transform grid (x/y/rotation/scaleX/scaleY), pivot x/y, opacity/depth, visibility/lock, Duplicate/Reorder/Attach/Detach/Delete derived; provenance/confidence/asset IDs.
   - **4 · Object-Specific Rig:** compatible template only (Prop/Weapon shown for selected prop; other options Humanoid, Mechanical/Aircraft, Creature), mode (rigid/hybrid/weighted mesh), mesh grid, structural validation result and honest acceptance note (structural + visual/evaluated motion inspection).
   - **6 · Turntable Capture:** bounded 2.5D truth label, 8/16/24/36 view selector, yaw span, capture button (disabled/no depth guidance), exact-front PASS comparison, view thumbnails with yaw labels; no true-3D claims.
   - **Studio & ArtCraft Handoff:** inspected CLI versions/capabilities, no runtime dependency, LightCraft absent, FigCraft access limitation.
5. **Empty/New Animation Project state:** centered title “Separate the artwork. Make the objects move.”, Import Artwork/Open .fposer actions, feature tiles, 7-step checklist, explicit note that the existing Camera editor stays default.

## 4. Tokens and component contract

- **Dark tokens:** `#0e1116` app, `#12161d` titlebar/panel, `#171d26` card, `#1a212b` raised, `#0e1116` inset, `#222a35` border, `#e6ecf3` text, `#7c8798` muted, `#ff7a45` accent, `#4fbe6c` success, `#ffd166` warning, `#8ecae6` rig/parse, `#d94a4a` record. Existing light-theme tokens are reused by the implemented workspace (same CSS variables as Camera editor).
- **Typography:** Inter; display 32/40 weight ~760 (empty card), panel heading 11/16 weight 700 +0.4 tracking, body 12–13/18–20, metadata/caption 9–10/13–14.
- **Spacing/radii:** 4/8/12/16/24/32; controls radius 6–8; cards 10; empty/dialog 16–18. Control heights 26–32.
- **States:** default, hover, pressed/active, disabled 45% opacity, primary accent, recording red, approved green badge, unreviewed/needs-correction amber badge, warning/error text. Canvas selection orange outline + pivot yellow cross + rig cyan bones. Toast `role=status`.
- **Responsive:** 3-column grid `340px / minmax(0,1fr) / 390px`; collapses to single column below 980px with scrollable page; min height 540px; reduced layout does not remove capabilities.
- **Accessibility:** native buttons/inputs, labels tied to controls, ARIA roles on canvas/transport selectors where appropriate, data-testids for E2E, no color-only meaning (text labels accompany badges), keyboard-accessible details/summary disclosure. Stage canvas is focusable with arrow-key nudge (Shift = 10 px); frame export renders offscreen with no selection/pivot/rig overlays.

## 5. Implementation alignment / verified differences

- The running app implements all designed panels in `src/animation/AnimationWorkspace.tsx` + `AnimationStage.tsx` + `animationWorkspace.css`; FigCraft companion is a static editable design reference, not generated production code.
- Design mock uses stylized shapes for illustrative character/prop artwork; runtime E2E uses a self-authored synthetic two-object fixture (no third-party artwork committed).
- Companion design shows the ready state with an approved Prop/Weapon weighted rig; runtime wizard starts with an empty project and creates rigs through compatible template options. Both preserve progressive disclosure and honest truth labels.
- FigCraft design source at repository path remains untouched; completion of that source update is blocked only by the automation-root scope documented above.

## 6. Truthfulness, review outcomes and verification

- **FigCraft companion saved via `tools.figcraft.save_file`** (authorized root only) and exported via `tools.figcraft.export` at scale 1. Repository `design/FabPoser.figcraft` was **not modified**; exact required authorization is above.
- **Implemented limits stated in UI:** rig skeletons/weights/constraints and bone/mesh/camera channels are data-validated/evaluated, but v0.10 workspace/stage/export draws node transforms, visibility and opacity only; rendered skin deformation, bone/mesh key recording UI and camera-track rendering are deferred. Exact-front download preserves immutable source bytes and uses the source MIME extension. Extraction is deterministic classical heuristics, not a learned model; turntable is bounded 2.5D, not true 3D.
- **ArtCraft offline handoff probe:** `scripts/artcraft-handoff-probe.py` used installed `C:\Program Files\ArtCraft` PhotoCraft 0.24.6 and AniCraft 0.3.0 CLIs on synthetic exported frames: PhotoCraft PNG→`.pcraft`/`.psd`→PNG roundtrip **0 differing pixels**; AniCraft 2-frame `.anicraft` imports rendered **pixel-identical** frames and exported 2-frame APNG/GIF. Evidence: `docs/evidence/v010-artcraft-cli-handoff.{md,json}`. No runtime integration/native rig transfer is claimed.
- **Runtime:** `npm run e2e:animation` passed **43/43** checks on built app (Chrome 159 headless, AMD RX 6700 XT via ANGLE D3D11); screenshots captured under `docs/evidence/v010-animation-*.png`. Existing browser E2E **165/165** passed; desktop build 0 warnings/0 errors; desktop first-run/manual **13/13**. Full details: `docs/evidence/v010-final-regression.md`, `v010-independent-reviews.md`, `v010-animation-e2e.json`.
