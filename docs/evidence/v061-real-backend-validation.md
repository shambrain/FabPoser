# v0.6.1 Real See-through Backend Validation - Evidence

**Date:** 2026-12-20  
**Branch:** `feat/v0.7-real-backend-validation` (built on local `main` `4c17103`)  
**Status:** **real local inference, real PSD extraction, real normalized packages, real worker CLI run and real built-app UI import/save/reopen/camera/export validated on this host** using a capability-probed AMD ROCm route. CUDA/Linux/Docker/clean-machine paths remain **unverified** here and are not claimed.

This document separates what was executed and observed from what remains blocked or unverified. Machine-readable companions:

- `docs/evidence/v061-real-preflight.json` - worker preflight (`exit 0`, `available: true`) including every check.
- `docs/evidence/v061-real-inference-results.json` - run matrix, timings, hashes, package/evaluation summaries, failed historical 30-step attempts, backend findings.
- `docs/evidence/v061-real-artwork-evaluation.md` - honest quality review of the two real CC0 artworks.
- `docs/evidence/v061-real-ui-validation.json` - 16/16 real-package built-app browser checks.

Large real outputs, raw PSDs, CC0 originals, evaluation grids, screenshots and saved `.fposer` projects are intentionally kept under git-ignored `tests/e2e-output/real-inference/` and local temp directories. Original artwork bytes are not committed.

## Hardware, runtime and backend matrix

| Item | Observed / status |
|---|---|
| Host | Windows 10 Pro 19045 (AMD64), AMD Ryzen 5 7600X, 31.1 GiB RAM |
| GPU | AMD Radeon RX 6700 XT, `gfx1031`, 12,272 MiB VRAM, device index 1 under `HIP_VISIBLE_DEVICES=1` |
| Other device | Raphael iGPU `gfx1036` (device 0) fails the HIP kernel probe (`invalid kernel file`); worker preflight probes devices and selects the passing GPU |
| Driver | Adrenalin 25.10.45.35 |
| Vendor matrix caveat | AMD's official ROCm Windows matrix lists Windows 11 25H2 and does not list RX 6700 XT / gfx1031. Worker reports `supportLevel: "capability-validated-community"`, `vendorListed: false`; support is allowed only after real capability probes pass. |
| Runtime | Isolated Python 3.12.10 venv (base environment untouched): `torch 2.14.0+rocm10.2.0`, `torchvision 0.29.0+rocm10.2.0`, `rocm 10.2.0`, `rocm-sdk-core/libraries 10.2.0`, `rocm-sdk-device-gfx1031 10.2.0`, `amd-torch-device-gfx1031 2.14.0+rocm10.2.0`, `bitsandbytes 0.51.0`, HIP 7.17.26434 |
| Pinned upstream deps | `diffusers 0.37.0`, `transformers 5.0.0`, `psd-tools[composite] 1.14.2`, `Pillow 12.1.1`, `numpy 2.2.6`, `accelerate 1.13.0`, `safetensors 0.7.0` |
| `psd-tools` note | `psd-tools[composite]==1.14.2` resolved and installed from public PyPI on Python 3.12 in this isolated environment. The earlier v0.6.1 "no matching distribution" observation is environment/index-specific and is superseded by this real run; `model_pins.json` hashes remain unchanged. |
| Pinned upstream | `shitagaki-lab/see-through@fc4440db7c076518e313f378e28b1504e9886a95` clean checkout |
| Pinned weights | Profile `low` NF4 components, 45 files / 6,988,103,205 bytes verified against unchanged `worker/seethrough/model_pins.json` (`1c4da778...395`): LayerDiff3D NF4 `24yearsold/seethroughv0.0.2_layerdiff3d_nf4@96f9311...`, Marigold NF4 `24yearsold/seethroughv0.0.1_marigold_nf4@e53b344...`, optional parser `24yearsold/l2d_sam_iter2@0b06083...` (not loaded by the quantized PSD script). No automatic weight downloads were added. |
| Writable runtime requirement file | `worker/seethrough/deploy/requirements-rocm102-win.txt` |

