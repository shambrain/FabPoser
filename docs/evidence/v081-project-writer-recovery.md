# v0.8.1 Native Project Writer Crash and Write-Failure Recovery

**Date:** 2026-12-21  
**Harness:** `desktop/FabPoser.Desktop.ProjectWriterTests` (dedicated C# harness compiling the actual `ProjectFileWriter.cs`), invoked by `scripts/project-writer-crash-test.mjs`.  
**Evidence:** `v081-project-writer-recovery.json` — **10/10 checks passed**.

## Writer hardening

- `ProjectFileWriter.WriteAtomicAsync/WriteAtomic` now accepts an optional `onStage` diagnostic hook for controlled fault injection (production calls pass null), verifies expected length inside the temp-file block before flush/move, flushes to disk and atomically replaces only after complete validation.
- `ProjectFileWriter.CleanupOrphanedTemps(directory)` identifies only strict `. <validname>.<32hex>.tmp` writer files, skips files locked with `FileShare.None` (active writers) and can optionally skip recent files; it never deletes valid projects or unrelated temp-looking files. Every save also performs best-effort cleanup in the destination folder; window close aborts/removes active upload state.

## Observed recovery checks

| Scenario | Result |
|---|---|
| Injected failure at temp creation | Previous destination byte-identical; no temp left. |
| Injected failure mid-stream after first chunk | Previous destination byte-identical; temp removed. |
| Failure at final length validation | Previous destination preserved; temp removed. |
| Failure at flush | Previous destination preserved; temp removed. |
| Failure at final replacement | Previous destination preserved; temp removed. |
| Mid-stream input stream read failure | Previous destination preserved; temp removed. |
| Truncated stream vs declared expected length | Rejected before replacement; previous destination preserved. |
| Orphan cleanup | Removed only the crashed-writer temp; valid `.fabposer` and unrelated `.other.tmp` untouched. |
| Child writer process terminated during active save (`Kill(entireProcessTree: true)`) | Previous valid destination remained byte-identical; exactly one orphan temp identified and cleaned; destination hash unchanged. |
| Cleanup called while another writer process actively writes | Active temp preserved, previous destination untouched; child later exited 0 with complete 1 MiB file and no temp. |

## Honest limits

- Disk-full was **simulated via injected `IOException` / failing stream** (including disk-full error mapping in the WebView2 handler), not exercised on a literally full NTFS volume.
- Process termination was a controlled child-writer kill using the actual writer code, not an uncontrolled power loss/OS crash.
- Temporary files from older versions without the strict 32-hex upload id pattern are left untouched by design.
