# FabPoser v0.9.1 Release Candidate Qualification Implementation Plan

> **For agentic workers:** Execute task-by-task with TDD. Steps use checkbox (`- [ ]`). Evidence for v0.9.1 uses `v091-*` names and never overwrites v0.9.0 or earlier evidence.

**Goal:** Close implementable release-candidate gates for signing, offline/online WebView2 packaging, live desktop model-install testing, persistence recovery evidence, compatibility/claims accuracy, independent reviews and publication while explicitly leaving unavailable external gates pending.

**Architecture:** Keep the React + strict TypeScript + Three.js editor and .NET 10 WPF/WebView2 desktop host. Add fail-closed Authenticode signing policy/integration (Artifact Signing or cert-store; explicit unsigned development mode), Inno Setup SignTool + online/offline WebView2 variants, verify script, live real-network desktop model-manager test, stricter recovery/compatibility evidence, docs/review updates.

**Tech Stack:** Node 26, React 19, TypeScript, Vite, Vitest, Playwright-core, .NET 10 C#, Inno Setup 6.7.3, Windows SDK signtool, Python 3.12 worker.

**Spec:** User-provided FABPOSER v0.9.1 release-candidate qualification brief (2026-12-22).

## Global Constraints

- Starting `main`/`origin/main` at `855d163260c8dedef1c42df0f98d6de6c7cf5d9e`; work on a feature branch; preserve five untracked user files byte-for-byte.
- Never commit weights, certificates, private keys, installer binaries, generated model outputs or secrets; never force-push or rewrite history.
- External gates cannot be fabricated: disposable clean-machine/VM, production signing credential, real second PC, human artist panel, NVIDIA/Linux/CUDA/BF16 and literal constrained VHD/power loss remain pending unless actually executed.
- Signing must be fail-closed for production; unsigned builds require an explicit development flag; dev certificate tests must be labeled development-only and never presented as production signing.
- Inno Setup SignTool must sign installer + uninstaller/self-copies; release verify inspects every delivered PE for expected publisher/Microsoft signatures.
- Keep Windows 10 22H2 labeled compatibility-only (standard support ended 2025-10-14; ESU status not assumed).

## Tasks

### Task 1: Signing policy + scripts (TDD)
- Files: `scripts/lib/signing.mjs`, `scripts/lib/signing.test.mjs`, `scripts/lib/authenticode.mjs`, `scripts/lib/authenticode-scan.ps1`, `scripts/release-verify.mjs`, `vite.config.ts` (test include), `package.json` (`release:verify`).
- Write failing tests for config parsing/fail-closed unsigned/Artifact Signing metadata/cert-store args/Inno command/classification/dev-cert/production checks. Implement minimal. Run tests.

### Task 2: Inno SignTool + online/offline WebView2 build (`build-installer.mjs`, `FabPoser.iss`)
- Add `SignTool=fabposer` directive via `#ifdef SignToolName`; sign `FabPoser.Desktop.exe`/`.dll` before staging; pass `/Sfabposer=<signtool command>`; verify signatures after compile; record signing evidence.
- Add `--webview2-mode=online|offline` with pinned official standalone x64 installer (`LinkId=2124701`, SHA-256 `3676000d...`, Microsoft Authenticode signer, version 1.3.329.19) staged as offline variant; build online + offline artifacts. Evidence `v091-installer-build.json`, `v091-installer-offline-build.json`.

### Task 3: Dev-certificate signing integration test
- Script `scripts/signing-integration-test.mjs`: generate ephemeral dev cert in CurrentUser store, build signed test artifact with SignTool + Inno SignTool, verify with release:verify production mode fails closed and `--development-certificate` passes, install/uninstall signed test artifact verifying installed exe/dll/uninstaller signatures, remove cert. Evidence `v091-signing-integration.json`, `productionReady:false`.

### Task 4: Live desktop model-manager test
- Script `scripts/desktop-v091-model-download-test.mjs`: real built desktop/WebView2, isolated data/models dirs, real pinned DA2 quantized download from registry URL; cancel mid-download via UI, verify partial, restart app, resume and complete, verify hash/size/installed.json, repeated install state, corrupt partial/wrong hash recovery, explicit delete confirmation, project sentinel preservation, evidence `v091-live-desktop-model-download.json`.

### Task 5: Storage recovery + literal-volume pending package
- Add consecutive failure + successful recovery test to writer harness, verify previous project hash; add script/instructions for disposable VHD literal test (`scripts/pending-vhd-disk-full-test.ps1` or doc) executed only if admin/VM available; evidence `v091-project-writer-recovery.json` / `v091-storage-literal-volume-status.md`; never fill development drive.

### Task 6: Compatibility matrix, OS lifecycle, docs
- Add v0.9.1 evidence (`v091-hardware-compatibility-matrix.md`, `v091-clean-machine-status.md`, `v091-webview2-deployment.md`, `v091-signing.md`, `v091-remote-compute-status.md`, `v091-reconstruction-review-status.md`, `v091-README.md`) and update README/EXECUTION-STATE/PRODUCT-SPEC/RESEARCH/ROADMAP/MASTER-DIRECTIVE/SEE-THROUGH/NOTICES/design handoff. Keep historical evidence untouched. Add OS support warning UI if feasible (TDD).
- Bump version to 0.9.1 in package/package-lock/APP_VERSION/csproj/tests.

### Task 7: Independent reviews (6 contexts)
- Dispatch read-only reviewers: installer/WebView2/signing; native transport/remote; user data/persistence; model manager/download; reconstruction quality methodology; compatibility matrix/claims. Fix all Critical/High and Medium affecting data/security/correctness/reliability with tests; rerun affected suites. Evidence `v091-independent-reviews.md`.

### Task 8: Final regression, docs sanitize, commit/merge/push
- Run format/typecheck/test/build/e2e/desktop:build, lifecycle, first-run, model-download, rotation/security, persistence/writer, Python tests, signing integration/release verify. Record observed counts in `v091-final-regression.md`.
- Sanitize v091 JSON (no private absolute paths/tokens/certs). Commit feature branch, fast-forward local main, normal push to origin, verify remote HEAD. No v1.0 tag.

## Review Focus
- Signing config cannot silently degrade to unsigned/self-signed production; evidence labels dev cert accurately.
- Offline installer must be the real standalone runtime (not bootstrapper renamed) with pinned Microsoft signature/hash.
- Live model download must verify real network progress/cancel/restart/resume/hash and explicit delete without deleting unrelated user data.
- Cleaner error states for wrong/corrupt cache; no secret/path leakage in evidence or UI.
- Compatibility claims must distinguish vendor-certified, community capability-validated, experimental, CPU-only, unsupported, untested; Windows 10 is compatibility-only.
