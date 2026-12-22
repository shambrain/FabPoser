# v0.9.0 First-Run Experience, Hardware Probe and Model Manager

**Evidence:** `v090-desktop-first-run.json` — **13/13 checks passed** on actual built `FabPoser.Desktop.exe`/WebView2 with isolated user data/model directories; C# model cache tests **11/11**; Vitest unit tests for capability/model policy/native bridge.

## First run

- Shown once per user profile (`fabposer-first-run-v090` in local storage; persisted in WebView2 user data) when no source is loaded.
- Verifies and displays: editor build version (0.9.0), desktop native host bridge readiness (or browser mode), WebView2 Runtime version, free disk space, installed integrated depth-model count, OS/CPU/RAM/GPU facts, active capability profiles, editor readiness (always usable), AI backend path, and warnings. No hardware serial identifiers are collected or displayed.
- Explains that no model is downloaded automatically; offers **Continue in manual / CPU mode** and **Continue & open Model Manager**. Importing artwork also dismisses onboarding and persists completion.
- Works in plain browser mode with a conservative probe (WebGL/WebGPU adapter/hardware-concurrency/device-memory estimate); browser/dev downloads use the explicit CLI installer.

## Model manager and user cache

- Desktop user model cache: `%LOCALAPPDATA%\FabPoser\Models` by default when packaged; development desktop can use `dist/models` when present. The app serves model files from this separate-cache virtual host (`https://fabposer-models.local/`); model weights never live in the install directory and are excluded from installer staging.
- Native commands (`getHostInfo`, `modelDownload`/`modelProgress`/`modelCancel`, `modelComplete`, `modelDelete`) are validated and bounded:
  - flat safe filenames only, path traversal rejected;
  - allowlisted HTTPS hosts (+ DNS suffix for Hugging Face/CDN), redirects revalidated;
  - expected byte size check and 512 MiB per-file cap;
  - resumable `.part` via HTTP Range; hash mismatch deletes partial; oversized rejects; partial kept on interruption for resume;
  - SHA-256 verified before atomic rename; `installed.json` written atomically; `modelDelete` validates every file path before deleting anything.
  - stale `.part` cleanup older than 7 days runs at host startup; delete removes model partials too.
- UI displays model variant/precision, estimated size, pinned file count, revision, SHA-256 prefix, license, installed/not-installed state, disk-space preflight, resumable progress/cancel, install action only in desktop host, and delete confirmation explaining that saved projects retain their embedded depth assets. Browser mode shows explicit CLI commands.
- CLI `scripts/fetch-model.mjs` now supports `--models-dir <dir>` (separate cache), `--remove <model-id>`, HTTP Range resume, oversize/hash rejection and safe metadata validation.

## Observed checks

1. First run shows component checks, version 0.9.0, native host, WebView2 159.0.4402.72, disk space and model count.
2. Hardware info shows OS/CPU/RAM/GPU and capability profile; isolated host reported `Unsupported/unvalidated accelerator` + `CPU ONNX Runtime WASM depth` rather than falsely claiming GPU support.
3. Both continuation paths offered; manual continuation dismisses and persists onboarding.
4. Model manager serves `installed.json` from isolated user cache, shows revision/size/SHA-256 metadata and explicit verified install action for a missing model.
5. Delete requires confirmation and explains saved-project safety; confirmed delete removes only the cached model files, leaves an unrelated project sentinel byte-identical.
6. Manual workflow imports/displays a 512×512 PNG without a model/validated GPU, opens Layers, saves binary v5 project.
7. Relaunch skips first-run and reopens the saved project.

## Honest limits and review hardening

- A full live download of a multi-megabyte model through the desktop UI button was not executed in the automated desktop test; the native resumable/hash/oversize/delete implementation is exercised by the C# loopback HTTP test, and the UI state/delete/bridge commands are exercised on the real desktop. Real registry downloads remain explicit user actions.
- Desktop download and completion requests are now validated against an embedded host-side pinned catalog (`desktop/FabPoser.Desktop/model-catalog.json`, test-locked to `src/models/registry.ts`), so arbitrary URL/size/hash combinations from the renderer are rejected even if they pass syntax/host allowlisting. The unused Apple `machinelearning.apple.com` download host was removed from the allowlist.
- `ModelCacheManager` metadata mutations are serialized with a semaphore; `modelComplete` file verification runs on a background task with a 2-minute cancellation window instead of blocking the WebView UI thread.
- `src/App.tsx` first-run handling now waits for an associated project launch to resolve before showing onboarding, reports explicit missing/empty/too-large/unreadable launch errors via toast, and does not persist first-run completion merely because an associated project was opened.
- Residual model-license acceptance and separate worker weight installation remain operator responsibilities; no weights are bundled or automatically fetched. License texts for bundled runtime components and See-through captures are now installed under `{app}\licenses` and `{app}\docs` as documented in `THIRD-PARTY-NOTICES.md`.
