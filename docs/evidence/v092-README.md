# FabPoser v0.9.2 — Evidence and Implementation Record

**Feature branch:** `feat/v0.9.2-data-safety-security-model-library`  
**Base:** verified `main` / `origin/main` `0c51589d1cabef064a1f3fc2f3847ec8f1cb2da7` (v0.9.1 qualification)  
**Version:** `0.9.2` in `package.json`, `package-lock.json`, `src/state/project.ts` (`APP_VERSION`), `desktop/FabPoser.Desktop/FabPoser.Desktop.csproj`, Inno defaults and Desktop assembly metadata.  
**Release status:** unsigned development builds only (`productionReady:false`). Production signing, clean-VM/Windows 11/missing-WebView2, second-PC/production remote TLS, independent human artist panel, NVIDIA/CUDA/Linux/Docker/BF16 and literal constrained-VHD disk-full/electrical power-loss gates remain **PENDING**. No v1.0 production tag was created.  
**Feature branch policy:** implementation, reviews and complete regression stay on the feature branch until the merge decision; existing untracked user files and historical v06*/v061*/v08*/v09* evidence were preserved byte-for-byte.

## 1. Model Library (replaces the narrow panel Model Manager)

**Before:** `<details className="model-manager">` inside `src/components/LeftPanel.tsx`; `LeftPanel` owned download progress/error/cancel/delete state and aborted downloads on unmount; the narrow side panel was the only model catalogue/storage surface.

**After:**

- Pure catalogue projection and filtering in `src/models/modelLibrary.ts` (no parallel catalogue; derives from `DEPTH_MODELS`, `SEETHROUGH_MODEL_REGISTRY`, `modelDiskRequirementBytes`). Full revision, SHA-256, repository, code/weight licence, inherited restrictions, download size, 32 MB disk headroom, memory estimate, limitations and compatibility are preserved.
- Application-owned `ModelDownloadManager` in `src/models/modelDownloadManager.ts` (React external store). Subscribers including the Model Library may unmount without aborting work; only explicit `cancel()` or app disposal aborts. One active download policy, sequential files, verifying/installed/error phases, retry, preflight (native/online/free disk) are covered by unit tests.
- Full-screen modal `src/components/ModelLibrary.tsx` + `ModelLibraryDetails.tsx` + `src/model-library.css` over the still-mounted editor:
  - `role="dialog"`, `aria-modal="true"`, Back to Workspace, Escape (unless delete confirmation/busy), initial focus, Tab containment (including inside delete alertdialog), focus restoration to opener, body scroll lock.
  - While open, every top-level non-overlay application surface (title bar, workspace, status bar, transfer/toast banners) is inert and `aria-hidden`; the decorative backdrop is skipped. Layout effect clears inert before focus restoration so TitleBar opner focus succeeds.
  - Navigation: Overview, Available Models, Installed Models, Research & Unavailable, Storage & Paths. Search across name/ID/family/task/revision/licence/repository/SHA/metadata with Status, Family and Provider/runtime filters. Unavailable/excluded/worker entries remain discoverable and never expose an Install button.
  - Live download banner explicitly says closing the library will not cancel; explicit Cancel only. Workspace shows a compact background download indicator with Open Model Library and Cancel download while the library is closed.
  - Available/installed/research cards and full detail panel show exact metadata, full copyable revision and SHA-256, source URL, licences, limitations, estimated memory, disk preflight and compatibility. Browser mode exposes an explicit CLI fallback rather than fake native install/verify/delete/path controls.
  - Installed state reports exact host paths, per-file bytes/SHA-256, installed metadata, `Verify installation` (recomputes size/hash), and explicit delete confirmation showing model name/ID, cache root, exact files to remove, approximate freed storage, active-download state, and saved-project retention. While confirmation is open, the library header/body are inert; focus is trapped in the alertdialog and restored to the opener/fallback.
  - Storage & Paths reports host `modelsRoot`, explicit vs default path, free/total capacity, manifest path, installed files/hashes, partial files and sidecar status, and restart-time relocation only (`--models-dir` / `FABPOSER_MODELS_DIR`); no fake Browse/Move control.
- `LeftPanel` now has a compact Model Library entry and download status; `TitleBar` opens the library; `FirstRunDialog` opens the same library via `Open Model Library`.
- Evidence: `v092-model-library-e2e.json` **15/15** (full-screen box, focus containment, Escape restore/state/scroll preservation, inert background incl. TitleBar, overview, search/filter, full metadata/copy, honest browser fallback, research section, storage honesty, responsive 1024/1280/1440/1920 and 125%/150% scaling, light theme, first-run) and screenshots `v092-model-library-*.png`. Real native UI/paths/verify/delete are additionally exercised in `v092-live-desktop-model-download.json` **16/16** and `v092-desktop-first-run.json` **13/13**.

