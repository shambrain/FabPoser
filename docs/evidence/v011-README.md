# FabPoser v0.11.0 — rendered skeletal animation, weighted mesh deformation & camera playback

**Branch:** `feat/v0.11-rendered-rig-animation` · **Base:** verified main `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0` (v0.10.0) · **Version:** `0.11.0`

This milestone makes the Animation Lab visibly deform artwork: hierarchical FK bones, linear-blend-skinned weighted meshes, an implicit rigid-region mesh for rigid cutouts, two-bone IK with joint limits/reachability, rig/weight editing, bone and camera recording/playback, save/reopen and transparent PNG frame-sequence export. Source bytes and hashes stay immutable. The default Camera editor, ViewportEngine, depth models and binary v5 project format remain unchanged.

## Implemented

- **Skeletal core** (`src/animation/skeletal.ts`, integrated in `evaluator.ts`): bind/world transforms, inverse bind matrices, parent-propagation, rotation/translation limits, deterministic FK, linear-blend skinning with normalized weights, deterministic 8×8-style implicit rigid mesh for mesh-less rigs, two-bone law-of-cosines IK with both bend sides, limit clamping, reachability/error reporting. Pin and other non-IK constraint records remain data-only and are reported as such.
- **Rendered deformation** (`src/animation/renderScene.ts`, `AnimationStage.tsx`): evaluated skinned mesh rendered with Canvas2D affine triangle texture mapping (0.45 px shared-edge expansion to avoid cracks); exact fast `drawImage` path at bind pose. The stage and `renderAnimationFrameCanvas` share the same evaluated scene/camera path; overlays (selection, mesh, bones, IK handle) are drawn only on the editor stage and never in exports.
- **Rig & weight editing** (`src/animation/rigEditing.ts`, `RigEditorPanel.tsx`, `AnimationWorkspace.tsx`): bone select/create/reparent/remove, joint/pivot move (descendants, sockets, pins follow), rotation/translation limit apply/clear, reset pose, rigid-cutout/hybrid/weighted-mesh switching, mesh rebuild, proximity weights, per-vertex weight adjustment with normalization, influence overlay, two-bone IK chain enable/target, plus direct stage drag for bone rotation, joint pivots and IK target handles.
- **Recording & playback** (`recording.ts`, `AnimationWorkspace.tsx`): bone tracks (`bone:<id>:rotationDeg|x|y`) key only the edited bone (children inherit FK), camera tracks (`kind: camera`, `targetId: scene:camera` for `panX/panY/zoom/rollDeg/fovDeg/yawDeg/pitchDeg/targetX/targetY/targetZ`), record/stop baseline/hold keys, auto-key, linear/step/bezier, loop, seek, deterministic evaluation from canonical scene state. IK targets are rig data and are **not keyframed** (documented limitation).
- **Camera playback**: deterministic flat-scene 2D affine transform of the existing `OrbitSettings` schema (pan/target translation, zoom/FOV scale, roll rotation, yaw/pitch foreshortening, targetZ scale) applied to stage, hit-testing and exports. Default values produce exact identity. This is not the depth-orbit ViewportEngine 3D view.
- **Export:** single evaluated PNG frame and bounded (≤600 frames) numbered PNG frame sequence (`<source>-frame-0001.png`, clip frame rate, evaluated rig+object+camera, transparent background where scene/nodes are transparent, no overlays). Exact-front source export remains byte-identical.
- **Persistence/security:** additive rig/mesh/IK/camera data in binary v5 with hash verification; strict rejection of non-finite transforms, negative/zero/duplicate weights, bad bone/triangle indices, zero-area triangles, oversized arrays and invalid IK chains; lenient repair path drops invalid entries. Old v5 projects without animation remain readable.
- **CI environment repair:** TLS test private key owner-only creation/chmod 0600 and explicit pinned Python test dependencies; CI fetches all pinned test models before building preview assets (DA2 FP16/quant + DA3 Small); software WebGPU adapters (WARP/SwiftShader/llvmpipe/fallback) are rejected by the depth worker preflight so GPU-less CI uses the portable WASM artifact instead of stalling on WARP validation. Browser E2E exercises real WebGPU locally (DA2 1024 / DA3 504) and WASM fallback in GPU-less CI (`FABPOSER_E2E_DISABLE_WEBGPU=1`, DA2 512 input because the 1024 WASM run exceeded 180 s on the Microsoft Basic Render Driver; depth client timeout raised to 600 s); both paths passed 165/165 locally and fallback passed locally at 512. Existing browser E2E timeouts accommodate slow software-renderer paints; Animation Lab E2E sampling is page-side to avoid snapshot races on slow renderers.

