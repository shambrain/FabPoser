import { describe, expect, it } from 'vitest';
import { reviewReconstructionQuality } from './reconstructionReview';

function rgba(width: number, height: number, alpha: number, rgb = 120): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    out[i * 4] = rgb;
    out[i * 4 + 1] = rgb;
    out[i * 4 + 2] = rgb;
    out[i * 4 + 3] = alpha;
  }
  return out;
}

describe('reviewReconstructionQuality', () => {
  it('reports ok for transparent source with retained foreground and enough layers', () => {
    const w = 10;
    const h = 10;
    const source = rgba(w, h, 0);
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) source[(y * w + x) * 4 + 3] = 255;
    const composite = source.slice();
    const review = reviewReconstructionQuality({
      sourceRgba: source,
      compositeRgba: composite,
      width: w,
      height: h,
      layers: [{ tag: 'face' }, { tag: 'front hair' }, { tag: 'back hair' }, { tag: 'topwear' }],
    });
    expect(review.level).toBe('ok');
    expect(review.metrics.foregroundRecall).toBe(1);
    expect(review.warnings).toEqual([]);
  });

  it('warns when a transparent source loses most of its foreground', () => {
    const w = 10;
    const h = 10;
    const source = rgba(w, h, 0);
    for (let y = 1; y < 9; y++) for (let x = 1; x < 9; x++) source[(y * w + x) * 4 + 3] = 255;
    const composite = rgba(w, h, 0);
    composite[(5 * w + 5) * 4 + 3] = 255;
    const review = reviewReconstructionQuality({
      sourceRgba: source,
      compositeRgba: composite,
      width: w,
      height: h,
      layers: [{ tag: 'face' }, { tag: 'eyewhite' }, { tag: 'irides' }, { tag: 'eyebrow' }, { tag: 'eyelash' }],
    });
    expect(review.level).toBe('warning');
    expect(review.warnings.some((x) => /authored foreground is retained/.test(x))).toBe(true);
  });

  it('warns when an effectively opaque source loses background alpha or infers wings', () => {
    const w = 8;
    const h = 8;
    const source = rgba(w, h, 255);
    const composite = rgba(w, h, 0);
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) composite[(y * w + x) * 4 + 3] = 255;
    const review = reviewReconstructionQuality({
      sourceRgba: source,
      compositeRgba: composite,
      width: w,
      height: h,
      layers: [{ tag: 'wings' }, { tag: 'face' }, { tag: 'front hair' }, { tag: 'topwear' }],
    });
    expect(review.metrics.sourceTransparent).toBe(false);
    expect(review.metrics.opaqueSourceDroppedFraction).toBeGreaterThan(0.5);
    expect(review.warnings.some((x) => /effectively opaque source became transparent/.test(x))).toBe(true);
    expect(review.warnings.some((x) => /wings layer was inferred/.test(x))).toBe(true);
    expect(review.level).toBe('warning');
  });

  it('warns on opaque sources that background separation cannot be verified without authored alpha', () => {
    const w = 6;
    const h = 6;
    const source = rgba(w, h, 255);
    const composite = source.slice();
    composite[(2 * w + 2) * 4] = 180;
    composite[(2 * w + 2) * 4 + 1] = 120;
    composite[(2 * w + 2) * 4 + 2] = 60;
    const review = reviewReconstructionQuality({
      sourceRgba: source,
      compositeRgba: composite,
      width: w,
      height: h,
      layers: [{ tag: 'face' }, { tag: 'front hair' }, { tag: 'back hair' }, { tag: 'topwear' }],
    });
    expect(review.warnings.some((x) => /effectively opaque/i.test(x) && /background/i.test(x))).toBe(true);
    expect(review.level).toBe('caution');
  });

  it('warns when transparent-source edge colors differ strongly from the authored source', () => {
    const w = 12;
    const h = 12;
    const source = rgba(w, h, 0, 30);
    const composite = rgba(w, h, 0, 30);
    for (let y = 2; y < 10; y++) {
      for (let x = 2; x < 10; x++) {
        const i = (y * w + x) * 4;
        source[i] = source[i + 1] = source[i + 2] = 80;
        source[i + 3] = 255;
        composite[i] = composite[i + 1] = composite[i + 2] = 80;
        composite[i + 3] = 255;
      }
    }
    // Create a half-transparent edge ring in the source with very different colors in the composite.
    for (let x = 2; x < 10; x++) {
      for (const y of [1, 10]) {
        const i = (y * w + x) * 4;
        source[i] = source[i + 1] = source[i + 2] = 200;
        source[i + 3] = 128;
        composite[i] = composite[i + 1] = composite[i + 2] = 10;
        composite[i + 3] = 128;
      }
    }
    const review = reviewReconstructionQuality({
      sourceRgba: source,
      compositeRgba: composite,
      width: w,
      height: h,
      layers: [{ tag: 'face' }, { tag: 'front hair' }, { tag: 'back hair' }, { tag: 'topwear' }],
    });
    expect(review.metrics.edgeColorMae).toBeGreaterThan(80);
    expect(review.warnings.some((x) => /edge color/i.test(x))).toBe(true);
    expect(review.level).toBe('warning');
  });

  it('treats a source with no transparent pixels as opaque and flags tiny layer counts', () => {
    const w = 6;
    const h = 6;
    const source = rgba(w, h, 255);
    const review = reviewReconstructionQuality({
      sourceRgba: source,
      compositeRgba: source,
      width: w,
      height: h,
      layers: [{ tag: 'face' }],
    });
    expect(review.metrics.sourceTransparent).toBe(false);
    expect(review.metrics.opaqueSourceDroppedFraction).toBe(0);
    expect(review.warnings.some((x) => /Only 1 semantic layer/.test(x))).toBe(true);
  });
});
