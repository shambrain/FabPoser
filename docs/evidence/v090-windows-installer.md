# v0.9.0 Windows Desktop Installer and Lifecycle

**Build metadata:** `v090-installer-build.json`  
**Lifecycle evidence:** `v090-installer-lifecycle.json` — **16/16 checks passed**  
**Artifact (ignored build output):** `dist/installer/FabPoser-Setup-0.9.0-x64.exe` (64,082,679 bytes, SHA-256 `c07a4154a706131bcd1f72fe6d280cad134ba5b4a167fe335573f1b23b42acbf`, unsigned).  
**Clean-machine status:** **PENDING** — no disposable Windows Sandbox/Hyper-V/VM access or admin privileges were available on this host. Host lifecycle testing is not claimed as clean-machine validation.

## Technology evaluation and decision

| Option | Assessment for FabPoser |
|---|---|
| WiX Toolset | Capable but requires authoring MSI components/registry/shortcuts/upgrade rules and bootstrapper chain; high implementation complexity for a single-app WPF desktop release. |
| MSIX | Strong container/update model but adds package identity constraints, signing requirements, file-association/virtualization complexity and a separate App Installer path; unnecessary framework change for v0.9. |
| Velopack | Useful auto-update wrapper but introduces another update service/packaging layer and doesn't itself solve WebView2 prerequisite/per-user registry associations without custom packaging. |
| Framework-dependent .NET | Smaller app payload but requires .NET 10 Runtime installation and version checks on every target PC. |
| **Self-contained .NET 10 win-x64 + Inno Setup 6.7.3** | **Chosen.** No .NET runtime prerequisite, real per-user MSI-free setup/uninstaller, native WebView2 registry check + official bootstrapper execution, file associations, shortcuts, upgrade via stable AppId, simple measured scripting. Keeps WPF/WebView2 architecture unchanged. |

## Installer behavior

- Per-user install to `%LOCALAPPDATA%\Programs\FabPoser` by default; `PrivilegesRequired=lowest`; no admin/UAC required.
- Self-contained .NET 10 win-x64 publish of `FabPoser.Desktop.exe` + WebView2 assemblies + built `dist` (excluding `models/` and nested installer artifacts). No model weights or original artwork bundled.
- Detects WebView2 Evergreen Runtime via documented `pv` registry locations (HKCU/HKLM WOW6432Node/32-bit). If missing, extracts the bundled official Microsoft Edge WebView2 Evergreen Bootstrapper from the installer with `ExtractTemporaryFile` (`dontcopy` file flag) during `PrepareToInstall` and runs it with `/silent /install`; otherwise shows an actionable prerequisite message. This fixes the independent-review finding where `PrepareToInstall` ran before normal `[Files]` extraction. **Actual missing-runtime execution is not exercised on this host** because WebView2 159.0.4402.72 is installed; clean-VM test remains pending.
- Bootstrapper source URL `https://go.microsoft.com/fwlink/p/?LinkId=2124703`, pinned SHA-256 `8d44f412d5e751fa5b8c894c4454897f575a9be2872d6a50a50df41bf9639309`, Authenticode signer checked as Microsoft Corporation. Build evidence records cached-vs-downloaded state, final resolved URL when downloaded, retrieval timestamp note, SHA-256 and signer/status. Current cached file verified signer `CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US` and status `Valid`.
- Per-user `.fposer` and `.fabposer` associations (`FabPoser.Project`), open command `"<install>\FabPoser.Desktop.exe" --packaged --project-file="%1"`, RegisteredApplications/Capabilities entry, default/project icon.
- Start Menu shortcut task (default) and optional Desktop shortcut task; uninstaller shortcut.
- Stable AppId for in-place upgrades; prior app directory/tasks reused.
- User data and model cache stay under `%LOCALAPPDATA%\FabPoser` (WebView2 profile, `Models/`, projects chosen by user) and are **not** in the installer file list or uninstall cleanup.
- Installs worker source/deploy templates under `{app}\worker\seethrough` (explicit staged Python files/pins/recipe; no tests, weights, certs or Python runtime auto-install).
- Ships full third-party license texts under `{app}\licenses` (onnxruntime-web, three, react, react-dom, scheduler, WebView2 SDK, .NET runtime license/third-party notices), captured See-through `LICENSE`/`NOTICE` files under `{app}\docs\third-party\see-through`, `v06-model-manifest.json`, `THIRD-PARTY-NOTICES.md` and `README.md`.
- All staged installer files (app/web/docs/licenses/worker) are scanned for model weights, `models/` directories, `.key/.pem/.p12/.pfx`, `installed.json` and `pairing.json` before Inno Setup compilation.
- Build enforces version consistency across `package.json`, `FabPoser.Desktop.csproj`, `APP_VERSION` and `--version`, passes `-p:Version` to publish, and rejects stale `dist/` with `--skip-build`.

## Observed host lifecycle (non-admin, 16/16)

1. Silent install of 0.8.9 installer-version fixture succeeds per-user; 311 installed files; zero model/weight files; no `web/models`.
2. Uninstall registry metadata reports version 0.8.9 and custom install location; per-user associations and exact quoted open command registered; Start Menu/Desktop shortcuts exist.
3. Installed app starts via installed `web/` content, shows v0.9.0 first-run setup, enters manual mode, imports a 512×512 image, opens layer workspace and saves a `FPOSBIN1` binary project to a path containing a space and non-ASCII `è`.
4. Launching installed app with `--project-file=<saved path>` (the registered association argument form) reopens the project; onboarding is not shown again and no implicit onboarding completion is persisted for association launch.
5. Silent in-place upgrade to 0.9.0 succeeds; uninstall version transitions 0.8.9→0.9.0; associations and shortcuts persist; user model-cache/project sentinels remain byte-identical.
6. Upgraded app launches with persisted first-run state.
7. Silent uninstall removes executable, `web/`, `worker/`, `licenses/`, `docs/`, uninstaller files, uninstall registry key, `.fposer`/`.fabposer` associations, `FabPoser.Project` ProgID, `FabPoser\Capabilities`, RegisteredApplications value and shortcuts while user project/model sentinels outside install dir remain byte-identical.

**Upgrade fixture caveat:** the 0.8.9 fixture installer uses the current verified payload with installer/registry version metadata 0.8.9; it validates Inno Setup upgrade mechanics/version transition, not migration from an older historical file layout.

## Pending / not claimed

- Disposable clean-machine installation/upgrade/uninstall and first-run on Windows 10 and Windows 11 clean VMs: **pending** (no VM/Windows Sandbox/Hyper-V access as non-admin).
- Real execution of WebView2 bootstrapper branch when runtime is missing: **not exercised** on this host; extraction/check order fixed and code-reviewed only.
- Code signing/Authenticode timestamp: **not signed** (no certificate); SmartScreen reputation not validated.
- Interrupted install/upgrade kill-at-random-point cleanup and literal disk-full installation: not performed in a VM.
- Automatic updates beyond in-place installer upgrade are not added (explicit future work).
