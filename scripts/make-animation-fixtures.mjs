// Generates deterministic, self-authored public synthetic animation fixtures:
//   tests/fixtures/generated/animation/{synthetic-humanoid, synthetic-aircraft, synthetic-creature}.png
// These are original geometric test shapes (no third-party art) aligned to the
// humanoid, mechanical/aircraft and creature rig templates for rendered tests.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'fixtures', 'generated', 'animation');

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
function encodePng(rgba, w, h) {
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

class Canvas {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.rgba = new Uint8Array(w * h * 4);
  }
  blend(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const o = (Math.floor(y) * this.w + Math.floor(x)) * 4;
    const d = this.rgba;
    const da = d[o + 3] / 255;
    const outA = a + da * (1 - a);
    if (outA <= 0) return;
    d[o] = Math.round((r * a + d[o] * da * (1 - a)) / outA);
    d[o + 1] = Math.round((g * a + d[o + 1] * da * (1 - a)) / outA);
    d[o + 2] = Math.round((b * a + d[o + 2] * da * (1 - a)) / outA);
    d[o + 3] = Math.round(outA * 255);
  }
  ellipse(cx, cy, rx, ry, color, alpha = 1) {
    const x0 = Math.max(0, Math.floor(cx - rx - 2));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rx + 2));
    const y0 = Math.max(0, Math.floor(cy - ry - 2));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + ry + 2));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry);
        const aa = Math.max(0, Math.min(1, (1 - d) * Math.min(rx, ry) + 0.5));
        if (aa > 0) this.blend(x, y, color[0], color[1], color[2], alpha * aa);
      }
    }
  }
  capsule(x0, y0, x1, y1, radius, color, alpha = 1) {
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 2));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1) + radius + 2));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 2));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1) + radius + 2));
    const vx = x1 - x0;
    const vy = y1 - y0;
    const len2 = vx * vx + vy * vy;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((x + 0.5 - x0) * vx + (y + 0.5 - y0) * vy) / len2)) : 0;
        const d = Math.hypot(x + 0.5 - (x0 + vx * t), y + 0.5 - (y0 + vy * t));
        const aa = Math.max(0, Math.min(1, radius + 0.5 - d));
        if (aa > 0) this.blend(x, y, color[0], color[1], color[2], alpha * aa);
      }
    }
  }
  rect(x0, y0, x1, y1, color, alpha = 1) {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(this.h, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(this.w, Math.ceil(x1)); x++) {
        this.blend(x, y, color[0], color[1], color[2], alpha);
      }
    }
  }
}

function makeHumanoid(w = 512, h = 512) {
  const c = new Canvas(w, h);
  const bx = 26;
  const by = 22;
  const bw = 460;
  const bh = 468;
  const p = (nx, ny) => [bx + nx * bw, by + ny * bh];
  const skin = [244, 202, 168];
  const suit = [54, 96, 150];
  const suitLight = [92, 148, 196];
  const leftArm = [236, 106, 104];
  const rightArm = [242, 174, 82];
  const leftLeg = [74, 110, 160];
  const rightLeg = [136, 86, 170];
  const outline = [28, 34, 46];
  // legs (overlap hips to remain one connected character)
  c.capsule(...p(0.5, 0.58), ...p(0.44, 0.6), 32, outline);
  c.capsule(...p(0.44, 0.6), ...p(0.43, 0.74), 25, leftLeg);
  c.capsule(...p(0.43, 0.74), ...p(0.42, 0.88), 21, leftLeg);
  c.capsule(...p(0.42, 0.88), ...p(0.43, 0.9), 24, [42, 44, 58]);
  c.capsule(...p(0.56, 0.6), ...p(0.57, 0.74), 25, rightLeg);
  c.capsule(...p(0.57, 0.74), ...p(0.58, 0.88), 21, rightLeg);
  c.capsule(...p(0.58, 0.88), ...p(0.57, 0.9), 24, [42, 44, 58]);
  // torso / hips
  c.capsule(...p(0.5, 0.58), ...p(0.5, 0.4), 56, outline);
  c.capsule(...p(0.5, 0.58), ...p(0.5, 0.4), 51, suit);
  c.capsule(...p(0.5, 0.48), ...p(0.5, 0.4), 38, suitLight, 0.75);
  c.ellipse(...p(0.5, 0.34), 16, 16, [230, 232, 240]);
  // arms (shoulder -> upper -> lower -> hand)
  c.capsule(...p(0.38, 0.39), ...p(0.34, 0.41), 21, outline);
  c.capsule(...p(0.38, 0.39), ...p(0.34, 0.41), 17, leftArm);
  c.capsule(...p(0.34, 0.41), ...p(0.28, 0.51), 16, leftArm);
  c.capsule(...p(0.28, 0.51), ...p(0.24, 0.6), 15, leftArm);
  c.ellipse(...p(0.24, 0.6), 17, 17, skin);
  c.capsule(...p(0.62, 0.39), ...p(0.66, 0.41), 21, outline);
  c.capsule(...p(0.62, 0.39), ...p(0.66, 0.41), 17, rightArm);
  c.capsule(...p(0.66, 0.41), ...p(0.72, 0.51), 16, rightArm);
  c.capsule(...p(0.72, 0.51), ...p(0.76, 0.6), 15, rightArm);
  c.ellipse(...p(0.76, 0.6), 17, 17, skin);
  // neck + head + face
  c.capsule(...p(0.5, 0.43), ...p(0.5, 0.32), 17, outline);
  c.capsule(...p(0.5, 0.43), ...p(0.5, 0.32), 14, skin);
  c.ellipse(...p(0.5, 0.27), 52, 56, outline);
  c.ellipse(...p(0.5, 0.27), 47, 51, skin);
  c.ellipse(...p(0.5, 0.2), 48, 27, [58, 40, 66]);
  c.ellipse(...p(0.47, 0.28), 6, 8, [30, 30, 40]);
  c.ellipse(...p(0.53, 0.28), 6, 8, [30, 30, 40]);
  c.capsule(...p(0.48, 0.33), ...p(0.52, 0.33), 3, [160, 72, 72]);
  return { bytes: encodePng(c.rgba, w, h), width: w, height: h };
}

