# FabPoser v0.6.0 - See-through Anime Reconstruction Integration

**Status (2026-12-20, real-backend validation update): integration foundation implemented and verified; real local pinned See-through inference, real PSD extraction, real normalized packages, real `worker.py run` CLI execution and built-app real-package UI import/edit/save/reopen/camera/export are now VERIFIED on this Windows 10 19045 + AMD RX 6700 XT host through a capability-probed AMD ROCm 10.2 route.** Linux/CUDA/Docker/clean-machine execution, BF16 quality inference and live native certificate-pin private-compute transport remain unverified and are not claimed. See `docs/evidence/v061-real-backend-validation.md`, `v061-real-artwork-evaluation.md`, `v061-real-inference-results.json`, `v061-real-preflight.json` and `v061-real-ui-validation.json`. The earlier v0.6.0/v0.6.1 blocked-host sections below are retained as historical records and are superseded by this update.

FabPoser v0.6 adds the pinned See-through contract, an isolated Python worker foundation with a source-aligned normalized package format, a native importer that turns validated semantic layers/depth into editable FabPoser scene layers, an Anime Reconstruction review workflow (mode 5), independent review fixes and honest preflight/license/compute-status UI. The real 30-step 512 px runs on this host produced genuine PSDs/normalized packages (14 layers on transparent CC0 artwork, 15 layers on opaque-background CC0 artwork); the app's real 14-layer package workflow passed 16/16 built-app UI checks. Vendor ROCm matrix caveat: Windows 10 + RX 6700 XT/gfx1031 is not vendor-listed; the worker reports `capability-validated-community` and requires real GPU/NF4 probes. Linux x86_64 NVIDIA CUDA 12.8 remains implemented-but-unverified here; Docker/compose/install script were not executed.

The product invariant is unchanged: the imported source artwork is immutable; camera moves are deterministic scene transforms; derived AI semantic layers are clearly marked `ai-inferred` and never presented as recovered truth.

---

## 1. Pinned upstream and model provenance

### Upstream code

- Repository: `https://github.com/shitagaki-lab/see-through`
- Pinned revision: `fc4440db7c076518e313f378e28b1504e9886a95`
- License: Apache-2.0. The pinned raw LICENSE was captured LF-verbatim as
  `docs/third-party/see-through/shitagaki-lab__see-through_fc4440db7c076518e313f378e28b1504e9886a95_LICENSE`
  (11,357 bytes, SHA-256 `c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4`).

The task brief mentioned `inference/utils/inference_utils.py` and `inference/utils/io_utils.py`. At the pinned revision the actual files are:

- `inference/scripts/inference_psd_quantized.py` (quantized LayerDiff 3D -> Marigold -> PSD pipeline)
- `common/utils/inference_utils.py`
- `common/utils/io_utils.py`
- `common/utils/cv.py`
- `common/assets/bodytags_v3.json`
- `common/modules/...`, `annotators/...`, `requirements.txt`, `requirements-inference-bnb.txt`

### Pinned weights (never bundled, never auto-downloaded)

All repository IDs, revisions, snapshot files, byte sizes and SHA-256 values are recorded in
`docs/evidence/v06-model-manifest.json` and mirrored for the worker in
`worker/seethrough/model_pins.json`.

| Component | Hugging Face repository | Revision | Weights terms (inherited) |
|---|---|---|---|
| See-through anime Marigold depth | `layerdifforg/seethroughv0.0.1_marigold` | `4f4ffc46050b6feb764b628859968a26e76e6b6a` | Marigold Depth v1.1 OpenRAIL++-M + Stable Diffusion 2 CreativeML OpenRAIL++-M Attachment A restrictions; Apache-2.0 for authors' contribution |
| Marigold depth NF4 | `24yearsold/seethroughv0.0.1_marigold_nf4` | `e53b344b5aa5beec7c141bd5601decaaff0898c9` | NF4 derivative of the same OpenRAIL++-M family; Apache-2.0 for authors' contribution |
| LayerDiff 3D | `layerdifforg/seethroughv0.0.2_layerdiff3d` | `4477e6ce529bc6a141732e1a55a4932176db3b89` | Animagine XL 4.0 / SDXL 1.0 OpenRAIL++-M + LayerDiffuse Open RAIL-M + SDXL-VAE-FP16-Fix MIT; Apache-2.0 for authors' contribution |
| LayerDiff 3D NF4 | `24yearsold/seethroughv0.0.2_layerdiff3d_nf4` | `96f9311ff449dc86cfaba101ce4dfb4fd4958b80` | NF4 derivative of the same OpenRAIL++-M / Open RAIL-M family; Apache-2.0 for authors' contribution |
| Body-part parser (optional annotator) | `24yearsold/l2d_sam_iter2` | `0b0608310fb7a89e32ecd7397147a249540cf1e7` | Apache-2.0 (SAM-HQ / SAM base; retain LICENSE/NOTICE) |

