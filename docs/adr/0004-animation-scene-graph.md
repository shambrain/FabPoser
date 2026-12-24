# ADR-0004: Additive Animation Scene Graph and Schema v5 Extension

**Status:** Accepted — implemented on `feat/v0.10-animation-foundation` (baseline `6f4716e62385e4977f8924811249254474626dcd`)  
**Date:** 2026-12-24  
**Supersedes/extends:** existing layer scene in `src/state/editing.ts` and binary container schema v5 in `src/state/projectBinary.ts` (additive only)

## Context

FabPoser v0.9.2 stores projects in a bounded binary container (`FPOSBIN1`, container version 1, manifest schema version 5) with content-addressed assets and an existing `LayerScene` (`version: 1`) inside `editing`. That model already has stable layer/group IDs, raw/edited asset references, provenance, per-layer alpha/depth, and strict validation. v0.10 must add animation-ready objects, object-specific rigs, clips/keyframes, semantic extraction proposals, background-hole derived layers and bounded 2.5D turntable pose plans **without** replacing the existing renderer, depth system, layer editor, model manager, binary format, or export pipeline, and without migrating existing projects.

The main design constraints are source immutability, stable identity across save/reopen, truthful provenance for derived pixels, deterministic evaluation, strict corrupt-input rejection, and default-editor isolation.

## Decision

1. **New independent canonical scene model** (`src/animation/sceneGraph.ts`):
   - `format: "fabposer-animation-scene"`, `sceneVersion: 1`, stable `scene.id`.
   - Scene canvas (`width/height`, `srgb`, `source-pixels-y-down`), frame rate, duration, background, camera (`OrbitSettings` bounded), scene-level provenance, nodes, rigs, clips and selected clip.
   - Semantic object nodes use stable string IDs (`node:…`) and explicit `parentId` with canonical rebuilt `children`, draw order via canonical `zIndex`, transform around `pivot`, opacity/visibility/lock, local bounds, normalized depth, source asset reference (`"source"`), derived asset IDs, mask/depth asset IDs, object category/role, provenance, confidence, validation state and extraction metadata.
   - Object categories: character, character-part, prop, weapon, vehicle, mechanical-component, creature, background, foreground, environment, effect, generic.
   - Rig model: one rig per node, template ID, mode (`rigid-cutout`/`hybrid`/`weighted-mesh`), bones with parent relationships and bind pose, joints, constraints, IK chains, sockets, pins, attachments, optional mesh vertices with normalized weights and triangles.
   - Animation model: clips with duration/frame rate/loop, tracks by kind (`transform`, `bone`, `mesh`, `camera`, `visibility`, `opacity`), keyframes with linear/step/bezier (cubic-bezier control points), events and clip provenance.
2. **Strict validation and pure mutations** (`sanitizeAnimationScene`, `validateAnimationScene`):
   - Strict by default: duplicate IDs, cycles, dangling refs, non-finite numbers, invalid bounds/opacity/weights, bad clip targets/properties, duplicate key times, out-of-range times/version are errors. Non-strict repair requires an explicit `{strict:false}` option.
   - All editing operations (rename/move/rotate/scale/pivot/visibility/lock/duplicate/reorder/attach/detach/delete derived/add-remove rig) return validated canonical scenes; attach/detach preserve world placement where matrix decomposition is exact and refuse sheared/reflected cases instead of silently distorting.
   - Bounded limits: 512 nodes, 512 rigs, 256 clips, 4096 tracks/clip, 4096 keys/track, 1024 events, 256 bones, 4096 mesh vertices, 8192 triangles, 256 derived assets, 128 MB per asset, 8 MP extraction prototype input limit (project container remains 8192 px / 32 MP).
