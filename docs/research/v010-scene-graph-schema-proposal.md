# v0.10 Animation Scene Graph & Schema v5 Compatibility Proposal

**Status:** Implemented as additive extension (ADR-0004); baseline v5 container remains `schemaVersion: 5`  
**Implementation:** `src/animation/sceneGraph.ts`, `src/animation/persistence.ts`, `src/state/projectBinary.ts`, `src/state/editorReducer.ts`, `src/state/project.ts`, `src/state/projectRecovery.ts` (animation carry-through and recovery content identity)

## 1. Compatibility matrix

| Reader / writer | Old project (JSON v1–v4 / binary v5 no `animation`) | New project without animation | New project with `animation` |
|---|---|---|---|
| v0.9.2 reader/writer | Loads/saves unchanged | Loads/saves unchanged (no `animation` key) | **Fails closed** (`ProjectFormatError` during asset verification: animation payloads are not referenced by v0.9.2 manifest fields) — no silent animation loss |
| v0.10 reader/writer | Loads unchanged; editor/open/save preserves existing fields and writes no `animation` unless one exists | Loads/saves; output omits `animation` key | Loads/saves with hash-verified `animation`; editor preserves bundle through open/save/recovery; animation workspace edits it |
| Legacy JSON JSON project (`.fposer` v1–v4) | Still parsed/migrated by existing `parseProject` path; no animation field added in v0.10 | Same | Not produced by workspace (workspace always saves binary v5) |

`animation` is optional and namespaced; `schemaVersion` remains 5. Future schema negotiation can promote it only through an explicit migration ADR. New versions fail `UNSUPPORTED_VERSION`; corrupt/tampered data fails `HASH_MISMATCH` / `INVALID_MANIFEST` / `INVALID_ASSET` / `TOO_LARGE`.

## 2. Container manifest extension

Existing `BinaryProjectManifest` fields are untouched. Optional extension:

```json
{
  "format": "fabposer-project",
  "schemaVersion": 5,
  "container": { "format": "fabposer-binary-container", "version": 1 },
  "source": { "sha256": "<source sha>", "asset": "<source sha>" },
  "editing": { "sceneSha256": "<layer scene sha>", "scene": { "version": 1, "layers": [], "groups": [] } },
  "animation": {
    "sceneVersion": 1,
    "sceneSha256": "<sha256(JSON.stringify(scene))>",
    "scene": { "format": "fabposer-animation-scene", "sceneVersion": 1, "id": "scene:…" },
    "assets": [
      {
        "id": "asset:obj-<source8>-01:rgba",
        "role": "rgba",
        "width": 1024,
        "height": 1024,
        "channels": 4,
        "sha256": "<payload sha>",
        "provenance": {
          "kind": "masked-keyed",
          "sourceAssetId": "source",
          "sourceSha256": "<source sha>",
          "operation": "connected-component extraction …",
          "derivedFrom": ["source"]
        }
      }
    ]
  },
  "assets": [
    { "sha256": "<source sha>", "bytes": 12345 },
    { "sha256": "<payload sha>", "bytes": 4194304 }
  ]
}
```

Rules:
- No base64 in manifest; derived payloads live in the existing content-addressed asset table (deduped by SHA-256, bounded per asset ≤128 MiB, total ≤1 GiB, ≤512 assets).
- Animation asset descriptors are bounded separately to 256 logical derived assets; duplicate logical IDs, wrong roles/channels, dimensions not matching scene canvas/source, wrong data length, mismatched asset hash, provenance source hash mismatch, or `source-faithful` provenance on a derived asset are rejected.
- Only referenced assets are serialized; unreferenced bundle assets are pruned before build. On parse, every descriptor must be referenced by at least one node (`derivedAssetIds`, `maskAssetId`, `depthAssetId`) and every node reference must resolve; dangling/unreferenced declarations fail.
- Scene hash covers the canonical scene JSON as stored (`JSON.stringify`). Any edit/tamper causes `HASH_MISMATCH`.
- Source dimensions/hash come from the project source; animation scene `canvas.width/height` must match source dimensions and scene/asset provenance must pin the immutable source SHA-256.

## 3. Canonical animation scene

```text
AnimationScene
  format = "fabposer-animation-scene"
  sceneVersion = 1
  id: ID
  canvas { width, height, colorProfile: "srgb", coordinateSystem: "source-pixels-y-down" }
  frameRate (1..240), duration (0..3600 s)
  background { color: "#rrggbb", transparent: boolean }
  camera: OrbitSettings (bounded yaw/pitch/roll/fov/zoom/pan/target/gapOverlay)
  provenance? { sourceAssetId: "source", sourceSha256, generator?, createdAt? }
  nodes: ObjectNode[]            // canonical order by zIndex 0..n-1
  rigs: Rig[]                    // max 512; at most one rig per node
  clips: AnimationClip[]         // max 256
  selectedClipId: ID | null
```