## 2. Model-download regression (real network, actual desktop app)

`scripts/desktop-v092-model-download-test.mjs` uses the built `FabPoser.Desktop.exe`/WebView2 with isolated data/model directories and the real pinned public artifact `da2-vits-fp16` (49,642,442 bytes, SHA-256 `2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04`, revision `90095524e6f7b7b806e67a7379054c66d1b64a44`). It extends the v0.9.1 10-check workflow to **16/16**: first-run Model Library, exact metadata/disk/memory display, real progress + disabled concurrent installs, closing the library without aborting, explicit cancel/partial retention, process restart during active download, ranged resume + SHA/size/metadata verification, `PARTIAL / RESUMABLE` discovery, exact path/Verify action/storage root+manifest, explicit confirmation (cancel preserves then confirm deletes only cached files), and corrupt partial sidecar discard before fresh verified install. Evidence: `v092-live-desktop-model-download.json`. C# model cache tests: `v092-model-cache-tests.json` **22/22**. Historical `scripts/desktop-v091-model-download-test.mjs` and v091 evidence are preserved.

## 3. Data safety, autosave/recovery and save semantics

- Save status phases: `idle`, `dirty`, `saving`, `autosaving`, `saved`, `save-failed`, `download-requested`, `recovery-available` (`projectSaveStatus` via `deriveProjectSaveStatus`). Title/status labels never show "Saved locally" for a browser download request.
- Browser save triggers the actual browser download but remains dirty and labelled `Download requested — confirm in browser`; choosing Save from the unsaved dialog explains the download is unconfirmed and keeps the project; only explicit Discard abandons. Native save marks saved only after host commit acknowledgement.
- Bounded application-owned autosave: native fixed slot `<dataRoot>/Recovery/autosave-v1.fabposer` + `autosave-v1.json` (schema v1, kind `fabposer-autosave`, atomic `ProjectFileWriter`, private ACL, size/length validation); browser bounded IndexedDB `fabposer-recovery-v1` record. Autosave never changes saved/dirty state above unsaved; manual save waits for/coalesces in-flight autosave via locks/promise, and the saved snapshot is applied to `stateRef` before releasing the manual-save lock to close the stale-render race. Recovery clearing failures are reported as warnings rather than swallowed.
- Startup recovery prompt displays project/size/time; Recover loads through the normal binary project parser, keeps the project dirty/unsaved, never writes to a user destination; corrupt snapshot shows an explicit error without loading; Discard explicitly clears the slot. Dirty New/Open/Import/drop show Save/Discard/Cancel; native close blocks dirty window close and dispatches a close-request prompt (Save success or Discard allows exit; Cancel keeps window open).
- Native writer tests: `v092-project-writer-recovery.json` **17/17** including fixed recovery paths, private ACL, failed write preservation, corrupt metadata handling, repeated failures, temp cleanup, and recovery clear. Fixed during live testing: recovery read stream now allows delete sharing and `ProjectRecoveryStore.Clear` uses bounded retry so an open WebView2 response can never block explicit cleanup; failure still reports loudly.
- Evidence: `v092-data-safety-e2e.json` **13/13** (browser save semantics, guard, IndexedDB autosave/serialization/recovery/corrupt rejection/discard) and `v092-desktop-data-safety.json` **12/12** (native fixed slot, protected ACL, dirty close Cancel, abrupt process termination, relaunch recovery, explicit save replacing a pre-existing destination only after confirmation, close-guard Save/Discard, corrupt recovery rejection/discard).

## 4. Native security hardening

- **TLS aggregate memory:** `NativeTlsMemoryBudget` centralizes `TryReserve`/`Release` with overflow/negative/double-release guards; host reserves declared request-body bytes before allocating (`MainWindow` pending map) and reserves response chunks before appending in `NativeTlsTransport`; response reservations are returned to the caller and released exactly once on success/cancel/timeout/error/reap/dispose. Streaming base64 chunks remain bounded. Evidence: `v092-security-tests.json` **15/15**, `v092-native-tls-rotation.json` **15/15**, `v092-native-tls-security-and-altered-download.json` **15/15**, `v092-native-tls-cancellation.json` **5/5**.
- **Windows ACL:** `WindowsAcl.EnsurePrivateDirectory` sets a protected DACL (current user, SYSTEM, Administrators full control; inheritance disabled) and fails closed on files/reparse points; applied to model cache root, recovery directory and host-created app private directories (WebView2 user-data profile). Existing children inherit the protected DACL (verified probe). Evidence: security tests and desktop data-safety ACL observation.
- **Path safety:** `NativePathSafety` canonicalizes, enforces root containment, rejects ADS (`:`), NUL, reserved Windows device names (`CON`, `NUL`, `COM1`, `LPT9`, extension forms), directory targets and reparse points; applied to model cache files, `installed.json`, partial/sidecar paths, recovery paths and user-selected save destinations (canonical non-ADS/file checks; user-selected paths remain allowed outside app root). Model cache metadata tampering, hash/size verification, active-download/delete/complete coordination and pinned-catalog validation remain enforced. Evidence: `v092-security-tests.json` 15/15 (including 12 invalid path/name cases), `v092-model-cache-tests.json` **22/22**.

