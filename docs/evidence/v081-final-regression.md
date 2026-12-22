# v0.8.1 Final Regression Report

**Date:** 2026-12-22  
**Branch:** `feat/v0.8.1-real-workflow-validation` (fast-forwarded to `main` and pushed to `origin/main`; implementation commit `676f7f0`)
**Base:** local `main` `8cb0811` (before v0.8.1 commits). Pre-existing untracked user files preserved byte-for-byte.

| Gate | Command | Result |
|---|---|---|
| Formatting | `npm run format:check` | PASS — all matched files formatted |
| Typecheck | `npm run typecheck` | PASS |
| Unit/component/real-data suite | `npm run test` | **28 files passed / 0 skipped; 217 tests passed / 0 skipped** (includes native preflight timeout regression and real-data binary tests auto-running because local ignored artifacts are present) |
| Web build | `npm run build` | PASS |
| Desktop build | `npm run desktop:build` | PASS — 0 warnings / 0 errors |
| Browser E2E | `npm run e2e` | **164/164** (includes new quality-review guardrail assertion in package review; preview server running) |
| Desktop synthetic/regression | `node scripts/desktop-v06-test.mjs` | **9/9** |
| Desktop real 392 MB legacy package | `node scripts/desktop-real-package-test.mjs` | **9/9** (load ~9.8 s; native chunked streaming save 294,155,522 B schema v5) |
| Desktop large project | `node scripts/desktop-large-project-test.mjs` | **10/10** (561 MB fixture; save 568,205,291 B in 7.7 s; close/relaunch/reopen; exact-front PNG byte-identical; all assets/scene verified) |
| Native writer recovery | `node scripts/project-writer-crash-test.mjs` | **10/10** (fault stages, truncated stream, child-process kill, active-save protection, age-guarded orphan cleanup) |
| Native TLS C# controlled-certificate suite | `node scripts/native-tls-integration.mjs` | **15/15** |
| Desktop WebView2 native TLS bridge | `node scripts/desktop-native-tls-test.mjs` | **4/4** |
| Native TLS security/altered-download suite | `node scripts/native-tls-security-suite.mjs` | **15/15** (final rerun after timeout fix; wrong pin/host, expired, untrusted, interrupted/recovery, pairing/purge, stale job, revoked pairing, altered download rejection + cleanup) |
| Native TLS cancellation suite | `node scripts/live-native-tls-cancel.mjs` | **5/5** (final rerun after timeout fix; upload, real inference, download cancellation; remote job/temp and process cleanup) |
| Live real loopback native-TLS workflow | `node scripts/live-native-tls-workflow.mjs` | **18/18** (built desktop/WebView2 + C# native TLS + real `server.py` real mode + pinned upstream 1024/768 NF4 30-step job `ui-mxyaespj-rfzr50`, 2,840.7 s, 12 layers, 2 raw PSDs, 24 hashes; remote purge; 74,662,766 B binary v5 save in 1,462 ms; reopen restored source + 12 derived layers/group; **not production remote-host validation**) |
| Legacy JSON boundary desktop | `node scripts/desktop-legacy-boundary-test.mjs` | **6/6** (real 392 MB open; valid 440 MiB near-limit open; 450 MiB rejected before decode) |
| Isolated Python worker/installer/PSD tests | isolated venv `python -m unittest discover -s worker/seethrough -p "test_*.py"` | **25 tests, OK, exit 0** |

## Final rerun scope after last product-code change

The native preflight timeout fix (`src/models/seeThroughTransport.ts` + `seeThroughClient.ts`) was the last product-code change. After it, `format:check`, `typecheck`, `test` (28 files / 217 tests), `build`, `desktop:build`, `e2e` (164/164), security suite (15/15), cancellation suite (5/5), and the live workflow (18/18) were rerun on 2026-12-22. Desktop synthetic/real-package/large-project/writer/native-TLS-C#/WebView2-bridge/legacy-boundary and isolated Python results above were recorded before that JS-only change; their C#/Python/product code was unchanged and their v081 evidence copies are retained. The E2E rerun regenerated tracked historical v06 evidence, which was restored from Git afterward; the retained `v081-regression-e2e.json` copy is from the earlier same 164/164 suite run, and the final rerun also passed 164/164. One intermediate live attempt failed at ~24 minutes due a host AMD display-driver reset (Windows System Display event 4101); the final retry passed 18/18.

## Skipped tests

- `npm run test` on this host: **0 skipped files/tests** (real-data binary tests ran because artifacts are present). On a clean checkout they skip with the documented data-dependent reason (`v081-skip-disposition.md`). No test was mocked to remove a skip.
- No skipped E2E or desktop checks.

## Historical evidence preservation

- All pre-existing `docs/evidence/v06*`, `v061*`, `v080*` tracked files were restored from Git after test reruns overwrote them; new v0.8.1 results are stored under `docs/evidence/v081-*` (including copies of final native-TLS/desktop/E2E regression outputs). Raw v0.7/v0.8 inference artifacts and per-run evaluation files were never overwritten.

## Honest limitations / hardware-unverified

- CUDA/Linux/Docker/BF16/clean-machine install not executed (no compatible host/tooling); static audit + external-host runbook only.
- Live native TLS workflow is loopback single-machine integration, not production remote-host validation; no live certificate rotation or second physical machine tested.
- No independent human artist panel; qualitative review is agent visual review.
- Literal OS disk-full and uncontrolled power loss not exercised (simulated/fault-injection + child-process kill instead).
- No model-level reconstruction quality fix was validated corpus-wide; review-only guardrails and user correction were implemented.
