# FabPoser v0.9.2 — Seven Independent Read-Only Review Dispositions

**Date:** 2026-12-23  
**Scope:** v0.9.2 implementation on `feat/v0.9.2-data-safety-security-model-library` from `0c51589d1cabef064a1f3fc2f3847ec8f1cb2da7`.  
**Method:** seven independent read-only review passes (separate review agents/passes with fixed file scopes and no edits) against the final code/evidence, followed by fixes and re-verification. All Critical/High findings and security-affecting Medium findings were addressed; remaining deferred items are explicitly recorded with impact/mitigation.

## Pass 1 — Model Library UX, accessibility and lifecycle

| Finding | Severity | Disposition |
|---|---|---|
| First-run dialog declared `aria-modal` but did not move/trap focus or inert the background | High | **Fixed.** `FirstRunDialog` now focuses the primary action, traps Tab/Shift+Tab, has `tabIndex=-1`; App inert-layer logic covers first-run, recovery, unsaved and generic modal layers. Browser model-library/First-Run checks pass 15/15. |
| App inerting could make a native close-request unsaved dialog inert while the library was open | High | **Fixed.** App computes the top active modal layer and keeps only that layer active; native close-request closes the library before opening the unsaved dialog. Desktop close-guard checks pass 12/12. |
| Drag/drop still active behind the full-screen library | Medium | **Fixed.** `onDrop` returns while `modelLibraryOpen`; background is inert. |
| Library query/filter/detail state resets when the overlay is closed and reopened | Medium | **Deferred (UX-only).** Editor state, camera, selection, history, viewport and scroll are preserved as required; no data is lost. Recorded in deferred limitations. |
| Verify action from detail unexpectedly switched to Installed section | Medium | **Fixed.** Verification stays in the current section and renders the result in the detail/card. |
| Focus fallback target appeared wrong | Low | **Verified no defect.** `TitleBar` has `data-testid="open-model-library"`; LeftPanel's compact entry is `open-model-library-panel` and is not the only fallback. |
| Concurrent verification of multiple models used one `verifyingId` | Low/Medium | **Fixed.** Tracks a `Set<string>` of verifying ids; each button disables independently. |
| Delete alertdialog focus/Escape/background trapping | — | Verified working; plus header/body inert while confirmation open and opener focus restoration. |

## Pass 2 — Model registry, provenance and licence correctness

| Finding | Severity | Disposition |
|---|---|---|
| Excluded diffusion/research entries labelled `family: da2` and DA3 preprocessing as fact | Medium | **Fixed in library projection.** Excluded depth entries project as `research` with an explicit "Not applicable (excluded from the in-app runtime)" preprocessing text; UI family filter has a Research / excluded option. Registry baseline remains authoritative for historical fields. |
| Native catalog mirror omitted `role`/`externalPath` and did not assert `modelName`/`license`; actual DA3 weight licence was missing from native catalog | Medium/High (licence drift) | **Fixed.** Added `role`/`externalPath` to `model-catalog.json`; test now asserts modelName, full combined code/weights licence and complete file metadata; corrected DA3 catalog licence to include the weights licence. Registry test passes. |
| External-worker entries labelled Download size / Disk requirement / Pinned files though non-installable | Medium | **Fixed.** Worker entries now state weights are listed for manual external-worker provisioning and are never downloaded/bundled by FabPoser; no in-app download/preflight is implied. |
| Installed licence metadata fell back silently to registry weight licence, omitting code licence | Medium | **Fixed.** Only host-reported installed licence is labelled installed; otherwise explicit "host did not report" message with code/weight licences above. |
| Non-pinned research strings displayed as "Pinned revision" | Low/Medium | **Fixed.** Label is `Pinned revision` only for 40-hex immutable revisions; otherwise `Inspected revision / reference`. |
| `defaultInputSizeFor` fabricated 512/1024/504 for excluded/unknown models | Medium | **Fixed.** Returns 0 for non-integrated/unknown entries; integrated defaults retain Tiefling/DA3 behavior. Tests added. |
| Zero-memory fallback said "worker component" for depth models | Low | **Fixed.** Depth entries say "Not estimated for this model"; worker entries retain worker wording. |

## Pass 3 — Native path safety, model-cache integrity and ACLs

