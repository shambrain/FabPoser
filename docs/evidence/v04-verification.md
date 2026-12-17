# FabPoser v0.4.0 verification evidence (2026-12-17)

Environment: Windows 10 build 19045, AMD Ryzen 5 7600X, AMD Radeon RX 6700 XT 12 GB, 32 GB RAM,
Chrome 158 headless + ANGLE D3D11, .NET 10 WPF WebView2 host.

## Unit tests (Vitest 5.1.2)
- 16 test files, 111/111 tests passed.
- New suites: canvasTransform (4), maskEditor (5), depthEditor (4), compositor (4), openRaster (2),
  seeThrough (3), editing/project v3 (10); worker lifecycle tests expanded (5).
- Mask invariants: soft alpha 0..255, interpolated strokes, clipping, invert/threshold/feather/grow/
  shrink/edge-refine/key, 64 px tile capture, tiled patch undo/redo, source bytes/rgba/hash immutable.
- Depth invariants: raw immutable, separate working map, near/far direction, set/flatten/erase,
  sample/readout, source-color + depth-gate + mask-protect filtering, no leakage across depth
  discontinuity, remap/fill/visualization, 2048x2048 filter and 4096x4096 remap signature runs.
- Scene/project invariants: default exact-front pass-through by reference, cutout uses original pixels,
  hidden pixels transparent, visibility/opacity/order/group/transform/depth offset, no fabricated
  content, schema v3 hashes for mask + working depth + canonical scene graph, strict scene limits
  (256 layers / 128 groups), v1/v2 fixture migration, tamper/missing hash and malformed layer mask
  rejection, future version rejection, deterministic reopen. History payload memory is bounded
  (60 entries and 192 MB payload budget) with tiled patches for strokes.
- OpenRaster: stored ZIP order (mimetype first), stack.xml escaping/order/opacity/lock, per-layer
  PNGs, mergedimage.png, thumbnail, byte-repeatable output, merged composite equality.
- See-through: descriptor license/inherited restriction metadata, current environment preflight fails,
  supported CUDA/validated-ROCm environments pass, no cloud fallback.

## E2E (Playwright-core 1.66.0 + Chrome 158, real GPU/WebGPU)
- 65/65 checks passed against the production build served by vite preview on :4173.
- v0.3 regressions preserved: automatic DA2 FP16 WebGPU depth on import, DA3 Small balanced model,
  exact-front PNG pixel-identical, 16-bit depth PNG + sidecar, freeze/lock view in both modes,
  isolated repeatable exports, JPEG/WebP/GLB (Khronos glTF Validator 0 errors), missing-model
  recovery, schema future/tamper rejection, scaling layouts 100/125/150%.
- v0.4 checks: mask mode canvas + tools, mask stroke undoable, soft-alpha mask PNG export,
  Escape cancels in-progress stroke, depth mode tools + committed brush edit + cursor depth readout +
  edge-aware filter, cutout layer from mask, rename/transform/duplicate-by-ref/group/ungroup/delete/
  hide layer ops, OpenRaster archive contents, mergedimage.png === FabPoser exact-front composite
  (0 mismatched bytes), schema v3 hash/scene/transform/mode/selection save, tampered v3 mask
  rejected, v3 reopen restores mask/working depth/layers/transform/selected mode.
- Benchmark: 60 fps average interactive Tiefling Parallax on RX 6700 XT via ANGLE D3D11.
- Evidence JSON: docs/evidence/v04-e2e-evidence.json; screenshots docs/evidence/v04-01-depth-editor.png,
  v04-02-layers.png; saved projects tests/e2e-output/v04-saved.fabposer,
  v04-tampered-mask.fabposer.

## Build / desktop
- npm run typecheck: pass, 0 errors.
- npm run build: pass (Vite 8.4.3, production dist/).
- npm run desktop:build: pass, 0 warnings, 0 errors.
- Desktop WebView2 host launched with --log/--screenshot/--smoke-save-path/--exit-after-screenshot;
  see docs/evidence/v04-desktop-log.txt and docs/evidence/v04-desktop-app.png.

## Truthfulness notes
- Source image is never modified or replaced; derived mask/working depth/scene reference the source
  asset by ID/hash. Hidden pixels exposed by moving cutouts remain transparent; amber overlay is UI
  diagnostic only and is never exported.
- See-through inference was not run: no compatible PyTorch/CUDA/ROCm stack exists for Win10 19045 +
  RX 6700 XT in this environment, and installation was intentionally not attempted. Only the
  descriptor, preflight, license metadata and isolated-process integration seam were added.
- PSD and EXR layered exports are not claimed; OpenRaster is the validated layered export in v0.4.
