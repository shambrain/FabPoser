# FabPoser v0.5.1 OpenRaster (.ora) interoperability & capability matrix (2026-12-19)

## Writer scope (OpenRaster 0.0.6 baseline)

`src/lib/openRaster.ts` writes deterministic STORED ZIP archives:

- `mimetype` first, STORED, exact `image/openraster`.
- `stack.xml` UTF-8, root `<image version="0.0.6" w h xres="72" yres="72" name>`,
  one non-empty root `<stack>`; layers topmost-first.
- Every emitted layer has `src`, `name`, `x="0"`, `y="0"`, normalized `opacity`, `visibility`,
  `composite-op="svg:src-over"`, optional `edit-locked="true"`; per-layer PNGs contain the immutable
  source pixels with that layer's mask and translation/rotation/scale rasterized into the PNG.
- Nested groups are nested `<stack>` elements with `name`, normalized `opacity` (the v0.5.1 addition;
  applied once by conforming readers), `visibility` and `isolation="isolate"`. `SceneGroup.parentId`
  gives nesting; child order is preserved top→bottom and bottom→top by the writer/validator.
- Non-contiguous malformed hand-built groups cannot be represented as contiguous `<stack>` elements
  without reordering. The writer falls back to a flat stack preserving scene top-down order and
  visibility; for that malformed fallback only, group chain opacity is folded into member layer
  opacity so the flat composite matches. UI/canonical mutations keep groups contiguous, so normal
  exports always use isolated nested stacks.
- Empty groups are omitted from `stack.xml` because baseline stacks must have children; they remain
  authoritatively in `.fposer`. An entirely empty scene still writes one transparent placeholder layer.
- XML 1.0 illegal control characters are stripped and `& < > " '` escaped in names/document title.
- `mergedimage.png` is the deterministic compositor output; `Thumbnails/thumbnail.png` is 8-bit
  non-interlaced, at most 256 px on the long side, aspect-preserving/no upscaling.

## Capability matrix (explicit)

| Feature / property | FabPoser `.fposer` (authoritative, v4) | FabPoser ORA writer (0.0.6) | Krita 5.3.2.1 GUI round-trip | GIMP 3.2.8 GUI round-trip |
|---|---|---|---|---|
| Nested group hierarchy / names / order | Preserved (groups + parentId + contiguous flat order) | Preserved as nested `<stack name>` top→bottom | Preserved in Layers docker and new ORA (`Group 1` > `Lighting FX` > `Face cutout copy copy`) | Preserved in Layers docker and new ORA (same nested names/order) |
| Group visibility / child visibility | Preserved; ancestor hidden cascades | Preserved (`visibility="hidden"`/`visible` on stack; flatten fallback propagates hidden) | Toggling parent/child hides descendants; exported stack visibility preserved | Toggling parent/child works in tree; exported stack visibility preserved |
| Group opacity | Preserved finite normalized 0..1 | Preserved on `<stack opacity>`; isolated semantics; applied once | Changed Group 1 from 80% to 50%; new ORA wrote `<stack name="Group 1" opacity="0.498039">` (Krita 8-bit quantization) | Changed Group 1 to 50%; exported `<stack name="Group 1" opacity="0.5">` |
| Layer opacity | Preserved 0..1 | Preserved decimal `opacity` attribute | Changed Face cutout to 60%; exported `opacity="0.6"` | Changed Face cutout to 60%; exported `opacity="0.6"` |
| Isolation | All groups rendered isolated | `isolation="isolate"` written on group stacks | Preserved `isolation="isolate"`; composite reconstruction within tolerance 2 (maxΔ 2, 0 pixels over) | Export stack has no `isolation` attribute (GIMP 3 ORA exporter omission). Imported group semantics retained visually; FabPoser validator treats absent isolation as default/auto and GIMP merged vs layer reconstruction differs (see GIMP caveat) |
| Layer locks | Preserved | `edit-locked="true"` extension on locked layers | Preserved `edit-locked="true"` on Original composite in new ORA | Exported ORA does not write `edit-locked` on Original composite (GIMP exporter omission); app source lock still immutable in `.fposer` |
| Layer masks | Preserved separately (Uint8Array, hash-verified) | **Rasterized** into per-layer PNG alpha; no editable mask metadata | Baked into layer pixels; no separate mask editable in Krita | Baked into layer pixels |
| Layer x/y translation / rotation / scale | Preserved separately (`LayerTransform`) | **Rasterized** into layer PNG pixels; `x="0" y="0"` written | Krita exports full-canvas trimmed layer PNGs with its own `x/y` offsets (e.g. `x="99" y="49"`) and 0.0.1 root/stack extension attrs; visual composite preserved within quantization | GIMP exports full 512×512 layer PNGs with `x="0" y="0"`; no editable transform metadata |
| Depth offsets / stereo / camera / project history / selection | Preserved/hashed in `.fposer` | **Not represented** in ORA (scene pixels and layer stack only); selection not written | N/A | N/A |
| Blend modes beyond `svg:src-over` | Not implemented | Not written | N/A | N/A |
| Pass-through groups / vector/text/animations | Not implemented | Not written | N/A | N/A |
| Empty groups | Preserved | Omitted from `stack.xml` (baseline non-empty stack rule) | N/A | N/A |
| `mergedimage.png` / thumbnail | Recomputed deterministically | Exact compositor output; 8-bit RGBA thumbnail ≤256 | Recomposite max channel diff 2 vs merged; thumbnail 148×221 (Krita crop, fails strict aspect check) | Exported ORA omits `<image version>`; merged vs independent standard reconstruction differs max channel diff 41, mean 1.25, alpha max diff 1 (GIMP exporter caveat) |
| Project/source hash protection | SHA-256 source/depth/mask/scene checks; schema v1/v2/v3 migration | ORA has no source hash; `.fposer` remains authoritative | — | — |

