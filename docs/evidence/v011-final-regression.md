# FabPoser v0.11.0 — final local regression and CI evidence

**Branch:** `feat/v0.11-rendered-rig-animation` · **Base main:** `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0` (v0.10.0) · **Version:** `0.11.0`

## Final local commands and observed results (2026-12-24, Windows host, AMD Radeon RX 6700 XT / ANGLE D3D11, Node 26.12.1)

| Command | Observed result |
|---|---|
| `npm run format:check` | PASS (Prettier 3.10.3, all matched files) |
| `npm run typecheck` | PASS (0 errors) |
| `npm run test` | **53 files / 361 tests passed** |
| `npm run build` | PASS (95 modules; `index-vW_H5A1t.js` 1,552.55 kB, depth worker 426.34 kB) |
| `npm run desktop:build` | PASS, 0 warnings / 0 errors |
| `npm run e2e:animation` (v0.10 regression) | **43/43 checks passed** |
| `npm run e2e:animation:v011` | **45/45 checks passed** (`docs/evidence/v011-animation-e2e.json`) |
| `python scripts/make-animation-contact-sheets.py` | 3 contact sheets generated (`docs/evidence/v011-contact-{humanoid,aircraft,creature}.png`) |
| `npm run e2e:desktop:animation` | **12/12 checks passed** actual built `FabPoser.Desktop.exe`/WebView2 (`docs/evidence/v011-desktop-animation.json`) |
| `npm run e2e` (local hardware WebGPU) | **165/165 checks passed** (`tests/e2e-output/e2e-webgpu-local.log`) |
| `npm run e2e` (`FABPOSER_E2E_DISABLE_WEBGPU=1`, WASM fallback) | **165/165 checks passed** (`tests/e2e-output/e2e-wasm-local.log`) |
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

## Performance summary (final clean run)

- Node pure evaluation: rig construction mean **0.41 ms**; mesh grid 8 **0.093 ms** (64 verts/98 tris), grid 16 **0.39 ms** (256 verts/450 tris); single-frame FK+LBS+camera mean **0.075 ms** / **0.15 ms**.
- Browser 512 synthetic humanoid: rig click→status **48/49 ms**; effective playback updates **25.27 fps** grid 8 / **24.48 fps** grid 16 (rAF ~60 fps); single-frame PNG export mean **85 ms**; 12-frame sequence **1.58 s** (including 90 ms/frame spacing); JS heap 4.7 → 25.6 → 17.7 → 27.8 MB across import/rig+record/playback/grid-16.
- Private 1024 `champ.png`: rig click→status **57/49 ms**; effective playback updates **24.64 fps** grid 8 / **24.61 fps** grid 16; single-frame PNG export mean **1,091 / 1,088 ms**. Target (~24 fps) met on the final clean run but margin is small; an earlier concurrent-load run measured 23.9 fps. Export at 1024 is ~1.1 s/frame. No optimistic hiding of these numbers.

## Independent reviews

Two read-only reviews completed; no Critical findings; 2 High (sequence export guard/cancel; false rig-edit success UI) and actionable Medium findings were fixed and re-tested; see `docs/evidence/v011-independent-reviews.md` for full evidence and explicitly deferred Medium/Low items (semi-transparent triangle-seam overlap, 0.45 px expansion, per-pointer-move full-scene sanitize, frozen drag matrices, keyframed IK targets).

## GitHub Actions verification

Branch CI runs (latest first) and merge gate status are appended below after push:

- Pending final branch CI run URL/result.
- Merge status: pending.

## Preserved boundaries / remaining limits

No new AI model weights or downloads were added (existing public test models fetched only in CI/local E2E as before); private assets/reports under `FposerLabs/` and `tests/e2e-output/` remain ignored; pre-existing untracked user briefs/images were never staged/modified. Not claimed: keyframed IK/constraints, general IK/pin rendering, learned segmentation/pose/matting, depth-orbit camera in Animation Lab, sprite-sheet/atlas/APNG/video export, FigCraft repository sync (automation root still excludes repo), installer/clean-VM/production signing/human-panel/NVIDIA-Linux-CUDA gates.
