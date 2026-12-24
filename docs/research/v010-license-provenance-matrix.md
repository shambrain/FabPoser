# v0.10 Licence & Provenance Matrix

**Audit date:** 2026-12-24  
**Baseline:** FabPoser `main` `6f4716e62385e4977f8924811249254474626dcd` (v0.9.2)  
**Scope:** new v0.10 animation code, research/model candidates, FposerLabs corpus, ArtCraft/FigCraft integrations, and derived-asset provenance.

> This matrix records engineering provenance and licence findings; it is not legal advice. “Not integrated” means no code, weights or runtime were copied into FabPoser. No new runtime dependency was added in v0.10.

## 1. New FabPoser v0.10 source code

| Module / artifact | Origin | Licence | Notes |
|---|---|---|---|
| `src/animation/sceneGraph.ts` + tests | Original FabPoser v0.10 code | Project licence (no third-party code copied) | Stable IDs, strict sanitizer, 2D affine math, scene/rig/clip schema |
| `src/animation/persistence.ts` + tests | Original FabPoser v0.10 code | Project licence | Additive optional `animation` entry in v5 container; no base64, content hashes |
| `src/animation/semanticExtraction.ts` + tests | Original FabPoser v0.10 code | Project licence | Explicit colour key/spill/defringe, connected components, heuristic hints, bounded nearby-source fill; no ML model/code copied |
| `src/animation/rigTemplates.ts` + tests | Original FabPoser v0.10 code | Project licence | Object-specific templates; no Rigby2D/2DAutoRigger/Rig-C code or data copied |
| `src/animation/evaluator.ts`, `recording.ts` + tests | Original FabPoser v0.10 code | Project licence | Deterministic evaluation/interpolation/playback validation and recording helpers |
| `src/animation/turntable.ts` + tests | Original FabPoser v0.10 code | Project licence | Bounded 2.5D pose plans; reuses existing FabPoser `ViewportEngine` |
| `src/animation/AnimationWorkspace.tsx`, `AnimationStage.tsx`, `renderScene.ts`, `animationWorkspace.css` | Original FabPoser v0.10 code | Project licence | Isolated `?workspace=animation` route; existing editor layout untouched |
| `scripts/animation-corpus-experiment.mjs`, `scripts/animation-corpus-contact-sheets.py`, `scripts/animation-e2e.mjs` | Original FabPoser v0.10 code | Project licence | Reproducible corpus experiments/tests; Python uses existing Pillow/numpy environment, no packages installed |
| Research docs / snapshots | FabPoser synthesis + public URLs/metadata | FabPoser documentation; quoted facts attributed to upstream | Raw third-party docs only under git-ignored `FposerLabs/AnimationResearch/source-snapshots` for audit; not redistributed |

No new npm runtime/dev dependency was introduced; `package.json` gained only the `e2e:animation` script. Existing dependencies retain their earlier notices in `THIRD-PARTY-NOTICES.md` and lockfile (React 19.3.1 MIT, Three 0.187.0 MIT, `onnxruntime-web` 1.31.1 MIT, Vite 8.4.3 MIT, TypeScript 5.9.3 Apache-2.0, Vitest 5.1.2 MIT, Prettier MIT, playwright-core 1.66.0 Apache-2.0, gltf-validator Apache-2.0, etc.).

## 2. Reference projects audited (no code copied / no dependency)

