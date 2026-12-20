# v0.6.1 Deployable Isolated See-through Worker — Evidence

**Date:** 2026-12-20  
**Status:** deployable package artifacts implemented and unit-tested; **Docker image build, Linux GPU run and model download were NOT executed** on this Windows 10 / AMD RX 6700 XT host (no NVIDIA GPU, Docker, WSL distro, Linux/CUDA host, or verified weights). No real inference is claimed.

> **2026-12-21 superseding update:** the pinned Windows/AMD ROCm 10.2 NF4 route is now capability-validated and executed on this host: isolated Python 3.12 venv, `deploy/requirements-rocm102-win.txt`, `psd-tools 1.14.2` resolved from public PyPI, real pinned weights installed/verified, preflight exit 0, real 1/4/30-step inference + real PSD normalization + `worker.py run` exit 0. Docker/compose and Linux/CUDA install scripts remain unexecuted. See `v061-real-backend-validation.md`; the blocked-host statements below are historical.

## Pinned upstream & requirements

- Upstream: `https://github.com/shitagaki-lab/see-through` @ `fc4440db7c076518e313f378e28b1504e9886a95`.
- Captured upstream requirement files copied from that exact revision:
  - `worker/seethrough/deploy/upstream-requirements.txt` — SHA-256 `587cccf76bea860cbfd843d2256c3f16298b482267a59bd5f95f8001c3fec915`
  - `worker/seethrough/deploy/upstream-requirements-inference-bnb.txt` — SHA-256 `ce8735f1b23b20c342ea758b69fc0df3bf0ada0f9e6071ea890300c083c9098a`
- Exact environment pins: Python 3.12; `torch==2.8.0+cu128`, `torchvision==0.23.0+cu128`, `torchaudio==2.8.0+cu128` from PyTorch cu128 index; upstream pins include `diffusers==0.37.0`, `transformers==5.0.0`, `huggingface-hub==1.7.2`, `accelerate==1.13.0`, `safetensors==0.7.0`, `numpy==2.2.6`, `pillow==12.1.1`, `psd-tools[composite]==1.14.2`, `bitsandbytes==0.49.2` (from `requirements-inference-bnb.txt`), `timm` git commit `6e3fdda39508db30766f9d9e6ec32380ebee8b8c`. Full list remains verbatim in the captured files.
- **Pinned dependency caveat (observed blocker):** `python -m pip install "psd-tools[composite]==1.14.2"` failed on this host's configured PyPI index with "No matching distribution found for psd-tools==1.14.2" (available versions listed up to 1.28.0; 1.14.2 not offered). Docker/compose install the exact upstream pin and will fail until that wheel/version is available from the configured index or a pinned artifact mirror is supplied. Controlled PSD tests used `psd-tools==1.28.0` in an isolated temporary target; this is recorded as an unverified deployment prerequisite, not hidden.

## Deployment artifacts

- `worker/seethrough/deploy/Dockerfile`: Linux/CUDA 12.8 Ubuntu 24.04, Python 3.12 venv, exact upstream checkout fetch + HEAD/clean-worktree assertion, exact PyTorch cu128 wheels, upstream requirements + bitsandbytes, import/version assertions, non-root `fabposer` user (uid 10001), read-only weight model mount expectation, offline HF/transformers/diffusers env, no weights copied into image, HTTPS service entrypoint.
- `worker/seethrough/deploy/docker-compose.yml`: worker service, `127.0.0.1:8443` loopback-only host publish, NVIDIA Container Toolkit GPU reservation, read-only models/TLS secret mounts, tmpfs private jobs with nodev/noexec/nosuid and user ownership, `no-new-privileges`, dropped capabilities. Pairing secrets are mounted files, not environment variables.
- `worker/seethrough/deploy/install-worker.sh`: reproducible non-Docker Linux installation route (venv, clean pinned upstream checkout, exact torch/upstream requirements, version assertions). Does not install CUDA drivers/weights.
- `worker/seethrough/install_models.py`: explicit operator-run installer; downloads only the selected pinned profile snapshots from Hugging Face at exact revisions, checks free disk (download + 512 MiB margin), streams/resumes `.part` files with Range, retries, verifies byte size + SHA-256 of every file, rejects unexpected files/symlinks/traversal, writes `install-receipt.json`; supports `--dry-run`, `--profile low|balanced|quality`, `--include-parser`, `--retries`, `--repair`. No model weights are bundled or downloaded automatically by FabPoser or worker jobs.
- `worker/seethrough/model_pins.json`: updated to include complete pinned `seethrough-l2d-sam-iter2` snapshot (LICENSE/NOTICE/README/.gitattributes/checkpoint-18000.pt) with SHA-256 from the pinned revision; file SHA-256 `1c4da778c643a044b1a423ac70b32bc089235e313ef36ed22d02863e30a49395`.

