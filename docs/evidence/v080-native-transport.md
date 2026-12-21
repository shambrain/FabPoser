# v0.8.0 Native WebView2 Secure-Worker Transport - Evidence

**Date:** 2026-12-21
**Status:** native TLS transport + WebView2 bridge implemented and tested with controlled local certificates; **live paired real compute server UI workflow is not claimed** (mock protocol worker only).
**Evidence:** `docs/evidence/v080-native-tls-validation.json` (14/14 actual C# transport/writer checks), `docs/evidence/v080-desktop-native-tls-validation.json` (4/4 through real WebView2 bridge).

## Architecture and trust boundary

- `desktop/FabPoser.Desktop/NativeTlsTransport.cs` owns HTTPS requests for private compute. Standard chain and hostname validation stay enabled; leaf certificate DER SHA-256 pin (matching existing protocol pin definition) is enforced inside `SslOptions.RemoteCertificateValidationCallback` with constant-time comparison. Production uses OS trust; the test harness/desktop test use an explicit `--tls-test-root=<ca.pem>` diagnostic flag (not set in normal operation) to trust the controlled test CA, and custom test roots are honored only for loopback URIs (remote endpoints always use OS trust).
- `SocketsHttpHandler` disables redirects, cookies, auto-decompression and caps headers/connections/timeouts; request body <= 128 MiB; response <= configured limit (hard max 32 MiB); headers allowlisted (`Authorization`, `Accept`, `Content-Type`, `X-FabPoser-Profile`, `X-FabPoser-After-Event`), CR/LF rejected. Secrets are not logged (only request id/status/error code).
- Pending native TLS requests are bounded (max 32 requests, 256 MiB aggregate buffered bodies, pre-decode base64 checks); cancel releases pre-send bodies; map access is lock-protected.
- WebView2 bridge: bounded chunked `chrome.webview` messages (`nativeTlsRequest`, `nativeTlsBodyChunk`, `nativeTlsBodyEnd`, `nativeTlsCancel`; 192 KiB base64 chunks; no giant single JSON message). `src/nativeHost.ts` `nativeTlsFetch` adapts the bridge to `Response`; `src/models/seeThroughTransport.ts` uses it automatically on the desktop host when no test fetch is injected, and `ReconstructionPanel` no longer blocks certificate pins on desktop. Browser fetch still refuses pins without a native verifier.
- **Certificate rotation strategy:** deploy the new leaf certificate signed by a trusted CA, then update the endpoint's configured pin and re-confirm pairing/consent; the old pin continues to reject the new cert and the new pin rejects the old cert. There is no TOFU/automatic pin replacement or fallback to unpinned connections. A compromised/untrusted issuer remains rejected because chain/hostname validation is independent of the pin.
- **Lifecycle:** upload/start/events/cancel/result/download/purge remain owned by the existing paired client; manifest/asset SHA-256 verification, bounded bodies, cancellation and cleanup are unchanged. Native transport errors map to `certificate-mismatch`/`cancelled`/`response-too-large`/`invalid-request`/`network-error`.

## Observed tests

1. **C# `NativeTlsTransport` + `ProjectFileWriter` against local Node HTTPS servers with generated CA/leaf/wrong-host/expired/untrusted certificates — 14/14 passed:**
   - accepts matching leaf pin + controlled chain; streams chunked POST body + allowlisted Authorization/profile headers;
   - rejects changed pin (`pin-mismatch`), wrong hostname, expired cert, untrusted issuer;
   - returns 401 without reading body; cancellation aborts in-flight request; timeout aborts; response-size cap enforced; redirects not followed; plain HTTP rejected;
   - atomic writer preserves previous file/removes temp on mid-stream failure, rejects declared-length truncation before replacement, and replaces only after full write.
2. **Actual WebView2 desktop bridge (`FabPoser.Desktop.exe` + CDP) against controlled HTTPS server — 4/4 passed:**
   - diagnostic port opens; bridge GET health succeeds with matching pin; changed pin rejected with `certificate-mismatch`; chunked POST body/auth header delivered.
3. **Not verified / blockers:** real paired compute server end-to-end UI job over the native transport (no real remote GPU host on this machine), certificate rotation live exercise, client-certificate/mTLS (protocol uses bearer pairing token), and real-model private compute. These are not claimed as live-validated.
