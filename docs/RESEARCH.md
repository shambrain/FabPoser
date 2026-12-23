# FabPoser Research: Market, Workflows, Models and Technical Feasibility

**Research date:** 2026-12-15  
**Repository state at research start:** empty public repository; no implementation or existing architecture to preserve.  
**Research scope:** single-image anime/illustration camera control, 2.5D reconstruction, character segmentation, semantic decomposition, image-to-3D, community demand, runtime feasibility and model licensing.

## 1. Executive finding

The user problem is real and already appears in several adjacent communities: asking an image generator for a new angle often changes the character, while single-image depth tools can provide some viewpoint movement but distort or break when the camera moves too far.

The core technique is **not new**. There are already products and research systems for depth-based 2D-to-3D parallax, anime layer decomposition, auto-rigging and single-image 3D generation. However, the research did not identify one mature, local-first desktop editor that combines all of the following into a single still-image workflow:

- Import an existing illustration and preserve it.
- Isolate a character from alpha, a flat-color background or a difficult illustrated background.
- Reconstruct useful depth and, for anime, semantic body-part layers with hidden regions filled in.
- Let the user orbit a camera interactively with mouse controls and inspect the result continuously.
- Allow manual correction of segmentation, depth, layer order and reconstructed regions.
- Export a chosen camera view as a high-resolution transparent image without re-prompting the character.

FabPoser should therefore be positioned as an **anime-aware 2.5D camera and reconstruction studio**, not as a novel image-to-3D model and not as a prompt editor.

The best near-term technical strategy is to combine:
1. A deterministic depth-mesh renderer inspired by Tiefling.
2. Anime-aware decomposition through See-through as an optional high-quality backend.
3. A fast and replaceable segmentation/depth adapter layer.
4. A manual correction and export workflow that is useful even when AI inference is unavailable.

A single 2D image does not contain unseen back/side surfaces or occluded anatomy. No depth model can recover those facts. A 2.5D renderer can provide convincing small-angle movement; wide camera turns require inferred geometry or additional views and must be labeled accordingly.

## 2. User problem and community evidence

### 2.1 Character consistency across angles

