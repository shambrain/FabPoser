import { describe, expect, it } from 'vitest';
import { composeScene } from './compositor';
import { cloneScene, createDefaultScene, sceneFromMask, type LayerScene } from '../state/editing';

const W = 4;
const H = 4;

function sourceRgba(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = (i * 13) & 255;
    rgba[i * 4 + 1] = (i * 7) & 255;
    rgba[i * 4 + 2] = (i * 3) & 255;
    rgba[i * 4 + 3] = 255;
  }
  // One transparent corner to test alpha correctness.
  rgba[15 * 4 + 3] = 0;
  return rgba;
}

describe('layered 2.5D compositor', () => {
  it('returns the original RGBA buffer by reference for the untouched default scene (exact front)', () => {
    const src = sourceRgba();
    const out = composeScene({
      scene: createDefaultScene(),
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'r1',
    });
    expect(out.isDefault).toBe(true);
    expect(out.rgba).toBe(src);
    expect(out.key).toContain('default:r1');
  });

  it('builds cutout from mask using original source pixels and leaves hidden pixels transparent', () => {
    const src = sourceRgba();
    const mask = new Uint8Array(W * H);
    mask[5] = 255;
    mask[6] = 128;
    const { scene, selectedId } = sceneFromMask({ scene: createDefaultScene(), mask, width: W, height: H, name: 'Subject' });
    expect(selectedId).toBe('layer-1');
    expect(scene.layers.map((l) => l.id)).toEqual(['source', 'layer-1']);
    const out = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'r2' });
    expect(out.isDefault).toBe(false);
    // Cutout overlays source with same pixel values where mask is opaque.
    expect(out.rgba[5 * 4]).toBe(src[5 * 4]);
    expect(out.rgba[5 * 4 + 3]).toBe(255);
    // Where mask is partially transparent the source shows through (composite alpha 255 where source is opaque).
    expect(out.rgba[6 * 4 + 3]).toBe(255);
    // No invented colors anywhere.
    for (let i = 0; i < W * H; i++) {
      if (src[i * 4 + 3] === 0) expect(out.rgba[i * 4 + 3]).toBe(0);
    }
  });

  it('supports visibility, opacity, ordering, transforms, depth offsets and never fabricates hidden content', () => {
    const src = sourceRgba();
    const mask = new Uint8Array(W * H).fill(255);
    mask[0] = 0; // hole at top-left of layer
    const built = sceneFromMask({ scene: createDefaultScene(), mask, width: W, height: H });
    const scene: LayerScene = cloneScene(built.scene);
    // Hide the original source: only the masked cutout remains visible.
    scene.layers[0].visible = false;
    const cut = scene.layers[1];
    cut.mask![0] = 0;
    cut.transform = { x: 1, y: 0, rotation: 0, scale: 1, depthOffset: 0.5 };
    const out = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'r3' });
    // Source layer hidden: destination pixels not covered by the moved cutout stay transparent (nothing fabricated).
    expect(out.rgba[0 * 4 + 3]).toBe(0);
    // Pixel 2 receives source pixel 1's original pixel color after the +1px translation.
    expect(out.rgba[2 * 4 + 3]).toBe(255);
    expect(out.rgba[2 * 4]).toBe(src[1 * 4]);
    expect(out.rgba[2 * 4 + 1]).toBe(src[1 * 4 + 1]);
    // Depth offset shifts depth by +0.5*255 on the moved cutout.
    const depth = new Uint8Array(W * H).fill(100);
    const outDepth = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: depth, revisionKey: 'r4' });
    expect(outDepth.depth).not.toBeNull();
    expect(outDepth.depth![2]).toBeGreaterThan(100);
    // Hide layer hides it entirely.
    scene.layers[1].visible = false;
    const empty = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: depth, revisionKey: 'r5' });
    expect([...empty.rgba].every((v) => v === 0)).toBe(true);
    // Layer opacity reduces alpha when source layer hidden.
    scene.layers[1].visible = true;
    scene.layers[1].transform = { x: 0, y: 0, rotation: 0, scale: 1, depthOffset: 0 };
    scene.layers[1].opacity = 0.5;
    const half = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: depth, revisionKey: 'r6' });
    expect(half.rgba[5 * 4 + 3]).toBeGreaterThan(100);
    expect(half.rgba[5 * 4 + 3]).toBeLessThan(255);
    // Groups: hiding group hides its member layers.
    scene.layers[1].opacity = 1;
    scene.groups = [{ id: 'g1', name: 'Group', visible: false, locked: false }];
    scene.layers[1].groupId = 'g1';
    const grouped = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: depth, revisionKey: 'r7' });
    expect([...grouped.rgba].every((v) => v === 0)).toBe(true);
    // Nested groups: a visible child group under a hidden parent is still hidden.
    scene.layers[0].visible = false;
    scene.layers[1].visible = true;
    scene.groups = [
      { id: 'parent', name: 'Parent', visible: false, locked: false },
      { id: 'child', name: 'Child', visible: true, locked: false, parentId: 'parent' },
    ];
    scene.layers[1].groupId = 'child';
    const nestedHidden = composeScene({
      scene,
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: depth,
      revisionKey: 'r8',
    });
    expect([...nestedHidden.rgba].every((v) => v === 0)).toBe(true);
    // Making the parent visible restores the visible child group.
    scene.groups[0].visible = true;
    const nestedVisible = composeScene({
      scene,
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: depth,
      revisionKey: 'r9',
    });
    expect(nestedVisible.rgba[1 * 4 + 3]).toBeGreaterThan(0);
  });

  it('composites isolated groups with group opacity applied once over overlapping children', () => {
    const src = sourceRgba();
    const base = sceneFromMask({ scene: createDefaultScene(), mask: new Uint8Array(W * H).fill(255), width: W, height: H });
    const scene: LayerScene = cloneScene(base.scene);
    scene.layers[0].visible = false;
    scene.layers[1].opacity = 0.5;
    scene.layers.push({ ...scene.layers[1], id: 'layer-2', name: 'Second', opacity: 0.5, mask: new Uint8Array(W * H).fill(255) });
    scene.groups = [{ id: 'g1', name: 'Group', visible: true, locked: false, opacity: 0.5 }];
    scene.layers[1].groupId = 'g1';
    scene.layers[2].groupId = 'g1';
    const out = composeScene({
      scene,
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'group-opacity',
    });
    // Isolated: child stack alpha = 1 - (1 - 0.5)^2 = 0.75; group opacity 0.5 applied once => 0.375.
    // Naive per-child multiplication would yield 1 - (1 - 0.25)^2 = 0.4375 (~112/255).
    expect(out.rgba[5 * 4 + 3]).toBeGreaterThanOrEqual(94);
    expect(out.rgba[5 * 4 + 3]).toBeLessThanOrEqual(97);
    expect(out.rgba[5 * 4]).toBe(src[5 * 4]);
    // Group opacity 0 hides everything without affecting the parent.
    scene.groups[0].opacity = 0;
    const zero = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'zero' });
    expect([...zero.rgba].every((v) => v === 0)).toBe(true);
    // Nested isolated groups apply each opacity once: 1 * 0.5 * 0.5 = 0.25.
    scene.groups = [
      { id: 'outer', name: 'Outer', visible: true, locked: false, opacity: 0.5 },
      { id: 'inner', name: 'Inner', visible: true, locked: false, opacity: 0.5, parentId: 'outer' },
    ];
    scene.layers[1].groupId = 'inner';
    scene.layers[1].opacity = 1;
    scene.layers[2].visible = false;
    const nested = composeScene({
      scene,
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'nested-opacity',
    });
    expect(nested.rgba[5 * 4 + 3]).toBeGreaterThanOrEqual(63);
    expect(nested.rgba[5 * 4 + 3]).toBeLessThanOrEqual(65);
    // Hidden ancestor hides all descendants regardless of child visibility/opacity.
    scene.groups[0].visible = false;
    const hidden = composeScene({
      scene,
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'hidden-nested',
    });
    expect([...hidden.rgba].every((v) => v === 0)).toBe(true);
    // Depth remains bounded when compositing opacity groups.
    const depth = new Uint8Array(W * H).fill(180);
    scene.groups[0].visible = true;
    const withDepth = composeScene({
      scene,
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: depth,
      revisionKey: 'depth-opacity',
    });
    expect(withDepth.depth).not.toBeNull();
    expect([...withDepth.depth!].every((v) => v >= 0 && v <= 255)).toBe(true);
    expect(withDepth.depth![5]).toBeGreaterThan(0);
  });

  it('renders derived AI semantic layers with their own pixels, masks, layer depth and group isolation', () => {
    const src = sourceRgba();
    const scene: LayerScene = cloneScene(createDefaultScene());
    scene.layers[0].visible = false;
    const derived = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      derived[i * 4] = 20;
      derived[i * 4 + 1] = (i * 30) & 255;
      derived[i * 4 + 2] = 200;
      derived[i * 4 + 3] = i === 0 ? 0 : 255;
    }
    const layerDepth = new Uint8Array(W * H);
    layerDepth.fill(180);
    scene.groups = [{ id: 'g-st', name: 'See-through Reconstruction', visible: true, locked: false, opacity: 0.5 }];
    scene.layers.push({
      ...scene.layers[0],
      id: 'seethrough-face',
      name: 'Face',
      kind: 'cutout',
      nodeType: 'semantic-part',
      provenance: 'ai-inferred',
      visible: true,
      locked: false,
      groupId: 'g-st',
      derivedRgba: derived,
      layerDepth,
      seeThrough: {
        jobId: 'j1',
        upstreamRepository: 'https://github.com/shitagaki-lab/see-through',
        upstreamRevision: 'fc4440db7c076518e313f378e28b1504e9886a95',
        modelRevisions: ['r1'],
        backend: 'test',
        quantization: 'nf4',
        resolution: 1280,
        depthResolution: 768,
        steps: 30,
        seed: 42,
        sourceSha256: 'a'.repeat(64),
        tag: 'face',
        displayName: 'Face',
        order: 0,
      },
    });
    const out = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'derived' });
    expect(out.rgba[5 * 4 + 1]).toBe(derived[5 * 4 + 1]);
    expect(out.rgba[5 * 4 + 3]).toBeGreaterThanOrEqual(127);
    expect(out.rgba[5 * 4 + 3]).toBeLessThanOrEqual(128);
    expect(out.rgba[0 * 4 + 3]).toBe(0);
    expect(out.depth).not.toBeNull();
    expect(out.depth![5]).toBeGreaterThanOrEqual(89);
    expect(out.depth![5]).toBeLessThanOrEqual(91);
    // Existing layer mask multiplies derived alpha if supplied.
    const masked = composeScene({
      scene: { ...scene, groups: [], layers: [{ ...scene.layers[1], groupId: null, mask: new Uint8Array(W * H).fill(128) }] },
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'masked-derived',
    });
    expect(masked.rgba[5 * 4 + 3]).toBeGreaterThanOrEqual(127);
    expect(masked.rgba[5 * 4 + 3]).toBeLessThanOrEqual(128);
  });

  it('rejects mismatched source buffer length and skips unknown asset refs safely', () => {
    expect(() =>
      composeScene({
        scene: createDefaultScene(),
        sourceRgba: new Uint8Array(4),
        width: W,
        height: H,
        rawDepth: null,
        workingDepth: null,
        revisionKey: 'x',
      }),
    ).toThrow();
    const src = sourceRgba();
    const scene = cloneScene(createDefaultScene());
    scene.layers.push({ ...scene.layers[0], id: 'x', kind: 'cutout', sourceAssetId: 'missing' });
    const out = composeScene({ scene, sourceRgba: src, width: W, height: H, rawDepth: null, workingDepth: null, revisionKey: 'x' });
    expect(out.rgba.length).toBe(src.length);
  });
  it('ignores derived pixels and layer depth on the immutable source layer even in non-default scenes', () => {
    const src = sourceRgba();
    const mask = new Uint8Array(W * H).fill(255);
    const built = sceneFromMask({ scene: createDefaultScene(), mask, width: W, height: H, name: 'Copy' });
    const scene = cloneScene(built.scene);
    const red = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      red[i * 4] = 255;
      red[i * 4 + 3] = 255;
    }
    scene.layers[0] = {
      ...scene.layers[0],
      derivedRgba: red,
      layerDepth: new Uint8Array(W * H).fill(250),
    };
    const rawDepth = new Uint8Array(W * H).fill(80);
    const out = composeScene({
      scene,
      sourceRgba: src,
      width: W,
      height: H,
      rawDepth,
      workingDepth: null,
      revisionKey: 'source-derived-ignored',
    });
    for (let i = 0; i < W * H; i++) {
      if (src[i * 4 + 3] === 0) {
        expect(out.rgba[i * 4 + 3]).toBe(0);
      } else {
        expect(out.rgba[i * 4]).toBe(src[i * 4]);
        expect(out.rgba[i * 4 + 1]).toBe(src[i * 4 + 1]);
        expect(out.rgba[i * 4 + 2]).toBe(src[i * 4 + 2]);
        expect(out.rgba[i * 4 + 3]).toBe(src[i * 4 + 3]);
      }
      expect(out.depth![i]).toBe(80);
    }
  });
});
