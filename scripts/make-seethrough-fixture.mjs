// Generates a small synthetic, source-aligned normalized See-through package
// for protocol/importer UI tests. This is a fixture generator, NOT model
// inference and NOT private artwork. Real workers emit the same manifest
// contract from actual upstream output.
import { deflateSync } from 'node:zlib';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function png(width, height, colorType, rawRows) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rawRows)), chunk('IEND', Buffer.alloc(0))]);
}
function encodeRgba(rgba, width, height) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * stride + 1);
  }
  return png(width, height, 6, raw);
}
function encodeGray(values, width, height) {
  const stride = width + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    Buffer.from(values.buffer, values.byteOffset + y * width, width).copy(raw, y * stride + 1);
  }
  return png(width, height, 0, raw);
}

function shapeLayer(size, paint, depthAt) {
  const rgba = new Uint8Array(size * size * 4);
  const depth = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      depth[i] = Math.max(0, Math.min(255, Math.round(depthAt(x, y))));
      const rgbaColor = paint(x, y, size);
      if (rgbaColor) {
        rgba[i * 4] = rgbaColor[0];
        rgba[i * 4 + 1] = rgbaColor[1];
        rgba[i * 4 + 2] = rgbaColor[2];
        rgba[i * 4 + 3] = rgbaColor[3];
      }
    }
  }
  return { rgba, depth };
}

function ellipse(cx, cy, rx, ry, color, alpha = 255, cut = null) {
  return (x, y, size) => {
    const dx = (x - cx * size) / (rx * size);
    const dy = (y - cy * size) / (ry * size);
    if (dx * dx + dy * dy > 1) return null;
    if (cut && cut(x, y, size)) return null;
    return [color[0], color[1], color[2], alpha];
  };
}

export function writeSeeThroughPackage(dir, options) {
  const { width = 512, height = 512, sourceSha256, jobId = 'fixture-job-001' } = options;
  if (width !== height) throw new Error('Synthetic package fixture expects a square source.');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'layers'), { recursive: true });
  const size = width;
  const layers = [
    {
      tag: 'back hair',
      displayName: 'Back Hair',
      order: 0,
      paint: ellipse(0.5, 0.48, 0.3, 0.36, [58, 30, 72]),
      depth: (x, y) => 70 + (y / size) * 30,
    },
    {
      tag: 'face',
      displayName: 'Face',
      order: 1,
      paint: ellipse(0.5, 0.47, 0.19, 0.22, [241, 208, 176]),
      depth: (x, y) => 150 + (y / size) * 35,
    },
    {
      tag: 'topwear',
      displayName: 'Topwear',
      order: 2,
      paint: (x, y, s) =>
        y > s * 0.62 && Math.abs(x - s * 0.5) < s * 0.19 * Math.min(1, (y - s * 0.62) / (s * 0.12) + 0.35) ? [46, 74, 125, 255] : null,
      depth: (x, y) => 130 + (y / size) * 40,
    },
    {
      tag: 'front hair',
      displayName: 'Front Hair',
      order: 3,
      paint: ellipse(0.5, 0.3, 0.265, 0.19, [75, 42, 86], 245, (x, y, s) => y > s * 0.34 && Math.abs(x - s * 0.5) < s * 0.09),
      depth: (x, y) => 205 + (y / size) * 30,
    },
  ];
  const manifestLayers = [];
  for (const [i, layer] of layers.entries()) {
    const slug = layer.tag.replace(/[^a-z0-9]+/g, '-');
    const { rgba, depth } = shapeLayer(size, layer.paint, layer.depth);
    const rgbaName = `layers/${String(i).padStart(2, '0')}-${slug}.png`;
    const depthName = `layers/${String(i).padStart(2, '0')}-${slug}-depth.png`;
    writeFileSync(join(dir, rgbaName), encodeRgba(rgba, size, size));
    writeFileSync(join(dir, depthName), encodeGray(depth, size, size));
    manifestLayers.push({
      tag: layer.tag,
      displayName: layer.displayName,
      order: layer.order,
      rgba: rgbaName,
      depth: depthName,
    });
  }
  const manifest = {
    schemaVersion: 1,
    kind: 'fabposer-seethrough-package',
    source: { width, height, sha256: sourceSha256, filename: 'synthetic-character.png' },
    job: { id: jobId, createdAt: '2026-12-19T00:00:00.000Z' },
    upstream: {
      repository: 'https://github.com/shitagaki-lab/see-through',
      revision: 'fc4440db7c076518e313f378e28b1504e9886a95',
      backend: 'fixture-local-worker-contract-test',
      quantization: 'nf4',
      resolution: 1280,
      depthResolution: 768,
      steps: 30,
      seed: 42,
      modelRevisions: {
        layerdiff3d: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80',
        marigold: 'e53b344b5aa5beec7c141bd5601decaaff0898c9',
      },
    },
    frame: { width, height },
    alignment: {
      mode: 'source-aligned',
      sourceWidth: width,
      sourceHeight: height,
      inferenceCanvas: 1280,
      padX: 0,
      padY: 0,
      scale: width / 1280,
      note: 'synthetic fixture package; not model inference',
    },
    layers: manifestLayers,
    stats: { fixtureOnly: true, note: 'Synthetic UI/protocol fixture; not See-through model output.' },
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const hashes = {};
  for (const name of ['manifest.json', ...manifestLayers.flatMap((l) => [l.rgba, l.depth])]) {
    hashes[name] = createHash('sha256')
      .update(readFileSyncSafe(join(dir, name)))
      .digest('hex');
  }
  return { manifest, hashes };
}
import { readFileSync } from 'node:fs';
function readFileSyncSafe(p) {
  return readFileSync(p);
}
