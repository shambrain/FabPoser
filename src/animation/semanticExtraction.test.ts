import { describe, expect, it } from 'vitest';
import {
  analyzeOcclusion,
  analyzeSourceBackground,
  applyColorKey,
  buildSceneFromExtraction,
  detectExposedHoles,
  reconstructExposedRegions,
  refineMask,
  runSemanticExtraction,
  sampleColorAt,
  type ObjectProposal,
  type RgbaImage,
} from './semanticExtraction';
import { sanitizeAnimationBundle } from './persistence';
import { sanitizeAnimationScene } from './sceneGraph';

const SHA = 'c'.repeat(64);

function makeImage(width: number, height: number, paint: (x: number, y: number, out: Uint8Array, i: number) => void): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      paint(x, y, data, i);
    }
  }
  return { width, height, data };
}

function setPixel(data: Uint8Array, i: number, r: number, g: number, b: number, a = 255) {
  data[i] = r;
  data[i + 1] = g;
  data[i + 2] = b;
  data[i + 3] = a;
}

function twoShapeImage(): RgbaImage {
  return makeImage(32, 32, (x, y, out, i) => {
    const red = x >= 3 && x < 9 && y >= 5 && y < 15;
    const blue = x >= 20 && x < 25 && y >= 20 && y < 25;
    if (red) setPixel(out, i, 255, 0, 0, 255);
    else if (blue) setPixel(out, i, 0, 0, 255, 255);
    else setPixel(out, i, 0, 0, 0, 0);
  });
}

function depthForTwoShapes(): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(32 * 32).fill(64);
  for (let y = 20; y < 25; y++) for (let x = 20; x < 25; x++) data[y * 32 + x] = 180;
  return { width: 32, height: 32, data };
}

