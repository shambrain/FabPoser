# FabPoser — AI-assisted artwork-to-animation product vision

**Research snapshot:** 2026-12-24  
**Planning base:** main at 6f4716e62385e4977f8924811249254474626dcd (v0.9.2)  
**Status:** research and architecture proposal only. This document does not claim production implementation.

## Product promise

**Turn finished artwork into editable motion. Keep the original art.**

FabPoser should grow from a local-first 2D/2.5D illustration-to-camera editor into a multi-purpose artwork-to-animation and sprite-production studio. This expansion is additive. The existing editor, renderers, project loading/saving, layer editing, model manager, exports, security and recovery behavior remain the stable foundation.

A user should be able to import one PNG, click an aircraft, character, weapon, hat or other object, let FabPoser separate it into editable parts, move it in the viewport, record motion, preview it, capture camera angles and export a sprite sheet or animation. Advanced rigging, timeline and graph workspaces are available when needed, but they are not the default experience.

## Product design rules

1. **Preserve the source.** Imported artwork remains immutable. Masks, cutouts, repairs, meshes, rigs, motion and generated views are derived assets with provenance, confidence and undoable edits.
2. **One scene model, multiple rig strategies.** A person does not rig like an aircraft, hat, sword, car, animal or landscape.
3. **Viewport-first authoring.** Select an object and drag it. Record the movement. Use the detailed timeline only when needed.
4. **Simple by default, deep on demand.** Motion recipes, direct manipulation and a few clear controls. Full timeline, curves, nodes, weights, constraints and scripting remain available in advanced mode.
5. **Do not fake 3D.** A depth-displaced plane gives parallax and bounded camera orbit; it cannot expose true unseen sides or back geometry. Label 2.5D, generated views and true 3D distinctly.
6. **Review is part of automation.** Show uncertain masks, joints and occlusion. Allow click-to-correct. Never promise perfect automatic rigging.
7. **Local-first.** No source artwork upload or remote inference without explicit per-job permission. Model use, downloads, licenses, hardware and storage remain transparent.
8. **No lock-in.** Keep canonical FabPoser scene and animation data independent from exporters and optional external tools.
9. **Protect existing progress.** New animation modules must not destabilize v0.9.2. Use an isolated workspace/feature boundary and additive project-schema migration.
10. **Measure before adopting.** No model, app, library or upstream code is integrated solely because a demo looks good.

## A. Still artwork becomes a selectable scene

Inputs should include transparent PNG, PNG with solid/chroma backdrop, flattened illustration, layered PSD/PSB, OpenRaster, SVG, Aseprite file, sprite sheet and scenery.

Detect:
- Background and foreground.
- Distinct objects: character, aircraft, weapon, hat, accessory, prop, furniture, vehicle, effects and scenery.
- Character parts: head, torso, upper/lower arms, hands, legs, feet, hair, clothing, face, wings and tail.
- Attachments and contact relationships: a hand holds a weapon; a hat attaches to a head; a wheel belongs to an aircraft.
- Occlusion order and likely pivots.
- Optional text, logos, line-art and effects that should remain distinct.

Each result becomes a named editable scene node with stable ID, parent hierarchy, source asset/hash, editable alpha mask, bounds, pivot, anchor, transform, draw order, attachment, visibility, lock, opacity, depth, confidence, provenance, rig mode, optional mesh and per-object animation tracks.

Clicking the object on the canvas selects its node. Clicking the layer selects the object. Rename, lock, hide, duplicate, isolate, reorder, attach, detach, rig and animate should be discoverable from the same object context.

## B. Background removal and clean separation

Use two complementary approaches.

### Deterministic chroma key
- Detect likely uniform/near-uniform backdrop colors.
- Let the user sample one or more colors.
- Provide tolerance, smoothness, edge radius and spill suppression.
- Preserve similar hues that belong to the subject.
- Use edge-aware matte refinement and color decontamination.
- Support blue, green, white, black and custom solid backgrounds.
- Display before/after, alpha checkerboard and edge zoom.
- Keep raw alpha and edited alpha separate.

