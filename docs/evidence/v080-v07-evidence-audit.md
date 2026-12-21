# v0.8.0 Audit of v0.7 Evidence and ROCm Environment

**Date:** 2026-12-21
**Scope:** independent re-check of existing v0.7 artifacts/hashes and runtime provenance before v0.8 changes. No v0.7 metric or evidence file was overwritten; historical failures remain recorded.

## Repository state verified

- `main` at `a9ea9b8f52b0f3dd2456cfff12ee518f15fac297`; `origin/main` at `3440439`; four pre-existing untracked user files (two v0.6 briefs, v0.8 brief, JPG) preserved untouched.
- New branch `feat/v0.8-project-scale-quality-secure-compute` created from local `main`.

## Artifact hash verification (recomputed)

All manifests/composites/layer assets listed in `docs/evidence/v061-real-inference-results.json` were re-hashed from the ignored local artifacts:

| Run | Input / steps / resolution | Layers | Manifest SHA-256 | Composite SHA-256 | Verified |
|---|---|---:|---|---|---|
| `smoke-512-square-1step` | `smoke_square.png` (synthetic 1024²), 1 step, 512/512 | 23 | `3d36176f761ca5e0…` | `81a36d44ca63a85b…` | manifest/composite/all layer+depth hashes match; no missing assets |
| `anime-girl-512-s4` | `Anime_girl_publicdomainq.png` (CC0 1570x2400), 4 steps, 512/512 | 12 | `160de5934a59f902…` | `8cc23cb7a6992753…` | match; pre-crop-fix head-only layers empty as documented |
| `anime-girl-512-s30c` | `Anime_girl_publicdomainq.png`, 30 steps, 512/512 | 14 | `cf7c61f70207631e…` | `bb089d62bd9bc142…` | match; 14 depth files |
| `red-suit-512-s30` | `Red_suit_anime_girl.png` (CC0 3203x2212), 30 steps, 512/512 | 15 | `93f440f2cc4d1bda…` | `9604944e4eae21a4…` | match; 15 depth files |
| `worker-e2e-smoke-001` | `Anime_girl_publicdomainq.png`, 1 step, 512/512, `worker.py run` | 23 | `533a8d17bb1ab1d3…` | `a50b1fe24a7275d0…` | match; 23 depth files |

Input hashes matched local temp files: anime girl `d51fea3b…`, red suit `0a0264ce…`, sailor fuku `fe645a3e…`. Licenses/authors/source URLs for CC0 works are recorded in `v080-evaluation-corpus.json`; original bytes are not committed.

## Clarifications of relationships (no overclaiming)

- The **23-layer `worker-e2e-smoke-001`** package is a 1-step run on the real CC0 anime-girl artwork through the real `worker.py run` CLI (normalization/validation/atomic publish), not a 30-step quality result. The separate **23-layer `smoke-512-square`** package is a 1-step synthetic square smoke. Neither is the 14/15-layer production output.
- The **14-layer package** (`anime-girl-512-s30c`) is the one imported/edited/saved/reopened/exported in the built-app UI validation (16/16) and reopened in the desktop validation. The **15-layer red-suit package** was normalized/evaluated but was **not** run through the same UI/desktop import workflow in v0.7; v0.8 does not imply otherwise.
- The **saved 392,191,530-byte project** is the anime-girl 14-layer scene with edited face alpha/depth and transform x=5. Re-inspection confirmed source bytes (220,260 B), depth/metadata, 15 scene layers (immutable source + 14 derived), groups, masks/working depth, derived RGBA/depth for all 14 layers, edited face raw mask/raw depth/assetRefs/hashes, selected layer/mode and parallax/orbit/export prefs. It is valid legacy schema v4 JSON; v0.8 migrated it to a 294,155,521-byte binary container with byte-identical scene buffers/hashes (`v080-binary-container-benchmark.json`).
- **Exact-front pixel identity** in `scripts/real-package-e2e.mjs` is computed by decoding the original source file passed to the test and comparing every RGBA byte of the exported front PNG (0 mismatches, SHA `9add48aa…`). It is not merely a comparison against a previously imported copy; the manifest source SHA also matched `d51fea3b…`. For the reconstructed scene, exact-front compares saved/reopened exports to each other (`bb0c34bf…`), not to the unmodified original, as expected because AI-inferred layers change the composite.
- v0.7 `eval/evaluation.json` values were preserved; v0.8 metrics use a new script with fixed thresholds and are stored separately (`v080-evaluation-results.json`).

## ROCm runtime provenance (recorded in `v080-rocm-environment-provenance.json`)

- Isolated Python **3.12.10** venv outside Git (`%TEMP%/opencode/rocm-test-venv`), ABI tag **cp312-cp312-win_amd64**.
- **torch 2.14.0+rocm10.2.0** from `https://stable.repo.amd.com/rocm/whl-next/` (`torch-2.14.0%2Brocm10.2.0-cp312-cp312-win_amd64.whl`), SHA-256 `41764298031d3fe9…` computed from the exact cached wheel body; `torch.version.hip=7.17.26434`, `torch.version.rocm=10.2.0`, `USE_ROCM=ON`, `USE_CUDA=OFF`, build commit `4a9b2dfc…`, clang 24.0.0/MSVC 194435229, MIOpen 3.6.2.
- **torchvision 0.29.0+rocm10.2.0** wheel SHA-256 `2a8f7035…`; ROCm 10.2.0 wrapper/sdk core/libraries/device-gfx1031 and amd-torch-device-gfx1031 wheel SHA-256 values recorded; **bitsandbytes 0.51.0** wheel SHA-256 `e4b144f1…` matches PyPI's published fragment. The deviation from upstream 0.49.2 (no ROCm Windows binary) is explicit and was used/tested for all real runs; it logs loading its ROCm 7.15 binary on HIP 7.17.
- Device enumeration: device 0 Raphael `gfx1036` (13.06 GB reported) fails the HIP kernel probe; device 1 RX 6700 XT `gfx1031` (12.87 GB) passes. Preflight probes fp32 matmul, bf16 matmul, bf16 Conv2d, bf16 SDPA with finite checks + synchronize, and a bitsandbytes `Linear4bit` NF4 forward; worker selects the passing device (`HIP_VISIBLE_DEVICES=1`).
- Classification remains **`capability-validated-community`**, `vendorListed:false`: AMD's published ROCm Windows matrix lists Windows 11 25H2 and does not list RX 6700 XT/gfx1031. Passing probes never upgrade this to vendor-supported.