## 5. Browser/desktop save and release semantics

- Browser: real `a[download]` request; UI reports download requested/unconfirmed, never marks saved; object URLs released.
- Desktop: atomic/chunked streaming save through host; host only reports success after flush/move; recovery writes use the same atomic writer; overwrite is explicit via Save dialog (or test smoke path) and recovery slot never touches user destinations.

## 6. Installer staging isolation and release verification

- `scripts/lib/stage-id.mjs` computes deterministic isolated stage IDs (`0.9.2-online`, `0.9.2-offline`, custom suffix sanitized); unit tests in `stage-id.test.mjs`.
- `scripts/build-installer.mjs` uses per-stage `stages/<stageId>`/`generated/<stageId>`/`artifacts/<stageId>`, removes only its own stale artifact before build, compiles to temp artifacts, verifies signatures/stage manifest, publishes atomically via rename, writes evidence atomically (temp + rename), and removes temp dirs; a failed build removes its target artifact and temp dirs. `scripts/lib/stage-manifest.mjs` computes sorted relative path/bytes/SHA-256 manifest + manifest SHA-256 and validates modified/missing/extra files; tests in `stage-manifest.test.mjs`.
- `scripts/release-verify.mjs` resolves stage from build evidence `staging.stageId`, validates manifest SHA-256/count/total bytes/all entries, scans all staged PEs, verifies WebView2 pin/size/version/signer and fail-closed signing semantics; production verification stays fail-closed without explicit development mode. Evidence: `v092-release-verify.json` and `v092-release-verify-offline.json` (unsigned development, `productionReady:false`, 248 files: 3 unsigned dev + 245 Microsoft valid).
- Signing integration: `v092-signing-integration.json` **8/8** using an ephemeral development certificate created and removed during test; production credentials not used. Installer lifecycle: `v092-installer-lifecycle.json` **16/16**, `v092-installer-offline-lifecycle.json` **16/16** on this non-admin Windows 10 host (retained 0.9.0 metadata fixture with v0.9.1 payload -> 0.9.2 upgrade; associations/shortcuts/user data preserved; uninstall cleanup). Negative staging failure evidence: `v092-installer-staging-negative.json`.

## 7. FigCraft design source — exact limitation

`design/FabPoser.figcraft` was **not modified**. The configured FigCraft MCP integration is confined to an automation root outside this repository (`<user>\I-Total-Transfer-FigCraft`) and rejects opening/saving the repository design source. Repository rules forbid bypassing automation root restrictions. Actual archive inspection at baseline found 9 pages / 24 top-level frames; no Model Library page exists. The intended Model Library page specification and limitation are documented in `docs/design/v092-model-library-handoff.md` and `docs/design/DEVELOPER-HANDOFF.md`; `docs/evidence/v092-model-library-*.png` are actual application runtime screenshots, not FigCraft exports. No `.figcraft` change is claimed.

## 8. External gates — not claimed

- Production Authenticode signing credentials / publisher identity / SmartScreen reputation.
- Disposable clean-machine/VM execution, Windows 11 validation, missing-WebView2-runtime execution (shared runtime was not removed).
- Second authorized PC, production remote TLS host and live certificate rotation (only single-host controlled certificate suites).
- Independent human artist panel (no human reviewers available).
- NVIDIA/CUDA/Linux/Docker/BF16 and vendor-certified hardware validation.
- Literal constrained-VHD disk-full and electrical power-loss tests (only simulated disk-full, locked-destination, repeated-failure and process-kill tests).
- Full model-cache runtime relocation (documented as restart-time `--models-dir`/`FABPOSER_MODELS_DIR` only; no fake Move/Browse).

See `v092-final-regression.md` for exact observed results and `v092-independent-reviews.md` for the seven independent review dispositions.
