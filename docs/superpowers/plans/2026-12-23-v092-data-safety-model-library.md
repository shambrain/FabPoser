# FabPoser v0.9.2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship v0.9.2 with a dedicated full-screen Model Library, persistent background model downloads, project autosave/recovery and dirty-close protection, native TLS aggregate memory accounting, ACL/path hardening, isolated installer staging, and complete evidence without regressing v0.9.1 behavior.

**Architecture:** Keep the React editor and .NET 10 WPF/WebView2 host. Lift model download ownership from `LeftPanel` into an application-level `ModelDownloadManager` store; add a pure registry projection module and a full-screen `ModelLibrary` overlay mounted beside the editor. Extend native host commands with read-only model-library/storage info, integrity verification, safe folder open, and a fixed-path autosave recovery slot. Centralize native TLS request/response memory in a shared reservation budget, add private-directory ACL/path helpers, isolate installer staging per variant, and add `v092-*` evidence.

**Tech Stack:** Node 26, React 19, strict TypeScript, Vite, Vitest, Playwright-core, .NET 10 C#/WPF/WebView2, Inno Setup 6.x, Windows SDK SignTool, Python worker.

**Spec:** User-provided `FABPOSER v0.9.2 — DATA SAFETY, NATIVE SECURITY, MODEL LIBRARY & RELEASE HARDENING` brief; baseline record `docs/evidence/v092-baseline-report.md`.

## Global Constraints

- Preserve all existing untracked/ignored files, model weights, original artwork, test evidence, certificates and generated assets; never destructive-reset.
- Back up ignored `dist/` outputs before builds; new evidence uses `v092-*`; historical `v06*`/`v061*`/`v080*`/`v081*`/`v090*`/`v091*` evidence stays untouched.
- Do not push until complete regression and independent reviews pass; do not create a v1.0 tag.
- Keep `.fabposer` binary schema v5 and project compatibility intact; source artwork immutable; exact-front/export parity preserved.
- No fabricated clean-VM, production signing, second-PC, human-panel, CUDA/Linux/BF16 or literal power-loss/volume results.
- Strict TypeScript; explicit C# validation/actionable errors; preserve download lifecycle and fail-closed signing.
- Do not add dependencies unless required; reuse existing React/Playwright/C# test infrastructure.

## Review Focus

- Closing/navigating/unmounting the Model Library must never abort an active download; only explicit cancel or app exit may abort.
- Deleting a model or verifying paths must never follow an unexpected reparse point, ADS, tampered manifest entry or active download; saved projects remain untouched.
- Autosave must never mark a project saved, overwrite a user destination, race a manual save, or silently replace a newer valid project; corrupt recovery must be rejected through the normal parser.
- Native TLS concurrent requests must not bypass aggregate memory limits during response allocation or leak reservations after cancel, timeout, expiry or disposal.
- Online/offline installer builds must not share staging files; a failed build must not leave an ambiguous release artifact; release verification must bind the exact stage manifest.

---

### Task 1: Version, baseline, and Model Library logic/registry projection

**Files:**
- Modify: `package.json`, `package-lock.json`, `src/state/project.ts`, `desktop/FabPoser.Desktop/FabPoser.Desktop.csproj`
- Create: `src/models/modelLibrary.ts`, `src/models/modelLibrary.test.ts`
- Create: `docs/evidence/v092-baseline-report.md`

**Interfaces:**
- `type ModelLibrarySection = 'overview' | 'available' | 'installed' | 'research' | 'storage'`
- `type ModelLibraryFilter = { query: string; status: 'all' | 'installed' | 'available' | 'downloading' | 'partial' | 'unavailable' | 'excluded'; family: string; provider: string }`
- `buildModelLibraryEntries(installedRecords?: InstalledModelRecord[]): ModelLibraryEntry[]` derives from `DEPTH_MODELS` and `SEETHROUGH_MODEL_REGISTRY` only.
- `filterModelLibraryEntries(entries, filter, downloadingIds): ModelLibraryEntry[]`
- `modelCompatibilityFor(entry, capabilityReport): { state: HardwareProfileState | 'requires-external-worker'; label: string; detail: string }`

