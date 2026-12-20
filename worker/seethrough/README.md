# FabPoser isolated See-through worker (protocol v1)

This directory contains the isolated Python worker for FabPoser's Anime Reconstruction
workflow. It validates and hashes inputs, preflights a pinned upstream checkout/runtime/weights,
runs the pinned upstream quantized PSD script through an explicit argv array (no shell) via the
narrow compatibility launcher `run_upstream_quantized.py`, normalizes actual PSD outputs into
FabPoser's source-aligned package contract, validates the package and cleans private job files.

**Real inference is capability-validated on this host (2026-12-20):** Windows 10 19045 +
AMD Radeon RX 6700 XT (`gfx1031`, 12 GB) using an isolated Python 3.12.10 venv with
`torch 2.14.0+rocm10.2.0` / `torchvision 0.29.0+rocm10.2.0`, ROCm 10.2.0, `bitsandbytes 0.51.0`,
`psd-tools[composite] 1.14.2` (resolved from public PyPI), `diffusers 0.37.0`, `transformers 5.0.0`
and SHA-256-verified pinned weights. Real 1/4/30-step runs produced real PSD/depth outputs and
normalized packages; `worker.py preflight` exits 0 with `available: true`; `worker.py run` was
exercised end-to-end; and a real 14-layer package was imported/edited/saved/reopened/exported in
the built app. RX 6700 XT on Windows 10 is **not** listed in AMD's published ROCm support matrix,
so preflight reports `supportLevel: "capability-validated-community"`, `vendorListed: false` and
allows execution only after real GPU operation + NF4 probes pass.

The Linux x86_64 NVIDIA CUDA 12.8 route remains implemented but **unverified here** (no NVIDIA
GPU/Linux/Docker host on this machine). No weights are bundled or auto-downloaded; original CC0
evaluation artwork is not committed. See `docs/evidence/v061-real-backend-validation.md` for the
complete observed numbers, hashes, failures and remaining blockers.

Pinned upstream: `https://github.com/shitagaki-lab/see-through` @
`fc4440db7c076518e313f378e28b1504e9886a95` (Apache-2.0). Model repositories and weight file
sizes/SHA-256 are recorded in `docs/evidence/v06-model-manifest.json`; verbatim LICENSE/NOTICE
files are under `docs/third-party/see-through/`.

## Files

- `worker.py` — request validation, clean/pinned preflight (Linux/CUDA or capability-probed
  Windows/ROCm), isolated subprocess launch (process-tree cancellation/timeout), progress events,
  private job directory, staging/validation, same-filesystem staging + no-replace rename publish
  (never deletes existing targets) and cleanup. Local execution of `backend: private-compute`
  requests is rejected as `unsupported-backend`; private jobs require a real paired remote
  transport. Long-job default timeout is 7200 s.
- `run_upstream_quantized.py` — compatibility launcher for the pinned upstream script. It does not
  modify the checkout. On ROCm it replaces diffusers 0.37 group/CPU offload with resident GPU +
  custom chunked SDPA attention (bounded to 160M score elements per call; fixes quantized group
  offload NaNs, CPU-offload device mismatch and stock `"max"` slicing rocBLAS allocation failures
  on long runs) and defaults `PYTORCH_HIP_ALLOC_CONF=expandable_segments:True`. On all platforms
  it applies an in-memory bounds clamp to upstream `_crop_head()` so non-square artwork cannot
  produce empty head crops. CUDA hosts are not shimmed for offload.
- `model_pins.json` — every pinned snapshot file (weights + configs/tokenizers/LICENSE/NOTICE)
  with byte size and SHA-256, generated from `docs/evidence/v06-model-manifest.json`.
  Preflight rejects missing, mismatched or unexpected files.
- `package_normalizer.py` — normalized package manifest contract/validator (including exact
  alignment geometry checks) and a synthetic fixture helper (`normalize_raw_capture`, used only
  by protocol tests).
- `psd_normalizer.py` — real upstream `--save_to_psd` output extraction:
  `<save_dir>/<stem>.psd`, `<stem>_depth.psd`, `<stem>.psd.json`. Frame is the square
  inference resolution; PSD layer iteration is background-to-foreground (bottom-to-top). Layers
  are composited on the square canvas and inversely aligned to source dimensions via Pillow
  bilinear resize + centered crop; alignment metadata is recorded in the normalized package.
  Works with the pinned `psd-tools==1.14.2` (verified in the isolated Python 3.12 environment).
- `install_models.py` — explicit operator-run pinned snapshot installer with profiles, disk
  check, resumable/retried downloads, SHA-256 verification, repair/dry-run and receipt JSON.
- `server.py` — paired HTTPS private-compute worker service (mock fixture mode and real run mode).
- `deploy/` — Linux/CUDA `Dockerfile`, compose file and `install-worker.sh`; captured upstream
  requirements; `requirements-torch-cu128.txt`; and `requirements-rocm102-win.txt` for the
  validated Windows/AMD ROCm route.
- `test_worker.py`, `test_deploy.py`, `test_psd.py` — stdlib/Pillow/psd-tools tests using
  synthetic fixtures and injected boundaries; they do not run model inference.

## Tests

Run the isolated Python tests with the provisioned Python 3.12 venv (so `psd-tools 1.14.2` is
available and all 25 tests execute):

```powershell
<venv>\Scripts\python.exe -m unittest discover -s worker/seethrough -p "test_*.py" -v
```

