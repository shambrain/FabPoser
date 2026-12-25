# FabPoser

**Move the camera. Keep the artwork.**

FabPoser is a local-first Windows desktop editor that turns an existing 2D character illustration into a controllable 2.5D scene. The original source image is immutable: depth maps, masks, semantic layers, camera views and exports are derived assets, and camera motion renders from those assets instead of regenerating the character.

## Current feature branch: v0.11.0 rendered skeletal animation

v0.11.0 adds visibly rendered skeletal animation on `feat/v0.11-rendered-rig-animation` from verified v0.10.0 `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0`: hierarchical FK bones with bind/inverse-bind transforms and limits; linear-blend-skinned weighted meshes plus an implicit rigid-region mesh for mesh-less rigs; a deterministic two-bone IK solver with reachability and joint limits; rig/bone/joint/limit/weight/influence editing (including direct stage handles for bone rotation, joint pivots and IK targets); bone and camera track recording/playback with linear/step/bezier, loop and seek; flat-scene camera affine playback applied to stage, hit-testing and exports; transparent evaluated PNG frame-sequence export; binary v5 save/reopen; public synthetic humanoid/aircraft/creature fixtures with before/after/animated contact sheets; private FposerLabs character and aircraft rendered inspection; and measured Node/browser performance. Software WebGPU adapters (WARP/SwiftShader/llvmpipe/fallback) now route the depth worker to the portable WASM artifact, making GPU-less CI reliable. **Not implemented/claimed:** keyframed IK targets, general IK/pin constraint rendering, learned animation models or segmentation, true depth-based camera orbit inside Animation Lab, sprite-sheet/atlas/APNG/video export. Final clean-run playback measured ≈25 fps effective stage updates at 512 and ≈24.6 fps at 1024 (close to the nominal 24 fps threshold; an earlier concurrent-load run measured 23.9 fps), with 1024 frame export ≈1.1 s; details are in `docs/evidence/v011-README.md` and `docs/evidence/v011-performance.json`. Evidence: `docs/evidence/v011-README.md`, `v011-animation-e2e.json` (45/45), `v011-desktop-animation.json` (12/12), `v011-final-regression.md`, `v011-independent-reviews.md`; private outputs remain ignored under `FposerLabs/Reports/v011-corpus/`. The default Camera editor at `/` and existing v5 projects without animation open unchanged. The repository `design/FabPoser.figcraft` remains untouched because the configured FigCraft automation root excludes the repository.

### Motion Map first artist-first slice (2026-12-25)

The same PR #2 branch now adds a persistent, versioned Motion Profile (`fabposer-motion-profile` v1) inside the existing hash-verified animation bundle and makes **Artist mode** the default Animation Lab experience. Compatible characters receive stable Body/Head/Hand/Foot controls directly on the artwork; dragging a hand drives the existing two-bone IK solver, contextual bend switches the preferred elbow side, and **Stay in Place** keeps a planted contact fixed in scene/source pixels while the Body control moves. Bone hierarchy, joints, weights and the advanced timeline stay hidden behind `Settings → Advanced controls`, where the existing rig editor edits the same project data. Binary v5 save/reopen preserves handle corrections, bend preference and planted contact. Local observed verification: **54 test files / 373 tests**, build 97 modules, desktop build 0 warnings/errors, **Motion Map E2E 18/18**, v0.10 Animation E2E 43/43, v0.11 Animation E2E 45/45, built desktop Animation Lab smoke 12/12, existing browser E2E 165/165 local WebGPU rerun. Evidence: `docs/evidence/v011-motion-map-README.md`, `v011-motion-map-e2e.json`, `v011-motion-map-{artist,hand-dragged,reopened,advanced}.png`. **Not yet implemented/claimed:** Motion Board, Beat Strip, Motion Paths, Action Cards, Frame Deck/onion skin/pixel-art mode, hybrid hand-drawn cels, sprite-sheet/atlas/video export, AI model adapters or new model weights, per-project mode override, human artist panel, final CI for this slice, or independent review of this slice.

## Earlier milestone: v0.10.0 animation foundation

v0.10.0 added the isolated, additive **Animation Lab** foundation on `feat/v0.10-animation-foundation` from the verified v0.9.2 baseline `6f4716e62385e4977f8924811249254474626dcd`: canonical animation scene graph and additive binary v5 `animation` extension; deterministic semantic extraction with explicit color key, mask grow/shrink/feather refinement and bounded background-hole repair; object-specific rig templates (humanoid, mechanical/aircraft, prop, creature; rigid cutout default); deterministic keyframe evaluator/recorder; overlay-free frame export; bounded 2.5D turntable pose plans/capture helper; and a separate workspace at `/?workspace=animation` (or `#animation`). Two independent read-only reviews were completed and actionable findings fixed (`docs/evidence/v010-independent-reviews.md`). The default Camera editor at `/` and existing schema v5 projects without animation open unchanged. **No learned animation model weights were downloaded or executed; extraction is deterministic classical heuristics; turntable views are bounded 2.5D, not true 3D; 3D generation was not executed; rendered rig skin deformation and camera-track rendering were deferred to v0.11.** Evidence: `docs/evidence/v010-README.md`, `v010-final-regression.md`, `v010-independent-reviews.md`, `v010-animation-e2e.json` (43/43), `v010-benchmark.md` and `v010-artcraft-cli-handoff.md` (offline PhotoCraft/AniCraft CLI probe on synthetic frames). FigCraft companion design is in the authorized `I-Total-Transfer-FigCraft` root (`docs/design/v010-animation-workspace-handoff.md`); repository `design/FabPoser.figcraft` remains unchanged because the configured FigCraft automation root excludes the repository.

## Earlier milestone: v0.9.2 data safety, native security, Model Library and release hardening

v0.9.2 adds a dedicated **full-screen Model Library** over the still-mounted editor, application-owned persistent model downloads, project autosave/recovery and dirty-close protection, aggregate native-TLS memory accounting, least-privilege Windows ACL/path hardening, and isolated per-variant installer staging with manifest-bound verification. It is implemented on `feat/v0.9.2-data-safety-security-model-library` from the verified v0.9.1 main commit `0c51589d1cabef064a1f3fc2f3847ec8f1cb2da7`. It does **not** claim production signing, clean-VM installation, production remote-compute validation, human artist panel or v1.0 readiness; those external gates remain explicitly pending in `docs/evidence/v092-README.md` and `docs/evidence/v092-final-regression.md`.