| Finding | Severity | Disposition |
|---|---|---|
| Win32 trailing dot/space path aliases could bypass lexical containment | High (security) | **Fixed.** `NormalizeFullPath` rejects any segment with trailing dots/spaces (e.g. `.. `) before containment checks; security tests expanded. |
| Reparse checks gated on `Exists`, missing dangling links | High (security) | **Fixed.** `NativePathSafety.IsReparsePoint` checks attributes plus `FileInfo`/`DirectoryInfo.LinkTarget` even when target is absent; used for root, segments, destinations, recovery/partial files, temp cleanup and ACL hardening. |
| `CleanupStalePartials` could race active partial appends | Medium/High (data integrity) | **Fixed.** Cleanup now holds `_mutationGate` and re-checks canonical/reparse safety; active download files are open/current-age guarded. |
| `CompleteModelAsync` accepted arbitrary metadata outside pinned catalog if called directly | Medium (defense in depth) | **Fixed.** Pinned completion validation enabled by default; test hook explicitly disabled only in the legacy tamper-fixture manager; new default-enforcement test added. Model cache suite 22/22. |
| ACL helper did not verify directory owner | Medium (security) | **Fixed.** `EnsurePrivateDirectory` rejects unexpected owners; `HasPrivateAcl` checks owner is current user/SYSTEM/Administrators alongside protected DACL/least-privilege ACEs. |
| Partial enumeration/temp cleanup could follow reparse links | Medium (security) | **Fixed.** `GetLibraryInfo`/sidecar helper and `CleanupOrphanedTemps` reject/skip reparse points; canonical root checks applied. |
| Recovery metadata could spoof name/time/bytes or misreport unsupported version | Medium | **Fixed.** Metadata accepted only when kind/schema/bytes match actual recovery file size and valid UTC timestamp; sanitized/bounded project name; unsupported schema version preserved for truthful warning. |

## Pass 4 — Download lifecycle, cancellation and concurrency

| Finding | Severity | Disposition |
|---|---|---|
| App React unmount never calls `downloadManager.dispose()` | Low/Medium | **Deferred.** App is the root page; window close/navigation disposes renderer/aborts via native cleanup. Avoiding a StrictMode-sensitive React cleanup preserves dev-mode behavior; documented. |
| Cancel is optimistic; immediate retry/delete can hit transient native `busy` | Medium | **Partially mitigated / deferred residual window.** Native cancel triggers cancellation immediately and cleanup happens in the download finally; live cancel/retry/restart/resume test passes 16/16; host returns actionable busy error if a retry races cleanup. Documented as narrow timing limitation. |
| Background download failures silent when library closed | Medium | **Fixed.** `handleInstallModel` now toasts errors from `errorsByModel` even when the library is unmounted; background indicator remains until active clears. |
| Library could report forged/stale partial sidecar as verified/resumable | Medium (integrity) | **Fixed.** `GetLibraryInfo` validates sidecar schema, pinned file identity/bytes/SHA, verified prefix length and recomputed prefix SHA-256 before `HasVerifiedSidecar=true`; forged sidecar test added (22/22). |
| Native one-active guard not continuous/global across model IDs | Low/Medium | **Accepted scope / deferred.** UI manager enforces one active globally; native guards per-model active/delete/complete + max 4 pending downloads; no data-loss or security escape found. Documented. |
| Post-install refresh callback failure misreported as install failure | Medium | **Fixed.** Refresh callback failure after committed installation is caught separately; new test confirms success/lastCompleted remain truthful. Unit suite 276 tests. |

## Pass 5 — Project persistence, autosave/recovery and data safety

| Finding | Severity | Disposition |
|---|---|---|
| Manual save could mark newer edits (made during async save) as saved | High (data safety) | **Fixed.** `projectContentUnchanged` compares all serialized content references/scalars captured at save start; if changed, destination snapshot is reported as saved but project stays dirty with warning; MARK_SAVED not applied. Unit test added. |
| Autosave could write stale snapshot over newer work based only on source hash | High (data safety) | **Fixed.** Autosave re-checks full content identity before writing recovery; stale build is skipped. |
| Native close guard trusted async fire-and-forget dirty IPC | High (data safety) | **Fixed.** Host now always cancels/delegates to renderer close-request; renderer is authoritative for dirty state and replies confirm/cancel; `setDocumentDirty` remains a diagnostic hint only. Desktop close-guard tests pass 12/12. |
| Discard cleared recovery before failed open/decode, losing snapshot | High (data safety) | **Fixed.** Replacement/import runs first and returns boolean success; on failure prompt stays with error and recovery preserved. Close-discard clears/awaits before close; new/open success clears after action. Browser data-safety and desktop data-safety checks pass. |
| Browser recovery hid schema mismatch/DB errors and cached rejected DB promise | Medium | **Fixed.** Rejected IndexedDB open promise resets; corrupt/unsupported records surface to prompt with explicit unsupported-version/empty-size loader errors; startup inspection errors toast visibly. |
| Recovery clear after save/new was optimistic/not awaited | Medium | **Fixed.** Manual save awaits recovery clear before returning; guard discard awaits clear before closing prompt; failures warn but never corrupt project files. |
| Recovery metadata/gaps (`clearRecovery` Ok when store null; metadata versions; bounds) | Medium | **Fixed.** Host fails closed when store missing; metadata version/bytes/timestamp bindings and size caps enforced; corrupt metadata is not trusted; snapshot still recovered through normal project parser. Auxiliary metadata write failure remains logged (not fatal) because project/recovery container is already committed. |

