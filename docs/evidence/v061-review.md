# v0.6.1 Independent Review & Disposition

**Date:** 2026-12-20  
**Scope:** uncommitted v0.6.1 changes on `feat/v0.6.1-layer-editing` (base local `main` `3440439`)  
**Reviewers:** two independent read-only contexts:
1. **Licensing/provenance/honesty/scope review** (`explorer` context) — completed; findings and
   dispositions below.
2. **Code/security/correctness review** (`oracle` context) — pending/final disposition appended
   below when completed.

No reviewer modified repository files.

---

## 1. Licensing / provenance / honesty / scope review (0 Critical, 2 High, 4 Medium, 5 Low)

### Verified positive facts
- Pinned upstream requirement captures match recorded SHA-256 values; model repositories,
  revisions, file byte sizes/SHA-256 and full `l2d_sam_iter2` snapshot pins match the recorded
  model manifest; dry-run installer receipt matches 3 components / 45 files / 6,988,103,205 bytes.
- Preflight JSON (`available:false`, exit 3), E2E evidence (163/163), desktop validation (9/9),
  and isolated Python test counts (12 + 9 + 2 = 23) are consistent (after dispositions).
- Honest scoping: real inference/upstream PSD/real-artwork evaluation/GPU RAM+VRAM timing are
  explicitly marked blocked/not performed; mock fixture packages are labelled
  `fixture-mock-protocol-worker` / `fixtureOnly`; native certificate pin gap, unenforced mutual-TLS
  client certificate pin, per-layer raw-RGB painting gap, and group-transform absence are disclosed.
- No bundled weights, private artwork, test certificates/keys or real secrets are committed; test
  certificates are generated in OS temp dirs and removed. Untracked user briefs/reference image are
  untouched.
- FigCraft page 09 frames and exported PNGs exist; mandatory evidence files exist after creating
  this review artifact.

### Findings and dispositions

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| P1 | High | `docs/evidence/v061-review.md` (mandatory §12 evidence/Gate 8) did not exist while docs cited it. | **Fixed.** This review file created with actual findings, dispositions and pending code-review section. |
| P2 | High | `docs/EXECUTION-STATE.md` claimed v0.6.1 implementation was already committed/merged while changes were uncommitted and `main` was `3440439`. | **Fixed wording now; action completed before final report.** Wording changed to feature-branch commit after verification then fast-forward merge; actual verified commits/merge performed at end of this task (not pushed) and final report records SHAs. |
| P3 | Medium | Docker HEALTHCHECK probed plain `http://` while worker serves TLS only; container would always be unhealthy. | **Fixed.** Healthcheck now uses `https://127.0.0.1:8443/v1/health` with a loopback-only unverified TLS context (health endpoint is minimal/unauthenticated). Docker build/run remains unexecuted/blocked. |
| P4 | Medium | Private-transport evidence/docs said 6/6 tests after adding a 7th integration test (missing/manifest hash rejection). | **Fixed.** All docs/evidence updated to **7/7** and the extra verified behavior listed. |
| P5 | Medium | Captured upstream/model LICENSE/NOTICE files were committed with CRLF (byte sizes/hashes differed from LF raw pins) while docs claimed byte-verbatim LF. | **Fixed.** All 11 captures normalized to LF and `.gitattributes` marks `docs/third-party/see-through/*`, captured upstream requirement files and `model_pins.json` as `-text` so byte hashes match recorded pins (`c71d239d…` for 11,357-byte Apache-2.0 LICENSE; all model LICENSE/NOTICE hashes verified against `model_pins.json`). |
| P6 | Medium | Worker README still said `psd_normalizer.py` was never executed and only referenced pin 1.14.2, contradicting v0.6.1 PSD evidence. | **Fixed.** README now states exact pin 1.14.2 was unavailable from configured PyPI, controlled fixtures ran with isolated psd-tools 1.28.0, and real upstream PSD validation remains blocked. |
| P7 | Low | Compose/pairing docs implied client-certificate allowlist enforcement; `clientCertificateSha256` was parsed but not enforced. | **Fixed.** Compose comment now states mutual-TLS client-cert pin is not enforced; `server.py` now rejects `clientCertificateSha256` in pairing config with an explicit error instead of silently ignoring it; evidence lists mutual-TLS client-certificate enforcement as not implemented/verified. |
| P8 | Low | Native certificate pin verification requested by brief is only implemented in the Node test transport/adapter, not a WebView2 native bridge; UI refuses a configured pin. | **Disclosed limitation.** Kept explicitly as known limitation in README, handoff, evidence and state; not claimed as full desktop pin support. |
| P9 | Low | Product spec called `install_models.py` an "explicit license gate" although CLI has no ack flag. | **Fixed wording.** Spec now says operator-run installer used after the UI acknowledgment gate; CLI itself does not prompt. |
| P10 | Low | Desktop assembly version was `0.5.3` while package/app version is `0.6.1`. | **Fixed.** `desktop/FabPoser.Desktop/FabPoser.Desktop.csproj` `<Version>` bumped to `0.6.1`; desktop rebuilt. |
| P11 | Low | Dockerfile `# syntax=` directive was after comments (not a parser directive). | **Fixed.** Moved to line 1. |