## Observed verification (2026-12-24, Windows host, AMD Radeon RX 6700 XT / ANGLE D3D11, Node 26.12.1)

| Command | Result |
|---|---|
| `npm run format:check` | PASS |
| `npm run typecheck` | PASS |
| `npm run test` | **53 files / 361 tests passed** (baseline 46/322 + skeletal 11, rig editing 5, bone/camera recording 4, camera/renderScene/hit-test 8, corrupt mesh/rig sanitize 7, rig/IK/camera persistence 2, GPU adapter preflight 2) |
| `npm run build` | PASS (95 modules; `index-*.js` ≈1.55 MB, gzip ≈0.42 MB) |
| `npm run desktop:build` | PASS, 0 warnings / 0 errors |
| `npm run e2e` (WebGPU path) | **165/165** (`tests/e2e-output/e2e-webgpu-local.log`) |
| `npm run e2e` (forced WASM fallback, `FABPOSER_E2E_DISABLE_WEBGPU=1`) | **165/165** (`tests/e2e-output/e2e-wasm-local.log`); DA2 WASM 1024 ≈25 s, DA3 WASM 504 ≈7.3 s on local CPU |
| `npm run e2e:animation` (v0.10 regression) | **43/43** |
| `npm run e2e:animation:v011` | **45/45** (`docs/evidence/v011-animation-e2e.json`, screenshots/contact sheets in `docs/evidence/v011-*`) |
| `npm run e2e:desktop:animation` | **12/12** actual built `FabPoser.Desktop.exe`/WebView2 (`docs/evidence/v011-desktop-animation.json`) |
| `npm run e2e:animation:corpus` | **12/12** private FposerLabs assets, outputs under ignored `FposerLabs/Reports/v011-corpus/` |
| `npm run bench:animation` | results in `docs/evidence/v011-performance.json` |
| `npm run bench:animation:private` | results under ignored `FposerLabs/Reports/v011-corpus/performance-private.{json,md}` |
| `python -m unittest discover -s worker/seethrough -p "test_*.py"` | preserved v0.10 TLS tests (33 tests: 30 OK, 3 skipped in local Python 3.12 clean venv simulation; CI runs on Python 3.12) |

### E2E checks (45) — rendered results, not schema-only

- Humanoid synthetic fixture: extraction → weighted mesh rig (24 bones, 64 vertices) → arm rotation visibly deforms exported pixels (11,772 changed px in the recorded first-pass evidence) → reset pose is pixel-identical to bind → parent chest rotation propagates/deforms child regions (35,474 px) → moving bind joint preserves bind pixels + undo restores → add/remove bone → invalid rotation limit rejected with visible error, valid rotation limit clamps pose → per-vertex weight edit normalizes → influence overlay renders → rigid-cutout implicit mesh switch and back preserves stored mesh → two-bone IK solve (Reachable, error 0.00 px) → dragging the IK handle on stage updates target (164.8,266.0 → 180.8,254.0) → IK visibly deforms artwork (9,164 px).
- Record → rotate bone → Stop creates bone tracks; seeking renders distinct deformed frame; live playback changes rendered canvas; binary v5 project embeds rig mesh and bone keys; reopened project restores skeleton/mesh/clip and deforms when seeking; recorded clip exports 3 distinct frame hashes.
- Camera: Record → edit zoom/pan/roll → Stop creates camera tracks; seeking changes composition and readout (`zoom 1.35`); live playback runs; PNG sequence export (synchronous double-click guard) exports 9–10 numbered evaluated frames (distinct, correct 512×512, zero overlay-color pixels, source hash unchanged).
- Save/reopen with IK enabled + explicit target + camera clip selected: binary v5 embeds camera tracks `zoom,panX,rollDeg`, IK chain `ik:arm.l`, finite IK target (166.76,280) and 64 mesh vertices; reopened project restores checked IK chain with Reachable status and camera track composition (103,892 px changed, zoom 1.35).
- Aircraft (`mechanical-aircraft`, 16 bones) and creature (`creature`, 13 bones) rigs deform visibly (7,946 px and 11,569 px) and recorded clips evaluate 3 distinct exported frame hashes each.
- Source fixture hashes unchanged; default Camera editor route intact; no uncaught page errors.

