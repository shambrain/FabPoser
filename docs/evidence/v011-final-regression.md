# FabPoser v0.11.0 — final local regression and CI evidence

**Branch:** `feat/v0.11-rendered-rig-animation` · **Base main:** `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0` (v0.10.0) · **Version:** `0.11.0`

## Local commands and observed results (2026-12-25 Windows host, AMD Radeon RX 6700 XT / ANGLE D3D11, Node 26.12.1; pre-slice v0.11 regression on 2026-12-24 retained below where noted)

| Command | Observed result |
|---|---|
| `npm run format:check` | PASS (Prettier 3.10.3, all matched files; rechecked after Motion Map slice) |
| `npm run typecheck` | PASS (0 errors; rechecked after Motion Map slice) |
| `npm run test` | **54 files / 373 tests passed** (v0.11 baseline 53/361 + 12 Motion Map unit tests) |
| `npm run build` | PASS (97 modules; `index-DMtneACh.js` 1,587.35 kB, CSS `index-fVLGm6Wd.css`, depth worker 426.34 kB) |
| `npm run desktop:build` | PASS, 0 warnings / 0 errors |
| `npm run e2e:motion-map` | **18/18 checks passed** (`docs/evidence/v011-motion-map-e2e.json`; Artist-mode vertical slice) |
| `npm run e2e:animation` (v0.10 regression, Advanced opt-in) | **43/43 checks passed** |
| `npm run e2e:animation:v011` (v0.11 regression, Advanced opt-in) | **45/45 checks passed** (`docs/evidence/v011-animation-e2e.json`) |
| `python scripts/make-animation-contact-sheets.py` | 3 contact sheets generated (`docs/evidence/v011-contact-{humanoid,aircraft,creature}.png`) |
| `npm run e2e:desktop:animation` | **12/12 checks passed** actual built `FabPoser.Desktop.exe`/WebView2 (`docs/evidence/v011-desktop-animation.json`) |
| `npm run e2e` (local hardware WebGPU, 2026-12-25 pre-slice regression rerun after early-paint poll fix) | **165/165 checks passed** (`tests/e2e-output/e2e-local-check.log`) |
| `npm run e2e` (`FABPOSER_E2E_DISABLE_WEBGPU=1`, WASM fallback, 512 DA2 input) | **165/165 checks passed** (`tests/e2e-output/e2e-wasm-local.log`) |
| `npm run e2e:animation:corpus` | **12/12 checks passed** private `champ.png` + `tempjet.png` (`FposerLabs/Reports/v011-corpus/`, ignored) |
| `npm run bench:animation` | completed; `docs/evidence/v011-performance.json` |
| `npm run bench:animation:private` | completed; ignored `FposerLabs/Reports/v011-corpus/performance-private.{json,md}` |
| Python worker/TLS/C# suites | unchanged from v0.10 baseline and run in CI; local clean Python 3.12 simulation of worker/TLS tests passed in the CI-repair phase (33 tests: 30 OK, 3 skipped) |

## Rendered acceptance evidence

- Bone rotation visibly changes exported pixels: humanoid arm **11,772 px**, parent chest **35,474 px**, IK **9,164 px**, aircraft **7,946 px**, creature **11,569 px** (recorded final E2E details in `v011-animation-e2e.json`; values vary slightly with live recording timing/IK target state).
- Bind reset is pixel-identical (`2a10cf725e7ddb45` hash equality in E2E); undo/redo restores joint pivot.
- Recorded clips export distinct evaluated frames (≥3 distinct hashes per fixture) and live playback visibly changes canvas.
- Camera playback changes composition (100k+ pixels) and readout (`zoom 1.35`); sequence export writes 9–10 numbered 512×512 transparent evaluated frames with zero overlay-color pixels and unchanged source hash; synchronous double-click guard produces one sequence.
- Save/reopen binary v5 restores bone mesh/tracks, enabled IK target (`Reachable · error 0.00 px`), camera tracks (`zoom,panX,rollDeg`) and camera composition; corrupted weights/mesh/IK rejected by sanitizer tests.
- Private FposerLabs assets: hashes unchanged before/after (`champ.png` `3cc098130d2411281ab115c9e942af2d7285d60305cbdc8465c9e8e90f4df652`; `tempjet.png` `a344c9f76573076e66184c80a832f3fc6b21c9df2fe2b0cfd1ff999a215b889f`). Honest visual findings: generic templates require joint/weight tuning; strong hero rotation warps nearby art; aircraft template is side-view scaffold on a top/front jet; no missing triangles/holes observed, alpha preserved (transparent/partial/opaque counts recorded in ignored report).
- **Motion Map slice:** Artist mode default; quick setup exposes 6 stable handles; Left Hand drag `(184.8,316.0)→(166.8,290.0)` via existing two-bone IK, `Reachable · error 0.00 px`, exported pixels changed **7,566 px**; bend `1→-1`; Stay in Place contact `(166.8,290.0)` stayed fixed while Body moved `(256.0,308.4)→(264.0,302.4)` and local target adjusted to `(158.8,296.0)` with `Reachable · error 0.00 px`; binary v5 manifest schema 5 stores `fabposer-motion-profile` v1, 6 handles, hand bend `-1`, stayInPlace true, contact space/anchor, userCorrected true and constraint bend `-1`; reopened export hash identical; continued edit changed **4,539 px**; Advanced head bone edit changed **8,297 px**; source SHA-256 `a74f713f44581f6f2f58373bfcb4bf42991eaa159a158239437ac00122d66ee0` unchanged. See `v011-motion-map-README.md` / `v011-motion-map-e2e.json`.

