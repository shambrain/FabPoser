# v0.9.0 Native TLS Certificate Rotation and Controlled Trust Replacement

**Evidence:** `v090-native-tls-rotation.json` — **15/15 checks passed**  
**Scope:** actual built `FabPoser.Desktop.exe`/WebView2 + C# `NativeTlsTransport` + actual `worker/seethrough/server.py` in **mock protocol mode** with controlled test certificates on one host. Not production remote-host validation and not a second-machine test.

## Strategy

- The worker serves an optional advertised next leaf-certificate pin at **`GET /v1/trust/rotation`**, configured only by the operator with `--next-cert <replacement.pem>` (certificate only; the private key is never read or exposed by this endpoint).
- The endpoint is behind the normal authenticated session check (`_require_session`), so the next pin is delivered **only over the currently pinned, authenticated TLS session** and is subject to request-ID/timestamp replay rejection.
- The client (`PrivateComputeClient.prepareCertificateRotation()`) validates the 64-hex next pin and keeps it as a **pending** rotation value. Current trust and active session are unchanged until the user explicitly clicks **Adopt next pin for reconnect** in the Private Worker panel (`adoptPreparedCertificatePin()`). Interrupted preparation can be discarded with `clearPreparedCertificateRotation()` without changing trust.
- Explicit adoption updates only the local endpoint pin field and clears the session. The operator then restarts the worker with the replacement certificate/key using the same endpoint identity/pairing file; the user re-pairs with the prepared pin. A server certificate change without that authenticated preparation fails as `pin-mismatch`.
- Pairing tokens remain memory-only, sessions remain short-lived (`SESSION_TTL_S = 2 hours` default; configurable only for tests), revocation/deletion remain authenticated, and the C# transport retains chain/hostname/expiry/leaf-pin enforcement.

## Observed checks (mock protocol server + controlled CA)

1. Valid initial certificate pairs over native TLS and returns a session.
2. Unauthenticated rotation request → 401 `unauthenticated`.
3. Authenticated session returns matching current pin and operator next pin.
4. Replayed rotation request → 401 `replayed-request`.
5. Changed client pin → `certificate-mismatch` (`pin-mismatch`).
6. Interrupted rotation leaves old pin/session valid and next pin unchanged.
7. Wrong-hostname certificate → actionable `hostname-mismatch`.
8. Expired certificate → actionable `expired-or-not-yet-valid`.
9. Untrusted issuer → actionable certificate-validation error.
10. Server switched to replacement certificate: old pin fails `pin-mismatch`.
11. Replacement certificate pairs once its pin is trusted.
12. Old pin rejected after replacement.
13. Revoked pairing session rejects further rotation access (401).
14. Expired pairing session rejects rotation access (401).
15. Desktop WebView2 diagnostic/native bridge ran the whole matrix.

## Security-review hardening applied to the controlled-host suite

- The WebView2 native bridge now requires exact `https://fabposer.local` (or an explicitly allowed loopback dev origin) for web messages and intercepted save/launch requests; remote debugging requires `--test-diagnostics` in packaged mode (the lifecycle script passes it only for validation) and no longer uses wildcard origins.
- `/v1/health` no longer receives `Authorization` (pairing tokens are only sent to `/v1/pair`); authenticated endpoints still use the short-lived session token.
- Rotation preparation clears any stale pending pin, requires the server's `currentPinSha256` to equal the active endpoint pin before accepting `nextPinSha256`, and clears the prepared pin on pair/revoke/session expiry. The suite's rotation fixture was updated to include `currentPinSha256` matching the active pin.
- Cancellation threads an abort signal into event polling, cancels a remote job once with a 5-second dedicated timeout, and manifest/asset downloads use size-aware native timeouts (60 s / 180 s).
- Worker startup orphan purge only removes directories containing the `.fabposer-job` marker and matching job id; new `test_server_config.py` test verifies marked orphan removal and unmarked/non-matching directory preservation.
- POSIX worker TLS private keys with group/world permission bits are rejected by `create_ssl_context`; Windows ACL enforcement remains an operator/deployment check (documented; not claimed).
- Evidence no longer embeds test session tokens.

## Second-machine validation status

**Pending / not claimed.** Only one authorized Windows host was available; no second PC, LAN/public network, production CA, firewall/NAT traversal or live operator certificate rotation was tested. The portable worker package and exact second-machine steps are in `v090-remote-worker-deployment.md`.
