// OpenRaster (.ora) layered export: ZIP (stored, no compression) containing
// mimetype, stack.xml, per-layer PNGs, mergedimage.png and Thumbnails/thumbnail.png.
import { encodePng } from './png';
import { composeScene } from './compositor';
import { groupOpacity, type LayerScene, type SceneGroup, type SceneLayer } from '../state/editing';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** Deterministic stored ZIP writer. */
export function buildZip(entries: ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const crc = crc32(entry.data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true); // flags
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, entry.data.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    localParts.push(local, entry.data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, entry.data.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);
    offset += local.length + entry.data.length;
  }
  const centralSize = centralParts.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);
  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of localParts) {
    out.set(part, p);
    p += part.length;
  }
  for (const part of centralParts) {
    out.set(part, p);
    p += part.length;
  }
  out.set(eocd, p);
  return out;
}

function xmlEscape(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderLayerRgba(layer: SceneLayer, sourceRgba: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  if (layer.sourceAssetId !== 'source' || layer.inferred) return out;
  const pixels = layer.kind === 'source' || layer.id === 'source' ? sourceRgba : (layer.derivedRgba ?? sourceRgba);
  if (pixels.length !== width * height * 4) return out;
  const { x: tx, y: ty, rotation, scale } = layer.transform;
  const identity = tx === 0 && ty === 0 && rotation === 0 && scale === 1;
  if (identity) {
    for (let i = 0; i < width * height; i++) {
      const lm = layer.mask ? layer.mask[i] : 255;
      if (lm <= 0) continue;
      const so = i * 4;
      out[so] = pixels[so];
      out[so + 1] = pixels[so + 1];
      out[so + 2] = pixels[so + 2];
      out[so + 3] = Math.round((pixels[so + 3] * lm) / 255);
    }
    return out;
  }
  const theta = (rotation * Math.PI) / 180;
  const cos = Math.cos(theta),
    sin = Math.sin(theta);
  const cx = width / 2,
    cy = height / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - cx - tx;
      const dy = y + 0.5 - cy - ty;
      const sx = Math.floor(cx + (dx * cos + dy * sin) / scale);
      const sy = Math.floor(cy + (-dx * sin + dy * cos) / scale);
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
      const si = sy * width + sx;
      const lm = layer.mask ? layer.mask[si] : 255;
      if (lm <= 0) continue;
      const so = si * 4,
        di = (y * width + x) * 4;
      out[di] = pixels[so];
      out[di + 1] = pixels[so + 1];
      out[di + 2] = pixels[so + 2];
      out[di + 3] = Math.round((pixels[so + 3] * lm) / 255);
    }
  }
  return out;
}

function makeThumbnail(
  rgba: Uint8Array,
  width: number,
  height: number,
  maxSide = 256,
): { rgba: Uint8Array; width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const tw = Math.max(1, Math.round(width * scale));
  const th = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(tw * th * 4);
  for (let y = 0; y < th; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / th));
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / tw));
      const si = (sy * width + sx) * 4,
        di = (y * tw + x) * 4;
      out[di] = rgba[si];
      out[di + 1] = rgba[si + 1];
      out[di + 2] = rgba[si + 2];
      out[di + 3] = rgba[si + 3];
    }
  }
  return { rgba: out, width: tw, height: th };
}

export interface OraBuildResult {
  bytes: Uint8Array;
  mergedRgba: Uint8Array;
  layerNamesTopToBottom: string[];
}

