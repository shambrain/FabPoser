// Generates synthetic, self-authored test fixtures (no third-party art).
// Outputs to tests/fixtures/generated/ (git-ignored): RGBA PNG with transparent
// background, antialiased hair strands and semi-transparent pixels; grayscale
// depth map; flat depth; Turbo-palette color depth.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'fixtures', 'generated');
mkdirSync(outDir, { recursive: true });

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
export function encodePngDeflated(rgba, w, h) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * stride + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const W = 512;
const H = 512;
const rgba = new Uint8Array(W * H * 4);
// Keep transparent pixels' RGB non-zero in places to exercise straight-alpha fidelity.
for (let i = 0; i < W * H; i++) {
  rgba[i * 4] = 40;
  rgba[i * 4 + 1] = 20;
  rgba[i * 4 + 2] = 60;
  rgba[i * 4 + 3] = 0;
}

function blend(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const o = (y * W + x) * 4;
  const da = rgba[o + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  rgba[o] = Math.round((r * a + rgba[o] * da * (1 - a)) / outA);
  rgba[o + 1] = Math.round((g * a + rgba[o + 1] * da * (1 - a)) / outA);
  rgba[o + 2] = Math.round((b * a + rgba[o + 2] * da * (1 - a)) / outA);
  rgba[o + 3] = Math.round(outA * 255);
}

function ellipse(cx, cy, rx, ry, color, alpha = 1) {
  for (let y = Math.floor(cy - ry - 2); y <= Math.ceil(cy + ry + 2); y++) {
    for (let x = Math.floor(cx - rx - 2); x <= Math.ceil(cx + rx + 2); x++) {
      const d = Math.sqrt(((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2);
      const aa = Math.max(0, Math.min(1, (1 - d) * Math.min(rx, ry) + 0.5));
      if (aa > 0) blend(x, y, color[0], color[1], color[2], alpha * aa);
    }
  }
}
function box(x0, y0, x1, y1, r, color, alpha = 1) {
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const rx = Math.min(x - x0, x1 - 1 - x, r);
      const ry = Math.min(y - y0, y1 - 1 - y, r);
      let aa = 1;
      if (rx < r && ry < r) {
        const dx = r - rx,
          dy = r - ry;
        aa = Math.max(0, Math.min(1, r + 0.5 - Math.hypot(dx, dy)));
      }
      if (aa > 0) blend(x, y, color[0], color[1], color[2], alpha * aa);
    }
}

// Back hair
ellipse(256, 190, 112, 140, [36, 25, 46, 255].slice(0, 3));
box(150, 180, 190, 350, 20, [43, 31, 52]);
box(322, 180, 362, 350, 20, [43, 31, 52]);
// Cloak / body gradient
for (let y = 280; y < 492; y++)
  for (let x = 160; x < 352; x++) {
    const rx = Math.min(x - 160, 351 - x, 52);
    const ry = Math.min(y - 280, 491 - y, 52);
    let aa = 1;
    if (rx < 52 && ry < 52) aa = Math.max(0, Math.min(1, 52.5 - Math.hypot(52 - rx, 52 - ry)));
    const t = Math.max(0, Math.min(1, (x - 160) / 192 + (y - 280) / 420));
    const r = Math.round(255 + (194 - 255) * t);
    const g = Math.round(138 + (58 - 138) * t);
    const b = Math.round(76 + (82 - 76) * t);
    if (aa > 0) blend(x, y, r, g, b, aa);
  }
// Scarf
box(172, 270, 340, 306, 16, [46, 61, 99]);
box(300, 286, 326, 392, 10, [46, 61, 99]);
// Face
ellipse(256, 186, 62, 70, [244, 201, 168]);
// Fringe
ellipse(256, 130, 74, 34, [43, 31, 52]);
// Eyes
ellipse(232, 190, 7, 9, [42, 28, 34]);
ellipse(280, 190, 7, 9, [42, 28, 34]);
// Horns
for (let y = 52; y < 130; y++) {
  const t = (y - 52) / 78;
  const half = 4 + t * 14;
  for (let x = 0; x < 28; x++) {
    const px = Math.round(196 - x * 0.45 + (1 - t) * 10);
    blend(px, y, 230, 192, 122, 1);
    blend(Math.round(316 + x * 0.45 - (1 - t) * 10), y, 230, 192, 122, 1);
  }
  void half;
}
// Thin antialiased hair strands (semi-transparent)
for (let s = 0; s < 16; s++) {
  for (let t = 0; t < 150; t++) {
    const x = Math.round(150 + s * 2 + Math.sin(t * 0.05 + s) * 8 - t * 0.12);
    const y = 190 + t;
    blend(x, y, 70, 48, 86, 0.55);
  }
}
// soft translucent glow
for (let y = 360; y < 470; y++)
  for (let x = 60; x < 150; x++) {
    const d = Math.hypot(x - 120, y - 420);
    if (d < 38) blend(x, y, 255, 170, 120, Math.max(0, 0.35 * (1 - d / 38)));
  }

writeFileSync(join(outDir, 'synthetic-character.png'), encodePngDeflated(rgba, W, H));

// 1024x1024 variant (2x nearest-neighbour) so Tiefling's default 1024 input
// size is exercised without its 512 source clamp; used for parity tests.
{
  const W2 = 1024;
  const H2 = 1024;
  const up = new Uint8Array(W2 * H2 * 4);
  for (let y = 0; y < H2; y++) {
    for (let x = 0; x < W2; x++) {
      const sx = Math.floor(x / 2);
      const sy = Math.floor(y / 2);
      up.set(rgba.subarray((sy * W + sx) * 4, (sy * W + sx) * 4 + 4), (y * W2 + x) * 4);
    }
  }
  writeFileSync(join(outDir, 'synthetic-character-1024.png'), encodePngDeflated(up, W2, H2));
}

// Depth map: 0 far background, bright character, nearest scarf/eyes/horns.
const depth = new Uint8Array(W * H).fill(24);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (rgba[i * 4 + 3] > 24) {
      let d = 120;
      if (Math.hypot((x - 256) / 100, (y - 370) / 120) < 1) d = 140;
      if (Math.hypot((x - 256) / 70, (y - 186) / 80) < 1) d = 200;
      if (Math.hypot((x - 232) / 16, (y - 190) / 20) < 1 || Math.hypot((x - 280) / 16, (y - 190) / 20) < 1) d = 252;
      if (y >= 268 && y <= 308 && x >= 170 && x <= 342) d = 238;
      if (y < 134 && (x < 200 || x > 312)) d = 226;
      depth[i] = d;
    }
  }
writeFileSync(join(outDir, 'synthetic-depth.png'), encodePngDeflated(grayToRgba(depth), W, H));
{
  // 1024x1024 depth fixture to pair with synthetic-character-1024.png.
  const W2 = 1024;
  const H2 = 1024;
  const gray2 = new Uint8Array(W2 * H2 * 4);
  for (let y = 0; y < H2; y++) {
    for (let x = 0; x < W2; x++) {
      const v = depth[Math.floor(y / 2) * W + Math.floor(x / 2)];
      const o = (y * W2 + x) * 4;
      gray2[o] = v;
      gray2[o + 1] = v;
      gray2[o + 2] = v;
      gray2[o + 3] = 255;
    }
  }
  writeFileSync(join(outDir, 'synthetic-depth-1024.png'), encodePngDeflated(gray2, W2, H2));
}
writeFileSync(join(outDir, 'flat-depth.png'), encodePngDeflated(grayToRgba(new Uint8Array(W * H).fill(128)), W, H));
writeFileSync(join(outDir, 'ramp-depth.png'), encodePngDeflated(grayToRgba(rampDepth()), W, H));
writeFileSync(join(outDir, 'turbo-depth.png'), encodePngDeflated(turboRgba(depth), W, H));

function grayToRgba(d) {
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    out[i * 4] = d[i];
    out[i * 4 + 1] = d[i];
    out[i * 4 + 2] = d[i];
    out[i * 4 + 3] = 255;
  }
  return out;
}
function rampDepth() {
  const d = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[y * W + x] = Math.round(((x + y) / (W + H - 2)) * 255);
  return d;
}
function turboChannel(x) {
  const kRed = [0.13572138, 4.6153926, -42.66032258, 132.13108234, -152.94239396, 59.28637943];
  const kGreen = [0.09140261, 2.19418839, 4.84296658, -14.18503333, 4.27729857, 2.82956604];
  const kBlue = [0.1066733, 12.64194608, -60.58204836, 110.36276771, -89.90310912, 27.34824973];
  const t = Math.max(0, Math.min(1, x));
  const evalK = (k) => k.reduce((a, c, i) => a + c * t ** i, 0);
  return [Math.round(evalK(kRed) * 255), Math.round(evalK(kGreen) * 255), Math.round(evalK(kBlue) * 255)];
}
function turboRgba(d) {
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const [r, g, b] = turboChannel(d[i] / 255);
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  }
  return out;
}
console.log('Fixtures written to', outDir);
