# v0.9.2 Final Regression and Qualification Record

**Feature branch:** `feat/v0.9.2-data-safety-security-model-library`  
**Starting commit:** `0c51589d1cabef064a1f3fc2f3847ec8f1cb2da7` (`main`/`origin/main`, verified before branching)  
**Version:** `0.9.2` (package.json, package-lock.json, APP_VERSION, desktop csproj, Inno defaults)  
**Status:** implementation, complete regression and seven independent review passes executed; final feature-branch state awaits commit/merge per branch policy. Unsigned development builds only (`productionReady:false`); no v1.0 tag.  
**Untouched user files:** six pre-existing untracked briefs/images (v0.6.0, v0.6.1, v0.8.0, v0.9.2 briefs + two images) were preserved and never staged. Historical `v06*`/`v061*`/`v08*`/`v09*` evidence was never overwritten.

## Final observed checks (after all product/test fixes)

| Check | Result | Evidence / notes |
|---|---|---|
| `npm run format:check` | **PASS** | Prettier check all matched files |
| `npm run typecheck` | **PASS** | `tsc --noEmit` |
| `npm run test` | **PASS — 39 files / 276 tests** | Includes new `modelLibrary` 8, `modelDownloadManager` 5, `projectRecovery` 3, `stage-id` 2, `stage-manifest` 1 and expanded `nativeHost` tests |
| `npm run build` | **PASS** | Vite + tsc; final `dist/assets/index-VvoFgD_x.js` |
| `npm run desktop:build` | **PASS** | .NET 10 Release, 0 warnings / 0 errors |
| Browser E2E full regression | **165/165** | `v092-browser-e2e.json`; final built app via vite preview on Chrome 159 headless, AMD RX 6700 XT D3D11 WebGPU, source hash unchanged, no page errors |
| Model Library browser qualification | **15/15** | `v092-model-library-e2e.json`; full-screen box, focus containment/restoration, Escape, editor state/scroll, TitleBar+workspace inert, overview/search/filter/full metadata+copy, honest browser fallback, research catalogue, storage honesty (no fake Browse/Move), responsive 1024/1280/1440/1920 + 125/150%, light theme, First-Run entry |
| Data-safety browser qualification | **13/13** | `v092-data-safety-e2e.json`; unconfirmed browser download semantics, dirty guard, IndexedDB autosave/recovery/serialization, corrupt snapshot rejection, explicit discard |
| Desktop first-run/manual workflow | **13/13** | `v092-desktop-first-run.json`; real WebView2 host, Model Library installed/path/verify/delete, manual save/reopen |
| Live desktop model download | **16/16** | `v092-live-desktop-model-download.json`; real pinned 49,642,442-byte public artifact, progress, library-close survival, cancel, restart, Range resume, SHA/size, exact path/Verify, storage, corrupt-partial discard, explicit delete + sentinel; real `resumedFrom` and corrupt recovery `resumedFrom=0` recorded |
| Desktop data-safety qualification | **12/12** | `v092-desktop-data-safety.json`; fixed recovery slot + metadata, protected ACL, dirty close Cancel, abrupt process termination, recovery load unsaved, explicit atomic destination replacement only on save, recovery cleared, close-guard Save/Discard, corrupt native recovery rejection/discard |
| Desktop real-package validation | **9/9** | `v092-real-package-desktop.json`; 392 MB project, edited layer/undo, native save, schema v5 |
| Desktop large-project validation | **10/10** | `v092-large-project-desktop.json`; 3203×2212 15-layer 561,119,721 B fixture, save/reopen identical exact-front export |
| C# model-cache tests | **22/22** | `v092-model-cache-tests.json`; includes pinned-catalog, hash/size verification, corrupt partial, traversal/ADS/reparse/reserved-name path safety, library metadata |
| C# native security tests | **15/15** | `v092-security-tests.json`; aggregate TLS budget, protected ACL + existing children, path safety (12 bad-name/path cases), junction rejection, user destination validation |
| C# project-writer/recovery tests | **17/17** | `v092-project-writer-recovery.json`; simulated disk-full, locked replacement, repeated failures, fixed recovery paths, corrupt metadata, recovery clear (incl. shared-delete read lock fix) |
| Python worker tests | **29 tests OK (2 skipped)** | `python -m unittest discover -s worker/seethrough -p "test_*.py"`; unittest reported OK (host ROCm stderr warning caused PowerShell NativeCommandError wrapper status, no test failures) |
| Native TLS rotation suite | **15/15** | `v092-native-tls-rotation.json`; tokens redacted in evidence |
| Native TLS security/altered-download suite | **15/15** | `v092-native-tls-security-and-altered-download.json` |
| Native TLS cancellation suite | **5/5** | `v092-native-tls-cancellation.json`; upload, real inference and download cancellation cleanup |
| Signing integration | **8/8** | `v092-signing-integration.json`; fail-closed strict verify, ephemeral development-certificate Signtool + Inno SignTool integration, `productionReady:false`; dev cert removed after test |
| Installer build (online) | **PASS** | `dist/installer/FabPoser-Setup-0.9.2-x64.exe` — 64,105,452 B — SHA-256 `eea5591617266e42fd632761b50215a20fe9c33f1711797a665f5b5a3c19fd33`; `v092-installer-build.json`; isolated stage `0.9.2-online`, manifest 310 files / 249,015,744 B; unsigned development (`productionSigned:false`) |
| Installer build (offline) | **PASS** | `dist/installer/FabPoser-Setup-0.9.2-offline-x64.exe` — 357,317,546 B — SHA-256 `4331844a9a21b4a076403559eaa9d8e154e35c766981b8ac5d9c5f69da3c318e`; `v092-installer-offline-build.json`; isolated stage `0.9.2-offline`, manifest 310 files / 542,215,616 B; unsigned development (`productionSigned:false`) |
| Release verification (online + offline) | **PASS** | `v092-release-verify.json`, `v092-release-verify-offline.json`; `ok:true`, 248 files (3 unsigned dev + 245 Microsoft valid), 0 failures, `productionReady:false`; stage manifest/WebView2 pin/signing checks passed |
| Installer lifecycle (online) | **16/16** | `v092-installer-lifecycle.json`; non-admin per-user install of retained 0.9.0-metadata fixture (v0.9.1 payload), associations/shortcuts, manual save/reopen, in-place upgrade to 0.9.2 (registry + installed bundle), persisted onboarding, uninstall cleanup and user-data sentinel preservation (`v092-lifecycle-*`) |
| Installer lifecycle (offline) | **16/16** | `v092-installer-offline-lifecycle.json`; same non-admin host lifecycle with offline WebView2 variant |
| Installer staging negative path | **4/4** | `v092-installer-staging-negative.json`; unavailable dotnet fails build, removes own fake stale artifact/stage/compile dir and stale success evidence, preserves unrelated online/offline artifacts byte-identically |
| Stage unit tests | **PASS (3 tests)** | `scripts/lib/stage-id.test.mjs` + `stage-manifest.test.mjs` (isolation/unsafe-stage rejection, deterministic sorted manifest, modified/missing/extra/invalid-hash rejection) |
| Evidence sanitization | **PASS** | New v092 JSON/docs checked for private absolute user paths and session tokens; tokens redacted, runtime paths replaced with `<repo>`/`<user>`/`<current-user>` |
| Historical evidence | **PRESERVED** | No v06*/v061*/v08*/v09* evidence rewritten; old v091 live model script remains untouched |
| FigCraft source | **NOT MODIFIED (honest limitation)** | Configured automation root confined to `<user>\I-Total-Transfer-FigCraft`; repository `design/FabPoser.figcraft` rejected. Intended handoff: `docs/design/v092-model-library-handoff.md`; app screenshots under `docs/evidence/v092-model-library-*.png` are runtime evidence only |