### AI segmentation and matting
- Suggest objects and masks using text, point, box or click prompts.
- Combine open-vocabulary object proposals with promptable segmentation and dedicated matting.
- Evaluate anime/illustration, game art, photo, mechanical object and scenery categories separately.
- Keep multiple hypotheses where ambiguous.
- Provide brush/erase/refine, feather, hole repair and edge decontamination.
- Never destructively remove the original background.

A color key is not a universal replacement for AI matting; AI segmentation is not a universal replacement for a clean chroma key.

## C. Hidden-region reconstruction

When an object is separated, the source image may not contain pixels behind it. A cutout alone creates a hole.

Add an explicit **Repair Behind Object** stage:
- Detect newly exposed holes.
- Offer clone/patch, nearby-pixel synthesis and optional generative inpainting.
- Keep repaired background as a separate derived layer.
- Preserve editable masks and repair history.
- Compare original and repaired composite.
- Mark generated pixels as generated, never source-original.
- Allow user-supplied alternate views to replace estimated regions.

This matters when a hat moves away from a head, a weapon moves away from a hand, or a wing rotates away from the body. Otherwise the old silhouette remains burned into the background.

## D. Rigging strategies by object type

### Humanoid, anime and creature

Offer three levels:

- **Rigid cutout:** one sprite per part attached to a bone/pivot. Fast and robust for simple game sprites.
- **Hybrid rig:** rigid head/torso/hand/foot pieces plus flexible mesh deformation for shoulders, elbows, knees, clothing, hair, tails and wings. Default recommendation for many single-image characters.
- **Mesh rig:** triangulated weighted mesh with smooth bending, pin constraints, holes and local deformation. More expressive but more susceptible to texture stretching.

Automatic pipeline:
1. Detect character and visible parts.
2. Infer joints and landmarks.
3. Generate editable cutouts.
4. Establish occlusion and draw order.
5. Generate skeleton and candidate mesh.
6. Estimate weights.
7. Generate neutral/rest pose.
8. Validate extreme poses and intersections.
9. Provide correction for masks, pivots, joints and weights.
10. Save rig and quality report.

Later support IK/FK, constraints, joint limits, pose presets, mesh pinning, spring/hair/cloth secondary motion, face parameters, expression swaps and retargeting.

### Aircraft, vehicles and mechanical objects

Do not force a human skeleton. Use an articulated rigid-object rig:
- Main fuselage/body.
- Wings and ailerons.
- Elevator and rudder.
- Propeller/turbine.
- Landing gear and wheels.
- Doors, hatches and cockpit parts.

Infer likely hinges/pivots from shape and mechanical priors. Let the user click and adjust the hinge. Provide axis constraints, angle limits, parent-child transforms, linked motion, spin, oscillation and simple physics. Use existing depth/camera pipeline for 2.5D orbit. For true rear/side views, request reference views or a 3D proxy workflow.

### Props, weapons, clothing and accessories

Use rigid transforms and attachment points:
- Hand grip, socket and holster.
- Head attachment for hats, ears, horns and hair accessories.
- Back/shoulder attachment.
- Clothing pinning and optional cloth mesh.
- Independent visibility, opacity, depth, draw order and local pivot.

Parent-space motion allows a weapon to follow a hand but also be detached and keyframed independently.

### Animals, birds, wings and tails

Use anatomy-specific skeleton templates and pose/landmark estimation. Support hybrid rigid/mesh deformation, wings, tails, ears, jaw and feet. Avoid human-only assumptions.

### Scenes and backgrounds

Use a scene graph with depth layers and 2.5D parallax:
- Foreground/midground/background segmentation.
- Independent camera parallax.
- Pan, zoom, tilt and dolly camera tracks.
- Particle/environment motion.
- Optional multi-plane depth.
- Scene templates and reusable camera moves.

## E. Animation authoring: hide complexity without removing power

