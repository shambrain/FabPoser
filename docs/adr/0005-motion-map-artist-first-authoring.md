# ADR 0005: Motion Map and artist-first animation authoring

**Status:** Accepted as the v0.11+ UX and architecture direction; implementation remains gated by the directive and acceptance tests.  
**Date:** 2026-12-24  
**Context:** v0.11.0 adds deterministic rendered skeletal animation, weighted deformation, IK, camera tracks and frame-sequence export. The implementation is useful, but the current rig editor still presents implementation-level concepts—bones, joints, IK chains, weights and hierarchy—as the primary route to posing.

## Context

FabPoser is intended for illustrators, sprite artists, game artists and creators who want to animate existing artwork without first becoming a rigging specialist.

Community reports reviewed for this decision repeatedly identify:
- Beginners feeling lost in rigging tutorials and hierarchy conventions.
- Time-consuming preparation and manual separation of flattened artwork.
- Confusion caused by too many or too few layers, missing line-art pieces and inconsistent naming.
- Tedious tree-based attachment and skin workflows.
- Re-export/re-import overhead and uncertainty around animation timing.

The evidence is anecdotal, not statistically representative. It is sufficient to justify testing a different authoring interaction, not to claim that traditional rigs are universally bad.

The existing v0.11 skeletal implementation solves an important rendering/runtime problem. It should remain available and be improved, not removed. The decision is about which abstraction the artist interacts with by default.

## Decision

1. **Motion Map is the default rigging interaction.** The artist manipulates semantic handles placed on the artwork: body, head, hands, feet, contact points, bend controls, flexible tips and optional facial/accessory controls.
2. **The solver is hidden by default.** The implementation may use bones, FK/IK, joints, pivots, constraints, weights, meshes and skinning. These are implementation details unless the user opens Advanced.
3. **A persistent Motion Profile records user intent.** The profile stores semantic handles, their stable IDs, source-space anchors, relationships, solver mappings, confidence, provenance, approvals and explicit overrides. It must survive save/reopen.
4. **Generated rig data is not disposable.** Existing user edits in the current v0.11 Rig must be preserved. Regeneration must either reconcile changes deterministically or stop and ask the user; never silently discard advanced edits.
5. **Motion Board is the default framing workflow.** Pose cards, a Beat Strip, Motion Paths and Action Cards enable pose-first animation. A Frame Deck supports traditional frame-by-frame and pixel-art work.
6. **The traditional timeline remains available.** A dope sheet, curve editor, hierarchy tree, bone inspector, IK settings, mesh weights, constraints and debug overlays are exposed through Settings → Animation → Advanced controls and contextual entry points.
7. **The same canonical animation scene and evaluator support both modes.** Simple mode and Advanced mode are two views over the same project data, not separate formats or separate animation engines.
8. **AI is optional and advisory.** Models may propose masks, names, landmarks, pivots, MotionRecipes, reference motion and repair assets. User approval is required before proposals affect the authored scene. The deterministic evaluator/renderers remain authoritative.
9. **Frame-based art and rig-based art coexist.** The artist can use cutout/rig motion for one part, mesh deformation for another and hand-drawn cels for a third. No mandatory rig conversion.
10. **Original artwork stays immutable.** All masks, repairs, meshes, rigs, profiles and generated previews are derived assets with provenance and undoable edits.

## Data and compatibility

- Keep the existing binary project schema and additive v5 animation bundle unless a separate, measured migration decision is approved.
- Add Motion Profile data additively with strict validation and bounded arrays.
- Do not replace the existing Rig schema or break v0.10/v0.11 project readers.
- Keep stable IDs for all nodes, handles, profiles, rigs, clips, tracks and keys.
- Preserve source SHA-256 and exact-front export behavior.
- Store Motion Board poses and Frame Deck cels in the same canonical project/clip model where practical; distinguish pose snapshots from rendered frame/cel assets.
- If a schema revision is necessary, add an ADR and migration/round-trip tests before implementing it.

## AI and model boundaries

Candidate model roles are recorded in docs/research/v011-motion-map-ux-and-model-research.md and docs/research/animation-model-registry.md.

- SAM 3.1 is a possible object segmentation/tracking adapter, subject to its separate Meta SAM License and hardware qualification.
- DWPose is a candidate human whole-body landmark/pose adapter; stylized art and non-human objects require their own evaluation.
- Qwen3-VL-2B-Instruct is a candidate for interpreting artwork and producing schema-validated MotionRecipes; it is not a solver.
- Wan-Animate-2 is research-only reference-video generation; generated RGB output must not silently replace source-preserving final frames.
- Existing Depth Anything and See-through workers remain separate capabilities.
- No weights are downloaded, installed, packaged or enabled by default without explicit Model Library action and a license/runtime/hardware audit.

## UX settings

- Default is Artist/Simple mode.
- Advanced settings are reachable through Settings → Animation → Advanced controls and contextual commands.
- Preference is global with an optional per-project override.
- Switching modes never changes the underlying rig or animation data.
- Provide an optional, dismissible first-action cue. Do not require tutorials before first motion.
- Searchable advanced controls and a clear “Return to simple controls” action must exist.

## Consequences

### Positive

- Beginners can interact with visible artwork rather than technical hierarchy.
- The existing skeletal and mesh engine remains useful for advanced users.
- Multiple animation paradigms can coexist without forcing one rig strategy on all artwork.
- AI can reduce setup work while deterministic evaluation preserves reproducibility.
- The same project can move between simple and advanced workflows.

### Costs and risks

- A semantic mapping layer and Motion Profile add persistence and validation complexity.
- Auto-rig suggestions can be wrong, especially for flat, occluded, stylized or non-human art.
- Motion Board and Frame Deck require careful synchronization with clips, frame rate and export timing.
- Hiding advanced controls must not make the application feel limited to experienced users.
- AI model licensing, hardware compatibility and visual fidelity require ongoing evaluation.

## Acceptance gates

Do not mark this ADR implemented until:
- A user can select and drag a semantic handle on the canvas without opening a bone tree.
- A hand target updates the arm through the solver, while the generated bone hierarchy remains hidden in simple mode.
- Stay in Place maintains a planted contact through a tested movement.
- Motion Profile survives save/close/reopen and preserves user corrections.
- Motion Board can capture, reorder, time and play pose cards.
- Frame Deck can create and reorder cels without forcing a rig.
- Advanced mode exposes the existing v0.11 rig features and edits the same underlying project.
- AI suggestions are previewed and approved; no model is required for manual animation.
- Existing v0.10 and v0.11 projects remain readable.
- Exact source hash, exact-front export, alpha and deterministic playback tests pass.

## References

- Product/UX/model evidence: docs/research/v011-motion-map-ux-and-model-research.md
- Existing animation landscape: docs/research/animation-studio-landscape-2026.md
- Existing model audit: docs/research/animation-model-registry.md
- Execution directive: docs/directives/FABPOSER-v0.11.0-MOTION-MAP-MASTER-DIRECTIVE.md
