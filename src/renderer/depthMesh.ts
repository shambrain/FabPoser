// Adapted from Tiefling (https://github.com/combatwombat/tiefling, MIT,
// Copyright (c) 2024 Robert Gerlach), revision
// 90095524e6f7b7b806e67a7379054c66d1b64a44, site/public/js/tiefling/tiefling.js
// (createGeometry). Rewritten: typed-array dense grid (no nested arrays or
// per-vertex objects), checked bounds, circular smoothing in linear buffers,
// deterministic winding and explicit UV/depth conventions.

export const MAX_MESH_VERTICES = 1_100_000;

export const RENDER_QUALITY_RESOLUTION = {
  low: 256,
  medium: 512,
  high: 1024,
} as const;

export type RenderQuality = keyof typeof RENDER_QUALITY_RESOLUTION;

export interface DepthMeshParams {
  /** Scalar depth map: 0 = far, 255 = near. */
  depth: Uint8Array;
  depthWidth: number;
  depthHeight: number;
  /** Maximum grid vertices along the longer side. Bounded by depth dimensions and MAX_MESH_VERTICES. */
  meshResolution: number;
  /** Scene depth multiplier (upstream meshDepth, default 1). */
  meshDepth?: number;
  /** Tiefling-compat: run the upstream high-gradient 2-pass vertex smoothing. */
  tieflingSmoothing?: boolean;
}

export interface DepthMeshData {
  positions: Float32Array;
  uvs: Float32Array;
  depths: Float32Array;
  indices: Uint32Array;
  gridWidth: number;
  gridHeight: number;
  vertexCount: number;
  triangleCount: number;
  /** width / height of the depth/image aspect. */
  aspect: number;
  meshDepth: number;
}

/**
 * Choose the grid resolution: keep native depth-map resolution unless it
 * exceeds maxResolution; always at least 2×2 for a valid triangle mesh.
 */
export function computeGridSize(depthWidth: number, depthHeight: number, maxResolution: number): { gridWidth: number; gridHeight: number } {
  if (!Number.isInteger(depthWidth) || !Number.isInteger(depthHeight) || depthWidth < 1 || depthHeight < 1) {
    throw new RangeError('Depth map dimensions must be positive integers');
  }
  const res = Math.max(2, Math.floor(maxResolution));
  let gridWidth: number;
  let gridHeight: number;
  if (Math.max(depthWidth, depthHeight) <= res) {
    gridWidth = depthWidth;
    gridHeight = depthHeight;
  } else {
    const scale = res / Math.max(depthWidth, depthHeight);
    gridWidth = Math.max(2, Math.round(depthWidth * scale));
    gridHeight = Math.max(2, Math.round(depthHeight * scale));
  }
  // Bound memory/vertex count.
  while (gridWidth * gridHeight > MAX_MESH_VERTICES) {
    gridWidth = Math.max(2, gridWidth - 1);
    gridHeight = Math.max(2, gridHeight - 1);
  }
  if (gridWidth < 2) gridWidth = 2;
  if (gridHeight < 2) gridHeight = 2;
  return { gridWidth, gridHeight };
}

/**
 * Build a dense, textured surface description shared by both renderers.
 *
 * Conventions:
 *  - Vertex grid row 0 is the TOP of the image (v = 1); the last row is the
 *    bottom (v = 0). Column 0 is the left (u = 0).
 *  - Plane spans x ∈ [-aspect/2, aspect/2], y ∈ [-0.5, 0.5] so the surface
 *    always fits a unit square; uvs are standard three.js PlaneGeometry UVs.
 *  - Per-vertex `depths[i] = depth/255` (0 far .. 1 near), saved as the
 *    `depth` attribute used by the Tiefling shader.
 *  - z = depth * meshDepth; XY are foreshortened toward the center by
 *    (4 - z) / 4, matching the upstream plane construction so deeper (near)
 *    vertices appear slightly larger.
 *  - Triangle winding is counter-clockwise when viewed from +Z.
 */
