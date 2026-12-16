import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import validator from 'gltf-validator';
import { buildDepthExport, buildGlb2_5D } from './exportFormats';
import { encodePngGray } from './png';
import type { DepthAsset, SourceAsset } from '../state/project';

function makeSource(): SourceAsset {
  const w = 8,
    h = 8;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      rgba[o] = x * 30;
      rgba[o + 1] = y * 30;
      rgba[o + 2] = 128;
      rgba[o + 3] = (x + y) % 3 === 0 ? 128 : 255;
    }
  return {
    name: 'test.png',
    mime: 'image/png',
    width: w,
    height: h,
    rgba,
    bytes: new Uint8Array([1, 2, 3]),
    sha256: 'a'.repeat(64),
    pngExact: true,
    byteLength: 3,
  };
}

function makeDepth(withFloat: boolean): DepthAsset {
  const w = 8,
    h = 8;
  const data = new Uint8Array(w * h);
  const rawFloat = withFloat ? new Float32Array(w * h) : null;
  for (let i = 0; i < w * h; i++) {
    data[i] = i * 4;
    if (rawFloat) rawFloat[i] = i / (w * h - 1);
  }
  return {
    width: w,
    height: h,
    data,
    rawFloat,
    metadata: {
      source: withFloat ? 'model' : 'custom',
      modelId: withFloat ? 'da2-vits-fp16' : null,
      modelSha256: withFloat ? 'b'.repeat(64) : null,
      provider: withFloat ? 'webgpu' : null,
      durationMs: withFloat ? 1234 : null,
      mapSize: withFloat ? 1024 : null,
      colorMapConverted: false,
      note: null,
      bitDepth: withFloat ? 16 : 8,
    },
  };
}

function readPngChunks(png: Uint8Array) {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: Record<string, Uint8Array> = {};
  let p = 8;
  while (p + 8 <= png.length) {
    const len = dv.getUint32(p, false);
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    chunks[type] = png.subarray(p + 8, p + 8 + len);
    p += 12 + len;
  }
  return chunks;
}

describe('16-bit depth PNG encoder', () => {
  it('writes genuine 16-bit big-endian grayscale samples with bit depth 16, color type 0', () => {
    const vals = new Uint16Array([0, 1, 255, 256, 0x1234, 0xffff]);
    const png = encodePngGray(vals, 3, 2, 16);
    const chunks = readPngChunks(png);
    expect(chunks.IHDR[8]).toBe(16);
    expect(chunks.IHDR[9]).toBe(0);
    const raw = inflateSync(Buffer.from(chunks.IDAT));
    // row 0: filter byte 0 then 3 samples big-endian
    expect(raw[0]).toBe(0);
    expect([raw[1], raw[2], raw[3], raw[4], raw[5], raw[6]]).toEqual([0, 0, 0, 1, 0, 255]);
    // row 1 starts at 1 + 6 = 7
    expect([raw[8], raw[9], raw[10], raw[11], raw[12], raw[13]]).toEqual([1, 0, 0x12, 0x34, 0xff, 0xff]);
  });

  it('writes 8-bit grayscale PNGs separately', () => {
    const png = encodePngGray(new Uint8Array([10, 20, 30, 40]), 2, 2, 8);
    const chunks = readPngChunks(png);
    expect(chunks.IHDR[8]).toBe(8);
    expect(chunks.IHDR[9]).toBe(0);
    const raw = inflateSync(Buffer.from(chunks.IDAT));
    expect(raw[0]).toBe(0);
    expect([raw[1], raw[2], raw[4], raw[5]]).toEqual([10, 20, 30, 40]);
  });
});