Implementation notes from the pinned source:

- `inference/scripts/inference_psd_quantized.py` `REPO_MAP` selects `24yearsold/seethroughv0.0.1_marigold`
  for `--quant_mode none` (Hugging Face reports the same commit `4f4ffc...` as
  `layerdifforg/seethroughv0.0.1_marigold`). The worker passes explicit local snapshot directories
  through `--repo_id_layerdiff` / `--repo_id_depth` with offline HF env, so it never relies on
  automatic downloads or cache naming.
- The quantized PSD script runs LayerDiff body+head, Marigold depth and PSD assembly.
  `l2d_sam_iter2`/annotators are optional separate tools at this revision and are not loaded by
  `inference_psd_quantized.py`; they remain pinned/audited.
- Preflight checks **every file** in the pinned local snapshot (weights plus configs, tokenizer
  files, scheduler/model_index, LICENSE/NOTICE/README/.gitattributes) by byte size and SHA-256 and
  rejects missing, mismatched or unexpected files. Upstream checkout verification requires the
  exact commit and a clean worktree with no untracked files; the child runs with a per-job
  `PYTHONPYCACHEPREFIX` so local bytecode caches are not read.

### Licensing clarification and captured terms

All LICENSE/NOTICE files fetched at the pinned upstream commit and each model revision are stored
under `docs/third-party/see-through/` (model files verified byte-for-byte against live pinned raw
files). `THIRD-PARTY-NOTICES.md` carries attribution and summaries. The authors' clarification
(`https://github.com/shitagaki-lab/see-through/issues/43`) states commercial use is permitted for
released weights, **but OpenRAIL-derived families require their applicable use restrictions to be
included in enforceable terms governing use when distributed or hosted as a service**. Apache-2.0
code licensing does not replace weight terms. This is not legal advice.

The UI shows each component's exact repository/revision, separate code and weights licenses,
inherited restrictions, captured LICENSE/NOTICE names, pinned weight hashes and the issue #43
summary. Manual install commands and package import are hidden/disabled until the user explicitly
acknowledges the LICENSE/NOTICE terms. Nothing downloads automatically.

---

## 2. Compute-host feasibility (blocker)

Checked only the already-installed local environment and configured tooling. No drivers, CUDA/ROCm
runtimes, Python environments, Docker images, WSL distros or model weights were installed or
downloaded for this work.

Observed on 2026-12-19/20:

- OS: Windows 10 Pro build 19045, 64-bit; CPU: AMD Ryzen 5 7600X; RAM: 31.1 GB
- GPU: AMD Radeon RX 6700 XT 12 GB class (driver 32.0.21045.35002); no CUDA, no validated ROCm
- Python: default 3.15.1 and 3.11; no Python 3.12 isolated environment
- Missing runtime packages: `torch`, `diffusers`, `transformers`, `bitsandbytes`, `psd_tools`,
  `onnxruntime` (Pillow 13.0.0 present)
- No `nvidia-smi`, WSL distribution, Docker, SSH client/config, or configured private compute host
- Pinned upstream clone verified at `fc4440db7c076518e313f378e28b1504e9886a95`
- `python worker/seethrough/worker.py preflight --upstream-dir ... --quantization nf4` exits 3
  with `available:false`

Upstream expects Python 3.12, `torch==2.8.0+cu128`, `diffusers==0.37.0`, `psd-tools==1.14.2`,
`bitsandbytes==0.49.2` and a validated compatible GPU. This Windows 10 + RX 6700 XT host is not a
verified target. Real inference remains **blocked at Gate 2/4**; exact evidence is in
`docs/evidence/v06-backend-preflight.md` and `v06-inference-results.json`.

---

## 3. Actual upstream output contract (verified from pinned source)

Reading the pinned `inference_psd_quantized.py`, `common/utils/inference_utils.py` and
`common/utils/io_utils.py` gives the actual `--save_to_psd` contract:

