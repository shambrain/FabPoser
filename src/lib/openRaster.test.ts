import { describe, expect, it } from 'vitest';
import { buildOpenRaster, buildZip, readZipStored } from './openRaster';
import { composeScene } from './compositor';
import { createDefaultScene, sceneFromMask } from '../state/editing';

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
    expect(xml).toContain('<image version="0.0.3" w="4" h="4"');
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
});