| Project | Source revision | Code/product licence | Assets/weights/notices | Disposition | Attribution obligation if later reused |
|---|---|---|---|---|---|
| Rigby2D | `jaisurya-dev-art/rigby2d` @ `b01337323714125cd9b5b3befc2a93ac807cdd75` | MIT OR Apache-2.0 (dual per README; GitHub API reported Apache-2.0) | Demos/branding/trademarks separate (`DEMO-LICENSE.md`, `TRADEMARKS.md`); bundled Pyodide/CPython own terms | Reference only | Retain copyright + chosen MIT/Apache notice if any code later copied (not in v0.10) |
| 2DAutoRigger | `matbn/2DAutoRigger` @ `a0e7c259753b9fe349b96f2663c9e3285c29dc31` | Apache-2.0 core per README/pyproject; GitHub API could not classify UTF-16 `LICENSE` | Adapters separate packages; `sam3` Meta SAM License gated, `birefnet` MIT, `humanparsing` MIT, `rtmpose` Apache-2.0, `lama` Apache-2.0; no weights shipped | Reference only (refine gate/provenance/plugin pattern) | Apache-2.0 NOTICE/LICENSE if code later reused; adapter/model licences separately |
| Rig-C core | `rig-c/core` @ `c5917b16a831eaaa5ee939295a31c5d4954a661f`; package v3.13.1 | MIT code | `NOTICE.md`: Spine Runtimes/Web Player references trigger Spine Runtimes License/Editor License; official Spine example frames excluded/attributed; exam content CC BY-NC 4.0 | Reference only (validation/refusal/review architecture) | MIT notice if code later reused; Spine runtime terms if integrated |
| Rig-C parts/play/pose/review | `0dc94665…`, `01ea1983…`, `7d2958c5…`, `e7bcc0cb…` | MIT code | Own third-party notices; no code/data copied | Reference only | MIT if ever reused |
| Spine runtimes | `EsotericSoftware/spine-runtimes` @ `25f3ffa397a126df957a0b50b5648f6f50831a41` | Spine Runtimes License Agreement (not OSI; GitHub API NOASSERTION) | Commercial editor required per terms in some integrations | Interoperability reference only; no runtime bundled | Spine licence + copyright notice if ever integrated; requires ADR |
| DragonBonesJS | `DragonBones/DragonBonesJS` @ `07615912ecb360437bc2eb7506cce46f49347094` | MIT | — | Reference only | MIT if ever reused |
| OpenToonz | `opentoonz/opentoonz` @ `c09fc4483c18d1ae985f31ac593c92a156e47e5d` | BSD-style in `LICENSE.txt` with third-party components | Third-party notices in repo | Reference only | License/third-party notices if reused |
| Aseprite | `aseprite/aseprite` @ `a42748c7b79641a45c4356285678be1a73c21e68` | Proprietary EULA/source-available (not OSI open source) | EULA; official binaries paid | Reference only | EULA prohibits copying/distribution except per terms |
| LibreSprite | `LibreSprite/LibreSprite` @ `ee3defcbbfddc9068e0a1a186158abfcdc87ebae` | GPL-2.0 | Fork lineage | Reference only | GPL-2.0 if ever reused |
| Krita | `KDE/krita` @ `dd8726dc78dcababb9ac6f884be5d8abd2db27a1` | GPL-3.0 | Third-party notices | Reference / existing ORA interop (already documented) | GPL obligations if code ever linked/copied |
| Blender | `blender/blender` @ `fd544825489ae00bc60451a5adcd85de71648eef` | GPL-3.0-or-later (with third-party licenses) | Blender Foundation notices | Reference only | GPL if ever reused |
| Godot | `godotengine/godot` @ `1d0a6fe97e8e19781f4915dafa6f745f795ce73e` | MIT | Skeleton2D docs official | Reference only | MIT if ever reused |
| Unity 2D Animation / 2d-extras | `Unity-Technologies/2d-extras` @ `8de698ac55b7ed01ec95a43e714c6358505b8110` | Unity Companion License; package terms; proprietary engine | Unity trademarks | Reference only | Unity licence terms; not portable/free |
| Live2D Cubism SDK Web Framework | `Live2D/CubismWebFramework` @ `9ffc7e178a106c14735a3e4e3b7cf40c419e9c3e` | Live2D Cubism SDK Release License (business users above JPY 10M must obtain release licence) | Live2D terms | Reference only | Live2D SDK licence if ever integrated |
| Rive runtime | `rive-app/rive-runtime` @ `04fd8a6a613f0c497d620f8bd6a0d63a66224ee4` | MIT runtime | Rive editor/service proprietary terms; `.riv` format ownership | Reference only | MIT runtime notice if reused |
| Pixelorama | `Orama-Interactive/Pixelorama` @ `9d7d2427a1c8e96d2982795df99a01bd693c3f70` | MIT | Godot engine MIT | Reference only | MIT if reused |
| Moho / Toon Boom Harmony / Creature / Spriter | Official product pages retrieved 2026-12-24 (Creature connection failed; not verified) | Proprietary commercial | Commercial EULAs; features from official docs only | Reference only, not installed | No reuse without commercial licence |
| AniCraft / PhotoCraft / VectorCraft / TextureCraft / Craft Anything | Installed ArtCraft CLIs inspected: AniCraft 0.3.0, PhotoCraft 0.24.6 (3d66f4ef4), VectorCraft 0.27.0, TextureCraft 0.7.4 (a9bcffc), Craft Anything 0.7.0 | Each app's own licences in `C:\Program Files\...` (e.g. AniCraft README/downloads state ArtCraft licensing; installed notices/licenses present) | Fonts/OFL and third-party notices in installations; no files copied | Inspected for handoff suitability; no dependency/integration code | No file redistribution; if automated later, follow each app's licence/CLI terms |
| LightCraft | Not installed (searched Program Files, AppData, Start Menu; no LightCraft binary) | N/A | N/A | Not available; no integration claimed | N/A |
| FigCraft | Installed app/MCP; automation root confined to `C:\Users\Administrator\I-Total-Transfer-FigCraft` | Proprietary app; design output belongs to user | No repository `design/FabPoser.figcraft` read/write possible through MCP | Authorized-root design/handoff only; access limitation documented | No credentials/settings committed |