- [ ] **Step 1:** Write failing tests for catalogue coverage (all depth + See-through entries discoverable), search across name/id/family/task/revision/license/repository, status/family/provider filters, full SHA/revision retained, excluded/unavailable never installable, license separation, compatibility labels not claiming vendor certification.
- [ ] **Step 2:** Run `npm run test -- src/models/modelLibrary.test.ts` and verify RED.
- [ ] **Step 3:** Bump version to `0.9.2` in all four locations and implement the pure projection/filter/compatibility module without duplicating model metadata.
- [ ] **Step 4:** Run focused test + full `npm run test`.

### Task 2: Application-level ModelDownloadManager and model library native APIs

**Files:**
- Create: `src/models/modelDownloadManager.ts`, `src/models/modelDownloadManager.test.ts`
- Modify: `src/nativeHost.ts`, `src/nativeHost.test.ts`
- Modify: `desktop/FabPoser.Desktop/ModelCacheManager.cs`, `MainWindow.xaml.cs`, `HostEnvironmentInfo.cs`
- Modify: `desktop/FabPoser.Desktop.ModelCacheTests/Program.cs`

**Interfaces:**
- `class ModelDownloadManager` (`subscribe`, `getSnapshot`, `startInstall`, `cancel`, `dispose`): snapshot `{ active?: DownloadRecord; errorsByModel: Record<string, string> }`; phases `downloading | verifying | installing | installed | cancelled | error`; only explicit `cancel()` aborts; `startInstall` enforces one active download preserving v0.9.1 policy and preflights native/online/free-disk.
- Native host command `getModelLibraryInfo`: returns `{ modelsRoot, defaultModelsRoot, isDefaultRoot, installedManifestPath, freeDiskBytes, totalInstalledBytes, installedModelRecords, partials }`, all paths validated under `modelsRoot`.
- Native command `verifyModelInstall` (modelId) → per-file expected/actual SHA-256/bytes and ok/failure; command `openModelDirectory` opens only validated `modelsRoot`; command `getRecoveryInfo` / `clearRecovery` for Task 4.
- `HostEnvironmentInfo` adds `defaultModelsRoot`, `modelsRootIsDefault` without secrets.

- [ ] **Step 1:** Write failing Vitest tests for manager download progress, cancel, retry, one-active policy, error state, subscriber/unmount survival, preflight failure; nativeHost tests for new commands/payload validation.
- [ ] **Step 2:** Write failing C# tests for library info paths, verify success/hash mismatch, tampered metadata refusal, path canonicalization/reparse/ADS/directory-target rejection, and no model deletion during active download.
- [ ] **Step 3:** Implement minimal native APIs + manager; verify C# `ModelCacheTests` and nativeHost tests.
- [ ] **Step 4:** Run full unit and C# suites.

### Task 3: Dedicated full-screen Model Library UI, workspace entry and First-Run integration

**Files:**
- Create: `src/components/ModelLibrary.tsx`, `src/components/ModelLibraryDetail.tsx` (or internal focused subcomponents), `src/model-library.css`
- Create: `src/components/ModelLibrary.test.tsx`? (prefer browser/E2E because no jsdom dependency)
- Modify: `src/App.tsx`, `src/components/LeftPanel.tsx`, `src/components/FirstRunDialog.tsx`, `src/components/TitleBar.tsx`, `src/main.tsx`/`styles.css`
- Modify: `scripts/e2e.mjs` or create `scripts/model-library-e2e.mjs`