describe('source alpha/background inspection and non-destructive color keying', () => {
  it('reports transparency, alpha stats and a suggested backdrop without auto-applying it', () => {
    const transparent = makeImage(4, 4, (x, y, out, i) => {
      if (x === 0 && y === 0) setPixel(out, i, 10, 20, 30, 0);
      else if (x === 1 && y === 1) setPixel(out, i, 10, 20, 30, 128);
      else setPixel(out, i, 10, 20, 30, 255);
    });
    const report = analyzeSourceBackground(transparent);
    expect(report.hasTransparency).toBe(true);
    expect(report.transparentPixels).toBe(1);
    expect(report.partialAlphaPixels).toBe(1);
    expect(report.opaquePixels).toBe(14);

    const flat = makeImage(8, 8, (x, y, out, i) => {
      const center = x >= 3 && x < 5 && y >= 3 && y < 5;
      if (center) setPixel(out, i, 255, 0, 0);
      else setPixel(out, i, 0, 128, 255);
    });
    const flatReport = analyzeSourceBackground(flat);
    expect(flatReport.suggestedKeyColor).toBe('#0080ff');
    expect(flatReport.suggestedKeyCoverage).toBeGreaterThan(0.8);
    expect(flatReport.autoApplied).toBe(false);
    expect(flatReport.warnings.length).toBe(0);

    const allBlue = makeImage(8, 8, (_x, _y, out, i) => setPixel(out, i, 0, 128, 255));
    const allBlueReport = analyzeSourceBackground(allBlue);
    expect(allBlueReport.suggestedKeyCoverage).toBe(1);
    expect(allBlueReport.warnings.some((w) => /also appears|interior|preview/i.test(w))).toBe(true);
  });

  it('samples the exact pixel color and applies exact/tolerance/soft color keying without mutating source', () => {
    const img = makeImage(5, 1, (x, _y, out, i) => {
      if (x === 0) setPixel(out, i, 0, 0, 255, 255);
      if (x === 1) setPixel(out, i, 255, 0, 0, 255);
      if (x === 2) setPixel(out, i, 255, 255, 255, 128);
      if (x === 3) setPixel(out, i, 0, 0, 0, 0);
      if (x === 4) setPixel(out, i, 250, 250, 250, 255);
    });
    const original = new Uint8Array(img.data);
    expect(sampleColorAt(img, 0, 0)).toMatchObject({ rgb: [0, 0, 255], alpha: 255, hex: '#0000ff' });

    const disabled = applyColorKey(img, { enabled: false });
    expect(Array.from(disabled.rgba)).toEqual(Array.from(original));
    expect(disabled.keyedPixels).toBe(0);

    const exact = applyColorKey(img, { enabled: true, keyColor: '#0000ff', tolerance: 0, softness: 0 });
    expect(Array.from(original)).toEqual(Array.from(img.data));
    expect(exact.alphaMask[0]).toBe(0);
    expect(exact.alphaMask[1]).toBe(255);
    // Existing partial alpha and transparency are preserved (never increased).
    expect(exact.alphaMask[2]).toBe(128);
    expect(exact.alphaMask[3]).toBe(0);
    expect(exact.existingAlphaPreserved).toBe(true);

    const near = applyColorKey(img, { enabled: true, keyColor: '#f0f0f0', tolerance: 0.05, softness: 0 });
    expect(near.alphaMask[4]).toBe(0);
    expect(near.keyedPixels).toBe(1);

    const soft = applyColorKey(img, { enabled: true, keyColor: '#0000ff', tolerance: 0.02, softness: 0.2 });
    expect(soft.alphaMask[0]).toBe(0);
    expect(soft.alphaMask[1]).toBe(255);
  });

  it('removes key color spill from semi-transparent edge pixels and reports counts', () => {
    const img = makeImage(2, 1, (x, _y, out, i) => {
      if (x === 0) setPixel(out, i, 128, 255, 128, 128);
      else setPixel(out, i, 0, 255, 0, 255);
    });
    const original = new Uint8Array(img.data);
    const keyed = applyColorKey(img, {
      enabled: true,
      keyColor: '#00ff00',
      tolerance: 0.3,
      softness: 0.5,
      spillRemoval: true,
      defringe: true,
    });
    expect(Array.from(img.data)).toEqual(Array.from(original));
    expect(keyed.alphaMask[1]).toBe(0);
    expect(keyed.alphaMask[0]).toBeGreaterThan(0);
    expect(keyed.alphaMask[0]).toBeLessThan(128);
    expect(keyed.spillRemovedPixels).toBe(1);
    expect(keyed.rgba[0]).toBeGreaterThan(128);
    expect(keyed.rgba[1]).toBeGreaterThanOrEqual(0);
    expect(keyed.rgba[1]).toBeLessThanOrEqual(255);
  });

  it('refines masks non-destructively with bounded grow, shrink and feather', () => {
    const w = 9;
    const h = 9;
    const mask = new Uint8Array(w * h);
    for (let y = 3; y < 6; y++) for (let x = 3; x < 6; x++) mask[y * w + x] = 255;
    const original = new Uint8Array(mask);
    const grown = refineMask(mask, w, h, { expand: 1 });
    expect(grown.filter((v) => v === 255).length).toBe(25);
    const eroded = refineMask(mask, w, h, { expand: -1 });
    expect(eroded.filter((v) => v === 255).length).toBe(1);
    const feathered = refineMask(mask, w, h, { feather: 1 });
    expect(feathered.some((v) => v > 0 && v < 255)).toBe(true);
    expect(Array.from(mask)).toEqual(Array.from(original));
    expect(() => refineMask(mask, w, h, { expand: 100 })).toThrow(/radius|bounds/i);
  });
});

