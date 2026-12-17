# FabPoser v0.5 independent review & resolution record (2026-12-18)

## Reviewer context

- An actual independent ownWork OpenChamber session was created and completed in a separate context:
  - session id `ses_d7a384aa2ffeUlaxH0SYQVKMHr`
  - title: **FabPoser v0.5 independent code review**
  - agent: `build`; model: `opencode-go/minimax-m3` (different from the implementing session's model)
  - task: read-only review of commit **`8f5b512`** (`feat/v0.5-stereo-parity`) against **`5b270ad`**
    (v0.5.3), with instructions not to modify files or commit.
- The reviewer returned a real report ("Approve with required fixes"): **0 Critical**, **1 High**,
  **1 Medium-High**, **3 Medium**, **3 Low** findings.
- Reviewer checks actually run: `npm test` 19 files / 135/135 (at reviewed commit),
  `npm run typecheck` clean, `npm run build` clean, full `node scripts/e2e.mjs` 106/106 checks
  (Chrome 159 / AMD RX 6700 XT / WebGPU DA2 FP16), `git diff --quiet 8f5b512 -- src/ scripts/`
  identical, Python validator fixtures PASS (`maxΔ 0`), Krita round-trip evidence, live-viewport
  screenshots, pixel inspection of anaglyph straight-alpha, control-character XML parse failure,
  and upstream Tiefling parity review. The reviewer restored `docs/` after its e2e run and made no
  source changes.

## Findings and resolutions

| ID | Severity | Finding | Resolution / evidence |
|---|---|---|---|
| H1 | High | **ORA export can produce unopenable `stack.xml`.** `xmlEscape` handled `& < > "` but not XML 1.0 illegal control characters; `sanitizeScene` kept C0 controls inside layer/group names, so a name such as `Bad\u0007Name` was written raw and ElementTree/Krita reject the file while export reports success. | **Fixed.** `src/lib/openRaster.ts` strips `U+0000–U+0008`, `U+000B`, `U+000C`, `U+000E–U+001F`, `U+FFFE`, `U+FFFF`, and also escapes `'` as `&apos;`. `src/state/editing.ts` adds `sanitizeSceneText`, used by layer/group sanitize, `sceneFromMask`, and layer-renames in `LayersPanel`, so project scene hashes round-trip identically. New unit test + independent fixture `control-characters.ora` validate with ElementTree/Pillow (`maxΔ 0`) and open/export in Krita (`maxΔ 0`). |
| M1 | Medium-High | **Hypothesis: FSBS live preview crops the top/bottom 25% of each eye.** Reviewer read the quad's 0.5 Y-scale as restricting shader `vUv.y` to `[0.25, 0.75]`. | **Not reproduced; no crop fix applied.** Independently checked the shader and live canvas: `vUv` is a vertex varying spanning 0..1 over the quad regardless of mesh scale; the composite quad displays each half-resolution eye target at half height. Live canvas alpha measurement on the synthetic character gave FSBS bounds `x 114–880, y 304–750` on a 1024² capture (`171,163` nonzero pixels) — the complete character at 0.5× height with source margins intact (a middle-50% crop would touch the quad edges near y≈256/768 and remove horns/feet). Added regression E2E check *"FSBS live preview shows the complete character uniformly at half scale (no top/bottom crop)"* and evidence screenshot `docs/evidence/v05-stereo-fsbs.png`. |
| M2 | Medium | **Stereo is silently inert when no depth mesh exists:** both eye targets render the same flat image while UI labels stereo as active; HSBS/FSBS duplicate identical halves and Anaglyph has zero separation. | **Fixed.** When depth is absent the reducer resets `stereoMode` to `full` on source replacement, depth removal and depthless project load (strength/swap preserved); Inspector disables mode/strength/swap/reset and shows `stereo-no-depth` ("Depth map required"); viewport bar buttons disable; Export dialog hides the stereo selector and shows `export-stereo-no-depth`; `ViewportEngine` live requires `depthRenderable` and isolated export requires `this.meshData`; `App` labels effective mode using `depthRaw !== null`. Unit reducer tests + E2E checks verify removing depth resets to Full, disables all controls/bar, hides export stereo, and depthless export stays 512×512 mono `_parallax_view.png`. |
| M3 | Medium | **ORA nested-group stack order can reorder non-contiguous siblings (latent):** grouping non-contiguous members by min index moves lower members above intervening root layers. | **Fixed.** `buildOpenRaster` checks each group's descendant topDown indices for a contiguous interval. If any group is non-contiguous, it falls back to a flat stack sorted by `topIndex` (propagating hidden-ancestor visibility to layers) so XML order always matches the compositor; contiguous nested groups keep nested `<stack>` output. Unit test with `C,B,A` non-contiguous split + hidden ancestor, fixture `non-contiguous-groups.ora` passes independent validation (`maxΔ 0`) and Krita open/export (`maxΔ 0`). |
| M4 | Medium | **Artwork in `FposerLabs/` and loose local originals are untracked but not gitignored**, risking accidental commit in a stray `git add -A`. | **Fixed.** `.gitignore` now blocks `FposerLabs/`, `3dman.jpeg`, `3dman_upscaled_4x.png`, `DEVEG LOGO.png`, `Fposer Icon.jpeg`, `Gemini_Generated_Image_7b56f9026f9ba4ed.jpeg` and `projectfile.png`; originals remain local and untracked. |
| L1 | Low | **Upstream default eye separation is ~10× stronger than FabPoser's 0.04 default.** Upstream `mouseXOffset = 0.2` on view 2 becomes `2 * 0.2 = 0.4` raw pointer separation before focus/sensitivity scaling; 0.4 is the top of FabPoser's range. | **Documented (product decision).** The v0.5 stereo parity notes in README/docs and `docs/TIEFLING-ADAPTATION.md` now state that default 0.04 is intentionally subtler; range max 0.4 approaches upstream's default; UI keeps the "presentation, not reconstruction" note. Default/range remain as specified. |
| L2 | Low | **FSBS export layout differs from upstream's CSS-transform output:** upstream applies `scale(0.5)` to a 200vw grid (squeezed both axes in display); FabPoser exports two unsqueezed full-resolution eyes adjacent at 2× combined width. | **Documented as a presentation difference.** Parity notes explain HSBS/Anaglyph match upstream geometry while FSBS prioritizes full-resolution adjacent eyes and the live preview fits the combined image at half height; no false pixel-identical CSS claim. |
| L3 | Low | `xmlEscape` did not escape apostrophes (harmless with double-quoted attributes). | **Fixed** with `&apos;` escaping and covered by the control-character/apostrophe test. |

### Notes on reviewer residual risks

- **OpenRaster 0.0.6 sourcing:** the implementing session fetched the official
  `https://openraster.org/baseline/file-layout-spec.html` and
  `https://openraster.org/baseline/layer-stack-spec.html` pages (both returned page titles
  "OpenRaster Specification version 0.0.6") plus the linked RELAX NG schema; the format version
  `0.0.6` and isolation attribute added in 0.0.4 are documented in
  `docs/evidence/v05-ora-interoperability.md`.
- **Performance memory numbers:** `docs/evidence/v05-performance.json` reports Chromium
  `performance.memory` JS heap, not GPU VRAM, and is labelled as browser-reported heap.
- **Artwork harness:** `scripts/evaluate-artwork.mjs` depends on local untracked `FposerLabs/` and
  preview port 4173; it is a developer evaluation tool, not CI, and its outputs are ignored.

## Re-verification after fixes (observed)

- `npm run format:check`: pass.
- `npm run typecheck`: pass (0 errors).
- `npm test`: **19 files / 138/138 tests passed** (new tests: ORA control characters/apostrophes,
  non-contiguous fallback, depth-requirement reducer resets/depthless project load).
- `npm run build`: pass (Vite 8.4.3).
- Independent ORA validator: **7/7 fixtures PASS**, composite reconstruction `maxΔ 0`
  (`docs/evidence/v05-ora-independent-validation.json`); Krita 5.3.2.1 CLI open/export **7/7
  maxΔ 0** (`v05-ora-krita-validation.json`); app E2E ORA export passes (`maxΔ 1`, 0 pixels over
  tolerance 2, merged equals exact front with 0 mismatched bytes).
- `npm run e2e` against rebuilt `dist/`: **110/110 checks passed** (29 stereo checks, including
  FSBS live bounds, no-depth reset/disable/export fallback, lock/reopen/persistence, ORA
  independent parser, all prior v0.3/v0.4/v0.5 regressions); benchmark 59.9 fps mono, all stereo
  modes 59.9 fps; `docs/evidence/v05-stereo-e2e.json`, `v05-e2e-evidence.json`, `v05-performance.json`.
- `npm run desktop:build`: pass, 0 warnings, 0 errors. Desktop WebView2 host launched with
  `--log/--screenshot/--smoke-save-path/--web-root/--exit-after-screenshot`: exit 0, navigation
  completed, DOM probe `ready:true, hostBridge:true, dropzone:true`, screenshot saved to
  `docs/evidence/v05-desktop-app.png`, atomic smoke save wrote 70 bytes to
  `tests/e2e-output/v05-host-smoke.png`; log in `docs/evidence/v05-desktop-log.txt`.
- Final screenshots: `docs/evidence/v05-stereo-hsbs.png`, `v05-stereo-fsbs.png`,
  `v05-stereo-anaglyph.png`, `v05-stereo-comparison.png`; FigCraft page 06 exports
  `docs/design/v05-stereo-parallax.png`, `v05-ora-nested-groups.png`; editable
  `design/FabPoser.figcraft` saved (SHA-256 `DF892DAFA7F3BBC55D13E5A32EC8875A131B021E05AE8126ECC1C7A0530C059A`
  after page-06 text sync).
