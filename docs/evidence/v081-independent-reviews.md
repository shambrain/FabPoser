# v0.8.1 Independent Read-Only Reviews and Dispositions

**Date:** 2026-12-21  
**Reviewers:** three independent read-only subagent sessions (separate from the implementing agent), scoped to (1) binary container/persistence/crash recovery, (2) native TLS/pairing/worker lifecycle/buffers/cleanup, (3) evaluation methodology/inference provenance/quality claims. Reviewers did not edit files.

## Findings and resolutions

### Review 1 — Persistence, binary container and recovery

| Severity | Finding | Disposition |
|---|---|---|
| High | Chunked-save path bypassed `CleanupOrphanedTemps`, so crash-orphaned partial files from >64 MiB saves were never reclaimed. | **Fixed.** First chunk now calls `ProjectFileWriter.CleanupOrphanedTemps(dir, ProjectFileWriter.AutoCleanupMinAge)` before creating its temp file; cleanup is age-guarded and lock-checked. |
| High | `CleanupOrphanedTemps` probe-close-delete could race a just-finalized temp between close and `File.Move`. | **Fixed.** Automatic cleanup paths use `AutoCleanupMinAge` (10 minutes, far longer than the finalize window) so recently closed/finalizing temps are never reclaimed; active writers remain protected by `FileShare.None`. Crash harness now verifies the age guard preserves young temps while explicit cleanup still removes them. |

### Review 2 — Native TLS, pairing, lifecycle, buffers and cleanup

| Severity | Finding | Disposition |
|---|---|---|
| High | Pending native TLS requests had no deadline/reaper and were not cleaned on close/navigation; failed `postMessage` did not cancel. | **Fixed.** Added 5 s `DispatcherTimer` reaper (pre-send entries expired after 60 s; sent entries after 15 min), `CleanupPendingTls` on window close and `NavigationStarting`, and `nativeTlsCancel` on JS post failure. |
| High | Job cleanup raced `unpair()` session revocation and could leak a running GPU job; pending cleanup entry could be overwritten; non-abort failures did not cancel before delete. | **Fixed.** `cleanupRemoteJob` now serializes cancel→delete with retries (30×200 ms; treats 404 as cleaned), endpoint/unmount effects await cleanup before `unpair`, start/connect refuse to proceed if cleanup remains pending, and catch paths cancel before cleanup. `integrate`/reject/import use same helper. |
| High | Worker cancellation/timeout only applied around child process; preflight/normalization/publish ignored cancel and overall timeout. | **Fixed.** `run_job` now enforces an overall deadline, checks cancel/timeout after validation, after preflight, after upstream inference, after normalization, and immediately before publishing; remaining timeout is passed to the child process. Cancellation before publish returns `cancelled` and never publishes a package. |
| High | Worker state lock held across file reads and socket writes; slow clients could stall lifecycle operations. | **Fixed.** Server handlers snapshot job status/result/events under lock and send outside; manifest/file reads happen outside the lock after validation; job finish/reaper/cancel cleanup runs outside the lock; rate-limit/create/upload/cancel error responses are sent after releasing the lock. |
| High | Native TLS buffered bytes undercounted geometric `MemoryStream` growth; `ToArray()` copied up to 128 MiB while holding the lock; response buffers had no aggregate cap. | **Fixed.** `nativeHost.ts` now sends exact `bodySize`; native host reserves declared size up front and pre-sizes the stream (dynamic fallback retained for direct bridge tests), performs `ToArray()` inside the worker task outside the lock, enforces a 64 MiB aggregate in-flight response cap, and releases accounting on cancel/error. |

### Review 3 — Evaluation methodology, provenance and quality claims

| Severity | Finding | Disposition |
|---|---|---|
| High | Candidate review composite included the original source layer beneath inferred layers, so guardrails could not fire and the "After" preview was not the evaluated AI-only composite. | **Fixed.** Both remote and local package review paths now build the review composite from imported AI layers only (source excluded), use it for the quality guardrails and the "After · AI-inferred composite" preview; `v081-quality-guardrails.json` matches that AI-only composite. |
| High | Qualitative review evidence was labeled `human review` in machine-readable results despite being performed by the implementing AI agent. | **Fixed.** Renamed to `v081-qualitative-visual-review.json`, key `qualitativeReview`, and explicit wording "agent visual review; no independent human panel available" in evaluator, results JSON and docs. |
| High | Offline guardrail analysis used different alpha thresholds than the TypeScript implementation, changing levels/warnings. | **Fixed.** Unified thresholds across TS, Python analysis and eval: foreground/alpha retention threshold 128; opaque-source drop = alpha < 250 (matching `0.98` evaluation threshold); near-empty = composite opaque fraction < 0.005; `sourceForegroundFraction > 0` guard added in Python. Both implementations now produce identical 11/15 flagged levels/warnings. |
| Medium | Evidence doc cited thin-structure recall 0.000 for opaque red-suit temple (no reference mask exists) and slightly misstated max inversion. | **Fixed.** Document now states mask-available minimum 0.00056 (angry), opaque `n/a`, and max pairwise inversion 0.132. |

## Residual limitations (not defects fixed here)

- Production remote-host/network native TLS validation and live certificate rotation remain unperformed; loopback integration is explicitly labeled as such.
- Literal OS disk-full and uncontrolled power-loss testing were not performed; simulated/fault-injection and child-process termination are documented.
- No independent human artist panel was available; qualitative review is agent visual review only.
- CUDA/Linux/Docker/BF16 execution remains hardware-unverified.

Final affected-suite reruns are recorded in `v081-final-regression.md`.
