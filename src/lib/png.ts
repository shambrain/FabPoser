// Deterministic 8-bit RGBA PNG encoder/decoder.
// The project uses this for:
//  - pixel-exact "front / zero angle" export (decoded RGBA round-trips without
//    canvas premultiplication surprises),
//  - exact RGBA decoding of 8-bit non-interlaced PNG imports (color types 0/2/3/4/6).
// Unsupported PNG variants throw PngUnsupportedError so callers can fall back
// to the browser decoder.

export class PngUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PngUnsupportedError';
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return ((buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]) >>> 0;
}

/** zlib stream using stored (uncompressed) deflate blocks. Deterministic and dependency-free. */
function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  let p = 0;
  out[p++] = 0x78; // CMF: deflate, 32K window
  out[p++] = 0x01; // FLG: no dict, check bits
  for (let b = 0; b < blockCount; b++) {
    const start = b * maxBlock;
    const len = Math.min(maxBlock, raw.length - start);
    const final = b === blockCount - 1 ? 1 : 0;
    out[p++] = final; // BFINAL + BTYPE=00
    out[p++] = len & 0xff;
    out[p++] = (len >>> 8) & 0xff;
    out[p++] = ~len & 0xff;
    out[p++] = (~len >>> 8) & 0xff;
    out.set(raw.subarray(start, start + len), p);
    p += len;
  }
  writeU32BE(out, p, adler32(raw));
  return out;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length), false);
  return out;
}