- **Model Library (replaces the narrow Model Manager panel):** full-screen accessible modal with independent navigation (Overview, Available Models, Installed Models, Research & Unavailable, Storage & Paths), search/filter metadata, full pinned revision and SHA-256 copy controls, code vs weight licences, exact host paths, integrity verification, explicit delete confirmation, live progress/cancel/error/retry states and restart-time-only cache relocation documentation. Closing the library leaves active downloads running with a compact workspace indicator; only explicit Cancel or app exit aborts a download. First-run opens the same library. Details: `docs/evidence/v092-model-library-e2e.json` and `v092-live-desktop-model-download.json`.
- **Model downloads:** the verified real desktop flow was extended to **16/16** checks (pinned public GitHub artifact, progress, close-library survival, cancel, app restart, HTTP Range resume, SHA-256/size verification, exact installed path and Verify action, corrupt-partial sidecar rejection, explicit delete and project-data sentinel preservation); C# model-cache tests **22/22**. Model weights remain uncommitted and are installed only on explicit action.
- **Data safety:** dirty/saving/autosaving/saved/save-failed/recovery states; browser downloads are reported as **Download requested** and never falsely marked saved; bounded native/IndexedDB autosave recovery snapshot plus metadata; startup recovery prompt loads through the normal project parser and remains unsaved until explicit save; corrupt recovery fails honestly; New/Open/Import and native window close guard dirty work with Save/Discard/Cancel; explicit native saves remain atomic and recovery never overwrites a user destination. Evidence: `v092-data-safety-e2e.json` (13/13) and `v092-desktop-data-safety.json` (12/12).
- **Native security:** centralized `NativeTlsMemoryBudget` bounds request + response memory across concurrent native TLS operations; `WindowsAcl.EnsurePrivateDirectory` hardens model cache, recovery and host private directories to current user + SYSTEM + Administrators with inherited access protected; `NativePathSafety` validates canonical containment, ADS, reparse points, reserved device names and file/directory expectations for cache, recovery, sidecars and save destinations. Evidence: `v092-security-tests.json` (15/15), `v092-native-tls-rotation.json` (15/15), `v092-native-tls-security-and-altered-download.json` (15/15), `v092-native-tls-cancellation.json` (5/5).
- **Installer staging and release hardening:** deterministic isolated stage IDs (`<version>-online`, `<version>-offline`), temporary per-stage compile directories, removal of the variant's stale artifact before build, atomic publish only after compile/signing/manifest evidence, and `release:verify` binding build evidence, exact stage manifest (sorted paths/bytes/SHA-256), WebView2 pin/version and all staged PE signatures. Online and offline unsigned development builds and **16/16** host lifecycle checks (upgrade from retained fixture, associations/shortcuts, user-data preservation, uninstall) ran; final artifact hashes are recorded in `v092-final-regression.md`. Staged files contain no model weights or secrets. Production signing remains pending (`productionReady:false`); clean-VM/missing-WebView2 execution was not available.
- **FigCraft:** the configured FigCraft automation root excludes this repository, so `design/FabPoser.figcraft` was **not** modified. The intended Model Library page/handoff is in `docs/design/v092-model-library-handoff.md`; runtime screenshots are under `docs/evidence/v092-model-library-*.png` and are not FigCraft exports.

See `docs/evidence/v092-README.md`, `v092-final-regression.md`, `v092-independent-reviews.md` and `docs/EXECUTION-STATE.md`. v0.9.1 evidence and earlier checkpoints remain in their original `v06*`/`v061*`/`v08*`/`v09*` files.

Core capabilities retained from earlier milestones:

