# FabPoser v0.10.0 — Final Regression and Evidence Record

**Date:** 2026-12-24  
**Branch:** `feat/v0.10-animation-foundation` from verified baseline `6f4716e62385e4977f8924811249254474626dcd` (v0.9.2)  
**Version:** `0.10.0` (`package.json`, `package-lock.json`, `APP_VERSION`, desktop `.csproj`, Inno Setup defines)  
**Host:** Windows 10 19045 x64 · AMD Ryzen 5 7600X · 31.1 GB RAM · AMD Radeon RX 6700 XT (ANGLE Direct3D11) · Chrome 159 headless · Node v26.12.1 · Python 3.15.1/Pillow/numpy · Bun 1.4.4 · .NET 10 SDK · Inno Setup 6.7.3 installed (not run for v0.10.0)

## 1. Observed command results (final code state)

| Command | Result |
|---|---|
| `npm run format:check` | **PASS** — all matched files formatted (Prettier) |
| `npm run typecheck` | **PASS** — `tsc --noEmit` clean |
| `npm run test` | **PASS — 46 test files / 322 tests passed, 0 failed** (includes new animation modules, mask refinement, persistence tamper/round-trip/canonical-symmetry, recovery animation, 737 MB stress and real-data binary migration suites) |
| `npm run build` | **PASS** — Vite 8.4.3, 91 modules transformed in 785 ms; output includes `dist/assets/index-BowYua3M.js` 1,489.05 kB (gzip 406.87 kB), `dist/assets/index-B21HcxOe.css` 93.56 kB (gzip 17.25 kB), existing worker/wasm assets |
| `npm run e2e:animation` | **PASS — 43/43 checks** on built app (self-started Vite preview :4175, headless Chrome 159 / ANGLE D3D11 RX 6700 XT, WebGPU adapter true). Full record: `docs/evidence/v010-animation-e2e.json` (SHA-256 `54736e2d8ed7eb91c03017428f6f41cb67333f767569f2e3c0886ebd7f28255b`). |
| `npm run e2e` | **PASS — 165/165 checks** using temporary Vite preview :4173 and `FABPOSER_EVIDENCE_DIR=tests/e2e-output/v010-regression-evidence` so historical `docs/evidence/v06-*` files were not overwritten; structured summary copied to `docs/evidence/v010-regression-e2e.json` (SHA-256 `760ac22d9ea441a44544ddd007e1e18f2da30c61d74aa421b19e8257225dc11c`). |
| `npm run desktop:build` | **PASS — 0 warnings, 0 errors** (`FabPoser.Desktop` Release build) |
| `node scripts/desktop-v09-test.mjs` | **PASS — 13/13 checks** on built WebView2 desktop host, version check reads `0.10.0`; new record `docs/evidence/v010-desktop-first-run.json` (SHA-256 `63d0f6a3de54d30dabe034dfe92735c5e17cd0e8653b3b0e99d75cb3a7df9608`); historical `docs/evidence/v092-desktop-first-run.json` restored unchanged. |
| `node scripts/animation-corpus-experiment.mjs` | **PASS — 9 assets, 9 succeeded, 0 failures, 8 rigs, 0 source-hash changes** (see §2) |
| `python scripts/artcraft-handoff-probe.py` | **PASS** — PhotoCraft 0.24.6 pixel-identical PNG→`.pcraft`/`.psd`→PNG roundtrip (`0` differing of `65536` pixels); AniCraft 0.3.0 2-frame bitmap handoff rendered frame 1/2 pixel-identical to FabPoser front/frame PNGs and exported 2-frame APNG/GIF. Evidence `docs/evidence/v010-artcraft-cli-handoff.json` (SHA-256 `2049f1fd78a2f9ad5fa9474e48ba8c3dd70ec6f46118b3aa6da4d915405be93b`) and `.md`. |
| `npm run release:verify` / installer build | **NOT RUN for v0.10.0** — no packaging/signing changes beyond version constants; production signing/clean-VM/installer gates remain pending from earlier milestones. |

## 2. Animation E2E evidence details

- Workflow covered: isolated empty route; import artwork + custom depth; color sampling; before/after/split/holes previews; deterministic two-proposal extraction with hole metrics; low-confidence correction suggestions; approval into separate scene nodes + reconstructed background + immutable reference; viewport click selection; drag/undo/redo; rotate/scale/pivot/visibility/lock; duplicate/delete/attach/detach; prop template selection and weighted rig structural validation; Record → mutate → Stop; seeking/canvas change; live Play with canvas change after wait; advanced timeline interpolation `step`; 8-view bounded 2.5D capture with 8 decode-valid distinct 256×256 PNG blobs and exact-front RGBA **PASS — 0 mismatches**; exact-front source download hash match; **overlay-free frame export** decoded at 256×256 with **0** selection/pivot/rig overlay-color pixels; binary v5 save with animation bundle (schema 5, 5 assets, 4 nodes, 1 clip, 5 tracks); reopen restores source/objects/background/clip/rig/loop; reopened clip evaluates differently at different playhead; default Camera editor route still intact; zero uncaught page errors; synthetic source fixture SHA unchanged.
- Synthetic fixture source: `tests/e2e-output/animation-v010/synthetic-green-two-objects.png`, SHA-256 `5dbd2363906e7daac384927bd3244c971145c6ea7464e93c252bc1ca74cc5525` (self-authored test fixture; no third-party artwork).
- Downloads from final run:
  - `front-exact.png` — 1,917 B, SHA-256 `5dbd2363906e7daac384927bd3244c971145c6ea7464e93c252bc1ca74cc5525` (matches source)
  - `frame-export.png` — 3,887 B, SHA-256 `34504d6553ce3fe38c536f02e6f96af5220b459a38a3ea14753f218f53d7491e`
  - `animation-roundtrip.fposer` — 1,000,588 B, SHA-256 `d086950011e3201047dbffd34625c3129facfc912e43cf6266576994c347a867`
