# v0.9.1 Storage, Crash Recovery and Literal-Volume Status

**Evidence:** `v091-project-writer-recovery.json` — **13/13 checks passed**; historical `v090-persistence-stress.json`, `v090-persistence-benchmark.json`, `v090-quality-guardrails.json` preserved. **Literal constrained-volume exhaustion and electrical power-loss tests remain PENDING** because no disposable VHD/VM or administrator/filesystem-quota access is available; the development drive was not filled.

## Executed recovery checks (13/13)

1–5. Controlled writer stage failures at temp-create, mid-stream, length-validate, flush, replace preserve previous destination byte-identically and remove temp.
6. Mid-stream input read failure preserves previous project and removes temp.
7. Truncated stream vs declared expected length rejects before replacement.
8. Orphan temp cleanup removes only strict crashed-writer temp pattern; age guard preserves recent temps; unrelated temp-looking files and valid projects preserved.
9. Terminated writer child process during active save leaves previous project intact; orphan temp cleaned.
10. Cleanup does not delete an active writer's temp/valid destination; active writer completes atomically.
11. **Real destination replacement failure** (`File.Move` while destination held open with `FileShare.None`) preserves previous project and removes temp.
12. Simulated input-stream `ERROR_DISK_FULL` (`0x80070070`) fault preserves previous project; restarted writer process recovers atomically. This is input-stream fault injection, not literal volume exhaustion.
13. **Three consecutive failed saves (disk-full fault, declared-length mismatch, locked destination replacement) preserve the last completed project; the next save succeeds atomically with no remaining temps.**

Also executed earlier v0.9 stress/benchmark (737,047,368-byte 3694×2320 15-layer binary v5 reopen, scene graph + reopened-source flat composite hashes, writer/parser symmetry, PNG deflate bomb/dimension checks, chunked-upload lifecycle hardening) and v0.8.1 real 392 MB/568 MB desktop save/reopen; those artifacts remain valid and unchanged in v091.

## Literal volume exhaustion — exact prepared procedure (not executed)

Only run on an isolated disposable Windows VM with a separate non-system scratch VHD/VHDX attached (never C: development volume). Example elevated steps:
1. Create a small dynamic VHD (e.g. 256 MB) on a disposable test volume, attach/initialize/format NTFS, assign a drive letter (e.g. `T:`), verify `T:` has no user data.
2. Run the built FabPoser desktop with `--smoke-project-save-path=T:\full\project.fabposer` and a saved valid project on `T:`; save progressively larger projects/copy filler until the test volume reports free space below the next save size (or use a bounded quota), then attempt native save.
3. Verify the previous valid project SHA is unchanged, error code/message is actionable (`diskFull`/507), temp cleanup, app relaunch/recovery, and multiple consecutive failures followed by successful save after freeing space.
4. For power-loss: in a disposable VM only, hard power-off during controlled save stage; restart and verify last completed project + orphan temp cleanup/accurate unsaved-work reporting. Never claim electrical power-loss validation from process-kill or fault injection.
5. Record VM OS, VHD size, free-before, error, hashes and recovery screenshot/log under a new `v091-literal-volume-*` evidence file.

## Blocker evidence

- Session is standard user (`isAdmin=False`); `diskpart` VHD attach and Hyper-V/Windows Sandbox admin features unavailable (see `v091-clean-machine-status.md`). No existing disposable test VM accessible. Therefore literal constrained-volume and VM power-off gates stay explicitly **pending**, while all implementable fault/process-kill/consecutive-failure checks pass.
