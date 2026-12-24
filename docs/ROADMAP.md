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
| **v0.10.0 animation foundation** | **Implemented on `feat/v0.10-animation-foundation` (verified working tree, pending merge)** | Isolated Animation Lab route; canonical scene graph + additive v5 `animation` schema; deterministic semantic extraction/color key/mask refinement/bounded hole repair; category-specific rig templates/validation; deterministic evaluator/recorder; overlay-free frame export; bounded 2.5D turntable; corpus benchmark; FigCraft companion; offline ArtCraft CLI handoff probe; two independent reviews. No animation model weights executed. |

## v0.10.0 scope boundaries (explicit)

- Source artwork bytes/SHA-256 remain immutable; every extracted object, background repair, rig, clip and view is derived and carries provenance/confidence/validation.
- Default Camera editor behavior, existing schema v5 projects without animation, renderer/depth/model/export pipelines remain intact.
- **Not in v0.10.0:** learned segmentation/matting/pose/models for animation, rendered rig skin deformation or mesh warp, camera-track-driven preview/export, bone/mesh key recording UI, UI-level animation templates library, native ArtCraft rig/project interchange, corpus depth-based turntable captures (no depth maps in corpus), 3D generation.
- Animation-bearing v5 projects require a v0.10+ reader; v0.9.2 fails closed rather than dropping animation assets.

## Next highest-priority work after v0.10.0

1. **Rendered rig foundation:** deterministic Canvas/WebGL mesh deformation for weighted/hybrid rigs, bone transform key recording, rendered-motion assertions against fixture poses, camera-track application, rig review inspection.
2. **Real AI adapters (separate ADR/licence review):** smallest useful segmentation/matting/pose candidates from the registry via isolated worker; keep deterministic classical fallback and explicit human approval.
3. **Animation templates + interchange:** reusable motion presets applied to compatible rig templates; optional vector/AniCraft or layered-PhotoCraft handoff with explicit format tests and licensing.
4. **Remaining external release gates from earlier milestones:** production signing credentials, disposable clean-VM/missing-WebView2 installs, second-PC/production remote TLS + rotation, independent human artist panel, NVIDIA/Linux/CUDA/Docker/BF16, literal constrained-VHD disk-full/power-loss, v0.9.2.1 CI portability patch if still required.
5. **FigCraft repository source sync:** requires adding the repository `design` folder to FigCraft automation read/write roots; then merge the v0.10 companion frames and v0.9.2 Model Library page into `design/FabPoser.figcraft`.
