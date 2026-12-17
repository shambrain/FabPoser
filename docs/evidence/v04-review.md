# FabPoser v0.4.0 review record (2026-12-17)

Independent subagent review was solicited twice through the configured agent tooling
(`oracle` broad review, then a targeted `explorer` review). Both subagent sessions remained
running without returning a result in this host environment and were cancelled so they could not
block the verification checkpoint. No findings were received from them. The concrete issues
below were found during the pre-commit self-review and fixed before the final verification run;
an independent reviewer should rerun the review on a host where subagents complete.

## Issues found and fixed during review

1. **High - stale scene composite in export closure (`src/App.tsx`)**: `handleExport` captured the
   first render's `sceneComposite` through a `useCallback` with `[toast]` dependencies, so exact-front
   PNG export after layer edits used the old source instead of the edited composite and disagreed
   with OpenRaster `mergedimage.png` (E2E observed 624,896 mismatched bytes). Fixed with
   `sceneCompositeRef.current`; E2E now reports 0 mismatched bytes.
2. **High - per-layer scene integrity gap (`src/state/editing.ts`, `src/state/project.ts`)**: v3
   hashed the top-level mask/working depth but not per-layer masks/transforms/groups inside the
   scene graph, and malformed layer masks were silently dropped. Added canonical `sceneSha256` for
   v3, strict project parsing (rejects malformed masks, invalid scene version, >256 layers or
   >128 groups), and tests for tampered transform/layer mask/missing scene hash/bad mask length.
3. **High - unbounded whole-image history payloads (`src/state/editorReducer.ts`)**: repeated 4K
   whole-image buffer operations could retain gigabytes in 60 history entries. Added per-entry byte
   accounting with a 192 MB payload budget in addition to the 60-entry cap, while strokes remain
   tiled 64 px before/after patches. Tests assert byte accounting and tiled patch sizes.
4. **Medium - mask overlay cache on mode switch (`src/components/EditorCanvas.tsx`)**: starting a
   stroke immediately after switching from Depth to Mask could update only the first dirty tile on a
   fresh overlay canvas. Fixed by detecting overlay kind/size mismatch and rebuilding the full mask
   overlay before dirty-rect live updates.
5. **Medium - background key lost mask softness (`src/components/MaskPanel.tsx`)**: keying replaced
   partially transparent mask pixels with opaque values; now multiplies the key matte with the
   current soft mask.
6. **Medium - worker init timeout did not recycle worker (`src/worker/depthClient.ts`)**: an init
   handshake timeout rejected the job but left the half-initialized worker installed. Now calls
   `restartWorker()` before rejecting; regression test verifies generation 2 on the next job.
   Also added a worker-side busy guard so two runs can never share a session concurrently.
7. **Medium - mode bar overflow at 150% / 1152 px (`src/styles.css`)**: compacted mode tabs/actions
   below 1280 px and removed keyboard-hint badges at narrow widths to keep controls in bounds.
8. **Medium - See-through boundary incomplete (`src/models/seeThrough.ts`)**: added local weight
   manifest SHA-256 verification, isolated no-shell/no-network job spec with bounded layers,
   progress phases and terminate-process cancellation, strict output validation (dimensions/layer
   cap/mask/confidence) and honest AI-inferred semantic-part import into the scene graph; preflight
   now requires a verified local weights manifest. No weights are bundled or downloaded.

## Checks rerun after fixes

- `npm run format:check`: pass.
- `npm run typecheck`: pass, 0 errors.
- `npm run test`: 16 files, 111/111 tests passed.
- `npm run build`: pass (Vite 8.4.3).
- `npm run e2e`: 65/65 checks passed, including ORA composite equality 0 bytes and schema v3
  save/tamper/reopen; 60 fps benchmark on AMD RX 6700 XT.
- `npm run desktop:build`: pass, 0 warnings, 0 errors; WebView2 host launched and wrote screenshot +
  atomic smoke save (`docs/evidence/v04-desktop-log.txt`).
- `git diff --check`: clean.