### Default user workflow

1. **Separate** — detect objects/parts and build editable layers.
2. **Rig** — one-click suggested rig based on object type.
3. **Choose Motion** — Idle, Walk, Run, Fly, Turn, Bounce, Spin, Open/Close, Recoil, Hover, Wave or custom motion recipe.
4. **Move & Record** — drag the selected part/object in the viewport; FabPoser records keyframes.
5. **Preview** — Play, loop, speed and duration.
6. **Export** — sprite sheet, PNG sequence, GIF/APNG/WebP, transparent video or 2.5D/3D output.

Do not force users to understand a dopesheet before they can create a basic animation.

### Motion recording

Provide two complementary modes:
- **Auto-Key:** changes to an object transform, bone pose, camera or property at a playhead time create/update a keyframe.
- **Record Pass:** press Record, manipulate objects/camera in the viewport, and capture timestamped transform samples as editable keyframes.

Also provide pose snapshots, duplicate/mirror pose, interpolation between poses, independent object and camera tracks, camera/view-state keys, turntable capture (8/16/24/36 steps), hold/linear/smooth/Bezier interpolation, loop/ping-pong/reverse, clip speed/duration, frame rate and exposure, optional hand-corrected frame-by-frame cels, optional onion skin (off by default), a simple timeline by default, advanced dopesheet/curve editor on demand, animation clips, pose library and markers/events.

### View capture is not actual 3D

Locking a camera at selected angles records different renders; it does not create unseen geometry. Store each capture as a camera sample, not a complete 3D mesh.

Allow front/back/left/right/top reference images for better multi-view models. A single source image may generate an approximate 3D proxy or inferred view, but label it as AI-generated/estimated and preserve the source separately.

## F. 2D, 2.5D and 3D architecture

Use three render paths with a shared scene/animation model:

1. **2D sprite/cutout renderer:** layers, rigid transforms, mesh deformation, skeleton and frame sequences.
2. **2.5D renderer:** existing depth-mesh renderer, per-object depth planes, camera orbit/parallax and view capture.
3. **3D proxy renderer:** generated/imported mesh, materials, camera, lights, skeleton and glTF/GLB export.

Share animation concepts (time, tracks, clips, constraints and object IDs) where possible. Do not make 2D projects depend on 3D models or heavy ML libraries.

Image-to-3D stages:
- Single-view model creates an approximate textured proxy.
- Multi-view model uses front/back/left/right references to reduce ambiguity.
- Imported/created mesh can then use a 3D auto-rigging model.
- Keep generated mesh/texture/skeleton as separate derived assets.
- Validate geometry, UVs, materials, normals, topology and scale.
- Provide manual correction and glTF/GLB export.
- Heavy 3D inference runs in isolated workers, never the main UI thread.

## G. Canonical data model and compatibility

The v0.9.2 baseline uses binary .fabposer project schema v5, a nested layer scene graph and immutable asset references.

Do not modify v5 in place or risk existing projects.

Design an additive animation/scene schema (likely v6) with:
- Scene object nodes and attachments.
- Stable IDs and source provenance.
- Per-object transforms, pivots and depth.
- Masks/cutouts/repair assets by hash.
- Rig profiles, bones, constraints and per-vertex weights.
- Deformation mesh topology and UVs.
- Animation clips, tracks, keyframes and interpolation.
- Camera/view tracks.
- Frame rate, frame durations, tags and export settings.
- Model/tool provenance and quality reports.

Implement versioned migration and round-trip tests from v5. Animation data must be addable without changing original source bytes or breaking older-project readers. Avoid giant JSON/base64 strings; follow existing binary v5 architecture.

## H. Interoperability and export

