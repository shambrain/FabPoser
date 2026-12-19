# GIMP 3.2.8 interactive GUI validation (manual automation evidence)

- **App/version:** GIMP 3.2.8, installed at `C:\Users\Administrator\AppData\Local\Programs\GIMP 3\bin\gimp-3.exe`.
  The initial quick check only looked in `Program Files` / `Program Files (x86)` and incorrectly
  suggested absent; a later LocalAppData check found the installed app and it was used directly
  (no install or configuration change). `installed-check.json` records paths/version; `gimp-version.json`
  records the artifact hashes.
- **Input fixture:** the same actual FabPoser UI-exported ORA
  `tests/e2e-output/v051-hierarchy-export.ora` at validation time (sha256
  `b3197fa4b6c6ff2741af6cc6d5bde8b392475159a3acb10d5ef2b90caab358c6`; current regenerated export after the review
  indentation cleanup is `ea370ab822e53f1136c72a28d4b97e310a55cd66c291259469667b667066626d` with identical layers/attributes); fixture untouched.
- **Automation:** Win32 physical input to the actual GIMP GUI; full-screen `PIL.ImageGrab` captures
  and right-dock crops. Real `roundtrip-gimp.ora` exported through GIMP 3's Export Image dialog.

## Interactive steps observed

1. Launched GIMP with the fixture: **00-launch-screen.png / small** show the actual GIMP window
   with title `[v051-hierarchy-export] (imported)-1.0 ... 6 layers 512x512`, canvas character with
   transparency and checkerboard. GIMP imports the archive as 6 layers including nested groups.
2. Switched the right dock to Layers: **01-layers-dock.png / crop** show `Group 1` with nested
   `Lighting FX` → `Face cutout copy copy`, then `Face cutout`, `Face cutout copy`, and
   `Original composite`, with indentation, thumbnails, eye and lock icons, ordering preserved.
3. Selected `Group 1`: **02-group-selected.png / crop** show group selected and Mode/Normal,
   Opacity **80.0**. Changed opacity through the opacity spinbox (double-click value, Ctrl+A, type
   50, Enter): **03-group-opacity-50.png / crop** show **50.0** on Group 1.
4. Collapsed Group 1 via its expander arrow: **04-group-collapsed.png / crop** show only Group 1
   (collapsed) and Original composite. Expanded again.
5. Toggled child `Lighting FX` visibility: **05-child-group-hidden.png / crop** show descendant eye
   closed / row dimmed and Group 1 eye still visible. Restored, then toggled parent `Group 1` eye:
   **06-parent-group-hidden.png / crop** show every descendant eye closed with parent. Restored in
   **07-restored.png / crop**.
6. Selected layer `Face cutout` (08-layer-selected) and changed its opacity to **60.0**
   (**09-layer-opacity-60.png / crop**).
7. Invoked Export Image (Ctrl+Shift+E), entered the new output path in the GTK Name entry
   (`docs/evidence/v051-gimp/roundtrip-gimp.ora`; see 10/11/12 screenshots — the export dialog was
   maximized by the focus helper during this run, which is recorded in the screenshot sequence and
   was not a product behavior). After Export button click GIMP ran its OpenRaster export plugin
   (python.exe child window appeared briefly) and produced the file; title changed to
   `*[roundtrip-gimp] (exported)-1.0 ...`. Fixture was not overwritten.

## Exported GIMP ORA & measured caveats

- Output: `roundtrip-gimp.ora`, 233,921 bytes, sha256
  `b6fa72d443af9623e02d04f6cd1ca24d4e09433800731927af84ebede4bac78c`; first entry `mimetype`
  exact `image/openraster`, then 4 layer PNGs, `mergedimage.png`, `Thumbnails/thumbnail.png`, `stack.xml`.
- `stack.xml` retains nested `Group 1` (`opacity="0.5"`) → `Lighting FX` (`opacity="0.5"`) →
  `Face cutout copy copy`, `Face cutout` (`opacity="0.6"`), `Face cutout copy`, and
  `Original composite` (`edit-locked="true"`), with `x="0" y="0"`. Group opacity 50% and layer
  opacity 60% from the GUI edits survived the export.
- **GIMP exporter caveats (actual observed):**
  - Omitted required `<image version>` attribute (validator error `image missing required attribute version`).
  - No `isolation` attribute on stacks in the export.
  - `mergedimage.png` vs independent standard source-over reconstruction from GIMP's own layer PNGs:
    max channel diff **41**, mean **1.2479**, **10,352 pixels over tolerance 2** (alpha max diff 1;
    non-zero alpha pixels 96,500 on both). GIMP merged vs FabPoser recomposed composite: max **41**,
    mean **1.2148**, over2 **10,327**; vs Krita roundtrip merged max **41**, over2 **10,353**.
    Differences are at visually minor partial-alpha pixels (mean ~1.2/255) but are not exact and are
    disclosed as GIMP 3 ORA exporter behavior. Do not claim GIMP exact composite equality.
  - GIMP validator output saved in `roundtrip-gimp-validation.json` (FAIL on missing version and
    composite diff; structural/semantic facts recorded above).
- **Conclusion:** GIMP 3.2.8 GUI opens the FabPoser ORA, displays and edits the nested group
  hierarchy, group/layer opacity, visibility and expand/collapse, and exports a new ORA preserving
  nested names/order/group opacity/layer opacity. Its own exported archive omits the ORA version
  attribute and has a measurable composite rounding/export discrepancy; `.fposer` remains
  authoritative and exact.
