# v0.9.1 WebView2 Deployment (Online Bootstrapper and Offline Standalone)

**Status:** both distribution paths are implemented and packaged. The host has WebView2 Runtime 159.0.4402.72 already installed; the missing-runtime execution branch and a clean-VM install remain **pending** because no disposable VM/Sandbox/admin access is available and uninstalling the shared runtime would affect other applications on this host. Current build evidence verified pre-cached Microsoft artifacts against the pinned hashes (`cachedBeforeBuild:true`, `resolvedUrl:null`); resolved URL/retrieval timestamp are recorded when a build performs a fresh fetch (as during the initial qualification download).

## Official artifacts verified

| Item | Online Evergreen Bootstrapper | Offline Evergreen Standalone Installer (x64) |
|---|---|---|
| Official link | `https://go.microsoft.com/fwlink/p/?LinkId=2124703` | `https://go.microsoft.com/fwlink/?LinkId=2124701` |
| Resolved download host | Microsoft `msedge.sf.dl.delivery.mp.microsoft.com` (recorded in evidence when fetched) | `https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/dce095bb-66f3-4fd6-b0f0-fe4592ee7bc4/MicrosoftEdgeWebView2RuntimeInstallerX64.exe` |
| File | `MicrosoftEdgeWebview2Setup.exe` | `MicrosoftEdgeWebView2RuntimeInstallerX64.exe` |
| Size | 2,001,120 bytes | 295,200,992 bytes |
| SHA-256 | `8d44f412d5e751fa5b8c894c4454897f575a9be2872d6a50a50df41bf9639309` | `3676000d661ef2532b384d985c4e508862f3f7c0426a9e7c66895c28d9f0c8ac` |
| Authenticode | Valid; Microsoft Corporation | Valid; Microsoft Corporation, thumbprint `1C74821BF8D0EC04326C05EAED18ADB3841B44F9` |
| Version | Evergreen bootstrapper (online downloader, ~2 MB) | File/Product version `1.3.329.19` (full offline runtime installer; not a renamed bootstrapper) |

Sources: Microsoft Learn WebView2 distribution docs (`https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution`) document the online bootstrapper (downloads matching runtime from Microsoft servers) and the standalone installer (installs Evergreen Runtime offline; silent command `MicrosoftEdgeWebView2RuntimeInstallerX64.exe /silent /install`, per-user when non-elevated or per-machine when elevated). Build script `scripts/build-installer.mjs` verifies byte size, SHA-256, file version (offline) and Microsoft Authenticode signer before staging; missing/mismatched artifacts fail the build.

## Packaging variants

- `node scripts/build-installer.mjs --webview2-mode online` (default): stages the ~2 MB bootstrapper and builds `FabPoser-Setup-0.9.1-x64.exe` (`v091-installer-build.json`).
- `node scripts/build-installer.mjs --webview2-mode offline`: stages the ~295 MB standalone installer and builds `FabPoser-Setup-0.9.1-offline-x64.exe` (`v091-installer-offline-build.json`). The offline installer is significantly larger because it contains the full runtime; it is a separate variant so normal downloads do not carry 295 MB unnecessarily.
- Inno Setup `[Files]` uses the build-selected `{#MyWebView2InstallerName}` with `Flags: dontcopy`; `PrepareToInstall` calls `ExtractTemporaryFile(...)` and runs the file with `/silent /install` only when neither HKCU nor HKLM WebView2 Runtime registry `pv` values are present (checked per Microsoft's documented locations, including WOW6432Node and 64-bit HKLM view). Existing runtime is detected and the runtime installer is **not** run.
- FabPoser's uninstaller only removes its own app files; it never invokes the WebView2 bootstrapper/uninstaller and never uninstalls the shared Evergreen Runtime. Runtime is shared by other WebView2 applications.

## Observed host results

- Both online and offline installers built with the pinned Microsoft artifacts; final observed artifacts: online `dist/installer/FabPoser-Setup-0.9.1-x64.exe` (64,072,778 bytes, SHA-256 `f49433501ff848ac277caf60f813e92e727680d5398a56705843f61d3d60d185`) and offline `dist/installer/FabPoser-Setup-0.9.1-offline-x64.exe` (357,301,596 bytes, SHA-256 `65ccd554b23e4753b69263e5aa6854da9322946523f2bfd35c56fb9f86d72ffe`); both explicitly unsigned development builds (`productionSigned:false`, `productionReady:false`) and verified by `release:verify` against build evidence (3 unsigned our artifacts + 245 Microsoft runtime/WebView2 files, 0 failures).
- Actual host installer lifecycle completed **16/16** for both the online variant (`v091-installer-lifecycle.json`) and offline variant (`v091-installer-offline-lifecycle.json`): per-user non-admin 0.9.0→0.9.1 install/upgrade/uninstall and data preservation. The host already has WebView2 Runtime 159.0.4402.72, so this does not execute the missing-runtime bootstrapper/standalone branch.
- Prerequisite detection registry currently resolves installed runtime `159.0.4402.72`; build evidence records the bootstrapper/standalone Authenticode signer check.

## Pending / not claimed

- Clean VM with no WebView2 Runtime: actual online bootstrapper download/install and actual offline standalone install, per-user vs per-machine, interrupted bootstrapper, rollback and shared-runtime uninstall protection remain **pending** (no disposable environment). Prepared reproducible steps are in `v091-clean-machine-status.md`.
- Clean install on Windows 11 x64: pending. Windows 10 22H2 is compatibility-only (past standard support; ESU state not assumed).