### Residual external/requirement gaps (disclosed, not fabricated)
- Real See-through inference, real upstream PSD, real artwork evaluation and GPU performance
  remain blocked by lack of an authorized Linux/NVIDIA CUDA host and model weights.
- Pinned `psd-tools==1.14.2` was not available from this host's configured PyPI index.
- Native WebView2/desktop certificate-pin bridge and enforced mutual TLS client certificates are
  not implemented; Node TLS pin test hook and OS TLS validation path are implemented/disclosed.
- Docker image build/run, installer downloads, real worker preflight `available:true` and live
  UI-to-real-worker job flow were not possible on this Windows/AMD host.

---

## 2. Code / security / correctness review (0 Critical; 3 High; 11 Medium; 7 Low)

Two focused independent read-only code review contexts completed after a broader oracle review
was cancelled before returning findings:
- **Worker/transport/deployment security review** (`explorer` context).
- **Per-layer editing/history/persistence/PSD/UI review** (`explorer` context).

### High findings and dispositions

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| C1 | High | Worker profile/quantization preflight bypass: request `quantization` could differ from server `--profile`, verifying one weight set then loading another. | **Fixed.** `worker.run_job` and `server._create_job` now reject requests whose quantization does not match the configured profile; `isolated_argv`/preflight therefore use one consistent pinned weight set. |
| C2 | High | Undo/redo created history entries without preserving `bytes`, letting retained payloads escape `MAX_HISTORY_BYTES` after undo→redo. | **Fixed.** Both UNDO and REDO preserve `bytes: entry.bytes`; regression assertions added in `layerEditing.test.ts`. |
| C3 | High | Private-compute consent was bound only to endpoint fields, not source identity or job consumption; changing artwork could upload without fresh confirmation. | **Fixed.** Consent key includes endpoint fields + exact source SHA-256/dimensions; source change clears consent; checkbox snapshot uses that key; consent is consumed once the confirmed job starts. Re-verified E2E consent-reset checks. |
| C4 | High | Remote job cleanup could leak if endpoint fields changed/unmounted or a ready job was replaced; cleanup depended on mutable client/state and stale id. | **Fixed.** Captured `{client, jobId}` cleanup ref retained until successful DELETE; pending job is cancelled/deleted on endpoint change, unpair, panel unmount, reject/import, failure and before starting a new job; `cleanupPrivateJob` clears only after successful DELETE. |