## 3. Model candidates licence matrix (summary; details in `animation-model-registry.md`)

| Model / artifact | Code licence | Weight licence / terms | Commercial implication | Downloaded/executed locally in v0.10? |
|---|---|---|---|---|
| GroundingDINO tiny/base | Apache-2.0 (repo) | Apache-2.0 (HF cards) | Allowed with notices | No / No |
| SAM 2.1 tiny/small, SAM 2 large | Apache-2.0 | Apache-2.0 (HF cards) | Allowed with notices | No / No |
| SAM 3 | Repo API NOASSERTION | HF `other`, manual gated; Meta SAM License | Requires acceptance/legal review | No / No |
| BiRefNet / portrait | MIT | MIT (HF cards) | Allowed with notices | No / No |
| RMBG-1.4 | Card/code not fully audited | `bria-rmbg-1.4` (source-available non-commercial per card) | Commercial agreement required | No / No |
| RMBG-2.0 | Card | `bria-rmbg-2.0`, CC BY-NC 4.0 link, auto-gated | Non-commercial unless BRIA commercial licence | No / No |
| ViTMatte small composition-1k | HF card | Apache-2.0 | Allowed with notices | No / No |
| RobustVideoMatting | GPL-3.0 | Not independently verified | Copyleft obligations | No / No |
| LaMa / big-lama mirror | Apache-2.0 | Apache-2.0 (HF card) | Allowed with notices; verify mirror provenance/training data | No / No |
| RTMPose / mmpose | Apache-2.0 | Per-checkpoint/dataset audit required | Review required | No / No |
| DWPose | Apache-2.0 | Per-checkpoint audit required | Review required | No / No |
| MediaPipe | Apache-2.0 | Per-model card audit required | Review required | No / No |
| DeepLabCut | LGPL-3.0 | User-trained weights/datasets | Copyleft/library obligations | No / No |
| Ultralytics YOLO pose | AGPL-3.0 | AGPL/commercial licence | Commercial licence or AGPL compliance | No / No |
| Wav2Lip | Licence undefined in API; audit required | Not fetched | Not cleared | No / No |
| SadTalker | NOASSERTION/custom; audit | Not fetched | Not cleared | No / No |
| LivePortrait | GitHub NOASSERTION; HF MIT | HF MIT (reconcile terms) | Review required | No / No |
| Wan2.2-Animate-14B | Apache-2.0 | Apache-2.0 | Allowed with notices | No / No |
| MusePose | — | CreativeML OpenRAIL-M | Use restrictions apply | No / No |
| MimicMotion / Champ | NOASSERTION / MIT (HF weights 401) | Audit/gated | Not cleared | No / No |
| RIFE | MIT | Weights not verified | Audit weights before use | No / No |
| TRELLIS / TRELLIS.2-4B | MIT | MIT (HF cards) | Allowed with notices | No / No |
| Stable Fast 3D / SPAR3D | Stability repos | Stability AI Community License, auto-gated | Custom licence/revenue review | No / No |
| TripoSR | MIT | MIT (HF card) | Allowed with notices | No / No |
| Hunyuan3D-2 / mini | Repo API NOASSERTION | Tencent Hunyuan Community License, metadata EU-disallowed flag | Custom/EU restriction review | No / No |
| UniRig | MIT | MIT (HF card) | Allowed with notices | No / No |
| Pre-existing depth models (`da2-vits-fp16`, `da2-vits-quant`, `da3-small-onnx`) | Tiefling MIT / community export / Apache-2.0 recorded earlier | Depth Anything V2 Small Apache-2.0; DA3 Apache-2.0 recorded earlier | Already qualified in v0.9.2 evidence | Existing assets retained, not re-downloaded for v0.10 |

