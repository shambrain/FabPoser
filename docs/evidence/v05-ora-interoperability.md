# FabPoser v0.5 OpenRaster (.ora) interoperability & conformance (2026-12-17)

## Standard used

- **OpenRaster file layout specification 0.0.6** — ZIP container, `mimetype` first and STORED
  containing exactly `image/openraster`, UTF-8 `stack.xml`, referenced `data/` PNGs,
  `mergedimage.png`, and `Thumbnails/thumbnail.png` (8-bit non-interlaced, at most 256×256,
  aspect-preserving without upscaling).
- **OpenRaster layer stack specification 0.0.6** — root `stack` without attributes; nested `stack`
  elements for groups with `name`, `opacity`, `visibility`, `composite-op`, and `isolation`
  (`isolate`/`auto`); `layer` with required `src`, optional `name`, `x`, `y`, `opacity`,
  `visibility`, `composite-op`; source-over (`svg:src-over`) default; first child is topmost.
- **Official extension:** `edit-locked="true"` on layers is the published OpenRaster layer
  edit-locking extension (supported by Krita). It is written only for locked layers.

Spec sources inspected: `https://openraster.org/baseline/file-layout-spec.html`,
`https://openraster.org/baseline/layer-stack-spec.html`, and the current RELAX NG schema linked
from the stack specification.

## What FabPoser writes

`src/lib/openRaster.ts` now writes `version="0.0.6"` with a deterministic stored ZIP:

- `mimetype` is the first archive entry, STORED, exact `image/openraster`.
- `stack.xml` is UTF-8, `xres="72" yres="72"`, root stack has no attributes.
- Layers are topmost-first. Each `data/layerN.png` is an RGBA PNG with the immutable source pixels,
  mask and transform **rasterized** into the layer image; `opacity` and `visibility` remain XML
  attributes; `edit-locked="true"` is emitted for locked layers.
- Groups are written as nested `<stack name=... visibility=... isolation="isolate">` elements.
  `SceneGroup.parentId` (optional, validated/dropped on cycles or dangling references) provides
  nested groups. Hidden ancestor groups hide their descendants in both `stack.xml` and the
  compositor. Top-to-bottom layer order is preserved inside and across sibling stacks. If a
  hand-built scene has non-contiguous group members, the writer falls back to a flat stack (with
  hidden-ancestor visibility propagated to layers) rather than reordering the flat compositor order.
- XML 1.0 illegal control characters (`U+0000?U+0008`, `U+000B`, `U+000C`, `U+000E?U+001F`,
  `U+FFFE`, `U+FFFF`) are stripped from escaped names/document titles and from scene names during
  sanitize/rename, and apostrophes are escaped with `&apos;`; scene names persist identically through
  the project scene hash.
- An empty scene is represented by one transparent layer named `Empty (transparent)` so the
  baseline stack is non-empty; `mergedimage.png` remains fully transparent. (The current UI always
  keeps an immutable source layer, so this path is for direct API/import use.)
- `mergedimage.png` is the deterministic FabPoser scene composite; `Thumbnails/thumbnail.png` is
  a non-interlaced 8-bit PNG scaled to at most 256 px on the long side while preserving aspect
  ratio.

### Honest limitations

- Masks and rotation/scale/translation transforms are **baked into per-layer PNG pixels**, not
  exported as editable OpenRaster mask/transform metadata. The visual stack round-trips; editing
  the mask or transform as separate structures in another editor is not claimed.
- The Layers UI creates a single flat group level (`Group`/`Ungroup`). Nested groups are supported
  in the scene model, persistence, compositor, XML writer and tests through `SceneGroup.parentId`,
  but there is not yet a dedicated nesting control in the Inspector.
- ZIP entries are STORED (allowed by the spec; no compression). No SVG vector layers or text
  elements are written.
- `edit-locked` is an extension attribute; strict validators that reject extension attributes may
  flag it, while Krita, GIMP/ORA tooling and the official extension proposal accept it.

## Independent parser and reconstruction (`scripts/validate-ora.py`)

The verifier uses only Python's standard library (`zipfile`, `xml.etree.ElementTree`) and Pillow
(no FabPoser code). It checks:

- archive first-entry/mimetype/compression/path safety, required files, referenced vs present
  `data/` entries, no duplicate names;
- XML root/version/width/height/resolution, allowed attributes on root stack, nested stacks and
  layers, opacity/visibility/isolation/composite-op values, required `src`, no stack `x`/`y` in
  0.0.6;
- PNG signatures/dimensions, RGBA layer decodes, merged 8/16-bit color type, non-interlaced
  8-bit thumbnail ≤256 px and aspect ratio;
- **independent rebuild of the isolated layer stack** (bottom-to-top source-over with layer
  opacity, x/y offsets, nested stacks, visibility and stack opacity) and comparison against
  `mergedimage.png`. RGB values hidden under `alpha=0` are ignored because they are not visible.

`FABPOSER_WRITE_ORA_FIXTURES=1 npx vitest run src/lib/openRaster.test.ts` writes the fixture set
under ignored `tests/e2e-output/ora-conformance/`, then:

```powershell
python scripts/validate-ora.py \
  tests/e2e-output/ora-conformance/single.ora \
  tests/e2e-output/ora-conformance/empty.ora \
  tests/e2e-output/ora-conformance/multi-opacity-mask-transform-hidden.ora \
  tests/e2e-output/ora-conformance/nested-groups.ora \
  tests/e2e-output/ora-conformance/large-transparent-1024x512.ora \
  tests/e2e-output/ora-conformance/control-characters.ora \
  tests/e2e-output/ora-conformance/non-contiguous-groups.ora \
  --json-out docs/evidence/v05-ora-independent-validation.json
```

Results (all PASS, tolerance 2; `control-characters.ora` and `non-contiguous-groups.ora` were added with the review fixes):

| Fixture | Coverage | Layers / groups / depth | Composite reconstruction |
|---|---|---|---|
| `single.ora` | single original layer, locking, transparency | 1 / 0 / 0 | maxΔ 0 |
| `empty.ora` | empty scene placeholder, fully transparent merged | 1 / 0 / 0 | maxΔ 0 |
| `multi-opacity-mask-transform-hidden.ora` | multi-layer order, 0.700 opacity, masked hole, +1 px transform, hidden layer, lock | 3 / 0 / 0 | maxΔ 0 |
| `nested-groups.ora` | 3 nested groups (depth 2), hidden group, inner/outer opacity, nested hidden layer | 4 / 3 / 2 | maxΔ 0 |
| `large-transparent-1024x512.ora` | large dimensions, transparency + partial alpha rows, thumbnail 256×128 | 1 / 0 / 0 | maxΔ 0 |
| `control-characters.ora` | layer/group names with XML-illegal C0 controls + apostrophe; well-formed XML | 1 / 1 / 1 | maxΔ 0 |
| `non-contiguous-groups.ora` | grouped layers split by a root layer; flat fallback preserves top-down order | 4 / 0 / 0 | maxΔ 0 |

The app's own E2E OpenRaster export (`tests/e2e-output/v05-openraster-export.ora`) is also parsed
independently and passes: 2 layers, 0.0.6, composite maxΔ 1 with **0 pixels over tolerance 2**;
`mergedimage.png` equals the FabPoser exact-front composite with **0 mismatched RGBA bytes**
(`docs/evidence/v05-ora-export-validation.json`).

## Krita 5.3.2.1 interoperability

Krita is installed at `C:\Program Files\Krita (x64)` and reports **5.3.2.1 (git 0619060)**.
Using its non-interactive CLI:

```powershell
krita.com --nosplash --export --export-filename <out.png> <fixture.ora>
```

all seven conformance fixtures (including the control-character and non-contiguous-group cases)
opened and exported without error. The exported PNGs were compared against each archive's
`mergedimage.png` with Pillow:

| Fixture | Krita export vs `mergedimage.png` | Alpha range (Krita / merged) |
|---|---|---|
| `single` | max channel diff 0 | 128–255 / 128–255 |
| `empty` | max diff 0 | 0–0 / 0–0 |
| `multi-opacity-mask-transform-hidden` | max diff 0 | 128–255 / 128–255 |
| `nested-groups` | max diff 0 | 185–255 / 185–255 |
| `large-transparent-1024x512` | max diff 0 | 0–255 / 0–255 |
| `control-characters` | max diff 0 | 128–255 / 128–255 |
| `non-contiguous-groups` | max diff 0 | 240–255 / 240–255 |

A nested-groups ORA was also saved back out of Krita (`krita-nested-roundtrip.ora`). The round-trip
preserved the three nested group names, hidden-group visibility, opacity values (0.6 / 0.898039),
the inner layer's x/y offsets (1/1), and the `edit-locked` attribute on the original composite.

**Krita caveat:** Krita's own ORA writer reports draft `version="0.0.1"`, adds root-stack
attributes and `x`/`y` offsets on stacks (legacy behavior), and emits a 256×256 upscaled thumbnail
for a 4×4 document. Our 0.0.6 baseline validator correctly flags those as deviations in Krita's
output; it does not indicate a FabPoser writer failure. This validates open/export and round-trip
through Krita's real ORA libraries, not manual interactive GUI editing (no click-through was
automated). GIMP, MyPaint and Scribus were not available/tested.

Evidence JSON: `docs/evidence/v05-ora-krita-validation.json` (fixture hashes, Krita export hashes,
alpha ranges, max diffs and round-trip observations).

## Commands and test coverage

- `npm test` — OpenRaster unit suite covers mimetype-first/ZIP determinism, XML escaping, order,
  opacity/lock, single/empty scenes, nested stacks, hidden nested group rendering, sanitize cycle
  handling, 2048×1024 large transparent image, thumbnail bounds, control-character/apostrophe
  escaping, non-contiguous group flat fallback, and merged/compositor equality.
- `npm run e2e` — exports an ORA through the real app, compares merged RGBA to exact front
  (`0` mismatched bytes), writes the archive, and invokes `scripts/validate-ora.py` on it as an
  independent check.
- `python scripts/validate-ora.py ...` — independent fixture validation above.
