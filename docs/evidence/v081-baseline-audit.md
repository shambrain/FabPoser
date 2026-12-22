# v0.8.1 Complete 15-Artwork Baseline Audit

**Date:** 2026-12-21  
**Machine-readable records:** `v081-corpus-run-manifest.json`, `v081-baseline-audit.json`, `v081-evaluation-results.json`.

## Existing three runs audited before completing the corpus

| Run | Source SHA-256 (prefix) | Settings | Layers | Package integrity | Notes |
|---|---|---|---:|---|---|
| `anime-girl-512-s30c` | `d51fea3b…` | 512/512, 30 steps, seed 42, NF4, group+cpu offload | 14 | 28 layer assets verified; manifest `cf7c61f7…`; composite `bb089d62…` | Existing v0.7/v0.8 baseline preserved byte-for-byte; wall 723.43 s; peak VRAM 4.52 GB; peak process-tree RSS 2617.8 MB. |
| `red-suit-512-s30` | `0a0264ce…` | 512/512, 30 steps, seed 42, NF4, group+cpu offload | 15 | 30 layer assets verified; manifest `93f440f2…`; composite `9604944e…` | Existing baseline preserved; wall 707.45 s; peak VRAM 4.52 GB; peak RSS 3038.9 MB. |
| `angry-girl-768-s30` | `509cd653…` | **768/512**, 30 steps, seed 42, NF4 | 3 | 6 layer assets verified; manifest `7b35fdd9…` | Retained as an **incomparable negative resolution case**; not included in the 512 baseline aggregation. |

## Pinned runtime and model provenance

- Upstream checkout: `https://github.com/shitagaki-lab/see-through` at `fc4440db7c076518e313f378e28b1504e9886a95`, clean.
- Model revisions: LayerDiff3D `96f9311ff449dc86cfaba101ce4dfb4fd4958b80`; Marigold `e53b344b5aa5beec7c141bd5601decaaff0898c9`; pinned weight manifest `worker/seethrough/model_pins.json` and local install receipt verified by worker preflight.
- Runtime: isolated Python 3.12.10, torch 2.14.0+rocm10.2.0, torchvision 0.29.0+rocm10.2.0, HIP 7.17.26434, ROCm 10.2.0, bitsandbytes 0.51.0 (explicit deviation from upstream 0.49.2 because no Windows ROCm binary), diffusers 0.37.0, transformers 5.0.0, psd-tools 1.14.2, Pillow 12.1.1, numpy 2.2.6.
- GPU: AMD Radeon RX 6700 XT (gfx1031, 12.0 GiB), device index 1; Raphael gfx1036 on index 0 fails probes. Classification remains **capability-validated-community** because AMD's published ROCm Windows matrix does not list Windows 10 19045 / RX 6700 XT. Full provenance: `v080-rocm-environment-provenance.json`.

## Common 512 baseline configuration for all 15 artworks

Resolution 512, depth resolution 512, 30 steps, seed 42, NF4, groupOffload=true, cpuOffload=true, maxLayers=23, source-aligned normalized package. Every new run used the actual `worker.py run` CLI and pinned upstream pipeline with the preprocessed source (`center_square_pad_resize`), clamped head-crop compatibility fix and ROCm resident-GPU/chunked-SDPA shims, followed by pinned PSD/depth assembly and `psd_normalizer` validation. All 13 new runs produced real PSD + depth PSD + normalized packages; no mock fixtures were substituted.

## Resumable runner incident and recovery (honest record)

The first runner launch completed all 13 real inference jobs and published valid normalized packages plus retained raw upstream outputs, but a runner monitor bug (`threading.Thread` instance attribute `_stop` accidentally shadowed the internal `_stop()` method with a `threading.Event`) raised `'Event' object is not callable` at monitor join before `result.json` was written. The bug was fixed (`_stop_event`) and the resumable runner was extended to verify completed packages and recover their records without rerunning inference. Consequences recorded in the manifest:

- All 15 baseline packages are real inference outputs and all package asset hashes verify (`integrityVerified=true` for 15/15).
- The 13 recovered runs have upstream peak VRAM and upstream stage timings from real `stats.json`; wall seconds are estimated from `started.json` to package/log mtime; **peak process RSS is recorded as unavailable** for those 13 because the monitor result was lost before write. It is not fabricated.
- The two preserved baseline runs retain original wall/RSS measurements.