- **Tiefling Parallax** - fast cursor-driven shader displacement over a dense textured depth mesh. Adapted from [Tiefling](https://github.com/combatwombat/tiefling) at revision `90095524e6f7b7b806e67a7379054c66d1b64a44` (MIT, Copyright (c) 2024 Robert Gerlach).
- **Orbitable 2.5D** - bounded perspective camera around a pivot over the same image/depth assets, with gap diagnostics and range warnings.
- **Exact Front** - untouched source pixels with pixel-identical front export.
- **Depth Anything V2/V3 ONNX** in a worker: WebGPU only after real adapter/operation validation, WASM fallback; custom grayscale/Turbo depth import always works.
- **See-through anime reconstruction** - pinned upstream/models, isolated Python worker, normalized PSD packages, editable AI-inferred semantic layers, per-layer alpha/depth editing, `USER-CORRECTED` provenance and user review/correction.
- **Projects and export** - `.fposer` binary schema v5 and bounded legacy JSON compatibility, PNG/JPEG/WebP/Depth16/GLB/stereo/OpenRaster exports, dark/light themes, clean preview, undo/redo.
- **Windows desktop host** - .NET 10 WPF + WebView2 with native file dialogs, atomic streaming save, native TLS and user model cache.

Product intent and constraints live in [docs/PRODUCT-SPEC.md](docs/PRODUCT-SPEC.md), [docs/TIEFLING-ADAPTATION.md](docs/TIEFLING-ADAPTATION.md), [docs/IMPLEMENTATION-ROADMAP.md](docs/IMPLEMENTATION-ROADMAP.md) and the ADRs in `docs/adr/`. Current verification evidence is in [docs/EXECUTION-STATE.md](docs/EXECUTION-STATE.md) and `docs/evidence/`.

## Quick start (development, Windows)

Prerequisites: Node.js 22+ (verified with 26.12), npm; .NET 10 SDK; WebView2 Runtime for the desktop host; Chrome/Edge for E2E. Inno Setup 6.7.x is needed only to build the installer. Browser/worker tests that generate TLS test certificates or validate OpenRaster need Python 3.12+ with the minimal pinned test dependencies: `python -m pip install -r scripts/requirements-test.txt` (`cryptography==50.0.2`, `Pillow==13.0.0`; never bundled in the desktop app). CI uses `actions/setup-python@v5` Python 3.12 and sets `PYTHON=python` so Node tests resolve the configured interpreter.

```powershell
npm install                 # also copies ONNX Runtime Web files into public/ort
npm run fetch:model         # optional explicit model download; or:
npm run fetch:model -- --models-dir "$env:LOCALAPPDATA\FabPoser\Models" da2-vits-quant
npm run dev                 # browser dev server at http://localhost:5173
npm run build
npm run desktop:build
.\desktop\FabPoser.Desktop\bin\Release\net10.0-windows\FabPoser.Desktop.exe --packaged
```

The desktop app opens a first-run setup dialog on a fresh user profile; choose **Continue in manual / CPU mode** to edit without a model, or **Open Model Library** to install verified models explicitly. Models are never bundled or downloaded silently. Closing the Model Library does not cancel an active download; the workspace shows a compact progress indicator. The CLI supports `--models-dir <dir>`, `--remove <id>`, HTTP Range resume and SHA-256 verification.

## Build the Windows installer

> **v0.11.0 note:** version constants were bumped to `0.11.0`, but the installer build, signing integration and release verification were **not** rerun for v0.11.0 in this milestone; production signing/clean-VM gates remain pending. The v0.9.2 commands/evidence below are historical (built artifacts are ignored/not committed).

```powershell
npm run build
# Online WebView2 variant (explicit unsigned development mode because production signing credentials are pending):
node scripts/build-installer.mjs --skip-build --unsigned-development --evidence docs/evidence/v092-installer-build.json
# Offline WebView2 variant (bundled official ~295 MB standalone installer; use --skip-build to preserve the other variant):
node scripts/build-installer.mjs --skip-build --unsigned-development --webview2-mode offline --evidence docs/evidence/v092-installer-offline-build.json
# Artifacts: dist/installer/FabPoser-Setup-0.9.2[-offline]-x64.exe (ignored, not committed)
npm run release:verify -- --allow-unsigned-development --installer dist/installer/FabPoser-Setup-0.9.2-x64.exe --evidence docs/evidence/v092-release-verify.json
node scripts/installer-lifecycle-test.mjs --new-installer dist/installer/FabPoser-Setup-0.9.2-x64.exe --old-installer tests/e2e-output/installer/fixtures/FabPoser-Setup-0.9.0-x64.exe --out tests/e2e-output/installer/lifecycle-online --evidence docs/evidence/v092-installer-lifecycle.json
```
Production signing: set `FABPOSER_SIGN_MODE=artifact-signing` (dlib + metadata env) or `cert-store` (thumbprint/store/expected-subject env) and omit `--unsigned-development`; see `docs/evidence/v091-signing.md`. `node scripts/signing-integration-test.mjs` tests the signing pipeline with an ephemeral development certificate (not production; removed after test).

## Verification commands

```powershell
npm run format:check
npm run typecheck
npm run test                # Vitest unit/contract tests, including 737 MB persistence stress
npm run build
npm run preview             # serve dist/ at http://localhost:4173 (needed for e2e)
npm run e2e
npm run e2e:animation       # isolated Animation Lab v0.10 regression E2E (43 checks; self-starts preview on :4175)
npm run e2e:animation:v011  # v0.11 rendered rig/IK/camera/export/persistence E2E (44 checks)
python scripts/make-animation-contact-sheets.py  # public fixture before/after/animated contact sheets
npm run e2e:animation:corpus  # private FposerLabs rendered deformation inspection (outputs ignored)
npm run bench:animation     # Node + browser performance evidence (docs/evidence/v011-performance.json)
npm run bench:animation:private  # private 1024x1024 performance (ignored FposerLabs report)
node scripts/animation-corpus-experiment.mjs  # reproducible local corpus benchmark (private FposerLabs, ignored)
python scripts/artcraft-handoff-probe.py      # offline PhotoCraft/AniCraft CLI handoff probe on synthetic frames
npm run desktop:build

node scripts/desktop-v011-animation-test.mjs  # actual desktop WebView2 Animation Lab smoke (12 checks)
node scripts/desktop-v09-test.mjs            # first-run, hardware probe, Model Library, manual save/reopen
node scripts/desktop-v092-model-download-test.mjs  # live real model download/close-library/restart/resume/verify/delete (16 checks)
node scripts/desktop-v092-data-safety-test.mjs     # native autosave/recovery/close guard/destination safety
node scripts/model-library-e2e.mjs          # full-screen Model Library UX/accessibility/responsive browser checks
node scripts/data-safety-e2e.mjs            # browser save semantics/autosave/serialization/recovery checks
node scripts/signing-integration-test.mjs   # dev-cert signing/Inno SignTool/release verify integration (NOT production)
node scripts/native-tls-rotation-suite.mjs --evidence docs/evidence/v092-native-tls-rotation.json
node scripts/native-tls-security-suite.mjs --evidence docs/evidence/v092-native-tls-security-and-altered-download.json
node scripts/live-native-tls-cancel.mjs --evidence docs/evidence/v092-native-tls-cancellation.json
node scripts/installer-lifecycle-test.mjs   # real install/upgrade/uninstall on this host (see build section for v0.9.2 args)
```

Existing regression suites remain: `scripts/desktop-v06-test.mjs`, `desktop-real-package-test.mjs`, `desktop-large-project-test.mjs`, `desktop-legacy-boundary-test.mjs`, `desktop-native-tls-test.mjs`, `native-tls-security-suite.mjs`, `live-native-tls-cancel.mjs`, `live-native-tls-workflow.mjs`, and isolated `python -m unittest discover -s worker/seethrough -p "test_*.py"`.

E2E expects `http://localhost:4173/` and Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe` (override `FABPOSER_URL`/`CHROME_PATH`). GPU-less/CI runners can set `FABPOSER_E2E_DISABLE_WEBGPU=1` on `npm run e2e` to exercise the portable WASM depth fallback while keeping WebGL. Original artwork/model weights/certificates/large outputs stay git-ignored.

## Desktop host

`desktop/FabPoser.Desktop` loads the built web app through a scoped WebView2 virtual host, blocks external navigation, serves the separate user model cache through `https://fabposer-models.local`, handles atomic/chunked project saves, enforces native TLS chain/hostname/pin validation, supports `--packaged`, `--data-root=<dir>`, `--models-dir=<dir>`, `--project-file=<path>` (registered associations) and `--log` diagnostics. Model/source/project data stay under `%LOCALAPPDATA%\FabPoser` by default.

Diagnostics flags: `--log=<file>`, `--screenshot=<png> --exit-after-screenshot`, `--smoke-save-path=<png>`, `--smoke-project-save-path=<file>`, `--web-root=<dir>`, `--url=<dev server>`, test-only `--remote-debugging-port=<1024-65535>` and loopback-restricted `--tls-test-root=<ca.pem>`. `FABPOSER_DEVTOOLS=1` enables WebView2 DevTools.

## Architecture (short)

| Area | Path |
|---|---|
| React workspace, first-run, panels, dialogs | `src/App.tsx`, `src/components/FirstRunDialog.tsx`, `src/components/` |
| Hardware capability registry + model-manager policy | `src/models/hardwareCapability.ts`, `src/models/modelManager.ts` |
| Pure state reducer, history, stale-job rejection | `src/state/editorReducer.ts` |
| Binary v5 project + legacy JSON + stress tests | `src/state/projectBinary.ts`, `project.ts` |
| PNG/image/depth/export/compositor/OpenRaster | `src/lib/` |
| Tiefling/Orbit renderer + meshes | `src/renderer/` |
| ONNX depth worker/client | `src/worker/` |
| See-through provenance/package/transport/client | `src/models/seeThrough*.ts`, `src/models/registry.ts` |
| Desktop host (save, TLS, model cache, launch file) | `desktop/FabPoser.Desktop/` |
| Native C# tests | `desktop/FabPoser.Desktop.{NativeTlsTests,ProjectWriterTests,ModelCacheTests}/` |
| Isolated Python worker + normalizer + tests | `worker/seethrough/` |
| Windows installer | `installer/FabPoser.iss`, `scripts/build-installer.mjs`, `scripts/lib/signing.mjs`, `scripts/release-verify.mjs` |
| FigCraft design source + handoff | `design/FabPoser.figcraft`, `docs/design/` |
| Evidence | `docs/evidence/v091-README.md`, `v090-*` and historical `v0*` evidence |

## Known limitations (honest scope)

- A single image + depth map is a 2.5D surface; orbit mode cannot reveal hidden sides/back and bounds motion with warnings and amber diagnostics. It is not full 3D reconstruction.
- See-through upstream has no background semantic class; opaque backgrounds/effects can be dropped or mislabeled as `wings`/`objects`, and semantic omissions/translucency hallucinations occur. Review-only warnings and user correction are provided; no destructive class suppression or safe corpus-wide model fix is claimed.
- Only the AMD RX 6700 XT / Windows 10 ROCm 10.2 route is capability-validated community; NVIDIA/Linux/CUDA/Docker/BF16 remain unexecuted with static audit/runbook only. macOS/Linux desktop installers are not provided.
- Clean-machine/VM validation, production remote-host/second-machine TLS validation, live production certificate rotation, independent human artist panel, code signing, literal constrained-volume disk-full and electrical power-loss testing remain pending. Simulated fault/process-kill and controlled single-host integration are not substituted as those validations.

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

## v0.5 quality gate: stereo parity, OpenRaster 0.0.6 & real-art evaluation (2026-12-17; fixes 2026-12-18)

**Baseline note:** work was done on branch `feat/v0.5-stereo-parity` from local `5b270ad` (v0.5.3),
preserving the earlier branding/themes, Light-theme, Ctrl+wheel picture zoom and `.fposer`
extension commits. The gate was originally described against an older `bd9713c` baseline;
history was not rewritten and all prior user-requested features remain intact.

### Tiefling stereo presentation (Tiefling Parallax only)

- Added `src/renderer/stereo.ts` with pure, tested stereo math: Full (mono unchanged), HSBS
  (horizontally compressed half side-by-side), FSBS (full-resolution eyes adjacent at 2× combined
  width) and Anaglyph (red/cyan); strength default 0.04, range 0–0.4, eye swap, reset. Upstream
  Tiefling stereo display modes and opposing horizontal eye offsets are adapted under MIT
  attribution (see `THIRD-PARTY-NOTICES.md`).
- Live renderer renders two eye passes from the shared immutable source/depth geometry and texture
  into separate eye render targets, compositing in one shader. Anaglyph takes red from the left eye
  and green/blue from the right eye in straight colour space with union alpha, then re-premultiplies
  for the drawing buffer. Target textures/geometry are disposed on resize/replacement/close.
- Inspector gains a Stereo Display panel (mode, 3D strength, swap eyes, reset, effective
  combined/per-eye dimensions, honest "presentation not reconstructed binocular 3D" note); viewport
  gains a compact stereo mode bar. Controls are Tiefling-only, disabled while locked, and disabled
  with a "Depth map required" note when no depth map is loaded (state resets to Full mono).
- Export dialog shows the stereo selector (current view), effective combined/per-eye dimensions,
  combined-size limit validation, `_hsbs`/`_fsbs`/`_anaglyph` filename suffix and summary lines;
  without a depth map it hides stereo and stays Full mono.
- Lock View captures both eased eye states + stereo settings in `TieflingViewSnapshot`; locked export
  renders the exact frozen stereo state, survives viewport resize and is repeat-byte-identical.
  Exact Front ignores stereo and stays pixel-identical at source dimensions. Full returns to the
  byte-identical mono output path. Stereo mode/strength/swap persist in projects (old projects
  default to Full/0.04/false; invalid values sanitized) and are frozen while locked.
- `docs/evidence/v05-performance.json`: Chrome 159 headless, RX 6700 XT ANGLE D3D11, built app,
  512² synthetic fixture + DA2 FP16 WebGPU depth; all four modes measured 59.9 fps average,
  p95 16.8–16.9 ms, browser JS heap ~32.5–41.3 MB during the run (heap, not GPU VRAM).
- `docs/evidence/v05-stereo-e2e.json` + `docs/evidence/v05-stereo-comparison.png`: 29 stereo E2E
  checks passed (Full/HSBS/FSBS/Anaglyph, exact swap of HSBS halves with neutral pointer, FSBS live
  preview complete-character alpha bounds, effective dims/filenames, transparency, swap, lock
  freeze/repeatability, Exact Front invariance, reset, `.fposer` persistence/reopen, depthless
  fallback, comparison sheet built from actual exports).

**Stereo parity notes:** (1) FabPoser's default strength 0.04 (range 0–0.4) is intentionally
subtler than upstream Tiefling's dual-view raw pointer offset (`mouseXOffset` 0.2 on view 2 becomes
`2 * mouseXOffset` = 0.4 raw separation before focus/sensitivity scaling). At 0.04 the default
separation is roughly 10× subtler than upstream's default; 0.4 is the top of FabPoser's range and
approaches upstream's default. (2) HSBS and Anaglyph geometry match upstream; FSBS export keeps two
unsqueezed full-resolution eyes adjacent at 2× combined width (rather than upstream's CSS
`scale(0.5)` squeeze), and the live FSBS preview fits that 2×-wide combined image into the viewport
at half height. These presentation choices are documented under "Tiefling parity" rather than
claimed as pixel-identical CSS layout.

