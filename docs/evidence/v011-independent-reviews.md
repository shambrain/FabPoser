# FabPoser v0.11.0 — independent read-only review findings and dispositions

Two independent read-only review passes were run on the uncommitted v0.11 implementation (no file edits by reviewers):

- **Review A — skeletal math, renderer, persistence, security (`oracle`):** ran `npx vitest run src/animation` (80 tests passed). **No Critical or High findings.**
- **Review B — UI, recording, camera, export, coverage (`explorer`):** direct source/diff inspection. **No Critical; 2 High; 7 Medium; 4 Low.**

All High findings and all actionable Medium behavior findings were fixed and re-tested before merge. Remaining items are explicitly documented Medium/Low trade-offs, not described as fixed.

## High findings (Review B) — fixed

| # | Finding | Evidence / risk | Fix & verification |
|---|---|---|---|
| H1 | Export sequence had no synchronous guard/cancellation and could be started twice from one render; stale loops could keep downloading after project switch/unmount. | `handleExportFrameSequence` checked React state `exportSequenceBusy`, not a ref; no token; no cleanup on `resetWorkspace`/`clearWorkspace`/unmount; each frame rebuilt source/layer canvases. | Added `exportSequenceTokenRef` + `exportSequenceBusyRef`; synchronous guard before starting; token checks between frames and before each download/notify; `abortExportSequence()` called from `cancelPendingWork`/workspace reset/clear, extraction apply, remove-rig and unmount cleanup; hoisted reusable target canvas/source canvas/layer cache (`renderAnimationFrameCanvas` options). E2E now issues two synchronous clicks in one tick and asserts one sequence (45/45; frame count equals toast count). |
| H2 | RigEditorPanel showed success messages even when `onApply` rejected an edit; weight message self-cleared on mesh change; `Number('')` could become 0. | `onApply` returned void; `applyLimit`/`applyWeight` set optimistic success after throwing updater. | `applySceneChange` now returns `{ok:true} \| {ok:false,error}`; panel sets success only on ok, displays explicit rejection messages, validates empty numeric inputs, has `ik-target-message`, and no longer clears weight messages on unrelated mesh identity changes. E2E adds an invalid limit rejection check followed by valid apply (45/45). |

## Medium findings — fixed or dispositioned

| # | Reviewer | Finding | Disposition |
|---|---|---|---|
| M1 | A | Skinned triangle overlap double-composites semi-transparent texels; 0.45 px expansion can bleed alpha at silhouette; node opacity double-applied on overlapping edges. | **Partially fixed:** node opacity is now applied once via an offscreen composite when `opacity < 1`; the 0.45 px shared-edge overlap remains to prevent hairline cracks and can slightly double-blend semi-transparent texels in the overlap band. Documented in `renderScene.ts` comment and `docs/evidence/v011-README.md`; no holes observed in exported contact sheets. Switching to WebGL/single-pass rasterization is follow-up work. |
| M2 | A | Hit testing used bind alpha, so moved limbs were unclickable while bind location still selected. | **Fixed:** `hitTestAnimationScene` inverse-maps deformed skinned triangles by barycentric interpolation to bind coordinates (unit test added for deformed hit/miss; all static bind tests unchanged). |
| M3 | A | Layer cache stale if asset IDs reused with different pixels. | **Verified non-issue:** `AnimationStage` already replaces `layerCacheRef.current` and rebuilds all layer canvases in a `useEffect` keyed on `assets` identity; extraction/project reset always supply a new `assets` array. No code change required; noted here for traceability. |
| M4 | A | IK reachability used a simplified socket vector, ignoring `bone2` translation and socket-owner descendants; unsupported active constraints were silently skipped. | **Fixed/improved:** final IK reachability/error now uses full FK actual socket-owner deformation (`world * inverseBind` applied to socket coordinates); every active `ik-chain` constraint that cannot resolve a valid two-bone chain/socket/segment now emits an `IkReachResult` with `reachable:false` and explicit `reason`, shown in the rig panel ("Unsupported IK: …"). Solver bend selection still uses the analytic two-link model (documented limitation); keyframed IK targets remain out of scope. Tests added for unsupported constraint reporting. |
| M5 | A | Drag edits sanitize the whole scene per pointer move; export sequence allocated heavy canvases per frame. | **Export fixed** (cache/source/target reuse + cancellation above). **Drag performance deferred Medium:** each `setBonePose`/`moveBoneJoint`/`setIkTarget` still runs full strict scene sanitize; coalescing/rAF/local mutation is recommended follow-up. Measured playback target is unaffected. |
| M6 | B | Re-recording an existing non-empty clip overwrote prior t=0 keys and appended holds across old tracks. | **Fixed:** pressing Record with a non-empty selected clip now creates a new take (`uniqueClipId`) and preserves the existing clip; only an empty selected clip is reused. Toast states when a new take is created. Existing clip selection remains for auto-key edits. |
| M7 | B | Removing the second bone of an enabled IK chain left orphaned `ik-chain` constraint. | **Fixed:** `removeBone` remaps weights safely, drops chains containing the bone and removes `ik-chain` constraints whose chain is gone; guards empty remaining bones; unit test removes descendant then chain second bone and asserts cleanup. |
| M8 | B | Multiple enabled IK chains: stage handle always used first constraint; drag ignored selected chain; bone drag under IK was a no-op. | **Fixed:** `selectedIkChainId` is passed to `AnimationStage`; handle drawing, lookup and dragging resolve the selected chain's constraint only. Dragging a bone controlled by an enabled IK chain is refused with a warning to drag the green target or disable IK. Single-select UI still edits selected chain targets. |
| M9 | B | Switching mode to rigid-cutout deleted stored mesh/manual weights/mesh-track targets without warning. | **Fixed (non-destructive):** `setRigMode` to rigid-cutout preserves stored mesh/weights; `getEffectiveMesh` renders implicit rigid grid while `mode === 'rigid-cutout'`; switching back restores stored mesh and deformation mode. Rig panel explains preserved mesh; validation warning updated; unit/E2E checks updated. |
| M10 | B | Export-frame during recording used base pose but labeled/name stamped raw playhead; stale playhead could mismatch filename. | **Fixed:** single-frame export now uses evaluated `clipTime` for filename/toast and notes `(recording base pose)` when recording. |
| M11 | B | Long recording past 3600 s threw during key insert and could discard the pose edit. | **Fixed:** `recordTimeNow` clamps to `[0, 3600]`; node/bone/camera keying uses the bounded helper so edits at/after the limit are kept at the last valid timestamp; finalization already clamps clip duration. |

