# v0.8.0 Independent Code Review and Dispositions

**Date:** 2026-12-21
**Reviewer:** independent read-only `fixer` subagent (separate session from implementation), scoped to `projectBinary.ts`, `NativeTlsTransport.cs`, `MainWindow.xaml.cs`, `ProjectFileWriter.cs`.
**Scope:** commits `aea5b6d` + `debeb41` on local `main`.

## Findings and resolutions

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | High | `ProjectFileWriter.WriteAtomicAsync` replaced the destination before the expected stream length was verified; a truncated upload could overwrite the previous project and still report an error claiming it was preserved. | **Fixed.** `WriteAtomicAsync`/`WriteAtomic` now take `expectedBytes` and reject a length mismatch inside the temp-file block before `Flush(true)`/`File.Move`; `MainWindow` passes the declared size (also cross-checked against `Content-Length`). New C# test: truncated stream preserves the previous file and removes the temp file (`v080-native-tls-validation.json`, 15/15). |
| 2 | High | Native TLS pending-request map had no pending-count or aggregate-buffer cap; cancel did not release pre-send bodies; `ChunkBase64`/`saveFile` base64 was decoded before size checks. | **Fixed.** Max 32 pending requests and 256 MiB aggregate buffered body bytes; cancel removes/disposes pre-send entries and releases reserved bytes; base64 string lengths are bounded before `Convert.FromBase64String` for both TLS chunks (512 KiB decoded) and legacy `saveFile` (256 MiB decoded). |
| 3 | High | `_pendingTls` was accessed from thread-pool `finally` without synchronization; duplicate `bodyEnd`/ID reuse could remove a newer request. | **Fixed.** All map/accounting mutations are under `_pendingTlsLock`; `BodyComplete`/`Sent` states reject duplicate chunk/body-end; removal only occurs when the stored entry is reference-equal to the completing request; error cleanup only removes pre-send entries. |
| 4 | High | `--tls-test-root=` was honored by the shipped host for any URL, allowing an influenced launch argument to substitute a trust root for remote endpoints. | **Fixed (defense in depth).** Custom test roots are now honored only when the target URI is loopback (`Uri.IsLoopback`), both in `MainWindow.LoadTlsTestRoots` and in `NativeTlsTransport.SendAsync`; remote compute endpoints always use OS chain/hostname validation even if launch arguments are influenced. Controlled-certificate tests run on loopback and remain 15/15 C# + 4/4 desktop bridge. |
| 5 | High | `parseProjectBlob` called `blob.text()` on legacy JSON without a size bound. | **Fixed.** Legacy JSON v1-v4 inputs are bounded to 512 MiB (`PROJECT_LEGACY_JSON_MAX_BYTES`) before any text decode; the real 392 MB v4 project remains within the bound. Unit test covers oversized legacy input rejected as `TOO_LARGE` without calling `text()`. |

## Additional hardening included in the same pass

- Binary container parsing now rejects referenced-but-missing assets and unreferenced asset payloads before reading any asset bytes into memory (`INVALID_ASSET` / `INVALID_MANIFEST`), with tests.
- `SocketsHttpHandler.UseProxy = false` for the native TLS transport so system proxy environment cannot redirect private-compute requests.
- Streaming save requires a valid declared `size` query parameter (1..`ProjectFileWriter.MaxBytes`) and rejects missing/invalid/truncated declarations.

## Residual limitations (not defects fixed here)

- Native project open still uses the WebView file input; only streaming save is a native intercepted endpoint.
- No literal OS disk-full or hard process-kill test during native save; mid-stream I/O failure and declared-length truncation are tested.
- No live paired remote compute server UI job over the native transport on this host; controlled-certificate C#/WebView2 tests and mock protocol tests are separate evidence.
- `--tls-test-root=` remains a CLI hook restricted to loopback; a test-only build configuration would be stricter but is not required for the loopback-restricted behavior.