**Required UI:**
- Full-screen modal overlay (`role="dialog" aria-modal="true"`) mounted over the still-mounted editor; focus moves in, Tab containment, Escape close unless delete confirmation open, focus restored to opener; editor state/scroll untouched; `inert`/background blocking.
- Header: Back to Workspace, title, explanation, installed/active/disk summaries, Refresh.
- Navigation: Overview, Available Models, Installed Models, Research & Unavailable, Storage & Paths; search + filters; catalogue never hides unavailable/excluded entries.
- Available cards/details: all required metadata including full revision, full SHA-256 copyable, estimated memory label, disk requirement incl. 32 MB headroom, compatibility, code vs weight licence, limitations, install/cancel/resume/error/verification/install-complete state.
- Installed: full paths, per-file names/bytes/SHA, installed timestamp if present, runtime/licence/source, copy paths, Open Folder (native only), Verify integrity, explicit in-app delete confirmation showing model/files/cache path/approx freed space/active state/project retention.
- Research & Unavailable: all excluded/unavailable + See-through worker components, exact reasons, source/licence restrictions, no install button.
- Storage & Paths: actual `hostInfo.modelsRoot`/native info, default vs configured, free disk, total usage, manifest path, partial files, verification status, copy path, no fake move/browse (document `--models-dir`/`FABPOSER_MODELS_DIR` restart limitation).
- LeftPanel management UI removed/replaced by compact Model Library entry + active download indicator; background download pill in workspace when library closed, explicit Cancel only.
- FirstRun opens the same Model Library and closes onboarding correctly.
- Responsive sizes 1024×768, 1280×720, 1440×900, 1920×1080; light/dark; reduced motion; accessible names/focus/status announcements.

- [ ] **Step 1:** Add failing browser checks (new Model Library script) for open/close, editor state preservation, focus restore/trap, Escape, background block, first-run entry, search/filter/navigation, metadata/full SHA copy, research entries, storage path display, delete confirm, light/dark, target sizes, keyboard-only.
- [ ] **Step 2:** Implement UI and CSS; wire App state, manager and compact workspace indicator.
- [ ] **Step 3:** Verify focused browser test and full existing E2E; update old selectors in `scripts/desktop-v09-test.mjs`/`scripts/e2e.mjs` as needed without weakening assertions.
- [ ] **Step 4:** Preserve old v091 live download script; create `scripts/desktop-v092-model-library-test.mjs` updating all 10 real desktop workflow checks to new UI plus close-library-survives-download regression and storage/verification checks; run later in Task 7.

### Task 4: Dirty state, autosave, recovery and guarded project replacement/close

**Files:**
- Modify: `src/App.tsx`, `src/components/TitleBar.tsx`, `src/components/StatusBar.tsx`, `src/state/editorReducer.ts`, `src/nativeHost.ts`
- Create: `src/state/projectRecovery.ts`, `src/state/projectRecovery.test.ts`, `src/components/UnsavedChangesDialog.tsx`
- Modify: `desktop/FabPoser.Desktop/MainWindow.xaml.cs`, `ProjectFileWriter.cs`, add `ProjectRecoveryStore.cs`
- Create missing C# tests in `desktop/FabPoser.Desktop.ProjectWriterTests/Program.cs` / new recovery tests
- Create `scripts/desktop-v092-data-safety-test.mjs` (or extend first-run test with `v092-*` evidence)

**Requirements/interfaces:**
- `ProjectRecoveryStore` fixed paths `<dataRoot>/Recovery/autosave-v1.fabposer` + metadata JSON; atomic write via existing `ProjectFileWriter`, bounded max, version 1, orphan cleanup, canonical-root validation, ACL hardening; never touches user destination.
- Native streaming save supports fixed recovery target (`recovery=1`) with no dialog/arbitrary path; host `getRecoveryInfo`, `/__fabposer/recovery` GET, `clearRecovery`, `setDocumentDirty`, close-request event.
- App tracks `saved | dirty | saving | autosaving | save-failed | recovery-available`; only manual atomic save completion sets saved; autosave debounced/serialized so manual save wins and never races destructively.
- Browser mode: IndexedDB bounded recovery blob adapter + beforeunload guard; browser save is reported as "Download requested" until browser/host semantics allow confirmation; no false "saved" claim.
- New/Open/Import while dirty opens in-app Save / Discard / Cancel decision; native close with dirty cancels close, shows same decision (save success or discard allows close; cancel keeps window open).
- Recovery prompt on startup if valid recovery exists; recover loads via normal `parseProjectBlob`, marks dirty, never auto-overwrites destination; corrupt recovery rejected with actionable message and cleanup; discard explicit.