export function buildDepthMesh(params: DepthMeshParams): DepthMeshData {
  const { depth, depthWidth, depthHeight } = params;
  if (!Number.isInteger(depthWidth) || !Number.isInteger(depthHeight) || depthWidth < 1 || depthHeight < 1) {
    throw new RangeError('Depth map dimensions must be positive integers');
  }
  if (depth.length !== depthWidth * depthHeight) {
    throw new RangeError(`Depth buffer mismatch: expected ${depthWidth * depthHeight}, got ${depth.length}`);
  }
  const meshDepth = Number.isFinite(params.meshDepth) && (params.meshDepth as number) > 0 ? (params.meshDepth as number) : 1;
  const { gridWidth, gridHeight } = computeGridSize(depthWidth, depthHeight, params.meshResolution || 256);
  const vertexCount = gridWidth * gridHeight;
  if (vertexCount > MAX_MESH_VERTICES) throw new RangeError('Mesh vertex budget exceeded');
  const aspect = depthWidth / depthHeight;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const depths = new Float32Array(vertexCount);
  const resolutionX = gridWidth - 1;
  const resolutionY = gridHeight - 1;
  const maxX = Math.max(0, depthWidth - 1);
  const maxY = Math.max(0, depthHeight - 1);

  for (let row = 0; row < gridHeight; row++) {
    const v = 1 - row / resolutionY;
    const py = Math.min(maxY, Math.max(0, Math.round((1 - v) * maxY)));
    for (let col = 0; col < gridWidth; col++) {
      const u = col / resolutionX;
      const px = Math.min(maxX, Math.max(0, Math.round(u * maxX)));
      const idx = row * gridWidth + col;
      const d = depth[py * depthWidth + px] / 255;
      const z = d * meshDepth;
      const scaleFactor = (4 - z) / 4;
      positions[idx * 3] = (u - 0.5) * aspect * scaleFactor;
      positions[idx * 3 + 1] = (v - 0.5) * scaleFactor;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
      depths[idx] = d;
    }
  }

  if (params.tieflingSmoothing) {
    smoothTieflingHighGradients(positions, depths, gridWidth, gridHeight);
  }

  const quadCount = resolutionX * resolutionY;
  const indices = new Uint32Array(quadCount * 6);
  let k = 0;
  for (let row = 0; row < resolutionY; row++) {
    for (let col = 0; col < resolutionX; col++) {
      const a = row * gridWidth + col;
      const b = a + 1;
      const c = a + gridWidth;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }
  return {
    positions,
    uvs,
    depths,
    indices,
    gridWidth,
    gridHeight,
    vertexCount,
    triangleCount: quadCount * 2,
    aspect,
    meshDepth,
  };
}

/**
 * Upstream Tiefling smoothing pass (createGeometry): compute depth gradient
 * magnitude per vertex from the sampled depth grid; for vertices with
 * magnitude > 0.08 average XYZ with their 3x3 neighborhood, twice, in place.
 * Implemented with flat typed arrays and identical row-major traversal.
 */
function smoothTieflingHighGradients(positions: Float32Array, depths: Float32Array, gridWidth: number, gridHeight: number): void {
  const n = gridWidth * gridHeight;
  const mag = new Float32Array(n);
  for (let y = 0; y < gridHeight; y++) {
    for (let x = 0; x < gridWidth; x++) {
      const i = y * gridWidth + x;
      const left = depths[y * gridWidth + (x > 0 ? x - 1 : x)];
      const right = depths[y * gridWidth + (x < gridWidth - 1 ? x + 1 : x)];
      const up = depths[(y > 0 ? y - 1 : y) * gridWidth + x];
      const down = depths[(y < gridHeight - 1 ? y + 1 : y) * gridWidth + x];
      const dx = right - left;
      const dy = down - up;
      mag[i] = Math.sqrt(dx * dx + dy * dy);
    }
  }
  for (let iter = 0; iter < 2; iter++) {
    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const i = y * gridWidth + x;
        if (mag[i] <= 0.08) continue;
        let ax = 0;
        let ay = 0;
        let az = 0;
        let count = 0;
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(gridWidth - 1, x + 1);
        const y0 = Math.max(0, y - 1);
        const y1 = Math.min(gridHeight - 1, y + 1);
        for (let yy = y0; yy <= y1; yy++) {
          for (let xx = x0; xx <= x1; xx++) {
            const j = (yy * gridWidth + xx) * 3;
            ax += positions[j];
            ay += positions[j + 1];
            az += positions[j + 2];
            count++;
          }
        }
        if (count > 0) {
          positions[i * 3] = ax / count;
          positions[i * 3 + 1] = ay / count;
          positions[i * 3 + 2] = az / count;
        }
      }
    }
  }
}