Latest observed result on the validated host: **25/25 passed** (14 worker/protocol/ROCm/compat,
9 installer/deploy/server, 2 real controlled PSD fixture tests). The cancellation/timeout test
uses a 120 s child sleep and tolerates multi-second host process spawn while asserting prompt
termination on cancel/timeout.

## Preflight

```powershell
git clone https://github.com/shitagaki-lab/see-through.git <upstream-dir>
git -C <upstream-dir> checkout fc4440db7c076518e313f378e28b1504e9886a95

python worker/seethrough/worker.py preflight `
  --upstream-dir <upstream-dir> --models-dir <models-dir> --quantization nf4 --profile low
```

Exit code 0 means available; exit code 3 means unavailable with a structured JSON report
(`available:false`, failed checks and reason). On this host the validated isolated venv reports
`available:true` with a passing real GPU/NF4 probe (see `docs/evidence/v061-real-preflight.json`).
The preflight report includes selected `deviceEnv` (`HIP_VISIBLE_DEVICES`) and
`compatibilityShims`.

Expected explicit snapshot layout (all files in the complete HF snapshots — weights, configs,
tokenizers, model_index/scheduler and LICENSE/NOTICE — verified by byte size and SHA-256; extra
files rejected):

```
<models-dir>/seethrough-layerdiff3d-nf4/...   # nf4; or seethrough-layerdiff3d for --quantization none
<models-dir>/seethrough-marigold-nf4/...      # nf4; or seethrough-marigold for --quantization none
<models-dir>/seethrough-l2d-sam-iter2/...     # optional parser snapshot (--include-parser)
```

### Validated Windows AMD ROCm route (capability-probed)

Create an isolated Python 3.12 venv outside the repository, then:

```powershell
python -m pip install --index-url https://stable.repo.amd.com/rocm/whl-next/ `
  --extra-index-url https://pypi.org/simple -r worker/seethrough/deploy/requirements-rocm102-win.txt
python -m pip install -r worker/seethrough/deploy/upstream-requirements.txt
```

Do not install `upstream-requirements-inference-bnb.txt` on this route (it pins bitsandbytes
0.49.2 without a ROCm Windows binary); `requirements-rocm102-win.txt` pins bitsandbytes 0.51.0.
Install pinned weights explicitly after license review:

```powershell
<venv>\Scripts\python.exe worker/seethrough/install_models.py `
  --models-dir <models-dir> --profile low --include-parser
```

### Linux/CUDA route (implemented, not verified on this host)

Use `deploy/Dockerfile` + `deploy/docker-compose.yml` or `deploy/install-worker.sh` with an
NVIDIA CUDA 12.8 host; exact pinned requirements are `requirements-torch-cu128.txt` and
`upstream-requirements*.txt`. The Docker image copies `run_upstream_quantized.py` with the
worker. Neither Docker nor the install script was executed on this Windows host.

## Run a job

Request JSON (protocol v1; same validated shape as `src/models/seeThroughProtocol.ts`):

```json
{
  "protocolVersion": 1,
  "jobId": "job-001",
  "source": { "name": "character.png", "width": 512, "height": 512, "sha256": "<64 lowercase hex>" },
  "options": {
    "backend": "local",
    "upstreamRepository": "https://github.com/shitagaki-lab/see-through",
    "upstreamRevision": "fc4440db7c076518e313f378e28b1504e9886a95",
    "quantization": "nf4",
    "resolution": 1280,
    "depthResolution": 768,
    "steps": 30,
    "seed": 42,
    "groupOffload": true,
    "cpuOffload": true,
    "maxLayers": 23,
    "outputFormat": "fabposer-seethrough-package",
    "outputSchemaVersion": 1
  }
}
```

```powershell
<venv>\Scripts\python.exe worker/seethrough/worker.py run `
  --request request.json --source <source.png> --package-dir <new-output-dir> `
  --upstream-dir <upstream-dir> --models-dir <models-dir> --timeout 7200
```

`--job-dir` may name a non-existent private directory; existing directories are never reused or
deleted. `--package-dir` must not already exist. Publishing copies the validated package to a
unique sibling staging directory on the target filesystem and renames without replacing an
existing target. On failure only job-owned staging is removed and no partial package is
published. Progress events and the final structured result are printed as JSON lines with the
job ID; stages are named and fractions are unknown (`null`). A real end-to-end smoke run through
this CLI is recorded in `docs/evidence/v061-real-backend-validation.md`.

For `backend: "private-compute"`, the request must include explicit
`confirmation: { explicitRemoteTransferConsent: true, endpointHost, endpointId }` with validated
host/id formats, but this local worker refuses to run it (`unsupported-backend`). Private compute
requires a real paired HTTPS compute host/transport with native certificate validation/pinning
support, which is not present on this workstation.

## Output package

See `docs/SEE-THROUGH-INTEGRATION.md` section 5 and `src/models/seeThroughPackage.ts`. The
normalized package contains `manifest.json` and referenced `.png` assets only; max 23 layers,
32 MB per asset, 128 MB total compressed package, 768 MiB decoded budget (validated before PNG
allocation; fits real full-resolution 15-layer artwork), max 8192 px / 32 MP source. Schema v4
scene persistence is bounded at 768 MiB derived/payload, 480 MiB project JSON characters (below
V8's ~512 MB single-string limit; oversize saves fail clearly), with no auto-download/upload.
FabPoser's native importer validates everything before creating one undoable
`See-through Reconstruction` group above the immutable source layer.