## Pass 6 — Native TLS aggregate memory accounting

| Finding | Severity | Disposition |
|---|---|---|
| Response budget reserved only bytes read; MemoryStream growth + `ToArray` exceeded reservation | High (resource bound) | **Fixed.** Reserves chunk buffer, actual capacity growth before allocation, final body copy, and 4/3+4096 base64/JSON marshalling overhead; returned reservation releases exactly once. |
| Unspecified-size request body capacity growth undercounted | Medium | **Fixed.** Host reserves predicted capacity growth before growing `MemoryStream`; declared exact body reserves upfront. |
| Sent requests were removed/reservation released on navigation/reap before worker finally finished | Medium/High (resource bound) | **Fixed.** Cleanup/reap cancel sent requests but leave ownership/reservation with worker until its finally; only unsent entries are removed/released immediately. |
| No test exercised `SendAsync` budget/release | Medium | **Fixed.** Security tests now run a real loopback TLS server with `NativeTlsTransport.SendAsync`: success reserves growth+encoding and releases to zero; oversized-under-budget rejects with zero leak. Security tests 15/15. |

## Pass 7 — Installer staging, manifest binding and release verification

| Finding | Severity | Disposition |
|---|---|---|
| Stage ID sanitization could collide variants/case on Windows | High (release isolation) | **Fixed.** Custom suffixes include raw-value SHA-256 hash and length cap; collision tests added; default online/offline ids remain deterministic. |
| Default evidence shared by both variants; pre-try failures left stale evidence/artifacts | Medium/High | **Fixed.** Default evidence is variant-specific (`v092-installer-build.json` vs `v092-installer-offline-build.json`); variant artifact/evidence/stage/build dirs are cleaned before build/config validation and in catch. Negative test 4/4 verifies cleanup/isolation. |
| Artifact rename before evidence rename/crash window | Medium | **Fixed/mitigated.** Evidence is atomically renamed first, then artifact as final commit point; caught failures remove both; crash leaves missing artifact rejected by release verify (literal power-loss remains pending). |
| Manifest validator accepted duplicate/unsorted/unvalidated expected entries and ignored schema version | High (binding) | **Fixed.** Validates schema version, unique sorted safe paths, integer bytes, 64-hex hashes, recomputed expected manifest hash, exact actual manifest; tests cover duplicate/order/schema/mismatch. |
| Release verifier trusted unvalidated evidence fields/overrides; dev-cert build could report productionReady; stage-dir override not contained/PE-scanned | High | **Fixed.** Validates evidence schema/kind/version, rejects mode mismatch, enforces manifest schema, constrains stage app/WebView2 dirs inside manifest stage root, requires build `productionSigned && signing.productionSigned && !developmentCertificateTest` for productionReady. |
| Unsigned installer record lookup missed temp artifact; signed path pointed to deleted temp path | Medium | **Fixed.** Installer record path normalized to final `dist/installer/<artifact>`; unsigned/signed records now included in evidence. |
| Poisoned cached WebView2 installer persisted after hash/size mismatch | Medium | **Fixed.** Cached file is removed on verification mismatch so next build redownloads/verifies cleanly. |

## Deferred / accepted limitations (documented, not hidden)

1. **Model Library filter/detail state resets on close** — editor state is fully preserved; reopening starts at the requested section. No user data risk.
2. **Root App unmount does not call manager.dispose** — native window close/navigation cancels outstanding model downloads; avoiding StrictMode-sensitive React disposal preserves dev runtime; process exit clears reservations.
3. **Narrow cancel→retry/delete native cleanup window** — host returns actionable `busy` if retry hits cleanup; no silent corruption, and live workflow passes 16/16.
4. **Native model active guard is per-model, while UI enforces global one-active** — direct IPC remains bounded by host pending/download caps and pinned catalog validation.
5. **Auxiliary recovery metadata write failure after recovery container commit** — logged, snapshot remains recoverable via normal parser; next autosave retries metadata.
6. **Installer crash between evidence and artifact publish** — evidence-first ordering prevents ambiguous artifacts; release verify rejects missing artifact; literal electrical power-loss not tested.
7. **External release gates remain pending** — production signing credentials, clean-VM/Windows 11/missing-WebView2, second-PC/production remote TLS, human artist panel, NVIDIA/CUDA/Linux/Docker/BF16, literal VHD disk-full/power-loss. No v1.0 production tag or unsupported claim was created.
