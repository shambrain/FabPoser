# v0.9.1 Authenticode Signing Architecture and Integration Status

**Status:** signing architecture implemented and integration-tested with an ephemeral, non-production development certificate. **Production signing credentials were not available; the public release-candidate installer is unsigned development output and is explicitly labeled `productionReady:false`. No production signing is claimed.**

## Guidance followed

Microsoft's current guidance (`code-signing-options`, `smartscreen-reputation`) recommends Azure Artifact Signing (formerly Trusted Signing) for non-Store distribution, with OV certificates as an alternative and EV certificates no longer bypassing SmartScreen. SmartScreen reputation derives from both publisher identity and file hash and builds over downloads; a signature does **not** guarantee there will be no warning on a new release. Self-signed certificates are development/testing only. These caveats are documented in `README.md`, `v091-webview2-deployment.md` and the final report.

**Timestamp transport note:** Microsoft's documented SignTool timestamp endpoint is `http://timestamp.acs.microsoft.com`. Windows SDK 10.0.26100 SignTool 10.0.26100 rejects `https://timestamp.acs.microsoft.com` with "Invalid Timestamp URL" (verified directly). This exact Microsoft endpoint is therefore the sole permitted HTTP exception; the RFC 3161 timestamp token is signed by the authority and verified via the timestamp certificate, and every operator-overridden `FABPOSER_SIGN_TIMESTAMP_URL` must use HTTPS.

## Implemented architecture

- `scripts/lib/signing.mjs` validates signing configuration and is shared by `build-installer.mjs` and `release-verify.mjs`:
  - **`FABPOSER_SIGN_MODE=artifact-signing`**: uses an external Microsoft Artifact Signing dlib (`FABPOSER_ARTIFACT_SIGNING_DLIB`) and metadata JSON (`FABPOSER_ARTIFACT_SIGNING_METADATA`) containing only endpoint/account/profile (CorrelationId optional). Any extra/secret field (for example ClientSecret) is rejected. SignTool arguments use `/fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 /d FabPoser /dlib ... /dmdf ... <file>`. Authentication stays in the external Azure credential chain; no key material or credential is stored in the repository or configuration.
  - **`FABPOSER_SIGN_MODE=cert-store`**: uses a certificate placed in the Windows certificate store (`FABPOSER_SIGN_CERT_THUMBPRINT`, optional `FABPOSER_SIGN_STORE=CurrentUser|LocalMachine`, e.g. hardware token/HSM/provisioned CI certificate). SignTool arguments use `/fd SHA256 /tr http://timestamp.acs.microsoft.com /td SHA256 /d FabPoser /sha1 <thumbprint> [/sm] <file>`.
  - Both modes require `FABPOSER_SIGN_EXPECTED_SUBJECT` so verification pins the expected publisher identity.
  - **Fail-closed production:** with no signing mode, build and verify exit with an actionable error. `--unsigned-development` / `FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT=1` is required for an explicit unsigned developer build and cannot be combined with a signing mode.
  - No private key or password is accepted in metadata or printed to logs/evidence.
- `build-installer.mjs` signs our delivered executables (`FabPoser.Desktop.exe` and `FabPoser.Desktop.dll`) with SignTool before Inno Setup compilation, verifies them immediately, and configures Inno Setup's native `[Setup] SignTool` through a generated script directive so the installer, uninstaller and Inno temporary self-copies are signed using the same tool. The signed installer is re-inspected and its signer/status/timestamp recorded in build evidence. Microsoft .NET runtime/WebView2 binaries remain signed by Microsoft; third-party binaries are not re-signed.
- `scripts/lib/authenticode.mjs` + `authenticode-scan.ps1` batch-read Authenticode status, signer subject/thumbprint and RFC 3161 timestamp certificate.
- `npm run release:verify` (`scripts/release-verify.mjs`) inspects the final installer, every `.exe`/`.dll` in the staged publish payload and staged WebView2 installer files. Production mode requires:
  - our artifacts (installer, `FabPoser.Desktop.exe`, `FabPoser.Desktop.dll` in the staged publish payload): status `Valid`, exact expected publisher subject, expected cert thumbprint when configured, present timestamp (installed `unins*.exe` is additionally verified during the signing integration install test; release:verify itself inspects the installer and staged publish/WebView2 PE files);
  - all other PE files: status `Valid` and Microsoft Corporation publisher subject;
  - any failure or unsigned/unknown third-party PE fails closed (`exit 1`). Explicit `--development-certificate` and `--allow-unsigned-development` modes are labeled non-production (`productionReady:false`); without those flags, dev-signed or unsigned artifacts fail verification.

