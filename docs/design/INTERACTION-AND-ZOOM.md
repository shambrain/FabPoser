# FabPoser interaction & zoom research (v0.5.2, 2026-12-17)

## Reported bug

Holding **Ctrl + mouse wheel** over the picture zoomed the application interface (browser page / WebView2
page zoom) instead of zooming the artwork.

### Root causes found

1. In **Tiefling Parallax / flat view**, the WebGL viewport had no wheel handler (wheel was only handled in
   Orbit mode), so the wheel event reached the browser/WebView2 default page-zoom behaviour.
2. In the **Windows desktop host**, WebView2's built-in zoom control was left enabled
   (`CoreWebView2Settings.IsZoomControlEnabled` defaults to true), allowing Ctrl+wheel / Ctrl+/- to zoom the
   whole WPF WebView page.
3. There was no global `wheel` capture guard on `window`, so Ctrl+wheel over side panels, titlebar or the
   body could still adjust interface zoom; 2D canvas zoom existed only when the pointer was over the canvas,
   and 2D wheel steps used a fixed 1.12 factor without normalizing `deltaMode` or trackpad pinch deltas.
4. Camera-mode zoom was invisible/missing on Tiefling: no persisted `viewZoom`, no camera-mode zoom HUD,
   no Ctrl+0/+/-, Shift+0/1 keyboard parity or double-click reset.

## Research performed

| Source | Finding applied |
|---|---|
| StackOverflow — *Chrome: Javascript prevent default Ctrl + MouseWheel behavior* / *Disable chrome pinch zoom with javascript* | Register a **non-passive, capture-phase** `wheel` listener on `window`/`document` and call `preventDefault()` when `e.ctrlKey` is true. Trackpad pinch arrives as `wheel` with `ctrlKey=true`, so the same guard protects both. |
| GitHub Gist — *Disable or Prevent Browser zoom on Ctrl+, Ctrl- and Ctrl + Mouse scroll* | Use the `{ passive: false }` wheel listener and prevent Ctrl+wheel default; keep application zoom inside the app. |
| Microsoft Learn — `CoreWebView2Settings.IsZoomControlEnabled` | Set `core.Settings.IsZoomControlEnabled = false` in the WebView2 host; documentation states this blocks Ctrl+wheel / Ctrl++/- / Ctrl+- user zoom while host `ZoomFactor` still works. |
| Microsoft Learn — `CoreWebView2Settings.IsPinchZoomEnabled` | Disable page-scale pinch in the desktop host; the app handles canvas pinch/zoom itself. |
| Figma Help — *Adjust your zoom and view options* | Adopt familiar design-tool conventions: Ctrl/Cmd+wheel zooms at the pointer, Shift+0 = 100%, Shift+1 = zoom-to-fit, +/- zoom steps, visible zoom percentage and reset. |
| Microsoft Fluent 2 — Accessibility / Keyboard interactions | Provide accessible labels, tooltips with shortcuts, visible keyboard focus, a visible focusable zoom HUD, and keyboard-equivalent paths for every wheel action. |

No proprietary code/assets from the sources were copied; only standard platform APIs and interaction patterns were applied.

## Implementation

- **Global browser-zoom guard (`src/App.tsx`)**:
  - `window.addEventListener('wheel', handler, { passive: false, capture: true })` calls `preventDefault()`
    whenever `ctrlKey` or `metaKey` is held — mouse wheel and trackpad pinch can no longer zoom the UI.
  - Capture-phase keyboard guard prevents Ctrl/Cmd `+`, `=`, `-`, `_`, `0` browser zoom and routes them to
    the active picture instead: zoom in/out and reset to 100%.
  - Figma-style `Shift+0` (100%) and `Shift+1` (fit/reset) shortcuts in the active view (ignored while typing
    or when a modal is open).
- **Camera-mode picture zoom**:
  - New persisted `ParallaxSettings.viewZoom` (default 1, sanitized 0.25–8, included in lock snapshots and
    in `ViewportEngine` fit/export math) renders through the same deterministic mesh/camera transforms.
  - **Tiefling wheel / Ctrl+wheel** zooms the artwork smoothly; **Orbit mode** continues to zoom the real
    camera; locked/frozen views ignore zoom changes and exports preserve the frozen zoom.
  - **Viewport zoom HUD** (bottom-right): accessible `−`, `100%` reset and `+` buttons with tooltips;
    Inspector adds a **View zoom** slider with percentage readout; status bar shows current zoom.
  - Double-click resets Tiefling zoom (and Orbit front view as before); `F` resets camera/canvas framing.
- **2D mask/depth/layers canvas**:
  - Ctrl+wheel, wheel and trackpad pinch zoom smoothly **around the cursor** using normalized exponential
    wheel math (`src/lib/zoom.ts`), preserving the source pixel under the cursor.
  - Ctrl+0 resets zoom to 100%; double-click resets zoom and pan; hints updated; status bar shows zoom.
- **Desktop WebView2 host**:
  - `IsZoomControlEnabled = false` and `IsPinchZoomEnabled = false` in `MainWindow.xaml.cs`, so the
    interface never scales; the web app handles picture zoom inside viewports/canvas.
- **CSS / accessibility**:
  - `overscroll-behavior: none` on html/body and `touch-action: none` on the WebGL viewport host prevent
    rubber-band/page pinch while keeping normal focus behavior.
  - Zoom HUD buttons use real `<button>` elements, `aria-label`s, disabled states at limits and tooltips
    showing Ctrl+wheel / Ctrl+0 / Ctrl++ shortcuts; focus ring inherits the Fluent-style 2px focus outline.

## Files touched

- `src/lib/zoom.ts`, `src/lib/zoom.test.ts` — normalized wheel math, clamping, unit tests.
- `src/state/project.ts`, `src/state/editorReducer.ts` — `viewZoom`, limits, sanitize, lock handling.
- `src/renderer/ViewportEngine.ts`, `src/renderer/viewSnapshot.ts` — Tiefling view zoom live + locked + export.
- `src/components/Viewport.tsx`, `Inspector.tsx`, `EditorCanvas.tsx`, `StatusBar.tsx`, `HelpDialog.tsx`, `App.tsx` — input paths, HUD, shortcuts, hints.
- `desktop/FabPoser.Desktop/MainWindow.xaml.cs` — disable WebView2 page zoom/pinch.
- `src/styles.css` — zoom HUD styling and overscroll/touch guards.

## Verification

- `npm run test`: **18 files / 119 tests passed** (new zoom math tests + viewZoom sanitize test).
- `npm run e2e`: **79/79 checks passed**, including:
  - Ctrl+wheel over Tiefling zooms picture (e.g. 100%→143%), `wheel` default prevented, DPR/viewport scale/interface width unchanged.
  - Ctrl+wheel over UI chrome changes neither interface zoom nor picture zoom.
  - Ctrl+0 resets Tiefling, Orbit and Mask canvas zoom to 100%.
  - Viewport zoom HUD buttons zoom in and reset.
  - Ctrl+wheel over Orbit zooms camera (100%→143%) while interface scale stays unchanged.
  - Ctrl+wheel over Mask canvas zooms around cursor (100%→143%) and Ctrl+0 resets.
- `npm run typecheck`, `npm run build`, `npm run format:check`: pass.
- `npm run desktop:build`: pass (0 warnings/errors) with WebView2 zoom controls disabled.
- Benchmark: ~59.9 fps on AMD RX 6700 XT ANGLE D3D11; zooming does not add per-frame allocations.
