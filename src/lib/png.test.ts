import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { decodePng, encodePng, isPngBytes } from './png';
import { base64ToBytes, bytesToBase64 } from './base64';

function ramp(w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      out[o] = (x * 17) & 255;
      out[o + 1] = (y * 29) & 255;
      out[o + 2] = ((x + y) * 7) & 255;
      out[o + 3] = x % 2 === 0 ? 255 : y % 3 === 0 ? 0 : 96;
    }
  }
  return out;
}

describe('PNG codec', () => {
  it('encodes a deterministic valid PNG that decodes to identical RGBA (including partial alpha)', async () => {
    const rgba = ramp(19, 13);
    const png = encodePng(rgba, 19, 13);
    expect(isPngBytes(png)).toBe(true);
    expect(Array.from(png.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const again = encodePng(rgba, 19, 13);
    expect(Array.from(png)).toEqual(Array.from(again));
    const decoded = await decodePng(png);
    expect(decoded.width).toBe(19);
    expect(decoded.height).toBe(13);
    expect(Array.from(decoded.rgba)).toEqual(Array.from(rgba));
  });

  it('round-trips a larger image spanning multiple stored deflate blocks', async () => {
    const rgba = ramp(128, 96);
    const png = encodePng(rgba, 128, 96);
    const decoded = await decodePng(png);
    expect(Array.from(decoded.rgba)).toEqual(Array.from(rgba));
  });

  it('decodes compressed (filtered) RGBA PNGs produced by a standard encoder', async () => {
    const w = 5,
      h = 4;
    const rgba = ramp(w, h);
    // Build raw scanlines with filter 1 (Sub) and deflate normally.
    const raw = new Uint8Array((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
      const base = y * (w * 4 + 1);
      raw[base] = 1;
      for (let i = 0; i < w * 4; i++) {
        const cur = rgba[y * w * 4 + i];
        const left = i >= 4 ? rgba[y * w * 4 + i - 4] : 0;
        raw[base + 1 + i] = (cur - left) & 255;
      }
    }
    const idat = deflateSync(raw);
    const chunks: number[] = [];
    const pushChunk = (type: string, data: Uint8Array) => {
      const len = data.length;
      chunks.push((len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255);
      for (const ch of type) chunks.push(ch.charCodeAt(0));
      chunks.push(...data);
      // CRC omitted? No: compute below
    };
    // Build with proper CRC using our encoder's structure is complex; instead craft via encodePng + re-deflate is not trivial.
    // Use a minimal CRC implementation to keep this a true external-encoder fixture.
    const crcTable = new Uint32Array(256).map((_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (buf: Uint8Array) => {
      let c = 0xffffffff;
      for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const out: number[] = [137, 80, 78, 71, 13, 10, 26, 10];
    const chunk = (type: string, data: Uint8Array) => {
      const len = data.length;
      const typeAndData = new Uint8Array(4 + len);
      for (let i = 0; i < 4; i++) typeAndData[i] = type.charCodeAt(i);
      typeAndData.set(data, 4);
      out.push((len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255);
      out.push(...typeAndData);
      const c = crc(typeAndData);
      out.push((c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255);
    };
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w, false);
    dv.setUint32(4, h, false);
    ihdr[8] = 8;
    ihdr[9] = 6;
    chunk('IHDR', ihdr);
    chunk('IDAT', new Uint8Array(idat));
    chunk('IEND', new Uint8Array(0));
    void pushChunk;
    void chunks;
    const decoded = await decodePng(new Uint8Array(out));
    expect(Array.from(decoded.rgba)).toEqual(Array.from(rgba));
  });

  it('rejects corrupt PNG data safely', async () => {
    const png = encodePng(ramp(4, 4), 4, 4);
    png[png.length - 5] ^= 0xff;
    await expect(decodePng(png)).rejects.toThrow();
    await expect(decodePng(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });

  it('rejects a PNG whose compressed stream expands beyond the declared dimensions', async () => {
    const crcTable = new Uint32Array(256).map((_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (buf: Uint8Array) => {
      let c = 0xffffffff;
      for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const out: number[] = [137, 80, 78, 71, 13, 10, 26, 10];
    const chunk = (type: string, data: Uint8Array) => {
      const len = data.length;
      const typeAndData = new Uint8Array(4 + len);
      for (let i = 0; i < 4; i++) typeAndData[i] = type.charCodeAt(i);
      typeAndData.set(data, 4);
      out.push((len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255);
      out.push(...typeAndData);
      const c = crc(typeAndData);
      out.push((c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255);
    };
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, 1, false);
    dv.setUint32(4, 1, false);
    ihdr[8] = 8;
    ihdr[9] = 6;
    chunk('IHDR', ihdr);
    // 1x1 RGBA expects 5 inflated bytes; this stream inflates to 4096 bytes.
    chunk('IDAT', new Uint8Array(deflateSync(new Uint8Array(4096))));
    chunk('IEND', new Uint8Array(0));
    await expect(decodePng(new Uint8Array(out))).rejects.toThrow(/declared dimensions|does not match/i);
  });

  it('base64 helpers round-trip large binary buffers', () => {
    const bytes = new Uint8Array(200_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 255;
    const b64 = bytesToBase64(bytes);
    expect(base64ToBytes(b64).length).toBe(bytes.length);
    expect(base64ToBytes(b64)[199_999]).toBe(bytes[199_999]);
    expect(() => base64ToBytes('not base64!!')).toThrow();
  });
});
