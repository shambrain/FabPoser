# FabPoser v0.9.0 Production Qualification Implementation Plan

> **For agentic workers:** Execute this plan task-by-task with TDD where production code changes. Steps use checkbox (`- [ ]`) syntax for tracking. Record rulings in `docs/evidence/v090-execution-ledger.md`.

**Goal:** Turn the verified v0.8.1 desktop app and See-through worker into a production-qualified Windows release: real installer, capability-aware cross-PC fallback, first-run/model management, controlled certificate rotation, human-review package, resilience stress testing, independent review and GitHub publication.

**Architecture:** Keep React + strict TypeScript + Three.js and .NET 10 WPF + WebView2. Extend the native host with bounded environment/model-cache commands; add a pure TypeScript hardware capability registry; package a self-contained win-x64 publish with Inno Setup (per-user install); keep the Python worker protocol and never bundle weights.

**Tech Stack:** React 19, TypeScript 5.9, Vite 8, Vitest, Playwright-core, .NET 10 WPF, WebView2, C# native TLS/save host, Python 3.12 worker, Inno Setup 6.7.3, Node.js.

**Spec:** User-provided FABPOSER v0.9.0 release brief (2026-12-22).

## Global Constraints

- Starting main: local `main` at `6e04a89` (`676f7f0` plus docs push sync) with `origin/main` equal; work only on `feat/v0.9.0-production-qualification`.
- Preserve the five pre-existing untracked user files byte-for-byte; never stage them.
- Preserve every historical evidence file; new v0.9 evidence uses `v090-*` names.
- No model weights, original artwork bytes, test certificates/private keys, installer binaries, or generated model outputs in Git.
- Never claim clean-machine, second-PC, human-panel, NVIDIA/CUDA/BF16, literal disk-full or electrical power-loss validation without actual evidence; mark pending accurately.
- No forced push, history rewrite or destructive Git operations. Final publication only by normal fast-forward push after gates.
- TDD: write a focused failing test before production code changes; observe failure, implement minimal change, observe pass, run full suite.
- Do not add speculative models or rebuild existing infrastructure; improve reliability and deliverability.

## Review Focus

- Installer upgrade/uninstall must never delete user projects or model cache; failed install/uninstall must leave prior app usable.
- First-run/model-manager must not silently download weights or fail hard when WebView2/model/GPU is missing.
- Hardware classification must never report GPU acceleration from vendor name alone; opaque/unknown hardware falls back to CPU-manual.
- Native model download/delete must reject path traversal, unreasoned URLs, oversized files and hash mismatch; cancel/interrupted downloads must resume or clean up safely.
- Certificate rotation must reject unauthenticated or wrong-pin replacement and preserve current trust on interrupted rotation.

---

### Task 1: Repository baseline, version 0.9.0 and public documentation sync

**Files:** `package.json`, `package-lock.json`, `src/state/project.ts`, `desktop/FabPoser.Desktop/FabPoser.Desktop.csproj`, `README.md`, `docs/EXECUTION-STATE.md`, `docs/IMPLEMENTATION-ROADMAP.md`, `docs/superpowers/plans/*`, `docs/evidence/v090-execution-ledger.md`.

- [ ] Verify local/remote ancestry, clean tracked tree, five user files unchanged; record baseline.
- [ ] Bump application/desktop version to 0.9.0 in the four version locations and update tests expecting version if any.
- [ ] Update README current-release section to v0.8.1→v0.9.0 status, real AMD community ROCm validation, Windows installer usage, and remove stale "blocked" claims; keep historical sections.
- [ ] Create execution ledger and commit plan/version/docs only after tests.

### Task 2: Native environment/hardware info + user model cache + model download/delete host commands

**Files:** `desktop/FabPoser.Desktop/MainWindow.xaml.cs`, `desktop/FabPoser.Desktop/HostEnvironmentInfo.cs` (new), `desktop/FabPoser.Desktop/ModelCacheManager.cs` (new), `desktop/FabPoser.Desktop.NativeHostTests/*` (new or extend ProjectWriterTests), `src/nativeHost.ts`, `src/models/hardwareCapability.ts` (new), `src/models/hardwareCapability.test.ts` (new), `scripts/fetch-model.mjs`.

**Interfaces:**
- C# host commands: `getHostInfo` → JSON `{platform, appVersion, osDescription, osArchitecture, cpuName, logicalProcessors, totalRamBytes, diskFreeBytes, webView2Version, appRoot, dataRoot, modelsRoot, gpus:[{name, vendor, driverVersion, adapterRamBytes}], packaged}`; `modelDownload`/`modelCancel` events; `modelDelete`; `modelList` optional.
- Intercept `https://fabposer.local/models/*` to serve from `--models-dir`/user data models root with path traversal rejection and no-store caching.
- TS `detectHardwareCapabilities(input)` returns profile categories from OS/RAM/GPU/WebGPU/ONNX/WebGL signals, never vendor-name-only GPU success.

