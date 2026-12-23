# v0.9.1 Disposable Clean-Machine Qualification Status

**Status: PENDING — no disposable Windows environment could be executed in this session.** The host is the development machine, not a clean-machine test; host lifecycle evidence is recorded separately and is not substituted for clean-VM qualification.

## Environment availability checks performed (2026-12-22)

- Current host: Windows 10 Pro 22H2 build 19045, x64, standard user (`isAdmin=False`).
- `C:\Windows\System32\WindowsSandbox.exe` exists: **False** (Windows Sandbox unavailable).
- `Win32_OptionalFeature` states: `Containers-DisposableClientVM` (Windows Sandbox) = 2 (disabled), `VirtualMachinePlatform` = 2 (disabled), `Microsoft-Hyper-V-All`/`Microsoft-Hyper-V`/`Microsoft-Hyper-V-Hypervisor` = 1 (disabled/hypervisor present flag from host), `Containers-DisposableClientVM` not enabled. Enabling features requires administrator/elevation and reboot, which is outside non-destructive qualification scope.
- `Get-VM` failed with permission error (`You do not have the required permission...`); no existing authorized Hyper-V VM is accessible.
- No qemu/virtualbox CLI found; no existing `.vhdx` disposable test image under the repository/accessible roots.
- Host WebView2 Runtime is installed (159.0.4402.72) and shared by other applications; uninstalling it to simulate a clean machine is prohibited.

## What was actually executed instead (not clean-machine)

- `scripts/installer-lifecycle-test.mjs` host lifecycle **16/16** online variant and **16/16** offline variant: silent per-user 0.9.0 upgrade fixture install (non-admin), first-run/manual save, project file association relaunch, upgrade 0.9.0→0.9.1, uninstall, user model cache/user project sentinel preservation. Runtime already installed so prerequisite fallback execution not triggered. See `v091-installer-lifecycle.json`, `v091-installer-offline-lifecycle.json`.
- `scripts/signing-integration-test.mjs` dev-certificate signed installer/uninstaller integration **8/8**, including installed uninstaller signature check; see `v091-signing-integration.json`.
- Offline standalone installer built/verified; actual missing-runtime bootstrapper execution not possible here.

## Prepared clean-machine acceptance procedure (must be executed on disposable VM/image)

1. Start clean Windows 11 x64 (supported release) VM or Windows Sandbox/Windows 10 22H2 disposable test image with no FabPoser install, no `%LOCALAPPDATA%\FabPoser` user data/model cache, and no WebView2 Runtime where image permits. Record OS build, x64, admin/non-admin account, WebView2 registry absence.
2. Verify installer SHA-256 and Authenticode status; record publisher/chain/timestamp. In production-signed flow expect `npm run release:verify -- --installer <artifact>` to pass with `productionReady:true` (currently pending production credential).
3. Run installer as standard user (per-user install, no elevation). Confirm WebView2 prerequisite detection sees missing runtime, extracts bundled bootstrapper (online) or standalone installer (offline), runs `/silent /install`, and that runtime registry `pv` becomes present. Repeat online/offline variants separately; test interrupted bootstrapper and retry/rollback.
4. Launch FabPoser, complete first-run (manual/CPU path), import an original image, edit layers/mask/depth, save `.fabposer`, reopen, export PNG and OpenRaster, close and relaunch. Confirm no model weights were bundled or silently downloaded.
5. Install v0.9.0 published installer (or 0.9.0 fixture from current payload), create user project/model cache sentinel, upgrade to 0.9.1, verify project/cache bytes unchanged, associations/shortcuts updated, then uninstall and verify only install files/registry owned by FabPoser are removed; shared WebView2 Runtime remains installed and usable by another WebView2 app. Verify selected user-data retention settings.
6. Run `scripts/installer-lifecycle-test.mjs` equivalent on the VM and record output under a new evidence file; clean up VM snapshot. Until this is executed, clean-machine gate remains pending.

## Windows OS lifecycle note

Windows 10 22H2 Home/Pro standard support ended 2025-10-14 and consumer ESU ended 2026-10-13 (`https://learn.microsoft.com/en-us/lifecycle/products/windows-10-home-and-pro`). The Windows 10 host/22H2 compatibility target is not advertised as a security-supported current OS; paid/commercial ESU or LTSC status was not verified/assumed for this host. Primary release target remains a currently supported Windows 11 x64 release.