function makeAircraft(w = 512, h = 384) {
  const c = new Canvas(w, h);
  const bx = 30;
  const by = 28;
  const bw = 452;
  const bh = 328;
  const p = (nx, ny) => [bx + nx * bw, by + ny * bh];
  const metal = [168, 182, 198];
  const metalDark = [86, 104, 126];
  const wing = [206, 116, 72];
  const wingDark = [152, 78, 48];
  const glass = [88, 184, 224];
  const accent = [244, 206, 96];
  const outline = [26, 32, 44];
  // wings behind body
  c.capsule(...p(0.5, 0.47), ...p(0.24, 0.42), 30, outline);
  c.capsule(...p(0.5, 0.47), ...p(0.24, 0.42), 25, wing);
  c.capsule(...p(0.42, 0.45), ...p(0.25, 0.42), 13, wingDark);
  c.capsule(...p(0.5, 0.55), ...p(0.24, 0.58), 30, outline);
  c.capsule(...p(0.5, 0.55), ...p(0.24, 0.58), 25, wing);
  c.capsule(...p(0.42, 0.57), ...p(0.25, 0.58), 13, wingDark);
  // tailplane/elevator/rudder
  c.capsule(...p(0.24, 0.5), ...p(0.11, 0.5), 20, outline);
  c.capsule(...p(0.24, 0.5), ...p(0.11, 0.5), 16, metal);
  c.capsule(...p(0.16, 0.5), ...p(0.11, 0.5), 34, outline);
  c.capsule(...p(0.16, 0.5), ...p(0.11, 0.5), 29, accent);
  // wheels
  c.ellipse(...p(0.48, 0.7), 17, 17, outline);
  c.ellipse(...p(0.48, 0.7), 11, 11, [50, 54, 64]);
  c.ellipse(...p(0.52, 0.7), 17, 17, outline);
  c.ellipse(...p(0.52, 0.7), 11, 11, [50, 54, 64]);
  c.capsule(...p(0.48, 0.62), ...p(0.48, 0.7), 5, metalDark);
  c.capsule(...p(0.52, 0.62), ...p(0.52, 0.7), 5, metalDark);
  // fuselage
  c.ellipse(...p(0.52, 0.5), 158, 62, outline);
  c.ellipse(...p(0.52, 0.5), 151, 55, metal);
  c.ellipse(...p(0.55, 0.43), 112, 22, metalDark, 0.75);
  // nose / engine
  c.ellipse(...p(0.72, 0.5), 48, 39, outline);
  c.ellipse(...p(0.72, 0.5), 42, 33, metalDark);
  c.ellipse(...p(0.74, 0.52), 26, 22, [58, 66, 80]);
  // propeller blades centered at template propeller origin/rotation
  c.capsule(...p(0.8, 0.5), ...p(0.8, 0.31), 8, accent);
  c.capsule(...p(0.8, 0.5), ...p(0.8, 0.69), 8, accent);
  c.ellipse(...p(0.8, 0.5), 12, 12, outline);
  // cockpit glass + door panels
  c.ellipse(...p(0.56, 0.45), 36, 20, glass);
  c.ellipse(...p(0.44, 0.45), 25, 17, glass, 0.8);
  c.capsule(...p(0.46, 0.4), ...p(0.42, 0.36), 6, accent);
  c.capsule(...p(0.54, 0.6), ...p(0.58, 0.64), 6, accent);
  return { bytes: encodePng(c.rgba, w, h), width: w, height: h };
}