/** Encode 8-bit RGBA pixels as a deterministic PNG. */
export function encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError('PNG dimensions must be positive integers');
  }
  if (width > 16384 || height > 16384) throw new RangeError('PNG dimensions exceed limit');
  if (rgba.length !== width * height * 4) {
    throw new RangeError(`PNG pixel buffer mismatch: expected ${width * height * 4}, got ${rgba.length}`);
  }
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter None
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlibStore(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', new Uint8Array(0))];
  const total = sig.length + chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  out.set(sig, 0);
  let p = sig.length;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/**
 * Encode a grayscale PNG at 8- or 16-bit depth (color type 0). 16-bit samples
 * are written big-endian from genuine 16-bit values (not an upsampled 8-bit
 * buffer relabelled).
 */
export function encodePngGray(values: Uint8Array | Uint16Array, width: number, height: number, bitDepth: 8 | 16): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
    throw new RangeError('PNG dimensions must be positive integers');
  if (width > 16384 || height > 16384) throw new RangeError('PNG dimensions exceed limit');
  if (values.length !== width * height) throw new RangeError('Grayscale buffer length mismatch');
  const bytesPerSample = bitDepth === 16 ? 2 : 1;
  const rowBytes = width * bytesPerSample;
  const raw = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const base = y * (rowBytes + 1);
    raw[base] = 0;
    if (bitDepth === 8) {
      raw.set(values.subarray(y * width, (y + 1) * width), base + 1);
    } else {
      const src = values as Uint16Array;
      for (let x = 0; x < width; x++) {
        const v = src[y * width + x] & 0xffff;
        raw[base + 1 + x * 2] = (v >>> 8) & 0xff;
        raw[base + 2 + x * 2] = v & 0xff;
      }
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = bitDepth;
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlibStore(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', new Uint8Array(0))];
  const total = sig.length + chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  out.set(sig, 0);
  let p = sig.length;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

async function inflateZlib(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  // Copy to an owned ArrayBuffer to satisfy stream typing.
  const copy = new Uint8Array(data.length);
  copy.set(data);
  const writePromise = writer
    .write(copy)
    .then(() => writer.close())
    .catch(() => undefined);
  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new PngUnsupportedError('PNG image data expands beyond the declared dimensions');
      }
      parts.push(value);
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    await writePromise;
    throw err;
  }
  await writePromise;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit, non-interlaced PNG (color types 0, 2, 3, 4, 6) into RGBA.
 * Throws PngUnsupportedError for other PNG variants (16-bit, interlaced, ...).
 */
export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || sig.some((b, i) => bytes[i] !== b)) throw new PngUnsupportedError('Not a PNG file');
  let p = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatParts: Uint8Array[] = [];
  let sawIhdr = false;
  let sawIend = false;
  while (p + 8 <= bytes.length) {
    const len = readU32BE(bytes, p);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    const dataStart = p + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > bytes.length) throw new PngUnsupportedError('Truncated PNG chunk');
    const data = bytes.subarray(dataStart, dataEnd);
    const crc = readU32BE(bytes, dataEnd);
    if (crc32(bytes, p + 4, dataEnd) !== crc) throw new PngUnsupportedError(`PNG CRC mismatch in ${type} chunk`);
    if (type === 'IHDR') {
      if (len !== 13) throw new PngUnsupportedError('Invalid IHDR');
      width = readU32BE(data, 0);
      height = readU32BE(data, 4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) throw new PngUnsupportedError('Unsupported PNG compression/filter');
      interlace = data[12];
      sawIhdr = true;
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    p = dataEnd + 4;
  }
  if (!sawIhdr || !sawIend || idatParts.length === 0) throw new PngUnsupportedError('Incomplete PNG');
  if (width <= 0 || height <= 0 || width > 8192 || height > 8192 || width * height > 32_000_000)
    throw new PngUnsupportedError('Unsupported PNG dimensions');
  if (bitDepth !== 8) throw new PngUnsupportedError(`Unsupported PNG bit depth ${bitDepth}`);
  if (interlace !== 0) throw new PngUnsupportedError('Interlaced PNG is not supported by the exact decoder');
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (channels === 0) throw new PngUnsupportedError(`Unsupported PNG color type ${colorType}`);
  if (colorType === 3 && !palette) throw new PngUnsupportedError('Palette PNG without PLTE');

  let compressedLen = 0;
  for (const part of idatParts) compressedLen += part.length;
  const compressed = new Uint8Array(compressedLen);
  let cp = 0;
  for (const part of idatParts) {
    compressed.set(part, cp);
    cp += part.length;
  }
  const bpp = channels;
  const rowBytes = width * bpp;
  const expected = (rowBytes + 1) * height;
  const raw = await inflateZlib(compressed, expected);
  if (raw.length !== expected) throw new PngUnsupportedError('PNG image data does not match the declared dimensions');
  const pixels = new Uint8Array(rowBytes * height);
  let prev = new Uint8Array(rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)];
    const src = raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    const cur = new Uint8Array(rowBytes);
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      switch (filter) {
        case 0:
          break;
        case 1:
          v = (v + a) & 0xff;
          break;
        case 2:
          v = (v + b) & 0xff;
          break;
        case 3:
          v = (v + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          v = (v + paeth(a, b, c)) & 0xff;
          break;
        default:
          throw new PngUnsupportedError(`Unknown PNG filter ${filter}`);
      }
      cur[i] = v;
    }
    pixels.set(cur, y * rowBytes);
    prev = cur;
  }

  const rgba = new Uint8Array(width * height * 4);
  const count = width * height;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (colorType === 6) {
      rgba[o] = pixels[i * 4];
      rgba[o + 1] = pixels[i * 4 + 1];
      rgba[o + 2] = pixels[i * 4 + 2];
      rgba[o + 3] = pixels[i * 4 + 3];
    } else if (colorType === 2) {
      rgba[o] = pixels[i * 3];
      rgba[o + 1] = pixels[i * 3 + 1];
      rgba[o + 2] = pixels[i * 3 + 2];
      rgba[o + 3] = 255;
      if (trns && trns.length >= 6) {
        const tr = trns[1],
          tg = trns[3],
          tb = trns[5];
        if (rgba[o] === tr && rgba[o + 1] === tg && rgba[o + 2] === tb) rgba[o + 3] = 0;
      }
    } else if (colorType === 0) {
      const g = pixels[i];
      rgba[o] = g;
      rgba[o + 1] = g;
      rgba[o + 2] = g;
      rgba[o + 3] = 255;
      if (trns && trns.length >= 2 && g === trns[1]) rgba[o + 3] = 0;
    } else if (colorType === 4) {
      const g = pixels[i * 2];
      rgba[o] = g;
      rgba[o + 1] = g;
      rgba[o + 2] = g;
      rgba[o + 3] = pixels[i * 2 + 1];
    } else if (colorType === 3 && palette) {
      const idx = pixels[i];
      const pi = idx * 3;
      rgba[o] = palette[pi] ?? 0;
      rgba[o + 1] = palette[pi + 1] ?? 0;
      rgba[o + 2] = palette[pi + 2] ?? 0;
      rgba[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }
  return { width, height, rgba };
}

/** True when the byte buffer begins with the PNG signature. */
export function isPngBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
}
