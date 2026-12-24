# FabPoser v0.10 — Animation Foundation Evidence Overview

**Date:** 2026-12-24  
**Branch:** `feat/v0.10-animation-foundation` from verified baseline `6f4716e62385e4977f8924811249254474626dcd` (v0.9.2).  
**Milestone:** additive animation foundation (research, canonical scene graph/schema extension, deterministic extraction/rigging/motion/turntable prototypes, isolated workspace, corpus benchmark and design handoff).  
**Does not claim:** production-ready animation studio, learned animation models, true 3D reconstruction, corpus depth-based turntable capture, ArtCraft runtime integration, or a v1.0 release.

## 1. What shipped (additive only)

| Area | Implementation | Evidence / tests |
|---|---|---|
| Canonical animation scene graph | `src/animation/sceneGraph.ts` — stable scene/node/rig/bone/mesh/clip/track/keyframe IDs, transforms/pivots, hierarchy, attachments, constraints, clips/events validation | `sceneGraph.test.ts` |
| Schema extension | Optional `animation` entry in the existing `FPOSBIN1` schema v5 binary container with content-addressed derived assets, SHA-256 verification and strict parser; no migration of existing projects; JSON v4 legacy path unchanged | `persistence.ts`, `persistence.test.ts`, `projectBinary.ts`, `projectBinary.*.test.ts`, `projectRecovery.test.ts` |
| Semantic extraction prototype | `semanticExtraction.ts` — alpha/background analysis, explicit color-key tolerance/softness/spill/defringe, bounded mask grow/shrink/feather, connected components, text/point/box prompts, heuristic naming/classification/confidence/correction suggestions, depth assignment, overlap analysis, exposed-hole detection, bounded nearby-source background fill with explicit unresolved masks, approved-scene builder | `semanticExtraction.test.ts` |
| Object-specific rigs | `rigTemplates.ts` — humanoid, mechanical/aircraft, prop/weapon and creature templates; rigid cutout default, hybrid/weighted mesh opt-in; structural validation (bone hierarchy, weights, constraints, cycles) | `rigTemplates.test.ts` |
| Deterministic animation evaluator + recording | `evaluator.ts` — stable time/fps, linear/step/cubic-bezier interpolation, loop, transform/bone/mesh/camera/visibility/opacity channels, world bounds, NaN guards; `recording.ts` — begin/record/finalize, auto-key, undo-friendly commits | `evaluator.test.ts`, `evaluator-recording.test.ts` |
| Turntable prototype | `turntable.ts` — deterministic bounded 8/16/24/36-view pose plans; isolated `ViewportEngine` capture helper with resource cleanup and exact-front RGBA comparison | `turntable.test.ts`; browser E2E captures a bounded 2.5D set with synthetic depth |
| Isolated workspace | `src/animation/AnimationWorkspace.tsx`, `AnimationStage.tsx`, `renderScene.ts`, `animationWorkspace.css`; route `/?workspace=animation` (or `#animation`); default Camera editor remains untouched at `/` | `scripts/animation-e2e.mjs` **43/43** |
| Corpus experiment | `scripts/animation-corpus-experiment.mjs` + `animation-corpus-contact-sheets.py`; all outputs under git-ignored `FposerLabs/`; copied metadata in `docs/evidence/v010-corpus-manifest.{json,md}` and `v010-benchmark.{json,md}` | 9/9 assets succeeded, 8 rigs, 8 deterministic clips, 0 failures, hashes unchanged |
| Research / decisions | `docs/research/animation-studio-landscape-2026.md`, `animation-model-registry.md`, `v010-license-provenance-matrix.md`, `v010-artcraft-application-inspection.md`, `v010-scene-graph-schema-proposal.md`, source/HF/product snapshots; `docs/adr/0004-animation-scene-graph.md` | Snapshot JSON with URLs/revisions/licences/retrieval dates |
| FigCraft design | Authorized companion document + 3 exported review PNGs (`docs/design/v010-animation-{workspace,empty,handoff}.png`) and handoff `docs/design/v010-animation-workspace-handoff.md`; repository `design/FabPoser.figcraft` **not modified** because configured FigCraft automation root is `C:\Users\Administrator\I-Total-Transfer-FigCraft` only | Exact authorization steps in handoff |
| ArtCraft CLI handoff probe | Installed `C:\Program Files\ArtCraft` CLIs used offline only: PhotoCraft 0.24.6 PNG→`.pcraft`/`.psd`→PNG pixel-identical roundtrip; AniCraft 0.3.0 imported exported front/frame PNGs into a 2-frame 24 fps `.anicraft`, rendered pixel-identical frames and exported APNG/GIF; reproducible script `scripts/artcraft-handoff-probe.py` | `docs/evidence/v010-artcraft-cli-handoff.{json,md}`, outputs under ignored `FposerLabs/AnimationResearch/artcraft/`; **no runtime dependency or native rig-transfer claim** |
| Version | `0.10.0` across `package.json`, `package-lock.json`, `APP_VERSION`, desktop `.csproj`, Inno Setup script; desktop v0.9 test reads package version | `scripts/desktop-v09-test.mjs` |

## 2. Corpus benchmark (FposerLabs private artwork, 9 assets)

Observed from `FposerLabs/Reports/benchmark.json` (mirrored to `docs/evidence/v010-benchmark.json`):