### Backend compatibility matrix

| Route | Status | Basis |
|---|---|---|
| Windows x64 AMD ROCm capability-probed (NF4) | **Real inference verified** on this host (community capability validation; not vendor-listed) | Preflight + real 1/4/30-step runs + worker CLI + UI validation below |
| Linux x86_64 NVIDIA CUDA 12.8 (upstream pinned route) | **Implemented, not validated here** | No NVIDIA GPU/CUDA/Linux host on this machine; Docker/install script not executed |
| Linux native AMD ROCm | **Not validated** | No Linux host/ROCm Linux runtime tested |
| Docker image / compose / `install-worker.sh` | **Not executed** | No Docker/WSL distro/Linux host; image build not claimed |
| Windows 11 AMD ROCm | **Not validated** | Windows 11 not available; RX 6700 XT not vendor-listed |
| BF16 "quality" profile on ROCm/CUDA | **Not run** | Baseline BF16 weight download remained partial; RX 6700 XT 12 GB also fails the 20 GiB BF16 preflight threshold |
| CPU-only See-through fallback | **Not implemented** | The upstream pipeline requires an accelerator; FabPoser's editor, manual mask/depth/layer editing, project save/load and exports remain usable without any AI backend |
| Private-compute native certificate-pin/mTLS transport | **Still a disclosed limitation** | Mock TLS pairing verified only; no real cert-pinned private server run from app |

## Compatibility launcher and observed failure modes

`worker/seethrough/run_upstream_quantized.py` runs the unmodified pinned upstream script/weights with narrow, logged compatibility shims only on ROCm (`torch.version.hip is not None`):

1. Upstream/diffusers `enable_group_offload` and `enable_model_cpu_offload` are replaced by resident GPU execution: group offload corrupted bitsandbytes `Linear4bit` weights (NaN UNet outputs); CPU offload left CLIP token inputs on CPU while weights were on GPU (device error).
2. Stock diffusers attention slicing `"max"` loops per batch-head and caused intermittent `HIPBLAS_STATUS_ALLOC_FAILED ... rocblas_gemm_ex` in temporal attention during 30-step runs (observed on earlier `anime-girl-512-s30`/`s30b` attempts, recorded honestly in the results JSON). The launcher installs a custom chunked scaled-dot-product-attention processor (`_MAX_ATTENTION_ELEMENTS = 160_000_000` score elements per call) that keeps temporal/small attention unsliced and chunks only large spatial attention. Output math remains real upstream diffusion/attention.
3. `_crop_head()` in the pinned upstream script slices source coordinates without clamping; on non-square artwork the generated head mask produced negative offsets and an empty `src_head.png` (observed in the 4-step run: zero head layers). The launcher clamps x1/y1/x2/y2 to image bounds in memory without editing the pinned checkout; tested by source-patch unit test. The 30-step runs and worker smoke produced real head/facial layers.
4. `PYTORCH_HIP_ALLOC_CONF=expandable_segments:True` default reduces long-loop allocator fragmentation.

Preflight reports these `compatibilityShims` fields. The CUDA path is not shimmed for offload.

## Real preflight (observed)

Command:

```powershell
worker\seethrough\...> python worker/seethrough/worker.py preflight `
  --upstream-dir %TEMP%\opencode\see-through-verify `
  --models-dir %TEMP%\opencode\seethrough-models --quantization nf4 --profile low
```

