# v0.9.1 Remote Private Compute / Second-Machine Status

**Status: PENDING external second authorized machine and production remote host.** All tests executed in v0.9.0/v0.9.1 remain single-host controlled-certificate/loopback integration; they are not second-PC validation.

## What is implemented and available for a second machine

- Portable worker package under `worker/seethrough/` with pinned upstream/model manifests, explicit manual `install_models.py`, deploy Dockerfile/compose/requirements and worker source; installer stages worker source/deploy templates under `{app}\worker\seethrough`. No weights/certs/tokens bundled.
- Native C# WebView2 TLS transport enforcing OS chain/hostname/expiry validation plus leaf certificate SHA-256 pin; bounded request/response; origin-bound WebView messaging and native resource endpoints; short-lived sessions, request replay/timestamp checks, cancellation, job cleanup.
- Authenticated certificate rotation: worker advertises next cert pin only over pinned authenticated `/v1/trust/rotation`; client requires `currentPinSha256` to match active endpoint pin, stores pending pin and only changes trust on explicit adoption; prepared pin cleared on pair/revoke/expiry; old pin rejected after replacement. Worker startup orphan purge now removes only marked `.fabposer-job` directories with matching IDs.
- Deployment runbook in `docs/evidence/v090-remote-worker-deployment.md` including pair/pin/preflight/consent/job/cancel/complete/hash/import/save/reopen/rotation/revoke/purge checklist and firewall instructions.

## Executed evidence (single host)

- `v090-native-tls-rotation.json` 15/15 controlled certificate suite (actual built desktop C# bridge + actual `server.py` mock protocol mode + controlled CA/leaf/replacement certs); re-run for v0.9.1 as `v091-native-tls-rotation.json` **15/15** (test session tokens redacted from stored evidence).
- Historical v0.8.1 live real loopback workflow **18/18** (`docs/evidence/v081-live-loopback-native-tls.json`) remains evidence of real inference over loopback, not second PC.
- `native-tls-security-suite.mjs` **15/15** re-run for v0.9.1 as `v091-native-tls-security-and-altered-download.json` (altered download rejected, cleanup, auth negatives).
- `live-native-tls-cancel.mjs` **5/5** re-run for v0.9.1 as `v091-native-tls-cancellation.json` (upload cancel, real inference cancel with orphan process cleanup, throttled mock result-download cancel; diagnostic download delay now throttles every chunk including first so small mock files have a deterministic cancellation window).

## Pending second-machine test items

- Actual second authorized PC deployment, unique worker hostname/cert chain, restricted LAN binding/firewall/NAT, production CA/identity.
- Remote pairing/pin out-of-band verification, real inference, cancel, artifact hash verification, import/save/reopen, rotation and old-pin rejection, revoke/purge, network latency/disconnect/retry/restart.
- No LAN scanning or invented IP addresses were used. No second PC was available in this session.