Canonical FabPoser data remains authoritative. Evaluate adapters for:
- PNG sequence.
- Sprite sheet PNG + packed JSON (frame rectangles, duration, pivot/origin, trim, padding, tags, animation names).
- Grid sprite sheets and packed atlases.
- GIF (useful preview, not preferred high-fidelity alpha format).
- APNG and animated WebP.
- Transparent WebM and MP4 through a reviewed FFmpeg integration.
- glTF/GLB for 3D/2.5D where supported.
- Aseprite-compatible sheet metadata and frame tags.
- Spine JSON/binary compatibility only where format/license/version support is clear.
- DragonBones, Godot Skeleton2D, Unity 2D Animation, PixiJS and Phaser outputs.
- OpenRaster/PSD import/export where validated.
- Optional Lottie export for compatible vector animation.

Test every export by reopening it in a known consumer or independent parser. A successfully written file is not automatically a valid interoperable export.

## I. Research: reference tools and what to learn

### Professional and independent animation systems

| Product | Learn from it | FabPoser approach |
|---|---|---|
| Spine | Bone animation, weighted meshes, IK, dopesheet, skins, attachment swaps, mixing and runtime export | Strong reference for game character rigging and runtime data |
| Toon Boom Harmony | Deformers, bone deformers, nodes, compositing, rigging and exposure sheets | Study depth; hide complexity behind simple workflows |
| Moho Pro | Smart Bones, Vitruvian bones, FK/IK, mesh, physics and 2.5D/3D camera | Study angle changes, corrective deformation and approachable controls |
| Live2D Cubism | Parameters, warp/rotation deformers, face/eye/mouth rigs and physics | Anime face/expression workspace and parameterized poses |
| OpenToonz Plastic | Mesh + skeleton deformation from a drawing | Open-source rigging/deformation reference |
| Aseprite | Frame/layer/cel/tags, timing, onion skin, sprite sheets and CLI | Sprite production/frame export workflow |
| Blender | Grease Pencil, armatures, 2D-in-3D, keyframes, modifiers and 3D output | Optional advanced 3D/2D bridge, not mandatory UI |
| Rive | State machines, interactive motion, bone/mesh binding and runtime thinking | Export/runtime and simple interactive animation inspiration |
| Synfig | Open-source vector tweening, bones and layers | Open-source reference for curves, vector tweening and deformers |
| Godot 2D | Skeleton2D, Bone2D, Polygon2D and engine runtime integration | Validate actual game-engine integration |

Rigby2D is a major current reference and potential interoperability target. Its published v0.6.2 package identifies MIT OR Apache-2.0 code licensing. Inspect repository notices, demo/assets licensing, format/runtime compatibility, tests and actual implementation before code reuse. Do not make FabPoser a thin wrapper or fork.

2DAutoRigger is a useful pipeline reference: ingest, matte, pose, parts, a user refinement gate, cutouts, skeleton, mesh, weights and export. Its core is Apache-2.0 but optional plugins have separate licenses. Audit every adapter and checkpoint separately.

### AI backend candidates

| Task | Candidate | Initial role and caveat |
|---|---|---|
| Open-vocabulary regions | GroundingDINO | Candidate generator; evaluate on anime, vehicle and prop art |
| Promptable masks/video | SAM 2 / SAM 3 | Candidate masks and tracking; SAM 3 uses Meta's separate SAM License and gated weights; no default bundle without review |
| Foreground matting | BiRefNet and alternatives | Evaluate alpha/edge spill; recent BiRefNet-V2 benchmark checkpoints do not establish a ready general-purpose matte model; check DINOv3 terms where included |
| Pose landmarks | RTMPose / DWPose | Human/animal proposals; stylized/anime validation required |
| Object/part parsing | Human parsing and domain models | Body parts and stylized labels; manual edit/fallback needed |
| Inpainting/hidden repair | LaMa and compatible alternatives | Optional repair of holes after separation |
| Frame interpolation | FILM and alternatives | Optional preview smoothness; evaluate ghosts/warping |
| Motion/video transfer | Wan-Animate and other models | Research-only until weight/license/commercial terms and identity quality are verified; do not replace deterministic rig animation |
| Image-to-3D | Stable Fast 3D, TripoSR, Hunyuan3D, TRELLIS.2 | Optional proxies; different GPU/license requirements |
| 3D rig/skin weights | UniRig / SkinTokens / TokenRig | Input is a 3D mesh, not flat PNG; candidate after image-to-3D |