### OpenRaster 0.0.6 conformance & nested groups

- Writer now emits OpenRaster `version="0.0.6"` with root stack attributes omitted and nested
  `<stack name visibility isolation="isolate">` groups via optional `SceneGroup.parentId` (validated;
  cycles/dangling parents dropped). Hidden ancestor groups hide descendants in both XML and
  compositor; empty scenes emit a single transparent placeholder layer so the baseline stack is
  non-empty. Non-contiguous hand-built group members fall back to a flat stack (propagating hidden
  ancestor visibility) rather than silently reordering layers. XML 1.0 illegal control characters
  are stripped and apostrophes escaped in XML names/document title and scene sanitization/rename,
  so names round-trip through the scene hash and cannot produce malformed `stack.xml`.
- `scripts/validate-ora.py` independently parses archives with Python stdlib + Pillow (no FabPoser
  code): checks layout/XML/PNG/thumbnail/baseline attributes and rebuilds the isolated layer stack
  to compare `mergedimage.png`. Seven conformance fixtures (single, empty placeholder, multi
  opacity/mask/transform/hidden, nested groups hidden/visible at depth 2, large 1024×512 transparent,
  control-character names, non-contiguous groups) all pass with composite maxΔ 0; app E2E export
  passes with maxΔ 1 and 0 pixels over tolerance 2 (`docs/evidence/v05-ora-export-validation.json`,
  `v05-ora-independent-validation.json`).
