# v0.9.1 Hardware Compatibility and OS Lifecycle Matrix

**Truthful status categories:** vendor-certified (not claimed for any GPU here), capability-validated-community (real operation probe passed, not vendor-listed), experimental/unverified, CPU-only, unsupported, and not tested. Vendor names or adapter presence never prove acceleration. The full manual editor and project system remain usable regardless of AI backend availability.

| System | Desktop/WebView2 | Installer | Local inference | Status / evidence |
|---|---|---|---|---|
| Windows 10 Pro 22H2 build 19045 x64, AMD Ryzen 5 7600X, 31.1 GiB RAM, AMD RX 6700 XT 12 GiB (gfx1031) + iGPU | Verified desktop/host lifecycle 16/16 online + 16/16 offline, desktop-v09 13/13, live model download 10/10; WebView2 159.0.4402.72 | Per-user install/upgrade/uninstall verified on host (not clean VM) | ROCm 10.2 NF4 real 15-run corpus verified locally in v0.8.1 as **capability-validated-community** (vendor-listed false); ONNX Runtime WebGPU/WASM depth verified; CUDA/BF16 unverified | **Compatibility target only**; Windows 10 22H2 Home/Pro standard support ended 2025-10-14 and consumer ESU ended 2026-10-13. Paid/commercial ESU or LTSC status not assumed/verified. Host UI now shows compatibility-only warning with state labels. |
| Windows 11 x64, NVIDIA GPU | Not tested in this session | Not tested on clean VM | CUDA 12.8 worker code/config static audited only; no NVIDIA hardware available | **Not tested / CUDA unverified**; do not advertise CUDA compatibility until actual preflight/inference evidence exists |
| Windows 11 x64, AMD GPU | Not tested | Not tested on clean VM | ROCm/WebGPU route only community-validated on Windows 10 RX 6700 XT; Windows 11 AMD not tested | **Not tested** for Windows 11 |
| Windows 11 x64, Intel GPU | Not tested | Not tested on clean VM | Intel XPU category exists in capability registry only | **Experimental/unverified** |
| Integrated GPU | Host has AMD Radeon Graphics iGPU; classified unvalidated unless real operation probe passes; full CPU/manual fallback available | Host lifecycle pass | Not validated for inference; editor/playback may use WebGL fallback | **Unvalidated GPU / fallback**; no acceleration claim |
| CPU-only (no validated accelerator) | Verified manual/CPU workflow and project persistence on host (`v091-desktop-first-run.json` / `v090-desktop-first-run.json`, new live test); CPU ONNX WASM depth when model installed | Host lifecycle pass | ONNX WASM depth path covered by existing E2E with model; full See-through pipeline has no supported CPU mode and is explicitly blocked with preflight failure | **Verified editor/CPU fallback**; See-through CPU pipeline not claimed |
| Low RAM / low VRAM | Low-memory classification + editor fallback unit tests; < 8 GiB RAM flag, < 6 GiB disables local AI fallback | Installer does not require GPU | No GPU inference claimed; recommends smaller inputs/worker | **Fallback policy verified by tests**; no real low-RAM hardware test |
| No WebView2 Runtime | Installer has online bootstrapper and offline standalone installer variants (both artifacts verified/compiled) | Detection + `ExtractTemporaryFile`/silent install logic implemented | N/A | **Pending clean-VM missing-runtime execution** (see `v091-webview2-deployment.md`) |
| Windows 10 22H2 general | Compatibility only; past standard support; ESU state unknown | Host only | Host AMD community route only | **Compatibility target only**; not security-supported claim |
| macOS/Linux desktop | Not a target; browser UI development remains possible | No desktop installer | Worker deploy runbooks exist for authorized Linux/NVIDIA hosts | **Not tested/not advertised** |

## Coverage categories

- **Vendor-certified:** none claimed. No official vendor matrix confirms this specific FabPoser/RX 6700 XT/Windows 10 ROCm 10.2 configuration.
- **Capability-validated-community:** AMD RX 6700 XT 12 GiB + Windows 10 19045 ROCm 10.2 NF4 pinned See-through (v0.8.1 15-artwork real inference workflow evidence).
- **Experimentally supported by code path but unverified:** Intel XPU, WebGPU ONNX inference (validated locally where tests ran), ROCm outside tested host.
- **CPU-only/manual fallback:** verified editor and persistence with no model; ONNX WASM depth path; See-through worker requires accelerator and fails preflight honestly otherwise.
- **Unsupported:** GPU without validated operation probe is labeled unsupported/unvalidated accelerator; excluded models (Apple Depth Pro 2 non-commercial, Marigold V2 17 GB, etc.) are not downloadable.
- **Not tested:** Windows 11 (NVIDIA/AMD/Intel), clean machine, NVIDIA/CUDA/Linux/Docker/BF16, second physical PC remote compute.

## OS support wording

Windows 10 Home/Pro 22H2 standard support ended October 14, 2025, and consumer ESU ended October 13, 2026; ESU is a separate program (references: Microsoft Windows 10 lifecycle and ESU pages) and paid/commercial or LTSC status is not assumed. FabPoser treats Windows 10 22H2 as a compatibility target, not an ordinarily supported current Windows release; product capability warnings now state this when a Windows 10 host is detected (`src/models/hardwareCapability.ts`, tested). The host's ESU enrollment/security-update entitlement was not verified and is not assumed. Hardware profile states now distinguish vendor-certified (explicit certification matrix), capability-validated, capability-validated-community, experimental, fallback/unavailable and are shown in first-run/model-manager UI (`profile.label · profile.state`).