describe('semantic object extraction proposal pipeline', () => {
  it('extracts deterministic connected proposals with alpha refinement, naming, confidence and depth', () => {
    const img = twoShapeImage();
    const first = runSemanticExtraction(img, {
      sourceSha256: SHA,
      depth: depthForTwoShapes(),
      minComponentArea: 10,
      maxObjects: 8,
      maxHoleRadius: 12,
    });
    const second = runSemanticExtraction(img, {
      sourceSha256: SHA,
      depth: depthForTwoShapes(),
      minComponentArea: 10,
      maxObjects: 8,
      maxHoleRadius: 12,
    });
    expect(first.proposals.length).toBe(2);
    expect(first.proposals.map((p) => p.id)).toEqual(second.proposals.map((p) => p.id));
    expect(first.proposals.map((p) => p.nodeId)).toEqual(second.proposals.map((p) => p.nodeId));
    expect(first.proposals.map((p) => p.mask)).toEqual(second.proposals.map((p) => p.mask));
    const red = first.proposals.find((p) => p.bounds.x === 3)!;
    const blue = first.proposals.find((p) => p.bounds.x === 20)!;
    expect(red.area).toBe(60);
    expect(blue.area).toBe(25);
    expect(red.mask.reduce((sum, v) => sum + (v ? 1 : 0), 0)).toBe(60);
    expect(red.name).toMatch(/\d+$/);
    expect(red.confidence).toBeLessThan(0.6);
    expect(red.correctionSuggestion).toMatch(/verify|low-confidence/i);
    expect(red.validationState).toBe('unreviewed');
    expect(red.provenance.sourceSha256).toBe(SHA);
    expect(red.depth).toBeCloseTo(64 / 255, 2);
    expect(red.depthSource).toBe('depth-map');
    expect(blue.depth).toBeCloseTo(180 / 255, 2);
    expect(first.colorKey.alphaMask.reduce((sum, v) => sum + (v >= 16 ? 1 : 0), 0)).toBe(85);
    expect(first.stats.proposedCount).toBe(2);
    expect(first.warnings.some((w) => /heuristic/i.test(w))).toBe(true);
    // Source pixels are never mutated by the pipeline.
    expect(Array.from(img.data)).toEqual(Array.from(twoShapeImage().data));
    // Without depth the pipeline uses an explicit heuristic and lowers depth confidence.
    const noDepth = runSemanticExtraction(img, { sourceSha256: SHA, colorKey: { enabled: false } });
    expect(noDepth.proposals[0].depthSource).toBe('heuristic');
    expect(noDepth.proposals[0].depthConfidence).toBeLessThan(0.5);
  });

  it('applies bounded mask grow/feather options to derived extraction proposals without touching the source', () => {
    const img = twoShapeImage();
    const original = new Uint8Array(img.data);
    const base = runSemanticExtraction(img, { sourceSha256: SHA, minComponentArea: 10, maxObjects: 8 });
    const grown = runSemanticExtraction(img, {
      sourceSha256: SHA,
      minComponentArea: 10,
      maxObjects: 8,
      maskExpand: 1,
    });
    const eroded = runSemanticExtraction(img, {
      sourceSha256: SHA,
      minComponentArea: 10,
      maxObjects: 8,
      maskExpand: -1,
    });
    const feathered = runSemanticExtraction(img, {
      sourceSha256: SHA,
      minComponentArea: 10,
      maxObjects: 8,
      maskFeather: 2,
    });
    const baseRed = base.proposals.find((p) => p.bounds.x === 3)!;
    const grownRed = grown.proposals.find((p) => p.name.includes('1'))!;
    const erodedRed = eroded.proposals.find((p) => p.bounds.x === 4)!;
    const featheredRed = feathered.proposals.find((p) => p.bounds.x <= 3 && p.area >= 60)!;
    expect(grownRed.area).toBeGreaterThan(baseRed.area);
    expect(grownRed.bounds.x).toBeLessThanOrEqual(baseRed.bounds.x);
    expect(grownRed.bounds.width).toBeGreaterThan(baseRed.bounds.width);
    expect(grownRed.mask.filter((v) => v === 255).length).toBe(grownRed.area);
    expect(erodedRed).toBeTruthy();
    expect(erodedRed.area).toBeLessThan(baseRed.area);
    expect(erodedRed.area).toBeGreaterThan(0);
    expect(featheredRed.mask.some((v) => v > 0 && v < 255)).toBe(true);
    expect(featheredRed.provenance.operation).toMatch(/mask refinement/i);
    expect(Array.from(img.data)).toEqual(Array.from(original));
  });

  it('supports point, box and text prompts as explicit targeting hints', () => {
    const img = twoShapeImage();
    const point = runSemanticExtraction(img, {
      sourceSha256: SHA,
      prompt: { point: { x: 22, y: 22 }, text: 'blue weapon' },
    });
    expect(point.selectedProposalIds.length).toBe(1);
    const selected = point.proposals.find((p) => p.id === point.selectedProposalIds[0])!;
    expect(selected.bounds.x).toBe(20);
    expect(selected.category).toBe('weapon');
    expect(selected.name).toMatch(/^Weapon 1$/);
    expect(selected.confidence).toBeGreaterThan(0.6);
    expect(selected.mask[22 * 32 + 22]).toBe(255);

    const box = runSemanticExtraction(img, {
      sourceSha256: SHA,
      prompt: { box: { x: 0, y: 0, width: 12, height: 18 } },
    });
    expect(box.selectedProposalIds.length).toBe(1);
    expect(box.proposals.find((p) => p.id === box.selectedProposalIds[0])!.bounds.x).toBe(3);

    const textOnly = runSemanticExtraction(img, {
      sourceSha256: SHA,
      prompt: { text: 'character' },
      colorKey: { enabled: false },
    });
    expect(textOnly.proposals.length).toBe(2);
    expect(textOnly.selectedProposalIds.length).toBe(1);
    const selectedText = textOnly.proposals.find((p) => p.id === textOnly.selectedProposalIds[0])!;
    expect(selectedText.category).toBe('character');
    expect(selectedText.name).toBe('Character 1');
    expect(textOnly.warnings.some((w) => /keyword heuristic/i.test(w))).toBe(true);
  });

  it('does not invent objects for empty or opaque images without keying, and validates input', () => {
    const empty = makeImage(8, 8, (_x, _y, out, i) => setPixel(out, i, 0, 0, 0, 0));
    const none = runSemanticExtraction(empty, { sourceSha256: SHA });
    expect(none.proposals).toEqual([]);
    expect(none.warnings.some((w) => /no foreground/i.test(w))).toBe(true);

    const opaque = makeImage(8, 8, (_x, _y, out, i) => setPixel(out, i, 200, 100, 50));
    const whole = runSemanticExtraction(opaque, { sourceSha256: SHA, minComponentArea: 1 });
    expect(whole.proposals.length).toBe(1);
    expect(whole.proposals[0].category).toBe('generic');
    expect(whole.warnings.some((w) => /opaque|background key/i.test(w))).toBe(true);

    expect(() => runSemanticExtraction(opaque, { sourceSha256: 'bad' })).toThrow(/source/i);
    expect(() => runSemanticExtraction(opaque, { sourceSha256: SHA, prompt: { point: { x: 99, y: 0 } } })).toThrow(/point|prompt/i);
  });

  it('extracts objects from an explicitly keyed flat-color backdrop', () => {
    const img = makeImage(20, 20, (x, y, out, i) => {
      const subject = x >= 6 && x < 14 && y >= 4 && y < 17;
      if (subject) setPixel(out, i, 200, 40, 50, 255);
      else setPixel(out, i, 0, 200, 0, 255);
    });
    const report = analyzeSourceBackground(img);
    expect(report.suggestedKeyColor).toBe('#00c800');
    const result = runSemanticExtraction(img, {
      sourceSha256: SHA,
      colorKey: { enabled: true, keyColor: '#00c800', tolerance: 0.08, softness: 0.04 },
      maxHoleRadius: 32,
    });
    expect(result.proposals.length).toBe(1);
    expect(result.proposals[0].area).toBe(8 * 13);
    expect(result.proposals[0].category).toBe('character');
    expect(result.colorKey.keyedPixels).toBe(20 * 20 - 8 * 13);
    expect(result.reconstruction.filledPixels).toBe(8 * 13);
    expect(result.reconstruction.unresolvedPixels).toBe(0);
  });

  it('reports overlapping occlusion candidates deterministically', () => {
    const w = 8;
    const h = 8;
    const maskA = new Uint8Array(w * h);
    const maskB = new Uint8Array(w * h);
    for (let y = 1; y < 6; y++) for (let x = 1; x < 6; x++) maskA[y * w + x] = 255;
    for (let y = 3; y < 8; y++) for (let x = 3; x < 8; x++) maskB[y * w + x] = 255;
    const proposals = [
      { id: 'a', mask: maskA, bounds: { x: 1, y: 1, width: 5, height: 5 }, depth: 0.3 },
      { id: 'b', mask: maskB, bounds: { x: 3, y: 3, width: 5, height: 5 }, depth: 0.8 },
    ] as Pick<ObjectProposal, 'id' | 'mask' | 'bounds' | 'depth'>[];
    const pairs = analyzeOcclusion(proposals, w, h);
    expect(pairs).toEqual([
      {
        aId: 'a',
        bId: 'b',
        maskOverlapPixels: 9,
        bboxOverlapArea: 9,
        suggestedFrontId: 'b',
      },
    ]);
    expect(analyzeOcclusion([proposals[1], proposals[0]], w, h)).toEqual([
      {
        aId: 'a',
        bId: 'b',
        maskOverlapPixels: 9,
        bboxOverlapArea: 9,
        suggestedFrontId: 'b',
      },
    ]);
    const many = Array.from({ length: 65 }, (_, i) => ({ ...proposals[0], id: `p${i}` }));
    expect(() => analyzeOcclusion(many, w, h)).toThrow(/64 proposals|bounded/i);
  });

  it('detects exposed holes and reconstructs only within a bounded nearby-source radius', () => {
    const img = makeImage(12, 12, (x, y, out, i) => {
      if (x >= 4 && x < 8 && y >= 4 && y < 8) setPixel(out, i, 20, 20, 20, 255);
      else setPixel(out, i, 20, 120, 220, 255);
    });
    const selected = new Uint8Array(12 * 12);
    const retained = new Uint8Array(12 * 12);
    for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) selected[y * 12 + x] = 255;
    // Retained foreground covers one pixel of the selected region.
    retained[4 * 12 + 4] = 255;
    const holes = detectExposedHoles([selected], [retained], 12, 12);
    expect(holes.pixelCount).toBe(15);
    expect(holes.bounds).toEqual({ x: 4, y: 4, width: 4, height: 4 });
    expect(holes.ratio).toBeCloseTo(15 / 144, 5);

    const original = new Uint8Array(img.data);
    const none = reconstructExposedRegions(img, selected, { maxRadius: 0 });
    expect(none.filledPixels).toBe(0);
    expect(none.unresolvedPixels).toBe(16);
    expect(none.rgba[(5 * 12 + 5) * 4 + 1]).toBe(0);
    expect(Array.from(img.data)).toEqual(Array.from(original));

    const radius1 = reconstructExposedRegions(img, selected, { maxRadius: 1 });
    expect(radius1.filledPixels).toBe(12);
    expect(radius1.unresolvedPixels).toBe(4);
    // Interior unresolved pixels remain transparent instead of stretching far-away pixels.
    expect(radius1.unresolvedMask[5 * 12 + 5]).toBe(255);
    expect(radius1.rgba[(5 * 12 + 5) * 4 + 3]).toBe(0);
    const radius2 = reconstructExposedRegions(img, selected, { maxRadius: 2 });
    expect(radius2.filledPixels).toBe(16);
    expect(radius2.unresolvedPixels).toBe(0);
    // A nearby filled pixel copies the nearby blue source color, not the removed dark object.
    const filledIdx = 4 * 12 + 5;
    expect(radius2.filledMask[filledIdx]).toBe(255);
    expect(radius2.rgba[filledIdx * 4]).toBe(20);
    expect(radius2.rgba[filledIdx * 4 + 1]).toBe(120);
    expect(radius2.rgba[filledIdx * 4 + 2]).toBe(220);
  });

  it('marks exposed holes explicitly unresolved and transparent when reconstruction is disabled', () => {
    const img = twoShapeImage();
    const original = new Uint8Array(img.data);
    const result = runSemanticExtraction(img, {
      sourceSha256: SHA,
      minComponentArea: 10,
      reconstructBackground: false,
      maxHoleRadius: 12,
    });
    const red = result.proposals.find((p) => p.bounds.x === 3)!;
    expect(result.holes.pixelCount).toBeGreaterThan(0);
    expect(result.reconstruction.method).toBe('holes-unrepaired');
    expect(result.reconstruction.filledPixels).toBe(0);
    expect(result.reconstruction.unresolvedPixels).toBe(result.holes.pixelCount);
    expect(result.reconstruction.unresolvedMask[result.holes.bounds.y * 32 + result.holes.bounds.x]).not.toBe(0);
    const holeIdx = (red.bounds.y + 1) * 32 + (red.bounds.x + 1);
    expect(result.backgroundRgba[holeIdx * 4 + 3]).toBe(0);
    expect(Array.from(img.data)).toEqual(Array.from(original));

    const bundle = buildSceneFromExtraction({
      sceneId: 'scene:unrepaired-test',
      image: img,
      result,
      approvedIds: [red.id],
    });
    const background = bundle.scene.nodes.find((n) => n.role === 'background')!;
    expect(background.validationState).toBe('needs-correction');
    expect(background.provenance.operation).toMatch(/unrepaired|inpainting was disabled/i);
    expect(background.provenance.notes).toMatch(/explicitly unresolved/i);
    const bgAsset = bundle.assets.find((a) => a.role === 'background')!;
    expect(bgAsset.data[holeIdx * 4 + 3]).toBe(0);
  });

  it('builds an additive scene bundle with immutable source reference, background and approved nodes', () => {
    const img = twoShapeImage();
    const result = runSemanticExtraction(img, {
      sourceSha256: SHA,
      minComponentArea: 10,
      maxHoleRadius: 1,
    });
    const red = result.proposals.find((p) => p.bounds.x === 3)!;
    const blue = result.proposals.find((p) => p.bounds.x === 20)!;
    const bundle = buildSceneFromExtraction({
      sceneId: 'scene:extract-test',
      image: img,
      result,
      approvedIds: [red.id],
    });
    expect(() => sanitizeAnimationBundle(bundle, { width: 32, height: 32, sourceSha256: SHA })).not.toThrow();
    expect(() => sanitizeAnimationScene(bundle.scene)).not.toThrow();
    expect(bundle.scene.nodes.map((n) => n.role)).toEqual(['reference', 'background', 'object']);
    const reference = bundle.scene.nodes[0];
    expect(reference.id).toBe('node:source');
    expect(reference.locked).toBe(true);
    expect(reference.visible).toBe(false);
    expect(reference.derivedAssetIds).toEqual([]);
    const background = bundle.scene.nodes[1];
    expect(background.role).toBe('background');
    expect(background.derivedAssetIds.length).toBe(1);
    expect(background.validationState).toBe('needs-correction');
    expect(background.confidence).toBeLessThan(1);
    const object = bundle.scene.nodes[2];
    expect(object.id).toBe(red.nodeId);
    expect(object.id).not.toBe(blue.nodeId);
    expect(object.validationState).toBe('approved');
    expect(object.derivedAssetIds.length).toBe(1);
    expect(object.maskAssetId).toBeTruthy();
    expect(object.pivot).toEqual({ x: 6, y: 10 });
    expect(object.provenance.kind).toBe('deterministic-heuristic');
    expect(object.provenance.derivedFrom).toContain('source');
    // Only the approved object and the needed background/mask assets are included.
    expect(bundle.assets.map((a) => a.id).sort()).toEqual([
      expect.stringMatching(/^asset:bg-/),
      expect.stringMatching(/^asset:obj-.*:mask$/),
      expect.stringMatching(/^asset:obj-.*:rgba$/),
    ]);
    const rgbaAsset = bundle.assets.find((a) => a.role === 'rgba')!;
    expect(rgbaAsset.channels).toBe(4);
    expect(rgbaAsset.data[(10 * 32 + 6) * 4]).toBe(255);
    expect(rgbaAsset.data[(0 * 32 + 0) * 4 + 3]).toBe(0);
    const maskAsset = bundle.assets.find((a) => a.role === 'mask')!;
    expect(maskAsset.channels).toBe(1);
    expect(maskAsset.data[10 * 32 + 6]).toBe(255);
    expect(Array.from(img.data)).toEqual(Array.from(twoShapeImage().data));
    // Unapproved objects are not silently added.
    expect(bundle.scene.nodes.some((n) => n.id === blue.nodeId)).toBe(false);
  });
});