- Krita 5.3.2.1 CLI opened and exported all seven fixtures pixel-identically (`maxΔ 0` vs merged),
  and nested-group ORA round-trip preserved group names, hidden visibility, opacity, x/y offsets
  and `edit-locked`. Krita's own output uses legacy draft 0.0.1 stack fields and an upscaled
  thumbnail (documented as a Krita caveat). Manual GUI click-through and GIMP/MyPaint/Scribus were
  not tested. Full details: `docs/evidence/v05-ora-interoperability.md`.

### Real-illustration evaluation

- Seven user-authorized local illustrations from untracked `FposerLabs/` (opaque square, large
  2164×2159, wide 2063×1286, transparent cutouts, 768² NPOT, soft partial-alpha) were imported into
  the built app with auto DA2 FP16 WebGPU depth. All 7 Exact Front exports were pixel-identical to
  source RGBA at native dimensions (0 mismatched bytes), source SHA-256/size/mtime stayed unchanged,
  `0` page errors, 59.9 fps live, bounded Orbit warning shown with `0` amber overlay pixels exported.
- Local visual review sheets and raw exports live only under ignored
  `tests/e2e-output/artwork-eval/` (private art is not committed); metrics/hashes/scenarios/license
  status are recorded in `docs/evidence/v05-artwork-evaluation.md` and
  `docs/evidence/v05-artwork-eval-results.json`. Reusable harnesses:
  `scripts/evaluate-artwork.mjs`, `scripts/build-artwork-sheets.py`. `.gitignore` now also blocks
  `FposerLabs/` and the loose local artwork originals from accidental staging.

### Independent review & fixes (2026-12-18)

- An independent ownWork reviewer session (separate context, configured model/agent; reviewed commit
  `8f5b512` vs `5b270ad`) returned "Approve with fixes": no Critical findings, 1 High (ORA
  malformed XML on control-character names), 1 Medium-High (FSBS live preview crop hypothesis),
  3 Medium, 3 Low. Findings and resolutions are recorded in `docs/evidence/v05-review.md`.
- Fixed: ORA XML control-character stripping/apostrophe escaping + scene name sanitization; stereo
  disabled/reset to Full without depth (reducer/UI/export/engine) and tested; non-contiguous ORA
  group flat fallback; `.gitignore` hardening for local artwork. The FSBS live crop hypothesis was
  independently re-measured (live canvas alpha bounds y 304–750 of 1024, uniform 0.5× height of the
  Full-mode character with source margins intact) and **not reproduced**; no crop fix was applied,
  and a live FSBS bounds regression check + screenshot `docs/evidence/v05-stereo-fsbs.png` were
  added. Low parity notes (upstream default strength scale, FSBS CSS-layout difference) are recorded
  above; apostrophe escaping was added.

### Design & FigCraft

- Page 06 "v0.5 Stereo, ORA & Evaluation" added to `design/FabPoser.figcraft` with frames
  `v05-stereo-parallax` and `v05-ora-nested-groups`; exported to
  `docs/design/v05-stereo-parallax.png` and `docs/design/v05-ora-nested-groups.png`.
- Final verification: `npm test` 19 files / 138 tests passed; `npm run format:check`, `typecheck`,
  `build`, `e2e` 110/110 (v0.3/v0.4/v0.5 regressions + stereo + ORA independent validation),
  `desktop:build` and desktop host launch/smoke save passed after the review fixes.


## v0.5.1 hierarchical layers, isolated group opacity & ORA interoperability (2026-12-19)

- **Schema v4:** `SceneGroup.opacity` (finite normalized 0..1) and `selectedNodeIds` persist in
  `.fposer`; v1/v2/v3 projects remain readable, v3 scene-hash migration accepts legacy group
  serialization, malformed persisted opacity is rejected safely. `.fposer` stays authoritative.
- **Canonical hierarchy API:** `src/lib/layerHierarchy.ts` exposes `applyHierarchyMutation` shared by
  toolbar, drag/drop, context menu and keyboard: create/new subgroup, group adjacent selection
  (preserving composite/order), ungroup, reparent inside/before/after/root, reorder, duplicate
  layer/group subtree, rename, visibility, lock, opacity, delete. Validation rejects cycles, invalid
  parents, source/locked moves/deletes/edits (including locked ancestor groups), cross-parent or
  non-contiguous grouping, invalid opacity and limits before commit, returning the unchanged scene.
  One drop/action is one `SET_SCENE` unified history entry; undo/redo restores hierarchy, order,
  visibility, lock, opacity and selection.
- **Isolated compositor:** group children render bottom→top to a transparent group buffer, group
  opacity applies once, nested isolated groups recurse independently, hidden groups cascade, depth
  stays bounded; untouched default scene still returns original source RGBA by reference.