### Medium findings and dispositions

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| C5 | Medium | Abandoned created/ready jobs never expired, terminal jobs leaked in memory, consuming concurrency slots. | **Fixed.** Reaper expires abandoned created/ready jobs after `--abandon-seconds` (default 900), cleans files, and drops terminal metadata after cleanup/retention; failed/cancelled/result metadata retained briefly (300 s) for polling then removed. |
| C6 | Medium | Concurrent uploads could unlink another upload's temp file. | **Fixed.** Each upload uses a unique `source.<random>.uploading` temp; only its own temp is cleaned; a losing concurrent upload never deletes an already-published source. |
| C7 | Medium | TLS handshake ran on accept thread with no timeouts/connection bound; stalled clients could block/DoS workers. | **Fixed.** Raw sockets are handed to worker threads; TLS handshake occurs in each worker thread with 10 s handshake timeout, 30 s request timeout, bounded connection semaphore (default 16, `--max-connections`). Verified with integration tests. |
| C8 | Medium | Pairing rate-limit failure count never reset after lockout window. | **Fixed.** Count resets once lockout window elapses. |
| C9 | Medium | Certificate pin verifier received only pin string, not target connection identity. | **Mitigated + disclosed.** Verifier now receives `{pinSha256, baseUrl, endpointId}` context; Node TLS test adapter pins/validates the real socket/hostname. Production WebView2 native bridge remains an explicit deferred limitation (UI refuses configured pin unless native hook exists). |
| C10 | Medium | Download/cleanup race could remove files during read. | **Fixed.** Manifest/file authorization and reads occur under state lock so reaper/DELETE cannot interleave mid-read. |
| C11 | Medium | Manual source-cutout edited-alpha hashes were not verified on project load; toast overclaimed verification. | **Fixed.** Layer asset refs for manual cutouts now own/hash the matte mask (source alpha remains covered by immutable source hash), and load verifies `originalAlpha`/`editedAlpha` for all layers. Added tampered manual-cutout test. |
| C12 | Medium | Layers-mode click hit-testing ignored layer transforms/group visibility/derived alpha. | **Fixed.** Click selection now checks `layerEffectivelyVisible`, inverse-transforms pointer into each layer's local space, checks local bounds and effective pixel×mask alpha. |
| C13 | Medium | LayerEditPanel showed success toasts after failed/locked restores/imports and created no-op restore history entries. | **Fixed.** Buffer/apply helpers return commit status; restores early-return when not edited; success toasts only after actual dispatch; no-op comparisons remain. |
| C14 | Medium | `cloneScene` deep-copied all pixel payloads on metadata edits; scene history byte accounting omitted raw buffers. | **Fixed.** Buffers are immutable-by-convention and shared in `cloneScene`; per-layer edits replace only affected layer buffers; `editCommandBytes` now counts `rawMask`/`rawLayerDepth`. All tests/E2E pass (no caller mutates shared buffers in place). |

### Low findings and dispositions

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| C15 | Low | Truncated downloads were treated as terminal `size-mismatch` instead of resumable; `--repair` redownloaded valid files. | **Fixed.** Short streams raise retryable `truncated-download`, keep `.part` for Range resume and retry; repair only forces mismatched rows. |
| C16 | Low | Timeout in `waitForResult` left remote job running. | **Fixed.** Timeout requests best-effort `cancelJob` before throwing. |
| C17 | Low | Pairing file mode not checked; pin path validation loose. | **Fixed.** Non-Windows pairing file must not be group/world readable (`0600`); pin paths reject empty/dot/colon/backslash segments in addition to containment checks. |
| C18 | Low | Null-body response fallback buffered before size check; detached-verifier race remains theoretically possible with custom verifier. | **Accepted/documented residual.** Standard Fetch responses stream and are capped; verifier contract now passes target context and browser/UI refuses pins without native binding. No standard fetch path was found where body is absent while large bytes are returned. |
| C19 | Low | LayerEditPanel still computes base buffers each render; PSD manifest group cycle check/group-opacity composite preview. | **Partially fixed/documented.** Python package validator now rejects group parent cycles; PSD composite preview remains a flat visible-layer preview (imported layers/groups authoritative; documented); buffer computation optimization deferred as non-blocking UI polish. |
| C20 | Low | `clientCertificateSha256` config was parsed but unenforced. | **Fixed.** Server now rejects the field with an explicit unsupported error instead of accepting an unimplemented enforcement claim. |

### Re-verification after review fixes
- `npm run format:check`, `npm run typecheck`, `npm run build`: pass.
- `npm test`: **25 files / 206 tests pass**.
- Isolated Python tests: **23/23 pass** (12 worker, 9 installer including pairing config validation, 2 controlled PSD).
- `npm run e2e`: **163/163 pass**.
- `npm run desktop:build`: 0 warnings/0 errors; real desktop script **9/9 pass**.
- Mock TLS transport integration test: **7/7 pass** after server handshake/timeout/cleanup changes.

### Residual review limitations
- Real inference, real upstream PSD, GPU performance and live UI-to-real-worker execution remain
  blocked by absence of a compatible authorized Linux/NVIDIA CUDA host/weights.
- Native WebView2 certificate-pin bridge and mutual TLS client certs are not implemented (explicitly
  disclosed; Node pin transport verified).
- No Critical findings remained unresolved; all High findings were resolved and re-verified.
