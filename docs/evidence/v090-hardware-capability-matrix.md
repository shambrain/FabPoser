# v0.9.0 Hardware Capability Matrix and Fallback Architecture

**Implementation:** `src/models/hardwareCapability.ts` (8 unit tests), native host `HostEnvironmentInfo.cs`, `src/nativeHost.ts`, first-run UI (`FirstRunDialog.tsx`).  
**First-run/runtime evidence:** `v090-desktop-first-run.json`.

## Measured host environment (probe output)

- Windows 10 Pro 22H2 build 19045 (x64), AMD Ryzen 5 7600X, 31.1 GiB RAM, 70+ GiB free disk in test root.
- WebView2 Runtime 159.0.4402.72.
- Registry-advertised adapters include AMD Radeon RX 6700 XT and AMD Radeon Graphics; classification did **not** mark them "validated GPU" because no model-operation probe had passed in that isolated desktop run. ONNX Runtime WASM with an installed model was reported as CPU depth fallback; editor was ready.
- Full desktop/mutation environment probes are recorded at runtime; no serial numbers/serials are persisted. Only OS/CPU model/logical threads/features/RAM/disk/GPU model+driver+memory are returned.

## Capability model

| Profile | Activation rule | State / behavior |
|---|---|---|
| NVIDIA supported GPU | Real worker preflight probe passes backend `cuda` (or real ONNX WebGPU inference probe with NVIDIA adapter + model) | Validated capability only; vendor string alone is insufficient |
| AMD supported GPU | Real worker probe passes backend `rocm` (or validated ONNX WebGPU on AMD GPU) | **`capability-validated-community`** when vendor-listed is false (the RX 6700 XT / Windows 10 ROCm 10.2 case); never upgraded to official AMD support |
| Intel GPU | Real worker `xpu` probe or validated WebGPU inference on Intel adapter | capability-validated/experimental; no hardware validation here |
| CPU-only | No validated GPU/runtime; ONNX WASM + model installed | Full editor + CPU ONNX depth where model present |
| Low-memory | < 8 GiB RAM (`< 6 GiB` disables local AI fallback) | Editor remains usable; warning recommends smaller inputs/worker; no false acceleration |
| Unsupported accelerator | GPU present but no validated CUDA/ROCm/XPU/WebGPU operation probe | Never shows GPU acceleration; falls back to ONNX WASM/manual and warning |
| Remote compute available | Explicitly paired worker preflight passes with real-probe evidence | Remote backend badge plus local editor; community state preserved |
| No inference runtime | No ready local/remote backend or model | Full manual editing/custom depth/camera/export still available |

Other recorded facts: OS/architecture, CPU features (x64/SSE4.2/AVX/AVX2/AVX-512 support), logical processors, RAM, disk free, WebGL availability, WebGPU adapter availability vs operation validation, ONNX WASM/WebGPU providers, model installation state, native worker backend/evidence. WebGPU adapter availability alone remains **unvalidated**; only a successful real inference probe marks it validated.

## CPU fallback and editor-without-AI

- **Editor:** validated end-to-end without a model/validated GPU in `v090-desktop-first-run.json` (first-run, import, layer workspace, binary save, relaunch, reopen); existing E2E/desktop tests cover custom depth, mask/layer edits, hierarchy, camera and PNG/ORA exports.
- **ONNX depth:** WASM provider is the portable CPU fallback when the pinned model is installed; WebGPU is attempted only after probe + validated inference with WASM fallback (existing v0.8.1 coverage).
- **Full See-through pipeline CPU inference:** not implemented or claimed practical. Pinned upstream uses PyTorch LayerDiff3D + Marigold with bitsandbytes NF4/CUDA/ROCm offload; no validated CPU path or timing exists here. Worker preflight returns `available:false` with structured checks when accelerator/runtime/weights are unavailable rather than crashing; UI keeps editor/custom-depth paths usable. A small CPU-stage benchmark was not attempted because the pinned runtime lacks a supported CPU execution route and downloading/installing multi-GB weights for an unsupported route would not be meaningful.
- Missing model/WebGPU/WebGL does not hard-crash: model-missing error is shown with explicit install guidance; first-run reports manual/custom-depth mode.

## Backend status (truthful categories)

| Backend | Status | Evidence / blocker |
|---|---|---|
| Windows ONNX Runtime WebGPU/WASM | Supported/validated on tested browser/WebView2 host with pinned models | v0.8.1 E2E/desktop + v0.9 first-run/fallback tests |
| AMD RX 6700 XT Windows 10 ROCm 10.2 NF4 | **Capability-validated community** | 15/15 real CC0 runs + live loopback job v0.8.1; not vendor-listed |
| NVIDIA CUDA 12.8 Linux NF4/BF16 | **Hardware-unverified** | No NVIDIA/Linux/Docker hardware; static audit/runbook only (`v090-cuda-linux-status.md`) |
| Intel XPU/GPU | **Experimental/unverified** | Capability category exists; no Intel hardware validation performed |
| CPU-only editor/manual | **Verified** | v0.9 desktop-first-run + v0.8.1 suite |
| Remote private worker | Protocol/native transport/rotation validated loopback; **second-machine pending** | v0.8.1 live loopback + v0.9 rotation; no second authorized host |
| macOS/Linux desktop host | **Not a v0.9 target / not advertised** | Browser UI remains usable for development; no desktop installer claimed |