## Profiles

| Profile | Quantization | Resolution (LayerDiff/depth) | Offload | Notes |
|---|---|---|---|---|
| Low memory | NF4 | 1024 / 768 | group + CPU | sequential model loading by pinned upstream script; conservative resolution |
| Balanced | NF4 | 1280 / 768 | group + CPU | upstream normal resolution |
| Quality | none (BF16) | 1536 / 1024 | none | only on explicitly validated high-VRAM CUDA hardware; requires preflight VRAM >= 20 GiB (NF4 >= 8 GiB) and RAM >= 32 GiB (NF4 >= 16 GiB) |

Profiles are selectable in the Anime Reconstruction UI and recorded in the job request/package options; no automatic silent quality downgrade occurs.

## Hardware preflight (`worker/seethrough/worker.py`)

Preflight now checks and reports exact details for: supported Linux x86_64 OS, Python 3.12 isolated env, NVIDIA GPU identity/driver via `nvidia-smi` without shell, PyTorch 2.8.0 + CUDA 12.8 runtime, VRAM threshold, real CUDA allocation + 512×512 matmul + synchronize probe (not `is_available()` alone), system RAM, free disk, pinned runtime dependency versions (diffusers/transformers/psd_tools/Pillow/numpy/bitsandbytes), clean pinned upstream checkout, and every pinned weight snapshot file (size + SHA-256 + no unexpected files). `run_job` passes `--allow_private_backend`/retained job dir only for the paired server; local CLI still refuses `private-compute` requests.

## Observed checks on this host

- `python worker/seethrough/worker.py preflight --quantization nf4 --profile balanced`:
  - **exit 3**, `available:false`, workerVersion `0.6.1`
  - failures: Supported Linux x86_64 OS (Windows 10 AMD64), Python 3.12 (host 3.15.1), NVIDIA GPU identity (`nvidia-smi unavailable`), NVIDIA driver for CUDA 12.8, PyTorch CUDA runtime (`torch` missing), GPU allocation/inference probe skipped, pinned runtime dependencies missing/mismatched, no upstream checkout, no weights dir; OS RAM 31.1 GiB and disk 89.1 GiB checks pass. Full JSON: `docs/evidence/v061-preflight.json`.
- `python worker/seethrough/install_models.py --dry-run --profile low --include-parser --json`:
  - **exit 0**; profile low; 3 pinned components; 45 files; **6,988,103,205 bytes** total (layerdiff3d-nf4 24 files, marigold-nf4 16 files, l2d_sam_iter2 5 files); no network calls/downloads performed. Full receipt: `docs/evidence/v061-installer-dry-run.json`.
- Python unit tests with isolated psd-tools target: **23/23 passed** (12 worker protocol/security, 9 installer, 2 real controlled PSD). Without psd-tools in default env, PSD tests skip.
- Docker build/run, `install-worker.sh` execution, `nvidia-smi`/CUDA probe success, and actual model download were not possible/executed on this host and are explicitly **blocked/unverified**.
