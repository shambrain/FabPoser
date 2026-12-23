# v0.9.1 Final Regression and Release-Candidate Qualification Record

**Branch:** `feat/v0.9.1-release-candidate-qualification` from `main`/`origin/main` `855d163260c8dedef1c42df0f98d6de6c7cf5d9e`  
**Version:** `0.9.1` (package.json, package-lock.json, `APP_VERSION`, desktop csproj)  
**Candidate status:** unsigned development release-candidate artifacts; production signing, clean-VM/missing-runtime, second-PC remote, human artist panel and hardware/literal-volume gates remain **PENDING** as documented below. No v1.0 production tag was created.

## Final observed checks (all after final product/test fixes)

| Check | Result | Evidence / notes |
|---|---|---|
| `npm run format:check` | PASS | Prettier check of `src/**`, `scripts/**`, root config files |
| `npm run typecheck` | PASS | `tsc --noEmit` |
| `npm run test` | **34 files / 253 tests passed** | Vitest, includes writer symmetry, binary/persistence, rotation, hardware taxonomy |
| `npm run build` | PASS | Vite production build; final `dist/assets/index-hMgczbAd.js` |
| `npm run desktop:build` | PASS, 0 warnings / 0 errors | .NET 10 Release build |
| Python worker tests | **29 tests OK** | `python -m unittest discover -s worker/seethrough -p "test_*.py"` (exit 0; host ROCm stderr warnings only) |
| C# project-writer recovery | **13/13** | `v091-project-writer-recovery.json` |
| C# model-cache tests | **18/18** | `v091-model-cache-tests.json` (sanitized temp paths) |
| Signing integration | **8/8** | `v091-signing-integration.json`; ephemeral dev cert removed; `productionReady:false` |
| Installer build + signature audit (online) | PASS | `FabPoser-Setup-0.9.1-x64.exe`, **64,072,778 bytes**, SHA-256 `f49433501ff848ac277caf60f813e92e727680d5398a56705843f61d3d60d185`; `v091-installer-build.json`, `v091-release-verify.json` (248 files: 3 our unsigned dev + 245 Microsoft valid; `productionReady:false`) |
| Installer build + signature audit (offline) | PASS | `FabPoser-Setup-0.9.1-offline-x64.exe`, **357,301,596 bytes**, SHA-256 `65ccd554b23e4753b69263e5aa6854da9322946523f2bfd35c56fb9f86d72ffe`; `v091-installer-offline-build.json`, `v091-release-verify-offline.json` (same 248-file audit; `productionReady:false`) |
| Installer host lifecycle (online) | **16/16** | `v091-installer-lifecycle.json`; non-admin per-user 0.9.0→0.9.1 upgrade/uninstall and user-data preservation |
| Installer host lifecycle (offline) | **16/16** | `v091-installer-offline-lifecycle.json` |
| Desktop first-run/manual workflow | **13/13** | `v091-desktop-first-run.json`; real built desktop/WebView2, manual edit/save/reopen without model |
| Live desktop model-manager network test | **10/10** | `v091-live-desktop-model-download.json`; real pinned 49,642,442-byte download, progress, cancel, restart, Range resume `3382832` bytes, hash/size, installed metadata, delete confirmation, corrupt-sidecar discard `resumedFrom=0` |
| Native TLS rotation suite | **15/15** | `v091-native-tls-rotation.json`; session tokens redacted; single-host controlled certs |
| Native TLS security/altered-download suite | **15/15** | `v091-native-tls-security-and-altered-download.json` |
| Native TLS cancellation suite | **5/5** | `v091-native-tls-cancellation.json`; upload + real inference + throttled result-download cancellation, cleanup verified |
| Desktop real-package validation | **9/9** | `v091-real-package-desktop.json`; 392 MB project, edited layer/undo, native save, schema v5 |
| Desktop large-project validation | **10/10** | `v091-large-project-desktop.json`; 3203x2212 15-layer 561,119,721 B fixture, save/reopen/identical exact-front export |
| Browser E2E | **164/164** | `E2E v0.6 PASSED: 164/164 checks` against final built `dist` via `vite preview`; output/evidence under ignored `tests/e2e-output/v091-e2e-evidence/` |
| Corpus guardrails regeneration | **11/15 flagged**, byte-identical baseline output | `v091-quality-guardrails.json` equals `v090-quality-guardrails.json`; no model/prompt/class suppression changed |
| Evidence sanitization scan | **0 issues** | 34 committed v091 evidence/doc files checked for private absolute paths and session tokens |
| Historical evidence preservation | PASS | No changes to `v06*`, `v061*`, `v080*`, `v081*`, `v090*` evidence |
| Pre-existing untracked user files | Preserved, never staged | Five user briefs/screenshots remain untracked/unmodified |