## Performance summary (final clean run)

- Node pure evaluation: rig construction mean **0.41 ms**; mesh grid 8 **0.093 ms** (64 verts/98 tris), grid 16 **0.39 ms** (256 verts/450 tris); single-frame FK+LBS+camera mean **0.075 ms** / **0.15 ms**.
- Browser 512 synthetic humanoid: rig click→status **48/49 ms**; effective playback updates **25.27 fps** grid 8 / **24.48 fps** grid 16 (rAF ~60 fps); single-frame PNG export mean **85 ms**; 12-frame sequence **1.58 s** (including 90 ms/frame spacing); JS heap 4.7 → 25.6 → 17.7 → 27.8 MB across import/rig+record/playback/grid-16.
- Private 1024 `champ.png`: rig click→status **57/49 ms**; effective playback updates **24.64 fps** grid 8 / **24.61 fps** grid 16; single-frame PNG export mean **1,091 / 1,088 ms**. Target (~24 fps) met on the final clean run but margin is small; an earlier concurrent-load run measured 23.9 fps. Export at 1024 is ~1.1 s/frame. No optimistic hiding of these numbers.

## Independent reviews

Two read-only reviews completed; no Critical findings; 2 High (sequence export guard/cancel; false rig-edit success UI) and actionable Medium findings were fixed and re-tested; see `docs/evidence/v011-independent-reviews.md` for full evidence and explicitly deferred Medium/Low items (semi-transparent triangle-seam overlap, 0.45 px expansion, per-pointer-move full-scene sanitize, frozen drag matrices, keyframed IK targets).

## GitHub Actions verification

- **Current PR branch CI state (observed via GitHub API):** run `https://github.com/shambrain/FabPoser/actions/runs/51621917020` (head `37c740c4e0c979392ae90ea367d49b970adeb0a4`, four upstream language-strategy/AGENTS docs commits on top of the directive) completed **success** for both `web` and `desktop-and-e2e`. Earlier run `https://github.com/shambrain/FabPoser/actions/runs/51614400705` (head `491678ebf3b755994a6e5dd4978c7137ab40f4ef`) also passed both jobs (Windows job 57m5s). Run `https://github.com/shambrain/FabPoser/actions/runs/51616298251` (head `2975ec63cbeeab18993e24777542e2d5f6862a52`, docs-only directive commit) had `web` success and `desktop-and-e2e` failure in the early browser E2E "import immediately shows source" single-frame software-renderer capture (`progress=true ready=false`), not an application assertion failure; the slice now polls rAF frames/convergence for up to 60 s while inference runs and adds a Motion Map CI step. New CI run for the Motion Map slice commit is pending at document commit time and will be recorded in PR #2 / this file after completion.
- **Merge status:** branch protection on `main` requires `web` + `desktop-and-e2e` (strict, admin bypass off/enforce_admins=false, force pushes/deletions disallowed). PR #2 remains open/draft while Motion Map gates continue.
- **CI portability fixes observed during qualification:** Linux TLS/pairing tests and Windows `fetch:model` TS resolution (earlier commits `75e0a94`, `2aa0be6`, `343e618`); software WebGPU rejection with WASM fallback (`3c377cd`); page-side Animation Lab playback sampling (`20f49df`, `71aeae0`); browser E2E slow-renderer timeouts, 512 WASM input and 900 s depth timeout, all model fetch (`465d5f1`, `564c863`, `2d486ba`); future-project fixture path mismatch (`f7306ea`); OpenRaster validator ASCII/encoding-safe output (`8050b9e` + ASCII summary follow-up).

## CI environment notes

- GitHub Windows runners expose Microsoft Basic Render Driver (software WebGL) and WARP/SwiftShader WebGPU; the depth worker rejects software WebGPU adapters and uses the portable WASM artifact. The browser E2E therefore selects a 512 DA2 input on the fallback path (local hardware WebGPU still verifies 1024; local forced-WASM at 512 verified 165/165) and uses 600 s client/wait timeouts with 300 s first-paint convergence waits.
- CI fetches all pinned test models (`npm run fetch:model -- all`) so the DA3 Small balanced preset is available; CI also runs v0.10 + v0.11 Animation Lab E2E and contact-sheet generation.
- The independent OpenRaster validator prints an ASCII summary and uses replacement-safe stdout/stderr so Python 3.12 cp1252 Windows CI consoles no longer raise `UnicodeEncodeError` after a successful validation.
- Animation Lab E2E canvas playback/frame-export checks sample page-side to avoid DOM/canvas snapshot races on slow software renderers; the v0.10 overlay-exclusion check seeks the selected clip to t=0 and waits for visible overlay pixels before export.

## Preserved boundaries / remaining limits

No new AI model weights or downloads were added (existing public test models fetched only in CI/local E2E as before); private assets/reports under `FposerLabs/` and `tests/e2e-output/` remain ignored; pre-existing untracked user briefs/images were never staged/modified. Motion Map first slice does not claim: keyframed IK/constraints, general IK/pin rendering, learned segmentation/pose/matting or AI adapters, Motion Board/Beat Strip/Motion Paths/Action Cards/Frame Deck/hybrid/pixel-art modes, sprite-sheet/atlas/APNG/video export, per-project mode override, depth-orbit camera in Animation Lab, FigCraft repository sync (automation root still excludes repo), independent review/human panel for the slice, installer/clean-VM/production signing/NVIDIA-Linux-CUDA-BF16 gates.
