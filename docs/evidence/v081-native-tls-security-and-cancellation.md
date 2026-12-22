# v0.8.1 Native TLS Security Negatives and Cancellation Lifecycle

**Date:** 2026-12-21  
**Evidence:** `v081-native-tls-security-and-altered-download.json` (**15/15**), `v081-native-tls-cancellation.json` (**5/5**), plus C# `v080-native-tls-validation.json`/v0.8.1 rerun **15/15** and desktop WebView2 bridge rerun **4/4**.

## Security and altered-download negatives through actual native transport

Run through the built `FabPoser.Desktop.exe`/WebView2 bridge (actual `NativeTlsTransport` C# TLS stack) against controlled-certificate HTTPS servers and actual `server.py` (mock protocol mode where a successful job is needed for purge/revocation; not real inference):

- Wrong leaf pin → `certificate-mismatch` (`pin-mismatch`).
- Wrong-hostname certificate → `certificate-mismatch` (`hostname-mismatch`).
- Expired certificate → `certificate-mismatch` (`expired-or-not-yet-valid`).
- Untrusted issuer → `certificate-mismatch` (`untrusted-issuer`).
- Interrupted connection (server destroys socket) → clean `network-error`; transport remains usable for the next request.
- Pairing/authenticated job creation/purge through native TLS succeeds with complete private-compute header allowlist (the live test caught missing `X-FabPoser-Endpoint-Id/Job-Id/Request-Id/Timestamp`; fixed and re-verified).
- Stale job identifier after purge → 404 `job-not-found`.
- Revoked pairing session → subsequent authenticated preflight 401 `unauthenticated`.
- Altered download: mock protocol worker corrupts `layers/00-face.png` while leaving manifest SHA-256 unchanged; actual desktop UI rejects with "Downloaded rgba hash for layer face does not match the manifest", shows failure state, produces no review candidate, and purges the remote job directory.

## Cancellation lifecycle through actual desktop UI (real loopback servers)

- **During upload** (real-mode server with diagnostic upload throttling and a valid padded CC0 PNG): UI shows `uploading`, cancel click aborts native TLS request, UI shows `cancelled`, server cancel/delete requests recorded, remote job directory/temp files absent. Server was hardened to check job cancel during upload and to remove job directory after closing the in-flight upload temp file (fixing a Windows file-lock cleanup race found by this test).
- **During real inference** (actual server.py real mode + actual pinned upstream pipeline): cancel during `layerdiff` aborts wait, requests worker cancel/delete, terminates upstream process tree (0 orphaned `run_upstream_quantized.py` processes), cleans remote job directory, UI shows cancelled.
- **During result download** (mock protocol server with diagnostic download delay so the transfer window is deterministic): cancel after `GET /files/` starts aborts download, no review candidate is created, UI shows cancelled, remote job directory is removed.

## Session lifetime bug found by the first live real inference attempt

The first live real loopback job actually ran the real low-profile 1024/768 30-step inference to ~29.7 minutes, but the 30-minute session TTL expired while the UI was still polling events; the next event poll returned 401 and the UI failed even though the session was legitimate. Fixed: `SESSION_TTL_S = 2 hours`, matching the client's 120-minute maximum job wait window; updated server docstring/UI copy/docs. The full live real job was rerun after this fix (see `v081-live-loopback-native-tls.json`).

## Native worker preflight timeout bug found by the final live attempt

A fresh live attempt after the session-TTL fix failed before inference: the real worker preflight (`/v1/preflight`) completed its cold ROCm/torch probes in about 31 seconds, while the native TLS bridge still used its ordinary 30-second per-request timeout. The client aborted the response mid-write, the UI never displayed the preflight report, and both the server log (`SSLEOFError`) and request log recorded the failed exchange.

Fixed: `/v1/preflight` now passes an explicit 180-second native per-request timeout through `privateComputeRequest`; ordinary API requests remain at the 30-second default and the C# transport keeps its 300-second cap. The added regression test (`seeThroughTransport.test.ts`) asserts preflight requests reach the native bridge with `timeoutMs: 180000` while pairing/ordinary requests keep `30000`. The live workflow was then rerun against the rebuilt app and passed **18/18 checks** (12-layer real package, remote purge, binary save, and reopen); see `v081-live-loopback-native-tls.json` and `.md` for the final transcript and scope limits.

## Diagnostics added for tests (defaults inert)

- `server.py --request-log` writes metadata-only method/path/status lines (no headers/tokens); `--upload-delay-ms`, `--download-delay-ms`, and `--tamper-download-file` are test-only diagnostic flags with defaults 0/None.
- `worker.py run --retain-job-dir` retains job temp output for evidence; default behavior still cleans up.