**Steps:**
- [ ] Add failing TS tests for hardware profiles: NVIDIA/AMD/Intel candidate vs supported, CPU-only, low-memory, unsupported accelerator, remote compute, no runtime; vendor name alone must not yield supported GPU; WebGPU absent must fall back.
- [ ] Implement `hardwareCapability.ts` and make focused tests pass.
- [ ] Add failing C# tests for environment paths, model cache filename validation/path traversal, resumable download (Range against local HTTPS/HTTP test server), SHA-256 verification, overwrite/cleanup on mismatch and delete only model files.
- [ ] Implement `HostEnvironmentInfo` and `ModelCacheManager`; wire WebView2 `/models/*` interception and host commands; add TS bridge helpers with bounded messages.
- [ ] Run C#/TS tests; commit.

### Task 3: First-run experience and model manager UI

**Files:** `src/components/FirstRunDialog.tsx` (new), `src/App.tsx`, `src/components/LeftPanel.tsx`, `src/styles.css`, `src/theme` if needed, `scripts/e2e.mjs`, `scripts/desktop-v09-test.mjs` (new).

- [ ] Add failing unit/component tests for hardware profile summaries, first-run localStorage opt-in/continue manual mode, model catalog revision/size/disk estimate/offline state, confirmation before delete.
- [ ] Implement first-run dialog: checks app components, WebView2/desktop or browser mode, disk space, hardware profile, model availability, explicit model installation per model (native desktop verified download) or CLI command (browser/dev), "Continue in manual/CPU mode", no automatic download.
- [ ] Improve model manager: show revision, SHA-256, size/disk requirement, installed/partial/offline status, download button only in desktop, delete with confirmation and note projects embed depth results; cleanup stale `.part` on first run.
- [ ] E2E coverage for first-run dialog (dismiss/continue, manual editor works without model); desktop test for first-run + environment probes. Commit.

### Task 4: Reconstruction review improvements and blind human review package

**Files:** `src/models/reconstructionReview.ts`, `src/models/reconstructionReview.test.ts`, `scripts/evaluate-quality-guardrails-v081.py` or new `scripts/evaluate-quality-guardrails-v090.py`, `scripts/build-human-review-v090.py` (new), `docs/evidence/v090-quality-review.md`, `docs/evidence/v090-human-review-package.json`, `docs/evidence/v090-human-review-form.json`.

- [ ] Add failing TS tests for opaque-source review caution and transparent-edge color distortion warning; unify Python analysis thresholds.
- [ ] Implement review-only warnings without suppression; regenerate `v090-quality-guardrails.json` against immutable 15 baseline packages and preserve v081 evidence.
- [ ] Build deterministic blind review package (anonymized IDs, randomized presentation order fixed by seed, per-artwork source/composite/layers/depth/alpha/overlay/defect localization sheet, reviewer JSON/form with identity, hair, clothing, limb ordering, wings/tails, background, missing/duplicate, color/edge, usability, correction effort, exact defective layer); keep assets under ignored `tests/e2e-output/`; record manifest hashes and explicit human-panel pending. Commit.

### Task 5: Controlled certificate rotation and remote-compute deployment package

**Files:** `worker/seethrough/server.py`, `worker/seethrough/test_worker.py`, `src/models/seeThroughClient.ts`, `src/models/seeThroughTransport.ts`, `src/models/seeThroughClient.test.ts`/`transport.test.ts`, `scripts/native-tls-rotation-suite.mjs` (new), `scripts/desktop-native-tls-test.mjs` if needed, `docs/worker-deployment.md` or `docs/evidence/v090-remote-worker.md`.

- [ ] Add failing server/client tests: authenticated session can read pinned next certificate pin via `/v1/trust/rotation`; unauthenticated/replayed request rejected; no next cert returns 404; client accepts only hex pin from authenticated channel; interrupted rotation does not replace current pin; changed pin without rotation still fails; expired/revoked/wrong-host remain rejected; actionable trust error text.
- [ ] Implement server `--next-cert` fingerprint advertisement (certificate only, no private key), client `trustRotation`/`applyCertificateRotation` requiring active paired session, preservation of old pin on error, UI/result copy. Extend security/rotation suite through actual native TLS bridge and controlled cert A→B restart with same pairing token.
- [ ] Add portable second-machine worker deployment guide/env template/commands; record second-PC validation pending (no second authorized host) and exact prerequisites. Commit.

### Task 6: Persistence stress, corruption and recovery evidence

**Files:** `src/state/projectBinary.test.ts`, `src/state/projectBinary.real.test.ts`, `scripts/project-binary-stress-v090.mjs` (new), `scripts/project-binary-corruption-test.mjs` (new), docs/evidence `v090-*`.