- [ ] **Step 1:** Write failing pure tests for status derivation, recovery prompt/guard decisions, recovery adapter validation; C# writer/recovery tests for fixed paths, bounds, corruption, atomic recovery, repeated failures and successful save.
- [ ] **Step 2:** Implement C# recovery store/endpoints and TS adapter/scheduler/UI; keep existing v091 writer tests 13/13.
- [ ] **Step 3:** Add desktop data-safety script covering autosave/no-save-claim, recovery after restart, corrupt recovery rejection, dirty New/Close decision, large recovery, destination unavailable; run first-run regression updated.

### Task 5: Native security hardening — TLS aggregate memory, ACLs, path safety

**Files:**
- Modify: `desktop/FabPoser.Desktop/NativeTlsTransport.cs`, `MainWindow.xaml.cs`, `ModelCacheManager.cs`, `ProjectFileWriter.cs`, `HostEnvironmentInfo.cs`
- Create: `desktop/FabPoser.Desktop/WindowsAcl.cs`, `NativePathSafety.cs` (or focused helpers)
- Modify tests: `desktop/FabPoser.Desktop.ModelCacheTests/Program.cs`, `desktop/FabPoser.Desktop.ProjectWriterTests/Program.cs`, add `desktop/FabPoser.Desktop.NativeTlsTests` tests if project exists
- Update `scripts/native-tls-*.mjs` evidence defaults to `v092-*` when rerun (preserve v091 outputs)

**Requirements:**
- `NativeTlsMemoryBudget` centralizes `TryReserve`/`Release`/`ReservedBytes` with overflow/double-release guards; one aggregate budget covers pending request buffers + in-flight response allocations; reserve before appending response chunks; release exactly once on success/cancel/timeout/reap/dispose/error; keep individual limits, streaming, header/URI/pin validation and bounded error bodies.
- `WindowsAcl.EnsurePrivateDirectory(path)` sets protected DACL (current user + SYSTEM + Administrators only; remove inherited `Users`/`Everyone`), fail closed with exact path/recovery message; apply to app model cache root/metadata dirs, recovery dir and host-created private dirs; do not alter arbitrary user project folders. Test effective access/DACL entries on Windows.
- `NativePathSafety` validates canonical full path, root containment, reparse points, ADS (`:`), device/reserved names, expected file vs directory, and rejects unsafe destinations before use. Apply to model cache read/write/delete, recovery, and save temp/destination checks; preserve legitimate user Save dialog paths.
- Document Windows worker ACL operator step if worker runs on Windows; no fake ACL claim from directory creation alone.

- [ ] **Step 1:** Write failing C# unit/stress tests for budget limit/concurrency/double release/cancel cleanup; ACL effective rules; ADS/reparse/directory-target/path containment; update native TLS suites to assert budget after concurrent responses.
- [ ] **Step 2:** Implement minimal helpers/integration; ensure existing rotation/security/cancellation suites still pass with `v092-*` evidence.
- [ ] **Step 3:** Run C# tests + rotation/security/cancellation suites.

### Task 6: Installer staging isolation, exact manifest binding and save semantics

**Files:**
- Modify: `scripts/build-installer.mjs`, `scripts/release-verify.mjs`, `scripts/signing-integration-test.mjs`, `scripts/installer-lifecycle-test.mjs` (must pass stage id where needed)
- Modify: `installer/FabPoser.iss` only if needed for generated output dir
- Tests: `scripts/lib/signing.test.mjs` plus new release/staging unit script or build error cases