```
<save_dir>/<source_stem>.psd          RGBA pixel layers (psd-tools iteration background -> foreground)
<save_dir>/<source_stem>_depth.psd    matching grayscale depth layers
<save_dir>/<source_stem>.psd.json     { parts: {...}, frame_size: [resolution, resolution] }
<save_dir>/<source_stem>/src_img.png  square padded inference canvas
<save_dir>/<source_stem>/<tag>.png    raw body/head layer canvases
<save_dir>/<source_stem>/<tag>_depth.png  raw depth canvases
<save_dir>/<source_stem>/reconstruction.png / info.json / stats.json
```

Normalizer rules:

- The PSD canvas/frame is the **square inference resolution** (`[H, W]`), not original source dimensions.
- Drawing order is the PSD layer order as iterated by `psd-tools==1.14.2` (background to foreground
  = bottom to top). Order is never inferred from filenames or JSON dictionary order.
- Layers are positioned crops (`left`, `top`, pixel bounds); the normalizer validates bounds against
  the square canvas, composites each layer onto a full square canvas, then applies the recorded
  inverse of upstream `center_square_pad_resize`: resize square to `max(sourceW, sourceH)^2`
  (Pillow bilinear) and crop the centered `sourceW x sourceH` rectangle. Alignment metadata is
  recorded in the normalized manifest and validated exactly by importers. The PSD JSON size is
  capped at 4 MB; the manifest records raw upstream output SHA-256 hashes.
- Depth PSD layers are extracted as full-canvas 8-bit grayscale PNGs. Layer alpha lives in the RGBA
  assets (inspectable alpha channel). A package may supply optional grayscale `mask` assets for
  future variants; the importer applies them when present. **Per-layer derived alpha/layerDepth
  painting is not implemented in v0.6**; the existing global mask/depth editors operate on
  source/global working buffers, while imported layers support rename/order/visibility/lock/opacity/
  transform/depthOffset and undo.
- The worker rejects missing/duplicate/non-pixel/transparent layers, out-of-bounds offsets, invalid
  files, non-matching resolution and unpinned revisions. The PSD branch is explicitly unexecuted on
  this host (`psd-tools`/torch/weights absent); it was written against pinned source and
  psd-tools 1.14.2 documentation and must be validated on a compatible host before claiming real
  inference.

---

## 4. Worker architecture and security

### Python isolated worker (`worker/seethrough/`)

Files: `worker.py`, `package_normalizer.py`, `psd_normalizer.py`, `model_pins.json`,
`test_worker.py`, `README.md`.

- Protocol v1 request/result/progress with job IDs, named stages (`preflight`, `validate-source`,
  `load-layerdiff`, `layerdiff`, `write-semantic-layers`, `unload-layerdiff`, `load-marigold`,
  `depth`, `unload-marigold`, `postprocess`, `validate-outputs`, `ready-for-import`), no invented
  percentages, stale-ID rejection helpers, strict Python integer/bool checks, whitelisted
  confirmation fields and requested `maxLayers` enforcement.
- Request validation bounds dimensions (<=8192 px / 32 MP), SHA-256, quantization (`nf4`/`none`),
  resolution/depth resolution, steps, seed, layers (<=23), pinned upstream repo/revision, output
  package format/schema and private confirmation; raw invalid job IDs are not echoed in events and
  failures report the active stage.
- Local execution uses explicit argv arrays (`Popen(..., shell=False)`) against the pinned
  `inference/scripts/inference_psd_quantized.py` and verified absolute local model snapshot
  directories. No arbitrary shell strings or downloaded code run.
- `run_job` explicitly rejects `backend: "private-compute"` with `unsupported-backend`: a private
  request must be executed by a real paired remote transport, never mislabeled by a local run.
- Isolated per-job environment: allowlisted env vars, offline flags (`HF_HUB_OFFLINE=1`,
  `TRANSFORMERS_OFFLINE=1`, `DIFFUSERS_OFFLINE=1`), telemetry-off, per-job
  TEMP/TMP/HF_HOME/TORCH_HOME/PYTHONPYCACHEPREFIX, `PYTHONNOUSERSITE=1`,
  `PYTHONDONTWRITEBYTECODE=1`. Secrets/tokens are not forwarded.
- Preflight verifies Python 3.12, PyTorch 2.8 + CUDA/ROCm, bitsandbytes for NF4, clean pinned
  upstream checkout (HEAD exact, no modified/untracked files, no unverified submodules) and every
  file in both pinned model snapshots (weights + configs/tokenizers/LICENSE/NOTICE) by byte size and
  SHA-256, rejecting unexpected files.
