# FabPoser v0.5.1 independent code review & resolution record (2026-12-19)

## Reviewer context

- An actual independent ownWork OpenChamber session was created and completed in a separate context:
  - session id `ses_d70d4d6bcffeDMtAEyVUGfMx9V`
  - title: **FabPoser v0.5.1 independent code review**
  - agent: `build`; model: `opencode-go/minimax-m3` (different model/context from the implementing session)
  - task: read-only review of `878acfb..HEAD` (`f7dabc5` plus follow-up docs commit `0b2b917`)
    with instructions not to modify files or commit.
- The reviewer returned an actual report: **0 Critical, 1 High, 4 Medium, 3 Low**.
- Verified sound by reviewer: compositor isolated group-opacity math (analytic values), ORA nested
  stack opacity/isolation + non-contiguous fallback, schema v4 hash + v1/v2/v3 migration, reducer
  undo/redo hierarchy+selection, hierarchy validation matrix, Krita/GIMP evidence hashes and
  validator PASS, GIMP caveats honestly disclosed. Reviewer left repo clean; probe files stayed in
  ignored `tests/e2e-output/`.
- Reviewer commands: `npm test` 156/156 PASS, `npm run typecheck` PASS, `npm run format:check` FAIL
  (High finding on then-committed `scripts/desktop-v051-test.mjs`).

## Findings and resolutions

| ID | Severity | Finding | Resolution / verification |
|---|---|---|---|
| H1 | High | `scripts/desktop-v051-test.mjs` failed `npm run format:check`; CI enforces this gate. | **Fixed.** Ran Prettier on all scripts/sources (`scripts/desktop-v051-test.mjs` and `scripts/e2e.mjs` reformatted); `npm run format:check` now passes. |
| M1 | Medium | `ungroup` (`layerHierarchy.ts`) omitted `subtreeHasLockedOrSource`, so a group containing locked/source-bearing descendants could be dissolved and relocated. | **Fixed.** `ungroup` now rejects groups whose subtree contains the source or locked items before any mutation. Added unit test `rejects ungrouping or dropping into groups containing locked or source subtrees`. |
| M2 | Medium | `reparent` into a destination group containing locked/source content was allowed, asymmetric with blocked move-out. | **Fixed.** Both `inside` and relative `before/after` destination parent checks reject a destination group whose subtree contains locked items or the immutable source; returns unchanged scene. Covered by the new unit test (inside source group, inside locked group, relative before source). |
| M3 | Medium | `LayersPanel.updateSelectedLayer` bypassed canonical lock checks and only checked the layer's own `locked` flag, allowing transform edits inside a locked ancestor group. | **Fixed.** Exported `hasLockedAncestorGroup`; `selectedLayerEffectiveLocked` and `selectedGroupEffectiveLocked` now disable transform/opacity/name/rename controls inside locked ancestors and `updateSelectedLayer` rejects edits with a clear toast. Added E2E check `Locked ancestor group disables child layer transform edits in the inspector`. |
| M4 | Medium | Seven mojibake `?` characters in committed markdown, including an unresolved note in `docs/evidence/v051-krita/README.md`. | **Fixed.** Replaced all corrupted arrows/times/dashes in README, roadmap, research, handoff, design README, and evidence docs with correct Unicode (`→`, `×`, `Δ`, `—`); replaced the unresolved recomposed-validator note with the measured PASS details (`maxΔ 2, meanΔ 0.0569, 0 pixels over tolerance 2`). Re-scanned all appended markdown for stray `?` (only legitimate English questions remain). |
| L1 | Low | "Move out of group" silently jumped nested children to the top of root. | **Fixed.** Added canonical `move-out` mutation that moves each selected node out exactly one level (to its parent group's parent; root only for depth-1 groups), preserving validation/locks and undo as one scene command. Toolbar/context menu now call it; added unit test for nested one-level move-out and root no-change. |
| L2 | Low | Group opacity slider was enabled under a locked ancestor group. | **Fixed.** Group inspector opacity/name/rename controls use `selectedGroupEffectiveLocked` (own lock or locked ancestor) and disable accordingly; canonical mutation also rejects with toast if somehow triggered. |
| L3 | Low | ORA nested `<stack>` indentation was inconsistent (opening/closing vs child indentation). | **Fixed.** `emitStack` now emits 4-space root children, +2 spaces per nesting level for opening and closing tags consistently (e.g. Group 1 at 4, Lighting FX at 6, layer at 8, closing tags aligned). Existing ORA tests and independent validator still pass; regenerated UI export SHA-256 is `ea370ab822e53f1136c72a28d4b97e310a55cd66c291259469667b667066626d` (layer content/pixels identical to the pre-cleanup GUI input snapshot `b3197fa4...`). |

## Re-verification after fixes (observed)

- `npm run format:check`: pass (all matched files formatted).
- `npm run typecheck`: pass.
- `npm test`: **20 files / 158/158 tests passed** (added canonical lock/ungroup/reparent/move-out tests).
- `npm run build`: pass.
- `npm run e2e`: **134/134 checks passed** (new locked-ancestor inspector check; existing 133 all pass,
  including Krita/GIMP-independent ORA validator path, schema v4 reopen, drag/drop undo, layout scaling).
  Evidence refreshed in `docs/evidence/v051-e2e-evidence.json`, `v051-ora-export-validation.json`;
  historical `v03/v04/v05` evidence untouched.
- `npm run desktop:build`: pass 0 warnings/0 errors.
- Actual desktop validation `scripts/desktop-v051-test.mjs`: **6/6 checks passed** on real WebView2
  host (complex nested tree reopen, multi-select group+undo, group opacity slider, camera lock/unlock
  tree round-trip, stereo modes + lock disabling stereo changes); evidence refreshed in
  `docs/evidence/v051-desktop-validation.json` and `v051-desktop-*.png`.
- Krita/GIMP evidence artifacts unchanged (GUI runs on the pre-indentation snapshot with identical
  pixel/stack semantics; consumed fixture hashes documented as validation-time snapshots, current
  regenerated hash documented alongside). Independent validator fixture suite and app export remain
  PASS/within tolerance 2.
- `git diff --stat`/status reviewed; no user artwork or ignored local files staged; historical evidence
  files unchanged.
