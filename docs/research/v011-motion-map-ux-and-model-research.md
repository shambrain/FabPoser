# FabPoser v0.11 — Motion Map, artist-first animation UX and AI model research

**Research snapshot:** 2026-12-24  
**Implementation branch:** feat/v0.11-rendered-rig-animation  
**Base:** main at dac7d3c8daea6c8f9767afa11ba3b89a1837c5d0 (v0.10.0)  
**Status:** evidence and architecture recommendations; this document does not claim that Motion Map or the listed AI adapters are implemented or locally validated.

## 1. Decision summary

FabPoser should keep the deterministic rigging, skinning, IK, mesh, keyframe and camera capabilities being developed in v0.11.0, but stop making those implementation structures the default artist-facing workflow.

The new default authoring model is **Motion Map**:

- The artist selects and moves visible artwork, not a bone in a hierarchy.
- FabPoser exposes a few semantic handles such as Body, Head, Left Hand, Right Hand, Left Foot, Right Foot and optional flexible zones.
- Moving a hand solves the internal arm mechanics; moving a foot can preserve ground contact; moving a tail edits a flexible path.
- The internal solver may use bones, IK, pivots, joints, weights, meshes and constraints. Those remain generated/internal until the user explicitly opens advanced controls.
- The saved project retains the high-level Motion Profile as well as the validated generated rig, so reopening does not force the artist back into a bone tree.

The default animation-authoring surface should be **pose-first and board-based**, not a conventional dopesheet-first interface. A traditional timeline, dope sheet, curve editor, rig tree, mesh weights and constraints remain accessible through Settings → Animation → Advanced controls and a contextual “Open advanced rig editor” command.

AI is used to propose masks, names, landmarks, pivots, motion recipes and reference motion. FabPoser’s deterministic scene evaluator and renderer remain authoritative for the final authored animation. AI must never silently replace the source art or turn normal playback into a generation call.

## 2. What community evidence actually says

These are qualitative reports from individual artists and developers, not a representative survey or measured market study. They are useful evidence of recurring workflow friction, not proof that every user has the same problem.