Result: **exit 0**, JSON `docs/evidence/v061-real-preflight.json`, `available: true`:
- `AMD Radeon RX 6700 XT` (`gfx1031`) 12.0 GiB VRAM, device index 1, `supportLevel: capability-validated-community`, `vendorListed: false`.
- GPU operation probe `fp32-matmul, bf16-matmul, bf16-conv2d, bf16-sdpa` succeeded and synchronized in 1422 ms.
- NF4 probe: `bitsandbytes 0.51.0 Linear4bit nf4 forward` succeeded in 47 ms.
- System RAM 31.1 GiB, free disk 71.3 GiB, pinned dependency versions matched, clean pinned checkout, LayerDiff3D NF4 24 files and Marigold NF4 16 files verified by byte size + SHA-256, no unexpected files.

## Real inference runs (observed)

All runs used the pinned upstream script through the compatibility launcher with offline/telemetry-off environment, `HIP_VISIBLE_DEVICES=1`, `--quant_mode nf4`, seed 42, 512 px LayerDiff / 512 px depth, and `--save_to_psd`. Wall times are runner-measured; peak process-tree RSS is sampled; peak VRAM comes from upstream `stats.json`.

| Run | Category | Exit | Wall | LayerDiff / Marigold | Peak VRAM | Peak RSS | Output |
|---|---|---:|---:|---:|---:|---:|---|
| `smoke-512-square-1step` | Real pipeline smoke (synthetic square, 1 step) | 0 | 278.1 s | 105.6 s / 106.3 s | 4.46 GB | 2768.5 MB | Real PSD/package, 23 layers; noisy by design at 1 step, not a quality claim |
| `anime-girl-512-s4` | Real CC0 artwork, 4 steps (pre-crop-fix) | 0 | 326.0 s | 167.8 s / 105.9 s | 4.46 GB | 4721.6 MB | Real PSD, 12 non-empty body layers; head-only layers empty due upstream head-crop bug fixed afterward |
| `anime-girl-512-s30c` | Real CC0 artwork, 30 steps, production | 0 | 723.4 s | 554.3 s / 93.5 s | 4.52 GB | 2617.8 MB | Real PSD + `_depth.psd` + `.json`; normalized 14-layer package; manifest SHA `cf7c61f70207631e...`, composite SHA `bb089d62bd9bc142...` |
| `red-suit-512-s30` | Real CC0 artwork, 30 steps, production | 0 | 707.5 s | 562.1 s / 93.8 s | 4.52 GB | 3038.9 MB | Real PSD + `_depth.psd` + `.json`; normalized 15-layer package; manifest SHA `93f440f2cc4d1bda...`, composite SHA `9604944e4eae21a4...` |
| `worker-e2e-smoke-001` | `worker.py run` CLI end-to-end, 1 step | 0 | not instrumented | not separately timed | not separately timed | not separately timed | Real package published after normalization/validation, 23 layers, manifest SHA `533a8d17bb1ab1d3...`, all stage events `completed` through `ready-for-import` |

Failed historical attempts with the previous slicing approach (retained, not hidden): `anime-girl-512-s30` and `anime-girl-512-s30b` both exited 1 with `HIPBLAS_STATUS_ALLOC_FAILED` in `SlicedAttnProcessor.get_attention_scores` (`torch.baddbmm`) and produced no PSD. They were superseded by the chunked-SDPA launcher; `s30c` then completed.

### CCP artwork corpus (local only, not committed)

| Artwork | License / source | SHA-256 | Size / mode | Outcome |
|---|---|---|---|---|
| `Anime_girl_publicdomainq.png` | CC0 1.0; oksmith / publicdomainq.net (via Openclipart); Wikimedia Commons `File:Anime_girl_publicdomainq.png` | `d51fea3bef4cce76b07755a67de454a288be47d81a6fb87f29723ccbf8a765e2` | 1570x2400 RGBA (transparent background) | Real semantic decomposition: 14 layers, good alignment; composite RGB MAE vs source on union 37.32/255, alpha IoU 0.883 |
| `Red_suit_anime_girl.png` | CC0 1.0; jsks (Pixabay); Wikimedia Commons `File:Red_suit_anime_girl.png` | `0a0264ce745f8a8004fcddb84dd408c6e8549d64c29e526a2536058bf4387fb3` | 3203x2212 RGB (opaque background) | 15 layers including face/nose/mouth/eyes/hair/clothing; character layers align but speed-line background was classified as `wings` and dropped from composite (RGB MAE 124.76, alpha IoU 0.446). Honest limitation of upstream on opaque background; not claimed as clean matting. |