export function buildOpenRaster(options: {
  scene: LayerScene;
  sourceRgba: Uint8Array;
  width: number;
  height: number;
  rawDepth: Uint8Array | null;
  workingDepth: Uint8Array | null;
  revisionKey?: string;
  documentName?: string;
}): OraBuildResult {
  const { scene, sourceRgba, width, height, rawDepth, workingDepth } = options;
  const composite = composeScene({ scene, sourceRgba, width, height, rawDepth, workingDepth, revisionKey: options.revisionKey ?? 'ora' });
  // stack.xml lists layers topmost first; scene.layers is bottom→top.
  const topDown = [...scene.layers].reverse();
  const entries: ZipEntry[] = [];
  entries.push({ name: 'mimetype', data: new TextEncoder().encode('image/openraster') });
  interface LayerItem {
    kind: 'layer';
    layer: SceneLayer;
    topIndex: number;
    path: string;
  }
  interface GroupItem {
    kind: 'group';
    group: SceneGroup;
    childIds: string[];
    minIndex: number;
  }
  type StackItem = LayerItem | GroupItem;

  const layerItems: LayerItem[] = [];
  topDown.forEach((layer, i) => {
    const path = `data/layer${i}.png`;
    const png = encodePng(renderLayerRgba(layer, sourceRgba, width, height), width, height);
    entries.push({ name: path, data: png });
    layerItems.push({ kind: 'layer', layer, topIndex: i, path });
  });

  // Normalize groups defensively (direct callers/tests may bypass sanitizeScene).
  const groupsRaw = scene.groups ?? [];
  const groupById = new Map<string, SceneGroup>();
  for (const g of groupsRaw) {
    if (!g || typeof g.id !== 'string' || groupById.has(g.id)) continue;
    groupById.set(g.id, { ...g });
  }
  const parentOf = new Map<string, string | null>();
  for (const g of groupById.values()) {
    let parent = typeof g.parentId === 'string' && g.parentId !== g.id && groupById.has(g.parentId) ? g.parentId : null;
    if (parent) {
      const seen = new Set<string>([g.id]);
      let cur: string | null = parent;
      let valid = true;
      while (cur) {
        if (seen.has(cur) || !parentOf.has(cur)) {
          if (cur !== parent || seen.has(cur)) valid = false;
          break;
        }
        seen.add(cur);
        cur = parentOf.get(cur) ?? null;
      }
      if (!valid) parent = null;
    }
    parentOf.set(g.id, parent);
  }

  // A group can only be emitted as one contiguous <stack> without changing the
  // flat top-to-bottom layer order when every descendant layer occupies a
  // contiguous range of topDown indices. For non-contiguous hand-built scenes,
  // fall back to a flat stack (propagating ancestor visibility) so XML order
  // always matches the compositor instead of silently reordering layers.
  const memberIndexCache = new Map<string, number[]>();
  const collectMemberIndices = (groupId: string, visiting = new Set<string>()): number[] => {
    if (memberIndexCache.has(groupId)) return memberIndexCache.get(groupId)!;
    if (visiting.has(groupId)) return [];
    visiting.add(groupId);
    const indices: number[] = [];
    for (const item of layerItems) if (item.layer.groupId === groupId) indices.push(item.topIndex);
    for (const [childId, parent] of parentOf) if (parent === groupId) indices.push(...collectMemberIndices(childId, visiting));
    visiting.delete(groupId);
    memberIndexCache.set(groupId, indices);
    return indices;
  };
  let flattenGroups = false;
  for (const id of groupById.keys()) {
    const indices = collectMemberIndices(id).sort((a, b) => a - b);
    if (indices.length > 0 && indices[indices.length - 1] - indices[0] + 1 !== indices.length) {
      flattenGroups = true;
      break;
    }
  }

  const layersByParent = new Map<string | null, LayerItem[]>();
  for (const item of layerItems) {
    const gid = item.layer.groupId && groupById.has(item.layer.groupId) ? item.layer.groupId : null;
    const list = layersByParent.get(gid) ?? [];
    list.push(item);
    layersByParent.set(gid, list);
  }
  const groupsByParent = new Map<string | null, GroupItem[]>();
  const minIndexCache = new Map<string, number>();
  const groupItems = new Map<string, GroupItem>();
  for (const id of groupById.keys()) {
    groupItems.set(id, { kind: 'group', group: groupById.get(id)!, childIds: [], minIndex: Number.POSITIVE_INFINITY });
  }
  for (const [id, parent] of parentOf) {
    const list = groupsByParent.get(parent) ?? [];
    list.push(groupItems.get(id)!);
    groupsByParent.set(parent, list);
  }
  const computeMinIndex = (groupId: string, visiting = new Set<string>()): number => {
    if (minIndexCache.has(groupId)) return minIndexCache.get(groupId)!;
    if (visiting.has(groupId)) return Number.POSITIVE_INFINITY;
    visiting.add(groupId);
    let min = Number.POSITIVE_INFINITY;
    for (const item of layersByParent.get(groupId) ?? []) min = Math.min(min, item.topIndex);
    for (const child of groupsByParent.get(groupId) ?? []) min = Math.min(min, computeMinIndex(child.group.id, visiting));
    visiting.delete(groupId);
    minIndexCache.set(groupId, min);
    return min;
  };
  for (const id of groupById.keys()) groupItems.get(id)!.minIndex = computeMinIndex(id);

  const groupChainHidden = (groupId: string | null | undefined): boolean => {
    if (!groupId) return false;
    const seen = new Set<string>();
    let cur: string | null | undefined = groupId;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const group = groupById.get(cur);
      if (!group) break;
      if (!group.visible) return true;
      cur = parentOf.get(cur) ?? null;
    }
    return false;
  };
  const layerLine = (item: LayerItem, indent: string, forceHidden = false, opacityScale = 1): string =>
    `${indent}<layer name="${xmlEscape(item.layer.name)}" src="${item.path}" x="0" y="0" opacity="${(item.layer.opacity * opacityScale).toFixed(3)}" visibility="${item.layer.visible && !forceHidden ? 'visible' : 'hidden'}" composite-op="svg:src-over"${item.layer.locked ? ' edit-locked="true"' : ''}/>`;
  const stackLine = (item: GroupItem): string =>
    `<stack name="${xmlEscape(item.group.name)}" opacity="${groupOpacity(item.group).toFixed(3)}" visibility="${item.group.visible ? 'visible' : 'hidden'}" isolation="isolate">`;
  const groupChainOpacity = (groupId: string | null | undefined): number => {
    if (!groupId) return 1;
    let opacity = 1;
    const seen = new Set<string>();
    let cur: string | null | undefined = groupId;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const group = groupById.get(cur);
      if (!group) break;
      opacity *= groupOpacity(group);
      cur = parentOf.get(cur) ?? null;
    }
    return opacity;
  };

  const emitStack = (parentId: string | null, depth: number, lines: string[]): void => {
    const indent = '  '.repeat(depth);
    const items: StackItem[] = [...(layersByParent.get(parentId) ?? []), ...(groupsByParent.get(parentId) ?? [])].filter(
      (item) => item.kind === 'layer' || Number.isFinite(item.minIndex),
    );
    items.sort((a, b) => {
      const ai = a.kind === 'layer' ? a.topIndex : a.minIndex;
      const bi = b.kind === 'layer' ? b.topIndex : b.minIndex;
      return ai - bi;
    });
    for (const item of items) {
      if (item.kind === 'layer') {
        lines.push(layerLine(item, indent));
      } else {
        lines.push(`${indent}${stackLine(item)}`);
        emitStack(item.group.id, depth + 1, lines);
        lines.push(`${indent}</stack>`);
      }
    }
  };
  const rootLines: string[] = [];
  if (flattenGroups) {
    const sorted = [...layerItems].sort((a, b) => a.topIndex - b.topIndex);
    for (const item of sorted) {
      // Flat fallback cannot express isolated group opacity; fold the chain opacity
      // into the layer so the exported composite stays visually identical.
      rootLines.push(layerLine(item, '    ', groupChainHidden(item.layer.groupId), groupChainOpacity(item.layer.groupId)));
    }
  } else {
    emitStack(null, 2, rootLines);
  }
  if (rootLines.length === 0) {
    // Baseline OpenRaster stacks are non-empty; represent an empty scene as a
    // single transparent layer so archive/stack validation stays valid.
    const emptyPath = 'data/empty.png';
    entries.push({ name: emptyPath, data: encodePng(new Uint8Array(width * height * 4), width, height) });
    rootLines.push(
      `    <layer name="Empty (transparent)" src="${emptyPath}" x="0" y="0" opacity="1.000" visibility="visible" composite-op="svg:src-over"/>`,
    );
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<image version="0.0.6" w="${width}" h="${height}" name="${xmlEscape(options.documentName ?? 'FabPoser scene')}" xres="72" yres="72">\n  <stack>\n${rootLines.join('\n')}\n  </stack>\n</image>\n`;
  entries.push({ name: 'stack.xml', data: new TextEncoder().encode(xml) });
  entries.push({ name: 'mergedimage.png', data: encodePng(composite.rgba, width, height) });
  const thumb = makeThumbnail(composite.rgba, width, height);
  entries.push({ name: 'Thumbnails/thumbnail.png', data: encodePng(thumb.rgba, thumb.width, thumb.height) });
  return {
    bytes: buildZip(entries),
    mergedRgba: composite.rgba,
    layerNamesTopToBottom: topDown.map((l) => l.name),
  };
}

/** Minimal stored-ZIP reader used by tests and validation (not a general-purpose archive extractor). */
export function readZipStored(bytes: Uint8Array): Map<string, Uint8Array> {
  const map = new Map<string, Uint8Array>();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  while (p + 30 <= bytes.length && dv.getUint32(p, true) === 0x04034b50) {
    const method = dv.getUint16(p + 8, true);
    if (method !== 0) throw new Error('Only stored ZIP entries are supported');
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const extraLen = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nameLen));
    const dataStart = p + 30 + nameLen + extraLen;
    map.set(name, bytes.subarray(dataStart, dataStart + size));
    p = dataStart + size;
  }
  return map;
}
