import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenRaster, buildZip, readZipStored } from './openRaster';
import { decodePng } from './png';
import { composeScene } from './compositor';
import {
  cloneScene,
  createDefaultScene,
  IDENTITY_TRANSFORM,
  sanitizeScene,
  sceneFromMask,
  type LayerScene,
  type SceneLayer,
} from '../state/editing';

const W = 4;
const H = 4;

function src(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = 200;
    rgba[i * 4 + 1] = 50;
    rgba[i * 4 + 2] = 80;
    rgba[i * 4 + 3] = i === 0 ? 128 : 255;
  }
  return rgba;
}

describe('OpenRaster layered export', () => {
  it('writes mimetype first, stack.xml, per-layer PNGs, mergedimage.png and thumbnail; deterministic zip', () => {
    const source = src();
    const mask = new Uint8Array(W * H).fill(255);
    mask[5] = 0;
    const built = sceneFromMask({ scene: createDefaultScene(), mask, width: W, height: H, name: 'Cutout <Hair & Face>' });
    built.scene.layers[1].visible = true;
    built.scene.layers[1].opacity = 0.75;
    const result = buildOpenRaster({
      scene: built.scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'ora-test',
      documentName: 'Doc & <Test>',
    });
    const entries = readZipStored(result.bytes);
    const names = [...entries.keys()];
    expect(names[0]).toBe('mimetype');
    expect(entries.get('mimetype')).toEqual(new TextEncoder().encode('image/openraster'));
    expect(names).toContain('stack.xml');
    expect(names).toContain('mergedimage.png');
    expect(names).toContain('Thumbnails/thumbnail.png');
    expect(names).toContain('data/layer0.png');
    expect(names).toContain('data/layer1.png');
    const xml = new TextDecoder().decode(entries.get('stack.xml'));
    expect(xml).toContain('<image version="0.0.6" w="4" h="4"');
    expect(xml).toContain('Doc &amp; &lt;Test&gt;');
    // Top→bottom order in stack.xml: cutout first, source second.
    expect(result.layerNamesTopToBottom).toEqual(['Cutout <Hair & Face>', 'Original composite']);
    const iCut = xml.indexOf('Cutout &lt;Hair &amp; Face&gt;');
    const iSrc = xml.indexOf('Original composite');
    expect(iCut).toBeGreaterThan(-1);
    expect(iSrc).toBeGreaterThan(iCut);
    expect(xml).toContain('opacity="0.750"');
    expect(xml).toContain('composite-op="svg:src-over"');
    expect(xml).toContain('edit-locked="true"');
    // merged composite matches the deterministic compositor.
    const comp = composeScene({
      scene: built.scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'ora',
    });
    expect(result.mergedRgba).toEqual(comp.rgba);
    // PNG signature check on layer and merged files.
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    expect([...entries.get('data/layer0.png')!.subarray(0, 8)]).toEqual(sig);
    expect([...entries.get('mergedimage.png')!.subarray(0, 8)]).toEqual(sig);
    expect([...entries.get('Thumbnails/thumbnail.png')!.subarray(0, 8)]).toEqual(sig);
    // Byte-for-byte repeatable.
    const again = buildOpenRaster({
      scene: built.scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'ora-test',
      documentName: 'Doc & <Test>',
    });
    expect(Array.from(again.bytes)).toEqual(Array.from(result.bytes));
  });

  it('handles a single original layer and rejects unsupported compressed zips in the test reader', () => {
    const source = src();
    const result = buildOpenRaster({
      scene: createDefaultScene(),
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'solo',
    });
    const entries = readZipStored(result.bytes);
    expect(result.layerNamesTopToBottom).toEqual(['Original composite']);
    expect(entries.has('data/layer0.png')).toBe(true);
    expect(entries.has('data/layer1.png')).toBe(false);
    const tiny = buildZip([{ name: 'a', data: new Uint8Array([1, 2, 3]) }]);
    expect([...readZipStored(tiny).get('a')!]).toEqual([1, 2, 3]);
    const corrupt = new Uint8Array(tiny);
    new DataView(corrupt.buffer).setUint16(8, 8, true); // deflate method
    expect(() => readZipStored(corrupt)).toThrow();
  });

  it('serializes an empty scene as a valid non-empty stack with a transparent placeholder layer', () => {
    const source = new Uint8Array(W * H * 4);
    const result = buildOpenRaster({
      scene: { version: 1, layers: [], groups: [] },
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'empty',
    });
    const entries = readZipStored(result.bytes);
    const xml = new TextDecoder().decode(entries.get('stack.xml'));
    expect(xml).toContain('<image version="0.0.6" w="4" h="4"');
    expect(xml).toContain('<layer name="Empty (transparent)" src="data/empty.png"');
    expect(entries.has('data/empty.png')).toBe(true);
    expect([...result.mergedRgba].every((v) => v === 0)).toBe(true);
    expect([...readZipStored(result.bytes).get('data/empty.png')!.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  it('nests group stacks with parentId, preserves top-down order, and hides nested hidden groups in XML and merged output', () => {
    const source = src();
    const base = createDefaultScene();
    const scene: LayerScene = cloneScene(base);
    scene.layers = [
      { ...base.layers[0] },
      {
        ...base.layers[0],
        id: 'layer-1',
        name: 'Inner cutout',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        opacity: 0.5,
        mask: new Uint8Array(W * H).fill(255),
        transform: { ...IDENTITY_TRANSFORM, x: 1 },
        groupId: 'g-inner',
      },
      {
        ...base.layers[0],
        id: 'layer-2',
        name: 'Outer direct',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        opacity: 1,
        mask: null,
        transform: { ...IDENTITY_TRANSFORM },
        groupId: 'g-outer',
      },
      {
        ...base.layers[0],
        id: 'layer-3',
        name: 'Hidden nested',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        opacity: 1,
        mask: null,
        transform: { ...IDENTITY_TRANSFORM },
        groupId: 'g-hidden',
      },
      {
        ...base.layers[0],
        id: 'layer-4',
        name: 'Hidden top',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        visible: false,
        opacity: 1,
        mask: null,
        transform: { ...IDENTITY_TRANSFORM },
        groupId: null,
      },
    ];
    scene.groups = [
      { id: 'g-outer', name: 'Outer <Group>', visible: true, locked: false },
      { id: 'g-inner', name: 'Inner Group', visible: true, locked: false, parentId: 'g-outer' },
      { id: 'g-hidden', name: 'Hidden Group', visible: false, locked: false, parentId: 'g-outer' },
    ];
    const built = buildOpenRaster({
      scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'nested',
      documentName: 'Nested',
    });
    const entries = readZipStored(built.bytes);
    const xml = new TextDecoder().decode(entries.get('stack.xml'));
    expect(xml).toContain('<stack name="Outer &lt;Group&gt;" opacity="1.000" visibility="visible" isolation="isolate">');
    expect(xml).toContain('<stack name="Hidden Group" opacity="1.000" visibility="hidden" isolation="isolate">');
    expect(xml).toContain('<stack name="Inner Group" opacity="1.000" visibility="visible" isolation="isolate">');
    // Root order top->bottom and nested structure: hidden nested group before direct layer before inner group.
    const iTopHidden = xml.indexOf('Hidden top');
    const iOuter = xml.indexOf('Outer &lt;Group&gt;');
    const iHiddenNested = xml.indexOf('Hidden nested');
    const iOuterDirect = xml.indexOf('Outer direct');
    const iInner = xml.indexOf('Inner Group');
    const iInnerCut = xml.indexOf('Inner cutout');
    const iSource = xml.indexOf('Original composite');
    expect(iTopHidden).toBeGreaterThan(-1);
    expect(iTopHidden).toBeLessThan(iOuter);
    expect(iOuter).toBeLessThan(iHiddenNested);
    expect(iHiddenNested).toBeLessThan(iOuterDirect);
    expect(iOuterDirect).toBeLessThan(iInner);
    expect(iInner).toBeLessThan(iInnerCut);
    expect(iInnerCut).toBeLessThan(iSource);
    // Indentation verifies real nesting (inner stack is deeper than outer).
    const lineOf = (needle: string) => xml.split('\n').find((l) => l.includes(needle)) || '';
    expect(lineOf('Inner Group').search(/\S/)).toBeGreaterThan(lineOf('Outer &lt;Group&gt;').search(/\S/));
    expect(lineOf('Hidden nested').search(/\S/)).toBeGreaterThan(lineOf('Hidden Group').search(/\S/));
    // Merged output matches the compositor, which also hides nested hidden groups.
    const comp = composeScene({ scene, sourceRgba: source, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'ora' });
    expect(built.mergedRgba).toEqual(comp.rgba);
    // The hidden nested layer contributes no pixels even when the source is hidden.
    const hiddenScene = cloneScene(scene);
    hiddenScene.layers[0].visible = false;
    hiddenScene.layers[1].visible = false;
    hiddenScene.layers[2].visible = false;
    const hiddenComp = composeScene({
      scene: hiddenScene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'hidden',
    });
    expect([...hiddenComp.rgba].every((v) => v === 0)).toBe(true);
    // Every referenced data PNG is present and stack.xml is the only XML file.
    const dataNames = [...entries.keys()].filter((n) => n.startsWith('data/'));
    expect(dataNames.length).toBe(5);
    expect([...entries.keys()].filter((n) => n.endsWith('.xml'))).toEqual(['stack.xml']);
  });

  it('writes isolated group opacity once on nested stacks and matches the isolated compositor', () => {
    const source = src();
    const base = createDefaultScene();
    const scene: LayerScene = cloneScene(base);
    scene.layers = [
      { ...base.layers[0], visible: false },
      {
        ...base.layers[0],
        id: 'layer-1',
        name: 'Red overlap',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        opacity: 0.5,
        mask: new Uint8Array(W * H).fill(255),
        transform: { ...IDENTITY_TRANSFORM },
        groupId: 'g-inner',
      },
      {
        ...base.layers[0],
        id: 'layer-2',
        name: 'Blue overlap',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        opacity: 0.5,
        mask: new Uint8Array(W * H).fill(255),
        transform: { ...IDENTITY_TRANSFORM },
        groupId: 'g-inner',
      },
    ];
    scene.groups = [
      { id: 'g-outer', name: 'Outer opacity', visible: true, locked: false, opacity: 0.8 },
      { id: 'g-inner', name: 'Inner opacity', visible: true, locked: false, opacity: 0.5, parentId: 'g-outer' },
    ];
    const built = buildOpenRaster({
      scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'group-opacity',
      documentName: 'Group opacity',
    });
    const xml = new TextDecoder().decode(readZipStored(built.bytes).get('stack.xml'));
    expect(xml).toContain('<stack name="Outer opacity" opacity="0.800" visibility="visible" isolation="isolate">');
    expect(xml).toContain('<stack name="Inner opacity" opacity="0.500" visibility="visible" isolation="isolate">');
    const comp = composeScene({ scene, sourceRgba: source, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'ora' });
    expect(built.mergedRgba).toEqual(comp.rgba);
    // Isolated stack: children 0.5 + 0.5 => 0.75, inner group 0.5 => 0.375, outer 0.8 => 0.3.
    expect(built.mergedRgba[5 * 4 + 3]).toBeGreaterThanOrEqual(75);
    expect(built.mergedRgba[5 * 4 + 3]).toBeLessThanOrEqual(78);
  });

  it('sanitizes nested group parents: drops dangling refs and breaks cycles', () => {
    const sanitized = sanitizeScene(
      {
        version: 1,
        groups: [
          { id: 'a', name: 'A', visible: true, parentId: 'b' },
          { id: 'b', name: 'B', visible: true, parentId: 'a' },
          { id: 'c', name: 'C', visible: true, parentId: 'missing' },
          { id: 'd', name: 'D', visible: true, parentId: 'd' },
        ],
        layers: [{ id: 'source', kind: 'source', sourceAssetId: 'source' }],
      },
      W,
      H,
    );
    const parentById = new Map(sanitized.groups!.map((g) => [g.id, g.parentId ?? null]));
    // A cycle must not survive: following parent pointers must terminate.
    for (const g of sanitized.groups!) {
      let cur = g.parentId ?? null;
      const seen = new Set([g.id]);
      while (cur) {
        expect(seen.has(cur)).toBe(false);
        seen.add(cur);
        cur = parentById.get(cur) ?? null;
      }
    }
    expect(parentById.get('c') ?? null).toBeNull();
    expect(parentById.get('d') ?? null).toBeNull();
  });

  it('strips XML-illegal control characters and escapes apostrophes in names/document title', () => {
    const source = src();
    const scene = cloneScene(createDefaultScene());
    scene.layers[0].name = "Bad\u0007Name's & <Layer>";
    scene.groups = [{ id: 'g1', name: 'Group\u0001X\u000B', visible: true, locked: false }];
    scene.layers[0].groupId = 'g1';
    const built = buildOpenRaster({
      scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'control-chars',
      documentName: 'Doc\u0003 <&"\'',
    });
    const entries = readZipStored(built.bytes);
    const xml = new TextDecoder().decode(entries.get('stack.xml'));
    // XML 1.0 illegal C0 controls must never reach stack.xml (would make ORA unopenable).
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/);
    expect(xml).toContain('name="BadName&apos;s &amp; &lt;Layer&gt;"');
    expect(xml).toContain('name="GroupX"');
    expect(xml).toContain('name="Doc &lt;&amp;&quot;&apos;"');
    // sanitizeScene strips the same controls so project scene hashes round-trip identically.
    const sanitized = sanitizeScene(
      {
        version: 1,
        groups: [{ id: 'g1', name: 'Group\u0001X', visible: true }],
        layers: [
          { id: 'source', kind: 'source', sourceAssetId: 'source', name: 'Bad\u0007Name' },
          { id: 'layer-1', kind: 'cutout', sourceAssetId: 'source', name: 'Cut\u0000out' },
        ],
      },
      W,
      H,
    );
    expect(sanitized.layers[0].name).toBe('BadName');
    expect(sanitized.layers[1].name).toBe('Cutout');
    expect(sanitized.groups![0].name).toBe('GroupX');
  });

  it('falls back to a flat stack when a group is non-contiguous, preserving exact top-down order and hidden visibility', () => {
    const source = src();
    const base = createDefaultScene();
    const scene: LayerScene = cloneScene(base);
    const layer = (id: string, name: string, groupId: string | null, visible = true): SceneLayer => ({
      ...base.layers[0],
      id,
      name,
      kind: 'cutout',
      nodeType: 'image-layer',
      locked: false,
      visible,
      mask: null,
      transform: { ...IDENTITY_TRANSFORM },
      groupId,
    });
    // Bottom -> top: source, A(g-split), Hidden(root hidden member?), B(root), C(g-split)
    // g-split members are topDown indices [0, 3] and non-contiguous (B lies between) -> flatten fallback.
    scene.layers = [
      { ...base.layers[0] },
      layer('a', 'A grouped', 'g-split'),
      layer('b', 'B root', null),
      layer('c', 'C grouped', 'g-split'),
    ];
    scene.groups = [{ id: 'g-split', name: 'Split Group', visible: true, locked: false }];
    const built = buildOpenRaster({
      scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'noncontiguous',
      documentName: 'Non-contiguous',
    });
    const entries = readZipStored(built.bytes);
    const xml = new TextDecoder().decode(entries.get('stack.xml'));
    // No single group stack may reorder C, B, A; fallback emits exact top-down layer order.
    expect(xml).not.toContain('name="Split Group"');
    const iC = xml.indexOf('name="C grouped"');
    const iB = xml.indexOf('name="B root"');
    const iA = xml.indexOf('name="A grouped"');
    const iSource = xml.indexOf('name="Original composite"');
    expect(iC).toBeGreaterThan(-1);
    expect(iC).toBeLessThan(iB);
    expect(iB).toBeLessThan(iA);
    expect(iA).toBeLessThan(iSource);
    const comp = composeScene({ scene, sourceRgba: source, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'ora' });
    expect(built.mergedRgba).toEqual(comp.rgba);
    // In flatten fallback, a layer inside a hidden ancestor group is emitted hidden too.
    const hiddenScene = cloneScene(scene);
    hiddenScene.groups = [
      { id: 'g-outer', name: 'Hidden outer', visible: false, locked: false },
      { id: 'g-split', name: 'Split Group', visible: true, locked: false, parentId: 'g-outer' },
    ];
    const hiddenBuilt = buildOpenRaster({
      scene: hiddenScene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'noncontiguous-hidden',
      documentName: 'Non-contiguous hidden',
    });
    const hiddenXml = new TextDecoder().decode(readZipStored(hiddenBuilt.bytes).get('stack.xml'));
    const cLine = hiddenXml.split('\n').find((l) => l.includes('name="C grouped"')) || '';
    const bLine = hiddenXml.split('\n').find((l) => l.includes('name="B root"')) || '';
    expect(cLine).toContain('visibility="hidden"');
    expect(bLine).toContain('visibility="visible"');
  });

  it('exports a large 2048x1024 image with transparency and bounded thumbnail', () => {
    const Wl = 2048;
    const Hl = 1024;
    const rgba = new Uint8Array(Wl * Hl * 4);
    for (let i = 0; i < Wl * Hl; i++) {
      const x = i % Wl;
      const y = Math.floor(i / Wl);
      rgba[i * 4] = (x >> 3) & 255;
      rgba[i * 4 + 1] = (y >> 2) & 255;
      rgba[i * 4 + 2] = 120;
      rgba[i * 4 + 3] = x < 32 || y < 16 ? 0 : 255;
    }
    const result = buildOpenRaster({
      scene: createDefaultScene(),
      sourceRgba: rgba,
      width: Wl,
      height: Hl,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'large',
      documentName: 'Large',
    });
    const entries = readZipStored(result.bytes);
    const xml = new TextDecoder().decode(entries.get('stack.xml'));
    expect(xml).toContain(`<image version="0.0.6" w="${Wl}" h="${Hl}"`);
    expect(entries.has('data/layer0.png')).toBe(true);
    expect(result.mergedRgba).toEqual(rgba);
    // PNG IHDR dimensions + thumbnail bounded to <=256 preserving aspect ratio.
    const pngDims = (bytes: Uint8Array) => ({
      w: (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19],
      h: (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23],
      bit: bytes[24],
      colorType: bytes[25],
      interlace: bytes[28],
    });
    expect(pngDims(entries.get('data/layer0.png')!)).toMatchObject({ w: Wl, h: Hl, bit: 8, colorType: 6, interlace: 0 });
    expect(pngDims(entries.get('mergedimage.png')!)).toMatchObject({ w: Wl, h: Hl });
    expect(pngDims(entries.get('Thumbnails/thumbnail.png')!)).toMatchObject({ w: 256, h: 128, bit: 8, interlace: 0 });
  });

  it('rasterizes derived AI semantic layer pixels into ORA layer PNGs and merged output', async () => {
    const source = src();
    const scene: LayerScene = cloneScene(createDefaultScene());
    scene.layers[0].visible = false;
    const derived = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      derived[i * 4] = 30;
      derived[i * 4 + 1] = 210;
      derived[i * 4 + 2] = 90;
      derived[i * 4 + 3] = i === 0 ? 0 : 255;
    }
    scene.layers.push({
      ...scene.layers[0],
      id: 'seethrough-face',
      name: 'Derived face',
      kind: 'cutout',
      nodeType: 'semantic-part',
      provenance: 'ai-inferred',
      visible: true,
      locked: false,
      mask: null,
      transform: { ...IDENTITY_TRANSFORM },
      derivedRgba: derived,
    });
    const built = buildOpenRaster({
      scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'derived-ora',
    });
    const entries = readZipStored(built.bytes);
    const layerPng = entries.get('data/layer0.png')!;
    const { decodePng } = await import('./png');
    const decoded = await decodePng(layerPng);
    expect(decoded.width).toBe(W);
    expect(decoded.rgba[1 * 4]).toBe(30);
    expect(decoded.rgba[1 * 4 + 1]).toBe(210);
    expect(decoded.rgba[1 * 4 + 2]).toBe(90);
    expect(decoded.rgba[1 * 4 + 3]).toBe(255);
    expect(built.mergedRgba[0 * 4 + 3]).toBe(0);
    expect(built.mergedRgba.slice(4)).toEqual(derived.slice(4));
  });

  it('writes external conformance fixtures for the independent Python validator when requested', () => {
    if (process.env.FABPOSER_WRITE_ORA_FIXTURES !== '1') return;
    const outDir = join(process.cwd(), 'tests', 'e2e-output', 'ora-conformance');
    mkdirSync(outDir, { recursive: true });
    const write = (name: string, scene: LayerScene, sourceRgba: Uint8Array, w: number, h: number) => {
      const result = buildOpenRaster({
        scene,
        sourceRgba,
        width: w,
        height: h,
        rawDepth: null,
        workingDepth: null,
        revisionKey: `fixture-${name}`,
        documentName: `Fixture ${name}`,
      });
      writeFileSync(join(outDir, `${name}.ora`), result.bytes);
    };
    // Single layer.
    write('single', createDefaultScene(), src(), W, H);
    // Empty scene -> transparent placeholder layer.
    write('empty', { version: 1, layers: [], groups: [] }, new Uint8Array(W * H * 4), W, H);
    // Multi-layer with visibility, opacity, mask, transform, locked and top-level ordering.
    const mask = new Uint8Array(W * H).fill(255);
    mask[1] = 0;
    mask[5] = 128;
    const built = sceneFromMask({ scene: createDefaultScene(), mask, width: W, height: H, name: 'Masked cutout' });
    built.scene.layers[0].visible = true;
    built.scene.layers[1].opacity = 0.7;
    built.scene.layers[1].transform = { ...IDENTITY_TRANSFORM, x: 1, y: 1, rotation: 0, scale: 1, depthOffset: 0 };
    built.scene.layers.push({
      ...built.scene.layers[0],
      id: 'layer-2',
      name: 'Hidden copy',
      kind: 'cutout',
      nodeType: 'image-layer',
      locked: false,
      visible: false,
      mask: null,
      transform: { ...IDENTITY_TRANSFORM },
    });
    write('multi-opacity-mask-transform-hidden', built.scene, src(), W, H);
    // Nested groups including a hidden parent, a hidden nested child group and a visible inner group.
    const nested: LayerScene = cloneScene(built.scene);
    nested.layers = nested.layers.map((l) => ({ ...l, mask: l.mask ? new Uint8Array(l.mask) : null }));
    nested.layers[1] = { ...nested.layers[1], id: 'inner-layer', name: 'Inner layer', visible: true, groupId: 'g-inner', opacity: 0.6 };
    nested.layers[2] = {
      ...nested.layers[2],
      id: 'hidden-layer',
      name: 'Hidden group layer',
      visible: true,
      groupId: 'g-hidden',
      opacity: 1,
    };
    nested.layers.push({
      ...nested.layers[0],
      id: 'outer-layer',
      name: 'Outer direct layer',
      kind: 'cutout',
      nodeType: 'image-layer',
      locked: false,
      visible: true,
      opacity: 0.9,
      mask: null,
      transform: { ...IDENTITY_TRANSFORM, rotation: 0 },
      groupId: 'g-outer',
    });
    nested.groups = [
      { id: 'g-outer', name: 'Outer Group', visible: true, locked: false },
      { id: 'g-inner', name: 'Inner Group', visible: true, locked: false, parentId: 'g-outer' },
      { id: 'g-hidden', name: 'Hidden Group', visible: false, locked: false, parentId: 'g-outer' },
    ];
    write('nested-groups', nested, src(), W, H);
    // Transparency + large dimensions (1024x512), with checker/alpha pattern.
    const wl = 1024;
    const hl = 512;
    const large = new Uint8Array(wl * hl * 4);
    for (let i = 0; i < wl * hl; i++) {
      const x = i % wl;
      const y = Math.floor(i / wl);
      large[i * 4] = (x * 3 + y) & 255;
      large[i * 4 + 1] = (y * 5) & 255;
      large[i * 4 + 2] = 180;
      large[i * 4 + 3] = x < 48 || y < 24 ? 0 : i % 37 === 0 ? 128 : 255;
    }
    write('large-transparent-1024x512', createDefaultScene(), large, wl, hl);
    // Control characters and apostrophes in ORA names must still yield well-formed XML.
    const ctrl: LayerScene = cloneScene(createDefaultScene());
    ctrl.layers[0].name = "Bad\u0007Name's & <Layer>";
    ctrl.groups = [{ id: 'g-ctrl', name: 'Group\u0001X', visible: true, locked: false }];
    ctrl.layers[0].groupId = 'g-ctrl';
    write('control-characters', ctrl, src(), W, H);
    // Non-contiguous grouped layers: writer falls back to flat order rather than reordering.
    const flatBase = createDefaultScene();
    const flatLayer = (id: string, name: string, groupId: string | null): SceneLayer => ({
      ...flatBase.layers[0],
      id,
      name,
      kind: 'cutout',
      nodeType: 'image-layer',
      locked: false,
      mask: null,
      transform: { ...IDENTITY_TRANSFORM },
      groupId,
    });
    const noncontig: LayerScene = {
      version: 1,
      groups: [{ id: 'g-split', name: 'Split Group', visible: true, locked: false }],
      layers: [
        { ...flatBase.layers[0] },
        flatLayer('a', 'A grouped', 'g-split'),
        flatLayer('b', 'B root', null),
        flatLayer('c', 'C grouped', 'g-split'),
      ],
    };
    write('non-contiguous-groups', noncontig, src(), W, H);
    // Nested isolated groups with group opacity applied once over overlapping children.
    const goBase = createDefaultScene();
    const groupOpacityScene: LayerScene = cloneScene(goBase);
    groupOpacityScene.layers = [
      { ...goBase.layers[0], visible: false },
      {
        ...goBase.layers[0],
        id: 'go-1',
        name: 'Overlap A',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        opacity: 0.5,
        mask: new Uint8Array(W * H).fill(255),
        transform: { ...IDENTITY_TRANSFORM },
        groupId: 'go-inner',
      },
      {
        ...goBase.layers[0],
        id: 'go-2',
        name: 'Overlap B',
        kind: 'cutout',
        nodeType: 'image-layer',
        locked: false,
        opacity: 0.5,
        mask: new Uint8Array(W * H).fill(255),
        transform: { ...IDENTITY_TRANSFORM },
        groupId: 'go-inner',
      },
    ];
    groupOpacityScene.groups = [
      { id: 'go-outer', name: 'Outer opacity', visible: true, locked: false, opacity: 0.8 },
      { id: 'go-inner', name: 'Inner opacity', visible: true, locked: false, opacity: 0.5, parentId: 'go-outer' },
    ];
    write('group-opacity-nested', groupOpacityScene, src(), W, H);
  });
  it('ignores crafted derived pixels on the immutable source layer when writing source PNGs and merged output', async () => {
    const source = src();
    const mask = new Uint8Array(W * H).fill(255);
    const built = sceneFromMask({ scene: createDefaultScene(), mask, width: W, height: H, name: 'Copy' });
    const red = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      red[i * 4] = 255;
      red[i * 4 + 3] = 255;
    }
    built.scene.layers[0] = { ...built.scene.layers[0], derivedRgba: red };
    const result = buildOpenRaster({
      scene: built.scene,
      sourceRgba: source,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'source-derived-ora',
    });
    const entries = readZipStored(result.bytes);
    // Top-to-bottom entries: layer0 = cutout, layer1 = immutable source.
    const srcPng = await decodePng(entries.get('data/layer1.png')!);
    expect([...srcPng.rgba]).toEqual([...source]);
    const merged = await decodePng(entries.get('mergedimage.png')!);
    for (let i = 0; i < W * H; i++) {
      expect(merged.rgba[i * 4]).toBe(source[i * 4]);
      expect(merged.rgba[i * 4 + 1]).toBe(source[i * 4 + 1]);
      expect(merged.rgba[i * 4 + 2]).toBe(source[i * 4 + 2]);
    }
  });
});
