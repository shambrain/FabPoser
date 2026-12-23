# v0.9.1 Windows Installer, Signing Status and Host Lifecycle

**Build metadata:** `v091-installer-build.json` (online), `v091-installer-offline-build.json` (offline)  
**Signature audits:** `v091-release-verify.json`, `v091-release-verify-offline.json`  
**Lifecycle evidence:** `v091-installer-lifecycle.json` **16/16**, `v091-installer-offline-lifecycle.json` **16/16** (host, non-admin; not clean VM)

## Artifacts (ignored build output, not committed)

| Variant | Path | Bytes | SHA-256 | Signing status |
|---|---|---:|---|---|
| Online WebView2 | `dist/installer/FabPoser-Setup-0.9.1-x64.exe` | 64,072,778 | `f49433501ff848ac277caf60f813e92e727680d5398a56705843f61d3d60d185` | **Unsigned explicit development build** (`codeSigned:false`, `productionSigned:false`, `productionReady:false`) |
| Offline WebView2 | `dist/installer/FabPoser-Setup-0.9.1-offline-x64.exe` | 357,301,596 | `65ccd554b23e4753b69263e5aa6854da9322946523f2bfd35c56fb9f86d72ffe` | **Unsigned explicit development build** |
| 0.9.0 upgrade fixture | `dist/installer/FabPoser-Setup-0.9.0-x64.exe` | 64,068,656 | (current payload with 0.9.0 registry/installer metadata) | Unsigned test fixture |
| Dev-cert integration artifact | `dist/installer/FabPoser-Setup-0.9.1-signing-test-x64.exe` | per `v091-signing-integration.json` | per `v091-signing-integration.json` | **Development-only self-signed certificate test; removed from store after test; NOT production signing** |

Build rules:
- Version consistency enforced across `package.json` (0.9.1), `package-lock.json`, `FabPoser.Desktop.csproj` (`0.9.1`), `APP_VERSION` (`0.9.1`) and `--version`.
- Fail-closed signing: absent `FABPOSER_SIGN_MODE`, build exits; unsigned requires explicit `--unsigned-development` (or documented env flag). Production config via Artifact Signing (`dlib` + secret-free metadata) or cert-store; see `v091-signing.md`.
- Signing (when configured) occurs in `build-installer.mjs`: SignTool signs `FabPoser.Desktop.exe` and `.dll`; Inno Setup native `SignTool` directive signs installer, uninstaller and self-copies with `/fd SHA256 /tr <RFC3161> /td SHA256`; all artifacts re-verified after compile. Latest dev-cert integration passed 8/8 including installed `unins000.exe` signature verification; strict verification rejects untrusted dev certs, explicit `--development-certificate` accepts pinned signer with `productionReady:false`.
- `release:verify` requires build evidence binding (installer size/SHA-256/path, version, staged app file count/bytes, expected online/offline WebView2 filename/SHA-256/size, Microsoft signature/version) and audits all staged PE files; missing stage/evidence/WebView2 fails closed. Verified unsigned dev mode 248 files (3 our unsigned artifacts + 245 Microsoft runtime/WebView2 files) for both variants.
- WebView2 offline/online staging and Microsoft Authenticode/hash pins are on the build script; all staged installer sources (app, web, licenses, docs, worker, WebView2) scanned for weights/secrets/certs/model caches before compile.
- Installer `[Files]` lists `dontcopy noencryption` WebView2 installer before `app\*` so `PrepareToInstall` extraction does not force solid payload decompression first. WebView2 runtime detection uses documented HKCU/HKLM/WOW6432Node registry `pv` locations; silent `/silent /install` only when missing; FabPoser uninstall never removes the shared WebView2 Runtime.
- Per-user install to `%LOCALAPPDATA%\Programs\FabPoser`, no admin; `.fposer`/`.fabposer` per-user associations, exact command `"<app>" --packaged --project-file="%1"`, Start Menu/optional Desktop shortcuts, stable AppId upgrade, full uninstall cleanup of app/web/worker/licenses/docs/uninstaller/registry values/ProgID/capabilities/shortcuts; user model cache (`%LOCALAPPDATA%\FabPoser\Models`) and user project sentinel preserved.
- Shipped licenses (`licenses/`: onnxruntime-web, three, react, react-dom, scheduler, WebView2 SDK, .NET runtime license/third-party notices), captured See-through `LICENSE`/`NOTICE` texts, `v06-model-manifest.json`, worker source/deploy files, `THIRD-PARTY-NOTICES.md`, `README.md`.

## Observed host lifecycle (non-admin; both variants 16/16)

1. Silent per-user install of 0.9.0 upgrade fixture into isolated directory succeeds without elevation; 311 installed files; zero model/weight files; no `web/models`.
2. Uninstall registry metadata reports `DisplayVersion=0.9.0` and isolated install location; per-user associations and exact quoted open command registered; shortcuts exist.
3. Installed app starts from installed `web/` content, shows first-run setup v0.9.1, continues manual/CPU mode, imports 512×512 image, opens Layers, saves binary `FPOSBIN1` v5 project to path with space/non-ASCII.
4. Registered association command reopens saved project without showing onboarding again.
5. Silent upgrade 0.9.0→0.9.1 succeeds; `DisplayVersion=0.9.1`; associations, shortcuts and user model/project sentinels preserved byte-identically.
6. Upgraded app launches with persisted onboarding state.
7. Silent uninstall removes executable/web/worker/licenses/docs/uninstaller files (leftovers none), uninstall registry key, associations, ProgID, capabilities, RegisteredApplication and shortcuts; user model-cache/project sentinels outside install directory remain byte-identical.

## Pending / not claimed

- Disposable clean-machine/VM install on Windows 11 x64 (primary) and Windows 10 22H2 compatibility image: **PENDING** (no VM/Sandbox/Hyper-V/admin; see `v091-clean-machine-status.md`).
- Missing WebView2 Runtime branch execution (online bootstrapper download/install and offline standalone execution, per-user/per-machine runtime, interrupted bootstrapper rollback): **PENDING** (host runtime 159.0.4402.72 installed and shared; must not be removed here).
- Production Authenticode signing / publisher identity / SmartScreen reputation: **PENDING** (no production credentials; SmartScreen reputation builds over downloads and is not guaranteed on new releases; EV no longer bypasses).
- Literal constrained-VHD disk-full/electrical power-loss, second-machine production TLS, independent human artist panel, NVIDIA/Linux/CUDA/BF16: pending as documented in their evidence files.
- Windows 10 22H2 compatibility target is past standard support; consumer ESU ended 2026-10-13; no security-support claim.