## Low findings — fixed or accepted

| # | Reviewer | Finding | Disposition |
|---|---|---|---|
| L1 | A | Lenient mesh repair dropped invalid vertices but left triangle indices pointing at shifted vertices. | **Fixed:** sanitizer maps original vertex indices → compacted indices and drops triangles referencing dropped vertices; lenient test now asserts remapped triangles stay in range and validate. |
| L2 | A | "World rotation" slider was bound to local pose rotation. | **Fixed:** relabeled "Pose rotation slider (world …°)" to state it controls pose/local rotation while displaying evaluated world rotation. |
| L3 | B | Drag handlers ignored pointer identity; bone/joint/IK drag mixes evaluated matrices during concurrent scene updates. | **Partially fixed:** pointer-down/move/finish now require matching `pointerId`. Freezing evaluated matrices during a drag remains a Low deferred edge case (static editing is stable; playback/record excludes most drag conflicts). |
| L4 | B | Extraction reset playhead state without ref; undo/redo/new clip/clip switch/delete during recording could leave recording refs inconsistent. | **Fixed:** extraction resets playhead ref and bone/IK selection; undo/redo, new clip, clip select, remove rig and node delete are guarded while recording with explicit warnings; remove-rig/extraction abort export sequence. |
| L5 | B | UI/test coverage gaps (optimistic messages, sequence double-click, deformed hit test, IK unsupported, re-record behavior, alpha/transparent export). | **Addressed where practical:** E2E invalid-limit rejection and synchronous sequence double-click guard added; unit tests added for deformed hit testing, unsupported IK reason, orphan IK cleanup, lenient remap, rigid-mode mesh preservation; private corpus and E2E assert transparent/partial/opaque alpha on exported frames. Re-record creates a new take; no dedicated E2E for every edge case (noted in final regression). |

## Verification after fixes

- `npm run typecheck`: PASS
- `npm run test`: **53 files / 361 tests passed**
- `npm run build`: PASS (95 modules)
- `npm run e2e:animation:v011`: **45/45** (includes new invalid-limit and double-click sequence checks)
- `npm run e2e:animation` (v0.10 regression): **43/43**
- `npm run e2e:desktop:animation`: **12/12**
- `npm run e2e:animation:corpus`: **12/12**
- Final CI results are recorded in `docs/evidence/v011-final-regression.md`.