### 3.1 ObjectNode

| Field | Type / constraints | Notes |
|---|---|---|
| `id` | `ID` pattern `^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$`, unique | Stable across save/reopen; never regenerated on rename/move |
| `name` | 1..120 cleaned characters | User-editable |
| `category` | character, character-part, prop, weapon, vehicle, mechanical-component, creature, background, foreground, environment, effect, generic | Object-specific classification/rig mapping |
| `role` | object, background, reference, effect, environment | `reference` immutable root (`node:source`); cannot delete/attach/rig/move |
| `parentId`, `children` | parent ID or null; children rebuilt canonically | Cycles/dangling parents rejected; attach/detach preserve world matrix where decomposable |
| `visible`, `locked`, `opacity` | boolean, boolean, 0..1 | Lock blocks transform/rig creation; visibility persisted |
| `transform` | `x,y` ±8192 px, `rotation` ±36000°, `scaleX/scaleY` 0.01..100 | Applied about pivot: `T(x+p)·R·S·T(-p)` |
| `pivot` | x,y in local source coordinates | Editable; pivot marker shown |
| `depth` | 0 (far) .. 1 (near) | Measured depth average or explicit heuristic (labeled) |
| `bounds` | x,y,width≥0,height≥0 | Local source bounds (derived mask bbox) |
| `sourceAssetId` | `"source"` | Immutable source pixels |
| `derivedAssetIds` | unique asset IDs ≤64 | Full-canvas RGBA/background/inpaint assets |
| `maskAssetId`, `depthAssetId` | asset ID or null | Optional mask/depth derived assets |
| `zIndex` | canonical integer 0..n-1 | Sibling reorder / draw order |
| `rigId` | rig ID or null | Must match a rig whose `nodeId` is this node |
| `provenance` | kind + source asset/hash + operation + derivedFrom + optional notes/id/time | `kind`: source-faithful, masked-keyed, depth-warped, manually-repaired, ai-inferred, deterministic-heuristic |
| `confidence` | 0..1 | Low-confidence extraction suggestions surfaced in UI |
| `validationState` | approved, unreviewed, needs-correction, rejected | Approval is explicit |
| `extraction`? | method, prompt?, proposalId?, colorKey? | Records heuristic/keying context |
| `userCorrected`? | boolean | True after user edits |

Stable IDs example: `node:source`, `node:bg-<source8>`, `node:obj-<source8>-01` for extraction; scene ops keep IDs unchanged; duplicate receives explicit new ID (`node:dup-1` in UI).

### 3.2 Rig

```text
Rig {
  id, nodeId, templateId, name,
  mode: "rigid-cutout" | "hybrid" | "weighted-mesh",
  bones: [{ id, name, parentId, length, x, y, rotationDeg, bindX, bindY, bindRotationDeg }],
  bindPose: [{ boneId, x, y, rotationDeg }],       // canonical snapshot of bind fields
  joints: [{ id, name, x, y, boneId }],
  constraints: [
    { id, type: "rotation-limit"|"translation-limit"|"ik-chain"|"pin", boneId,
      targetBoneId?, targetSocketId?, minDeg?, maxDeg?, minValue?, maxValue? }
  ],
  ikChains: [{ id, name, boneIds[], targetSocketId }],
  sockets: [{ id, name, x, y, boneId }],
  pins: [{ id, name, x, y, boneId }],
  attachments: nodeIds[],
  mesh: null | { id, deformationMode, vertices: [{ id, x, y, weights:[{boneId, weight}] }],
                 triangles: [[a,b,c], ...] },
  provenance, validationState, confidence
}
```

Validation: unique IDs; bone parents exist with no cycles; constraint/socket/IK references exist; rotation/translation bounds valid; mesh required for weighted mode; every weight references a bone, is positive and sums to 1 ±0.02; triangles reference distinct valid vertex indices. Additional `validateRig(rig, scene)` checks template/category compatibility and warns on unreviewed/low-confidence/unused mesh. Template/category mapping: humanoid ← character/character-part; mechanical-aircraft ← vehicle/mechanical-component; prop-pivot ← prop/weapon; creature ← creature; background/effect/generic have no default template.

### 3.3 AnimationClip / Track / Keyframe

```text
AnimationClip {
  id, name, duration (0<s≤3600), frameRate (1..240), loop,
  tracks: Track[], events: Event[], provenance
}
Track {
  id, kind: "transform"|"bone"|"mesh"|"camera"|"visibility"|"opacity",
  targetId, property, keys: Keyframe[]
}
Keyframe {
  id, time (0≤t≤duration, unique per track after sort),
  value: number | boolean, interpolation: "linear"|"step"|"bezier",
  bezier?: [x1,y1,x2,y2] with x1,x2∈[0,1]
}
Event { id, time, name, payload? }
```