**Never claimed:** ORA masks/transforms editable cross-app; pass-through/blend modes; vector/text ORA;
GIMP/Krita exact byte/pixel conformance of their own exported ORA subtleties; See-through support.

## Independent validator results

`scripts/validate-ora.py` uses Python stdlib + Pillow (no FabPoser code) and validates archive layout,
XML 0.0.6 baseline attributes/values, PNG headers/dimensions/thumbnail limits, and independent
isolated-stack reconstruction vs `mergedimage.png` (tolerance 2).

Fixture generation:
`FABPOSER_WRITE_ORA_FIXTURES=1 npx vitest run src/lib/openRaster.test.ts`
writes 8 fixtures under ignored `tests/e2e-output/ora-conformance/`.

Result (saved in `docs/evidence/v051-ora-independent-validation.json`): **8/8 PASS**, all composite
reconstruction max channel diff **0** over tolerance 2:

| Fixture | Coverage | Layers / groups / depth | Composite |
|---|---|---|---|
| `single.ora` | single source, lock, transparency | 1 / 0 / 0 | maxΔ 0 |
| `empty.ora` | empty scene placeholder | 1 / 0 / 0 | maxΔ 0 |
| `multi-opacity-mask-transform-hidden.ora` | layer opacity/mask/transform/hidden/lock | 3 / 0 / 0 | maxΔ 0 |
| `nested-groups.ora` | 3 nested groups depth 2, hidden parent, inner/outer opacity | 4 / 3 / 2 | maxΔ 0 |
| `large-transparent-1024x512.ora` | large dimensions, transparency, thumbnail aspect | 1 / 0 / 0 | maxΔ 0 |
| `control-characters.ora` | illegal C0 controls/apostrophe sanitized | 1 / 1 / 1 | maxΔ 0 |
| `non-contiguous-groups.ora` | malformed split group falls back to flat order | 4 / 0 / 0 | maxΔ 0 |
| `group-opacity-nested.ora` | isolated overlapping children, nested group opacity 0.8/0.5 once | 3 / 2 / 2 | maxΔ 0 |

The app-exported nested hierarchy ORA is independently validated in
`docs/evidence/v051-ora-export-validation.json` (PASS, validator output `maxΔ 0`/within tolerance 2).

## Interactive Krita 5.3.2.1 GUI validation (`docs/evidence/v051-krita/`)

Krita 5.3.2.1 was launched with the actual FabPoser GUI-exported fixture
`tests/e2e-output/v051-hierarchy-export.ora` at validation time (SHA-256
`b3197fa4b6c6ff2741af6cc6d5bde8b392475159a3acb10d5ef2b90caab358c6`; current regenerated export after the review
whitespace-indentation fix is `ea370ab822e53f1136c72a28d4b97e310a55cd66c291259469667b667066626d` with identical layers/attributes). Physical screen automation used
Win32 input plus screenshots; all screenshots are actual full-screen captures in
`docs/evidence/v051-krita/` with right-dock crops for readability. Actions and observations are
captured in `docs/evidence/v051-krita/README.md`.