- Screenshots (`docs/evidence/`): `v010-animation-empty.png`, `v010-animation-objects.png`, `v010-animation-motion-rig.png`, `v010-animation-turntable.png`, `v010-animation-reopened.png`.
- Environment: HeadlessChrome/159.0.0.0 Windows, ANGLE (AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0), WebGPU reported true.

## 3. Corpus benchmark results (private FposerLabs, git-ignored outputs)

From final `FposerLabs/Reports/benchmark.json` copied to `docs/evidence/v010-benchmark.json` (SHA-256 `ca48a2d66f5294b072e5eb4d3f7760074c1a52ca0d3de86303671bf508bcb287`) and `v010-corpus-manifest.json` (SHA-256 `35656234bc35af2800a41c67dd9f3bceed8927b0f25962cb46c63e2a5e734642`):

- Assets/manifest entries: **9** (9 succeeded, 0 failed); source hashes unchanged: **true**
- Object proposals: 9; scene objects: 9
- Rigs: 8 total; 8 structurally valid; 8 structural+motion valid; 1 generic asset intentionally skipped (no forced rig template)
- Deterministic evaluated clips: 8
- Exposed hole pixels: 10,480,636; bounded-fill filled: 311,076; explicitly unresolved: 10,169,560
- Ground-truth IoU: **null** (no annotations supplied; no score invented)
- Turntable actual captures: 0 (no depth maps in corpus; 8/16/24/36 pose plans generated under `Turntable/`)
- 3D executions: 0
- Per-asset timings/output hashes are in the JSON; contact sheets under ignored `FposerLabs/Reports/contact-sheets/`.
- All private artwork, contact sheets and generated outputs remain ignored under `FposerLabs/`; only metadata/hashes/reports were copied into docs.

## 4. FigCraft and ArtCraft outcomes

- **FigCraft:** configured automation root remained `C:\Users\Administrator\I-Total-Transfer-FigCraft` only; repository `design/FabPoser.figcraft` was **not modified**. Companion authored through FigCraft MCP: authorized-root `FabPoser-v010-animation-workspace.figcraft` backed up at `FposerLabs/AnimationResearch/figcraft/FabPoser-v010-animation-workspace.figcraft` (67,930 B, SHA-256 `998f4e2faa6eb0dbd4f609deba9fd47f6e4c5d63fb56987f5b394f38d5dd4e12`). Review exports: `docs/design/v010-animation-workspace.png` (SHA-256 `3d700ccda2d34d9df9717317fda6dcbbc79525351042bfe3674c5292ddaae69b`), `v010-animation-empty.png` (`e57aa0899e2e43726b119e558a66c9542c9b3ea585d3c8851ef03caf2ff38a55`), `v010-animation-handoff.png` (`3c150db5ce1149167328cbbe20aee79264c534797726f090312ef2a157910bf5f`); handoff `docs/design/v010-animation-workspace-handoff.md`. Required authorization: add repository `design` folder to FigCraft read/write automation roots and verify `agent_folders`.
- **ArtCraft:** inspected installed apps/CLIs under `C:\Program Files\ArtCraft` and used PhotoCraft 0.24.6 + AniCraft 0.3.0 offline on synthetic exported frames only (see §1). No runtime dependency, code/weight copying or native cutout-rig transfer is claimed. Probe outputs remain under ignored `FposerLabs/AnimationResearch/artcraft/`; summary in `docs/evidence/v010-artcraft-cli-handoff.{json,md}` and `docs/research/v010-artcraft-application-inspection.md`.

## 5. Review dispositions and remaining limitations

- Two independent read-only reviews completed; all Critical/High and actionable Medium/Low findings fixed and re-tested; the one deferred Medium is rendered rig skin deformation / bone-mesh-camera playback rendering in the workspace (data model, validation and evaluation are tested and persisted; stage/export render node transforms, visibility and opacity). Dispositions: `docs/evidence/v010-independent-reviews.md`.
- Not executed or not claimed: learned animation segmentation/matting/pose/motion/3D models (no animation-specific weights downloaded), rendered rig mesh deformation, bone/mesh key recording UI, camera-track rendering, corpus depth-based turntable captures, 3D generation, ArtCraft native rig/format transfer, production signing credentials, clean-VM/missing-WebView2 install, Windows 11/vendor-certified GPU, second-PC/production remote TLS and rotation, independent human artist panel, NVIDIA/Linux/CUDA/Docker/BF16, literal constrained-VHD disk-full/power-loss, v0.9.2.1 CI portability patch, and v1.0 release readiness.
- Animation-bearing v5 projects fail closed in older v0.9.2 readers (unreferenced animation assets) by design; use v0.10+ to open them. Existing v5 projects without animation round-trip/read unchanged.
- Pre-existing untracked user briefs/images were preserved untouched; `FposerLabs/` outputs and `tests/e2e-output/` remain git-ignored and are not staged/committed.