Allowed property grammar:
- `transform`: node target; `x`, `y`, `rotation`, `scaleX`, `scaleY` (numeric).
- `opacity`: node target; `opacity` (numeric, evaluated clamp 0..1).
- `visibility`: node target; `visible` (boolean; sampled step/hold).
- `camera`: target `scene:camera`; `yawDeg`, `pitchDeg`, `rollDeg`, `fovDeg`, `zoom`, `panX`, `panY`, `targetX`, `targetY`, `targetZ`; output sanitized through orbit bounds.
- `bone`: rig target; `bone:<boneId-or-unprefixed-id>:rotationDeg|x|y` (numeric, absolute pose values evaluated from bind).
- `mesh`: rig target with mesh; `mesh:<vertexId>:x|y` (numeric absolute vertex coordinate).
Keys sorted by time then ID; duplicate times rejected; evaluator samples linear, step, cubic-bezier easing (`x` solved by Newton+bisection), loops wrap time, non-loop clamps, events up to sampled clip time.

Time representation is seconds (`number`); frame sampling is deterministic `frame / fps`. Evaluated output includes node local/world matrices, world bounds, rig bones/mesh vertices, camera, events; it is a pure function and never mutates the scene.

## 4. Semantic extraction bundle and derived asset rules

- `runSemanticExtraction` stages: validate source/limit → background/alpha analysis → explicit colour key (off by default, sampled colour/tolerance/softness/spill/defringe) → connected components (8-connected, bounded 4096 raw components / 8 MP) → geometric/prompt keyword classification with confidence + correction suggestion → depth average or explicit heuristic → point/box/text prompt filtering → overlap/occlusion pairs → exposed hole detection → bounded 4-neighbour nearest-source BFS fill (`maxRadius` 0..64) → user approval → `buildSceneFromExtraction`.
- Mask refinement supports bounded grow/shrink ±8 px and box feather 0..8 px non-destructively.
- Extraction methods: alpha components, explicit colour key, user point/box, manual/imported; text prompt is documented as a keyword/geometry heuristic, not learned semantic segmentation.
- Background fill pixels are derived, labelled with provenance and unresolved masks; large holes remain transparent/unresolved and flagged, never silently stretched.
- Default scene build includes: immutable hidden reference node (`node:source`), separate background node (`node:bg-<source8>`), and approved object nodes only; unapproved proposals are not added.

## 5. Migration, round-trip and failure behaviour

| Case | Behaviour |
|---|---|
| Existing v5 without `animation` | `parseBinaryProject` returns no `animation` field; rebuild omits `animation`; existing tests byte/semantic checks pass |
| Existing v5 with `animation` | Strict parse + hash checks; `EditorState.animation` set; saving writes same canonical bundle (unused assets pruned) |
| Legacy JSON v1–v4 | Existing migration path unchanged; no animation field |
| Future `animation.sceneVersion` >1 | `UNSUPPORTED_VERSION` |
| Tampered scene / asset hash / mismatched length / provenance source hash | `HASH_MISMATCH` / `INVALID_MANIFEST` / `INVALID_ASSET`; parse aborts, no partial load |
| Missing/dangling derived asset reference | `INVALID_ASSET`; build/reload rejects |
| Duplicate IDs, scene cycles, NaN, invalid scale/opacity/weights/clip target/key time | Strict sanitize throws; non-strict repair only explicit |
| Disk write/failure/recovery | Existing native writer/recovery pipeline stores/parses the same binary blob; `projectContentUnchanged` includes animation reference; recovery tests cover adapter/status logic and persistence tests cover saved blob round-trip |
| v0.9.2 opening new animation file | Fails closed on unreferenced derived assets; upgrade to v0.10 required (documented limitation) |

Automated coverage locations: `src/animation/sceneGraph.test.ts` (7 tests), `persistence.test.ts` (5 tests including binary with/without animation + tamper), `semanticExtraction.test.ts` (11), `rigTemplates.test.ts` (5), `evaluator.test.ts` (5), `evaluator-recording.test.ts` (3), `turntable.test.ts` (4), plus browser `scripts/animation-e2e.mjs` (43 checks) and corpus experiment (`FposerLabs/Reports/benchmark.json`).

## 6. Deferred proposals

- Optional future import/export adapters for Spine/Rigby2D/AniCraft/OpenRaster clip/rig data require separate ADRs and licence/hardware review; not part of v0.10.
- A strict migration harness for future `sceneVersion` increments should add golden v1 fixtures and explicit upgrade functions.
- AI segmentation/matting/inpainting adapters can later populate the same node/asset schema; they must produce derived assets with `ai-inferred` provenance and remain behind explicit opt-in/download/licence acceptance, never required for core editing.
