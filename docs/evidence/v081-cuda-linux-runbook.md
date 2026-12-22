# v0.8.1 CUDA 12.8 / Linux External-Host Validation Runbook

**Status:** static inspection only on this Windows/AMD host. **No NVIDIA GPU, Linux, WSL, Docker CLI or BF16 execution is available here; nothing in this runbook has been executed by the agent.** Do not describe the CUDA/Linux/BF16 configuration as validated until every gate below is run on a compatible host and evidence is recorded.

## Static configuration audit performed

- `worker/seethrough/deploy/Dockerfile`: Ubuntu 24.04 + `nvidia/cuda:12.8.1-runtime`, Python 3.12 venv, pinned PyTorch 2.8.0+cu128 (`requirements-torch-cu128.txt`), clean pinned upstream `fc4440db…` checkout/HEAD+clean assertions, upstream requirements + bitsandbytes 0.49.2, pinned import assertions, non-root user, offline Hugging Face env, no weights baked; copies `run_upstream_quantized.py` alongside `worker.py` (v0.8 fix).
- `worker/seethrough/deploy/docker-compose.yml`: loopback-only `127.0.0.1:${FABPOSER_WORKER_PORT:-8443}:8443` publish, NVIDIA device reservation, read-only models/TLS mounts, tmpfs `/jobs` (4 GiB) and `/tmp` (1 GiB), `no-new-privileges`, `cap_drop: ALL`, pairing secrets as mounted files.
- `worker/seethrough/install_models.py`: explicit profiles (`low`: NF4 1024/768; `balanced`: NF4 1280/768; `quality`: BF16 1536/1024), disk check, resume/retry, SHA-256 receipt and parser snapshot. The **20 GiB BF16 VRAM threshold is an unverified policy**; only 512 NF4 (4.52 GB) and 768/512 NF4 (6.28 GB) were measured on ROCm.
- `docker` command is not installed on this host; `nvidia-smi`/CUDA unavailable. Static inspection only.

## External-host acceptance runbook (first actual NVIDIA/Linux validation)

1. Provision Ubuntu 24.04 x86_64 + NVIDIA GPU/driver + NVIDIA Container Toolkit (or bare-metal CUDA 12.8). Record GPU model, VRAM, driver, container runtime, Docker version, kernel.
2. Build: `docker build -f worker/seethrough/deploy/Dockerfile -t fabposer-seethrough:test worker/seethrough` and `docker compose -f worker/seethrough/deploy/docker-compose.yml config`. Record image digest and build log.
3. Create `secrets/tls_cert.pem`, `secrets/tls_key.pem`, `secrets/pairing.json` (mode 0600 for key/pairing on host) and a read-only models directory. Ensure no weights are baked in the image.
4. Start compose; verify `nvidia-smi` inside container, exact imports (`torch 2.8.0+cu128`, `diffusers 0.37.0`, `transformers 5.0.0`, `psd-tools 1.14.2`, `bitsandbytes 0.49.2`), pinned upstream clean checkout, `/v1/health` and authenticated `/v1/preflight` over HTTPS.
5. Explicitly install weights after license review: `install_models.py --profile low` (or `balanced`/`quality` only on adequate VRAM); verify receipt hashes; re-run with network disabled; corrupt one cached file and verify preflight rejects it without silent redownload.
6. Run real inference at 512/512 30 steps with seed 42 on at least 3 CC0 corpus artworks; record wall time, peak VRAM, peak RSS, PSD/depth/normalized package hashes and `evaluate-corpus-v081.py` metrics. Only then attempt 768/1024/1280 and BF16 where VRAM permits.
7. Exercise cancellation, timeout, OOM/oversized request rejection, worker restart, stale job cleanup, and `worker.py run` atomic publish.
8. If private transport is used, run `node scripts/native-tls-integration.mjs` plus a loopback desktop test with a real CA-signed/test-root leaf; production hosts must use OS-trusted certificates and explicit leaf pin configuration. Record evidence under `docs/evidence/` and update the hardware matrix.