Important findings:
- SAM 3 has Meta's SAM License, not blanket Apache/MIT licensing; weights are gated. Treat as optional adapter with precise license handling.
- BiRefNet-V2's current benchmark weights must not be described as ready general foreground-matting weights. Verify checkpoint components and DINOv3 licensing.
- Stable Fast 3D has a Stability AI Community License, including revenue/enterprise thresholds. Do not treat it as unrestricted MIT.
- TRELLIS.2 documents Linux + NVIDIA >=24 GB as its tested environment; not a default for RX 6700 XT/Windows.
- SkinTokens/TokenRig targets 3D mesh auto-rigging and lists NVIDIA >=14 GB requirements; not PNG-to-rig.
- Wan-Animate/MimicMotion must not become commercial production defaults without exact code/weight license review. Video generation can drift from source identity and lines.

All model adapters require exact revision, artifact hashes, model-card URL, code/weight license, runtime, hardware matrix, memory estimate, reproducibility, and uninstall/cleanup policy in Model Library. No model weights are committed or silently downloaded.

## J. ArtCraft applications: companions, not hidden dependencies

The user's ArtCraft Launcher already includes AniCraft, Craft Anything, LightCraft, VectorCraft, TextureCraft, PhotoCraft and FigCraft.

Evaluate installed builds and supported CLI/JSON/MCP interfaces. Do not reinstall and do not assume every app is production-ready.

- **AniCraft:** early-alpha vector animation reference. Inspect timelines, keyframes, classic tweens, easing, shape tweens, symbols, masks and export. Useful workflow reference/companion; not a raster rigging substitute without proof.
- **PhotoCraft:** evaluate layered PSD/PSB, masks and object/subject selection for import/export or companion editing.
- **VectorCraft:** evaluate optional vector tracing of clean hard-edged assets; do not vectorize painterly art by default.
- **TextureCraft:** evaluate UV/PBR painting and baking for generated/imported 3D proxies.
- **LightCraft:** optional non-destructive color correction and subject/background masks.
- **Craft Anything:** use for evidence-backed local tool inspection and reproducible app evaluation when supported.
- **FigCraft:** use existing authorized integration for actual editable design source. v0.9.2 integration was restricted to another automation root. Do not bypass; obtain supported workspace authorization or document exact blocker.

No ArtCraft app is an undocumented required runtime. Prefer documented interchange and optional companion workflows.

## K. Templates and project starting points

Add a discoverable **New Animation Project** library, separate from existing project-open behavior.

Initial template families:
- Game sprite character: idle, walk, run, jump, hit, attack, death.
- Anime/illustration: idle, blink, breathing, hair motion, expressions, pose, turntable.
- Creature: idle, walk, wing flap, tail motion, bite/roar.
- Aircraft: propeller/turbine, banking, turn, landing gear, takeoff/landing.
- Vehicle: wheel spin, suspension, steering, doors/hatches.
- Props/accessories: spin, bounce, recoil, attach/detach, open/close.
- Scene/environment: parallax, camera pan/dolly/zoom, ambient elements.
- Pixel art: frame/cel workflow, tags and nearest-neighbour output.
- 2.5D turntable: camera capture at selected angle steps.
- 3D proxy: imported/generated mesh, material, rig and camera.

Templates create structure and motion without silently replacing imported art. Include neutral pose, default camera, frame rate, duration and export profile.

## L. Quality benchmarks and FposerLabs

Local corpus:

C:\\Users\\Administrator\\Documents\\GitHub\\FabPoser-main\\FposerLabs

OpenCode must inspect it without modifying source files. Preserve original artwork and folder structure.