## Independent reviews

Seven read-only review passes (Model Library UX/accessibility/lifecycle; registry/provenance/licensing; native path/ACL/model-cache integrity; download lifecycle/concurrency; persistence/recovery; native TLS memory accounting; installer staging/signing) are dispositioned in `v092-independent-reviews.md`. All Critical/High and security-relevant Medium findings found during implementation/self-checks and reviews were fixed with tests or documented as verified scoped behavior. Deferred/pending items are listed below.

## Pending / not claimed external gates

- Production Authenticode signing credentials, publisher identity and SmartScreen reputation.
- Disposable clean-VM/Windows 11 and missing-WebView2-runtime execution (host runtime 159.0.4402.78 remained installed; not removed).
- Second authorized PC, production remote TLS host and live certificate rotation.
- Independent human artist panel and quality scores.
- NVIDIA/CUDA/Linux/Docker/BF16 and vendor-certified GPU claims.
- Literal constrained-VHD disk-full and electrical power-loss (only simulated disk-full, locked-destination, repeated failure and process-kill recovery).
- Full runtime relocation of the model cache directory; restart-time only (`--models-dir` / `FABPOSER_MODELS_DIR`).
- Deferred non-blocking review items (details/impact in `v092-independent-reviews.md`): Model Library filter/detail state resets on close (editor state preserved); narrow cancel->retry/delete native cleanup timing window returns actionable busy; native one-active guard is per-model while UI enforces global one-active; auxiliary recovery metadata write failure is logged after the atomic snapshot commit; installer crash between evidence-first rename and artifact rename leaves missing artifact rejected by release verify.
- Actual editable FigCraft update for Model Library (automation-root restriction documented above).

## Evidence files (docs/evidence)

`v092-baseline-report.md`, `v092-README.md`, `v092-final-regression.md`, `v092-independent-reviews.md`, `v092-browser-e2e.json`, `v092-model-library-e2e.json`, `v092-data-safety-e2e.json`, `v092-desktop-first-run.json`, `v092-live-desktop-model-download.json`, `v092-desktop-data-safety.json`, `v092-real-package-desktop.json`, `v092-large-project-desktop.json`, `v092-model-cache-tests.json`, `v092-security-tests.json`, `v092-project-writer-recovery.json`, `v092-native-tls-rotation.json`, `v092-native-tls-security-and-altered-download.json`, `v092-native-tls-cancellation.json`, `v092-signing-integration.json`, `v092-installer-build.json`, `v092-installer-offline-build.json`, `v092-release-verify.json`, `v092-release-verify-offline.json`, `v092-installer-lifecycle.json`, `v092-installer-offline-lifecycle.json`, `v092-installer-staging-negative.json`, and runtime screenshots `v092-model-library-*.png`.
