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
  diff previews, versioned `.fabposer` projects with hash verification, transparent or solid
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
npm run test                # Vitest unit suite (53 tests)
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
| ONNX Runtime Web worker + job client | `src/worker/depthWorker.ts`, `src/worker/depthClient.ts` |
| Pinned model registry + fetch script | `src/models/depthAnything.ts`, `scripts/fetch-model.mjs` |
| Desktop host | `desktop/FabPoser.Desktop/` |
| FigCraft design source + handoff | `design/FabPoser.figcraft`, `docs/design/` |
| Evidence (screenshots, benchmark, desktop log) | `docs/evidence/` |

## Known limitations (honest scope)

- A single image + depth map is a 2.5D surface. Orbit mode cannot reveal hidden sides or the back;
  movement is bounded with warnings and amber gap diagnostics. It is not a 3D model.
- Stereo display modes, manual mask/depth painting, See-through anime layer decomposition,
  PSD import, occluded-region inpainting and installer/signing are not implemented yet.
- Native DirectML/CUDA inference is not implemented; the only automatic depth path is ONNX
  Runtime Web (WebGPU validated, WASM fallback).
- The desktop host capture in `docs/evidence/desktop-app.png` shows DPI-scaled cropping in the
  remote 125% session; browser E2E verifies layout at 1440×900.
- Photoshop-style full TIFF/PSD import and EXIF orientation handling are not implemented; PNG,
  JPEG and WebP are supported with pixel limits (8192 px side, 32 MP).

See [docs/EXECUTION-STATE.md](docs/EXECUTION-STATE.md) for observed commands, results and hashes.