- **Real layer tree UI:** nested indentation, expand/collapse per group + Expand/Collapse all,
  thumbnails, group icons, visibility/locks, CTRL/SHIFT multi-select, search/filter + ancestors,
  inline/context-menu rename, right-click actions, new group/subgroup, move into/out, duplicate
  group, opacity slider for layers/groups, HTML5 drag/drop before/after/inside/root with clear
  indicators, edge auto-scroll, cancelled drag cleanup, keyboard navigation/reorder/group/ungroup,
  and 100/125/150% layout checks. Legacy test ids/behaviours are preserved.
- **ORA 0.0.6 writer:** nested stacks now write normalized group `opacity` alongside visibility and
  `isolation="isolate"`, preserving names/order; non-contiguous fallback and XML sanitization remain.
  8 independent validation fixtures pass with maxΔ 0, including `group-opacity-nested.ora`; explicit
  capability matrix in `docs/evidence/v051-ora-interoperability.md`.
- **Interactive GUI interoperability:** Krita 5.3.2.1 GUI and GIMP 3.2.8 GUI (found at LocalAppData)
  were driven interactively on the actual exported ORA: inspected nested tree/order/thumbnails,
  expanded/collapsed, toggled child/parent visibility, changed group opacity (50%) and layer opacity
  (60%), hid/showed source, exported **new** ORA files (fixtures untouched), reopened the
  authoritative `.fposer` in FabPoser with equivalent edits and compared composites. Krita round-trip
  vs FabPoser recomposed: max channel diff 1, 0 pixels over tolerance 2, identical non-zero alpha
  count 96,500. GIMP round-trip preserves nested names/order/opacity attributes but its exporter
  omits `<image version>` and has a measured merged-image discrepancy (max 41, mean 1.21, alpha max 1)
  — disclosed as a GIMP 3 ORA exporter caveat. Evidence: `docs/evidence/v051-group-hierarchy.md`,
  `docs/evidence/v051-compositor-validation.json`, `docs/evidence/v051-krita/` (README, screenshots,
  hashes, comparison sheet), `docs/evidence/v051-gimp/`.
- **FigCraft:** page 07 "v0.5.1 Hierarchical Layers" added to `design/FabPoser.figcraft` with
  `v051-layer-tree-hierarchy` and `v051-layer-tree-states`; exports
  `docs/design/v051-layer-tree-hierarchy.png` and `v051-layer-tree-states.png`.
- **v0.6 See-through foundation implemented on branch `feat/v0.6.0-see-through`; real inference
  blocked (see v0.6 section below):** pinned upstream/models and LICENSE/NOTICE audit, model
  provenance registry, isolated Python worker/normalizer, worker/private-compute protocol and
  transport contracts, normalized package importer into editable `ai-inferred` semantic layers,
  schema v4 derived persistence, compositor/ORA export, Anime Reconstruction UI and FigCraft page
  08. No model weights are bundled/downloaded and no inference is claimed on unsupported hardware.

## v0.6.0 Anime Reconstruction foundation, licensing gate & verified blocker (2026-12-20)

**Status:** foundation shipped and verified; **real See-through model inference, real artwork
evaluation and live private-network transport are blocked/not performed** on this workstation.
The exact blocker is recorded in `docs/evidence/v06-backend-preflight.md` and
`docs/evidence/v06-inference-results.json` (Windows 10 19045 + AMD RX 6700 XT, no CUDA/validated
ROCm, Python 3.15.1/3.11 with no isolated 3.12 torch 2.8/diffusers/psd-tools runtime, no
verified weights, no paired compute host).

- **Pinned upstream and model provenance:** `shitagaki-lab/see-through` @
  `fc4440db7c076518e313f378e28b1504e9886a95` (Apache-2.0; actual paths at this revision are
  `inference/scripts/inference_psd_quantized.py` and `common/utils/*`, not the brief's older
  paths). All five model repositories are pinned individually with HF revisions, LFS weight
  SHA-256/sizes, license tags and inherited restrictions in `docs/evidence/v06-model-manifest.json`;
  verbatim LICENSE/NOTICE files are captured under `docs/third-party/see-through/`. See-through
  authors' issue #43 clarification is documented. No weights are bundled or auto-downloaded.
- **Model/provenance registry + explicit install flow:** `SEETHROUGH_MODEL_REGISTRY` records exact
  components; the Anime Reconstruction panel lists all component pins/terms and only reveals
  explicit manual upstream/weight install commands after the user checks the license-terms
  acknowledgment. This is not a checkbox substitute for terms; the terms and restriction summary
  are shown before acknowledgment.
- **Isolated Python worker foundation (`worker/seethrough/`):** versioned protocol v1 with pinned
  request validation, source hashing, weight size/SHA-256 verification, explicit argv (no shell),
  offline/minimal environment, per-job private directory, progress stages with job IDs, timeout and
  cancellation, source-aligned normalized package creation from actual upstream PSD contract
  (`<stem>.psd`, `<stem>_depth.psd`, `<stem>.psd.json`; square inference frame with recorded inverse
  alignment + exact geometry), independent Pillow validation, same-filesystem staged rename publish (never deleting existing targets) and cleanup/rollback on failure. Unit
  tests: 12/12 (`python -m unittest worker/seethrough/test_worker.py`).
- **Worker/private-compute contracts (`src/models/seeThroughProtocol.ts`, `seeThroughTransport.ts`):**
  bounded versioned schemas, stale-job rejection, HTTPS-only endpoint validation, pairing token
  (never saved in project JSON), explicit per-job transfer confirmation, fixed allowlisted API
  paths with generated auth headers, unauthenticated/cert/cancel/size handling. Certificate pinning
  is only accepted when a native transport enforces it; browser fetch cannot. No live private
  endpoint/server exists here; UI clearly disables it.
- **Normalized package importer + native scene (`src/models/seeThroughPackage.ts`):** validates
  manifest schema/upstream/model pins/source SHA-256/alignment/frame paths/PNG decode/depth
  grayscale/alpha/order/duplicate/reuse/unreferenced files before mutating; creates one undoable
  `See-through Reconstruction` group with `ai-inferred` `semantic-part` layers (`derivedRgba`,
  `layerDepth`, optional mask, full `seeThrough` provenance) above the immutable locked source.
  Reject/tamper leaves the scene untouched. Schema remains v4 with optional additive fields
  (`derivedRgbaBase64`, `layerDepthBase64`, `seeThrough`) verified by hashes on save/reopen;
  old v1?v4 projects still migrate/load. Compositor and OpenRaster export render derived layers
  with existing order/group opacity/transform/mask/depth semantics.