### Public synthetic fixtures & contact sheets

Generated deterministically by `scripts/make-animation-fixtures.mjs` into ignored `tests/fixtures/generated/animation/` (original geometric test shapes, no third-party art):

- `synthetic-humanoid.png` (512×512)
- `synthetic-aircraft.png` (512×384)
- `synthetic-creature.png` (512×512, flexible tail + appendage)

Before/after/animated contact sheets: `docs/evidence/v011-contact-humanoid.png`, `v011-contact-aircraft.png`, `v011-contact-creature.png` (built from clean exported frames by `python scripts/make-animation-contact-sheets.py`).

### Private corpus (FposerLabs, ignored outputs)

Report and screenshots: `FposerLabs/Reports/v011-corpus/corpus-v011-report.md`, `corpus-v011-manifest.json` (ignored, never committed).

| Asset | SHA-256 (unchanged before/after) | Extraction | Rig | Deformation observed | Alpha on export |
|---|---|---|---|---|---|
| `champ.png` (1024×1024, private character illustration, opaque white backdrop keyed in-app with sampled `#ffffff`) | `3cc098130d2411281ab115c9e942af2d7285d60305cbdc8465c9e8e90f4df652` | 1 proposal / 1 object | humanoid, weighted-mesh grid 8, 24 bones, 64 vertices, click→status 78 ms | `bone:upper-arm.l` 150°→184°: 128,332 px changed (12.24%); 6-track clip start→66% differs 128,332 px | transparent 653,942 / partial 10,848 / opaque 383,786 |
| `tempjet.png` (1024×1024, private mechanical/aircraft, existing alpha) | `a344c9f76573076e66184c80a832f3fc6b21c9df2fe2b0cfd1ff999a215b889f` | 1 proposal / 1 object | mechanical-aircraft, weighted-mesh grid 8, 16 bones, 64 vertices, click→status 47 ms | `bone:wing.l` 170°→194°: 62,683 px changed (5.98%); clip start→66% differs 62,683 px | transparent 558,086 / partial 6,050 / opaque 484,440 |

Visual review notes (honest): the monkey arm/hoodie and cap region deform and remain connected, but the generic humanoid template is proportionally misaligned with the chibi character (large head/short legs), and proximity weights pull adjacent face/cap/hoodie pixels so strong arm rotations stretch surrounding art. The aircraft template is a generic side-view scaffold on a top/front vehicle; `wing.l` rotation warps the left engine cowl/nacelle region while the right side stays still. No missing triangles/holes were observed in exported contact frames; editors must adjust joints/weights for production-quality deformation. Classic colour keying leaves some keyboard-internal holes/edge noise. No learned pose/segmentation/reconstruction was used.

### Performance (measured on this host, headless Chromium + Node)

Evidence: `docs/evidence/v011-performance.json`; private 1024 measurements in ignored `FposerLabs/Reports/v011-corpus/performance-private.{json,md}`. Final clean run (no concurrent review/test processes):

- Pure Node evaluation (1024 rig, arm bone + camera track): rig construction mean **0.41 ms** (median 0.30, p95 0.69); mesh construction grid 8 **0.093 ms** (64 verts / 98 tris), grid 16 **0.39 ms** (256 verts / 450 tris); single-frame FK+LBS+camera evaluation mean **0.075 ms** grid 8 / **0.15 ms** grid 16 (p95 0.13 / 0.24 ms; excludes Canvas rasterization and PNG encoding).
- Built browser 512×512 synthetic humanoid: rig click→rendered status **48 ms** (grid 8) / **49 ms** (grid 16); recorded bone+camera playback effective stage update rate **25.27 fps** grid 8 / **24.48 fps** grid 16 (rAF scheduling 60.1/59.9 fps, median interval 16.7 ms); in-page synchronous `drawImage`/`clip`/`restore` calls ≈37 ms total over 66 rendered frames (rasterization/React cost deferred); single-frame PNG export mean **85 ms**; 12-frame sequence **1.58 s** including 90 ms/frame download spacing; JS heap 4.7 MB before import → 25.6 MB after rig/record → 17.7 MB after playback → 27.8 MB after grid-16 cycle (`performance.memory.usedJSHeapSize`, excludes GPU/compositor memory).
- Private 1024×1024 character (`champ.png`): rig click→status **57 ms** grid 8 / **49 ms** grid 16; **24.64 fps** effective playback updates grid 8 / **24.61 fps** grid 16 (rAF 60 fps; 24 fps target met, though close to the nominal threshold); single-frame PNG export mean **1,091 ms** grid 8 / **1,088 ms** grid 16; heap ≈79–81 MB after rig/record.
- **Target assessment:** the ~24 fps playback target was met in the final clean run on this host for 512 fixtures (~25 fps) and 1024 private character (~24.6 fps), but the 1024 margin is small and 1024-frame PNG export is ~1.1 s per frame; an earlier run with concurrent review/test load measured 23.9 fps on 1024, so performance headroom is limited. Sequence export is bounded to 600 frames.