## Observed integration test (`v091-signing-integration.json`) — 8/8 checks

Executed with `node scripts/signing-integration-test.mjs` using an ephemeral self-signed development code-signing certificate created in `CurrentUser\My` and removed after the test:

1. Unsigned production build with no signing configuration failed closed (`Signing is required for production builds`).
2. Ephemeral development code-signing certificate created in `CurrentUser\My`.
3. SignTool signed `FabPoser.Desktop.exe` and `FabPoser.Desktop.dll`; Inno Setup SignTool signed `FabPoser-Setup-0.9.1-signing-test-x64.exe` with SHA-256 and a Microsoft RFC 3161 timestamp; build evidence recorded `productionSigned:false`.
4. Strict `release:verify` rejected the untrusted development certificate (fail-closed).
5. Explicit `--development-certificate` verification passed identity pinning and reported `certificateKind=development-test-only-untrusted-self-signed`, `productionReady:false`, 3 our artifacts + 245 Microsoft-signed runtime/WebView2 files.
6. Dev-signed installer completed per-user installation.
7. Installed `FabPoser.Desktop.exe`, `FabPoser.Desktop.dll` and Inno `unins000.exe` were all signed by the pinned development certificate with timestamps (proving Inno signed the uninstaller).
8. Dev-signed uninstaller removed installed payload and uninstall metadata; ephemeral certificate removed from the store (`ephemeralCertificateRemoved:true`).

The dev-signed test artifact is under ignored `dist/installer/` and is clearly labeled a development test, not a production build. Strict verification exits 1 with specific untrusted-signature failures (`failures=3`, `ok:false`, `productionReady:false`); installed files report `UnknownError` only because the ephemeral self-signed chain is untrusted, while subject/thumbprint/RFC3161 timestamp are verified. The test also checks artifact/build-evidence/stage binding and inline WebView2 pin/signature checks.

## Release-candidate artifact status

The unsigned development installer built for the release candidate and its `v091-installer-build.json` / `v091-release-verify.json` evidence are explicitly `codeSigned:false` / `productionReady:false`: online `FabPoser-Setup-0.9.1-x64.exe` 64,072,778 bytes SHA-256 `f49433501ff848ac277caf60f813e92e727680d5398a56705843f61d3d60d185`; offline `FabPoser-Setup-0.9.1-offline-x64.exe` 357,301,596 bytes SHA-256 `65ccd554b23e4753b69263e5aa6854da9322946523f2bfd35c56fb9f86d72ffe`. To produce a production-signed installer once credentials exist:

```powershell
# Configure external signer (no secrets in repository/config files):
# Artifact Signing:
$env:FABPOSER_SIGN_MODE='artifact-signing'
$env:FABPOSER_SIGN_EXPECTED_SUBJECT='CN=<verified publisher>, O=<organization>'
$env:FABPOSER_ARTIFACT_SIGNING_DLIB='C:\secure-tools\Azure.CodeSigning.Dlib.dll'
$env:FABPOSER_ARTIFACT_SIGNING_METADATA='C:\secure-tools\artifactsigning-metadata.json'
node scripts/build-installer.mjs --version 0.9.1 --skip-build --evidence docs/evidence/v091-installer-build.json
npm run release:verify -- --installer dist/installer/FabPoser-Setup-0.9.1-x64.exe --evidence docs/evidence/v091-release-verify.json

# Or store-provisioned certificate:
$env:FABPOSER_SIGN_MODE='cert-store'
$env:FABPOSER_SIGN_EXPECTED_SUBJECT='CN=<verified publisher>, O=<organization>'
$env:FABPOSER_SIGN_CERT_THUMBPRINT='<40-hex-thumbprint>'
$env:FABPOSER_SIGN_STORE='CurrentUser'
```

Public release gating: production signing remains **pending** until a real trusted signer is configured and `release:verify` reports `productionReady:true` with valid chains. SmartScreen reputation still builds over downloads and is not guaranteed on first release.
