# FabPoser v0.11.0 — Motion Map artist-first vertical slice

**Branch:** `feat/v0.11-rendered-rig-animation` (existing PR #2) · **Date:** 2026-12-25
**Directive:** `docs/directives/FABPOSER-v0.11.0-MOTION-MAP-MASTER-DIRECTIVE.md` · **ADR:** `docs/adr/0005-motion-map-artist-first-authoring.md`

This is the first shipped Motion Map vertical slice. It places an additive, versioned semantic Motion Profile and Artist-mode controls over the existing deterministic skeletal/IK/mesh engine. It does **not** build a second animation engine, replace rig data, or add AI weights. Per ADR 0006, all implementation remains React + strict TypeScript in the existing application; no Lobster, Goose or other new runtime/dependency was introduced. The source artwork, default Camera editor, legacy projects and Advanced rig editor remain intact.

## First deliverable demonstrated

A synthetic compatible character is imported and extracted, set up with one click in default Artist mode, and posed by dragging a highlighted **Left Hand** control directly on the canvas. The existing two-bone IK solver bends the arm and visibly deforms the exported PNG (7,566 changed pixels; reachability error 0.00 px). The user switches the contextual bend side, enables **Stay in Place**, drags the **Body** control so the character moves while the hand contact remains planted in scene/source pixels, saves binary v5, reopens in Artist mode, and continues dragging the hand. The generated bone hierarchy was never opened. Advanced controls still expose the same 24-bone rig editor on the same project; editing a head bone deforms the same artwork (8,297 changed pixels), and returning to Artist mode hides bones again without converting or discarding Motion Profile corrections.

## Implemented in this slice

| Area | Implementation | Notes / limits |
|---|---|---|
| Persistent schema | `MOTION_PROFILE_SCHEMA = 'fabposer-motion-profile'`, `MOTION_PROFILE_VERSION = 1`; additive `motionProfiles: MotionProfile[]` on `AnimationScene` inside the existing hash-verified binary v5 animation bundle. Strict sanitizer validates ids, schema/version, node/rig ownership, source SHA-256, provenance, 1–64 handles, finite anchors/contact coordinates, solver-specific bone/chain/socket references, bend sign and contact-space consistency. Legacy scenes without the field load as `motionProfiles: []`. | Additive schema only; existing binary v5 and scene format remain unchanged. Per-handle confidence/approval and semantic editing UI are not yet exposed. |
| Stable semantic handles | Deterministic profile `mprofile:<rig suffix>`; handles `mhandle:body`, `mhandle:head`, `mhandle:hand.l`, `mhandle:hand.r`, `mhandle:foot.l`, `mhandle:foot.r` for the humanoid template. Each stores role, display name, object-local source-pixel anchor, solver, bone/chain/target socket references, bend preference, Stay in Place state/contact anchor and `userCorrected`. | Non-humanoid rigs currently receive Body (+ Head only when a head bone exists) plus any matching two-bone arm/leg chains; custom/flexible semantic controls are later gates. |
| Canvas Motion Map | Artist mode is the default workspace. Stage renders sparse semantic controls with role colors and labels, selected highlight, planted-contact indicator, reachability/error text and a contextual bend pill. Body drag translates the node; Head uses the existing bone-rotation drag; Hand/Foot drag the existing two-bone IK target. Canvas controls are editor overlays only and never appear in export. | No pixel-art/onion-skin/hybrid drawn cels yet; those remain Gate 4. |
| IK + bend | Hand/foot handles map to existing `ik:arm.l/r` / `ik:leg.l/r` chains. Dragging a handle enables the chain when needed, moves `targetX/Y`, records the user-corrected anchor and keeps the constraint active. The contextual bend control stores `bendSign` on both the semantic handle and the existing IK constraint; the solver prefers that elbow/knee side when reachable and still handles limits/unreachable targets honestly. | IK targets remain rig data and are not keyframed. Existing limitation retained. |
| Stay in Place | `stayInPlace`, `contactAnchor` and `contactSpace = 'scene-source-pixels-y-down'` persist on the handle. During evaluation, the pinned scene/source anchor is transformed through the inverse current node world matrix each frame, so node translation/rotation keeps the planted target fixed. The evaluator passes the effective local target to the existing skeleton solver without mutating stored constraints. Dragging a planted handle updates the pin; unpinning preserves the current effective target. | Pin is currently available on two-bone IK hand/foot handles. Pin constraints for other body parts and general constraints remain later work. If a pinned target exceeds reach or joint limits, the solver reports explicit unreachable/clamped error instead of claiming exact contact; the tested Motion Map body movement remained reachable at 0.00 px error. |
| Artist/Advanced modes | Artist mode hides bone hierarchy, joints, influence mesh, IK target handles and advanced timeline. Right panel shows Motion Map handles, contextual target inputs/Apply, bend switch, Stay in Place, Reset part and “Open advanced rig editor.” Header Settings panel exposes a global browser-profile `Advanced controls` checkbox, searchable advanced feature list and “Return to simple controls.” Switching modes only changes visibility, never data. | Preference is a global localStorage preference (`fabposer-animation-advanced-v1`); per-project override UI is not yet added. |
| Rig/node/bone lifecycle | Motion Profile attaches automatically on quick setup and Advanced rig creation; removing a rig or derived node removes the profile; removing a bone prunes handles referring to that bone, chain or socket; undoing restores prior state through existing scene snapshots. | Rig regeneration/reconciliation workflow beyond safe pruning is not yet implemented. |
| Legacy test harnesses | Legacy v0.10/v0.11 rig, benchmark, corpus and desktop-rig scripts explicitly opt into Advanced controls via the same preference key so they continue testing the full advanced rig feature set. The new Motion Map E2E leaves the preference unset and verifies the default Artist path. | The default user experience is now Artist mode by contract; old feature access remains available via Settings. |
| CI robustness | Browser E2E early viewport inference check now polls viewport rAF frames while inference is running instead of capturing a single possibly unpainted software-renderer frame. Motion Map E2E runs in the Windows Animation Lab CI step and its artifact directory is uploaded. | Windows CI run for this commit is recorded in `v011-final-regression.md` after completion. |

## Files changed

- Schema/engine: `src/animation/sceneGraph.ts`, `src/animation/motionMap.ts` (new), `src/animation/evaluator.ts`, `src/animation/skeletal.ts`, `src/animation/rigEditing.ts`.
- UI: `src/animation/MotionMapPanel.tsx` (new), `src/animation/AnimationStage.tsx`, `src/animation/AnimationWorkspace.tsx`, `src/animation/animationWorkspace.css`.
- Tests/scripts: `src/animation/motionMap.test.ts` (new; 12 tests), `scripts/motion-map-e2e.mjs` (new; 18 checks), legacy test harness opt-in lines, `scripts/e2e.mjs` early-paint poll, `package.json`, `.github/workflows/ci.yml`.
- Docs/evidence: this file, `v011-motion-map-e2e.json`, four `v011-motion-map-*.png` screenshots, progress ledger/docs updates.

## Observed local verification (2026-12-25 unless noted; Windows 10, AMD Radeon RX 6700 XT / ANGLE D3D11, Node 26.12.1)

| Command | Observed result |
|---|---|
| `npm run format:check` | PASS |
| `npm run typecheck` | PASS (0 errors) |
| `npm run test` | **54 files / 373 tests passed** (v0.11 baseline 53/361 + 12 new Motion Map tests; persistence/backward-compat tests included) |
| `npm run build` | PASS (97 modules; `index-DMtneACh.js`, CSS `index-fVLGm6Wd.css`) |
| `npm run desktop:build` | PASS, 0 warnings / 0 errors |
| `npm run e2e:motion-map` | **18/18 checks passed** (`docs/evidence/v011-motion-map-e2e.json`) |
| `npm run e2e:animation` (v0.10 regression, Advanced opt-in) | **43/43 checks passed** |
| `npm run e2e:animation:v011` (v0.11 regression, Advanced opt-in) | **45/45 checks passed** (`docs/evidence/v011-animation-e2e.json`) |
| `npm run e2e:desktop:animation` | **12/12 checks passed** actual built `FabPoser.Desktop.exe`/WebView2 (`docs/evidence/v011-desktop-animation.json`) |
| `npm run e2e` (existing browser regression, local hardware WebGPU, temp evidence) | **165/165 checks passed** on 2026-12-25 after the early-paint rAF poll change (`tests/e2e-output/e2e-local-check.log`) |

### Motion Map E2E evidence details

- Environment: HeadlessChrome 159 Windows x64, `ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11)`, WebGPU available, artist preference default (not Advanced).
- Initial Left Hand target `(184.8, 316.0)` → dragged to `(166.8, 290.0)`; readout `Reachable · error 0.00 px`; exported PNG changed **7,566 px**.
- Bend sign `1 → -1` persisted on handle and IK constraint; Stay in Place contact `(166.8, 290.0)`.
- Body drag moved `(256.0, 308.4) → (264.0, 302.4)`; planted hand scene position stayed `(166.8, 290.0)`; its effective object-local target changed `(166.8, 290.0) → (158.8, 296.0)` and remained `Reachable · error 0.00 px`.
- Binary v5 saved manifest summary: schema 5, profile schema `fabposer-motion-profile`, version 1, 6 handles, `mhandle:hand.l` role hand / solver `two-bone-ik` / chain `ik:arm.l` / bend `-1` / `stayInPlace: true` / contact space `scene-source-pixels-y-down` / contact anchor `(166.76, 290)` / `userCorrected: true`; matching IK constraint bend `-1`.
- Reopened export hash equals the pre-save export hash exactly; reopened local target `(158.8, 296.0)` with `Reachable · error 0.00 px`; continued hand drag changed **4,539 px**.
- Advanced bone edit on `bone:head` (+18°) changed **8,297 px**; returning to Artist preserved bend `-1` and planted `true`.
- Source fixture SHA-256 stayed `a74f713f44581f6f2f58373bfcb4bf42991eaa159a158239437ac00122d66ee0`; default Camera route remained isolated; no uncaught page errors.

### Screenshots / artifacts

- `docs/evidence/v011-motion-map-artist.png`
- `docs/evidence/v011-motion-map-hand-dragged.png`
- `docs/evidence/v011-motion-map-reopened.png`
- `docs/evidence/v011-motion-map-advanced.png`
- `docs/evidence/v011-motion-map-e2e.json`
- Generated ignored run artifacts: `tests/e2e-output/motion-map/` (`motion-map.fposer`, exports); never contains private artwork.

## Honest boundaries / not claimed

- This slice does **not** implement Motion Board, Beat Strip, Motion Paths, Action Cards/Motion Memory, Frame Deck/onion skin, pixel-perfect or hybrid drawn-cel animation, sprite-sheet/atlas/APNG/video export, learned segmentation/pose/matting, AI model adapters or model downloads.
- No new AI weights or downloads; previous public test-only model fetch behavior is unchanged.
- The Motion Profile covers humanoid Body/Head/Hands/Feet plus generic Body/Head/chains where present. Custom flexible controls, artist renaming, per-handle confidence/approval UI, generated-rig reconciliation and per-project mode override remain follow-up.
- Advanced IK target fields show the stored object-local constraint target; while a Stay in Place pin is active, evaluation follows the planted scene contact through inverse node transforms (documented behavior, not a second stored target).
- Independent read-only review of this new slice has not yet been recorded in `v011-independent-reviews.md`; treat local and CI test evidence as engineering verification, not an independent UX validation or human artist panel.
- Windows CI for this commit was not yet complete when this document was authored; final result is tracked in `docs/evidence/v011-final-regression.md` and PR #2.
