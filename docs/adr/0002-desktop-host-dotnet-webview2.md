# ADR-0002: Windows desktop host — .NET 10 WPF + WebView2 for the vertical slice

- **Status:** Accepted for the current vertical slice (revisit before installer/signing work)
- **Date:** 2026-12-15
- **Supersedes (partially):** ADR-0001 item 7 kept Tauri 2/Rust as a provisional default pending measurement.
- **Related:** docs/PRODUCT-SPEC.md §8, docs/MASTER-EXECUTION-DIRECTIVE.md §6, docs/EXECUTION-STATE.md

## Context

ADR-0001 named Tauri 2/Rust as the provisional desktop host and explicitly required a measured
comparison against a small .NET WinUI/WPF + WebView2 host before deep shell investment. The
vertical slice needed a launchable Windows shell, native save dialogs and scoped local file access
without delaying the Tiefling renderer.

## Measured environment and spikes

Observed in this workspace (2026-12-15):

| Item | Observation |
|---|---|
| Node / npm | Node v26.12.1, npm 11.20.0 |
| .NET SDK | 8.0.423, 10.0.201, 10.0.302, 11.0.100 installed; `dotnet --version` 11.0.100 |
| WebView2 Runtime | 158.0.4370.61 installed (Evergreen) |
| Chrome / Edge | Chrome 158.0.8127.108, Edge 158.0.4370.61 installed |
| Rust toolchain | `cargo` and `rustc` are **not on PATH**; no Rust toolchain was installed for this task |
| GPU / WebGPU | AMD Radeon RX 6700 XT via ANGLE D3D11; WebGPU adapter exposed to Chrome 158 headless (vendor amd, rdna-2) |

### .NET 10 WPF + WebView2 spike (measured)

- Location: `desktop/FabPoser.Desktop` (`net10.0-windows`, `UseWPF`, `Microsoft.Web.WebView2` 1.0.4402.50).
- Build: `dotnet build desktop/FabPoser.Desktop/FabPoser.Desktop.csproj -c Release` → **0 warnings, 0 errors**;
  first build 2.56 s, incremental 0.44 s. Output: 14 files, 2.3 MB total, host exe 159 KB (WebView2 loader DLLs included;
  runtime itself is Evergreen and shared).
- Launch (`docs/evidence/desktop-log.txt`): WebView2 runtime resolved to 158.0.4370.61; local build mapped to
  `https://fabposer.local/index.html` with `DenyCors` host resource access; navigation completed in ~2.0 s;
  DOM probe returned `ready: true, hostBridge: true, dropzone: true`.
- Screenshot of the real WebView2-hosted workspace captured via `CoreWebView2.CapturePreviewAsync`
  (`docs/evidence/desktop-app.png`). The capture shows DPI-scaled cropping in this remote 125% session; layout itself
  was verified at 1440×900 in browser E2E.
- Native save bridge: the page posted a `saveFile` web message (base64 PNG); the host decoded it, wrote a sibling temp
  file, flushed, moved atomically over the destination, replied `{ok:true,path}`, and logged `save-ok bytes=70`.
- Memory at idle after load (process tree): host 110 MB working set (61.5 MB private) + 6 WebView2 child processes,
  total 480.8 MB working set (shared runtime pages included).
- Debugging/profiling: standard .NET/WPF debugging works with the installed Visual Studio; WebView2 provides
  DevTools when `FABPOSER_DEVTOOLS=1` is set.

### Tauri 2 / Rust spike

Tauri 2 requires a Rust toolchain (`cargo`, `rustc`, MSVC build tools via rustup). Neither `cargo` nor `rustc`
is available on PATH in this environment, so a Tauri build/launch could not be measured without adding a new
toolchain. Per AGENTS.md, no tool-installation work was undertaken. Tauri is therefore **unmeasured here**, not
rejected on preference.

## Decision

Use the small **.NET 10 WPF + WebView2 host** (`desktop/FabPoser.Desktop`) as the desktop shell for the
vertical slice. Keep the frontend as a static Vite build (`dist/`) loaded from a scoped virtual host so the same
build runs in the host and in a normal browser. Keep `src/nativeHost.ts` behind a capability check so browser
usage and automated browser E2E remain first-class.

The host remains intentionally thin: window chrome, local-only navigation guard, WebView2 environment, scoped
`fabposer.local` mapping, native Save dialog + atomic temp-file replace for `saveFile`, and diagnostics flags
(`--log=`, `--screenshot=`, `--smoke-save-path=`, `--url=`, `--web-root=`). It exposes no shell execution and
only persists user-chosen files.

## Consequences

- The app launches and completes end-to-end workflows today with the already-installed toolchain.
- Tauri remains an option if a Rust toolchain is later provisioned; the frontend needs no changes because all
  native capability is behind `src/nativeHost.ts`.
- Future .NET/C# components (for example DirectML inference or native codecs) can live beside the host without a
  second stack. Native model inference is **not** implemented yet; ONNX Runtime Web remains the only inference path.
- Native Save dialog interaction itself is standard WPF; automated verification covered the web-message decode +
  atomic write path via `--smoke-save-path=` (dialog display is a manual QA step).