## Known limitations

- **Camera:** flat 2D affine approximation of `OrbitSettings`; it does not replace the depth-aware ViewportEngine 3D orbit and back-of-character views remain physically unsupported.
- **Recording:** IK constraint targets are not keyframed; only bone pose channels and camera properties record. Camera edits during recording lazily add camera tracks (baseline at t=0); node baseline tracks are still seeded by existing v0.10 recording behavior.
- **IK/constraints:** only two-bone IK chains are solved; pins and other constraint records are preserved as data but not rendered/evaluated. Only two-bone chains pass structural validation.
- **Skinning/rendering:** regular image-space grid mesh (default 8×8; max 16×16); LBS can stretch/volumetrically collapse at extreme angles; proximity/nearest-segment weights are not artistically intelligent; mesh spans the full source canvas including transparent areas; 0.45 px triangle overlap avoids cracks but may slightly smear silhouette edges at extreme deformation. Background/reconstructed plates are not rigged; hide the reconstructed background node to export transparent isolated objects (as done for the private corpus).
- **Export:** frame sequence uses browser downloads with 90 ms spacing and is capped at 600 frames; it is individual PNG files only (no sprite-sheet/atlas/APNG/video export). Desktop WebView2 download dispatch is tested via browser E2E; desktop smoke verifies actual desktop save/reopen as well on this host.
- **Performance:** 1024×1024 playback is ≈24.6 fps (close to the nominal 24 fps target; an earlier concurrent-load run was 23.9 fps) and 1024 single-frame PNG export is ≈1.1 s; full React workspace re-render per playhead update is the main playback cost, not pure LBS (0.15 ms). Sequence export now reuses source/layer/target canvases and has synchronous double-click/cancel guards, but drag edits still sanitize the full scene per pointer move. Further optimization (imperative/ref stage playback, WebGL skinning, local drag mutation, GPU/PNG encode tuning) is follow-up work.
- **Extraction/AI:** unchanged deterministic classical alpha/colour-key extraction; no learned segmentation, part detection, pose estimation, matting or inpainting was added or executed. Generic templates are not fitted per asset.
- **FigCraft:** repository `design/FabPoser.figcraft` remains untouched because the configured FigCraft automation root (`C:\Users\Administrator\I-Total-Transfer-FigCraft`) excludes the repository; v0.10 companion handoff remains the latest editable design artifact.
- **CI:** actual GitHub Actions results are recorded in the final regression/review report; no claim is made for untested clean-VM/missing-WebView2, production signing, human panel or NVIDIA/Linux/CUDA paths.

## Evidence index

- `docs/evidence/v011-animation-e2e.json` — 44-check rendered E2E details, environment, export hashes.
- `docs/evidence/v011-contact-{humanoid,aircraft,creature}.png` — before/after/animated contact sheets.
- `docs/evidence/v011-fixture-{humanoid,aircraft,creature}-{before,after}.png` — clean exported frames.
- `docs/evidence/v011-animation-*.png` — app stage screenshots (rig, deformed, influence, camera playback).
- `docs/evidence/v011-desktop-animation.json` — actual desktop smoke results.
- `docs/evidence/v011-performance.json` — Node + browser performance.
- `docs/evidence/v011-independent-reviews.md` — independent review passes and dispositions.
- `docs/evidence/v011-final-regression.md` — final commands/results and CI status.
- Private outputs (ignored): `FposerLabs/Reports/v011-corpus/`.
