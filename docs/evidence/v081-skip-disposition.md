# v0.8.1 Skipped-Test Disposition

**Date:** 2026-12-21

## Inspection result

- Unit suite (`vitest`): the only conditional skip is `src/state/projectBinary.real.test.ts` (2 tests inside the file).
- Previously it was gated behind `FABPOSER_REAL_BINARY_TEST === '1'`, so the full suite always reported the entire file as skipped even when local real artifacts existed.
- Cause: the two tests require large git-ignored local artifacts that are intentionally not committed:
  1. the real 392 MB legacy v4 project at `tests/e2e-output/real-inference/ui-validation/real-reconstruction-saved.fposer`;
  2. the normalized real red-suit package at `tests/e2e-output/real-inference/red-suit-512-s30/package/` and the local CC0 source `%TEMP%/opencode/artwork/Red_suit_anime_girl.png`.
- These are **data-dependent** real-artifact regression tests, not obsolete tests and not mocks. They were not removed or replaced.

## Change

`projectBinary.real.test.ts` now auto-detects whether those artifacts exist and runs the two tests when present; it skips only on a clean checkout without the artifacts (or if `FABPOSER_REAL_BINARY_TEST=0` is explicitly set). No test was converted to a mock.

## Final full-suite skip status on this host

Because the local artifacts are present on this host, the v0.8.1 full `npm test` run executes both real-data tests with **0 skipped files / 0 skipped tests** (see `v081-final-regression.md`). On a clean checkout without the ignored artifacts, the only remaining skip would be those two documented data-dependent tests.