- Job lifecycle: refuses existing job/output directories (never deletes/overwrites user data),
  stages source in a private job dir, cancels/timeouts by terminating the child process tree,
  normalizes into a private staging package, independently validates with Pillow, and publishes by
  copying to a unique sibling staging directory on the target filesystem then renaming without
  replacing an existing target. Failure cleans only job-owned staging and never deletes an existing
  destination; no partial package is published.
- `package_normalizer.py` provides deterministic manifest generation and independent validation
  including exact alignment geometry and requested layer limits; `normalize_raw_capture` is a
  synthetic fixture/protocol helper only. `psd_normalizer.py` implements the real PSD branch
  (unexecuted here).
- Tests: `python -m unittest worker/seethrough/test_worker.py` -> **12/12 passing**: request/type/
  confirmation validation, private-compute local refusal, path confinement/no-shell argv,
  unavailable preflight, fixture normalization/limits/alignment/tamper rejection, model snapshot
  hash + unexpected-file detection, clean vs dirty/untracked checkout, unavailable-backend cleanup,
  existing-dir refusal, mocked normalization/publish and rollback, process cancellation/timeout.

**Not implemented/blocked here:** a real model run, real PSD extraction, host UI process spawning
and live private transport. `Start local inference` is disabled on this host; no UI launch is faked.

### TypeScript protocol, security and importer contracts

- `src/models/seeThrough.ts` / `registry.ts`: pinned upstream/model constants, exact weight pins,
  progress phases, provenance metadata, recorded-host preflight and distinct `codeLicense`,
  `weightsLicense`, `inheritedRestrictions` per component in `SEETHROUGH_MODEL_REGISTRY`; no
  automatic See-through weight downloads.
- `src/models/seeThroughProtocol.ts`: versioned worker request/progress/result validators,
  strict numeric types, pinned repository/revision/model enforcement, safe result manifest path
  validation, stale-job rejection, stats sanitization, manifest hash verification helper, private
  endpoint validation (HTTPS origin only, no embedded credentials/query/path, header-safe endpointId,
  control-free host label, token 24-256 chars, optional lowercase 64-hex pin) and explicit
  per-job confirmation with format checks.
- `src/models/seeThroughTransport.ts`: allowlisted private API paths/methods, generated bearer auth
  headers (never caller-overridable), `credentials:omit`, `redirect:error`, runtime method
  validation, upload cap, streaming response reader with a hard byte cap even without Content-Length,
  cancellation/TLS error mapping during fetch and body reads, 401/403 rejection without reading the
  body, and an injected native certificate-pin verifier requirement when a pin is configured (no
  boolean bypass). No live private server/transport exists here.
- Normalized package decoding enforces a bounded **768 MiB decoded memory budget** (RGBA+depth+mask+
  composite) before PNG allocation (raised from 256 MiB after a genuine 1570x2400 14-layer package
  exceeded it); the UI validates names/counts and compressed file sizes (2 MB JSON, 32 MB/asset,
  128 MB total) before reading Files; importer validates exact alignment geometry,
  duplicate/reused/unexpected paths, PNG/depth/alpha, source hash/dims and pins before mutation.
  The immutable source layer can never carry derived pixels/depth/provenance (strict load rejects;
  non-strict drops; compositor and ORA always use source RGBA for the source layer).