Real PSDs were extracted with `psd-tools 1.14.2` through `psd_normalizer.normalize_psd_output`, then validated with `validate_normalized_package` (source hash/dimensions, alignment geometry, layer/depth hashes, non-empty layers, bounds). Raw PSD layer names/counts/bounds/depth assets were inspected as part of earlier smoke/4-step validation and the 30-step outputs.

## Real worker CLI integration (observed)

`worker.py run` using the isolated venv Python executed request `worker-e2e-smoke-001` end-to-end:
preflight -> validate-source -> isolated upstream launch through `run_upstream_quantized.py` -> LayerDiff/Marigold/PSD -> normalize/validate 23 layers -> atomic publish -> `ready-for-import`. Final JSON result: `status: succeeded`, manifest SHA `533a8d17bb1ab1d382c37093b1996eca7f46cd744f97d35a28123b8838999ce1`, 23 layers. This exercised the real worker orchestration, not a mock worker. (Request/package/log live under ignored `tests/e2e-output/real-inference/worker-e2e-smoke/`.)

## Built-app real package UI validation (observed 16/16)

Script: `scripts/real-package-e2e.mjs` (Playwright-core against `vite preview` of the built app). Inputs: the real `Anime_girl_publicdomainq.png` source and its real 14-layer normalized package from `anime-girl-512-s30c`; evidence: `docs/evidence/v061-real-ui-validation.json`.

Verified through the actual UI:
1. Real 1570x2400 artwork imports, auto-depth completes on WebGPU, and unmodified **exact-front export is pixel-identical RGBA to source** (0 mismatched bytes; SHA `9add48aa8785bc96...`).
2. Real package validates/decodes into review before/after previews with all **14 real semantic layers**, matching source hash and manifest SHA, backend `local`, quantization `nf4`, pinned upstream revision, and **no fixture warning**.
3. Import creates one undoable `See-through Reconstruction` group with all 14 `ai-inferred` layers above the immutable source; undo removes it and redo restores all 14 layers.
4. Derived layer transform edit participates in unified undo/redo (`5 -> 0 -> 5`).
5. Layer Edit targets layer-local alpha/local depth (not global mask/source), retains raw asset hashes/provenance, real alpha erase stroke changes the selected face layer alpha only (`239.3 -> 191.2` mean), depth paint + sampling returns `230`, raw depth stays immutable.
6. Schema v4 save persists source SHA, all 14 AI-inferred layers/provenance, group, raw/edited asset hashes, edited alpha/depth and face transform x=5 (saved project 392,191,530 bytes, SHA `afebfb386d064c70...`); close/reopen restores edited assets/provenance/transform and produces the **identical exact-front export hash** `bb0c34bfa0513bea...`.
7. Camera WebGL visibly renders the real reconstructed layers (derived-vs-source grid diff 4.104; restored diff 0.000), orbit yaw changes the render (diff 17.828), camera-view PNG export is 1570x2400 RGBA, and OpenRaster export contains 15 layer PNG entries with the reconstruction group/layers and passes `scripts/validate-ora.py` (`validatorExitCode: 0`, ORA 241 MB).
8. No uncaught page errors.

### Real workflow defects found and fixed in app code

