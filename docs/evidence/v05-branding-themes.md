# FabPoser v0.5 branding, settings & themes evidence (2026-12-17)

## Implemented
- **App icon:** Fposer Icon.jpeg derived into `public/branding/fposer-icon.png` (512),
  `favicon.png` (64), `fposer-icon-192.png`, and desktop `Assets/fposer-icon.ico` (16–256
  multi-size) used as WPF `ApplicationIcon` and window `Icon`. Used in titlebar logo, empty
  dropzone mark, Settings/About hero and favicon link.
- **Project icon:** projectfile.png derived into `public/branding/project-file.png` (512),
  `project-file-256.png`, used in titlebar project subtitle, empty document card, project drop hint,
  and packaged as `desktop/FabPoser.Desktop/Assets/project-file.ico` + `.png` for project files.
- **Background:** 3dman_upscaled_4x.png optimized to `public/branding/app-background.jpg`
  (1920×1920, 166 KB) and rendered as a full-window blurred backdrop (default 3 px blur, 80%
  visibility) with slow 46 s drift motion and theme-aware veil behind glass shell panels. Settings
  → Background exposes motion toggle, blur 0–16 px, visibility 20–100% and reset; preferences
  persist locally; `prefers-reduced-motion` disables drift.
- **Themes (6):** default **Fposer Ember** sampled from Fposer icon (`#1D1E22`, `#FD8F04`,
  `#FFB214`, `#FDC319`, `#FADD5B`, `#F2EBD8` → charcoal/orange/yellow/cream tokens), classic
  **Dark** and **Light** unchanged, plus research-inspired **Midnight Aurora** (violet/cyan),
  **Ledger Warmth** (cream/sage/terracotta) and **Obsidian & Gilt** (black lacquer/gold/jade).
- **Settings dialog:** new Settings titlebar button; tabs Themes / Background / About; Help dialog
  links to About. Full theme grid with previews/swatches/research notes; About shows Fposer icon,
  version 0.5.0, local-first notes, **"FabPoser created by"** above the supplied DEVEG logo
  (`public/branding/deveg-logo.png`, trimmed to content on a light plate for dark-theme legibility).
- **Desktop host:** updated to Ember `#101114` startup surface with Fposer icon, app/window icons,
  and project-file icon assets included in output.
- **Research:** `docs/design/BRANDING-AND-THEMES.md` documents Dribbble references (fintech dark +
  orange accents, Movie App green/violet, Envelope warm ledger palette, Dark Mode design-system
  palette, healthcare light subtle gold, logistics status accents) and original token derivation.

## Verification
- `npm run format:check`: pass.
- `npm run typecheck`: pass, 0 errors.
- `npm run test`: 17 files, **119/119 tests passed** (`src/theme/themes.test.ts` adds 4 tests;
  existing suites retain v0.3/v0.4 coverage).
- `npm run build`: pass (Vite 8.4.3, app JS ~985 kB, CSS ~52 kB, worker ~426 kB).
- `npm run e2e`: **80/80 checks passed** (v0.3/v0.4 regressions + v0.5 branding/backdrop/themes/
  about checks; 59.9 fps benchmark on RX 6700 XT, ANGLE D3D11).
- `npm run desktop:build`: pass, 0 warnings, 0 errors (icon resources included; version 0.5.0).
- Desktop host launch with `--log/--screenshot/--smoke-save-path/--exit-after-screenshot`:
  WebView2 loads local `dist/`, screenshot saved, atomic smoke save `save-ok`.

## Evidence files
- `docs/evidence/v05-app-ember.png` — default Ember workspace with Fposer icon, project icons and
  3dman backdrop.
- `docs/evidence/v05-settings-themes.png` — Settings Themes tab with 6 theme cards.
- `docs/evidence/v05-settings-about.png` — Settings About tab with "FabPoser created by" + DEVEG logo.
- `docs/evidence/v05-desktop-log.txt`, `v05-desktop-app.png` — desktop host launch/smoke.
- `docs/design/BRANDING-AND-THEMES.md`, `docs/design/v05-settings-themes.png`,
  `docs/design/v05-about-credits.png` — research, FigCraft page 05 exports.

## v0.5.1 fix: Light theme dark-surface regression
- Root cause: new dark glass tokens (`--bg-panel-glass`, `--bg-titlebar-glass`, `--bg-status-glass`, backdrop veil) were defined only at `:root`; Light inherited the dark values over light text tokens.
- Fix: explicit light glass/backdrop tokens in `:root[data-theme='light']` consistent with light-mode research (soft blue-grey neutrals, ink text, cobalt accent; avoids pure white large areas). Ledger Warmth already had warm glass tokens.
- Regression check added to E2E: switches to Light and asserts computed panel/title luminance > 0.85 and text luminance < 0.35; screenshot `docs/evidence/v05-light-theme.png`; E2E now 80/80 checks.
## v0.5.2 interaction & zoom fix (2026-12-17)

- **Bug fixed:** Ctrl+wheel zoomed the browser/WebView2 interface instead of the picture. Root causes: no Tiefling wheel handler, WebView2 zoom controls left enabled, no capture-phase global Ctrl+wheel guard, fixed 2D wheel steps, and no persisted camera view zoom.
- **Implemented:** global non-passive capture `wheel` preventDefault for Ctrl/Cmd (mouse + trackpad pinch) and Ctrl/Cmd +/-/0 keyboard guard; WebView2 `IsZoomControlEnabled=false` + `IsPinchZoomEnabled=false`; new persisted `ParallaxSettings.viewZoom` (0.25–8, locked snapshots + export supported); smooth normalized exponential wheel zoom (`src/lib/zoom.ts`) for Tiefling, Orbit and 2D mask/depth/layers canvas (cursor-anchored in 2D); viewport zoom HUD (− / % reset / +), Inspector View zoom slider, status-bar zoom; Ctrl+0 reset, Ctrl +/- zoom, Shift+0/1 Figma-style 100%/fit, double-click reset, F frame; accessible labels/tooltips/focus and overscroll/touch-action guards.
- **Research documented:** `docs/design/INTERACTION-AND-ZOOM.md` (Chrome Ctrl+wheel/pinch preventDefault patterns, WebView2 zoom settings docs, Figma zoom shortcuts, Fluent 2 accessibility/keyboard interactions).
- **Verified:** unit tests 18 files / 119/119 pass; E2E 80/80 checks pass including Ctrl+wheel over Tiefling/Orbit/Mask and over UI chrome, interface scale unchanged, Ctrl+0 reset, zoom HUD; typecheck/build/format pass; desktop build pass 0 warnings/errors; benchmark ~59.9 fps. Evidence: `docs/design/INTERACTION-AND-ZOOM.md`, updated `docs/evidence/v05-e2e-evidence.json`, `docs/evidence/v05-app-ember.png`.
## v0.5.3 project extension rename (2026-12-17)
- Project files now save with the `.fposer` extension (suggested filename, titlebar open-project copy, drop hint, Help/About copy, file input accept, native Save dialog default extension/filter). Desktop Save dialog filter: `Fposer project (*.fposer)` with a Legacy FabPoser project (`*.fabposer`) option.
- Backward compatibility preserved: legacy `.fabposer` files still open, can be dropped, and are accepted by the Open dialog; internal manifest format/schema IDs are unchanged.
- E2E: **80/80 checks passed** (added `.fposer` save filename assertion and legacy `.fabposer` reopen check); unit tests 119/119; typecheck/build/format pass; desktop build 0 warnings/errors (version 0.5.3).