Commands executed for the final sequence are the repository scripts referenced in `README.md` and `docs/evidence/v091-README.md`; artifact binaries, downloaded weights, generated outputs and dev test certificate are not committed.

## Independent review gate

Six read-only reviews (installer/WebView2/signing, native transport, persistence, model manager, reconstruction quality, compatibility claims) are dispositioned in `v091-independent-reviews.md`. No unresolved Critical/High findings remain; High and reliability/security-relevant Medium findings were fixed and affected suites rerun. Deferred/Medium limits are explicitly listed there and below.

## Candidate artifacts (ignored build outputs, not committed)

| Artifact | Bytes | SHA-256 | Status |
|---|---:|---|---|
| `dist/installer/FabPoser-Setup-0.9.1-x64.exe` (online WebView2) | 64,072,778 | `f49433501ff848ac277caf60f813e92e727680d5398a56705843f61d3d60d185` | Unsigned explicit development build; `productionReady:false` |
| `dist/installer/FabPoser-Setup-0.9.1-offline-x64.exe` (offline WebView2) | 357,301,596 | `65ccd554b23e4753b69263e5aa6854da9322946523f2bfd35c56fb9f86d72ffe` | Unsigned explicit development build; `productionReady:false` |
| `dist/installer/FabPoser-Setup-0.9.1-signing-test-x64.exe` | 64,097,760 | `1869648603aaf84de46e72c17d52fac31b13de3535c0475c5c1b2deb2dc69625` | Dev-only ephemeral self-signed signing test; not production signing |

## Pending / not claimed external gates

- **Production Authenticode signing / publisher identity / SmartScreen reputation:** PENDING — no production credentials; final candidate installers are unsigned development output.
- **Disposable clean-VM / Windows 11 / missing-WebView2-runtime execution:** PENDING — no disposable VM/Sandbox/admin environment; shared WebView2 runtime not removed. Host lifecycle 16/16 online/offline is not a clean-VM pass.
- **Second authorized PC / production remote host / live certificate rotation:** PENDING — only single-host controlled-certificate/loopback suites ran.
- **Independent human artist panel:** PENDING — fresh v091 blind package and blank 3-reviewer form ready; no reviewers or scores fabricated.
- **NVIDIA/CUDA/Linux/Docker/BF16 and vendor-certified GPU claims:** PENDING/not tested; AMD RX 6700 XT Windows 10 ROCm route remains capability-validated-community.
- **Literal constrained-VHD disk-full and electrical power-loss:** PENDING — only process-kill, locked-destination, simulated `ERROR_DISK_FULL`, and repeated-failure recovery were executed.
- **Deferred product/Medium limits:** unsaved-work autosave/close dirty guard and browser download-save semantics remain beyond v0.9.1 scope; native TLS concurrent-response memory accounting and Windows ACL enforcement remain hardening items; online/offline builds share a sequential local stage snapshot.
- **FigCraft `.figcraft` source:** not modified because configured automation root excludes repository path; human-readable handoff docs updated.
- **No v1.0 production tag:** intentionally not created while the above gates remain pending.

## Publication sequence

After final verification, all v0.9.1 source/docs/evidence changes were committed on `feat/v0.9.1-release-candidate-qualification` from base `855d163260c8dedef1c42df0f98d6de6c7cf5d9e`, fast-forwarded into `main`, pushed normally to `origin/main`, and remote HEAD verified; exact commit IDs are in git history and the final completion report. Five pre-existing untracked user files were never staged; historical evidence was not rewritten.
