# v0.8.1 Real Loopback Native-TLS UI Workflow

**Date:** 2026-12-22  
**Machine-readable evidence:** `v081-live-loopback-native-tls.json` — **18/18 checks passed**  
**Scope:** Real single-host loopback integration on Windows 10 using the actual built `FabPoser.Desktop.exe`/WebView2 renderer, actual C# `NativeTlsTransport` certificate-chain/hostname/leaf-pin validation, and actual `worker/seethrough/server.py` in real mode driving the pinned See-through upstream pipeline. **This is not production remote-host, LAN/public-network, firewall, or certificate-rotation validation.**

## Run inputs

- **Artwork:** CC0 `File:Girl in sailor fuku publicdomainq.png` (Wikimedia Commons), 960×1169, 567,992 bytes, SHA-256 `683c3dcd6c5a3bd7de35e07fcdfd7ce40f3d4fedfb732346bcc12073554e0f45`; imported through the desktop image input and verified by the UI source hash.
- **Desktop:** built `desktop/FabPoser.Desktop/bin/Release/net10.0-windows/FabPoser.Desktop.exe` (v0.8.1), WebView2 159.0.4402.72; native host bridge present.
- **Worker server:** `server.py` v0.6.1 in `--mode real`, loopback HTTPS (`https://127.0.0.1:11921`), test CA trust root accepted only for loopback, leaf DER SHA-256 pin `e2f791bf56ebcc76ef49d8bef14df0e1fc59b762df8fdbc3bed855b02c0a5f5b` enforced in C#.
- **UI job profile:** `low` — NF4, 1024 px LayerDiff3D / 768 px depth, 30 steps, seed 42; backend reported as `private-compute`.
- **Pinned upstream:** `shitagaki-lab/see-through` revision `fc4440db7c076518e313f378e28b1504e9886a95` (clean checkout), LayerDiff3D revision `96f9311ff449dc86cfaba101ce4dfb4fd4958b80`, Marigold revision `e53b344b5aa5beec7c141bd5601decaaff0898c9`.
- **Hardware/runtime:** Windows 10 19045, AMD RX 6700 XT 12 GiB (gfx1031), isolated Python 3.12 environment with PyTorch ROCm 10.2; preflight reported the hardware/route as capability-validated-community with real GPU/NF4 probes passing.

## Observed workflow and 18/18 checks

1. Worker HTTPS server listening in real mode; desktop loaded with native host bridge; CC0 artwork imported through the UI and source SHA-256 matched.
2. Desktop paired with the real worker over native TLS (pairing response reported short-lived session, no mock mode); worker preflight returned the real AMD ROCm capability report; explicit per-job consent and native-TLS endpoint contract validated before any image was sent; no remote job directory existed before explicit start.
3. UI created isolated job `ui-mxyaespj-rfzr50`; real job completed in **2,840.7 s** (`elapsedMs=2840654`, 14 progress events): validate-source, load-layerdiff, layerdiff, load-marigold, depth, validate-outputs, ready-for-import, succeeded.
4. Worker normalized package verified before import: **12 semantic layers**, 2 raw PSD outputs (`source.psd`, `source_depth.psd`), package 2,149,484 bytes, manifest 6,083 bytes, manifest SHA-256 `9044c46d502c90a8b5e6d9444ebe1e1ec76f6dd202f0176888bf44c14ef1d007`, **24 asset hashes verified**. UI review showed verified real package (no fixture warning), all 12 layers, quality review with no retention warnings (authored-source-alpha diagnostic: foreground retained 98%, background contamination 0%).
5. Importing the reconstruction into the scene purged the remote job directory and temporary files; worker request log records authenticated `DELETE /v1/jobs/ui-mxyaespj-rfzr50 200`; layer tree showed immutable source + 12 AI-inferred derived layers in 1 reconstruction group.
6. Native chunked streaming save wrote a binary v5 `FPOSBIN1` project of **74,662,766 bytes** (manifest 26,910 bytes, 13 scene layers: source + 12 derived) in **1,462 ms**.
7. The saved project was reopened in the desktop app and restored source, 12 derived layers and the reconstruction group (the responsive desktop title bar hides `New` at this display scale, so the workflow reopens through the visible project-open input path; the path was verified against the actual saved artifact).

## Issues found and fixed during live acceptance

- **30-minute session TTL:** an earlier live real inference took ~29.7 minutes and the next poll hit 401 after the session expired. Fixed by setting `SESSION_TTL_S = 2 hours` to match the client's 120-minute maximum job wait window.
- **Native preflight timeout:** a cold real worker preflight took ~31 seconds while the native bridge's ordinary per-request timeout was 30 seconds, aborting the response. Fixed by passing an explicit **180-second** timeout for `/v1/preflight` only; ordinary requests keep the 30-second default and the C# transport caps requests at 300 seconds. Regression test asserts the native bridge receives `180000` for preflight and `30000` for pairing.
- **Harness reopen step:** the original script clicked `New` before reopening; the responsive title bar intentionally hides that button at the desktop's 125% scale. The script now reopens through `project-file-input`; the reopen path was first checked against the real saved 74.66 MB project before the final live rerun.
- **Host display-driver reset:** one intermediate live attempt failed inside upstream inference at ~24 minutes; Windows System event log recorded Display event 4101 (`amduw23g` stopped responding and successfully recovered) at the same second. The final attempt after the driver recovered completed the full 18/18 workflow.

## Honest limitations

- Single Windows 10 host loopback only; no production remote host, public/LAN network, separate machine, firewall/NAT traversal, or live certificate rotation was tested.
- The CC0 example is one artwork at one low-profile resolution; this is not a corpus-wide 1024/768 quality generalization.
- No independent human artist panel was used; quality observations elsewhere in v0.8.1 are agent visual review.

## Local ignored artifacts (outside Git)

Real raw outputs, certificates, and saved projects remain under ignored `tests/e2e-output/live-native-tls/` (including `worker-server.log`, `worker-request.log`, `desktop-live.log`, `stream-save-output.bin`, and `live-reconstructed.fabposer`); no weights, artwork originals, certificates, or large outputs are committed.
