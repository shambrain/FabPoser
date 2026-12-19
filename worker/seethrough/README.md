# FabPoser isolated See-through worker (protocol v1)

This directory contains the isolated Python worker foundation for FabPoser v0.6's
Anime Reconstruction workflow. It validates and hashes inputs, preflights a pinned
upstream checkout/runtime/weights, runs the pinned upstream quantized PSD script with
explicit argv arrays (no shell), normalizes actual PSD outputs into FabPoser's
source-aligned package contract, validates the package and cleans private job files.

**Real inference is not available or claimed on the current Windows 10 + AMD RX
6700 XT host.** Python 3.12, PyTorch 2.8 CUDA/ROCm, diffusers, psd-tools 1.14.2,
bitsandbytes 0.49.2 and pinned weights are not installed there. Commands below only
become functional on an explicitly provisioned compatible host after the user has
reviewed the captured LICENSE/NOTICE terms. No weights are bundled or downloaded by
this worker or FabPoser.

Pinned upstream: `https://github.com/shitagaki-lab/see-through` @
`fc4440db7c076518e313f378e28b1504e9886a95` (Apache-2.0). Model repositories and
weight file sizes/SHA-256 are recorded in `docs/evidence/v06-model-manifest.json`;
verbatim LICENSE/NOTICE files are under `docs/third-party/see-through/`.

## Files

- `worker.py` — request validation, clean/pinned preflight, isolated subprocess launch
  (process-tree cancellation/timeout), progress events, private job directory,
  staging/validation, same-filesystem staging + no-replace rename publish (never deletes
  existing targets) and cleanup. Local execution of `backend: private-compute` requests is
  rejected as `unsupported-backend`; private jobs require a real paired remote transport.
- `model_pins.json` — every pinned snapshot file (weights + configs/tokenizers/LICENSE/NOTICE)
  with byte size and SHA-256, generated from `docs/evidence/v06-model-manifest.json`.
  Preflight rejects missing, mismatched or unexpected files.
- `package_normalizer.py` — normalized package manifest contract/validator (including exact
  alignment geometry checks) and a synthetic fixture helper (`normalize_raw_capture`, used only
  by protocol tests).
- `psd_normalizer.py` — real upstream `--save_to_psd` output extraction:
  `<save_dir>/<stem>.psd`, `<stem>_depth.psd`, `<stem>.psd.json`. Frame is the square
  inference resolution; PSD layer iteration is background-to-foreground (bottom-to-top).
  Layers are composited on the square canvas and inversely aligned to source
  dimensions via Pillow bilinear resize + centered crop; alignment metadata is
  recorded in the normalized package. This branch requires `psd-tools==1.14.2` and
  has not been executed on the blocked local host.
- `test_worker.py` — stdlib/Pillow unit tests (12 tests) using synthetic fixtures and
  injected boundaries only.

## Tests

```powershell
python -m unittest worker/seethrough/test_worker.py -v
```

Current result on the blocked host: 12/12 pass. These tests validate protocol/type/
confirmation handling, local private-compute refusal, path confinement, no-shell argv,
unavailable preflight, full snapshot pin/extra-file/hash checks, clean vs dirty/untracked
checkout checks, fixture package validation/limits, existing-directory refusal, same-filesystem
staged publish/rollback and cleanup; they do not run a model or claim inference.

## Preflight

```powershell
git clone https://github.com/shitagaki-lab/see-through.git <upstream-dir>
git -C <upstream-dir> checkout fc4440db7c076518e313f378e28b1504e9886a95

python worker/seethrough/worker.py preflight `
  --upstream-dir <upstream-dir> --models-dir <models-dir> --quantization nf4
```

Exit code 0 means available; exit code 3 means unavailable with a structured JSON
report (`available:false`, failed checks and reason). On the current host it exits 3.

Expected explicit snapshot layout (all files in the complete HF snapshots - weights, configs,
tokenizers, model_index/scheduler and LICENSE/NOTICE - verified by byte size and SHA-256; extra
files rejected):

```
<models-dir>/seethrough-layerdiff3d-nf4/...   # nf4; or seethrough-layerdiff3d for --quantization none
<models-dir>/seethrough-marigold-nf4/...      # nf4; or seethrough-marigold for --quantization none
```

Environment requirements from the pinned upstream `requirements.txt`:
Python 3.12, `torch==2.8.0+cu128`, `diffusers==0.37.0`, `psd-tools[composite]==1.14.2`,
`bitsandbytes==0.49.2` (from `requirements-inference-bnb.txt`) and a validated
compatible CUDA/ROCm GPU. Create an isolated environment; do not install into the
global Python used by the workstation.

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
python worker/seethrough/worker.py run `
  --request request.json --source <source.png> --package-dir <new-output-dir> `
  --upstream-dir <upstream-dir> --models-dir <models-dir> --timeout 1800
```

`--job-dir` may name a non-existent private directory; existing directories are
never reused or deleted. `--package-dir` must not already exist. Publishing copies the
validated package to a unique sibling staging directory on the target filesystem and renames
without replacing an existing target. On failure only job-owned staging is removed and no
partial package is published. Progress events and the final structured result are printed
as JSON lines with the job ID; stages are named and fractions are unknown (`null`).

For `backend: "private-compute"`, the request must include explicit
`confirmation: { explicitRemoteTransferConsent: true, endpointHost, endpointId }` with
validated host/id formats, but this local worker refuses to run it (`unsupported-backend`).
Private compute requires a real paired HTTPS compute host/transport with native certificate
validation/pinning support, which is not present on this workstation.

## Output package

See `docs/SEE-THROUGH-INTEGRATION.md` section 5 and
`src/models/seeThroughPackage.ts`. The normalized package contains `manifest.json`
and referenced `.png` assets only; max 23 layers, 32 MB per asset, 128 MB total, plus a
256 MB decoded-memory budget in the importer. FabPoser's native importer validates everything
before creating one undoable `See-through Reconstruction` group above the immutable source layer.