A Stable Diffusion community discussion titled [“Best Character Turnaround Method?”](https://www.reddit.com/r/StableDiffusion/comments/1f95aue/) asks how to rotate the same character. The replies discuss pose conditioning, character-turn LoRAs and SV3D/image-to-3D; the thread illustrates that preserving identity across views is a known workflow problem, not simply a matter of finding a better camera prompt.

A second discussion, [“Generating Concept Art with one character from three different angles”](https://www.reddit.com/r/StableDiffusion/comments/1b38l0u/), describes the difficulty of getting front, side and rear views while maintaining consistent shape and identity. These are community anecdotes, not a controlled benchmark, but they directly resemble the pain point FabPoser is meant to remove.

### 2.2 Depth-based perspective is useful but limited

The developer of [Tiefling’s single-image parallax viewer](https://www.reddit.com/r/StableDiffusion/comments/1idxsp9/i_made_a_2dto3d_parallax_image_converter_and/) describes a local browser workflow in which mouse movement changes perspective and a user can export or replace the depth map. In the discussion, the developer explicitly notes that large movement breaks the image, and that distortion can exaggerate features such as noses. The discussion also identifies depth-map expansion, mesh extrusion and inpainting of newly exposed gaps as relevant technical directions.

This is important validation: users value fast, local, interactive perspective changes, but a simple depth map does not provide unlimited camera freedom.

### 2.3 The layer decomposition workflow still has friction

The [Stretchy Studio launch discussion](https://www.reddit.com/r/StableDiffusion/comments/1sjj7ta/free-opensource-tool-to-instantly-rig-and-animate/) describes a workflow in which See-through produces a multi-layer PSD, but artists still need to prepare and rig the output. The discussion specifically calls out manual processing after decomposition and the need for tools that consume the layered PSD.

FabPoser should not try to become a full character animation/Live2D suite in its first release. It should reuse the decomposition ecosystem and focus on the missing camera-and-still-export workflow.

### 2.4 What the discussions establish

- Character identity and style consistency across separately generated views is a genuine pain point reported by users.
- Local depth/parallax camera interaction is already useful and compelling.
- People encounter limits from distortion and restricted movement.
- Anime decomposition alone does not finish the workflow: layer cleanup, depth, rigging and editing still matter.

Do not translate Reddit votes or anecdotal comments into market-size claims. Revalidate the target audience with prototype users after the first working build.

## 3. Existing solutions and competitive landscape

| Project | What it already does | What it does not solve for FabPoser's core user |
|---|---|---|
| [See-through](https://github.com/shitagaki-lab/see-through) | Research system for single-image anime illustration decomposition into up to 23 semantic, inpainted layers, estimated drawing order, anime pseudo-depth and layered PSD output. | It is a decomposition pipeline, not a polished general-purpose interactive camera-view editor/export studio. |
| [Tiefling](https://github.com/combatwombat/tiefling) | Local, browser-based 2D-to-3D depth/parallax viewer using Depth Anything V2. It supports user-provided depth maps and cursor-driven parallax displacement while using a fixed-position perspective camera; its core renderer does not implement full camera orbit. | Generic depth-based parallax, not anime body-part reconstruction or detailed manual semantic layer editing. It acknowledges stretched edge artifacts and bounded useful movement. |
| [ComfyUI-See-through](https://github.com/jtydhr88/ComfyUI-See-through) | Exposes the See-through pipeline as ComfyUI nodes; outputs semantic layers, depth data, preview and PSD, with model-loading/VRAM controls. | Workflow-node integration is not a dedicated artist-facing camera editor with complete source-preserving project management. |
| [Stretchy Studio](https://github.com/MangoLion/stretchystudio) | Imports See-through PSDs and provides auto-rigging, mesh deformation, timeline animation and Spine export. | Its center of gravity is rigging/animation, not a fast camera turntable for exporting a single still. |
| [Anime2.5DRig](https://github.com/852wa/Anime2.5DRig) | Browser-side PSD auto-rigging, depth/parallax head movement, editable anchors and transparent PNG/video export. | Its motion model is a puppet/parallax rig, not a general editable camera reconstruction scene. |
| [ManualPoser](https://github.com/TroyDoesAI/ManualPoser) | Manually manipulates anime character facial expressions, head rotation and body rotation using learned controls. | It targets a constrained character/pose workflow and is not a general image camera-orbit renderer. |
| [3D Photo Inpainting](https://github.com/vt-vl-lab/3d-photo-inpainting) | Research foundation for turning a single RGB image plus depth into layered 3D photo geometry and filling disocclusion regions. | Not a polished current desktop editor and not specialized for anime character parts. |
| [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) | High-end image-to-3D generation that can produce textured 3D assets with complex topology. | Heavy hardware/software requirements and generated geometry cannot promise preservation of the exact original line art. |

### 3.1 The closest direct implementations

**Tiefling is the closest product precedent for fast mouse-controlled depth parallax.** Its README describes a camera-movement option (plane strafe or rotation around a point), but the inspected renderer source at revision `90095524e6f7b7b806e67a7379054c66d1b64a44` initializes a fixed-position perspective camera and applies eased pointer-driven displacement in the vertex shader; the inspected `TieflingView` does not rotate the camera. The repository's README and inspected implementation therefore need to be reconciled by running the upstream app and tracing the active controls before claiming exact feature parity for any advertised orbit option. FabPoser must recreate the verified shader-parallax behavior first, retain provenance for the exact source revision, and implement true pivot-based camera orbit as a separate renderer. The project documents edge stretch and depth-map expansion, which FabPoser can improve with mask-aware, deterministic processing.

**See-through is the closest anime-aware reconstruction backend.** It uses LayerDiff 3D and a fine-tuned Marigold depth model to generate a semantic layered representation. Its own documentation distinguishes layer decomposition from a fully rigged Live2D model: professional rigging, custom deformation meshes, motion curves and physics still require additional work. This makes See-through a strong adapter target, not an entire application to wrap without adding product value.

### 3.2 Product whitespace

The credible gap is the combined workflow:

> One illustration → clean subject/mask → optional anime-aware reconstruction → live mouse-orbit camera → manual repair of depth/occlusion → transparent high-resolution still export.

The app must outperform a loose collection of model demos through workflow quality, predictable output, editability, source preservation, crash recovery, offline operation and hardware fallback.

## 3.3 Tiefling source-code findings: the first renderer to recreate

Upstream source inspected at commit 90095524e6f7b7b806e67a7379054c66d1b64a44 (repository main, inspected 2026-12-15). The repository is MIT-licensed and explicitly credits Depth Anything V2 Small, DepthAnything-on-Browser, ONNX Runtime, Three.js and other dependencies. FabPoser may adapt its own covered code if the MIT copyright and license notice are retained; this does not grant rights to third-party models, assets or samples.

The codebase is small and useful as a functional blueprint:

- The public page and Alpine state manage image/depth inputs, drag/drop, depth quality, focus, sensitivity, render density, idle movement, display modes and fullscreen.
- The renderer creates a dense Three.js PlaneGeometry with UVs and per-vertex depth values, loads the source image as a texture, and applies a custom ShaderMaterial.
- Mouse coordinates are normalized to the viewport and eased toward target values. Vertex displacement is proportional to depth relative to a focus plane, then multiplied by sensitivity and an edge-preservation mask.
- Depth-map expansion dilates nearby depth values to mitigate stretched pixels at the image boundary.
- The inference worker uses ONNX Runtime Web, choosing WebGPU when the API and a compatible model are available, with quantized WASM as fallback.
- The documented input flow supports user-provided grayscale depth maps and Turbo-colormapped depth maps; the renderer converts recognized color depth maps to scalar depth before mesh construction.
- README options include depth map size, depth expansion, camera movement mode, render quality, full/half SBS and full SBS display, plus 3D strength/IPD adjustment.

**Critical correction to the market description:** Tiefling is not a full 3D character orbit system. The inspected renderer initializes a PerspectiveCamera at a fixed z position and does not rotate that camera from mouse movement. Instead, the vertex shader displaces the image plane in screen space according to depth and cursor position. Its own architecture notes describe the movement as limited parallax/strafe rather than full rotation. FabPoser must call this mode Tiefling Parallax and must not describe it as genuine mesh orbit.

### What should be recreated

The first visible FabPoser renderer should reproduce the key effect and useful controls:
- image and custom depth import;
- dense depth mesh and textured shader;
- cursor-based focus-relative parallax;
- smooth easing;
- sensitivity and focus controls;
- depth expansion with an inspectable raw/expanded preview;
- render-quality controls;
- local ONNX inference in a worker;
- automatic WebGPU/WASM selection based on actual support;
- fullscreen and clean-preview controls;
- idle movement as an optional preview feature;
- stereo modes as a follow-up parity gate.

### What should be improved rather than copied

Source inspection also identifies reasons not to copy the old application wholesale:
- normalize depth safely when max equals min, and reject NaN/Infinity;
- ensure worker sessions are keyed by exact model and execution provider;
- add cancellation and request IDs so stale results cannot replace newer documents;
- validate tensor shapes, model input/output names and image bounds;
- reduce intermediate image/Float32 allocations;
- preserve aspect ratio through model preprocessing and inverse mapping;
- release object URLs, listeners, WebGL buffers, textures and inference sessions;
- use typed buffers rather than nested per-cell/per-vertex objects;
- guard depth expansion at borders and preserve alpha;
- implement deterministic zero-angle exact rendering and alpha-correct output.

### Features not to carry over

Do not carry over Tiefling's Catbox upload/PHP proxy as an enabled feature, random sample-image boot, browser bookmarklet, or implicit remote image workflow. FabPoser is a desktop/local-first product. Remote URLs may be an explicit import action with disclosure; sharing/upload must be a separate opt-in feature and never upload source artwork automatically.

Reference: [Tiefling README](https://github.com/combatwombat/tiefling/blob/main/README.md), [architecture notes](https://github.com/combatwombat/tiefling/blob/main/info.md), [renderer at inspected revision](https://github.com/combatwombat/tiefling/blob/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/js/tiefling/tiefling.js), [worker](https://github.com/combatwombat/tiefling/blob/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/js/worker.js), and [MIT license](https://github.com/combatwombat/tiefling/blob/main/LICENSE).

## 4. Model and algorithm evaluation

### 4.1 Recommended roles

**New candidate checked on 2026-12-15:** BiRefNet-V2 was released on December 5, 2026. Its maintainers state that code/models/weights are MIT, while also requiring DINOv3 license compliance for the backbone weights. This should enter the matting benchmark, but it is too new to select without controlled tests on the target anime corpus. Original BiRefNet licensing discussions also show why checkpoint training provenance should be tracked separately from a repository-level code license. [BiRefNet-V2 license](https://github.com/ZhengPeng7/BiRefNet-V2) · [maintainer clarification on original BiRefNet weights](https://github.com/ZhengPeng7/BiRefNet/issues/316) · [BRIA RMBG-2.0 license](https://huggingface.co/briaai/RMBG-2.0).

| Need | Candidate | Recommended use | Important constraint |
|---|---|---|---|
| Anime character decomposition | [See-through / LayerDiff 3D + fine-tuned Marigold](https://github.com/shitagaki-lab/see-through) | Primary high-quality anime path after a baseline editor exists. Import its semantic masks, layers, depth and PSD output. | Default pipeline documents about 12–16 GB VRAM at 1280. Group offload lowers peak use for some 12 GB setups but is slower. GPU runtime support and inherited model licenses must be verified. |
| General monocular depth | [Depth Anything V2 Small](https://github.com/DepthAnything/Depth-Anything-V2) | First depth-estimation adapter and generic fallback. Its 24.8M-parameter Small encoder is a sensible size to evaluate first. | Relative depth is not physical geometry. Test anime outlines, hair, thin accessories and flat-colored regions. |
| Anime instance segmentation | [AnimeInstanceSegmentation](https://huggingface.co/dreMaz/AnimeInstanceSegmentation) | Candidate for detecting separate anime objects/instances when See-through output is unavailable or partial. | It is not a substitute for a full semantic body-part reconstruction/inpainting pipeline. Audit each checkpoint and its training-data terms before distribution. |
| General subject matting | [BiRefNet-V2](https://github.com/ZhengPeng7/BiRefNet-V2) | Newer candidate for high-resolution foreground matting; evaluate its standard and lite checkpoints as a fallback. | Released in December 2026. The project states code/models/weights are MIT but explicitly says DINOv3 backbone terms must also be followed. Benchmark anime line art and inspect the exact checkpoint package before shipping. |
| Commercially restricted matting | [BRIA RMBG-2.0](https://huggingface.co/briaai/RMBG-2.0) | High-quality background-removal benchmark candidate only for non-commercial evaluation, or under a separately purchased commercial license. | Hosted weights are CC BY-NC 4.0; the model card says commercial deployment requires a commercial agreement or its API. Do not bundle the free weights in a commercial FabPoser build. |
| Promptable segmentation | [SAM 3](https://github.com/facebookresearch/sam3) / SAM-family models | Optional manual-assisted segmentation where a user points at or names a region. | License and model access are not equivalent to permissive Apache/MIT redistribution. Do not make it the required default. |
| Higher-quality multi-view geometry | [Depth Anything 3](https://github.com/ByteDance-Seed/Depth-Anything-3) | Benchmark as an advanced geometry/depth adapter, especially if future multi-view inputs are supported. | Validate its exact checkpoint license, supported runtimes and performance on Windows/AMD before selecting it. |
| Fine detail / point-map geometry | [MoGe](https://github.com/microsoft/MoGe) / MoGe-3 | Research benchmark only unless the exact desired checkpoint's license permits the intended distribution and commercial use. | The referenced MoGe-3 checkpoint has non-commercial model-weight terms. Do not bundle it in a commercial build without separate permission. |
| Optional image-to-3D | [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) | Experimental high-end path for users who accept inferred geometry and have supported hardware. | The repository currently documents Linux-only testing and NVIDIA GPUs with at least 24 GB memory. Its H100 timings are not consumer-PC timings. |

### 4.2 Why Depth Anything V2 Small is the first generic depth candidate

Depth Anything V2 has a clear licensing split: the **Small model weights are Apache-2.0**, while Base/Large/Giant weights are CC-BY-NC-4.0. The project repository publishes 24.8M parameters for the Small variant. This makes Small the safest starting candidate for a product that may eventually be distributed commercially, provided the selected checkpoint and its full provenance are recorded.

A model license is not a quality guarantee. The agent must build a benchmark corpus containing anime illustrations with:
- long and short hair against light and dark backgrounds;
- thin outlines, translucent fabric and accessories;
- overlapping arms, hands and clothing;
- flat cel shading and strong cast shadows;
- transparent PNG and flat-color keyed backgrounds;
- both full-body and portrait crops.

Score edge alignment, relative depth ordering, temporal-free determinism, fine detail retention and actual camera-render artifacts. Use human review alongside metrics; a generic depth metric may reward smooth but artistically incorrect depth.

### 4.3 Why See-through should be the anime-specific quality path

See-through is explicitly trained/designed for anime character illustrations and decomposes an image into as many as 23 meaningful layers, including face, hair, eyes, clothing and accessories. Its outputs include a layered PSD plus intermediate depth maps and masks. That is much closer to FabPoser's target content than a generic person detector.

The public pipeline has a meaningful VRAM cost. The official repository documents 12–16 GB for its default bf16 1280-resolution flow; the group-offload route can reduce peak VRAM toward 10 GB on a 12 GB card, at a speed cost. These are project-reported values, not guarantees for every GPU/runtime.

The first integration should use See-through's existing output contract (PSD/layers/masks/depth), preserving upstream provenance. FabPoser should not fork or reimplement its model internals in the first milestone.

### 4.4 Why full 3D is not a first-release requirement

TRELLIS.2 is a capable image-to-3D research option, but the official repository documents Linux-only testing and an NVIDIA GPU with at least 24 GB memory. The published generation times were measured on an NVIDIA H100. It is therefore not an appropriate mandatory backend for a Windows-first, broad-consumer 2.5D product.

More importantly, even a strong image-to-3D model must invent information that is absent from a single flat illustration. It can create a plausible back or side but cannot guarantee that those unseen details match the artist's intent. Keep this as an optional “reconstructed 3D” mode, with an explicit provenance label and separate source asset.

## 5. Hardware and runtime findings

### 5.1 Do not equate VRAM size with model compatibility

A 12 GB GPU may be large enough in memory terms for some See-through settings, but the runtime still must support the actual hardware and OS. The current official AMD ROCm Windows matrix documents Windows 11 and a specific list of Radeon architectures/cards. **RX 6700 XT is not on that Windows list.** FabPoser must not advertise See-through ROCm support on an RX 6700 XT simply because its memory capacity is 12 GB.

### 5.2 Runtime strategy

Keep AI inference behind adapters and capability detection:

- **Always available:** CPU image import, mask/depth editing, camera, project save/load and export.
- **First accelerator experiment:** ONNX Runtime CPU and DirectML where the chosen exported model actually validates on Windows. Do not assume that every PyTorch checkpoint can be converted to ONNX without operator or quality issues.
- **NVIDIA:** CUDA worker for model adapters that support it.
- **AMD:** ROCm only on officially supported OS/GPU combinations; document experimental alternatives separately and never make them a release gate for all users.
- **Remote inference:** optional future provider only with explicit user choice, clear upload disclosure and no silent transfer of source art.

The UI should show the active backend, model version, compute device, resolution, estimated memory and fallback state. Backend selection should be a diagnostic, not a user puzzle.

## 6. Important reconstruction limits

### 6.1 Depth is not a 3D character

A single depth map assigns a distance to pixels or mesh vertices. It does not create hidden geometry, fill unseen body surfaces, or know whether one arm is in front of another if the depth model gets that ordering wrong.

As the camera moves:
- pixels become exposed that were behind the original silhouette;
- texture stretches at depth discontinuities;
- thin hair and clothing edges may tear;
- facial proportions can appear exaggerated;
- flat regions may acquire invented volume;
- a back-facing view is not available from the source pixels.

This is not a bug that can be fixed by simply increasing depth resolution. It is a limitation of the input information.

### 6.2 Use explicit quality modes and bounded camera ranges

- **Flat / exact:** no inferred geometry; source stays exact.
- **Depth 2.5D:** one depth surface with user-editable depth and conservative camera movement. It is for small changes, not a full turntable.
- **Layered anime 2.5D:** multiple semantic planes with inpainted layer regions and editable z-order. It gives better parallax and limited occlusion changes but still has missing surfaces.
- **Reconstructed 3D:** optional AI-generated mesh and texture; allows wider views but may change details, shape and line art.
- **Multi-view constrained 3D (future):** accept user-supplied side/back images and align them to reduce hallucinated geometry.

Default to a bounded, quality-preserving movement range. Let experienced users extend the range, but display an artifact warning and show inferred regions.

## 7. Recommended product workflow

1. **Import:** open a character image or layered PSD. Preserve the original bytes, color profile, dimensions and alpha.
2. **Choose background mode:** use existing alpha, pick a solid-color key, or run subject segmentation. Let the user correct the mask.
3. **Choose reconstruction mode:** exact flat image, quick depth, anime layer decomposition or experimental 3D.
4. **Inspect:** show original, mask, depth, layer stack and a diagnostic overlay. The user can paint mask/depth and reorder layers.
5. **Orbit:** left-drag rotates; right/middle-drag pans; wheel zooms. Offer reset/front/side/three-quarter presets and numeric yaw/pitch/roll/FOV controls.
6. **Repair:** identify exposed holes and artifacts. Permit a user to inpaint only the derived hidden region or accept a generated repair, without changing the original source.
7. **Export:** save the current camera render at original or custom dimensions, with alpha or a selected background. Export a project that can be reopened and revised.

## 8. Architecture recommendation

Adopt the Tiefling renderer as the first working application feature and preserve its JavaScript/WebGL strengths.

- **Frontend and interactive rendering:** React + strict TypeScript + Three.js/WebGL. Create a dedicated Tiefling Parallax renderer with a textured depth mesh, UVs, per-vertex depth and a focus-relative cursor displacement shader. Keep it as a named mode.
- **Depth inference:** ONNX Runtime Web in an isolated worker, using a pinned Depth Anything V2 Small ONNX model. Probe WebGPU compatibility at runtime; fall back to WASM. The viewport remains usable with a custom depth map or no AI model.
- **Desktop host:** Tauri 2/Rust remains provisional, not a forced language choice. Use a short measured comparison against .NET 10 WinUI/WPF + WebView2 before locking Windows-specific shell investment. Visual Studio is a first-class build/debug/profiling tool. C#/.NET or C++ components are allowed for native integration, DirectML, image codecs or CPU/GPU processing when benchmarks justify them.
- **Project and files:** native host owns safe file operations, atomic saves, source hashes, cache and project recovery.
- **Later inference worker:** isolated Python adapters can host See-through, segmentation, matting and optional 3D models.
- **Model registry:** model ID, revision, SHA-256, upstream URL, code license, weight license, source-model license, expected VRAM, supported backends and distribution mode.
- **UI design:** use the user's already-enabled FigCraft integration to author the actual design system, workspace frames and interaction prototype. FigCraft is not a FabPoser runtime dependency.

Keep these boundaries typed and versioned. Do not force all logic into Rust, and do not add a second native stack without a measured benefit. The editor must continue working if the AI worker or accelerator is unavailable.

## 9. Licensing and distribution risk register

Model and code licenses must be reviewed separately. The following is an engineering screening result, not a substitute for checking the exact files and terms at the time of release.

| Candidate | Preliminary signal | Engineering decision |
|---|---|---|
| See-through source code | Apache-2.0 repository license. | Preserve NOTICE/attribution requirements when reusing code. |
| See-through LayerDiff / Marigold weights | Model cards describe inherited source-model licenses and restrictions; do not treat the repo's Apache code license as granting unrestricted rights to all weights. | Keep an explicit model install step, store the exact license per checkpoint, and do not bundle until reviewed. |
| Depth Anything V2 Small | Apache-2.0 weights according to official repo/model card. Larger variants are CC-BY-NC-4.0. | Start with Small only; do not accidentally download or package larger non-commercial weights. |
| AnimeInstanceSegmentation | Hugging Face model card declares MIT. | Keep model/checkpoint provenance and verify all files at packaging time. |
| SAM 3 | Custom license with restrictions beyond a simple permissive open-source license. | Optional only; review license and access before any distribution. |
| BiRefNet-V2 | Project states code, models and weights are MIT, but specifically requires compliance with the DINOv3 license for the backbone weights. | Evaluate the complete checkpoint package, preserve DINOv3 notices/terms, and verify redistribution/commercial use before bundling. |
| BiRefNet (original) | MIT code and an author statement that code/weights are MIT exist, but repository discussions document questions about training datasets and checkpoint provenance. | Prefer evaluating V2; do not treat the original model's code license as the entire provenance audit. |
| BRIA RMBG-2.0 | Hosted weights are CC BY-NC 4.0; commercial use requires a commercial agreement/API. | Do not bundle free weights in the commercial default. |
| MoGe-3 | Model weights include CC-BY-NC-SA terms in the referenced release. | Research-only unless a separately licensed checkpoint is confirmed. |
| TRELLIS.2 | Code repository is MIT, but model distribution, dependencies and generated-asset terms must be checked separately. | Optional experimental adapter; never conflate repo license with all dependency/model rights. |

Additional requirements:
- Maintain a machine-readable `models/registry.json` once models are integrated.
- Do not silently download a model with incompatible or unknown terms.
- Show license, model revision, source URL and SHA-256 in the model manager.
- Do not include copyrighted sample character art in application bundles unless redistribution rights are documented.
- Third-party dependency licenses belong in the release SBOM/notices.
- Verify the model's actual acceptable-use terms before advertising any specific content category as supported.

## 10. Open research questions for implementation

These must be answered with small experiments and recorded results, not speculation:

1. Does See-through run reliably on any supported backend available to the target Windows users? What is its actual peak VRAM/RAM/time on real sample images?
2. Does Depth Anything V2 Small preserve anime line boundaries better or worse than See-through's fine-tuned Marigold at the same input size?
3. Can the selected ONNX/DirectML path execute Depth Anything V2 Small correctly on Windows 10/11, including the target AMD GPU? If not, what is the graceful CPU baseline?
4. Which mask/refinement method gives the best alpha edges for fine hair, translucent fabric and small accessories?
5. How much camera yaw/pitch can be allowed before the output becomes visibly unreliable for (a) single depth surface and (b) semantic layer decomposition?
6. Which PSD reader/writer preserves the layer effects, color profile and alpha information needed by FabPoser? Define exactly which unsupported PSD features produce warnings.
7. Can depth and layer geometry be cached across sessions using source hash + model revision + complete inference parameters without unsafe cache collisions?
8. Which generated-region inpainting path can repair disocclusions without repainting visible source pixels?
9. Can we produce repeatable pixel-identical zero-angle renders across supported GPUs, or should the exact front image use a direct source-image compositor pass?
10. Which export format best preserves project editability without forcing users to own Photoshop?

## 11. Go / no-go recommendation

**GO** for a deterministic camera editor with manual depth, optional AI depth and anime layer import.

**GO** for See-through integration after a Windows/GPU compatibility experiment and license inventory.

**NO-GO** for making a full 3D generator the foundation of the first release.

**NO-GO** for marketing a single-image pipeline as a physically accurate full turntable or promising identity-perfect rear views.

The first release succeeds when an artist can take an existing illustration, isolate it, make a useful controlled camera adjustment, save the project and export a transparent still without changing the character's original pixels.

## 12. Source register

Primary projects and papers:
- [See-through GitHub repository](https://github.com/shitagaki-lab/see-through)
- [See-through paper (arXiv)](https://arxiv.org/abs/2602.03749)
- [See-through SIGGRAPH 2026 publication](https://dl.acm.org/doi/10.1145/3799902.3811209)
- [See-through Hugging Face demo](https://huggingface.co/spaces/24yearsold/see-through-demo)
- [ComfyUI-See-through](https://github.com/jtydhr88/ComfyUI-See-through)
- [Tiefling](https://github.com/combatwombat/tiefling) and [live app](https://tiefling.app/)
- [ManualPoser](https://github.com/TroyDoesAI/ManualPoser)
- [Stretchy Studio](https://github.com/MangoLion/stretchystudio)
- [Anime2.5DRig](https://github.com/852wa/Anime2.5DRig)
- [3D Photo Inpainting](https://github.com/vt-vl-lab/3d-photo-inpainting)
- [TRELLIS.2](https://github.com/microsoft/TRELLIS.2)

Community discussions:
- [Stable Diffusion: Best Character Turnaround Method?](https://www.reddit.com/r/StableDiffusion/comments/1f95aue/)
- [Stable Diffusion: one character from three different angles](https://www.reddit.com/r/StableDiffusion/comments/1b38l0u/)
- [Stable Diffusion: Tiefling 2D-to-3D parallax viewer discussion](https://www.reddit.com/r/StableDiffusion/comments/1idxsp9/i_made_a_2dto3d_parallax_image_converter_and/)
- [Stable Diffusion: Stretchy Studio / See-through auto-rigging discussion](https://www.reddit.com/r/StableDiffusion/comments/1sjj7ta/free_opensource_tool_to_instantly_rig_and_animate/)

Model and runtime documentation:
- [Depth Anything V2 source and model variants](https://github.com/DepthAnything/Depth-Anything-V2)
- [Depth Anything V2 Small model card](https://huggingface.co/depth-anything/Depth-Anything-V2-Small)
- [Depth Anything V2 licensing statement](https://github.com/DepthAnything/Depth-Anything-V2#license)
- [Depth Anything 3](https://github.com/ByteDance-Seed/Depth-Anything-3)
- [AnimeInstanceSegmentation model card](https://huggingface.co/dreMaz/AnimeInstanceSegmentation)
- [BiRefNet-V2](https://github.com/ZhengPeng7/BiRefNet-V2)
- [BiRefNet original model and licensing discussion](https://github.com/ZhengPeng7/BiRefNet/issues/316)
- [BRIA RMBG-2.0 model card and license](https://huggingface.co/briaai/RMBG-2.0)
- [SAM 3](https://github.com/facebookresearch/sam3)
- [MoGe](https://github.com/microsoft/MoGe)
- [AMD ROCm Windows compatibility matrix](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/windows/windows_compatibility.html)

- [Tiefling inspected source revision](https://github.com/combatwombat/tiefling/tree/90095524e6f7b7b806e67a7379054c66d1b64a44)
- [Tiefling architecture notes](https://github.com/combatwombat/tiefling/blob/main/info.md)
- [Tiefling MIT license](https://github.com/combatwombat/tiefling/blob/main/LICENSE)
- [FigCraft official repository](https://github.com/storytold/figcraft) and [FigCraft agent/MCP interface](https://github.com/storytold/figcraft/blob/main/docs/mcp.md)
- [Superpowers official repository](https://github.com/obra/superpowers) and [OpenCode installation/workflow](https://github.com/obra/superpowers/blob/main/docs/README.opencode.md)

Development environment:

Development environment:
- [OpenChamber](https://github.com/openchamber/openchamber)
- [OpenChamber installation guide](https://docs.openchamber.dev/install/)
- [OpenCode AGENTS.md documentation](https://opencode.ai/docs/agents/)
- [Oh My OpenCode Slim](https://github.com/alvinunreal/oh-my-opencode-slim)
- [OMO Slim configuration reference](https://github.com/alvinunreal/oh-my-opencode-slim/blob/master/docs/configuration.md)

Recheck all model cards, weights, licenses and hardware matrices at the time of integration; upstream releases and licensing may change.

## v0.3.0 update (2026-12-16)

- **Depth fidelity / Tiefling parity:** Root causes of the v0.2 discrepancy were (1) the quantized ONNX model was used for WebGPU while upstream WebGPU loads the FP16 artifact; (2) FabPoser defaults differed (512 inference, sensitivity 1.0, expansion 4, 512 mesh, enhanced Strafe/edge shader) from Tiefling (1024, 0.5, 7, 1024 mesh, rotate-only shader with 0.02 edge band); (3) upstream leaves a 2–8 px zero border because model output (1022/504/756) is drawn unrescaled, while FabPoser now inverse-letterboxes properly.
- **Implemented:** provider-accurate model registry (DA2 Small FP16 WebGPU + dynamic-quantized INT8 WASM fallback, DA3 Small FP32 ONNX with external data + confidence map), artifact SHA-256 verification in worker, per-family preprocessing adapters, retained float32 raw depth + true 16-bit depth PNG export with JSON sidecar, separate inference vs output dimensions, Tiefling-compat default shader path vs Enhanced path, Tiefling-compatible defaults, automatic depth generation on import/drop with missing-model queue/auto-retry, Lock/Freeze View with immutable snapshots in both renderers, isolated offscreen export renderer (no live viewport mutation), PNG/JPEG/WebP/Depth16+sidecar/GLB 2.5D exports with resolution presets and per-project prefs, project schema v2 (v1 migration, float-depth hash verification), model manager UI, responsive fixes at 100/125/150% scaling.
- **Measured (AMD RX 6700 XT, Chrome 158 headless, Windows 10 19045):** live Tiefling deployed site tested with drag-drop local processing (no sharing/upload): 1024 fixture r=0.986 as-rendered / 0.991 after neutralising upstream's unrescaled 1022→1024 mapping; 512 fixture r=0.942 (effective upstream input clamped to 512). DA3 Small outputs inverse depth and is inverted into bright=near (r=0.88 vs DA2). Timing (WebGPU validated): DA2 FP16 1024 auto ~3.4 s wall (inference ~0.9–2.1 s), 768 0.27 s warm, 512 0.46 s; DA3 504 ~4 s cold, WASM DA3 6.5 s; DA2 INT8 WASM 1024 ~23 s. DirectML native (Microsoft.ML.OnnxRuntime.DirectML 1.24.4) session creation failed with DXGI 887A0004 (device unsupported) on this remote Win10 session; Windows ML not available on Win10 19045. No CUDA on this AMD system.
- **Excluded models:** DA3 Mono-Large (no validated ONNX export); See-through Marigold anime depth (Diffusers/PyTorch stack, OpenRAIL++ restrictions, preflight failed: no CUDA/PyTorch, Win10 AMD); Marigold V2 (Linux/CUDA + ~17 GB GPU requirement); Apple Depth Pro 2 (non-commercial research-only weights).
- **Limitations:** manual mask brush/depth painting, WebP lossless (Canvas encoder is lossy only), ORA/PSD layered export (no layer scene yet), EXR normals, native DirectML/WinML execution, stereo modes remain future work. Model manager installs via explicit 
pm run fetch:model CLI (hash-verified); no automatic downloads. GLB validated with Khronos glTF Validator (0 errors); PNG/JPEG/WebP/GLB decoded/validated in browser/tests. Independent code review requested via subagent.
- **Evidence:** docs/evidence/parity-comparison-sheet.png, parity-report.json, parity-1024.json, 
03-e2e-evidence.json, 
03-*.png, directml-benchmark.txt, 	ests/parity-output/live-default, live-1024. Unit tests 75/75; E2E v0.3 51/51; benchmark 60 fps avg on DA2 FP16 WebGPU 1024 with 1024 mesh. FigCraft updated (page 03, frames 
03-freeze-and-model-manager, 
03-export-workflow; docs/design/v03-*.png).

### See-through licensing correction (v0.4)
See-through code is Apache-2.0. Anime Marigold weights are Apache-2.0 for the authors' contribution with inherited OpenRAIL++-M use-based restrictions; LayerDiff 3D is Apache-2.0 for the authors' contribution with inherited CreativeML Open RAIL++-M/Open RAIL-M restrictions (commercial use permitted subject to those restrictions); body-part parser l2d_sam_iter2 is Apache-2.0 at the inspected revision. FabPoser does not bundle or download these weights and claims no inference on unsupported Win10/AMD hardware.


## v0.4.0 update (2026-12-17)

### Implemented
- Worker lifecycle hardening (protocol v3): init handshake, generation-tagged requests/responses, job IDs, stale generation/job rejection, recoverable vs fatal error classification, timeout/cancel by worker termination, init-timeout restart, busy-job guard in the worker, fresh generation after restart. Unit tests cover handshake, fatal restart, recoverable reuse, timeout restart, init timeout, stale events and model switching.
- Manual mask editor: immutable source pixels/alpha, separate mask buffer initialized from source alpha (or opaque fallback), soft 0-255 alpha, brush/eraser with size/hardness/opacity/flow and interpolated strokes, invert/threshold/feather/grow/shrink/edge-refine/background-key, import/export mask PNG, overlay previews, canonical pointer<->source transform independent of viewport/zoom/pan, 64 px tile before/after patches (single undoable op per stroke, bounded history), Escape cancels an in-progress stroke.
- Manual depth editor: raw/imported/user-edited/filtered/expanded/confidence assets kept separate; working depth map seeded from immutable raw; near/far/set/sample/smooth/sharpen/blur/flatten/erase brushes; source + depth-discontinuity + mask-guided edge-aware filters that do not leak across boundaries; region fill, remap/invert, cursor depth readout, near/far/edges overlays; 2K filter and 4K remap signature tests.
- Unified edit history: camera snapshots and mask/depth/scene commands share one deterministic undo/redo stack; scene commands store before/after clones; tiled patch commands restore only touched tiles; lock/freeze view still blocks camera undo while allowing edit undo.
- Layered 2.5D scene graph: versioned validated LayerScene with stable IDs, node types, provenance labels, per-layer visibility/lock/opacity/mask ref/source asset ref/transform/depth offset/revision/group, locked immutable original composite layer, cutout layer from mask using original pixels only, duplicate-by-reference, reorder/group/ungroup/delete, deterministic compositor, exact-front default-scene pass-through by reference, transparent disocclusion + amber gap diagnostic. Hidden pixels are never invented.
- Project schema v3: stores edited mask/working depth with SHA-256 hashes, scene graph, mode and selection alongside v2 fields; v1 and v2 fixtures migrate safely; future versions rejected; tampered/missing hashes and wrong buffer lengths rejected; source asset hash remains unchanged across edit/save/reopen/export.
- OpenRaster layered export (.ora): stored ZIP with mimetype first, stack.xml 0.0.3, per-layer RGBA PNGs (top-to-bottom order, names, opacity, visibility, lock), mergedimage.png and thumbnail. E2E verifies mergedimage.png RGBA equals FabPoser exact-front composite (0 mismatched bytes). PSD was not validated for real round-trip and EXR has no writer, so neither is claimed.
- See-through integration boundary: descriptor with pinned repo/component revisions, per-component licenses and inherited use restrictions, local preflight; current environment (Win10 19045, RX 6700 XT, no CUDA, ROCm not validated, Python 3.15 not 3.12 isolated) fails preflight honestly. No weights bundled/downloaded, no cloud fallback.
- UI: dedicated Camera/Viewport, Mask, Depth, Layers modes with mode bar, asset/layer tree on the left, 2D editor canvas in the center (zoom/pan/fit/100%/coordinate readout/overlay controls), tool/layer inspector on the right, undo/redo/Export, status bar with mode/tool/zoom/coordinates/unsaved; shortcuts 1-4, [ ], B, Esc, Ctrl+Z/Y. Existing v0.3 camera, freeze view, export dialog and exact-front behavior preserved.
- FigCraft page 04 added: v04-mask-editor, v04-depth-editor, v04-layers-ora frames; exports under docs/design/v04-*.png; editable file design/FabPoser.figcraft saved.

### Verification (observed)
- `npm run typecheck`: pass, 0 errors.
- `npm run test`: 16 files, 111/111 tests passed (new suites: canvasTransform, maskEditor, depthEditor, compositor, openRaster, seeThrough, editing/project v3; expanded worker lifecycle).
- `npm run build`: pass (tsc + Vite 8.4.3; app JS ~969 kB, worker ~426 kB, CSS ~38 kB).
- `npm run e2e` against preview build: **65/65 checks passed** (v0.3 regressions + v0.4 mask/depth/layers/ORA/schema v3 checks).
- `npm run desktop:build`: pass, 0 warnings, 0 errors; desktop host launch/smoke evidence in docs/evidence/v04-desktop-log.txt.
- Headless Chrome benchmark: 60 fps average on AMD RX 6700 XT (ANGLE D3D11), DA2 FP16 WebGPU 1024 depth, 1024 mesh, Tiefling-compat.
- Unit signature tests ran edge-aware 2048x2048 filter and 4096x4096 remap in the Vitest Node process; canvas interaction stays responsive via dirty-rect overlay uploads and tiled history patches (full-image copy only at stroke commit boundaries, not per pointer event).

### Evidence
- docs/evidence/v04-e2e-evidence.json (65/65 checks, exports, benchmark, env)
- docs/evidence/v04-01-depth-editor.png, v04-02-layers.png
- docs/evidence/v04-verification.md, docs/evidence/v04-review.md
- docs/design/v04-mask-editor.png, v04-depth-editor.png, v04-layers-ora.png
- tests/e2e-output/v04-saved.fposer, v04-tampered-mask.fposer

### Known limitations
- Manual 2D editing and layer transforms are deterministic 2D/2.5D operations on a single source image; they do not recover hidden geometry. Disocclusion is shown honestly as transparency/gap diagnostics.
- See-through real inference is not available/validated on this machine; only the adapter boundary, preflight, license metadata and tests are shipped. No Torch/CUDA/ROCm stack was installed.
- PSD/EXR export not claimed; no Blender/Krita round-trip was performed for ORA beyond archive/XML/PNG/composite validation inside this environment.
- Desktop host native Save dialog interaction still remains a manual QA step; atomically written smoke save and WebView2 launch are verified.

## v0.5 quality gate: stereo parity, OpenRaster 0.0.6 & real-art evaluation (2026-12-17; fixes 2026-12-18)

**Baseline note:** work was done on branch `feat/v0.5-stereo-parity` from local `5b270ad` (v0.5.3),
preserving the earlier branding/themes, Light-theme, Ctrl+wheel picture zoom and `.fposer`
extension commits. The gate was originally described against an older `bd9713c` baseline;
history was not rewritten and all prior user-requested features remain intact.

### Tiefling stereo presentation (Tiefling Parallax only)

- Added `src/renderer/stereo.ts` with pure, tested stereo math: Full (mono unchanged), HSBS
  (horizontally compressed half side-by-side), FSBS (full-resolution eyes adjacent at 2× combined
  width) and Anaglyph (red/cyan); strength default 0.04, range 0–0.4, eye swap, reset. Upstream
  Tiefling stereo display modes and opposing horizontal eye offsets are adapted under MIT
  attribution (see `THIRD-PARTY-NOTICES.md`).
- Live renderer renders two eye passes from the shared immutable source/depth geometry and texture
  into separate eye render targets, compositing in one shader. Anaglyph takes red from the left eye
  and green/blue from the right eye in straight colour space with union alpha, then re-premultiplies
  for the drawing buffer. Target textures/geometry are disposed on resize/replacement/close.
- Inspector gains a Stereo Display panel (mode, 3D strength, swap eyes, reset, effective
  combined/per-eye dimensions, honest "presentation not reconstructed binocular 3D" note); viewport
  gains a compact stereo mode bar. Controls are Tiefling-only, disabled while locked, and disabled
  with a "Depth map required" note when no depth map is loaded (state resets to Full mono).
- Export dialog shows the stereo selector (current view), effective combined/per-eye dimensions,
  combined-size limit validation, `_hsbs`/`_fsbs`/`_anaglyph` filename suffix and summary lines;
  without a depth map it hides stereo and stays Full mono.
- Lock View captures both eased eye states + stereo settings in `TieflingViewSnapshot`; locked export
  renders the exact frozen stereo state, survives viewport resize and is repeat-byte-identical.
  Exact Front ignores stereo and stays pixel-identical at source dimensions. Full returns to the
  byte-identical mono output path. Stereo mode/strength/swap persist in projects (old projects
  default to Full/0.04/false; invalid values sanitized) and are frozen while locked.
- `docs/evidence/v05-performance.json`: Chrome 159 headless, RX 6700 XT ANGLE D3D11, built app,
  512² synthetic fixture + DA2 FP16 WebGPU depth; all four modes measured 59.9 fps average,
  p95 16.8–16.9 ms, browser JS heap ~32.5–41.3 MB during the run (heap, not GPU VRAM).
- `docs/evidence/v05-stereo-e2e.json` + `docs/evidence/v05-stereo-comparison.png`: 29 stereo E2E
  checks passed (Full/HSBS/FSBS/Anaglyph, exact swap of HSBS halves with neutral pointer, FSBS live
  preview complete-character alpha bounds, effective dims/filenames, transparency, swap, lock
  freeze/repeatability, Exact Front invariance, reset, `.fposer` persistence/reopen, depthless
  fallback, comparison sheet built from actual exports).

**Stereo parity notes:** (1) FabPoser's default strength 0.04 (range 0–0.4) is intentionally
subtler than upstream Tiefling's dual-view raw pointer offset (`mouseXOffset` 0.2 on view 2 becomes
`2 * mouseXOffset` = 0.4 raw separation before focus/sensitivity scaling). At 0.04 the default
separation is roughly 10× subtler than upstream's default; 0.4 is the top of FabPoser's range and
approaches upstream's default. (2) HSBS and Anaglyph geometry match upstream; FSBS export keeps two
unsqueezed full-resolution eyes adjacent at 2× combined width (rather than upstream's CSS
`scale(0.5)` squeeze), and the live FSBS preview fits that 2×-wide combined image into the viewport
at half height. These presentation choices are documented under "Tiefling parity" rather than
claimed as pixel-identical CSS layout.

### OpenRaster 0.0.6 conformance & nested groups

- Writer now emits OpenRaster `version="0.0.6"` with root stack attributes omitted and nested
  `<stack name visibility isolation="isolate">` groups via optional `SceneGroup.parentId` (validated;
  cycles/dangling parents dropped). Hidden ancestor groups hide descendants in both XML and
  compositor; empty scenes emit a single transparent placeholder layer so the baseline stack is
  non-empty. Non-contiguous hand-built group members fall back to a flat stack (propagating hidden
  ancestor visibility) rather than silently reordering layers. XML 1.0 illegal control characters
  are stripped and apostrophes escaped in XML names/document title and scene sanitization/rename,
  so names round-trip through the scene hash and cannot produce malformed `stack.xml`.
- `scripts/validate-ora.py` independently parses archives with Python stdlib + Pillow (no FabPoser
  code): checks layout/XML/PNG/thumbnail/baseline attributes and rebuilds the isolated layer stack
  to compare `mergedimage.png`. Seven conformance fixtures (single, empty placeholder, multi
  opacity/mask/transform/hidden, nested groups hidden/visible at depth 2, large 1024×512 transparent,
  control-character names, non-contiguous groups) all pass with composite maxΔ 0; app E2E export
  passes with maxΔ 1 and 0 pixels over tolerance 2 (`docs/evidence/v05-ora-export-validation.json`,
  `v05-ora-independent-validation.json`).
- Krita 5.3.2.1 CLI opened and exported all seven fixtures pixel-identically (`maxΔ 0` vs merged),
  and nested-group ORA round-trip preserved group names, hidden visibility, opacity, x/y offsets
  and `edit-locked`. Krita's own output uses legacy draft 0.0.1 stack fields and an upscaled
  thumbnail (documented as a Krita caveat). Manual GUI click-through and GIMP/MyPaint/Scribus were
  not tested. Full details: `docs/evidence/v05-ora-interoperability.md`.

### Real-illustration evaluation

- Seven user-authorized local illustrations from untracked `FposerLabs/` (opaque square, large
  2164×2159, wide 2063×1286, transparent cutouts, 768² NPOT, soft partial-alpha) were imported into
  the built app with auto DA2 FP16 WebGPU depth. All 7 Exact Front exports were pixel-identical to
  source RGBA at native dimensions (0 mismatched bytes), source SHA-256/size/mtime stayed unchanged,
  `0` page errors, 59.9 fps live, bounded Orbit warning shown with `0` amber overlay pixels exported.
- Local visual review sheets and raw exports live only under ignored
  `tests/e2e-output/artwork-eval/` (private art is not committed); metrics/hashes/scenarios/license
  status are recorded in `docs/evidence/v05-artwork-evaluation.md` and
  `docs/evidence/v05-artwork-eval-results.json`. Reusable harnesses:
  `scripts/evaluate-artwork.mjs`, `scripts/build-artwork-sheets.py`. `.gitignore` now also blocks
  `FposerLabs/` and the loose local artwork originals from accidental staging.

### Independent review & fixes (2026-12-18)

- An independent ownWork reviewer session (separate context, configured model/agent; reviewed commit
  `8f5b512` vs `5b270ad`) returned "Approve with fixes": no Critical findings, 1 High (ORA
  malformed XML on control-character names), 1 Medium-High (FSBS live preview crop hypothesis),
  3 Medium, 3 Low. Findings and resolutions are recorded in `docs/evidence/v05-review.md`.
- Fixed: ORA XML control-character stripping/apostrophe escaping + scene name sanitization; stereo
  disabled/reset to Full without depth (reducer/UI/export/engine) and tested; non-contiguous ORA
  group flat fallback; `.gitignore` hardening for local artwork. The FSBS live crop hypothesis was
  independently re-measured (live canvas alpha bounds y 304–750 of 1024, uniform 0.5× height of the
  Full-mode character with source margins intact) and **not reproduced**; no crop fix was applied,
  and a live FSBS bounds regression check + screenshot `docs/evidence/v05-stereo-fsbs.png` were
  added. Low parity notes (upstream default strength scale, FSBS CSS-layout difference) are recorded
  above; apostrophe escaping was added.

### Design & FigCraft

- Page 06 "v0.5 Stereo, ORA & Evaluation" added to `design/FabPoser.figcraft` with frames
  `v05-stereo-parallax` and `v05-ora-nested-groups`; exported to
  `docs/design/v05-stereo-parallax.png` and `docs/design/v05-ora-nested-groups.png`.
- Final verification: `npm test` 19 files / 138 tests passed; `npm run format:check`, `typecheck`,
  `build`, `e2e` 110/110 (v0.3/v0.4/v0.5 regressions + stereo + ORA independent validation),
  `desktop:build` and desktop host launch/smoke save passed after the review fixes.


## v0.5.1 interoperability findings & v0.6 See-through research (2026-12-19)

### ORA group opacity interoperability

OpenRaster 0.0.6 stack `opacity` is reconstructed by the independent Pillow validator (theta:
transparent group buffer, stack opacity once, then composite parent). Krita 5.3.2.1 GUI imports the
FabPoser nested stack, displays/edits group and layer opacity, expands/collapses and toggles
visibility, then exports a new ORA retaining nested names/order, stack opacity (quantized 0.498039
for 50%) and `isolation="isolate"`; its merged vs FabPoser recomposite max channel diff is 1 (0
pixels over tolerance 2) but Krita exports draft 0.0.1-style root/stack attrs and a cropped thumbnail.
GIMP 3.2.8 GUI imports and edits the same hierarchy successfully, but its ORA exporter omits the
required `<image version>`, writes no isolation attributes, and its mergedimage differs from
standard reconstruction of its own layer PNGs (max channel diff 41, mean 1.25, alpha max 1). Both are
recorded as exporter caveats; FabPoser's `.fposer` stays authoritative. Details:
`docs/evidence/v051-ora-interoperability.md`.

### v0.6 planning note (superseded by the verified v0.6.0 section below)

- Pipeline: anime pseudo-depth (Marigold), LayerDiff 3D generation, body parsing and drawing order,
  up to 23 layered parts. Code license is Apache-2.0, but **model weights/models inherit separate
  terms**; audit exact terms from `24yearsold/seethroughv0.0.1_marigold` and
  `layerdifforg/seethroughv0.0.2_layerdiff3d` independently, including OpenRAIL use/redistribution
  restrictions. Code Apache-2.0 does not grant weight permissions.
- Runtime deployment options to evaluate: isolated local Linux/CUDA worker; user-configured private
  local-network inference machine; Windows-compatible backend only if verified working on available
  hardware. Prefer an independent depth-only specialist model separated from LayerDiff rather than
  coupling all generation to one pipeline. Keep local-first default: no cloud upload or model download
  without explicit user action/disclosure. This planning note is superseded by the v0.6.0 section below; real See-through inference is not implemented
  and remains blocked on this host.

## v0.6.0 See-through verified upstream audit & foundation (2026-12-20)

- **Pinned source inspected at revision `fc4440db7c076518e313f378e28b1504e9886a95`**: actual files
  are `inference/scripts/inference_psd_quantized.py`, `common/utils/inference_utils.py`,
  `common/utils/io_utils.py`, `common/utils/cv.py`, `common/assets/bodytags_v3.json` (the earlier
  brief's `inference/utils/` paths are not present at this revision). Apache-2.0 LICENSE captured.
- **Pipeline reality**: quantized script runs LayerDiff 3D body+head passes, then unloads and runs
  anime Marigold depth, then `further_extr`/`dump_parts_psd` writes `save_dir/<stem>.psd`,
  `<stem>_depth.psd`, `<stem>.psd.json` and per-source raw files under `save_dir/<stem>/`.
  `--save_to_psd` frame size is the square inference resolution, not source pixels; PSD layers are
  positioned crops written bottom-to-top in depth-sorted order. FabPoser normalizes via recorded
  inverse pad/crop alignment. Optional `l2d_sam_iter2`/annotators are separate from this script.
- **Exact license audit**: all five checkpoint repositories/revisions pinned individually in
  `docs/evidence/v06-model-manifest.json` with LFS weight sizes/SHA-256 and verbatim LICENSE/NOTICE
  files under `docs/third-party/see-through/`. Marigold baseline/NF4 inherits Marigold Depth v1.1
  OpenRAIL++-M + SD2 CreativeML OpenRAIL++-M; LayerDiff 3D baseline/NF4 inherits Animagine XL 4.0 /
  SDXL 1.0 OpenRAIL++-M + LayerDiffuse Open RAIL-M + SDXL-VAE MIT; l2d_sam_iter2 is Apache-2.0
  (SAM-HQ/SAM attribution/NOTICE). Upstream issue #43 states commercial use is permitted for
  released weights but inherited OpenRAIL restrictions must be included in enforceable terms when
  distributed/hosted. See `THIRD-PARTY-NOTICES.md` and `docs/SEE-THROUGH-INTEGRATION.md`.
- **Hardware result unchanged/confirmed**: Windows 10 19045, Ryzen 7600X, 31.1 GB RAM, RX 6700 XT
  12 GB; default Python 3.15.1/3.11; no torch/diffusers/transformers/bitsandbytes/psd-tools; no
  WSL/Docker/SSH/remote host; no verified weights. Preflight exits 3 (`available:false`). No
  unsupported drivers/runtimes or weights were installed. **Real inference/evaluation remain
  blocked** (`v06-backend-preflight.md`, `v06-inference-results.json`).
- **Implemented foundation**: isolated Python worker protocol v1 + PSD normalizer (unexecuted PSD
  branch on this host), normalized package contract/importer, AI-inferred derived layer schema v4
  persistence/compositor/ORA support, private-compute security/transport contracts, license-gated
  explicit manual install UI and Anime Reconstruction review mode. All tests/evidence are fixture
  or contract based unless explicitly marked real desktop/browser rendering; see
  `docs/evidence/v06-review.md` and `v06-e2e-evidence.json`.

## v0.6.1 Per-layer editing, deployable worker & paired transport research update (2026-12-20)

- **Per-layer representation decision:** keep raw imported layer pixels/masks/depth immutable and
  store user alpha/depth edits as separate content-hashed assets (`rawMask`, `rawLayerDepth`,
  `assetRefs`) while preserving schema v4 compatibility with additive fields. Effective layer alpha
  is `pixelAlpha × mask/255`, preserving transparency; alpha painting reveals/hides existing
  imported pixels and never fabricates opaque RGB where the raw image alpha is zero. Local pixel
  space is pre-transform source-sized; painting inverts layer transform then editor viewport
  transform; non-invertible transforms refuse edits. Layer local depth is independent of scene
  z-offset. History uses 64px tile patches, not per-stroke full documents.
- **Deployment research/actual upstream requirements:** captured `requirements.txt` (SHA-256
  `587cccf76bea860cbfd843d2256c3f16298b482267a59bd5f95f8001c3fec915`) and
  `requirements-inference-bnb.txt` (`ce8735f1b23b20c342ea758b69fc0df3bf0ada0f9e6071ea890300c083c9098a`)
  from pinned `fc4440db`. Exact Python 3.12 + torch 2.8.0+cu128/vision 0.23/audio 2.8 cu128 wheels,
  diffusers 0.37.0, transformers 5.0.0, accelerate 1.13.0, safetensors 0.7.0, numpy 2.2.6,
  pillow 12.1.1, psd-tools 1.14.2, bitsandbytes 0.49.2, etc. No packages/weights installed on main
  Windows env. **PyPI availability finding:** `psd-tools[composite]==1.14.2` returned no matching
  distribution from the configured index (available through 1.28.0). Controlled PSD tests therefore
  ran with psd-tools 1.28.0 in an isolated temp target; exact 1.14.2 wheel resolution remains an
  external deployment prerequisite. `l2d_sam_iter2` full snapshot pins now recorded
  (checkpoint + LICENSE/NOTICE/README/.gitattributes).
- **Private transport security research/design:** pre-shared pairing token mounted only as a secret
  file, exchanged at `/v1/pair` for a 2-hour in-memory session (matching the 120-minute job wait window); fixed endpoint API, no
  shell/arbitrary paths, TLS 1.2+ with Node test pin+hostname verification, request id/timestamp
  replay rejection, bounded upload/download/JSON bodies, per-job private directories, atomic upload,
  cancellation via process-tree kill in worker, cleanup on cancel/failure, client DELETE purge and
  TTL fallback, loopback-only bind unless explicitly overridden for container internal networking.
  Mock TLS worker tests verify protocol behavior; no real model/inference is claimed.
- **Hardware status unchanged:** Windows 10 19045 + RX 6700 XT 12 GB; preflight exit 3, no NVIDIA
  GPU/CUDA/Docker/Linux/Python3.12/weights; real inference, real PSD generation, actual GPU
  performance and real-artwork evaluation remain blocked.

## v0.6.1 real-backend validation research update (2026-12-20/21)

- **AMD Windows ROCm research result:** the host's RX 6700 XT (`gfx1031`) is not in AMD's official
  ROCm Windows 11 matrix, but a capability-probed isolated Python 3.12 route with
  `torch 2.14.0+rocm10.2.0` / `torchvision 0.29.0+rocm10.2.0` / ROCm 10.2.0 (AMD ROCm wheel index
  `https://stable.repo.amd.com/rocm/whl-next/` + PyPI) and `bitsandbytes 0.51.0` passed real
  GPU op and NF4 probes, then produced real 1/4/30-step pinned See-through outputs. Official vendor
  support is still not claimed (`capability-validated-community`, `vendorListed:false`).
- **Observed runtime interactions:** diffusers 0.37 group offload corrupted quantized Linear4bit
  weights (NaN UNet), CPU offload mixed CLIP token device contexts, stock attention slicing "max"
  intermittently exhausted rocBLAS workspace during 30-step runs, and upstream `_crop_head()`
  produced empty head crops on non-square images. The worker's compatibility launcher resolves
  these without editing the pinned checkout (resident GPU + custom chunked SDPA attention bounded
  to 160M score elements per call + in-memory crop clamp + `PYTORCH_HIP_ALLOC_CONF=expandable_segments:True`).
- **Dependency finding resolved:** `psd-tools[composite]==1.14.2` installs cleanly from public PyPI
  on Python 3.12; the earlier host-index mismatch was environment-specific. Real upstream PSDs were
  extracted/normalized with 1.14.2.
- **Artwork evaluation result:** transparent CC0 anime art yielded useful 14-layer semantic
  decomposition (alpha IoU 0.883, RGB MAE 37.32/255) with color/edge defects; opaque speed-line
  CC0 art yielded character layers but misclassified background lines as `wings` and removed most
  background (alpha IoU 0.446, RGB MAE 124.76/255). Upstream is not general background matting.
- **Memory/product limits measured:** 30-step 512 px NF4 peak VRAM ~4.52 GB, wall ~707-723 s, peak
  process-tree RSS ~2.6-3.0 GB. Real packages exposed 256 MiB decoded/project-payload limits and a
  256 MB package cap that rejected real 14/15-layer full-resolution art; bounded importer/persistence
  limits raised to 768 MiB, project JSON char cap to 480 MiB below V8's ~512 MB string limit.
- **Still blocked/unverified:** Linux/CUDA/Docker/clean-machine execution, BF16 quality profile,
  live native certificate-pin private transport, and full-resolution very-large (e.g. 3203x2212
  15-layer, ~737 MB JSON) single-file project persistence. Details:
  `docs/evidence/v061-real-backend-validation.md`, `v061-real-artwork-evaluation.md`.

## v0.9.0 qualification update (2026-12-22)

- Windows distribution research settled on self-contained .NET 10 win-x64 + Inno Setup 6.7.3 per-user install (no admin), WebView2 Evergreen detection with bundled official bootstrapper (pinned SHA-256 + Microsoft Authenticode signer), file associations, upgrade-safe AppId and preserved user data/model cache. Disposable clean-VM and code-signing validation remain pending.
- Capability evidence is operation-probe based; vendor names do not prove acceleration. AMD RX 6700 XT Windows 10 ROCm remains capability-validated-community; NVIDIA/Linux/CUDA 12.8/Docker/BF16 remain unexecuted with static prerequisites documented in `docs/evidence/v090-cuda-linux-status.md`.
- Blind human qualitative review package generated (15 anonymized artworks, pending reviewers); review-only guardrails extended with disclosed heuristic limits. No destructive class suppression.
- Persistence stress measured 737,047,368-byte 3694x2320 15-layer container with warm-cache I/O timings and whole-process RSS baseline/peak; literal VHD disk-full/electrical power loss not performed. Native TLS certificate rotation, security hardening and five independent reviews recorded under `docs/evidence/v090-*`.

## v0.9.1 release-candidate qualification update (2026-12-22)

- Current Microsoft code-signing guidance recommends Artifact Signing for non-Store distribution (OV alternative; EV no longer bypasses SmartScreen; SmartScreen reputation depends on publisher + file hash and builds over downloads). Self-signed certificates are dev/testing only. FabPoser implements fail-closed Artifact Signing/cert-store support and verifies signatures on every delivered PE; production credentials remain pending.
- WebView2 distribution distinguishes the ~2 MB online Evergreen bootstrapper from the ~295 MB offline Evergreen Standalone Installer x64; FabPoser builds both variants with pinned SHA-256/size/Authenticode verification.
- Windows 10 22H2 standard support ended 2025-10-14; ESU is a separate program and is not assumed. FabPoser labels Windows 10 22H2 as compatibility-only.
- Live real-network desktop model-manager test found/fixed worker-thread progress posting, raw GitHub catalog URL validation, partial prefix sidecar / `Content-Range` validation, transient HTTP partial retention, active-download/delete coordination, pinned-catalog deletion validation and exact CDN redirect allowlist; full flow passes **10/10** and C# model-cache tests **18/18**.

## v0.9.2 design/security research note

No new model was integrated or re-licensed in v0.9.2; the catalogue and licence research conclusions above remain unchanged. The new Model Library exposes excluded/research-only entries and their restrictions instead of hiding them, and separates code/weight licences and inherited restrictions. Windows ACL/path/TLS hardening implements the previously deferred Medium security items; those are engineering measures, not new model endorsements.