- Project persistence keeps `PROJECT_SCHEMA_VERSION = 4` per the v0.6 requirement, with optional
  additive fields (`derivedRgbaBase64`, `layerDepthBase64`, `seeThrough`). Strict load validates
  lengths/base64, 768 MiB derived/per-layer payload caps (raised from 256 MiB after a genuine
  392 MB real reconstructed project failed reopen), source-layer rules, pinned
  provenance/source hash/model revisions and hash verification; unreferenced/tampered data fails.
  Project JSON is capped at 480 MiB (below V8's ~512 MB single-string limit) and over-limit saves
  fail with an actionable error instead of writing an unopenable file.
  **Compatibility caveat:** an older v0.5.3 reader accepts schema 4 but cannot verify the new
  derived fields and reports HASH_MISMATCH instead of UNSUPPORTED_VERSION; open v0.6-derived
  projects with v0.6.0+. `APP_VERSION` and `package.json` are `0.6.0`. Scene history shares
  immutable scene references (no duplicate derived buffers per snapshot) under a history payload
  budget sized to `2 * MAX_SCENE_PAYLOAD_BYTES + 64 MiB` (1600 MiB with the 768 MiB cap).
- Camera WebGL texture caching keys on source SHA-256 + edit revision so derived/edited scenes
  render in Tiefling/Orbit modes; Exact Front overlay and exact-front PNG export share the same
  current scene composite buffer (source bytes only when scene is untouched).
- Tests: `npm test` -> **23 files / 185 tests** pass.

---

## 5. Normalized package contract (`fabposer-seethrough-package` schema 1)

Limits: <=23 layers, 32 MB per asset, 128 MB total compressed package, 768 MiB decoded budget,
source <=8192 px / 32 MP. Safe relative `.png`/`.json` paths only; traversal/absolute/backslashes/
schemes/executables/unreferenced/duplicate assets rejected; Python validator also rejects symlinks.

Manifest: `schemaVersion:1`, `kind`, `source{width,height,sha256,filename?}`,
`job{id,createdAt?}`, `upstream{repository,revision,backend,quantization,resolution,
depthResolution,steps,seed,modelRevisions}` (pinned), `frame{width,height}` matching source,
`alignment{mode:"source-aligned",sourceWidth,sourceHeight,inferenceCanvas,padX,padY,scale,method?,
note?}` validated exactly from geometry and upstream resolution, and
`layers[{tag,displayName?,order,rgba,depth?,mask?,visible?,opacity?,depthOffset?}]` with unique safe
tags/orders, full source-sized RGBA layer PNGs with non-empty alpha, optional full source-sized
opaque grayscale depth/mask PNGs, optional full source-sized `composite`, optional `stats`.

Importer validates/decodes all assets before scene mutation. It creates one isolated root group
`See-through Reconstruction` (unique suffix on re-import), appends selected layers bottom-to-top
above immutable locked `source`, marks `nodeType: 'semantic-part'`, `provenance: 'ai-inferred'` and
records `seeThrough` provenance (job, upstream repo/revision, model revisions, backend,
quantization, resolution/depth/steps/seed, source SHA-256, tag/order/display name, asset/depth
SHA-256) plus `derivedRgba`/`layerDepth`/optional `mask`. Reject-all leaves no mutation; import is
one undoable/redoable command. Package backend/`stats.fixtureOnly` drive explicit fixture warnings
in the UI.

---

## 6. Anime Reconstruction UI workflow

`ReconstructionPanel` is optional mode **5 - Anime Reconstruction** (`src/App.tsx`,
`src/components/ReconstructionPanel.tsx`, `src/styles.css`), also keyboard `5`.

- **Before processing:** actual source preview/name/dimensions/SHA-256; pinned upstream/models;
  recorded-host preflight checks clearly labeled as a static host snapshot with live probing not
  wired; model provenance/license section with distinct code/weights licenses, inherited
  restrictions, exact weight hashes, captured LICENSE/NOTICE names and issue #43 summary;
  acknowledgment gate reveals manual install/worker CLI commands and enables package import;
  compute target toggle local/private.
- **Private compute:** validated HTTPS origin, endpoint ID, host label, session-only pairing token
  (never project JSON), optional certificate pin format, per-job transfer summary (source name/
  dims/hash, target, models, stages, transferred assets, retention), explicit per-job consent bound
  to current fields (editing fields resets consent/validation), Clear/unpair control, certificate
  pin caveat; live start disabled without a paired host/transport. The local worker rejects remote
  backend requests.
- **Import review:** select package folder; pre-read compressed size/name checks; before/after
  previews compare original scene with reconstructed composite; semantic layer list with
  order/tag/depth/opacity badges; explicit fixture-only warning when backend/stats indicate a
  synthetic fixture; selectable layers; accept/reject; tampered/invalid packages show actionable
  errors with no scene mutation.
- **After import:** imported `ai-inferred` layers live above immutable source in the existing v0.5.1
  Layers workflow (rename/reorder/visibility/lock/opacity/transform/depthOffset/undo/redo), camera
  modes/lock, stereo, export and save/reopen. No separate PSD/scene editor exists. Per-layer derived
  alpha/depth painting is an open future gap; existing global mask/depth tools edit source/working
  buffers. Undo-import verifies the import is the latest history command.

---

## 7. Verification evidence (post review fixes)

- `npm run format:check`, `npm run typecheck`, `npm run build`: pass.
- `npm test`: **23 files / 185 tests** pass (includes 8 package tests, 11 protocol/transport tests,
  derived compositor/ORA/source-injection/persistence/provenance tests, registry provenance tests).
- `python -m unittest worker/seethrough/test_worker.py -v`: **12/12** pass.
- `npm run e2e`: **152/152 checks** pass (v0.3-v0.5.1 regressions plus v0.6 source preview/hash,
  license ack/install/import gate, fixture warning, private contract/transfer summary/consent
  reset/unpair, tamper rejection, review/selective import/undo/redo, editable transforms, camera
  WebGL derived-layer refresh, Exact Front overlay/export identity, derived ORA independent
  validation, schema v4 save/reopen, 100/125/150% layout).
- Actual Windows desktop host (`node scripts/desktop-v06-test.mjs`): **7/7** checks pass against
  real `FabPoser.Desktop.exe` + WebView2 (reopen reconstructed v4 project, derived layers/provenance,
  edit+undo, camera lock, blocked/license/install panel, v0.5.1 nested hierarchy regression).
- Upstream preflight CLI: exit 3, `available:false`.
- Evidence: `docs/evidence/v06-*` (backend preflight, inference results, model manifest, scene
  import validation, artwork evaluation, performance, review, E2E/desktop logs/screenshots, ORA
  validation), `docs/design/v06-*.png`, `docs/third-party/see-through/*`, `design/FabPoser.figcraft`
  page 08.

**Not verified / limitations:** real See-through inference, raw upstream output inspection from a
real run, real PSD normalization execution, real artwork quality evaluation, benchmarked VRAM/RAM,
live private-compute server/transport, per-layer derived alpha/depth painting, and native desktop UI
process spawning/cancel. No weights or private artwork are committed. The definition of done in the
v0.6 task remains incomplete until a compatible compute host runs the pinned pipeline and a real
artwork corpus is evaluated.

---

## v0.6.1 — Per-layer reconstruction editing & deployable See-through compute (2026-12-20)

- **Per-layer editing (implemented, browser E2E + real Windows desktop verified):**
  - `SceneLayer` keeps schema v4 and adds immutable ownership fields `rawMask`, `rawLayerDepth`,
    and `assetRefs` (stable slot ids + SHA-256 for original image/alpha/mask/raw depth and edited
    alpha/depth assets, edited flags/revisions). Raw imported images/depth are never overwritten;
    restore-original drops edited refs; `ai-inferred` provenance is retained after manual edits.
  - New mode 6 **Layer Edit** (`LayerEditPanel.tsx`, `EditorCanvas` layer mode) edits the selected
    layer's own alpha matte and local depth surface. Explicit labels distinguish it from global
    Mask/Depth modes. Coordinate chain: local pre-transform pixels → selected layer transform →
    source/world pixels → zoom/pan viewport; `worldToLayerLocal` refuses non-invertible transforms.
  - Alpha tools: paint/erase, soft preset, size/hardness/opacity/flow, feather/grow/shrink/invert/
    edge refine/restore original/import/export layer mask. Depth tools: near/far/set/sample/smooth/
    sharpen/blur/flatten/erase edits, filters, region fill, remap, alpha protect, restore raw
    depth. Layer z-offset `depthOffset` stays independent of local depth.
  - Visual inspection: composite/alpha/depth previews transformed with the layer, raw-vs-edited
    toggle, selected-layer isolation, edge overlay, source comparison thumbnail/hash, local
    coordinate/alpha/depth sampling readout and asset inspector.
  - Unified history adds `layer-patch` (bounded 64px tile patches with layerId/assetId/region/
    before/after revision/refs) and `layer-buffer` commands; strokes are one undoable transaction,
    Escape cancels with no partial mutation, undo/redo restores exact hashes. Save/reopen verifies
    original and edited layer hashes (tamper -> HASH_MISMATCH).
- **Deployable isolated Linux/CUDA worker (artifacts + unit tests; image/GPU run NOT executed):**
  - `worker/seethrough/deploy/` adds Dockerfile (CUDA 12.8 Ubuntu 24.04, Python 3.12 venv, exact
    torch cu128 + captured upstream requirements, clean pinned checkout assertion, non-root user,
    offline env, no weights), loopback-published docker-compose with NVIDIA Container Toolkit,
    and `install-worker.sh` non-Docker route. `install_models.py` explicitly downloads pinned
    snapshots per profile with disk-space check, resume/retry, byte+SHA-256 verification,
    unexpected-file rejection and receipt; `model_pins.json` now includes pinned `l2d_sam_iter2`.
  - Profiles: low (NF4 1024/768 offload), balanced (NF4 1280/768 offload), quality (BF16 1536/1024
    high-VRAM only); selectable in UI and recorded with job/package. Worker preflight checks
    Linux x86_64, Python 3.12, `nvidia-smi` GPU/driver, torch 2.8 CUDA 12.8, real allocation+matmul
    probe, VRAM/RAM/disk thresholds, pinned dependency versions, upstream and every weight snapshot.
  - **Observed host blocker:** preflight exits 3 (`available:false`); no NVIDIA GPU/CUDA/Docker/
    Linux/Python3.12/weights. Pinned `psd-tools[composite]==1.14.2` was not resolvable on the
    configured PyPI index; controlled PSD tests used psd-tools 1.28.0 in a temporary target.
- **Private compute transport (implemented, mock-worker TLS test verified; NOT real inference):**
  - `worker/seethrough/server.py` serves paired HTTPS v1: `/v1/health`, `/v1/pair` (explicit
    pairing token exchanged for a 2-hour in-memory session (matching the 120-minute job wait window), `/v1/preflight`, `/v1/jobs`,
    source upload/start/cancel/events/result/manifest/files, and `DELETE /v1/jobs/{id}` purge.
    Loopback bind by default; non-loopback requires explicit `--allow-non-loopback`. Request IDs +
    timestamps reject replays; sizes bounded (JSON 4 MB, source 128 MB, files 32 MB, response 2 MB);
    private job directories cleaned on cancel/failure and after client DELETE/TTL.
  - `seeThroughClient.ts` implements health, pair/revoke, preflight, consent-gated job creation,
    bounded verified upload, start, structured event polling, AbortSignal cancellation, result/
    manifest/asset SHA-256 verification, selected-layer download and post-import purge. Node test
    adapter verifies a real TLS socket leaf pin + hostname identity. 7/7 integration tests pass
    against a local mock TLS worker: untrusted cert, wrong pin, wrong token/identity, replay,
    partial upload cleanup, oversize upload rejection, traversal, cancel cleanup, stream cap,
    revoke.
  - UI private-compute panel now supports pairing consent, live connect/pair/preflight, profile
    selection, per-job consent/transfer summary, start/cancel, structured progress, failure/retry
    state, verified result review/import and cleanup. UI refuses a certificate pin unless a native
    TLS verifier bridge exists (browser/WebView fetch alone cannot enforce pins); OS/WebView TLS
    validation is used when pin field is empty.
- **PSD normalizer validation:** `psd_normalizer.py` now validates canvas/dimensions, recursively
  extracts nested groups into manifest `groups`/layer `groupId`, preserves visibility/opacity/
  names/tags/offsets/alpha, rejects unsupported/empty/duplicate/missing/extra layers without
  silent drops, writes asset hashes + composite, and the TS importer creates nested scene groups.
  Actual controlled PSD fixtures pass (2/2). **2026-12-20 real update:** pinned
  `psd-tools[composite]==1.14.2` resolved and installed from public PyPI in the isolated Python
  3.12 environment; genuine upstream model-generated PSDs from 1/4/30-step runs were normalized
  and validated into real packages (14/15-layer 30-step packages on CC0 artwork), and the real
  14-layer package passed built-app import/edit/save/reopen/camera/export validation. The earlier
  "blocked/no GPU run" and local-index availability statements are historical and superseded.
- **Verification after v0.6.1 changes:** `npm run format:check`, `npm run typecheck`, `npm test`
  (25 files / 206 tests), `npm run build`, `npm run e2e` (163/163), `npm run desktop:build`,
  `node scripts/desktop-v06-test.mjs` (9/9) all pass; isolated Python tests 23/23 pass; worker
  preflight CLI previously exited 3 on the unprovisioned base host. **2026-12-20 real-backend
  validation update:** with the isolated Python 3.12 ROCm venv + verified NF4 weights, preflight
  exits 0 (`available:true`, capability-validated RX 6700 XT), real 1/4/30-step inference and
  `worker.py run` succeed, real packages are produced (30-step 14/15 layers), and the built-app
  real-package script `scripts/real-package-e2e.mjs` passed 16/16 checks. Isolated Python tests
  are 25/25; Vitest 25 files / 206 tests; browser E2E 163/163 (rerun after changes). Evidence:
  `docs/evidence/v061-real-*`. No weights, private artwork or test certs are committed. Linux/
  CUDA/Docker/clean-machine/BF16 and native-pin private transport remain unverified/unclaimed.

## v0.8.0 update: project container, quality benchmark and native TLS (2026-12-21)

- Project persistence now uses binary `.fabposer` schema v5 (ADR-0003) with legacy JSON v1-v4 open support and WebView2 streaming atomic save; see `docs/evidence/v080-binary-container-benchmark.md`.
- Evaluation corpus: 15 CC0 artworks (12 transparent/3 opaque), authored-alpha reference masks only for transparent sources; real v0.8 metrics in `v080-evaluation-results.json`; real 768/512 negative quality case documented; opaque-background wings confusion remains upstream model behavior, with user-corrected state now persisted (`USER-CORRECTED`).
- Native TLS transport: C# chain/hostname + leaf pin enforcement tested 15/15 + WebView2 bridge 4/4; live paired real compute server remains unverified. See `v080-native-transport.md`.
- CUDA/Linux image build/run/BF16 remain unverified; Dockerfile launcher copy fixed and acceptance runbook added (`v080-cuda-linux-runbook.md`).

## v0.8.1 update: complete corpus, guardrails, live loopback and persistence (2026-12-21)

- All 15 corpus artworks have real 512/512 30-step NF4 baseline runs; results and failure analysis (including upstream body tags without a background class, tail omission, translucency hallucination) are in `docs/evidence/v081-reconstruction-quality.md`.
- Review-only quality guardrails were added to candidate review (`reconstruct-quality-review`) and evaluated unchanged across the same 15 packages (`v081-quality-guardrails.json`).
- Real loopback native-TLS workflow, cancellation lifecycle and negative security/altered-download suites are recorded under `docs/evidence/v081-*`. Native transport allowlist was completed for all protocol headers.
- 3203?2212 15-layer desktop save/reopen/export and writer recovery evidence is under `docs/evidence/v081-large-project-desktop.md` and `v081-project-writer-recovery.md`. Chunked save fixes >512 MB WebView2 request closure.

## v0.9.0 update: capability fallback, rotation, licensing and review package (2026-12-22)

- First-run and model manager now make local/remote capability, model installation, explicit downloads and manual/no-model fallback visible; vendor strings never imply supported GPU acceleration.
- Authenticated rotation: worker advertises optional next certificate DER SHA-256 via pinned authenticated `/v1/trust/rotation`; client fetches, checks `currentPinSha256`, stores pending pin, and only changes trust when the user adopts it. Prepared pin is cleared on pair/revoke/expiry; controlled native TLS suite passes 15/15. Second-machine/production validation remains pending.
- Worker hardening: `/v1/health` omits Authorization; startup orphan purge deletes only directories containing `.fabposer-job` and matching job IDs; POSIX private keys must be mode 0600. Windows ACL checks remain operator responsibility.
- Quality review remains review-only: transparent-edge color and opaque-source background cautions added; immutable 15-run baseline preserved; blind package/form ready; human panel pending. Captured See-through LICENSE/NOTICE texts and `v06-model-manifest.json` now ship with the installer; no weights are bundled.
- All five independent read-only reviews found no Critical issues; High findings (installer licenses/notices/WebView2 extraction, writer/parser symmetry, PNG bomb bounds) fixed and regression-tested. See `docs/evidence/v090-README.md`.

## v0.9.1 release-candidate qualification update (2026-12-22)

- Remote native TLS controlled rotation/security evidence retained; worker orphan purge marker and runtime safety checks remain. Second authorized PC/production remote deployment remains pending.
- Blind human reconstruction-quality review package/form remains ready; no human reviewers were available, so the human panel is explicitly pending. Fixed corpus baseline and review-only guardrails unchanged; no destructive class suppression or new unverified model claims.
- Installer licenses/See-through captured texts continue to ship; online/offline WebView2 variants verified. See `docs/evidence/v091-README.md`.

## v0.9.2 update (2026-12-23)

See-through worker components remain explicitly manual-only/external-worker entries in the Model Library Research & Unavailable section; no in-app installer or silent weight download is offered. The six pinned component records remain authoritative in `SEETHROUGH_MODEL_REGISTRY`, now projected without duplication into the full-screen library. Native directory hardening (`WindowsAcl`) can be applied to private worker data directories as an operator step, but no claim is made that docker/Linux worker sidecars were changed or tested on this host.
