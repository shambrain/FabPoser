# FabPoser v0.10 — Independent Read-Only Review Dispositions

**Date:** 2026-12-24  
**Scope:** `feat/v0.10-animation-foundation` working-tree implementation from baseline `6f4716e62385e4977f8924811249254474626dcd`.  
**Method:** two separate independent read-only review passes (no edits) with fixed file scopes, code-traced reproductions and targeted Vitest runs; findings were then fixed via TDD or recorded as explicit prototype limitations where rendering scope was intentionally not implemented.

## Pass 1 — Scene graph, persistence, semantic extraction

Reviewer ran focused tests on `sceneGraph`, `persistence`, `semanticExtraction`, `projectRecovery` (4 files / 29 tests at review time) and inspected integration diffs, ADR-0004 and schema proposal.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Immutable reference node (`node:source`) was not enforced at the pure API boundary: rename/transform/pivot, duplicate, attach, rig creation and strict sanitize accepted mutations of reference role | Medium | **Fixed.** `replaceNode` rejects reference-role mutations; `duplicateNode`, `attachNode`, `detachNode` and `addRig` reject reference interactions; `sanitizeRigs` rejects rigs targeting a reference node; regression tests added in `sceneGraph.test.ts`. |
| 2 | Per-node/rig/clip provenance `sourceSha256` could differ from the immutable project source hash while passing strict bundle parse | Medium | **Fixed.** Expected source SHA-256 is threaded through `sanitizeNodes`, `sanitizeRigs`, `sanitizeClips` and `sanitizeProvenance` (from options or scene provenance) and enforced in strict mode; persistence tests cover tampered node provenance. |
| 3 | `reconstructBackground:false` returned an unmodified source copy, zeroed `unresolvedMask`, and false "bounded fill/manual repair" provenance for holes | Medium | **Fixed.** `leaveHolesUnrepaired` produces a transparent/unresolved hole mask, explicit unresolved count and `holes-unrepaired` method; scene builder provenance now states holes were left unrepaired because inpainting was disabled, with `needs-correction`; regression test added. |
| 4 | `deleteDerivedNode` left dangling rig `attachments` references and then failed sanitize | Low | **Fixed.** Deleting a node removes deleted node IDs from remaining rigs' `attachments`; regression test added. |
| 5 | Locked nodes were not protected by pure scene-graph mutation APIs | Low | **Fixed.** Transform/pivot/opacity/depth/rename/category, attach/detach and add/remove-rig checks reject locked nodes; reference mutations always rejected; tests added. UI already disabled locked controls. |
| 6 | Strict parse verified `sceneSha256` but silently dropped unknown scene fields instead of checking canonical round-trip symmetry | Low | **Fixed.** `parseAnimationFromContainer` compares canonical sanitized scene JSON with the hash-verified raw scene and rejects unsupported/missing/non-canonical fields; test added. |
| 7 | Bounded-but-heavy loops: bone cycle detection `bones.find` inside per-bone walks; occlusion analysis scanned full bbox per proposal pair | Low | **Fixed.** Bone cycle walk uses a `Map` of parent IDs; `analyzeOcclusion` caps proposals at 64 and enforces a 128,000,000-pixel overlap-scan budget with an actionable error; test added. |

Verified by reviewer: additive optional v5 `animation` manifest, missing key for legacy projects, source/scene/asset hash checks, referenced-asset closure, container parse/prune symmetry, `EditorState` carry-through/reset and `projectContentUnchanged` animation identity, explicit opt-in color key, alpha multiplication, bounded mask refinement, and normal bounded hole reconstruction behavior.

## Pass 2 — Rigs, motion evaluator, turntable, workspace UI and evidence