Summary: opened nested stack and verified Layers docker hierarchy `Group 1` > `Lighting FX` >
`Face cutout copy copy`, `Face cutout`, `Face cutout copy`, `Original composite`; expanded/collapsed
Group 1; hid/showed Group 1 with descendant eye cascade; hid source to observe transparent
checkerboard and restored; changed Group 1 opacity 80%→50%; changed Face cutout opacity 100%→60%;
hid/showed child group `Lighting FX`; saved a **new** ORA `roundtrip-krita.ora` (fixture untouched):
stack.xml retains nested names, order, opacity `0.498039` (50% quantized), layer opacity `0.6`,
`isolation="isolate"`; Krita wrote version 0.0.1 with root/stack extension attrs and x/y offsets
(validator strict 0.0.6 structural errors are expected and recorded; its independent reconstruction
of Krita's own mergedimage maxΔ 2, 0 pixels over tolerance 2). Reopened authoritative
`v051-hierarchy-saved.fposer` in FabPoser, applied equivalent UI edits (Group 1 50%, Face cutout 60%),
captured `fabposer-reopened-hierarchy.png`, exported `fabposer-recomposed.ora` (validator PASS),
and compared merged pixels with Krita's round-trip ORA: **max channel diff 1, mean 0.1365, 0 pixels
over tolerance 2, 262,144 compared pixels, non-zero alpha count 96,500 on both**. Comparison sheet:
`roundtrip-vs-fabposer-comparison.png`, JSON: `roundtrip-comparison.json`.

## Interactive GIMP 3.2.8 GUI validation (`docs/evidence/v051-gimp/`)

GIMP 3.2.8 was found installed at
`C:\Users\Administrator\AppData\Local\Programs\GIMP 3\bin\gimp-3.exe` (the earlier Program Files
quick check was incomplete; the installed app was then used, no install performed). Launched with
the same actual FabPoser ORA fixture. GIMP opened it as 6 layers including nested groups; switched
to the Layers dock, selected Group 1 showing Opacity 80.0, changed to 50.0, collapsed/expanded the
group, hid/showed child `Lighting FX` (descendant dimmed/eye closed) and parent Group 1 (all
descendant eyes closed), selected Face cutout and changed opacity to 60.0, restarted/recovered from
a GTK file dialog maximize side-effect, exported a **new** ORA `roundtrip-gimp.ora` (fixture untouched)
from the GUI. GIMP's stack.xml retains nested names/order, `opacity="0.5"` on Group 1 and Lighting FX,
`opacity="0.6"` on Face cutout, `x="0" y="0"`, and `edit-locked="true"` absent; it **omits the
required `<image version>` attribute** and its `mergedimage.png` differs from an independent
standard source-over reconstruction using its own layer PNGs by max channel diff 41 / mean 1.25 /
10,352 pixels over tolerance 2 (alpha max diff 1; non-zero pixels 96,500 both). Diff vs FabPoser
recomposed is identical set (max 41, mean 1.215, over2 10,327). This is recorded as a real GIMP 3
ORA exporter compatibility caveat, not claimed exact. GIMP GUI evidence is under
`docs/evidence/v051-gimp/` (README, screenshots, stack.xml excerpt, validation JSON, hashes). No
GIMP GUI blocker remains; both Krita and GIMP GUI validations were actually performed.

## Validator command

```powershell
python scripts/validate-ora.py `
  tests/e2e-output/ora-conformance/single.ora `
  tests/e2e-output/ora-conformance/empty.ora `
  tests/e2e-output/ora-conformance/multi-opacity-mask-transform-hidden.ora `
  tests/e2e-output/ora-conformance/nested-groups.ora `
  tests/e2e-output/ora-conformance/large-transparent-1024x512.ora `
  tests/e2e-output/ora-conformance/control-characters.ora `
  tests/e2e-output/ora-conformance/non-contiguous-groups.ora `
  tests/e2e-output/ora-conformance/group-opacity-nested.ora `
  --json-out docs/evidence/v051-ora-independent-validation.json
```
