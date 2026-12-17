# FabPoser

**Move the camera. Keep the artwork.**

FabPoser is a local-first Windows desktop editor that turns an existing 2D character
illustration into a controllable 2.5D scene. The original source image is immutable:
depth maps, expanded depth maps and camera views are derived assets, and moving the camera
renders from those assets instead of regenerating the character.

Current implementation (v0.2.0 vertical slice):

- **Tiefling Parallax** — fast cursor-driven shader displacement over a dense textured depth
  mesh. Adapted from [Tiefling](https://github.com/combatwombat/tiefling) at revision
  `90095524e6f7b7b806e67a7379054c66d1b64a44` (MIT, Copyright (c) 2024 Robert Gerlach).
- **Orbitable 2.5D** — separate renderer using a real bounded perspective camera orbiting an
  explicit pivot over the same image/depth assets, with gap diagnostics and range warnings.
- **Exact Front** — untouched source pixels with pixel-identical front export.
- **Depth Anything V2 Small** via ONNX Runtime Web in a dedicated worker: WebGPU is attempted
  only after a real adapter probe + validated inference; WASM is the fallback. Missing model,
  failure, cancelled and stale jobs are handled without blocking the editor.
- Custom grayscale or Turbo-palette depth-map import, improved depth expansion, raw/expanded/
  diff previews, versioned `.fposer` projects with hash verification, transparent or solid
  PNG export, dark/light themes, clean preview, undo/redo, keyboard shortcuts.
- Thin Windows desktop host in `.NET 10 WPF + WebView2` (`desktop/FabPoser.Desktop`).

Product intent and constraints live in [docs/PRODUCT-SPEC.md](docs/PRODUCT-SPEC.md),
[docs/TIEFLING-ADAPTATION.md](docs/TIEFLING-ADAPTATION.md),
[docs/IMPLEMENTATION-ROADMAP.md](docs/IMPLEMENTATION-ROADMAP.md) and the ADRs in `docs/adr/`.
Current verification evidence is recorded in [docs/EXECUTION-STATE.md](docs/EXECUTION-STATE.md)
and `docs/evidence/`.

## Quick start (Windows, clean clone)

Prerequisites: Node.js 22+ (verified with 26.12), npm; .NET 10 SDK and the WebView2 Runtime for
the desktop host; Chrome/Edge for end-to-end tests.

```powershell
npm install                 # also copies ONNX Runtime Web files into public/ort
npm run fetch:model         # optional: downloads + verifies the 27 MB Depth Anything V2 Small ONNX model
npm run dev                 # browser dev server at http://localhost:5173
# or build and run the Windows desktop host:
npm run build
npm run desktop:build
.\desktop\FabPoser.Desktop\bin\Release\net10.0-windows\FabPoser.Desktop.exe
```

The model is **not committed** (git-ignored). Without it, the app still imports custom depth maps,
renders both modes and exports. `npm run fetch:model` downloads only the pinned Tiefling upstream
URL and verifies SHA-256 `df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22`.

## Verification commands

```powershell
npm run typecheck           # strict TypeScript, no emit
npm run test                # Vitest unit suite (115 tests)
npm run build               # tsc + Vite production build (dist/)
npm run fixtures            # regenerate synthetic test images (git-ignored)
npm run preview             # serve dist/ at http://localhost:4173 (needed for e2e)
npm run e2e                 # Playwright-core against the built app (Chrome + local GPU/WebGPU)
npm run format:check        # Prettier check
npm run desktop:build       # dotnet build -c Release
```

E2E writes screenshots and JSON results to `docs/evidence/benchmark.json`. The script expects
`http://localhost:4173/` and Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`
(override with `FABPOSER_URL` / `CHROME_PATH`). It also expects the model file to be present for
the inference checks.

## Desktop host

`desktop/FabPoser.Desktop` loads the built `dist/` through a scoped WebView2 virtual host
(`https://fabposer.local`, CORS denied), blocks navigation outside local content, and handles
`saveFile` web messages with a native Save dialog and atomic temp-file replacement for projects
and PNG exports. In a browser, saving falls back to a local download; no network upload occurs.
See [docs/adr/0002-desktop-host-dotnet-webview2.md](docs/adr/0002-desktop-host-dotnet-webview2.md)
for the measured Tauri vs .NET host comparison (Rust toolchain absent in the recorded environment).

Diagnostics flags: `--log=<file>`, `--screenshot=<png> --exit-after-screenshot`,
`--smoke-save-path=<png>`, `--web-root=<dir>`, `--url=<dev server>`. Set `FABPOSER_DEVTOOLS=1`
to enable WebView2 DevTools.

## Architecture (short)

| Area | Path |
|---|---|
| React workspace, title bar, panels, dialogs | `src/App.tsx`, `src/components/` |
| Pure state reducer, history, stale-job rejection | `src/state/editorReducer.ts` |
| Versioned project manifest + validation | `src/state/project.ts` |
| PNG codec (exact 8-bit RGBA encode/decode) | `src/lib/png.ts` |
| Image/depth import, Turbo conversion, expansion, smoothing | `src/lib/image.ts`, `src/lib/depth.ts` |
| Model preprocessing/postprocessing | `src/lib/preprocess.ts` |
| Tiefling-compatible shader + math (pure, tested) | `src/renderer/tiefling-compat/` |
| Dense depth mesh builder (typed arrays) | `src/renderer/depthMesh.ts` |
| Three.js viewport (Tiefling, Orbit, flat, export, disposal) | `src/renderer/ViewportEngine.ts` |
| Orbit camera math (pure, tested) | `src/renderer/orbitCamera.ts` |
| ONNX Runtime Web worker + job client (protocol v3 lifecycle) | `src/worker/depthWorker.ts`, `src/worker/depthClient.ts` |
| Mask/depth editors, tiled history, unified reducer history | `src/lib/maskEditor.ts`, `src/lib/depthEditor.ts`, `src/state/editing.ts`, `src/state/editorReducer.ts` |
| Layered scene compositor + OpenRaster export | `src/lib/compositor.ts`, `src/lib/openRaster.ts` |
| See-through integration boundary/preflight | `src/models/seeThrough.ts` |
| Mask/Depth/Layers panels + 2D editor canvas | `src/components/{MaskPanel,DepthPanel,LayersPanel,EditorCanvas}.tsx` |
| Pinned model registry + fetch script | `src/models/depthAnything.ts`, `scripts/fetch-model.mjs` |
| Desktop host | `desktop/FabPoser.Desktop/` |
| FigCraft design source + handoff | `design/FabPoser.figcraft`, `docs/design/` |
| Evidence (screenshots, benchmark, desktop log) | `docs/evidence/` |

## Known limitations (honest scope)

- A single image + depth map is a 2.5D surface. Orbit mode cannot reveal hidden sides or the back;
  movement is bounded with warnings and amber gap diagnostics. It is not a 3D model.
- Stereo display modes, See-through anime layer decomposition (v0.4 ships only an explicit
  descriptor/preflight integration boundary; the current Windows 10 + RX 6700 XT environment fails
  preflight), PSD import/export and EXR are not implemented. OpenRaster (.ora) is the layered
  export format; PSD round-trip was not validated so it is not claimed.
- Manual mask/depth edits, layer transforms and cutouts operate on the source-size 2D canvas and
  the deterministic 2.5D compositor; moving a cutout reveals transparency and an amber gap
  diagnostic instead of inventing hidden pixels.
- Native DirectML/CUDA inference is not implemented; the only automatic depth path is ONNX
  Runtime Web (WebGPU validated, WASM fallback).
- The desktop host capture in `docs/evidence/desktop-app.png` shows DPI-scaled cropping in the
  remote 125% session; browser E2E verifies layout at 1440×900.
- Photoshop-style full TIFF/PSD import and EXIF orientation handling are not implemented; PNG,
  JPEG and WebP are supported with pixel limits (8192 px side, 32 MP).

See [docs/EXECUTION-STATE.md](docs/EXECUTION-STATE.md) for observed commands, results and hashes.


## v0.4.0 update (2026-12-17)

### Implemented
- Worker lifecycle hardening (protocol v3): init handshake, generation-tagged requests/responses, job IDs, stale generation/job rejection, recoverable vs fatal error classification, timeout/cancel by worker termination, init-timeout restart, busy-job guard in the worker, fresh generation after restart. Unit tests cover handshake, fatal restart, recoverable reuse, timeout restart, init timeout, stale events and model switching.
- Manual mask editor: immutable source pixels/alpha, separate mask buffer initialized from source alpha (or opaque fallback), soft 0-255 alpha, brush/eraser with size/hardness/opacity/flow and interpolated strokes, invert/threshold/feather/grow/shrink/edge-refine/background-key, import/export mask PNG, overlay previews, canonical pointer<->source transform independent of viewport/zoom/pan, 64 px tile before/after patches (single undoable op per stroke, bounded history), Escape cancels an in-progress stroke.
- Manual depth editor: raw/imported/user-edited/filtered/expanded/confidence assets kept separate; working depth map seeded from immutable raw; near/far/set/sample/smooth/sharpen/blur/flatten/erase brushes; source + depth-discontinuity + mask-guided edge-aware filters that do not leak across boundaries; region fill, remap/invert, cursor depth readout, near/far/edges overlays; 2K filter and 4K remap signature tests.
- Unified edit history: camera snapshots and mask/depth/scene commands share one deterministic undo/redo stack; scene commands store before/after clones; tiled patch commands restore only touched tiles; lock/freeze view still blocks camera undo while allowing edit undo.
- Layered 2.5D scene graph: versioned validated LayerScene with stable IDs, node types, provenance labels, per-layer visibility/lock/opacity/mask ref/source asset ref/transform/depth offset/revision/group, locked immutable original composite layer, cutout layer from mask using original pixels only, duplicate-by-reference, reorder/group/ungroup/delete, deterministic compositor, exact-front default-scene pass-through by reference, transparent disocclusion + amber gap diagnostic. Hidden pixels are never invented.
- Project schema v3: stores edited mask/working depth with SHA-256 hashes, scene graph, mode and selection alongside v2 fields; v1 and v2 fixtures migrate safely; future versions rejected; tampered/missing hashes and wrong buffer lengths rejected; source asset hash remains unchanged across edit/save/reopen/export.
- OpenRaster layered export (.ora): stored ZIP with mimetype first, stack.xml 0.0.3, per-layer RGBA PNGs (top-to-bottom order, names, opacity, visibility, lock), mergedimage.png and thumbnail. E2E verifies mergedimage.png RGBA equals FabPoser exact-front composite (0 mismatched bytes). PSD was not validated for real round-trip and EXR has no writer, so neither is claimed.
- See-through integration boundary: descriptor with pinned repo/component revisions, per-component licenses and inherited use restrictions, local preflight; current environment (Win10 19045, RX 6700 XT, no CUDA, ROCm not validated, Python 3.15 not 3.12 isolated) fails preflight honestly. No weights bundled/downloaded, no cloud fallback.
- UI: dedicated Camera/Viewport, Mask, Depth, Layers modes with mode bar, asset/layer tree on the left, 2D editor canvas in the center (zoom/pan/fit/100%/coordinate readout/overlay controls), tool/layer inspector on the right, undo/redo/Export, status bar with mode/tool/zoom/coordinates/unsaved; shortcuts 1-4, [ ], B, Esc, Ctrl+Z/Y. Existing v0.3 camera, freeze view, export dialog and exact-front behavior preserved.
- FigCraft page 04 added: v04-mask-editor, v04-depth-editor, v04-layers-ora frames; exports under docs/design/v04-*.png; editable file design/FabPoser.figcraft saved.

### Verification (observed)
- `npm run typecheck`: pass, 0 errors.
- `npm run test`: 17 files, 119/119 tests passed (new suites: canvasTransform, maskEditor, depthEditor, compositor, openRaster, seeThrough, editing/project v3; expanded worker lifecycle).
- `npm run build`: pass (tsc + Vite 8.4.3; app JS ~969 kB, worker ~426 kB, CSS ~38 kB).
- `npm run e2e` against preview build: **80/80 checks passed** (v0.3 + v0.4 regressions, v0.5 branding/themes/about checks).
- `npm run desktop:build`: pass, 0 warnings, 0 errors; desktop host launch/smoke evidence in docs/evidence/v04-desktop-log.txt.
- Headless Chrome benchmark: 60 fps average on AMD RX 6700 XT (ANGLE D3D11), DA2 FP16 WebGPU 1024 depth, 1024 mesh, Tiefling-compat.
- Unit signature tests ran edge-aware 2048x2048 filter and 4096x4096 remap in the Vitest Node process; canvas interaction stays responsive via dirty-rect overlay uploads and tiled history patches (full-image copy only at stroke commit boundaries, not per pointer event).

### Evidence
- docs/evidence/v04-e2e-evidence.json (65/65 checks, exports, benchmark, env)
- docs/evidence/v04-01-depth-editor.png, v04-02-layers.png
- docs/evidence/v04-verification.md, docs/evidence/v04-review.md
- docs/design/v04-mask-editor.png, v04-depth-editor.png, v04-layers-ora.png
- tests/e2e-output/v04-saved.fposer, v04-tampered-mask.fposer

### Known limitations
- Manual 2D editing and layer transforms are deterministic 2D/2.5D operations on a single source image; they do not recover hidden geometry. Disocclusion is shown honestly as transparency/gap diagnostics.
- See-through real inference is not available/validated on this machine; only the adapter boundary, preflight, license metadata and tests are shipped. No Torch/CUDA/ROCm stack was installed.
- PSD/EXR export not claimed; no Blender/Krita round-trip was performed for ORA beyond archive/XML/PNG/composite validation inside this environment.
- Desktop host native Save dialog interaction still remains a manual QA step; atomically written smoke save and WebView2 launch are verified.

## v0.5 branding, themes & settings update (2026-12-17)

### Added
- **Branding assets:** Fposer icon now drives the browser favicon, titlebar mark, empty dropzone, Settings/About hero and Windows `.exe`/window icon (`public/branding/fposer-icon.png`, `favicon.png`, desktop `.ico`). The supplied `projectfile.png` is the project icon in the titlebar/empty document card/drop hint and is packaged as `desktop/FabPoser.Desktop/Assets/project-file.ico` + `.png`. The supplied `3dman_upscaled_4x.png` is optimized to `public/branding/app-background.jpg` and rendered as a blurred, slowly drifting backdrop behind glass panels with a theme-aware veil. The supplied `DEVEG LOGO.png` is trimmed to `public/branding/deveg-logo.png` and shown on a light plate under **"FabPoser created by"** in Settings → About.
- **Settings dialog:** new `Settings` titlebar action with Themes / Background / About tabs (Esc closes; Help also links to About). Background tab controls motion toggle, blur 0–16 px and visibility 20–100%, persisted in `localStorage["fabposer-backdrop"]`; `prefers-reduced-motion` disables drift automatically.
- **Themes (6):** new default **Fposer Ember** sampled from the Fposer icon (charcoal `#101114`/`#1d1e22`, orange `#ff9f1c`/`#fd8f04`, yellow `#f5c542`/`#fdc319`, warm cream `#f2ebd8`), classic **Dark** and **Light** kept as-is, plus Dribbble-research-inspired **Midnight Aurora** (violet dusk + cyan), **Ledger Warmth** (paper cream + sage + terracotta) and **Obsidian & Gilt** (black lacquer + editorial gold + muted jade). Themes stored per project and locally; unknown/missing values migrate to Ember; old projects keep Dark/Light. Research sources and palette rationale are documented in `docs/design/BRANDING-AND-THEMES.md`.
- **Tests/E2E:** new theme/backdrop/theme-persistence unit tests and E2E checks for default Ember theme, branding assets, 6 themes switching, background motion/reset and About credit/DEVEG logo. Unit tests 17 files / 119/119 pass; E2E 80/80 checks pass (60 fps benchmark); typecheck/build/format pass; desktop build + launch verified.
- **Evidence:** `docs/evidence/v05-settings-themes.png`, `v05-settings-about.png`, `v05-app-ember.png`, `docs/design/BRANDING-AND-THEMES.md`, and updated `design/FabPoser.figcraft` page 05.
### Branding, Settings & themes (v0.5 update)
- Default **Fposer Ember** theme sampled from the supplied icon palette; classic **Dark** and **Light** retained; research-inspired **Midnight Aurora**, **Ledger Warmth** and **Obsidian & Gilt** added.
- **Settings** titlebar dialog with Themes / Background / About; About shows "FabPoser created by" above the supplied DEVEG logo.
- Branded app icon, project icon, favicon and blurred/moving 3dman backdrop (`public/branding/`); desktop host icon updated. Research notes: `docs/design/BRANDING-AND-THEMES.md`.
### Recent verification (v0.5 branding & themes)
- `npm run format:check`, `npm run typecheck`, `npm run build`: pass.
- `npm run test`: 17 files, 119/119 tests passed (new theme/backdrop/theme-persistence tests).
- `npm run e2e`: 80/80 checks passed; benchmark 59.9–60 fps on RX 6700 XT; v0.5 evidence screenshots `docs/evidence/v05-app-ember.png`, `docs/evidence/v05-settings-themes.png`, `docs/evidence/v05-settings-about.png`.
- `npm run desktop:build`: pass, 0 warnings/errors; desktop host icon/launch verified.
- Research and palette documentation: `docs/design/BRANDING-AND-THEMES.md`. FigCraft page 05 frames exported to `docs/design/v05-settings-themes.png` and `docs/design/v05-about-credits.png`.
### v0.5.1 Light theme fix (2026-12-17)
- Fixed Light theme dark surfaces: root glass tokens were dark and Light did not override them. Added explicit light glass/veil/base tokens and refined the Light palette using light-mode research (soft blue-grey neutrals instead of pure white, ink text, cobalt action, green/blue status). See `docs/design/BRANDING-AND-THEMES.md` → "Light theme repair & light-mode research".
- Added E2E regression check for Light computed panel/title/text luminance; E2E now **80/80** checks; unit tests 119/119; build/format/typecheck pass. Evidence: `docs/evidence/v05-light-theme.png`.
## v0.5.2 interaction & zoom fix (2026-12-17)

- **Bug fixed:** Ctrl+wheel zoomed the browser/WebView2 interface instead of the picture. Root causes: no Tiefling wheel handler, WebView2 zoom controls left enabled, no capture-phase global Ctrl+wheel guard, fixed 2D wheel steps, and no persisted camera view zoom.
- **Implemented:** global non-passive capture `wheel` preventDefault for Ctrl/Cmd (mouse + trackpad pinch) and Ctrl/Cmd +/-/0 keyboard guard; WebView2 `IsZoomControlEnabled=false` + `IsPinchZoomEnabled=false`; new persisted `ParallaxSettings.viewZoom` (0.25–8, locked snapshots + export supported); smooth normalized exponential wheel zoom (`src/lib/zoom.ts`) for Tiefling, Orbit and 2D mask/depth/layers canvas (cursor-anchored in 2D); viewport zoom HUD (− / % reset / +), Inspector View zoom slider, status-bar zoom; Ctrl+0 reset, Ctrl +/- zoom, Shift+0/1 Figma-style 100%/fit, double-click reset, F frame; accessible labels/tooltips/focus and overscroll/touch-action guards.
- **Research documented:** `docs/design/INTERACTION-AND-ZOOM.md` (Chrome Ctrl+wheel/pinch preventDefault patterns, WebView2 zoom settings docs, Figma zoom shortcuts, Fluent 2 accessibility/keyboard interactions).
- **Verified:** unit tests 18 files / 119/119 pass; E2E 80/80 checks pass including Ctrl+wheel over Tiefling/Orbit/Mask and over UI chrome, interface scale unchanged, Ctrl+0 reset, zoom HUD; typecheck/build/format pass; desktop build pass 0 warnings/errors; benchmark ~59.9 fps. Evidence: `docs/design/INTERACTION-AND-ZOOM.md`, updated `docs/evidence/v05-e2e-evidence.json`, `docs/evidence/v05-app-ember.png`.
### Project extension renamed to `.fposer` (v0.5.3)
- New project files are saved as `*.fposer` (Save dialog default extension/filter and project file icon assets updated).
- Legacy `*.fabposer` project files remain supported for opening, drag-and-drop and the native Open dialog; JSON schema/format identifiers are unchanged so existing projects keep working.
- Tests cover `.fposer` save filename/round-trip and legacy `.fabposer` reopen.