**Requirements:**
- Stage directory per deterministic variant identity (`stage-<version>-<webview2Mode>` / safe stageId in evidence), unique no cross-variant leakage; clean only that variant's stage; output temp build dir; remove target release artifact at build start, compile to temp, verify signatures/build evidence, then atomically move into `dist/installer/`; failed build leaves no ambiguous variant artifact.
- Evidence records `stageId`, full sorted stage manifest (`relativePath`, `bytes`, `sha256`), manifest SHA-256, app/web counts/bytes, WebView2 pin/version/signature, signing status. Release verify resolves stage from evidence stageId (or explicit override), verifies every manifest entry hash/size/set and no extra/missing files, all staged PEs, WebView2 pin, artifact binding; fail closed on missing/invalid.
- Preserve fail-closed signing and unsigned-development labels; update tests to v092 evidence names (do not overwrite v091).
- Browser/desktop save semantics: update `nativeHost.ts`/App toast/status so desktop only says saved after host commit; browser says download requested and does not mark confirmed saved; object URLs cleaned; cancellation temp cleanup and error visibility verified.

- [ ] **Step 1:** Write failing unit/script checks for stageId isolation, manifest mismatch/extra file rejection, failed build artifact removal, browser save not marked saved.
- [ ] **Step 2:** Implement staging/manifest/verify and save semantics changes.
- [ ] **Step 3:** Run signing unit tests; rebuild artifacts later in Task 7.

### Task 7: Version/evidence/docs, comprehensive regression, independent reviews

**Files:**
- Update docs: `README.md`, `docs/PRODUCT-SPEC.md`, `docs/IMPLEMENTATION-ROADMAP.md`, `docs/RESEARCH.md`, `docs/MASTER-EXECUTION-DIRECTIVE.md`, `docs/SEE-THROUGH-INTEGRATION.md`, `docs/design/DEVELOPER-HANDOFF.md`, `docs/EXECUTION-STATE.md`, `THIRD-PARTY-NOTICES.md`, `design/README.md`
- New evidence: `docs/evidence/v092-README.md`, `v092-final-regression.md`, `v092-independent-reviews.md`, model-library desktop/browser evidence, data-safety, TLS/ACL, installer/staging, signing/lifecycle, live download v092.
- FigCraft: document exact access limitation; update handoff with intended Model Library page frames/spec; do not claim `.figcraft` modified.

**Verification commands (final, after fixes):**
- format:check, typecheck, unit tests, build, desktop:build
- browser E2E + new Model Library responsive/focus/theming checks
- desktop first-run/manual; Model Library live desktop download regression including close-survival; data-safety/autosave/recovery; real package; large project
- C# ProjectWriter + ModelCache + ACL/TLS budget tests; Python worker tests
- native TLS rotation/security/cancellation suites (v092 evidence)
- installer online/offline builds, release:verify, lifecycle; signing integration
- evidence sanitization (no private paths/tokens), historical evidence diff check, untracked user files preservation.

**Independent read-only reviews (7):**
1. Model Library UX, accessibility and lifecycle.
2. Model registry, provenance and licence correctness.
3. Native path safety, model-cache integrity and ACLs.
4. Download lifecycle, cancellation and concurrency.
5. Project persistence and recovery.
6. TLS memory accounting.
7. Installer staging and signing.

Fix all Critical/High and security-affecting Medium findings with tests; document deferred items/evidence. Commit on feature branch only after green; fast-forward main/push only when complete and reviews pass. No v1.0 tag.

## Self-Review / Coverage Check

- Model Library full-screen/acquisition/focus/Escape/first-run/editor-state/background download/delete/storage/research/responsive/themes/accessibility → Tasks 1–3, 7.
- Registry provenance/licence accuracy/no parallel catalogue → Tasks 1, 3, 7 review 2.
- Data safety dirty/autosave/recovery/close/project replacement/browser save semantics → Tasks 4, 6.
- Native TLS aggregate memory/ACL/path safety → Task 5.
- Installer staging isolation/manifest/fail-closed signing/release verify → Task 6.
- FigCraft update or exact limitation → baseline + Task 7.
- Seven reviews/regression/docs/evidence → Task 7.
