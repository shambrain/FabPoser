# v0.8.0 CUDA/Linux Deployment Validation Status and Acceptance Runbook

**Date:** 2026-12-21
**Status:** static configuration inspected only; **no NVIDIA/Linux/Docker host is available on this Windows 10 AMD machine, so image build/run, NVIDIA device visibility, CUDA/PyTorch/bitsandbytes compatibility and BF16 execution remain UNVERIFIED.** No paid cloud hardware/account was provisioned.

## Static inspection performed

- `worker/seethrough/deploy/Dockerfile`: Ubuntu 24.04 + `nvidia/cuda:12.8.1-runtime`, Python 3.12 venv, exact PyTorch 2.8.0+cu128 wheels, clean pinned upstream `fc4440db…` checkout/HEAD+clean assertion, captured upstream requirements + bitsandbytes 0.49.2, pinned import assertions, non-root user, offline HF env, no weights baked in. **Fixed in v0.8:** copies `run_upstream_quantized.py` into the image alongside `worker.py` so the worker launcher exists on the CUDA route.
- `docker-compose.yml`: loopback-only publish, NVIDIA toolkit GPU reservation, read-only models/TLS mounts, bounded tmpfs jobs, dropped capabilities/no-new-privileges, pairing secrets as mounted files.
- `install-worker.sh`: Linux-only guard now points Windows users to the capability-probed ROCm requirements; clean pinned checkout; version assertions; no driver/weight install.
- `install_models.py`: explicit profiles (`low` NF4 1024/768, `balanced` NF4 1280/768, `quality` BF16 1536/1024), disk check, resume/retry, SHA-256 verification, receipt, parser snapshot. The **20 GiB BF16 VRAM threshold is an unverified policy**, not benchmark-backed; 512 NF4 measured 4.52 GB, 768/512 NF4 measured 6.28 GB, no BF16 measurements exist.
- Upstream requirements pin bitsandbytes 0.49.2; the Windows ROCm route explicitly deviates to 0.51.0 (recorded/tested). CUDA route keeps 0.49.2 as pinned.

## Hardware acceptance runbook (execute when a real NVIDIA/Linux host is available)

1. Provision Ubuntu 24.04 x86_64, NVIDIA GPU/driver + Container Toolkit (or bare-metal CUDA 12.8); record GPU name, VRAM, driver, CUDA, Docker version.
2. `docker build -f worker/seethrough/deploy/Dockerfile -t fabposer-seethrough:test worker/seethrough` (and `docker compose -f worker/seethrough/deploy/docker-compose.yml config`), then start with explicit read-only model mount + TLS/pairing secrets.
3. Verify `nvidia-smi` inside container, exact `torch 2.8.0+cu128`, `diffusers 0.37.0`, `transformers 5.0.0`, `psd-tools 1.14.2`, `bitsandbytes 0.49.2`, and clean pinned upstream.
4. Explicitly install weights with `install_models.py --profile low|balanced|quality` after license review; verify receipt hashes and rerun offline with network disabled; corrupt one cached file and verify preflight rejects it (no silent redownload).
5. Run preflight (`available:true`), then real 512/768/1024 (and BF16 where VRAM permits) inference with fixed seed 30 steps; record wall time, peak VRAM/RSS, PSD/normalized package hashes, and `evaluate-benchmark-v080.py` metrics on the fixed corpus.
6. Exercise cancellation, timeout, OOM (oversized resolution), worker restart, and real PSD normalization/import/save/reopen/export; verify `worker.py run` atomic publish and cleanup.
7. Run `node scripts/native-tls-integration.mjs`/desktop native TLS test against the paired worker if private transport is used; record evidence before claiming CUDA/Linux/BF16 support.