function makeCreature(w = 512, h = 512) {
  const c = new Canvas(w, h);
  const bx = 28;
  const by = 32;
  const bw = 456;
  const bh = 448;
  const p = (nx, ny) => [bx + nx * bw, by + ny * bh];
  const body = [86, 168, 104];
  const bodyLight = [144, 206, 128];
  const belly = [232, 220, 152];
  const tail = [64, 142, 166];
  const tailTip = [70, 190, 176];
  const wing = [188, 114, 214];
  const limb = [58, 108, 82];
  const outline = [24, 38, 34];
  // wings behind body
  c.capsule(...p(0.48, 0.4), ...p(0.27, 0.25), 30, outline);
  c.capsule(...p(0.48, 0.4), ...p(0.27, 0.25), 25, wing);
  c.capsule(...p(0.52, 0.42), ...p(0.27, 0.36), 18, wing);
  c.capsule(...p(0.52, 0.42), ...p(0.3, 0.42), 30, outline);
  c.capsule(...p(0.52, 0.42), ...p(0.3, 0.42), 24, [158, 92, 190]);
  // limbs
  c.capsule(...p(0.4, 0.65), ...p(0.34, 0.82), 23, outline);
  c.capsule(...p(0.4, 0.65), ...p(0.34, 0.82), 17, limb);
  c.capsule(...p(0.55, 0.7), ...p(0.5, 0.87), 23, outline);
  c.capsule(...p(0.55, 0.7), ...p(0.5, 0.87), 17, limb);
  c.capsule(...p(0.62, 0.64), ...p(0.66, 0.82), 22, outline);
  c.capsule(...p(0.62, 0.64), ...p(0.66, 0.82), 16, limb);
  c.capsule(...p(0.68, 0.7), ...p(0.76, 0.82), 21, outline);
  c.capsule(...p(0.68, 0.7), ...p(0.76, 0.82), 15, limb);
  // flexible tail from body to tail.tip, thicker at base
  c.capsule(...p(0.66, 0.56), ...p(0.72, 0.55), 34, outline);
  c.capsule(...p(0.66, 0.56), ...p(0.72, 0.55), 28, tail);
  c.capsule(...p(0.72, 0.55), ...p(0.86, 0.5), 26, outline);
  c.capsule(...p(0.72, 0.55), ...p(0.86, 0.5), 21, tail);
  c.capsule(...p(0.86, 0.5), ...p(0.94, 0.4), 19, outline);
  c.capsule(...p(0.86, 0.5), ...p(0.94, 0.4), 15, tailTip);
  c.ellipse(...p(0.95, 0.38), 17, 15, tailTip);
  // flexible appendage upward from body
  c.capsule(...p(0.48, 0.48), ...p(0.52, 0.3), 20, outline);
  c.capsule(...p(0.48, 0.48), ...p(0.52, 0.3), 15, [112, 192, 168]);
  c.ellipse(...p(0.53, 0.27), 15, 18, [112, 192, 168]);
  // body
  c.ellipse(...p(0.5, 0.57), 112, 92, outline);
  c.ellipse(...p(0.5, 0.57), 104, 84, body);
  c.ellipse(...p(0.48, 0.63), 62, 48, belly, 0.9);
  c.ellipse(...p(0.42, 0.46), 30, 28, bodyLight, 0.55);
  // spine/head/jaw
  c.capsule(...p(0.5, 0.52), ...p(0.34, 0.43), 48, outline);
  c.capsule(...p(0.5, 0.52), ...p(0.34, 0.43), 41, body);
  c.ellipse(...p(0.3, 0.4), 57, 52, outline);
  c.ellipse(...p(0.3, 0.4), 51, 46, bodyLight);
  c.ellipse(...p(0.24, 0.45), 31, 17, outline);
  c.ellipse(...p(0.23, 0.44), 27, 13, [232, 166, 166]);
  c.ellipse(...p(0.24, 0.34), 8, 10, [28, 28, 38]);
  c.ellipse(...p(0.36, 0.36), 6, 7, [28, 28, 38]);
  c.ellipse(...p(0.28, 0.28), 14, 14, [242, 208, 120]);
  return { bytes: encodePng(c.rgba, w, h), width: w, height: h };
}

export function generateAnimationFixtures(dir = outDir) {
  mkdirSync(dir, { recursive: true });
  const fixtures = {
    humanoid: makeHumanoid(),
    aircraft: makeAircraft(),
    creature: makeCreature(),
  };
  const output = {};
  for (const [name, data] of Object.entries(fixtures)) {
    const filename = `synthetic-${name}.png`;
    writeFileSync(join(dir, filename), data.bytes);
    output[name] = { path: join(dir, filename), width: data.width, height: data.height, bytes: data.bytes.length };
  }
  return output;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = generateAnimationFixtures();
  for (const [name, info] of Object.entries(result)) {
    console.log(`fixture ${name}: ${info.width}x${info.height} ${info.bytes} bytes -> ${info.path}`);
  }
}