- [ ] Add failing parser tests for corrupted/truncated manifest, missing asset payload, hash mismatch, duplicate asset IDs, oversized entry/manifest, unreferenced asset, invalid/unknown compression metadata, path-like asset keys/scene IDs, JSON depth/bomb; verify previous valid state untouched.
- [ ] Implement any missing validation discovered; keep legacy 448 MiB cap and binary default.
- [ ] Add deterministic 737 MB representative multi-layer scene benchmark plus 74 MB real reconstruction and 392 MB historical project metrics: container size, ratio, save/open/CPU time, peak RSS, dedupe, hash time, exact-front hash equality. Use isolated temp files; no real drive filling unless disposable volume tooling is available (non-admin host → simulate disk-full via bounded stream/fault injection and document pending literal volume test).
- [ ] Record recovery after failed save and app relaunch using existing writer fault harness; commit.

### Task 7: Windows production installer, first-run and install/upgrade/uninstall validation

**Files:** `scripts/build-installer.mjs` (new), `installer/FabPoser.iss` (new), `scripts/installer-lifecycle-test.mjs` (new), `desktop/FabPoser.Desktop/FabPoser.Desktop.csproj`/`app.manifest` if needed, `docs/evidence/v090-windows-installer.md`, evidence JSON.

- [ ] Evaluate WiX/MSIX/Velopack/self-contained/framework-dependent tradeoffs and record decision: self-contained .NET 10 win-x64 + Inno Setup 6.7.3 per-user installer, no admin, WebView2 detection/bootstrapper hook; no app framework change.
- [ ] Implement build script: `dotnet publish -c Release -r win-x64 --self-contained true` + built dist (no models/weights, no user art/certs); fetch/verify WebView2 Evergreen bootstrapper at build time if network available and include with license/provenance; compile Inno Setup `.iss` with version metadata, AppId for upgrades, Start Menu/Desktop task options, `.fposer`/`.fabposer` associations, per-user LocalAppData programs, data/models outside install dir, uninstall preserving data, WebView2 registry check/install, interrupted install cleanup, no admin.
- [ ] Produce actual installer artifact under ignored `dist/installer/FabPoser-Setup-0.9.0-x64.exe` and record SHA-256/size.
- [ ] Run real per-user silent install, first launch markers, create project/user cache sentinel, import real project, save/export, run upgrade with test-version installer, verify version/files/cache/project preserved, uninstall, verify user project and model cache remain, verify file associations/shortcuts. Document clean-machine validation pending (no disposable VM/admin on host). Commit source/evidence only, never installer binary.

### Task 8: Documentation, evidence package and independent reviews

- [ ] Update `README.md`, `docs/EXECUTION-STATE.md`, `docs/RESEARCH.md`, `docs/PRODUCT-SPEC.md`, `docs/IMPLEMENTATION-ROADMAP.md`, `docs/MASTER-EXECUTION-DIRECTIVE.md`, `docs/SEE-THROUGH-INTEGRATION.md`, `THIRD-PARTY-NOTICES.md`, developer handoff, and FigCraft design/handoff for v0.9.
- [ ] Write `docs/evidence/v090-README.md` index and all v090 evidence docs (installer, first-run, hardware matrix, remote/rotation, human review pending, quality, stress/recovery, CUDA blocked prerequisites, independent review dispositions).
- [ ] Dispatch independent read-only review contexts for: reconstruction quality/model behavior; native transport/security; persistence/filesystem safety; Windows installer/upgrade; licensing/provenance. Fix all Critical/High findings with TDD and rerun affected suites; record dispositions.
- [ ] Run full gates: `npm run format:check`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run e2e`, `npm run desktop:build`, C# native TLS/bridge/ProjectWriter, Python worker/installer/PSD tests, security/cancellation/rotation suites, installer lifecycle, persistence stress/corruption.
- [ ] Sanitize evidence for absolute private paths/secrets; verify no weights/art/certs/installer binaries tracked; verify historical evidence and user files unchanged.
- [ ] Commit feature branch, fast-forward `main`, verify ancestry, push normal fast-forward to `origin/main`, verify remote commit; create release tag only if all gate evidence passes and clean-machine pending is honestly documented per definition-of-done constraints.

## Explicitly pending / hardware-dependent acceptance items

- Clean-machine Windows install/upgrade/uninstall: no disposable VM/Windows Sandbox/Hyper-V access (non-admin host) → package + host lifecycle test only; mark pending.
- Real second authorized PC: no second host/credentials available → rotation/transport suite and portable deployment package only; mark pending.
- Human artist panel: no reviewers available → blind package + form only; mark pending.
- NVIDIA/Linux/CUDA/BF16: no NVIDIA/Linux/Docker hardware → exact blocked prerequisites + static runbook only; mark pending.
- Literal constrained VHD disk-full and electrical power loss: no admin/VHD/VM → simulated fault/process-kill evidence only; mark pending.
