# v0.9.0 Final Regression and Publication Evidence

**Date:** 2026-12-22  
**Branch:** `feat/v0.9.0-production-qualification` (from local `main` `6e04a89`; v0.9 commits not yet merged/pushed at time of writing this evidence file — final branch/push/tag state is recorded in the completion report/commit history).

## Executed verification on the final working tree

| Command / suite | Observed result |
|---|---|
| `npm run format:check` | PASS (all files match Prettier) |
| `npm run typecheck` | PASS (0 errors) |
| `npm run build` | PASS (Vite 8.4.3 production build) |
| `npm run test` (`FABPOSER_STRESS_REPORT=docs/evidence/v090-persistence-stress.json`) | **33 files / 243 tests passed, 0 failed/skipped** including 737 MB stress, real-migration opt-in fixture, rotation, catalog, PNG deflate-bomb, strict scene validation |
| `npm run e2e` against preview build | **E2E v0.6 PASSED: 164/164 checks** |
| `npm run desktop:build` | PASS (0 warnings, 0 errors) |
| `dotnet run --project desktop/FabPoser.Desktop.ProjectWriterTests -c Release -- --output docs/evidence/v090-project-writer-recovery.json` | **12/12 checks passed** (`v090-project-writer-recovery.json`) |
| `dotnet run --project desktop/FabPoser.Desktop.ModelCacheTests -c Release` | **11/11 checks passed** |
| Isolated Python `unittest discover -s worker/seethrough -p "test_*.py"` | **29 tests passed** (worker/protocol/ROCm compatibility/installer/deploy/PSD + rotation config/purge tests) |
| `node scripts/native-tls-rotation-suite.mjs` | **15/15 checks passed** (`v090-native-tls-rotation.json`, session tokens redacted) |
| `node scripts/desktop-v09-test.mjs` | **13/13 checks passed** (`v090-desktop-first-run.json`) |
| `node scripts/installer-lifecycle-test.mjs` | **16/16 checks passed** (`v090-installer-lifecycle.json`) |
| `node scripts/native-tls-security-suite.mjs` (run alone) | **15/15 checks passed** (historical v081 evidence file restored afterward; not overwritten in commits) |
| `node scripts/desktop-v06-test.mjs` | **9/9 checks passed** (historical v06 evidence files restored afterward) |
| `node scripts/build-installer.mjs --skip-build --evidence docs/evidence/v090-installer-build.json` | PASS; `FabPoser-Setup-0.9.0-x64.exe` 64,082,679 bytes SHA-256 `c07a4154a706131bcd1f72fe6d280cad134ba5b4a167fe335573f1b23b42acbf` (unsigned, ignored artifact); evidence sanitized |

Observed note: running `native-tls-security-suite.mjs` concurrently with another WebView2 test
caused its diagnostic port check to fail once (parallel WebView2 user-data contention); running
it alone passed 15/15. It is not a product failure but parallel desktop tests should be avoided.

## Independent review reruns

The five independent read-only reviews are recorded in `v090-independent-reviews.md`. All
Critical/High findings (writer/parser asymmetry, PNG deflate bomb/dimension check, missing
shipped licenses/See-through notices, WebView2 bootstrapper extraction ordering) were fixed and
the affected suites above rerun. Additional Medium hardening (origin binding, upload lifecycle,
model cache synchronization/catalog validation, rotation pin clearing, health auth omission,
chunked upload cleanup, non-chunked Content-Length order, worker purge marker, POSIX key mode)
was also implemented and covered by rerun suites.

## Historical evidence preserved

Tracked `v06*`, `v061*`, `v080*`, `v081*` evidence files overwritten as a side effect of running
regression scripts were restored with `git checkout --` before commit. The five pre-existing
untracked user files remain untouched and were not staged. Model weights, artwork originals,
certificates/keys and installer binaries remain ignored and were not committed.

## Explicitly NOT verified / pending

- Disposable clean-machine/VM Windows 10/11 install → upgrade → uninstall and missing-runtime
  WebView2 bootstrapper execution.
- Real second authorized PC / production remote-host native TLS, firewall/NAT, production CA
  and live production certificate rotation (single-host controlled-certificate suite only).
- Independent human artist panel qualitative review (blind package/form prepared; status pending).
- NVIDIA/Linux/CUDA 12.8/Docker/BF16 real execution (static audit/runbook only).
- Literal constrained-VHD disk-full and electrical power-loss validation (simulated
  input-stream `ERROR_DISK_FULL`, real locked-destination move failure, process-kill and
  restarted-writer recovery only).
- Code signing certificate/Authenticode timestamp and SmartScreen reputation.
- Full live multi-MB model download through the desktop Model Manager UI button (native
  resumable/hash/oversize/delete tested against loopback HTTP; desktop UI status/delete/manual
  workflow tested).
- `macOS`/Linux desktop installers (not a v0.9 target).