| Date and community source | Reported friction | Product implication |
|---|---|---|
| 2026-06-15, [r/Live2D — Self rigging](https://www.reddit.com/r/Live2D/comments/1u6hddz/self_rigging/) | A beginner asks how to rig a model without experience and says they feel discouraged and lost in the videos they are watching. Replies recommend reading the manual and learning hierarchy conventions. | The application should teach through visible actions and immediate feedback; documentation should be optional reference, not a prerequisite to first motion. |
| 2025-09-02, [r/Live2D — What are annoying things Vtuber model artists do?](https://www.reddit.com/r/Live2D/comments/1n6fejn/what_are_annoying_things_vtuber_model_artists_do/) | Respondents describe both too few and too many layers, missing line work for facial parts, effects that are not separated, and unnamed layers. | Auto-separation must tolerate imperfect source organization, provide clear naming suggestions and let users correct boundaries without learning a prescribed layer schema first. |
| 2024-06-24, [r/Live2D — Art separation while drawing vs afterwards](https://www.reddit.com/r/Live2D/comments/1dna5sm/) | Participants describe post-hoc separation as time-consuming; one response reports spending about three hours separating an almost completed piece. Another recommends separating major areas during drawing when possible. | Support both well-organized layered files and flattened artwork. Do not require the artist to prepare a rig-ready document before import. |
| 2026, [Spine Forum — Tips and suggestions for beginner users](https://ja.esotericsoftware.com/forum/d/30137-tips-and-suggetions-for-beginner-users) | A beginner game team describes repeated re-export/re-import after small changes and uncertainty about why similar animations take very different amounts of time. | Preserve live project iteration, make changes reversible, reduce unnecessary export cycles and make timing controls legible. |
| Spine community, [Modular animations and skins](https://esotericsoftware.com/forum/d/15491-setting-up-modular-animations-for-games) | A developer describes tedious drag/drop work when many attachments/skins are managed in a tree and difficulty keeping context in a single tree panel. | Keep object selection in the canvas and make related controls contextual; avoid forcing repeated trips into one crowded hierarchy panel. |
| 2026-11-03, r/ToonBoomHarmony discussion referenced in the product research conversation | A beginner describes difficulty with a node-oriented workflow and asks for a more straightforward approach; replies compare the learning curves of professional tools. | Keep node graphs and complex compositing/rigging as advanced capabilities, not the first screen. Reconfirm the exact thread and date before quoting it in public-facing marketing. |

### Evidence limits

- Reddit scores, comment counts and anecdotes must not be converted into market-size, retention or productivity claims.
- Reports about Live2D layer preparation may not apply to pixel-art cels, mechanically articulated objects or already-separated PSDs.
- Spine/Toon Boom/Moho users often value the advanced control that beginners find difficult. FabPoser must not remove the advanced path; it must put it behind a more approachable front door.
- A real artist panel is required before claiming that Motion Map is easier than competing tools.

## 3. HCI principles translated into interface requirements

This section draws on established interaction-design literature; it is not a claim that a particular UI is already validated with FabPoser users.

1. **Recognition rather than recall:** show named, visible handles on the character and keep actions near their affected artwork. Do not require remembering IDs such as lower-arm.r or finding hidden end markers.
2. **Direct manipulation:** let the artist drag the hand, foot, head, prop or camera target and see the result immediately. Provide undo and reset beside the action.
3. **Progressive disclosure:** default to a few meaningful controls. Reveal detailed constraints, weights, curves and raw transforms only on request.
4. **Contextual feedback:** put the affected part, its motion state and its relevant controls in the same visual context. Avoid forcing the artist to integrate a canvas, hierarchy tree and remote inspector to understand one operation.
5. **Reversible exploration:** every auto-generated suggestion is a proposal, every accepted change is undoable, and the original source remains recoverable.
6. **Low-friction learning:** use an optional first-run “try moving the hand” exercise, short contextual hints and examples. Do not make a tutorial video or manual reading a prerequisite.
7. **User control:** advanced mode is discoverable through Settings and contextual actions; beginner mode must not remove or corrupt advanced data.

References:
- Nielsen Norman Group, [Recognition Rather Than Recall](https://www.nngroup.com/articles/recognition-and-recall/).
- Ben Shneiderman, [Direct Manipulation: A Step Beyond Programming Languages](https://www.cs.umd.edu/~ben/papers/Shneiderman1983DirectManipulation.pdf).
- Ayres and Sweller, [The Split-Attention Principle](https://link.springer.com/chapter/10.1007/978-1-4419-8126-4_6).

## 4. Tool landscape: learn from each tool, do not clone its whole workflow

Existing research is retained in [animation-studio-landscape-2026.md](animation-studio-landscape-2026.md). The relevant comparison for this design is:

| Reference | Learn from it | What FabPoser should do differently |
|---|---|---|
| Spine | Runtime-aware skeletal animation, IK, weighted meshes, attachment/skin swaps, animation mixing and export | Make the canvas and semantic handles the default; put the bone tree and detailed rig editor in Advanced. |
| Moho | Smart Bones, corrective motion, approachable character posing, mesh and physics | Offer corrective motion and natural posing without requiring users to author the bone/Smart Bone setup manually. |
| Toon Boom Harmony | Deformers, advanced compositing, node graphs and professional scene organization | Keep node/graph power for advanced workflows; do not make it the default learning burden. |
| Live2D Cubism | Parametric face motion, warp/rotation deformers, expressions, physics and anime-specific workflows | Offer semantic face/eye/mouth controls and optional parameter editing while preserving original art and layered imports. |
| Aseprite | Frame/cel/layer/tags, onion skin, timing and sprite-sheet production | Provide a dedicated pixel-art frame mode with exact pixel preservation and frame-tag export. |
| OpenToonz / Synfig | Traditional drawing, deformers, vector tweening and keyframe editing | Support frame-by-frame drawing alongside cutout and pose-based motion. |
| Rive | State-machine thinking and interactive animation authoring | Consider action/state presets as a later export/runtime path, not a requirement for the first Motion Map release. |

Do not copy proprietary source code, runtime libraries, assets or formats without an explicit compatibility and license audit. Interoperability must be proven by independent import/export tests.

## 5. New authoring model

### 5.1 Motion Map

The canvas shows the artwork with a sparse set of semantic controls. A normal character might expose:

- Body / Root
- Head
- Left Hand and Right Hand
- Left Foot and Right Foot
- Optional Hair, Tail, Wing, Jaw or Accessory handles when they are detected or added.

The user sees plain-language labels and colored handle types, not internal bone IDs. A hand handle is a target; the solver computes a valid arm pose using the current hidden rig, limits and attachment relationships.

Additional contextual actions:
- Stay in Place (contact/pin).
- Follow (inherit parent/object motion).
- Bend This Way (choose bend direction).
- Flexible (edit a curve or deformation region).
- Reset Part / Reset Pose.
- Add Handle (place a new control on the artwork).
- Hide Handles (clean preview).

### 5.2 Adaptive internal mechanics

The system must not force every object into a humanoid skeleton.

| Artwork type | Default internal strategy | Artist-facing controls |
|---|---|---|
| Humanoid / anime character | Rigid cutouts plus optional hybrid deformation and 2-bone IK | Body, head, hands, feet, face and optional hair/clothing handles |
| Creature / animal | Anatomy profile, appendage and tail controls, optional mesh zones | Head, feet, wings, tail, jaw and body controls |
| Aircraft / vehicle | Rigid articulated parts, hinge pivots, linked movement and limits | Body, wing, propeller, wheel, door and hinge controls |
| Prop / weapon / accessory | Rigid transform and attachment points | Move, rotate, attach, detach, follow and spin |
| Flexible object | Spline/deformation field or mesh with pins | Root, bend/tangent controls and tip |
| Scene / environment | Layer planes, depth offsets and camera tracks | Foreground, midground, background and camera motion |

The v0.11 skeletal/IK/mesh implementation remains useful as an execution backend. It should not be thrown away. Motion Map must wrap it with a simpler semantic authoring layer.

### 5.3 Motion Profile

Persist a versioned high-level Motion Profile per rigged object. At minimum it should capture:

- Stable object and source asset IDs.
- Semantic part labels and user-renamable names.
- Semantic handles and their source-space anchors.
- Handle roles (root, target, pivot, contact, bend, flexible tip, face parameter).
- Links from handles to generated rig nodes/bones/IK chains/constraints.
- Confidence, provenance and user approval/correction state.
- Flexible zones and deformation intent.
- Object-specific solver profile and default ranges.
- User-authored overrides and correction history.

The profile is not disposable UI state. It must survive save/reopen. The low-level rig can be generated or compiled from the profile, but advanced edits must be preserved as explicit overrides rather than silently lost on regeneration.

### 5.4 Motion Board and new animation framing

The primary animation-authoring experience must not open on a traditional timeline. Design a new system that is genuinely faster for first-time users while retaining standard professional tools.

**Motion Board — pose cards**
- Each card is a captured pose or meaningful moment with a large thumbnail.
- Add Pose captures the current canvas pose.
- Duplicate Pose creates a nearby variant.
- Reorder cards by drag and drop.
- Each card has a human-readable name, duration, hold/transition style and optional marker.
- The user can mirror a pose, blend toward another pose or replace it.
- FabPoser interpolates between cards using the selected motion profile.
- A visual duration width or simple duration handle replaces mandatory numeric frame entry for ordinary editing.

**Beat Strip — timing without a dope sheet**
- A simple strip shows the sequence of moments as blocks.
- Drag boundaries to change timing; stretch a block to hold a pose; compress a block to speed it up.
- Show a lightweight beat/grid guide when useful, but do not require audio or music.
- The user can preview a loop and inspect its start/end seam.
- Frame rate and exact timing remain available in Settings and Advanced.

**Frame Deck — traditional sprite drawing**
- A frame/cel grid for hand-drawn and pixel-art work.
- Add, duplicate, blank, delete, reorder and hold frames.
- Onion skin is an optional toggle, off by default.
- Pixel mode uses nearest-neighbour scaling, integer-pixel positioning and no unrequested subpixel interpolation.
- Support exposure duration, frame tags and loop ranges.
- A user can switch between Frame Deck and Motion Board without destroying either data path.

**Motion Path — draw movement instead of keying every coordinate**
- Draw or drag a path for a hand, foot, prop, character root or camera.
- FabPoser creates a curve/trajectory and solves intermediate poses.
- Provide path easing, start/end pose capture and optional contact holds.
- Generated tracks remain editable and deterministic.

**Action Cards — start from intent**
- Offer Idle, Blink, Breathe, Wave, Walk, Run, Jump, Fly, Turn, Bounce, Recoil, Spin, Open/Close, Hover, Tail Sway and other type-appropriate recipes.
- A recipe is a parameterized starting point, not a one-click claim of perfect animation.
- Allow speed, weight, range, exaggeration, follow-through, loop and duration adjustments using plain language.
- Users can stack or sequence actions and then correct Motion Board poses.

**Advanced Timeline**
- Keep the current timeline/keyframe model and add a dope sheet, graph/curve editor, per-property tracks, events/markers, exposure sheets and advanced interpolation.
- Expose these through Settings → Animation → Advanced controls or a clear contextual command.
- Advanced mode must not be a different project type.

### 5.5 Beginner-first workspace and settings

Default mode: **Artist / Simple**.

The default workspace should contain:
- One large viewport.
- A compact, readable object/part list.
- Semantic Motion Map handles on the artwork.
- A contextual Motion Inspector with only controls relevant to the selected part.
- Motion Board / Beat Strip.
- Obvious Play, Loop, Undo, Redo, Add Pose and Export actions.

Do not show by default:
- Full bone hierarchy.
- IK chain IDs.
- Bone IDs and end markers.
- Per-vertex weight editors.
- Raw matrices and numeric rig transforms.
- Constraint tables, node graphs or dense dope sheets.

Advanced controls must be accessible from:
- Settings → Animation → Advanced controls.
- Contextual “Open advanced rig editor”.
- A searchable command/settings surface where available.

Mode preference should be global, with an optional per-project override. Switching modes changes visibility and tooling, not the underlying data. Do not hide the existence of advanced controls from power users, and do not prompt beginners to enable them unnecessarily.

The empty state must teach the first action with the artwork, not a tutorial modal. Use short inline cues such as “Select a hand and drag it” and make them dismissible. Add an optional guided sample that uses synthetic art and can be reset.

## 6. AI model and adapter candidates

These are candidate roles, not approved downloads. The exact model revision, code license, weight license, dataset/model terms, runtime, hashes, hardware and redistribution rights must be rechecked before integration. No weights may be silently installed or committed.

| Role | Candidate | Why it fits | Constraints and safe disposition |
|---|---|---|---|
| Text/image/video object segmentation and tracking | [SAM 3.1](https://github.com/facebookresearch/sam3) | Text, point, box and exemplar prompts for object masks; video tracking with identity; SAM 3.1 adds joint multi-object tracking. Meta reports up to 16 tracked objects in one forward pass and H100 throughput figures, not a performance guarantee for FabPoser hardware. | Code/weights use Meta's separate SAM License, not blanket Apache/MIT. Gated/custom terms and redistribution must be reviewed. Test on anime, sprites, line art, vehicles and occlusion. Keep as an optional adapter until legally and technically qualified. |
| Human pose/landmark proposals | [DWPose](https://github.com/IDEA-Research/DWPose) and [FASHN ONNX weights](https://huggingface.co/fashn-ai/DWPose) | Whole-body landmark estimation can bootstrap reference-video motion and human pose suggestions. A published ONNX checkpoint is listed with Apache-2.0 metadata. | Primarily trained for human pose, not every stylized/anime proportion or non-human object. Treat model-card/weight licensing separately, pin the exact ONNX artifacts and test output quality on synthetic and licensed art. |
| Natural-language motion assistant and visual scene interpretation | [Qwen3-VL-2B-Instruct](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct) | Small dense vision-language candidate for understanding “make this character wave”, recognizing a selected part and drafting a structured MotionRecipe. The model card lists Apache-2.0. | Not a motion solver. Require strict schema-constrained output, validation and preview; never execute model-generated code. Quantized local inference and AMD/CPU runtime need measurement before claiming compatibility. |
| Reference-video character animation | [Wan-Animate-2](https://huggingface.co/Wan-AI/Wan2.2-Animate-2-14B) and [official repository](https://github.com/Wan-Video/Wan-Animate-2) | Research candidate for generating a reference animation from an input character plus driving video; model card lists Apache-2.0 and a 14B model family. | Large and likely unsuitable as a default on the current RX 6700 XT 12 GB machine without a tested quantized route. Generated RGB frames can change lines, colors, alpha and identity. Research-only; use output as optional visual inspiration or a source of candidate motion to track, never as the authoritative source-preserving animation. |
| Existing depth / anime decomposition | Depth Anything V2/V3 and the existing See-through worker | Reuse depth/occlusion and anime-aware layer separation already in FabPoser. | Do not conflate depth inference with body-part rigging. Keep the manual and no-model path available. |

### 6.1 Recommended AI-assisted workflow

1. A local vision model proposes object names, regions and relationships.
2. A segmentation model creates one or more mask proposals.
3. The user reviews confidence overlays and corrects uncertain masks.
4. Pose estimation proposes landmarks for humanoid/reference-video workflows.
5. A deterministic solver maps confirmed handles to the generated rig and tests reachability/contact.
6. A local vision-language assistant can convert a natural-language request into a typed MotionRecipe or edits to an existing recipe.
7. The user previews, accepts or rejects every suggested change.
8. An optional video-generation model may produce a separate reference preview. It never silently replaces authored frames.

The pipeline must be modular: model adapters do not own the document, renderer or project schema. Missing models must never disable manual animation.

### 6.2 Model Library and hardware requirements

- Every model has a task, family, version/revision, exact repository, commit/hash, code license, weight license, source/data terms, runtime, device/provider, file size, tested dimensions, measured RAM/VRAM, latency, failure modes and uninstall procedure.
- Model downloads are explicit, resumable, hash-verified and user-cancellable. No weights in Git.
- Model Library separates Available, Installed, Research / Restricted, Storage and Diagnostics.
- Display hardware compatibility as **tested**, **partially tested**, **untested** or **unsupported**, never infer compatibility from VRAM size alone.
- Maintain CPU/manual fallback. Test the current Windows 10 / Ryzen 5 7600X / 31.1 GB RAM / RX 6700 XT 12 GB configuration. No assumption that CUDA is available.
- Heavy video models run in isolated workers. Remote inference requires explicit per-job consent and a clear disclosure of what leaves the device.
- Preserve source SHA-256. AI results become versioned derived assets with provenance, confidence and review state.

## 7. Runtime and language research: Lobster and Goose

Lobster and Goose were discussed as possible implementation languages. Neither should become a production dependency just because it benchmarks well or looks attractive.

- [Lobster](https://aardappel.github.io/lobster/README_FIRST.html) is a statically typed, Python-like language with compile-time memory management and a game/graphics orientation. Its implementation documentation says it is designed as a standalone program language rather than a conventional plugin scripting system; C++ extensions or a native process boundary require engineering. Candidate for isolated motion-math prototypes only.
- [Goose](https://aardappel.github.io/goose/) has a distinct memory model and promising published data-layout/image/scene benchmarks, but benchmarks are not FabPoser measurements. Candidate for isolated deterministic CPU-kernel experiments only.
- TypeScript remains the initial authoring/orchestration implementation. C#/.NET remains the desktop process boundary. Python remains suitable for isolated model workers.
- A native language is adopted only after an apples-to-apples FabPoser benchmark proves end-to-end benefit after startup, IPC, buffer transfer, memory and deployment costs.

## 8. Research-based quality gates

Do not define success only as “the model returned a mask” or “the rig validated”.

Measure:

- Time from import to first useful motion for a user with no prior rigging experience.
- Successful first attempt rate without opening a tutorial.
- Number of corrections needed before a plausible pose.
- Number of user-visible controls required for a standard task.
- Mask boundary quality, missed/merged/split parts and hole repair correctness where ground truth exists.
- Pivot/handle placement error and target reachability.
- Contact stability for planted hands/feet.
- Silhouette drift, line-art tearing, seam cracks and texture stretching.
- Source hash preservation, alpha correctness and exact front-view pixel parity.
- Motion timing and loop seam quality.
- Sprite export correctness in independent readers.
- UI responsiveness, memory, worker startup, inference and end-to-end latency on actual hardware.

Build a small human review panel with beginners and experienced 2D artists. Use synthetic fixtures and licensed/public test assets. Private FposerLabs artwork remains local and uncommitted. Do not invent IoU, accuracy or speed values.

## 9. Sources

### Community / workflow reports
- https://www.reddit.com/r/Live2D/comments/1u6hddz/self_rigging/
- https://www.reddit.com/r/Live2D/comments/1n6fejn/what_are_annoying_things_vtuber_model_artists_do/
- https://www.reddit.com/r/Live2D/comments/1dna5sm/
- https://ja.esotericsoftware.com/forum/d/30137-tips-and-suggetions-for-beginner-users
- https://esotericsoftware.com/forum/d/15491-setting-up-modular-animations-for-games

### AI models / technical sources
- https://ai.meta.com/blog/segment-anything-model-3/
- https://github.com/facebookresearch/sam3
- https://github.com/facebookresearch/sam3/blob/main/LICENSE
- https://github.com/IDEA-Research/DWPose
- https://huggingface.co/fashn-ai/DWPose
- https://github.com/QwenLM/Qwen3-VL
- https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct
- https://github.com/Wan-Video/Wan-Animate-2
- https://huggingface.co/Wan-AI/Wan2.2-Animate-2-14B

### Programming language sources
- https://aardappel.github.io/lobster/README_FIRST.html
- https://aardappel.github.io/lobster/implementation.html
- https://aardappel.github.io/lobster/memory_management.html
- https://aardappel.github.io/goose/
- https://github.com/aardappel/goose

### HCI
- https://www.nngroup.com/articles/recognition-and-recall/
- https://www.cs.umd.edu/~ben/papers/Shneiderman1983DirectManipulation.pdf
- https://link.springer.com/chapter/10.1007/978-1-4419-8126-4_6

**License reminder:** a source repository's code license does not establish the license for every checkpoint, dataset, adapter, asset or generated output. Re-open the exact current license/model card and record the precise revision before any download, shipping or commercial distribution.