- **Anime Reconstruction UI (mode 5):** honest blocked local preflight, private endpoint contract
  validation, license/provenance details + ack-gated explicit install instructions, normalized
  package folder selection with before/after composite previews and semantic layer list, selective
  import/reject/undo, editable layers via existing v0.5.1 tools, camera/lock, save/reopen and ORA
  export. Tampered package source mismatch is rejected with an actionable error.
- **Verification after independent review fixes (observed):** `npm run format:check`,
  `npm run typecheck`, `npm test` (**23 files / 185 tests**), `npm run build`,
  `npm run desktop:build` (0 warnings/errors), `npm run e2e` (**152/152 checks**), real Windows
  desktop `node scripts/desktop-v06-test.mjs` (**7/7 checks**), Python worker tests (**12/12**),
  upstream preflight CLI exit 3 / `available:false`. Full evidence:
  `docs/evidence/v06-e2e-evidence.json`, `v06-scene-import-validation.json`,
  `v06-desktop-validation.json`, `v06-performance.json`, `v06-backend-preflight.md`,
  `v06-inference-results.json`, `v06-artwork-evaluation.md`, `v06-review.md`; FigCraft page 08
  frames exported to `docs/design/v06-anime-reconstruction.png` and
  `docs/design/v06-reconstruction-imported.png`; design source `design/FabPoser.figcraft`.
- **Review fixes:** independent code/security and licensing/honesty reviews were applied before
  release: WebGL camera texture cache now keys on scene revision (derived layers render live);
  Exact Front overlay and export share the same current scene composite; worker hashes every
  snapshot file (weights + config/tokenizer/LICENSE/NOTICE), rejects unexpected files, dirty/untracked
  checkouts and local execution of private-compute requests, publishes via same-filesystem rename
  without deleting existing targets and kills process trees; importer enforces exact alignment,
  256 MB decoded budget and UI pre-read size limits; source layer rejects derived payloads; project
  load validates seeThrough source hash/pinned revisions; private transport streams bounded JSON,
  requires a real native pin verifier and resets UI consent/state on endpoint edits with unpair;
  scene history shares immutable refs under a bounded payload; `APP_VERSION`/package version are
  0.6.0. Schema remains v4 per the v0.6 requirement: **older v0.5.3 readers will report HASH_MISMATCH
  on v0.6-derived projects; use v0.6.0+**. Per-layer derived alpha/depth painting is not implemented
  in v0.6 (transform/visibility/order/opacity/rename/undo/lock are editable; global mask/depth
  editors remain source-buffer tools).
- **Not claimed / next:** real inference (Gate 4), real artwork evaluation (Gate 7), real raw
  upstream output inspection, VRAM/RAM inference benchmarks, live private-compute transport, and
  native host process launch for jobs. A compatible CUDA/ROCm host or explicitly paired private
  worker is required to complete those gates. Full integration notes:
  `docs/SEE-THROUGH-INTEGRATION.md`.

## v0.6.1 Per-layer reconstruction editing & deployable See-through compute (2026-12-20)

- **Layer Edit mode 6:** imported semantic layers now support independent per-layer alpha and local
  depth painting (paint/erase/soft/hardness/opacity/flow/feather/grow/shrink/invert/edge refine/
  restore/import/export mask; near/far/set/sample/smooth/sharpen/blur/flatten/erase edits/region
  fill/remap/restore depth) with clear LAYER-LOCAL vs GLOBAL labels. Raw imported images, masks and
  depth remain immutable (`rawMask`, `rawLayerDepth`, `assetRefs` stable IDs + SHA-256); edits are
  separate assets, provenance stays `ai-inferred`; schema stays v4 additive and save/reopen verifies
  all original/edited hashes. Coordinates invert layer transforms and zoom/pan; non-invertible
  transforms refuse painting; local depth is independent of layer z-offset. Previews include
  composite/alpha/depth, raw vs edited, selected-layer isolation, edge overlay, source comparison
  and depth-value sampling. Unified history uses bounded 64px tile patches, one transaction per
  stroke, cancel without partial mutation, deterministic undo/redo.
- **Deployable worker package:** `worker/seethrough/deploy/` (CUDA 12.8 Ubuntu 24.04 Dockerfile,
  loopback-only compose with NVIDIA toolkit, non-Docker install script), `install_models.py`
  explicit pinned downloader (profiles low/balanced/quality, disk checks, resume/retry, SHA-256
  verification, receipt, includes complete `l2d_sam_iter2` pin), expanded preflight with real GPU
  allocation/inference probe and exact dependency snapshot checks.
- **Paired private transport:** `worker/seethrough/server.py` + `src/models/seeThroughClient.ts`
  implement paired HTTPS v1 (short-lived session token, TLS/identity verification, cert-pin node
  test hook, replay rejection, bounded transfers, structured progress polling, cancellation,
  verified result/manifest/download, cleanup/purge/TTL). Reconstruction UI connects, pairs, shows
  preflight/hardware/model-install state, profile selection, explicit per-job consent, progress,
  cancel/retry, result review/import and cleanup. **Mock-worker TLS tests pass 7/7**; the real
  local backend is now verified separately through the capability-probed ROCm worker route below
  (live native certificate-pin transport is still not implemented; OS TLS validation is used when
  the pin field is empty).
- **PSD validation:** controlled real PSD fixtures with nested groups/offsets/opacity/visibility/
  alpha/malformed cases pass 2/2; normalizer hardened (no silent drops, asset hashes, composite,
  groups); TS importer creates nested scene groups. Pinned `psd-tools[composite]==1.14.2` was
  resolved/installed from public PyPI in the isolated Python 3.12 env, and genuine 30-step
  upstream PSDs were normalized and validated into real 14/15-layer packages.
- **Verification:** `npm run format:check`, `typecheck`, `test` (25 files / 206 tests), `build`,
  `e2e` (163/163), `desktop:build`, `node scripts/desktop-v06-test.mjs` (9/9 real WebView2),
  isolated Python 23/23 before real validation, then **25/25** with `psd-tools 1.14.2`; worker
  preflight now exits 0 (`available:true`) in the provisioned ROCm env. Evidence:
  `docs/evidence/v061-*`. No weights, private artwork or test certificates committed.
  Known limits: raw RGB pixel painting not implemented; Linux/CUDA/Docker/clean-machine/BF16 and
  native certificate-pin transport remain unverified; very large single-file projects are capped
  below the browser string limit; upstream opaque-background art quality is limited.