All experiments must be written under FposerLabs with:
- Experiment ID and timestamp.
- Original input path and SHA-256.
- Software/model revision and license manifest.
- Runtime/provider/hardware/driver.
- Parameters and seed.
- Output masks/layers/mesh/rig/animation and screenshots.
- Timing, memory/VRAM and failure logs.
- Human correction count and measured quality.
- Before/after comparison.
- Reproduction command.

Build a validation matrix: transparent characters, aircraft and props; blue/green/white/textured backgrounds; anime art with hair/accessories/weapons; overlapping limbs; hinged aircraft surfaces; vehicles/animals/scenes; small details, thin line art and translucency; multiple objects and heavy occlusion.

Measure segmentation IoU/Dice only where ground truth exists, boundary F-score, alpha error, source/hash preservation, missed/merged/split objects, naming accuracy, pivot error, joint plausibility, deformation artifacts, occlusion failures, temporal consistency, export parity, time-to-first-motion and correction effort.

Create ground truth only through reviewed annotations. Never invent scores. Keep private art local and never commit it. Do not train on user art without explicit opt-in. Public external images require source URL, license/usage basis and capture date.

## M. Architecture proposal (subject to code audit)

Proposed boundaries, not mandates:
- src/scene/ — object model, attachments, pivots, hierarchy and selection.
- src/segmentation/ — adapters, candidates, matting, keying, refinement and confidence.
- src/rigging/ — profiles, bones, joints, constraints, meshes, weights and validation.
- src/animation/ — timebase, tracks, keyframes, clips, interpolation, autokey, record passes, events and recipes.
- src/renderer2d/, src/renderer25d/, src/renderer3d/ — separate render paths.
- src/exporters/animation/ — sprite sheets, sequences, video and runtime adapters.
- Isolated Python workers/native services for heavy AI inference.

Inspect existing code and choose the smallest architecture that reuses it cleanly. Core animation is deterministic and independent of AI. AI suggests masks, names, joints, meshes, weights, poses or motion recipes; canonical renderer plays authored data deterministically.

## N. Delivery plan — sequential gates

### Phase 0 — research, installed-tool audit and baseline protection

No production-code changes. Verify current GitHub main, CI, local working tree, v0.9.2.1 progress, schema v5, existing tests and user files. Inspect FposerLabs and installed ArtCraft apps through supported interfaces. Audit Rigby2D and 2DAutoRigger source/license/format/tests. Produce source-cited architecture comparison, model capability/license matrix, performance baselines and exact implementation plan. Create FposerLabs experiment folders. Produce FigCraft design plan.

### Phase 1 — scene intelligence and object extraction

Additive scene object layer; detect/select/rename objects; chroma key; AI masks; automatic object/part naming; manual refinement; occlusion order; hole repair. Preserve image hash and v5 compatibility. No animation UI yet.

### Phase 2 — non-destructive object editor and 2.5D controls

Click-to-select object, independent pivot/transform/depth, lock, visibility, attachment/parent, per-object preview and local depth. Add aircraft/prop/character profiles. Test depth consistency and occlusion gaps.

### Phase 3 — deterministic animation core

Versioned additive schema (likely v6), tracks, keyframes, timebase, interpolation, clips, loop, markers/events, autokey, record pass, undo/redo, camera/object tracks and deterministic export. First motion recording works for rigid objects before skeletal deformation.

### Phase 4 — auto-rigging and mesh deformation

Humanoid/animal/vehicle/aircraft/prop profiles; landmark/part inference; joints, bones, constraints, IK/FK, topology, weights, pins and quality checks. Include correction UI and rig validation motions.

### Phase 5 — motion recipes and advanced animation

Motion cards; pose library; idle/walk/run/fly/turn recipes; face/viseme parameters; spring/secondary motion; optional graph/curve workspace; frame-by-frame cels and optional onion skin.

### Phase 6 — sprite production/export and templates

Animation template gallery; tags/clips; packed/grid sprite sheets and metadata; PNG sequence; GIF/APNG/WebP; transparent video and engine interchange. Independent round-trip validation.