3. **Additive v5 container manifest extension** (`src/animation/persistence.ts`, `src/state/projectBinary.ts`):
   - `BinaryProjectManifest` gains optional `animation: BinaryAnimationManifest`; `schemaVersion` remains `5`.
   - `animation` contains `sceneVersion: 1`, `sceneSha256` (SHA-256 of the canonical `JSON.stringify(scene)`), canonical scene JSON, and descriptors for derived assets (`id`, `role`, `width`, `height`, `channels`, `sha256`, provenance). Derived binary payloads use the existing container asset section (content-addressed, deduplicated, bounded, hash-verified), not base64.
   - Build validates scene canvas/provenance against the immutable source, validates all referenced derived assets, adds only referenced assets, hashes every payload and records the scene hash. Parse verifies source/scene/asset hashes, dimensions/channels/lengths, provenance, scene schema, dangling references and unreferenced animation descriptors; any failure throws the existing `ProjectFormatError` contract.
   - `EditorState` carries an optional `animation: AnimationBundle | null` through `PROJECT_LOADED` and `buildBinaryProject`; `SOURCE_LOADED`/`NEW_PROJECT` reset it. Projects without animation omit the manifest key and behave byte-semantically as before.
4. **Truthful derived assets**:
   - Source bytes and hash are never modified. Reference node (`node:source`, role `reference`, locked) is read-only and cannot be moved/deleted/rigged.
   - Extracted object layers and background plate are separate derived assets with provenance and validation state; bounded nearby-pixel fill explicitly reports filled vs unresolved pixels and uses `needs-correction` when unresolved regions remain.
5. **Isolation**:
   - Experimental UI lives at `?workspace=animation` / `#animation` (`AnimationWorkspace`) and imports its own CSS; default `App` layout and behavior are unchanged except preserving the optional animation bundle through project open/save.
   - No external animation runtime/model/package dependency is added. Rigby2D, 2DAutoRigger and Rig-C are reference-only audits.

## Alternatives considered

| Alternative | Why not chosen |
|---|---|
| Bump binary schema to v6 and migrate all existing projects | Premature migration; breaks the explicit v0.10 requirement to preserve v5 and not migrate old projects; larger regression surface |
| Separate `.fabposer-anim` sidecar project file | Two files can desync; loses existing single-file persistence/recovery and asset dedup; future optional export is still possible |
| Extend `editing.scene` LayerScene to carry rigs/clips | Couples animation semantics to layer editor schema/version and risks breaking existing layer tests/ORA export; animation nodes have different semantics from raster layers |
| Store animation JSON/base64 inside manifest without asset section | Loses bounded container streaming/dedup and hash verification, bloats manifest, risks V8 string limits |
| Depend on Rigby2D/Rig-C/2DAutoRigger runtime/format now | Unreviewed licences/hardware/security coupling; user required no dependency without separate ADR; formats/runtime terms need independent adoption decision |

## Consequences and compatibility

- **Backward compatibility (new reader ← old project):** all v1–v4 JSON and v5 binary projects without `animation` load unchanged. Existing scene/depth/layer/export/recovery tests pass.
- **Forward compatibility (old v0.9.2 reader ← animation-bearing v5):** v0.9.2's strict asset verifier does not know animation asset references and therefore **fails closed** with a project format error rather than silently dropping animation assets. Animation-bearing projects require FabPoser v0.10+; this limitation is documented in `docs/research/v010-scene-graph-schema-proposal.md`.
- **Recovery:** autosave/recovery stores the same verified binary project blob, so animation travels with it; `projectContentUnchanged` includes the animation bundle reference; parser/hash validation still applies on recovery.
- **Future migrations:** `animation.sceneVersion` is independently versioned; unknown newer versions fail with `UNSUPPORTED_VERSION`; future migrations should add pure `v1 → vN` converters and round-trip/corrupt/recovery tests before bumping.
- **Limits:** animation extraction prototype is bounded to 8 MP input (clear error), while projects/source still support up to 32 MP; UI disables depth-requiring turntable when no depth exists; no 3D base is claimed.
- **Verification:** see `src/animation/*.test.ts` (scene/ops/corrupt, bundle/hash/v5, extraction, rigs, evaluator/recording, turntable poses), `scripts/animation-e2e.mjs` (43 browser checks) and corpus benchmark.
