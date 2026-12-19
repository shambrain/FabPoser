# Krita 5.3.2.1 interactive GUI validation (manual automation evidence)

- **App/version:** Krita 5.3.2.1 (`C:\Program Files\Krita (x64)\bin\krita.exe`), Windows desktop GUI, full physical screen 3440×1440 (150% scale).
- **Input fixture:** `tests/e2e-output/v051-hierarchy-export.ora` exported by the real FabPoser UI at validation time (sha256 `b3197fa4b6c6ff2741af6cc6d5bde8b392475159a3acb10d5ef2b90caab358c6`; reviewed/regenerated export after whitespace indentation cleanup is `ea370ab822e53f1136c72a28d4b97e310a55cd66c291259469667b667066626d` with identical layer pixels/attributes); never overwritten by Krita.
- **GUI automation:** `scripts/krita_gui_helpers.py` + Win32 physical mouse/keyboard events on the actual Krita window; screenshots via `PIL.ImageGrab` full screen.
- **Version/evidence JSON:** `krita-version.json` (version + fixture hash + timestamps captured during run), `roundtrip-comparison.json`.

## Observed interactive steps

1. Launched Krita with the fixture; **02-maximized.png** and **03-fullscreen.png** (physical 3440×1440) show the document open, canvas image and Layers docker. **04-selected-group.png** and **07-group-opacity-50-crop.png** document that Krita displays the nested hierarchy `Group 1` → `Lighting FX` → `Face cutout copy copy`, plus `Face cutout`, `Face cutout copy`, `Original composite`, with thumbnails, visibility eyes, lock on source, and order matching `stack.xml`.
2. Selected `Group 1` (clicked row): **04-selected-group.png** / **04-selected-group-crop.png** show selection highlight and Opacity `80%` for the group.
3. Collapsed Group 1 via its expander: **05-collapse-test.png** / `crop` show only Group 1 and Original composite (arrow collapsed). Expanded again: **06-expanded.png**.
4. Changed Group 1 opacity by clicking the Layers opacity bar at 50%: **07-group-opacity-50.png** / `crop` show `Opacity: 50%` on selected Group 1.
5. Hid parent Group 1 via its eye: **08-group-hidden.png** / `crop` show eye closed on parent; then hid `Original composite` too: **09-group-and-source-hidden.png** / canvas crop shows transparency checkerboard and no character; restored both: **10-group-restored.png** / canvas crop shows character restored.
6. Selected layer `Face cutout` and set layer opacity 60%: **11-layer-opacity-60.png** / `crop` show `Opacity: 60%` on that layer. (The first attempt in the log captured a foreground OpenCode window; it was discarded and redone with explicit Krita focus; the current `11/12/13` files are the corrected Krita captures.)
7. Hid child group `Lighting FX`: **12-child-group-hidden.png** / `crop` show its eye closed and `Face cutout copy copy` dimmed; restored: **13-child-group-restored.png**.
8. Saved a **new** ORA via Krita's Save As dialog (filename field typed to absolute path): **14-save-as-dialog.png**, **15-save-as-path.png**, **16-after-save-enter.png**; title changed to `roundtrip-krita.ora`; no overwrite of fixture.
9. Reopened authoritative `tests/e2e-output/v051-hierarchy-saved.fposer` (at validation time SHA-256 `878f5373b6b944137f661a9cd61e2fbf133c20c51fa00a744c7a9b1c24f85ece`; regenerated ignored fixtures may differ in `savedAt`) in the actual built FabPoser UI via `scripts/krita-reopen-compare.mjs`, applied the same edits through FabPoser UI controls (Group 1 opacity 50%, Face cutout layer opacity 60%), captured **fabposer-reopened-hierarchy.png**, and exported **fabposer-recomposed.ora**. `fabposer-reopened-state.json` records the UI rows/opacity text.

## Round-trip outputs & measured comparison

- **Krita output:** `roundtrip-krita.ora`, 154,819 bytes, sha256 `1fa3ad648f736d7f2896ae3a525d7d4f5807cc0f5569ee70fd945bbb654442e1`.
  - `stack.xml` retains nested `Group 1` (opacity `0.498039`, 50% quantized by Krita) → `Lighting FX` (opacity `0.498039`) → `Face cutout copy copy`, `Face cutout` (`opacity="0.6"`), `Face cutout copy`, and `Original composite` (`edit-locked="true"`), visibility visible, `isolation="isolate"`.
  - Krita exports ORA `version="0.0.1"` with non-baseline root/stack attributes (`x/y`, root visibility/composite-op/isolation/name/opacity) and a cropped 148×221 thumbnail. `scripts/validate-ora.py` strict 0.0.6 structural validation flags those Krita exporter details; its independent Pillow reconstruction of Krita's own layer stack vs `mergedimage.png` has **max channel diff 2, mean 0.0019, 0 pixels over tolerance 2** (computed before structural failure; see `roundtrip-krita-validation.json`).
- **FabPoser recomposed output:** `fabposer-recomposed.ora`, 5,510,477 bytes, sha256 `d76516e91c30c9bc1797c3b82c1ae47ac8623d6da6ded3d519f449541b85032f`; validator PASS (`fabposer-recomposed-validation.json`: composite maxΔ 2, meanΔ 0.0569, 0 pixels over tolerance 2).
- **Pixel diff** (`roundtrip-comparison.json`): Krita `mergedimage.png` vs FabPoser recomposed `mergedimage.png` visible RGBA: **max channel diff 1**, mean max-channel diff **0.1365**, pixels over 2 = **0**, over 5 = **0**, over 16 = **0** over 262,144 pixels; alpha max diff **1**, mean 0.0231, non-zero alpha pixels **96,500 on both**. Side-by-side + 16× diff heat sheet: `roundtrip-vs-fabposer-comparison.png`.
- **Hierarchy equivalence:** Krita `stack.xml` and FabPoser reopened tree have same nested group names, order and children; Krita layer opacity 0.6 preserved; group opacity 50% quantized to 0.498039 (difference ≤ 1/255).