- Assets: **9** manifest entries, **9 succeeded**, **0 failed**; source hashes unchanged after all experiments.
- Object proposals: 9; scene objects: 9.
- Rigs: 8 total — **8 structurally valid**, **8 structural+motion valid**; 1 asset (`Full test ...`) intentionally skipped as `generic` with no forced rig template.
- Deterministic evaluated clips: 8.
- Exposed hole pixels: **10,480,636** total; bounded nearby-source fill: **311,076** (actual `filledPixels` recorded in benchmark JSON); unresolved: **10,169,560** (reported explicitly, never stretched across large regions).
- Ground-truth IoU: **null** (no annotations exist; no score invented).
- Turntable actual captures: **0** (corpus has no depth maps; pose plans for 8/16/24/36 views written under `FposerLabs/Turntable/`).
- 3D executions: **0** (no 3D weights installed or executed; `FposerLabs/3D/` marks assets not-executed).
- Runtime: Node v26.12.1, Windows 10 19045 x64, AMD Ryzen 5 7600X, 31.1 GB RAM. Per-asset elapsed timings, output paths and SHA-256 hashes are in `v010-benchmark.json`; contact sheets are under ignored `FposerLabs/Reports/contact-sheets/`.

These are deterministic classical-prototype observations, not segmentation state-of-the-art claims.

## 3. Independent reviews and final verification

Two independent read-only review passes were completed; all Critical/High findings and actionable Medium/Low findings were fixed and re-tested, with the rendered rig/camera scope limitation explicitly deferred and documented. See:
- `docs/evidence/v010-independent-reviews.md` — reviewer findings and dispositions.
- `docs/evidence/v010-final-regression.md` — exact final commands, counts, build/desktop/E2E/corpus results and artifact hashes.
- `docs/evidence/v010-animation-e2e.json` — structured 43-check browser E2E record with screenshots and synthetic fixture outputs.
- `docs/design/v010-animation-workspace-handoff.md` — FigCraft companion design structure, access limitation and required authorization.
- `docs/evidence/v010-artcraft-cli-handoff.md` — offline ArtCraft CLI handoff probe (PhotoCraft/AniCraft) on synthetic exported frames.

## 4. Known limitations / not executed

- **Animation inference models:** the registry documents candidates/inspected revisions/licences and hardware, but no animation-specific model weights were downloaded or executed. Extraction is deterministic classical heuristics; low-confidence proposals require explicit human approval.
- **Rendered rig/camera channels — explicit v0.10 scope limit:** rig templates, bones, constraints, mesh weights and bone/mesh/camera track evaluation are data-validated and deterministically evaluated, but the workspace/stage/frame export render node transforms, visibility and opacity only. Rendered skin deformation, mesh warp, bone/mesh key recording UI and camera-track-driven rendering are **not implemented** in this milestone; the rig panel and handoff state this limitation. Rig structural validation is tested; rendered-motion inspection for every rig deformation channel is deferred.
- **Frame export / overlays:** frame export now renders an offscreen overlay-free canvas; E2E decodes the exported PNG and verifies zero selection/pivot/rig overlay-color pixels. Exact-front export preserves source bytes unchanged and uses the source MIME extension (`.png`/`.jpg`/`.webp`).
- **Turntable on corpus:** not captured because no corpus depth maps exist; browser E2E verifies bounded 2.5D capture and exact-front comparison using the authored synthetic fixture plus a custom depth map. It is labeled 2.5D, not true 3D.
- **3D / mesh generation:** only 2D mesh/weighted-mesh rig records were evaluated; no 3D geometry was generated or claimed.
- **v0.9.2 backward compatibility caveat:** animation-bearing binary v5 projects contain unreferenced-to-old-reader derived assets, so an older v0.9.2 binary reader rejects them (fail-closed) instead of opening without the animation bundle. The new reader opens old v5 projects unchanged. Keep animation projects with v0.10+.
- **FigCraft repository source:** `design/FabPoser.figcraft` remains unchanged; companion design lives in the authorized `I-Total-Transfer-FigCraft` root and repository copies are handoff PNGs/Markdown. Required authorization is documented; the configured root was respected.
- **ArtCraft applications:** inspected and used only for an offline CLI handoff probe on synthetic fixture frames (`docs/evidence/v010-artcraft-cli-handoff.{json,md}`); no runtime integration, code or weights copied, and no native FabPoser cutout-rig/AniCraft transfer is claimed. Installed inspected apps live under `C:\Program Files\ArtCraft` (AniCraft 0.3.0, PhotoCraft 0.24.6, VectorCraft 0.27.0, TextureCraft 0.7.4, DesignCraft/FilmCraft inspected; Craft Anything 0.7.0 under `C:\Program Files\Craft Anything`; LightCraft not installed).
- **Private corpus:** artwork, contact sheets, per-asset outputs and large artifacts remain local under git-ignored `FposerLabs/`; only metadata/hashes/reports are committed.
- **Prior external gates remain pending:** production signing credentials, clean-VM/missing-WebView2 installs, second-PC/production remote TLS, independent human artist panel, NVIDIA/Linux/CUDA/Docker/BF16, literal VHD disk-full/power-loss, and the unimplemented v0.9.2.1 CI portability patch.