Reviewer ran targeted tests on `rigTemplates`, `evaluator`, `evaluator-recording`, `turntable`, `sceneGraph`, `persistence` (6 files / 29 tests at review time).

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `creature` template defaulted to `hybrid` mode, contradicting the documented "rigid cutout default; mesh opt-in" contract | High | **Fixed.** Creature default mode is `rigid-cutout`; test now asserts every template defaults to rigid cutout and produces no mesh. |
| 2 | Exported frame PNG was encoded from the interactive canvas, baking selection/pivot/rig overlays into the file | High | **Fixed.** Extracted `drawAnimationSceneToCanvas` + `renderAnimationFrameCanvas` in `renderScene.ts`; export renders scene content offscreen with no overlays. E2E decodes the exported PNG and asserts 0 overlay-colored pixels and 256×256 dimensions. |
| 3 | Evaluator supports bone/mesh/camera channels, but workspace/stage/export only render node transforms, visibility and opacity; rig overlays are debug-only | Medium | **Recorded limitation, not implemented in v0.10.** Rig templates, weights, constraints, bone/mesh/camera evaluation and persistence are data-validated/tested, but rendered skin deformation, bone/mesh key recording from the UI and camera-track rendering are explicitly deferred. Added `rig-render-limit-note` in the workspace rig panel and limitation statements in README, evidence README and design handoff. |
| 4 | Stale async import/open/turntable results could overwrite a newer workspace; busy controls allowed concurrent operations | Medium | **Fixed.** Async token increments invalidate stale import/open/save/capture completions; New/reset/clear cancel pending work; turntable capture uses an `AbortController`; import/open/depth/save/empty actions disable while busy; stale results are ignored. |
| 5 | Save cleared dirty even if edits occurred during async build/hash | Medium | **Fixed.** Save snapshots scene/project/assets identity; after build it downloads the snapshot and only clears dirty when identity is unchanged; otherwise it warns that newer edits remain unsaved. |
| 6 | `validateRig` accepted NaN/Infinity constraint bounds and socket/pin/joint coordinates | Medium | **Fixed.** Finite checks added for joints, sockets, pins and rotation/translation bounds; regression tests cover NaN/Infinity. |
| 7 | Turntable frame wait used unbounded `requestAnimationFrame`, hanging in hidden/backgrounded pages | Medium | **Fixed.** `waitForRenderedFrame` supports timeout (default 1500 ms) and abort signal; capture checks cancellation between views and uses the signal; tests cover timeout and abort. |
| 8 | StrictMode object-URL leak from render-phase `useMemo` creating turntable blob URLs | Medium | **Fixed.** Turntable URLs are created in a `useEffect` with state and revoked in cleanup; no side effects in `useMemo`. |
| 9 | Sub-threshold pointer drag mutated scene state without history or dirty flag | Medium | **Fixed.** `AnimationStage` ignores pointer moves below the 0.3-source-pixel threshold, so click/no-op movement does not mutate the scene, add history, or leave dirty inconsistent. |
| 10 | E2E assertions overstated Play liveliness and turntable image non-emptiness | Low | **Fixed/strengthened.** Play now waits for both `Pause` and an actual canvas pixel change, then asserts time advanced; turntable test decodes all 8 blob images and checks PNG signatures/dimensions/distinct URLs; frame export test decodes pixels and checks overlay colors; E2E still 43/43 checks. |
| 11 | Evidence docs referenced not-yet-created review/final-regression files | Low | **Fixed.** `v010-independent-reviews.md` (this file), `v010-final-regression.md`, `v010-artcraft-cli-handoff.{md,json}` and updated handoff links are present. |
| 12 | Canvas interaction was pointer-only/unfocusable | Low | **Partially fixed.** Stage canvas is `tabIndex=0`, `role=application` with arrow-key nudge (Shift = 10 px) and accessible label. Source preview sampling remains pointer-based, with equivalent numeric prompt fields and color input available by keyboard. |
| 13 | Exact-front download used `.png` filename for JPEG/WebP source MIME | Low | **Fixed.** Filename extension derives from source MIME (`.png`/`.jpg`/`.webp` fallback to source extension); button label changed to "Exact front source" while bytes remain immutable. |

## Re-verification after fixes

After all fixes: `npm run typecheck` passed; animation/state targeted tests passed **50/50** (8 files); full regression and E2E results are recorded in `docs/evidence/v010-final-regression.md`. No Critical findings and no unresolved High findings remain; the single deferred Medium is the explicit rendered-rig/camera limitation above, documented in UI and evidence.
