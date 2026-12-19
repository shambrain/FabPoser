# v0.6 Backend Preflight Evidence

**Captured:** 2026-12-19/20 local workstation, Windows PowerShell / Windows 10.
**Scope:** already-installed local environment and configured tooling only. No drivers,
runtimes, Python packages, model weights, WSL distros, containers or remote hosts were
installed, downloaded, discovered or contacted.

## Result

**BLOCKED — no compatible See-through inference environment is available or configured.**

The pinned upstream runtime expects Python 3.12 with PyTorch 2.8 CUDA/ROCm, diffusers
0.37.0, psd-tools 1.14.2, bitsandbytes 0.49.2 and a validated supported GPU. This host
is Windows 10 19045 with an AMD Radeon RX 6700 XT 12 GB, default Python 3.15.1/3.11,
no CUDA, no validated ROCm runtime, no torch/diffusers/bitsandbytes/psd-tools, no
verified model weights, no WSL distro, no Docker, no SSH configuration and no
configured private compute host.

## Observed environment

| Item | Observed |
|---|---|
| OS | Microsoft Windows 10 Pro, version 10.0.19045, 64-bit |
| CPU | AMD Ryzen 5 7600X 6-Core / 12 logical processors |
| RAM | 31.1 GB |
| Displays/GPUs | Virtual Display Driver; AMD Radeon(TM) Graphics; AMD Radeon RX 6700 XT (driver 32.0.21045.35002; 12 GB class) |
| Python default | 3.15.1 (`C:\Python315\python.exe`) |
| Python versions known to launcher | 3.15*, 3.11 (`py -0p`) |
| `import torch` | Failed — not installed |
| `import diffusers` / `transformers` / `bitsandbytes` / `psd_tools` / `onnxruntime` | Failed — not installed |
| `import PIL` | 13.0.0 (only present package in the checked list) |
| `nvidia-smi` | Not present / no output |
| Docker / SSH | Not present on PATH |
| WSL | No distribution available |
| Pinned upstream checkout (temp reference clone) | `git rev-parse HEAD` = `fc4440db7c076518e313f378e28b1504e9886a95` (clean) |
| Configured local/private compute hosts | None |

## Worker preflight CLI (exact observed JSON)

Command:

```powershell
python worker/seethrough/worker.py preflight `
  --upstream-dir C:\Users\Administrator\AppData\Local\Temp\opencode\see-through-verify `
  --quantization nf4
```

Exit code: `3`.

```json
{
  "protocolVersion": 1,
  "platform": "Windows-10-10.0.19045-SP0",
  "python": "3.15.1",
  "available": false,
  "checks": [
    {
      "name": "Python 3.12 isolated environment",
      "ok": false,
      "detail": "Python 3.15.1 (C:\\Python315\\python.exe)."
    },
    {
      "name": "PyTorch CUDA/ROCm runtime",
      "ok": false,
      "detail": "torch/diffusers runtime not importable: No module named 'torch'"
    },
    {
      "name": "bitsandbytes NF4",
      "ok": false,
      "detail": "bitsandbytes not importable: No module named 'bitsandbytes'"
    },
    {
      "name": "pinned upstream checkout",
      "ok": true,
      "detail": "Upstream checkout at pinned fc4440db7c076518e313f378e28b1504e9886a95 (clean)."
    },
    {
      "name": "model weights",
      "ok": false,
      "detail": "No --models-dir provided; weights are never bundled/downloaded automatically."
    }
  ],
  "reason": "Python 3.12 isolated environment: Python 3.15.1 (C:\\Python315\\python.exe).; PyTorch CUDA/ROCm runtime: torch/diffusers runtime not importable: No module named 'torch'; bitsandbytes NF4: bitsandbytes not importable: No module named 'bitsandbytes'; model weights: No --models-dir provided; weights are never bundled/downloaded automatically."
}
```

The bundled app's local preflight similarly reports `BLOCKED` (`Supported OS: win32 build
19045`, `No CUDA; ROCm not validated for RX 6700 XT`, `Python 3.15.1; isolated env
missing`, `No local weight manifest verified`). The Windows desktop host check confirmed
the same blocked state in the real WebView2 application.

## Worker foundation test result (not inference)

Command: `python -m unittest worker/seethrough/test_worker.py -v`

Observed: **Ran 12 tests — OK** (12/12). These tests use synthetic captures and mocked
process/preflight boundaries to validate request schemas, path confinement, explicit
argv without shell, local private-compute refusal, full snapshot pins/extra-file/hash checks,
clean vs dirty/untracked checkout checks, fixture normalization/limits, existing-directory refusal,
same-filesystem staged publish and partial-output rollback. They do not
execute a model and do not produce real See-through outputs.

## Why this is not sufficient for real inference

- Upstream's pinned `requirements.txt` targets Python 3.12 and `torch==2.8.0+cu128`;
  this host has neither Python 3.12 in an isolated environment nor a CUDA GPU/driver.
  AMD ROCm for Windows is limited to officially listed GPU targets; RX 6700 XT on
  Windows 10 is not a validated target here and no ROCm/CUDA stack was forced.
- No upstream weight snapshot was downloaded or installed. FabPoser never bundles
  or auto-downloads weights; the full LICENSE/NOTICE audit is in
  `docs/evidence/v06-model-manifest.json` and `THIRD-PARTY-NOTICES.md`.
- No separate private compute host was provided or configured, and no unsupported
  network discovery was performed.

## Next action for Gate 2/4

On an explicitly provisioned compatible GPU host (or a user-provided paired private
worker), review `docs/SEE-THROUGH-INTEGRATION.md` and
`docs/third-party/see-through/*`, install the pinned upstream environment and weights
explicitly, run the preflight command until it reports `available:true`, then run a
real job with a user-authorized test image and record raw outputs, hashes, timing,
peak RAM/VRAM and environment in `v06-inference-results.json` and the artwork
evaluation evidence.