### Real-backend validation summary (2026-12-20/21)

- Capability-probed Windows 10 + AMD RX 6700 XT (`gfx1031`) ROCm 10.2 NF4 route in an isolated
  Python 3.12 venv (`deploy/requirements-rocm102-win.txt`); not vendor-listed, reported honestly
  as `capability-validated-community`. Real GPU/NF4 probes + preflight exit 0; real 1/4/30-step
  runs, real PSDs/normalized packages, `worker.py run` real smoke exit 0.
- 30-step 512 px: `anime-girl-512-s30c` 723.4 s wall / 4.52 GB VRAM / 14 layers; `red-suit-512-s30`
  707.5 s / 4.52 GB / 15 layers. Real evaluation: transparent anime art usable with color/edge
  defects; opaque speed-line art misclassified background as `wings` (not general matting).
- Real defects fixed after genuine packages surfaced 256 MiB limits: decoded package and schema v4
  derived/payload caps raised to bounded 768 MiB; project JSON cap 480 MiB with clear oversize-save
  error; long-job timeout 7200 s; compatibility launcher (resident GPU + chunked SDPA + head-crop
  clamp) and Docker copy fixed.
- Built-app real 14-layer package workflow 16/16; real 392 MB saved project on WebView2 desktop
  7/7 (load 9.0 s); full evidence `docs/evidence/v061-real-backend-validation.md` and
  `v061-real-artwork-evaluation.md`.

## v0.8.0 project scale, reconstruction quality and native secure transport (2026-12-21)

- **Binary `.fabposer` container (schema v5):** replaces giant JSON/base64 project files with a compact manifest + content-addressed SHA-256 binary assets (deduplicated, bounded, exact size/hash checks, no compression expansion). Legacy JSON v1-v4 projects still open; new saves use binary v5. Real 392 MB v7 project migrates to 294 MB binary with identical scene/edit state; 3203x2212 15-layer stress scene saves/reopens at 533 MB (vs ~773 MB JSON) with no single-string limit. Native WebView2 streaming save via intercepted `WebResourceRequested` writes 294 MB in ~4.4 s atomically (no base64/giant IPC). See `docs/adr/0003-binary-project-container.md`, `docs/evidence/v080-binary-container-benchmark.md`.
- **Evaluation benchmark:** 15 CC0 artworks catalogued (`v080-evaluation-corpus.json`, 12 transparent / 3 opaque, authored-alpha reference masks for transparent only, no estimated ground truth). v0.8 metrics on preserved regressions: anime-girl 14 layers, RGB MAE 37.56, alpha MAE 0.081, precision/recall 0.999/0.879; red-suit 15 layers but opaque speed lines classified as `wings` (alpha-nonzero 0.334), mask metrics unavailable. Real 768/512 NF4 case exited 0 at 6.28 GB VRAM but produced only 3 layers and missed 93% foreground ? negative resolution finding. Upstream body prompt always includes `wings`/`objects`; no simplistic suppression added. User-corrected state (`USER-CORRECTED`) is now persisted and distinguished from uncorrected `ai-inferred` layers. See `v080-reconstruction-quality.md`, `v080-evaluation-results.json`.
- **Native TLS transport:** C# `NativeTlsTransport` enforces chain/hostname + leaf DER SHA-256 pin in the native callback with bounded streaming bodies/headers, no redirects/cookies/logged secrets; WebView2 chunked bridge integrated with private-compute transport and pin UI. Controlled-certificate tests: C# 15/15 + actual desktop WebView2 bridge 4/4. Live paired real compute UI is not claimed; certificate rotation documented. See `v080-native-transport.md`.
- **CUDA/Linux:** Dockerfile now includes the compatibility launcher; static configuration reviewed, acceptance runbook documented; image build/Linux/NVIDIA/BF16 remain unverified (no suitable host). BF16 20 GiB threshold remains an unverified policy. See `v080-cuda-linux-runbook.md`.
- **Verification:** unit/format/typecheck/build, browser E2E, desktop, real-package UI/desktop, binary real-data stress and native TLS suites recorded in `docs/EXECUTION-STATE.md`.

## v0.8.1 real-workflow validation and persistence closeout (2026-12-21)

- **Complete 15-artwork real inference baseline (512/512, 30 steps, NF4, seed 42):** all 15 CC0 corpus artworks now have real pinned-upstream runs through `worker.py`, verified packages and raw PSD/depth outputs; existing v0.7/v0.8 metrics are preserved. The complete corpus is evaluated in `docs/evidence/v081-quality-scorecard.md` and `v081-reconstruction-quality.md` with authored-alpha reference masks only for meaningfully transparent sources (4 effectively opaque sources have no mask metrics), per-artwork scorecards, qualitative visual review notes, and explicit poor cases (angry-girl under-segmentation, mermaid tail loss, slime semantic hallucination, opaque background/speed-line issues). Review-only quality guardrails (`src/models/reconstructionReview.ts`) warn before import without suppressing classes or changing model output.
- **Real loopback native-TLS workflow:** built desktop + C# `NativeTlsTransport` + real `server.py` real mode + actual pinned upstream inference, pairing, preflight, explicit consent, upload, progress, download, manifest/asset verification, import, save/reopen and remote purge. Evidence: `v081-live-loopback-native-tls.json` (loopback single-machine integration, not production remote-host validation). Private-compute headers (`X-FabPoser-Endpoint-Id/Job-Id/Request-Id/Timestamp`) were missing from the native allowlist and fixed; cancellation during upload/inference/download and security negatives (wrong pin/host/expired/untrusted/interrupted/stale job/revoked pairing/altered download) are recorded separately.
- **Large-project desktop persistence:** 3203?2212 15-layer fixture (~561 MB binary with nested groups, transforms, visibility/opacity, edited raw/derived history assets) opened, saved via new chunked native streaming (fixing WebView2 renderer closure on >512 MB single POST), closed/relaunched/reopened, verified asset-by-asset, and exported exact-front PNG byte-identically; writer crash/failure recovery 10/10. Legacy JSON cap lowered to 448 MiB with measured boundaries.
- **Hardware:** AMD ROCm remains capability-validated-community; CUDA/Linux/Docker/BF16 execution remains unverified (static audit + external-host runbook in `v081-cuda-linux-runbook.md`).