describe('depth export payloads', () => {
  it('uses true 16-bit only when float depth exists and documents provenance in the sidecar', () => {
    const source = makeSource();
    const model = makeDepth(true);
    const payload16 = buildDepthExport({ source, depthRaw: model, expanded: null, depthSource: 'raw', snapshot: null });
    expect(payload16.bitDepth).toBe(16);
    expect(payload16.filename).toContain('depth_raw_16bit.png');
    const c16 = readPngChunks(payload16.bytes);
    expect(c16.IHDR[8]).toBe(16);
    expect(payload16.sidecar.format).toBe('fabposer-depth-sidecar');
    expect((payload16.sidecar.source as { sha256: string }).sha256).toBe('a'.repeat(64));
    expect((payload16.sidecar.depth as { bitDepth: number }).bitDepth).toBe(16);
    expect((payload16.sidecar.depth as { metadata: { modelId: string } }).metadata.modelId).toBe('da2-vits-fp16');

    const custom = makeDepth(false);
    const payload8 = buildDepthExport({ source, depthRaw: custom, expanded: null, depthSource: 'raw', snapshot: null });
    expect(payload8.bitDepth).toBe(8);
    expect(readPngChunks(payload8.bytes).IHDR[8]).toBe(8);
    expect(payload8.sidecar.depth).toMatchObject({ bitDepth: 8, channel: 'raw' });
    expect(payload8.note).toMatch(/8-bit/);

    // Expanded map is an 8-bit derived asset even when the raw model float exists.
    const expanded = { width: 8, height: 8, data: new Uint8Array(64).fill(200) };
    const payloadExp = buildDepthExport({ source, depthRaw: model, expanded, depthSource: 'expanded', snapshot: null });
    expect(payloadExp.bitDepth).toBe(8);
    expect(payloadExp.filename).toContain('depth_expanded_8bit.png');
    expect(payloadExp.note).toMatch(/not labelled as 16-bit/);
  });
});

describe('GLB 2.5D scene export', () => {
  it('emits a structurally valid glTF 2.0 binary with embedded texture', async () => {
    const source = makeSource();
    const depth = makeDepth(true);
    const glb = buildGlb2_5D(source, { width: 8, height: 8, data: depth.data }, 8);
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    expect(dv.getUint32(16, true)).toBe(0x4e4f534a);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as {
      meshes: unknown[];
      images: { mimeType: string }[];
      accessors: { min?: number[] }[];
    };
    expect(json.meshes.length).toBe(1);
    expect(json.images[0].mimeType).toBe('image/png');
    expect(json.accessors[0].min?.length).toBe(3);
    const binaryChunkLen = dv.getUint32(20 + jsonLen, true);
    expect(dv.getUint32(24 + jsonLen, true)).toBe(0x004e4942);
    expect(20 + jsonLen + 8 + binaryChunkLen).toBe(glb.byteLength);
    const report = await validator.validateBytes(glb, { uri: 'fabposer-scene.glb', maxIssues: 20 });
    expect(report.issues.numErrors).toBe(0);
    expect(report.info.version).toBe('2.0');
  });

  it('is deterministic for identical input', () => {
    const source = makeSource();
    const depth = makeDepth(true);
    const a = buildGlb2_5D(source, { width: 8, height: 8, data: depth.data }, 8);
    const b = buildGlb2_5D(source, { width: 8, height: 8, data: depth.data }, 8);
    expect(Array.from(a)).toEqual(Array.from(b));
  });
});

describe('GLB orientation (review fix)', () => {
  it('stores glTF top-left UVs (v flipped) and +Z normals for CCW faces', () => {
    const source = makeSource();
    const depth = makeDepth(true).data;
    const glb = buildGlb2_5D(source, { width: 8, height: 8, data: depth }, 4);
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
    const binStart = 20 + jsonLen + 8;
    const uvView = json.bufferViews[json.accessors[2].bufferView];
    const uv = new Float32Array(glb.buffer, glb.byteOffset + binStart + uvView.byteOffset, uvView.byteLength / 4);
    // Row 0 is the image top (Three v=1); glTF v must be 0 at the top.
    expect(uv[1]).toBeCloseTo(0, 6);
    expect(uv[uv.length - 1]).toBeCloseTo(1, 6);
    const normView = json.bufferViews[json.accessors[1].bufferView];
    const normals = new Float32Array(glb.buffer, glb.byteOffset + binStart + normView.byteOffset, normView.byteLength / 4);
    let zSum = 0;
    for (let i = 2; i < normals.length; i += 3) zSum += normals[i];
    expect(zSum).toBeGreaterThan(0);
  });
});