## 4. FposerLabs private corpus provenance

- **Inputs:** 9 private PNG files under git-ignored `FposerLabs/` (root files + `rabbit with objects/`); total 9,374,333 bytes before generated outputs. Every source file's SHA-256 is recorded in `docs/evidence/v010-corpus-manifest.json` and `FposerLabs/Reports/corpus-manifest.json`.
- **Immutability:** experiment script hashes all source files before and after; totals record `sourceHashesUnchanged: true`. No source file was renamed, edited, moved or committed.
- **Generated outputs:** all experiment outputs/previews/contact sheets/JSON reports are under `FposerLabs/AnimationResearch`, `Segmentation`, `LayerReconstruction`, `Rigging`, `Animation`, `Turntable`, `3D`, `Reports` — all git-ignored. No private artwork or generated imagery is committed.
- **Committed metadata:** only relative paths, dimensions, modes, byte counts, SHA-256 hashes and experiment metadata are committed under `docs/research/` / `docs/evidence/`; this is metadata about the corpus, not the artwork. One corpus asset is adult/private content; no preview is committed and it must not be redistributed.
- **Derived provenance in data model:** every node/asset carries `provenance.kind` (`source-faithful`, `masked-keyed`, `depth-warped`, `manually-repaired`, `ai-inferred`, `deterministic-heuristic`), `sourceAssetId: "source"`, immutable source SHA-256, operation string, `derivedFrom` references, optional notes/operation id/time. Background reconstruction explicitly says filled pixels are derived nearby-source clones, not recovered hidden truth; unresolved regions are transparent and flagged `needs-correction`.
- **Manual corrections:** corpus experiment `manualCorrections: []` (offline experiment applies all proposals without manual edits); UI corrections are stored in edited scene transforms/names/validation/rigs and project file. No manual correction is claimed where none was performed.

## 5. Local evidence provenance

- Unit tests: 46 earlier + new animation test files, final counts in `docs/evidence/v010-final-regression.md`.
- Browser E2E: `docs/evidence/v010-animation-e2e.json` (43 checks) with synthetic fixture generated by the test script; no third-party art; screenshots `docs/evidence/v010-animation-*.png`.
- Corpus experiment: `FposerLabs/Reports/benchmark.json` + `benchmark.md`; runtime Node v26.12.1, platform win32 10.0.19045 x64, CPU Ryzen 5 7600X, 31.1 GB RAM; model revision null (no AI model executed); 9 assets, 8 rigs structural+motion valid, 8 deterministic clips, 0 failures, source hashes unchanged.
- No credentials, private keys, model weights or large generated outputs are committed.