### Phase 7 — 3D proxy and multi-view workflow

Optional single/multi-view image-to-3D; mesh/UV/material validation; import and mesh auto-rig; turntable capture; 3D camera/lights and glTF/GLB. Hardware capability gates and approximation labels.

### Phase 8 — motion transfer and advanced AI

Evaluate video-driven motion transfer and interpolation as optional separate tools. Preserve deterministic rig track and generated-video track as distinct data products. Require license gate, temporal identity evaluation, local/remote consent and comparison UI.

Each phase has its own branch, acceptance tests, evidence and merge decision. Never attempt all phases in one massive implementation.

## First acceptance demo

A user opens a transparent aircraft PNG from FposerLabs:
1. FabPoser identifies the aircraft and major mechanical parts.
2. Each part is a selectable named layer with a plausible pivot.
3. The user corrects one wrong mask or hinge.
4. User selects a simple propeller + banking motion.
5. User drags aircraft/bank control while recording.
6. User plays motion and captures 8/16 view angles with locked camera.
7. User exports a packed sprite sheet plus JSON and a PNG sequence.
8. Project reopens with identical source hash, masks, rig and animation.
9. Evidence report records each model/tool, revision, parameter, metric and manual correction.

A second demo uses an anime character with hair, hat and weapon: object/part separation, attachment points, hybrid rig, idle/breathing/hair motion, pose transition and sprite export.

## Sources reviewed

### Professional animation/workflow
- Spine: https://en.esotericsoftware.com/spine-in-depth and https://en.esotericsoftware.com/
- Toon Boom Harmony: https://docs.toonboom.com/help/harmony-24/premium/rigging/rigging/about-rigging.html
- Moho: https://www.lostmarble.com/moho/
- Live2D Cubism: https://docs.live2d.com/
- OpenToonz Plastic: https://opentoonz.readthedocs.io/en/latest/
- Aseprite: https://aseprite.org/docs/basics/ and https://aseprite.org/docs/animation/
- Blender Grease Pencil/armature: https://docs.blender.org/manual/en/latest/grease_pencil/
- Rive: https://rive.app/
- Synfig: https://www.synfig.org/
- Godot 2D skeleton: https://docs.godotengine.org/en/stable/tutorials/animation/2d_skeletons.html

### Open-source rigging/research
- Rigby2D: https://github.com/jaisurya-dev-art/rigby2d
- Rigby2D docs/roadmap: https://rigby2d.com/docs/ and https://rigby2d.com/roadmap/
- 2DAutoRigger: https://github.com/matbn/2DAutoRigger
- UniRig: https://github.com/VAST-AI-Research/UniRig
- SkinTokens: https://github.com/VAST-AI-Research/SkinTokens

### Segmentation/matting/pose
- SAM 3: https://github.com/facebookresearch/sam3
- SAM 2: https://github.com/facebookresearch/sam2
- GroundingDINO: https://github.com/IDEA-Research/GroundingDINO
- BiRefNet-V2: https://github.com/ZhengPeng7/BiRefNet-V2
- DWPose: https://github.com/IDEA-Research/DWPose

### Image-to-3D/motion
- TRELLIS.2: https://github.com/microsoft/TRELLIS.2
- Hunyuan3D: https://github.com/Tencent-Hunyuan/Hunyuan3D-2
- Stable Fast 3D: https://github.com/Stability-AI/stable-fast-3d
- TripoSR: https://github.com/VAST-AI-Research/TripoSR
- Wan-Animate: https://github.com/Wan-Video/Wan-Animate
- FILM: https://github.com/google-research/frame-interpolation

### ArtCraft
- ArtCraft apps: https://craft.wiki/
- ArtCraft MCP: https://github.com/artcraft-mcp/artcraft-mcp

*Source links are a research starting point, not proof that every repository, checkpoint or asset is commercially redistributable. Re-check live revisions, file-level licenses, weight licenses, hardware requirements and maintenance before integration.*
