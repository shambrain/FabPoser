// Technical export payload builders: depth PNG + JSON sidecar, GLB 2.5D scene.
import { encodePng, encodePngGray } from './png';
import type { DepthAsset, SourceAsset } from '../state/project';
import type { RawDepth } from './depth';
import type { ViewSnapshot } from '../renderer/viewSnapshot';
import { buildDepthMesh } from '../renderer/depthMesh';

export interface DepthExportPayload {
  bytes: Uint8Array;
  sidecar: Record<string, unknown>;
  filename: string;
  bitDepth: 8 | 16;
  note: string;
}

/** Build a depth PNG (16-bit only when true float depth exists) + JSON sidecar metadata. */
export function buildDepthExport(options: {
  source: SourceAsset;
  depthRaw: DepthAsset;
  expanded: RawDepth | null;
  depthSource: 'raw' | 'expanded';
  snapshot: ViewSnapshot | null;
}): DepthExportPayload {
  const { source, depthRaw, expanded, depthSource, snapshot } = options;
  const width = depthRaw.width;
  const height = depthRaw.height;
  let bytes: Uint8Array;
  let bitDepth: 8 | 16;
  let note: string;
  let dataKind: string;
  if (depthSource === 'raw' && depthRaw.rawFloat && depthRaw.rawFloat.length === width * height) {
    // Genuine 16-bit depth derived from the float model output (0..1 normalized).
    const vals = new Uint16Array(width * height);
    for (let i = 0; i < vals.length; i++) {
      const v = Number.isFinite(depthRaw.rawFloat[i]) ? Math.max(0, Math.min(1, depthRaw.rawFloat[i])) : 0.5;
      vals[i] = Math.round(v * 65535);
    }
    bytes = encodePngGray(vals, width, height, 16);
    bitDepth = 16;
    dataKind = 'raw float model depth normalized min/max to 0..1, encoded as 16-bit';
    note = 'True 16-bit grayscale derived from retained float32 model output (not upsampled 8-bit).';
  } else {
    const data = depthSource === 'expanded' && expanded ? expanded.data : depthRaw.data;
    bytes = encodePngGray(data, width, height, 8);
    bitDepth = 8;
    dataKind = depthSource === 'expanded' ? 'derived expanded 8-bit render map' : 'raw 8-bit depth';
    note =
      depthSource === 'expanded'
        ? 'Expanded render map is an 8-bit derived asset; not labelled as 16-bit.'
        : 'Source depth is 8-bit (custom import or no float output); exported as true 8-bit grayscale.';
  }
  const channel = depthSource === 'raw' ? 'raw' : 'expanded';
  const filename = `${source.name.replace(/\.[^.]+$/, '') || 'fabposer'}_depth_${channel}_${bitDepth}bit.png`;
  const sidecar: Record<string, unknown> = {
    format: 'fabposer-depth-sidecar',
    version: 1,
    generator: 'FabPoser 0.3.0',
    exportedAt: new Date().toISOString(),
    source: { name: source.name, sha256: source.sha256, width: source.width, height: source.height },
    depth: {
      file: filename,
      channel,
      bitDepth,
      width,
      height,
      convention: 'bright = near; 0 = far, max = near',
      normalization: dataKind,
      note,
      metadata: depthRaw.metadata,
    },
    camera: snapshot,
  };
  return { bytes, sidecar, filename, bitDepth, note };
}

function pad4(n: number): number {
  return (4 - (n % 4)) % 4;
}

/**
 * Build a self-contained GLB (glTF 2.0 binary) of the 2.5D depth surface with
 * the source image embedded as a PNG texture. Deterministic for identical input.
 */