The genuine package exposed product limits that synthetic fixtures could not:
- **Importer decoded budget too low:** 256 MiB rejected the real 1570x2400 14-layer package (~266 MiB decoded). `SEETHROUGH_MAX_DECODED_BYTES` raised to a bounded **768 MiB** with tests covering real-scale 3203x2212 x 15 layers (fits) and oversized 4096x4096 x 23 (rejected before allocation).
- **Project reopen payload caps too low:** the saved schema v4 project (392 MB JSON) saved successfully but reopen rejected it because scene derived/payload caps were 256 MiB. `MAX_DERIVED_SCENE_BYTES`/`MAX_SCENE_PAYLOAD_BYTES` raised to bounded **768 MiB**, `MAX_HISTORY_BYTES` kept above `2 * payload + 64 MiB`, and `MAX_PROJECT_CHARS` raised to **480 MiB** (still below V8's ~512 MB single-string limit) so the real project reopens correctly. Saving an over-limit project now throws an actionable `TOO_LARGE` error instead of writing an unopenable file.
- **Known remaining large-project limit:** a 3203x2212 15-layer project would serialize to ~737 MB JSON, above the single-string project cap. Such saves now fail clearly with guidance; a compressed/binary project container would be the follow-up if full-resolution very-large multi-layer persistence is required.
- **Timeout defaults:** long-job defaults raised from 1800 s to 7200 s in worker/server/UI client (30-step 512 px NF4 run took ~707-723 s wall; higher resolutions will be slower).

## Automated tests, desktop and limitations

See `docs/EXECUTION-STATE.md` for the final verification ledger with exact commands/counts observed after these changes. In summary:
- Vitest: 25 files / 206 tests passed (including new real-scale decoded budget assertions).
- Isolated Python worker/installer/PSD tests: 25 tests passed with the isolated venv (including new ROCm vendor-listing and head-crop patch tests; cancellation timing test now tolerates multi-second host process spawn while still proving cancel/timeout far below the child's 120 s sleep).
- Built-app synthetic E2E and real-package UI validation (16/16) passed.
- Real Windows desktop host (`FabPoser.Desktop.exe`/WebView2) synthetic validation **9/9**; real-package desktop validation **7/7** (`docs/evidence/v061-real-desktop-validation.json`) opened the genuine 392 MB saved project through the host mapping in 9.0 s, confirmed the 14-layer reconstruction group + immutable source, Layer Edit provenance, edited alpha/depth asset hashes, transform x=5, edit/undo (`5 -> 7 -> 5`) and camera lock. Desktop diagnostic flag `--remote-debugging-port=<port>` was added for automated validation; navigation completed-success was observed after ~44 s cold startup on this loaded host (generous timeouts added to the test script).
- No real NVIDIA/Linux/Docker/clean-machine claims are made.
- Private-compute native certificate-pin/mTLS transport remains unimplemented/disclosed; the v0.6.1 mock TLS contract tests remain the only private-transport evidence.

## Exact reproduction notes

1. Isolated env: create Python 3.12 venv outside the repo, install `worker/seethrough/deploy/requirements-rocm102-win.txt` from the AMD ROCm wheel index with PyPI extra index, then `worker/seethrough/deploy/upstream-requirements.txt` (do not install `upstream-requirements-inference-bnb.txt` on the Windows ROCm route; bitsandbytes `0.51.0` is pinned in the ROCm file).
2. Clone upstream to a clean directory at `fc4440db7c076518e313f378e28b1504e9886a95`; install pinned weights explicitly after license review with `install_models.py --profile low --include-parser` (verified here in temp; original model pins unchanged).
3. Run `worker.py preflight --upstream-dir <dir> --models-dir <dir> --quantization nf4 --profile low` and expect exit 0 with capability-validated GPU details.
4. Run `worker.py run --request <request.json> --source <image> --package-dir <new-dir> --upstream-dir <dir> --models-dir <dir> --timeout 7200`.
5. Import the package in FabPoser mode 5 (Anime Reconstruction) after acknowledging license terms, or validate end-to-end with `node scripts/real-package-e2e.mjs --source <CC0 image> --package <package dir> --evidence <json> --out <ignored dir>` against the built app preview server.
