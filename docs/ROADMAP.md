# FabPoser Roadmap

**Updated:** 2026-12-24  
**Product principle:** Move the camera. Keep the artwork. Separate the objects. Make them move.  
**Detailed milestone history and acceptance gates:** [`IMPLEMENTATION-ROADMAP.md`](IMPLEMENTATION-ROADMAP.md), [`EXECUTION-STATE.md`](EXECUTION-STATE.md), and `docs/evidence/`.

## Current delivered baseline

| Milestone | Status | Summary |
|---|---|---|
| v0.1–v0.5.1 foundation | Delivered | Tiefling Parallax, Orbitable 2.5D, depth models, exact-front export, mask/depth/layer editors, OpenRaster, stereo, nested hierarchy, themes. |
| v0.6–v0.8.1 anime reconstruction & private compute | Delivered with disclosed quality/hardware limits | Pinned See-through/Marigold/LayerDiff worker, real capability-probed AMD ROCm validation, per-layer alpha/depth editing, binary schema v5 container, native TLS, corpus quality evaluation. Linux/CUDA/Docker/BF16 and production remote-host validation remain pending. |
| v0.9.0–v0.9.2 desktop release hardening | Delivered (unsigned development artifacts) | First-run/manual fallback, Model Library, persistent downloads, native security/ACLs/aggregate TLS budget, autosave/recovery/close guards, installer staging/manifest-bound release verification; seven review passes. Production signing, clean-VM, second-PC/host, human panel remain pending. |
| v0.10.0 animation foundation | Delivered | Isolated Animation Lab route; canonical scene graph + additive v5 `animation` schema; deterministic semantic extraction/color key/mask refinement/bounded hole repair; category-specific rig templates/validation; deterministic evaluator/recorder; overlay-free frame export; bounded 2.5D turntable; corpus benchmark; FigCraft companion; offline ArtCraft CLI handoff probe; two independent reviews. No animation model weights executed. |
| **v0.11.0 rendered skeletal animation** | **Implemented on `feat/v0.11-rendered-rig-animation` (branch CI/review gates in progress)** | Rendered hierarchical FK + linear-blend-skinned weighted meshes + implicit rigid-region mesh; two-bone IK with limits/reachability; rig/joint/weight/influence editing with direct stage handles; bone and camera track recording/playback; flat-scene camera transform applied to stage/hit-testing/exports; transparent evaluated PNG frame-sequence export; binary v5 save/reopen; public synthetic humanoid/aircraft/creature fixtures + contact sheets; private FposerLabs character + aircraft inspection; measured performance; CI portability repairs including software-WebGPU WASM fallback. No new AI weights/models. |

## v0.10.0 scope boundaries (explicit, retained historically)

- Source artwork bytes/SHA-256 remain immutable; every extracted object, background repair, rig, clip and view is derived and carries provenance/confidence/validation.
- Default Camera editor behavior, existing schema v5 projects without animation, renderer/depth/model/export pipelines remain intact.
- **Not in v0.10.0:** learned segmentation/matting/pose/models for animation, rendered rig skin deformation or mesh warp, camera-track-driven preview/export, bone/mesh key recording UI, UI-level animation templates library, native ArtCraft rig/project interchange, corpus depth-based turntable captures (no depth maps in corpus), 3D generation. (Rendered rig deformation and camera playback are now delivered in v0.11.0.)
- Animation-bearing v5 projects require a v0.10+ reader; v0.9.2 fails closed rather than dropping animation assets.

## v0.11.0 scope boundaries (explicit)

- Delivered: rendered FK skeleton + linear-blend-skinned stored mesh + implicit rigid-region mesh; two-bone IK (limits/reachability, both bend sides) with explicit target; rig/bone/joint/limit/weight/influence editing; per-bone and camera key recording/playback; existing `OrbitSettings` flat-scene affine camera preview applied to stage, hit-testing and export; transparent evaluated PNG frame sequence (individual files, ≤600 frames); binary v5 persistence/security validation; public synthetic fixtures and private corpus inspection.
- **Not in v0.11.0:** learned segmentation/pose/matting/inpainting models, artist-fitted automatic anatomy, keyframed IK targets, general multi-bone/analytic IK or rendered pin constraints, true depth-based camera orbit in Animation Lab, sprite-sheet/atlas/APNG/video export, desktop installer rebuild/clean-VM validation, ArtCraft/FigCraft new runtime integrations. Final clean-run playback measured ≈25.3 fps (512 grid 8), ≈24.5 fps (512 grid 16) and ≈24.6 fps (private 1024 grid 8/16) effective stage updates on this host (close to the nominal 24 fps threshold; 1024 export ≈1.1 s/frame); details in `docs/evidence/v011-README.md`.

## Next highest-priority work after v0.11.0

1. **Playback/export performance:** move playback drawing off full-workspace React reconciliation (imperative/ref stage loop) and evaluate GPU/mesh rendering or local drag mutation to build comfortable headroom above 24 fps at 1024–2048 px and faster PNG export; current 1024 playback ≈24.6 fps and export ≈1.1 s/frame are near the edge.
2. **Animation authoring depth:** keyframe IK targets/constraints, bone transform UI/onion skinning, pose library/templates fitted from user edits, multi-bone IK and visible pin/attachment constraints; sprite-sheet/atlas/video export if validated.
3. **Real AI adapters (separate ADR/licence review):** smallest useful segmentation/matting/pose candidates from the registry via isolated worker; keep deterministic classical fallback and explicit human approval.
4. **Remaining external release gates from earlier milestones:** production signing credentials, disposable clean-VM/missing-WebView2 installs, second-PC/production remote TLS + rotation, independent human artist panel, NVIDIA/Linux/CUDA/Docker/BF16, literal constrained-VHD disk-full/power-loss.
5. **FigCraft repository source sync:** requires adding the repository `design` folder to FigCraft automation read/write roots; then sync the v0.10/v0.11 companion frames into `design/FabPoser.figcraft`.