export function buildGlb2_5D(source: SourceAsset, depth: RawDepth, maxResolution = 192): Uint8Array {
  const mesh = buildDepthMesh({
    depth: depth.data,
    depthWidth: depth.width,
    depthHeight: depth.height,
    meshResolution: maxResolution,
    meshDepth: 1,
  });
  const vertexCount = mesh.vertexCount;
  const normals = new Float32Array(vertexCount * 3);
  // Approximate smooth vertex normals from cross products of grid neighbours.
  const gw = mesh.gridWidth;
  const gh = mesh.gridHeight;
  const p = mesh.positions;
  for (let row = 0; row < gh; row++) {
    for (let col = 0; col < gw; col++) {
      const i = row * gw + col;
      const l = col > 0 ? i - 1 : i;
      const r = col < gw - 1 ? i + 1 : i;
      const u = row > 0 ? i - gw : i;
      const d = row < gh - 1 ? i + gw : i;
      const ax = p[r * 3] - p[l * 3],
        ay = p[r * 3 + 1] - p[l * 3 + 1],
        az = p[r * 3 + 2] - p[l * 3 + 2];
      const bx = p[d * 3] - p[u * 3],
        by = p[d * 3 + 1] - p[u * 3 + 1],
        bz = p[d * 3 + 2] - p[u * 3 + 2];
      let nx = ay * bz - az * by;
      let ny = az * bx - ax * bz;
      let nz = ax * by - ay * bx;
      // glTF is right-handed with CCW front faces; our grid rows run top→down,
      // so the computed cross product points −Z and must be negated to +Z.
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      normals[i * 3] = -nx;
      normals[i * 3 + 1] = -ny;
      normals[i * 3 + 2] = -nz;
    }
  }
  const texturePng = encodePng(source.rgba, source.width, source.height);
  // glTF UV origin is top-left (v down); Three-style mesh UVs have v=1 at the
  // top. Flip v so the embedded PNG is not displayed upside down.
  const gltfUvs = new Float32Array(mesh.uvs.length);
  for (let i = 0; i < mesh.uvs.length; i += 2) {
    gltfUvs[i] = mesh.uvs[i];
    gltfUvs[i + 1] = 1 - mesh.uvs[i + 1];
  }
  const chunks: { data: Uint8Array; target?: number }[] = [];
  let offset = 0;
  const addChunk = (data: Uint8Array, target?: number) => {
    const pad = pad4(data.length);
    const view = { buffer: 0, byteOffset: offset, byteLength: data.length, ...(target ? { target } : {}) };
    chunks.push({ data, target });
    offset += data.length + pad;
    return view;
  };
  const posView = addChunk(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), 34962);
  const normView = addChunk(new Uint8Array(normals.buffer, normals.byteOffset, normals.byteLength), 34962);
  const uvView = addChunk(new Uint8Array(gltfUvs.buffer, gltfUvs.byteOffset, gltfUvs.byteLength), 34962);
  const idxView = addChunk(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength), 34963);
  const imgView = addChunk(texturePng);

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount; i++) {
    for (let c = 0; c < 3; c++) {
      const v = p[i * 3 + c];
      if (v < min[c]) min[c] = v;
      if (v > max[c]) max[c] = v;
    }
  }
  const gltf = {
    asset: { version: '2.0', generator: 'FabPoser 0.3.0 2.5D exporter' },
    scene: 0,
    scenes: [{ nodes: [0], name: 'FabPoser 2.5D scene' }],
    nodes: [
      {
        name: 'DepthSurface',
        mesh: 0,
      },
    ],
    meshes: [
      {
        name: 'FabPoserDepthMesh',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    materials: [
      {
        name: 'FabPoserSourceMaterial',
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          roughnessFactor: 1,
        },
        alphaMode: 'BLEND',
        doubleSided: true,
      },
    ],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 4, mimeType: 'image/png', name: source.name }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertexCount, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vertexCount, type: 'VEC2' },
      { bufferView: 3, componentType: 5125, count: mesh.indices.length, type: 'SCALAR' },
    ],
    bufferViews: [posView, normView, uvView, idxView, imgView],
    buffers: [{ byteLength: offset }],
  };
  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = pad4(jsonRaw.length);
  const jsonLen = jsonRaw.length + jsonPad;
  const binLen = offset + pad4(offset);
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // JSON
  out.set(jsonRaw, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + jsonRaw.length + i] = 0x20;
  let p2 = 20 + jsonLen;
  dv.setUint32(p2, binLen, true);
  dv.setUint32(p2 + 4, 0x004e4942, true); // BIN
  p2 += 8;
  for (const c of chunks) {
    out.set(c.data, p2);
    p2 += c.data.length + pad4(c.data.length);
  }
  return out;
}
