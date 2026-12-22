# v0.9.0 NVIDIA/Linux/CUDA/BF16 Status

**Status:** **hardware-unverified / blocked in this environment.** No NVIDIA GPU, Linux/WSL distribution, Docker CLI, remote NVIDIA host, or administrator rights to enable WSL/Hyper-V were available.

## Exact blocked prerequisites

- Authorized x86_64 Linux host (for example Ubuntu 24.04 per NVIDIA CUDA 12.8 supported matrix) with supported NVIDIA driver and NVIDIA Container Toolkit, or equivalent authorized Linux/NVIDIA workstation.
- Docker 24+ / Compose v2 to build and run `worker/seethrough/deploy/Dockerfile` + `docker-compose.yml`; the actual image build and GPU visibility have not been run.
- Explicit operator acceptance of pinned model licenses plus ~6.99 GB pinned weights installed via `install_models.py`; no weights are downloaded or committed here.
- For BF16 `quality` profile: NVIDIA GPU with >=20 GiB VRAM (installer/preflight policy threshold, not benchmark-validated) and ~? additional BF16 weights/disk; unavailable on this 12 GiB AMD host.
- For public/remote TLS validation: a second authorized worker PC/network and certificates; see `v090-remote-worker-deployment.md`.

## Static audit completed

- `worker/seethrough/deploy/Dockerfile` uses `nvidia/cuda:12.8.1-runtime-ubuntu24.04`, Python 3.12, pinned upstream commit `fc4440db7c076518e313f378e28b1504e9886a95`, pinned PyTorch 2.8.0 CUDA 12.8 requirements, upstream requirements + bitsandbytes 0.49.2, non-root user 10001, code-only copy, no weights baked, loopback/internal bind by default.
- `docker-compose.yml` publishes only `127.0.0.1:8443` by default, mounts models/secrets read-only, resource reservation for one NVIDIA GPU, tmpfs jobs/cache, `no-new-privileges`, drops all caps, pairing token file mount.
- `worker.py` retains strict CUDA 12.8 checks and real allocation probe; ROCm path remains separate capability-probed community route. `install_models.py` profile definitions include low/balanced/quality with NF4/BF16 and exact hashes.

## Commands prepared for an authorized host (not executed)

```bash
cd worker/seethrough
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r deploy/requirements-torch-cu128.txt
# pin upstream checkout at fc4440db and install upstream/bnb requirements as in Dockerfile,
# then explicitly accept licenses and run: python install_models.py --profile balanced --accept-license ...
python worker.py preflight --upstream-dir ... --models-dir ... --quantization nf4
# build/run worker container, mount models+TLS+pairing secrets, then run FabPoser remote workflow
```

Record actual OS/kernel/NVIDIA driver/CUDA/cuDNN/torch/transformers/bitsandbytes versions, preflight checks, small/real inference layer counts, wall time, peak GPU/CPU memory, PSD normalization, UI import/save/reopen/export and cleanup. Do not treat this static audit as qualification.
