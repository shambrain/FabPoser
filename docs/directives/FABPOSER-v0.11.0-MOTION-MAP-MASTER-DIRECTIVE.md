# FabPoser v0.11.0 — Motion Map & Intelligent Puppet Animation Master Directive

**Directive date:** 2026-12-24  
**Repository:** https://github.com/shambrain/FabPoser  
**Target branch:** `feat/v0.11-rendered-rig-animation` (existing open PR #2; do not create a competing v0.11 implementation branch)  
**Base at review:** `main` = `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0`  
**Current feature head observed:** `491678ebf3b755994a6e5dd4978c7137ab40f4ef`  
**Primary decision:** Motion Map is the default artist-facing authoring model. The existing rendered skeletal/IK/weighted-mesh engine is retained as a generated execution backend and as an optional Advanced workspace.  
**Status:** Product/architecture directive. It is not evidence that Motion Map, AI adapters, sprite export or artist usability gates are implemented.

---

## 0. Instruction to OpenCode — read this first

You are working on FabPoser, an established Windows-first, local-first creative desktop application. This is not a greenfield animation toy. The repository already contains years of rendering, persistence, model-management, native-host, security and release-hardening work. Your task is to evolve it without destabilizing that work.

**Read these files before changing code:**

1. `AGENTS.md` — non-negotiable operating rules and product invariants.
2. `docs/PRODUCT-SPEC.md` — product intent and invariants.
3. `docs/adr/0005-motion-map-artist-first-authoring.md` — accepted Motion Map architecture decision.
4. `docs/research/v011-motion-map-ux-and-model-research.md` — community evidence, interaction design and model roles.
5. `docs/research/animation-model-registry.md` — existing model audit, host constraints, licenses and execution status.
6. `docs/research/animation-studio-landscape-2026.md` — competing workflows and interoperability.
7. `docs/evidence/v011-README.md`, `v011-final-regression.md`, `v011-independent-reviews.md`, `v011-performance.json` — current implementation evidence.
8. `docs/EXECUTION-STATE.md`, `docs/IMPLEMENTATION-ROADMAP.md`, `docs/ROADMAP.md`.
9. `THIRD-PARTY-NOTICES.md`.

If a referenced file is absent on the checked-out branch, report that fact and recover it from the correct existing branch/commit. Do not invent its contents. Inspect `git status --short --branch`, current HEAD, all branches, PR #2, CI state, recent commits, untracked files, package scripts, project schema and actual callers before editing. Preserve every user file, private corpus item and untracked asset. Never reset, clean, force-push or overwrite unrelated work.

### The product in one sentence

**FabPoser lets artists animate their artwork by moving recognizable things on the canvas and arranging visual moments—not by first learning skeletons, graph editors, rig hierarchies or conventional timeline jargon.**

The artist says “move the hand”, “keep the foot planted”, “make the character bounce”, “turn the head”, “make the tail follow”, “hold this pose for longer” or “make this sprite walk”. FabPoser handles the mechanical details and exposes them only when the user asks.

This must be a real authoring system, not a cosmetic skin over a bone tree. The underlying rig can remain complex; the default experience must be substantially easier.

---

## 1. Verified repository baseline and work already in progress

At directive creation, GitHub showed:

- `main` at `dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0`, v0.10.0 Animation Foundation.
- Open PR #2: [v0.11.0 rendered skeletal animation, weighted mesh deformation & camera playback](https://github.com/shambrain/FabPoser/pull/2).
- PR #2 head: `491678ebf3b755994a6e5dd4978c7137ab40f4ef`.
- Existing research branch: `research/ai-artwork-animation-vision`.
- Existing product direction issue #1: [AI artwork-to-animation, auto-rigging, 2.5D/3D and game-ready sprites](https://github.com/shambrain/FabPoser/issues/1).
- Existing PR #2 already contains ADR 0005 and `docs/research/v011-motion-map-ux-and-model-research.md`. Build on these; do not duplicate or contradict them.
- This directive file is intended to be added to the existing PR #2 branch so the open PR and implementation remain linked.

PR #2 reports an implemented deterministic skeletal backend: hierarchical FK, weighted mesh deformation, two-bone IK, rig editing, camera/bone recording, deterministic playback, binary v5 persistence and PNG frame-sequence export. It reports 361 unit tests, general browser E2E 165/165 on WebGPU and WASM fallback, v0.10 animation regression 43/43, v0.11 animation E2E 45/45, desktop animation smoke 12/12, and private corpus checks 12/12. Treat these as PR-reported local results until final CI and review are observed. The PR description explicitly says the final CI run was still in progress at the time of inspection.

PR #2 does **not** claim: Motion Map implementation, keyframed IK targets, learned segmentation/pose/matting, true depth-orbit animation camera, sprite-sheet/atlas/APNG/video export, human artist panel, installer qualification or production signing. Do not claim these are complete.

### Existing systems that must be preserved

- Original artwork immutability and source SHA-256.
- Exact-front pixel identity where no edit was requested.
- Existing Camera workspace, Tiefling Parallax and 2.5D renderer.
- Depth Anything ONNX and See-through Python worker boundaries.
- Existing Animation Lab and deterministic evaluator.
- Existing v0.11 skeletal/weighted mesh/IK backend and Advanced rig editor.
- Existing binary v5 project and additive animation bundle unless a separately approved ADR proves a schema change is necessary.
- Existing Model Library, model download verification, cancellation, path security and native TLS.
- .NET 10 WPF + WebView2 host and React + strict TypeScript frontend.
- All existing tests, CI repairs, release history and user files.

Do not rewrite the editor, renderer, persistence, native host or ML worker to pursue Motion Map.

---

## 2. Product principles and user comfort requirements

### 2.1 Default experience: Artist mode

The first animation workspace must not open on a bone tree, node graph, dopesheet full of technical tracks, or a wall of numerical fields.

Default screen:
- Large, uncluttered artwork stage.
- A small contextual tool strip.
- A clear visual sequence/pose area.
- A simple play/stop/undo/redo cluster.
- A short contextual explanation only when it helps.
- Advanced panels closed by default.
- No modal tutorial or video required before first movement.

Use plain language. Avoid exposing “FK”, “IK”, “bind pose”, “inverse bind matrix”, “influence weights”, “Bezier tangents”, “joint hierarchy” or internal IDs in Artist mode. These remain available in Advanced mode with concise explanations.

The first successful action should be achievable by recognition and direct manipulation: select the visible hand and drag it. The interface should show the result immediately and allow undo.

### 2.2 Advanced controls are never removed

Provide:
- Settings → Animation → **Advanced controls** toggle.
- Contextual **Open advanced rig editor** for selected artwork/handle.
- Contextual **Open timeline and curves**.
- Searchable advanced settings.
- A clear **Return to Artist mode** action.
- Global preference plus optional per-project override.
- Mode switching must never migrate, discard, flatten or regenerate authored data.

Advanced mode exposes existing bones, joints, IK chains, mesh weights, constraints, pivots, curve editor, dope sheet, camera tracks, hierarchy, debug overlays and diagnostics.

### 2.3 No tutorial tax

Use optional, dismissible first-action hints and interactive micro-examples. Do not make users watch tutorials, read a manual or follow a wizard before they can create a useful pose. The application itself should teach through visible handles, labels, previews and immediate reversible feedback.

### 2.4 Respect distinct art forms

Do not force all artwork into a humanoid skeleton. Support layered illustration, flattened raster art, pixel art, frame-by-frame cels, cutout puppets, deformable artwork, mechanical objects, creatures, props, scenery and mixed techniques.

Preserve crisp pixel-art rendering and integer-aligned movement when Pixel mode is active. Do not silently interpolate or blur pixel art.

---

## 3. The new system: Motion Map

Motion Map is a semantic, canvas-first authoring layer over the existing deterministic animation scene and solver.

### 3.1 Semantic Motion Handles

Show a sparse set of handles on the actual artwork, not a list of bones.

Humanoid defaults may include:
- Body / Root
- Head
- Left Hand / Right Hand
- Left Foot / Right Foot
- Optional jaw, eyes, hair, clothing, wing, tail, weapon and accessory controls when relevant.

Handles must be adaptive. A mechanical object might expose body, hinge, wheel, propeller and door controls. A creature might expose head, jaw, paws, wings and tail. A flexible prop might expose root, bend controls and tip.

Handle categories:
- **Move** — translate a region or target.
- **Rotate** — rotate around a suggested pivot.
- **Contact** — pin/plant an element in world or scene space.
- **Bend** — choose preferred bend direction.
- **Flexible** — manipulate a curve, spline or deformation region.
- **Follow** — define a semantic relationship.
- **Face / Expression** — adjust recognized face controls where available.
- **Custom** — user-placed control with a meaningful name.

Every handle has a stable ID, source-space anchor, semantic role, associated artwork region, confidence, provenance, visibility, constraints and generated-solver mapping. Never use array indexes as persistent identities.

### 3.2 Direct manipulation behaviours

- Selecting a hand and dragging it updates the arm using the existing solver. The bone hierarchy remains hidden in Artist mode.
- The elbow bend direction is shown as a small contextual widget; dragging it changes the bend preference without exposing a bone.
- Selecting a foot and choosing **Stay in Place** preserves its contact position while the body moves.
- Selecting a tail/hair/wing and choosing **Flexible** displays a simple curve with root, tangent and tip controls.
- Selecting the head allows move/turn/tilt; optional facial controls appear only when supported.
- Selecting a prop exposes attach/follow/spin/hinge actions.
- A contextual **Reset part**, **Reset pose**, **Undo** and **Hide handles** are always easy to find.
- Dragging must have low latency, stable selection, sensible snapping, accessible keyboard alternatives and no accidental hierarchy editing.

### 3.3 Adaptive internal solvers

The system may use generated bones, FK/IK, joints, pivots, weights, meshes, constraints, splines, transforms and deformation fields. These are implementation details by default.

Use the simplest valid solver for the selected region:
- Rigid cutout for separated flat parts.
- Two-bone IK for limbs.
- Weighted mesh deformation only when needed and accepted.
- Localized deformation for flexible shapes.
- Spline-like controls for tails, hair and appendages.
- Hinge/pivot constraints for mechanical objects.
- Layer transforms/depth offsets for scene elements.
- Frame/cel swaps for drawn details and pixel art.

Do not over-rig. Do not generate invisible complexity that has no visible purpose. Solver output must be deterministic and inspectable in Advanced mode.

### 3.4 Persistent Motion Profile

Persist the artist's semantic intent independently from generated rig mechanics. Profile contains:
- Stable profile ID and schema version.
- Source document/node IDs and source-space coordinate system.
- Semantic regions and labels.
- Handles and anchors.
- Relationships and attachment/contact definitions.
- Flexible zones and pivots.
- Confidence and provenance for AI-generated proposals.
- User approvals, corrections and locked decisions.
- Mapping to generated rig/bones/meshes/constraints.
- Solver type and parameters.
- User-facing defaults and per-handle overrides.

The Motion Profile must survive save/close/reopen. It is not disposable cache. Rebuilding a generated rig must preserve the user's corrections; if safe reconciliation is impossible, stop and request explicit user choice. Never silently discard advanced edits.

Keep project schema v5 and the additive animation extension if possible. Any required schema change needs an ADR, strict bounds, migration tests, corrupt-input tests and old-project round trips before implementation.

---

## 4. Invent easier animation framing: Motion Board, Beat Strip and Frame Deck

Do not merely shrink the conventional timeline. Invent a clearer default way to think about time.

### 4.1 Motion Board — pose-first authoring

Motion Board is the default framing workspace for cutout/rigged animation.

- Display large visual pose cards with meaningful labels and thumbnails.
- Start with a small set of useful moments rather than empty tracks.
- Capture the current pose with one action.
- Drag cards to reorder them.
- Duplicate, replace, compare and delete poses.
- Click a card to edit that pose directly on the artwork.
- Use a clear duration control (short/medium/long or a direct numeric value on demand).
- Show transition style in plain language (Snap, Smooth, Ease In, Ease Out, Hold, Spring) with a small preview.
- Support optional pose notes and named variations.
- Provide a visible loop preview and an obvious playback range.
- Let users add a pose between two cards without understanding frame numbers.
- Make every operation undoable.

### 4.2 Beat Strip — timing without a conventional dope sheet

A compact horizontal strip represents moments and holds:
- Cards are visual beats, not cryptic track names.
- Width indicates duration.
- Drag edges to lengthen/shorten a beat.
- Drag a beat to move it in time.
- Add a pause/hold by dragging a card edge.
- Scrub directly on the strip.
- Show a simple total duration and playback speed.
- Provide optional numeric frame/time entry for precision.
- Allow tempo presets (e.g. snappy, natural, slow, custom) but do not hard-code animation rules into them.

The strip maps deterministically to the canonical clip/keyframe model. It must not create a second incompatible timing engine.

### 4.3 Motion Paths — see movement rather than key names

Show a selected handle's trajectory directly over the artwork:
- Start/end markers.
- Direction arrows.
- Editable path points only when needed.
- Smoothness/arc controls.
- Path preview.
- Clear reset and undo.
- Optional path visibility per handle.

Motion Paths should be available without opening curve editor. Advanced curve editor remains available for precision.

### 4.4 Action Cards — reusable behaviour

Offer understandable starting actions such as:
- Idle / breathe.
- Blink.
- Wave.
- Walk / run.
- Jump / land.
- Bounce.
- Turn / look.
- Fly / flap.
- Tail sway.
- Prop spin.
- Vehicle roll / bank.
- Mechanical open / close.

These are templates/recipes, not claims of AI-generated final animation. They must be editable, previewable, and applied non-destructively. Provide a blank/custom action. Avoid imposing one timing or anatomy template on all characters.

Allow an action to be saved as a reusable Motion Memory. When transferred to another character, remap semantic handles and show a preview with warnings for missing or ambiguous parts. Never silently apply a bad mapping.

### 4.5 Frame Deck — first-class frame-by-frame animation

Pixel artists and drawn-animation artists must not be forced into rigging.

Frame Deck provides:
- Visual cel thumbnails.
- Add blank frame, duplicate frame, hold exposure, delete, reorder.
- Onion skin with adjustable previous/next opacity.
- Draw/erase and supported selection tools.
- Frame tags / named ranges (idle, walk, attack, jump, etc.).
- Per-frame duration and playback preview.
- Pixel-perfect mode: nearest-neighbour sampling, integer zoom, optional integer-position snapping, no accidental resampling.
- Optional ghost/guide from a Motion Map pose.
- Convert selected rig poses to derived cels only on explicit action.
- Replace/redraw one difficult pose without destroying the rest of the rigged clip.

### 4.6 Hybrid animation

A single clip may combine:
- Rig/cutout movement for torso and limbs.
- Mesh/spline deformation for hair, cloth or tail.
- Hand-drawn cels for face, hands, effects or extreme turns.
- Camera/depth movement for the scene.

Make the combination understandable and reversible. Never force a complete rig conversion to redraw one frame.

### 4.7 Conventional timeline remains

The professional timeline, dope sheet, curve editor, tracks, frame numbers, rig hierarchy and low-level properties remain supported and synchronized with Motion Board and Frame Deck. They are advanced views over the same canonical project data.

---

## 5. AI assistance: useful, optional, honest and model-compatible

AI should reduce setup and correction work, not take control away from artists. All AI-generated results are proposals until approved. Normal posing, playback, saving and export must work offline without any AI model installed.

### 5.1 AI capabilities to target

1. Artwork understanding: classify likely subject and parts; interpret layer names; identify likely relationships and art style.
2. Segmentation/matting: propose body-part masks and accessory boundaries, including flattened artwork.
3. Landmark/pivot suggestions: suggest shoulders, elbows, wrists, hips, knees, ankles, face points, hinge centers and flexible roots/tips.
4. Occlusion analysis: detect missing/overlapping parts and likely front/back order.
5. Hidden-region repair: propose derived fill for regions exposed by motion; retain provenance and make it editable.
6. Motion Recipe generation: convert a natural-language request such as “make this character wave slowly, then hold” into a strictly validated, deterministic recipe referencing semantic handles and timing.
7. Motion refinement: propose easing, spacing, follow-through, anticipation, squash/stretch and secondary motion without overwriting user keys.
8. Reference motion: extract pose/trajectory guidance from a user-supplied reference video or sequence; never silently copy generated RGB frames over original art.
9. Style-aware correction: suggest redraw/alternate cel locations where rigid/mesh deformation visibly fails.

### 5.2 Model roles and candidate families

Treat these as research candidates, not pre-approved production dependencies. Revalidate exact current revisions, weight terms, code terms, datasets, Windows support, runtime, hardware and redistribution rights before adding a model.

| Role | Candidate | Intended use | Important limitation |
|---|---|---|---|
| Vision-language artwork understanding / Motion Recipe | Qwen3-VL-2B-Instruct | Analyze artwork and produce structured semantic proposals; explain what a control does; translate natural language into a MotionRecipe | Not a segmentation model or motion solver. Validate structured JSON against a strict schema; benchmark visual grounding and local memory/runtime on the RX 6700 XT. Model card identifies Apache-2.0. |
| Object/part masks and video object tracking | SAM 3 / SAM 3.1 family | Promptable object segmentation and tracking; propose regions | Meta SAM License is distinct from a permissive code license. Audit its terms and redistribution separately. Evaluate stylized/anime/pixel-art quality; never assume human anatomy segmentation. |
| Human whole-body landmarks | DWPose / RTMPose family | Human body, hands, feet and face landmark proposals | Human-pose estimator; not reliable for creatures, mechanical objects or arbitrary cartoon anatomy without evaluation. DWPose source repository reports Apache-2.0; pin the exact weight source/terms. |
| Reference-video human motion | MimicMotion and comparable pose-guided video methods | Optional motion reference/guide generation | Heavy PyTorch/CUDA requirements and generated pixels; not a deterministic sprite renderer. Evaluate only as an isolated optional adapter. |
| Identity-aware 2D pose/expression transfer | MagicPose and comparable research | Research for stylized pose/expression transfer | Research checkpoint/dataset/weight licensing and identity consistency must be audited. Never treat generated RGB as pixel-preserving. |
| Existing depth | Depth Anything V2/V3 ONNX | Existing depth and camera workflows | Keep separate from motion; do not use depth inference to replace animation solver. |
| Existing reconstruction | See-through | Existing layer reconstruction workflow | Keep its worker/provenance boundary; do not merge model responsibilities without evidence. |

Useful upstream references:
- Qwen3-VL-2B-Instruct: https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct
- SAM 3: https://github.com/facebookresearch/sam3 and https://github.com/facebookresearch/sam3/blob/main/LICENSE
- DWPose: https://github.com/IDEA-Research/DWPose
- MimicMotion: https://github.com/tencent/MimicMotion
- MagicPose: https://boese0601.github.io/magicdance/
- Existing registry: `docs/research/animation-model-registry.md`

### 5.3 Model architecture and user experience

- Extend the existing Model Library; do not create a cramped permanent model side panel.
- Model Library remains a separate full-screen/dialog page with Overview, Available, Installed, Research & Unavailable, Storage & Paths.
- Clearly distinguish required, optional, unavailable, research-only and unsupported models.
- No silent model download. User explicitly chooses Install; show size, storage path, license/terms, hardware requirements and expected role.
- Provide a useful manual/no-model path on first run and forever.
- Provide model selection per task and automatic compatibility filtering, but never silently choose a remote service.
- Local-first by default. Any remote inference must be an explicit per-operation choice with clear data disclosure and cancellation.
- Use existing worker isolation, job IDs, cancellation, progress, stale-result rejection, memory limits and crash recovery.
- Pin exact revisions and SHA-256. Separate code license, weight license, source/dataset license and acceptable-use terms.
- Do not bundle weights in the installer by default.
- Model outputs must be typed, bounded, schema-validated, finite and coordinate-space explicit.
- Every proposal shows confidence, provenance and a preview. User approves/rejects/corrects before applying.
- Keep raw model output immutable and store accepted edits as derived, undoable assets.
- Never let AI alter original source bytes or silently change the authored Motion Profile.
- Provide a no-model fallback for every workflow.

### 5.4 RX 6700 XT and Windows reality

The currently documented development host is Windows 10 build 19045, Ryzen 5 7600X, 31.1 GB RAM and AMD Radeon RX 6700 XT 12 GB; it has no NVIDIA/CUDA. Python 3.15.1 was previously observed, while the See-through deployment/test environment pins Python 3.12. Do not assume a candidate PyTorch model works on this host.

Prioritize small/quantized models, ONNX where genuinely supported, DirectML/ONNX Runtime paths where validated, and CPU fallback. For each candidate measure actual peak VRAM/RAM, load time, inference latency, cold/warm behavior and AMD driver/runtime compatibility. Do not promise that a model runs because its repository says “Windows” or “GPU”.

Heavy video-generation models stay optional/research-only unless the hardware and quality gates pass. The Qwen VLM is a proposal/assistant model, not a real-time solver; it should run on explicit user action, not every mouse movement.

---

## 6. Deterministic animation engine and solver requirements

The deterministic engine remains the source of truth for authored playback.

- Motion Map handles resolve to stable scene/node IDs.
- Solver evaluation must be deterministic for the same project, time and inputs.
- IK targets and constraints need keyframe/recording support, not just static editor targets.
- Planted contacts must remain stable through tested body movement and clip interpolation.
- Motion Paths must map to stable key/curve data.
- Generated rig reconciliation must preserve advanced user edits.
- Constraint failures and unreachable targets must be visible and explainable.
- No NaN, infinity, dangling references, cyclic parent graphs, invalid weights or unbounded arrays.
- Mesh deformation must preserve alpha, avoid cracks/tears where possible, and provide a safe rigid fallback.
- Layer ordering/occlusion must be predictable; warn about holes and missing hidden pixels.
- Secondary motion must be deterministic and seekable. Avoid simulation state that changes based on playback history; derive it from time or cache with strict invalidation.
- Scrubbing to a time must reproduce the same pose as sequential playback.
- Pause, resume, seek, loop and frame export must agree.
- AI suggestions never run during deterministic playback.

---

## 7. Sprite, game-art and animation export

FabPoser must serve game sprite creators, illustrators, animation artists and 2.5D creators.

Prioritize:
1. Transparent PNG frame sequence.
2. Sprite sheet / atlas with deterministic packing.
3. Machine-readable atlas metadata (frame bounds, pivots/origins, duration, tags, animation names, source profile IDs).
4. JSON metadata with documented schema and stable identifiers.
5. APNG and animated WebP where supported.
6. GIF as a convenience preview, not the only high-quality format.
7. Transparent video only where the chosen codec/container and alpha behavior are validated.
8. Optional engine-specific exporters (Godot, Unity, generic JSON/PNG) after format contracts are tested.

Requirements:
- Preserve alpha and color profiles where feasible.
- Stable frame dimensions and transparent padding policy.
- User-selectable trim/keep-canvas-size, pivot/origin and packing padding.
- Deterministic output ordering and hashes.
- Frame rate and per-frame durations explicit.
- Loop/tag metadata.
- No UI overlays in exported frames.
- Export cancellation and atomic destination behavior.
- Validate outputs by reopening/parsing them and rendering contact sheets.
- Pixel-art mode must not blur, antialias or subpixel-shift source pixels.
- Do not claim Spine/Live2D compatibility without independent format conformance tests and license review.

---

## 8. Data model and compatibility

Prefer an additive Motion Profile extension to the existing binary v5 animation bundle.

- Stable IDs for profiles, handles, regions, actions, poses, beats, cels, paths and generated solver references.
- Explicit coordinate spaces and transforms; document source-space vs scene-space vs screen-space.
- Bounded counts, strings, dimensions, byte sizes and nesting depth.
- Strict finite-number and reference validation.
- Preserve unknown optional fields where the current format policy permits.
- Hash/provenance for all derived assets.
- Keep original source bytes and original masks/depth immutable.
- Save/reopen tests must preserve Motion Map, Advanced rig edits, Motion Board order/durations, Frame Deck cels, tags and action mappings.
- Existing v0.10 and v0.11 projects must open unchanged.
- No destructive automatic rig regeneration during load.
- Autosave/recovery and dirty-close guards must include Motion Profile and cel edits.
- Project corruption must fail safely with a useful error; no silent data dropping.

Before adding schema fields, inspect `src/state/projectBinary.ts`, `src/state/project.ts`, animation serializers/sanitizers and all callers. Add migration tests and independent review.

---

## 9. UX specification and design deliverables

Create/update FigCraft design only through the already-authorized FigCraft integration and correct configured project root. Repository `design/FabPoser.figcraft` must not be edited by guessing paths or bypassing its access boundary. If unavailable, create detailed handoff specs and screenshots under `docs/design/` and report the blocker.

Design at minimum:
1. Animation Lab Artist mode.
2. Motion Map canvas with selected hand/foot/head controls.
3. Contextual handle actions (Move, Stay in Place, Bend, Flexible, Follow).
4. Motion Board with pose cards.
5. Beat Strip timing interaction.
6. Motion Path editing.
7. Action Cards / Motion Memory.
8. Frame Deck with onion skin and pixel-perfect mode.
9. Hybrid rig + drawn-cel editing.
10. Advanced controls in Settings.
11. Advanced rig editor reusing existing v0.11 tools.
12. AI proposal review (mask/landmark/recipe confidence, accept/reject/correct).
13. Model Library AI model detail and hardware/license panel.
14. Sprite atlas export settings and preview.
15. Empty, loading, model-unavailable, low-confidence, error, cancellation and recovery states.
16. Keyboard accessibility, focus states, reduced motion and high-contrast support.

Avoid clutter. Use progressive disclosure, contextual controls, immediate feedback, undo and visible state. The canvas remains the primary place to understand and manipulate the selected artwork.

---

## 10. Research references and evidence interpretation

Use the existing research document as the canonical detailed evidence index. Relevant community observations include:

- Reddit r/Live2D self-rigging beginners report feeling lost and discouraged by tutorials and hierarchy conventions (2026): https://www.reddit.com/r/Live2D/comments/1u6hddz/self_rigging/
- r/Live2D discussion of inconsistent layer preparation, missing line-art parts and naming (2025): https://www.reddit.com/r/Live2D/comments/1n6fejn/what_are_annoying_things_vtuber_model_artists_do/
- r/Live2D post-hoc art separation time burden (2024): https://www.reddit.com/r/Live2D/comments/1dna5sm/
- Spine forum beginner feedback on re-export/re-import and timing uncertainty (2026): https://ja.esotericsoftware.com/forum/d/30137-tips-and-suggetions-for-beginner-users
- r/ToonBoomHarmony beginner confusion with node workflows (2026-11-03): verify thread details before quoting in docs/marketing.
- r/godot discussion of skeletal vs frame-by-frame trade-offs and “floaty” skeletal motion: https://www.reddit.com/r/godot/comments/16b30ew/skeletal_animation_vs_frame_by_frame/
- r/godot beginner asks about handling 2D character animation and choosing sprite sheets vs skeletons (2026): https://www.reddit.com/r/godot/comments/1wojt6u
- r/MohoAnimation user feedback on cumbersome drawing/point editing and strengths of dynamic bones/magnets: https://www.reddit.com/r/MohoAnimation/comments/1v76j83/
- Nielsen Norman Group, Recognition Rather Than Recall: https://www.nngroup.com/articles/recognition-and-recall/
- Ben Shneiderman, Direct Manipulation: https://www.cs.umd.edu/~ben/papers/Shneiderman1983DirectManipulation.pdf
- Ayres & Sweller, Split-Attention Principle: https://link.springer.com/chapter/10.1007/978-1-4419-8126-4_6
- Cowan, The Magical Number 4 in Short-Term Memory: https://doi.org/10.1017/S0140525X01003922

Interpretation rules:
- Reddit/forum reports are qualitative anecdotes, not representative surveys.
- Do not turn vote counts into prevalence or productivity claims.
- The goal is not to prove every traditional tool is bad. Preserve advanced control for users who need it.
- Validate usability with actual artists; do not claim “easier than Spine/Moho/Toon Boom” without a controlled comparative study.
- Record date accessed, exact thread/page, relevant excerpt, limitation and design implication in research notes.

---

## 11. Implementation sequence — small gates, not a giant rewrite

### Gate 0 — Reconcile repository and release state (mandatory first)

- Inspect current branch, working tree, PR #2 head/base, CI jobs, branch protection, open reviews/comments and all existing commits.
- Confirm PR #2 head is still the expected commit; if it moved, rebase/reconcile without rewriting published history.
- Determine whether PR #2's CI is green and whether its claimed local test results match committed evidence.
- Read ADR 0005 and current research fully; update rather than duplicate.
- Identify the exact current code paths for AnimationWorkspace, AnimationStage, sceneGraph, evaluator, recording, rig editing, project serialization and export.
- Write a gap matrix: implemented / partial / missing / blocked / not verified.
- No unrelated changes. Preserve all untracked data.

**Gate 0 deliverable:** updated `docs/EXECUTION-STATE.md`, current research evidence and a precise implementation plan. Do not stop after writing a plan if the branch is healthy and the next safe gate is implementable.

### Gate 1 — Motion Profile contracts and persistence

- Define typed semantic handle/profile/action/pose/beat/cel contracts.
- Stable IDs and explicit coordinate spaces.
- Strict sanitizer/validator and bounded collections.
- Additive persistence and migration only if necessary.
- Round-trip, corruption, unknown-field, source-hash and backward-compatibility tests.
- No UI dependency yet.

**Acceptance:** v0.10/v0.11 projects still open; Motion Profile survives save/reopen; invalid references are rejected or repaired only by documented safe rules; original source hash is unchanged.

### Gate 2 — Canvas Motion Map interaction

- Add semantic handles as canvas overlays.
- Select/drag hand, foot, head and body in Artist mode.
- Map hand target to existing two-bone IK solver.
- Add bend-direction widget.
- Add Stay in Place contact pin.
- Add Flexible curve controls for tail/hair/appendages.
- Add contextual Reset/Undo/Hide handles.
- Keep bone tree hidden by default.
- Reuse the same underlying scene/rig; do not create a second animation engine.

**Acceptance:** user can pose without opening RigEditorPanel or viewing a bone hierarchy; generated solver output matches advanced rig evaluation; pointer interactions are stable and accessible.

### Gate 3 — Motion Board + Beat Strip

- Pose capture, thumbnail, reorder, duplicate, replace, delete.
- Plain-language duration/transition presets.
- Beat Strip timing and scrubbing.
- Convert pose cards to canonical deterministic key data.
- Preserve numeric/frame precision via Advanced mode.
- Support loop and duration preview.

**Acceptance:** reorder and retime cards changes canonical clip deterministically; scrub and sequential playback match; save/reopen retains order and timing.

### Gate 4 — Frame Deck and hybrid workflow

- Cel thumbnails, duplicate/blank/delete/reorder/hold.
- Onion skin and tags.
- Pixel-perfect mode.
- Optional conversion of selected poses to derived cels.
- Per-part frame replacement where feasible.
- Mixed cutout, mesh and cel animation in one clip.

**Acceptance:** pixel-art fixture retains exact pixels under no-op import/export; cels round-trip; hybrid animation renders deterministically; no mandatory rigging.

### Gate 5 — Motion Recipes and Action Cards

- Define strict versioned MotionRecipe schema.
- Start with deterministic built-in recipes (idle, breathe, blink, wave, walk, jump, bounce, turn, tail sway, prop spin, mechanical open/close).
- Provide editable previews and semantic handle mapping.
- Motion Memory save/reuse with mapping preview.
- Add natural-language recipe adapter only after schema and deterministic recipe executor are stable.
- AI-generated recipes must pass validation and be previewed before acceptance.

**Acceptance:** no AI needed for built-in actions; action apply/undo is reversible; incompatible/missing handles are reported; recipe playback is deterministic.

### Gate 6 — AI-assisted setup adapters

Implement one task at a time, not a monolithic “AI animation” feature:
1. Qwen3-VL-2B for optional artwork interpretation and MotionRecipe proposals.
2. SAM3-family segmentation evaluation for object/part masks, with license and hardware gate.
3. DWPose/RTMPose landmark adapter for human-like artwork, with explicit stylized-art evaluation.
4. Additional model candidates only when corpus evidence demonstrates a gap.

For every adapter:
- Pin exact source and weight revisions.
- Record code, weight, dataset and model-card terms separately.
- Record Windows/AMD/NVIDIA/CPU support.
- Measure load/inference latency and peak VRAM/RAM.
- Use isolated worker, cancellation, progress, stale-result rejection and bounded input/output.
- Produce schema-validated proposals with confidence and provenance.
- Compare against manually annotated ground truth only where it exists.
- Provide manual fallback and no silent network calls.
- Do not let an LLM write arbitrary scene state or executable code.

**Acceptance:** proposals are reviewable and undoable; low-confidence output is not silently accepted; no model installed still permits full manual workflow.

### Gate 7 — Motion refinement and reference motion

- Add optional motion-reference import.
- Extract landmarks/trajectories using appropriate models.
- Map reference motion to semantic handles, not bone names.
- Provide scale/offset/tempo controls and confidence overlays.
- Add deterministic retiming, smoothing and motion refinement.
- Keep generated video models as isolated research adapters; output is reference guidance/derived content only.
- Require explicit user selection and source provenance.

**Acceptance:** user can apply selected reference movement to a Motion Profile, preview corrections, reject it, and preserve source pixels. Test identity consistency and temporal stability; do not claim perfect results.

### Gate 8 — Export and game-art workflow

- Sprite sheet/atlas and metadata.
- PNG sequences, APNG/WebP/GIF as supported.
- Frame tags and animation names.
- Pivot/origin, trim, padding, dimensions, durations and loop metadata.
- Pixel-art exactness.
- Export validation, contact sheets and deterministic hashes.
- Godot/Unity/generic adapters only with real import tests.

**Acceptance:** exported files reopen in independent validators; frame order/timing/pivots/alpha are correct; no overlays; cancel and destination-safety tests pass.

### Gate 9 — Artist usability and release qualification

- Recruit a small diverse panel: beginner, illustrator, sprite/pixel artist, experienced rig animator and game developer.
- Test representative tasks without giving a tutorial first.
- Measure time to first movement, task completion, wrong selections, corrections, undo usage, perceived workload and ability to reopen/edit.
- Compare against the current traditional rig workflow on the same assets/tasks.
- Fix observed friction rather than optimizing for a vanity metric.
- Independent read-only architecture/security/UX review.
- Full browser, desktop, persistence, export and regression suite.
- Performance profiling on RX 6700 XT/Windows and at least one CPU-only fallback machine if available.
- Installer/signing/clean-VM remain separate release gates; do not claim production readiness without evidence.

---

## 12. Required test corpus and adversarial cases

Use the existing private corpus under the configured `FposerLabs` location read-only for originals. Keep derived results, masks, contact sheets, metrics and reports in the designated ignored reports area. Never commit private character art, user source images, model weights, credentials or caches.

Add/generated synthetic fixtures for:
- Layered anime/humanoid character.
- Flattened cartoon character on transparent background.
- Character on flat green/blue/white/textured background.
- Hair, thin line art, translucent accessories.
- Overlapping arms, crossed limbs, hands behind body.
- Missing hidden pixels and large disocclusions.
- Asymmetric limbs and unusual anatomy.
- Creature with tail/wings/multiple legs.
- Aircraft with propeller, hinged surfaces and wheels.
- Mechanical prop/weapon with rigid components.
- Pixel-art sprite at native low resolution.
- Frame-by-frame walk cycle with changing silhouette.
- Character with weapon/clothing/accessories and attachments.
- Multiple characters in one scene.
- Very large image and many layers/nodes.
- Corrupt/malicious project metadata and oversized model output.

Measure:
- Source hash immutability.
- Mask/region precision only against reviewed ground truth.
- Semantic label accuracy and correction time.
- Handle/pivot placement error.
- IK target error, bend stability and contact drift.
- Deformation artifacts and exposed holes.
- Temporal consistency and deterministic seeking.
- Time to first useful motion and task completion.
- Number of clicks/context switches and corrections.
- Memory, CPU/GPU use, frame latency, export time.
- Project save/reopen and backward compatibility.
- Sprite atlas geometry, alpha, pivot and timing.

Never fabricate ground truth or report unmeasured results as measured.

---

## 13. Engineering and quality requirements

- Strict TypeScript; avoid `any`; validate external/model/project data at boundaries.
- Reuse existing architecture and state management; no duplicate evaluators or parallel persistence formats.
- Keep expensive inference off the UI thread.
- Cache stable lookups; avoid per-frame allocations and unnecessary React rerenders.
- Bound dimensions, bytes, node counts, handle counts, frame counts, durations and recursion.
- Handle cancellation, stale jobs, destroyed workers, missing models and disk errors.
- Use deterministic algorithms for playback, interpolation and export.
- Add structured diagnostics without logging source artwork or secrets.
- Preserve undo/redo semantics across Motion Map, Frame Deck and Advanced editor.
- Accessibility: keyboard operations, visible focus, labels, contrast and non-color-only state.
- No hidden network requests or telemetry.
- Build and test in isolation before merging.
- Run format, typecheck, unit, build, relevant browser E2E, desktop E2E, persistence round trips, export validation and independent review.
- Inspect final diff and verify no unrelated or private files are included.

---



## 13A. Programming-language strategy — mandatory architecture boundary

Read `docs/adr/0006-polyglot-motion-engine-language-strategy.md` before selecting or introducing any language/runtime.

FabPoser already has a proven polyglot application. Do not rewrite or replace it:

| Responsibility | Language/runtime |
|---|---|
| React editor, Motion Map, Motion Board, Beat Strip, Frame Deck, canonical app state and initial Motion Profile/evaluator | TypeScript |
| Interactive viewport and current GPU rendering | Three.js + existing GLSL shaders; WGSL only for a measured WebGPU path |
| Windows desktop host, secure file operations, model cache, process supervision, native TLS, dialogs and recovery | C# / .NET 10 |
| See-through, segmentation, pose estimation, VLM and heavy research inference | Isolated Python workers (respect the pinned Python 3.12 See-through environment) |
| Existing browser-side depth inference | ONNX Runtime Web worker |
| Native codecs / CPU hotspots only after profiling | C++ / MSVC |
| Optional native helper only for a demonstrated need | Rust; not a required rewrite |

### Lobster — investigate for deterministic motion math

Lobster is a candidate for independent prototypes of IK/kinematics, pose transforms, curves, procedural Action Cards, retiming, spring/follow-through, motion path fitting and deformation math. It is statically typed and game/graphics-oriented, with JIT and AOT-to-C++ modes. However, its documented design is standalone-first and does not establish a conventional stable plugin DLL ABI. Begin with a research CLI/worker or a narrowly linked C++ prototype; do not assume direct embedding. It must not replace TypeScript's canonical project model or evaluator without measured evidence.

Official references:
- https://github.com/aardappel/lobster
- https://aardappel.github.io/lobster/README_FIRST.html
- https://aardappel.github.io/lobster/implementation.html

### Goose — investigate for bounded native pixel/buffer kernels

Goose is a candidate for mask dilation/erosion/feathering, alpha/depth conversion, image filters/compositing, connected-component/region passes and bounded background repair. Its no-heap/compiler-managed data-stack memory model, C output/extern-C interoperability and isolated worker-thread model create integration constraints. Begin with a standalone worker and a versioned binary IPC protocol; do not assume a stable drop-in C# plugin ABI. Do not use it as the editor, AI runtime, renderer or primary persistence format.

Official references:
- https://github.com/aardappel/goose
- https://github.com/aardappel/goose/blob/master/docs/command_line.md
- https://github.com/aardappel/goose/tree/master/bench

### Hard rule: benchmark before adoption

Do not introduce Lobster and Goose as production dependencies just because their upstream benchmarks look strong. Build isolated, reproducible prototypes against the existing TypeScript baseline using identical inputs and output contracts. Measure algorithm correctness, cold startup, warm latency, end-to-end IPC/copy cost, throughput, peak memory, binary/install footprint and Windows packaging. Test on the actual Ryzen 5 7600X / RX 6700 XT Windows environment and CPU fallback. Distinguish upstream numbers from FabPoser measurements. Promote neither, one or both only when each independently shows a material end-to-end benefit and passes reliability, licensing, CI and fallback gates.

Create `docs/research/v011-language-runtime-evaluation.md` and isolated `tools/language-spikes/lobster/` and `tools/language-spikes/goose/` only after confirming compiler/build requirements. No app integration, installer payload change or automatic download during the research spike.

The full ownership matrix, workload suite, IPC contract, promotion gates and deliverables are defined in ADR 0006. This language strategy does not change the Motion Map product UX: users should never need to install, learn or write Lobster/Goose code to animate artwork.

## 14. GitHub progress tracking — mandatory ongoing protocol

The user explicitly wants GitHub to remain the source of truth as OpenCode and the user iterate.

1. Continue using the existing v0.11 feature branch and PR #2 unless repository inspection proves it was merged/closed or the branch is irreconcilable. Do not create competing PRs.
2. Keep this directive, ADR 0005, `docs/research/v011-motion-map-ux-and-model-research.md`, `docs/research/animation-model-registry.md`, `docs/IMPLEMENTATION-ROADMAP.md`, `docs/ROADMAP.md`, `docs/EXECUTION-STATE.md` and evidence index synchronized.
3. For every meaningful implementation increment, commit focused changes with descriptive messages and push normally to the existing branch. Never force-push.
4. Update PR #2 description/checklist with completed gates, commit references, evidence links and remaining limitations. Add concise PR comments when a material architecture or test decision needs a durable discussion record.
5. Update issue #1 with milestone status and link to PR #2/directive; keep the issue open until the overall product direction is delivered.
6. Record each phase as Not started / In progress / Implemented / Verified / Blocked. “Implemented” is not “Verified”.
7. Store test JSON, screenshots/contact sheets, benchmarks, model pins, hashes, hardware/runtime, exact commands and reviewer dispositions in `docs/evidence/`. Keep private source images and model weights ignored.
8. If CI fails, investigate the first failing root cause, fix it, rerun, and record the final result. Do not suppress tests, add broad retries, skip assertions or mislabel a fallback as GPU success.
9. If the local environment cannot run a required model or hardware backend, record it as Not verified and provide a reproducible test plan. Do not download huge weights or install system dependencies without checking disk, environment and license first.
10. Preserve unrelated user changes and untracked files throughout every worktree/branch operation.
11. At the end of each session, provide a concise report: branch/head, commits pushed, PR status, phase status, exact tests/results, evidence paths, unresolved blockers and next action. Update GitHub before reporting.
12. Keep the PR open until its implementation and acceptance gates are actually met. Do not merge without green required CI and review. Do not claim release readiness from local tests alone.

### Progress ledger template

| Gate | Status | Evidence | Remaining |
|---|---|---|---|
| 0 Repository/release reconciliation | Verified | Branch/PR/CI/working-tree audit this session; existing user untracked files preserved; pre-slice CI run `51614400705` on `491678e` passed web + Windows; docs-only head `2975ec6` exposed a software first-paint flake now patched | Merge/CI closeout tracked in PR #2; do not claim clean-VM or production signing |
| 1 Motion Profile + persistence | Verified | `sceneGraph.ts` additive `fabposer-motion-profile` v1 strict sanitizer, `motionMap.ts`, 12 unit tests + binary v5 save/reopen E2E, legacy scene `[]` compatibility; `docs/evidence/v011-motion-map-e2e.json` | More semantic roles (custom/flexible), per-handle confidence/approval UI, artist rename, generated-rig reconciliation and optional per-project mode override |
| 2 Canvas Motion Map | In progress | Artist mode default hides bone hierarchy; Body/Head/Hand/Foot handles on canvas, direct hand drag through existing two-bone IK, contextual bend, Stay in Place planted contact through Body movement, undo, save/reopen, Advanced rig-editor interop (`18/18` E2E; screenshots `v011-motion-map-*.png`) | Flexible curve/spline controls, broader template-specific controls, artist rename/custom handle authoring; full independent artist usability panel |
| 3 Motion Board + Beat Strip | Not started | — | Pose cards, reorder/retime, Beat Strip drag timing, canonical key conversion, save/reopen |
| 4 Frame Deck + hybrid | Not started | — | Cels, onion skin, pixel-perfect mode, tags, hybrid rig+drawn frames |
| 5 Motion Recipes + Action Cards | Not started | — | Versioned MotionRecipe schema, built-in actions, Motion Memory remap preview |
| 6 AI setup adapters | Not started | — | Model registry/licence/hardware gates, optional Qwen3-VL/SAM3/DWPose adapters; no weights downloaded |
| 7 Reference motion/refinement | Not started | — | Reference import/landmark extraction, retime/refinement, provenance |
| 8 Sprite/game export | Not started | — | Sprite sheet/atlas metadata, APNG/WebP/GIF, pivots/tags, import validation |
| 9 Artist usability/release qualification | Not started | — | Human panel, comparative tasks, performance on this host and CPU-only fallback, release gates |

Update statuses only with evidence. Do not mark future phases complete because the existing rig engine already exists.

### Progress update — 2026-12-25 — first Artist-mode vertical slice

- **Delivered on branch:** typed persistent Motion Profile v1 (`fabposer-motion-profile`), stable semantic handles `mhandle:body/head/hand.l/hand.r/foot.l/foot.r`, Artist mode default, direct canvas hand drag mapped to existing two-bone IK, contextual bend preference, Stay in Place scene/source contact pin, Body direct drag, Head bone-rotation drag path, Settings-based searchable Advanced controls/return to Artist, existing RigEditorPanel access on same data, binary v5 save/reopen, rig/node/bone cleanup and undo.
- **Local verification observed:** format/typecheck PASS; Vitest **54 files / 373 tests**; build 97 modules; desktop build 0 warnings/errors; Motion Map E2E **18/18**; v0.10 Animation E2E **43/43**; v0.11 Animation E2E **45/45**; built desktop Animation Lab smoke **12/12**. Evidence: `docs/evidence/v011-motion-map-README.md`, `v011-motion-map-e2e.json`, `v011-motion-map-{artist,hand-dragged,reopened,advanced}.png`.
- **Not yet verified/claimed:** final Windows/Linux CI for the slice commit is pending; independent read-only review of this slice and human artist panel are not yet completed; no Motion Board/Frame Deck/AI models/new weights were added. See PR #2 and `docs/evidence/v011-final-regression.md` for exact CI state.

---

## 15. First execution request to OpenCode

Start immediately with Gate 0. Inspect the live branch and PR state, all local changes and the actual code. Verify the latest CI result for PR #2. Read ADR 0005 and the research/model registry in full. Produce a precise gap matrix mapping the existing v0.11 skeletal implementation to Motion Map requirements.

Then, if the branch is healthy, implement the smallest useful vertical slice of Gate 1 and Gate 2:
- typed persistent Motion Profile with stable semantic handle IDs;
- one visible hand handle on the animation canvas;
- dragging it invokes the existing two-bone IK solver;
- the bone tree stays hidden in Artist mode;
- save/reopen preserves the handle and user correction;
- Advanced mode opens the existing rig editor without data conversion.

Do not attempt all nine gates in one pass. Do not add/download AI weights in this first slice. Keep manual mode fully functional. Add focused tests before implementation, run the full relevant regression suite, update evidence and GitHub, and then continue to the next smallest independently verifiable increment.

**The deliverable is not a document-only plan. It is a working, tested, incrementally shipped artist-first animation workflow.**
