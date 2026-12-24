// Deterministic semantic object extraction prototype (v0.10).
//
// This is intentionally a bounded, explainable classical pipeline: exact/tolerant
// color keying, existing-alpha preservation, connected components, geometric
// classification hints and bounded nearby-pixel hole reconstruction. It is not a
// learned segmentation/matting model and never claims perfect object discovery.
// Every derived asset retains provenance to the immutable source pixels.

import { sanitizeAnimationBundle, type AnimationBundle, type AnimationDerivedAsset } from './persistence';
import {
  createAnimationScene,
  type AnimationScene,
  type ObjectNode,
  type ProvenanceRecord,
  type Rect,
  type SceneNodeCategory,
} from './sceneGraph';

export const MAX_EXTRACTION_PIXELS = 8_000_000;
export const MAX_PROPOSALS = 32;
export const MAX_HOLE_RADIUS = 64;

export interface RgbaImage {
  width: number;
  height: number;
  /** Straight RGBA bytes, length = width * height * 4. */
  data: Uint8Array;
}

export interface DepthMap {
  width: number;
  height: number;
  /** Normalized 0 (far) .. 255 (near). */
  data: Uint8Array;
}

export interface ColorKeySettings {
  /** Explicit opt-in only; default false. */
  enabled: boolean;
  keyColor: string;
  /** 0..1 normalized RGB distance fully keyed out. */
  tolerance: number;
  /** 0..1 additional soft transition beyond tolerance. */
  softness: number;
  spillRemoval: boolean;
  defringe: boolean;
}

export const DEFAULT_COLOR_KEY_SETTINGS: ColorKeySettings = {
  enabled: false,
  keyColor: '#00ff00',
  tolerance: 0.12,
  softness: 0.08,
  spillRemoval: false,
  defringe: false,
};

export interface SchemaColorKeyInput extends Partial<ColorKeySettings> {
  keyColor?: string;
}

export interface SampledColor {
  x: number;
  y: number;
  rgb: [number, number, number];
  alpha: number;
  hex: string;
}

export interface SourceBackgroundAnalysis {
  width: number;
  height: number;
  hasTransparency: boolean;
  transparentPixels: number;
  partialAlphaPixels: number;
  opaquePixels: number;
  borderPixels: number;
  borderOpaquePixels: number;
  suggestedKeyColor: string | null;
  suggestedKeyCoverage: number;
  interiorCoverage: number;
  autoApplied: false;
  warnings: string[];
}

export interface ColorKeyResult {
  settings: ColorKeySettings;
  /** New straight-RGBA buffer; source image data is never modified. */
  rgba: Uint8Array;
  /** 0..255 foreground opacity after keying and existing-alpha preservation. */
  alphaMask: Uint8Array;
  keyColor: [number, number, number];
  keyedPixels: number;
  spillRemovedPixels: number;
  existingAlphaPreserved: boolean;
}

export interface MaskRefineOptions {
  /** Positive grows, negative shrinks; bounded to [-8, 8]. */
  expand?: number;
  /** 0..8 px box feather radius. */
  feather?: number;
}

export interface RefinedMask {
  mask: Uint8Array;
  width: number;
  height: number;
}

export interface ExtractionPrompt {
  text?: string;
  point?: { x: number; y: number };
  box?: { x: number; y: number; width: number; height: number };
}

export interface ExtractionOptions {
  sourceSha256: string;
  colorKey?: SchemaColorKeyInput;
  prompt?: ExtractionPrompt;
  depth?: DepthMap | null;
  alphaThreshold?: number;
  minComponentArea?: number;
  maxObjects?: number;
  /** Optional user-selected mask refinement applied before proposals/assets are built. */
  maskExpand?: number;
  maskFeather?: number;
  reconstructBackground?: boolean;
  maxHoleRadius?: number;
}

export interface ObjectProposal {
  id: string;
  nodeId: string;
  name: string;
  category: SceneNodeCategory;
  /** Human-readable category label before numbering. */
  label: string;
  confidence: number;
  classificationReason: string;
  correctionSuggestion: string | null;
  bounds: Rect;
  area: number;
  centroid: { x: number; y: number };
  /** Full-canvas binary mask, 0 or 255. */
  mask: Uint8Array;
  depth: number;
  depthConfidence: number;
  depthSource: 'depth-map' | 'heuristic';
  touchesBorder: boolean;
  zIndex: number;
  provenance: ProvenanceRecord;
  validationState: 'unreviewed';
}

export interface OcclusionPair {
  aId: string;
  bId: string;
  maskOverlapPixels: number;
  bboxOverlapArea: number;
  suggestedFrontId: string;
}

export interface ExposedHoleResult {
  mask: Uint8Array;
  pixelCount: number;
  bounds: Rect;
  ratio: number;
}

export interface ReconstructionOptions {
  maxRadius?: number;
}

export interface ReconstructionResult {
  /** Source image with hole pixels filled or made transparent when unresolved. */
  rgba: Uint8Array;
  filledMask: Uint8Array;
  unresolvedMask: Uint8Array;
  filledPixels: number;
  unresolvedPixels: number;
  holePixels: number;
  maxRadius: number;
  method: 'bounded-nearest-source-fill' | 'holes-unrepaired';
}

export interface SemanticExtractionResult {
  imageWidth: number;
  imageHeight: number;
  sourceSha256: string;
  analysis: SourceBackgroundAnalysis;
  colorKey: ColorKeyResult;
  config: {
    alphaThreshold: number;
    minComponentArea: number;
    maxObjects: number;
    maskExpand: number;
    maskFeather: number;
    maxHoleRadius: number;
    reconstructBackground: boolean;
    prompt: ExtractionPrompt;
  };
  proposals: ObjectProposal[];
  selectedProposalIds: string[];
  skippedSmallComponents: number;
  truncatedComponents: number;
  occlusionPairs: OcclusionPair[];
  holes: ExposedHoleResult;
  reconstruction: ReconstructionResult;
  /** Background with selected objects removed; filled pixels are derived/inferred. */
  backgroundRgba: Uint8Array;
  warnings: string[];
  stats: {
    foregroundPixels: number;
    componentCount: number;
    proposedCount: number;
    selectedCount: number;
    filledPixels: number;
    unresolvedPixels: number;
  };
}

const SHA256_RE = /^[0-9a-f]{64}$/;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_TEXT_PROMPT = 240;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateImage(image: RgbaImage, label = 'source image'): void {
  if (!isRecord(image) || !Number.isInteger(image.width) || !Number.isInteger(image.height)) {
    throw new Error(`${label} dimensions are invalid.`);
  }
  if (image.width <= 0 || image.height <= 0) throw new Error(`${label} dimensions must be positive.`);
  if (image.width > 8192 || image.height > 8192 || image.width * image.height > MAX_EXTRACTION_PIXELS) {
    throw new Error(
      `${label} is ${image.width}x${image.height}; animation extraction is bounded to ${MAX_EXTRACTION_PIXELS / 1_000_000} MP for this prototype.`,
    );
  }
  if (!(image.data instanceof Uint8Array) || image.data.length !== image.width * image.height * 4) {
    throw new Error(`${label} pixel buffer length does not match dimensions.`);
  }
}

export function parseHexColor(hex: string): [number, number, number] {
  if (typeof hex !== 'string' || !HEX_COLOR_RE.test(hex.trim())) throw new Error('Color must be a #rrggbb hex string.');
  const value = parseInt(hex.trim().slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgbToHex(rgb: [number, number, number]): string {
  const toHex = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

export function normalizeColorKeySettings(input: SchemaColorKeyInput | undefined): ColorKeySettings {
  const src = isRecord(input) ? input : {};
  let keyColor = DEFAULT_COLOR_KEY_SETTINGS.keyColor;
  if (typeof src.keyColor === 'string' && HEX_COLOR_RE.test(src.keyColor.trim())) {
    keyColor = src.keyColor.trim().toLowerCase();
  } else if (src.keyColor !== undefined) {
    throw new Error('Key color must be a #rrggbb hex string.');
  }
  const tolerance =
    typeof src.tolerance === 'number' && Number.isFinite(src.tolerance) ? clamp(src.tolerance, 0, 1) : DEFAULT_COLOR_KEY_SETTINGS.tolerance;
  const softness =
    typeof src.softness === 'number' && Number.isFinite(src.softness) ? clamp(src.softness, 0, 1) : DEFAULT_COLOR_KEY_SETTINGS.softness;
  return {
    enabled: src.enabled === true,
    keyColor,
    tolerance,
    softness,
    spillRemoval: src.spillRemoval === true,
    defringe: src.defringe === true,
  };
}

function keyAlphaForPixel(r: number, g: number, b: number, key: [number, number, number], tolerance: number, softness: number): number {
  const dr = r - key[0];
  const dg = g - key[1];
  const db = b - key[2];
  const distance = Math.sqrt((dr * dr + dg * dg + db * db) / 3) / 255;
  if (distance <= tolerance) return 0;
  if (softness > 0 && distance < tolerance + softness) return Math.round(((distance - tolerance) / softness) * 255);
  return 255;
}

export function sampleColorAt(image: RgbaImage, x: number, y: number): SampledColor {
  validateImage(image);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= image.width || y >= image.height) {
    throw new Error('Color sample point is outside the source image.');
  }
  const i = (y * image.width + x) * 4;
  const rgb: [number, number, number] = [image.data[i], image.data[i + 1], image.data[i + 2]];
  return { x, y, rgb, alpha: image.data[i + 3], hex: rgbToHex(rgb) };
}

export function analyzeSourceBackground(image: RgbaImage): SourceBackgroundAnalysis {
  validateImage(image);
  const { width, height, data } = image;
  let transparentPixels = 0;
  let partialAlphaPixels = 0;
  let opaquePixels = 0;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    if (a === 0) transparentPixels++;
    else if (a === 255) opaquePixels++;
    else partialAlphaPixels++;
  }
  const hasTransparency = transparentPixels > 0 || partialAlphaPixels > 0;

  const borderCounts = new Map<string, number>();
  let borderPixels = 0;
  let borderOpaquePixels = 0;
  const countBorder = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    borderPixels++;
    if (data[i + 3] === 0) return;
    borderOpaquePixels++;
    const key = `${data[i]},${data[i + 1]},${data[i + 2]}`;
    borderCounts.set(key, (borderCounts.get(key) ?? 0) + 1);
  };
  for (let x = 0; x < width; x++) {
    countBorder(x, 0);
    if (height > 1) countBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    countBorder(0, y);
    if (width > 1) countBorder(width - 1, y);
  }
  let suggestedRgb: [number, number, number] | null = null;
  let bestBorderCount = 0;
  for (const [key, count] of borderCounts) {
    if (count > bestBorderCount || (count === bestBorderCount && suggestedRgb === null)) {
      const parts = key.split(',').map(Number);
      suggestedRgb = [parts[0], parts[1], parts[2]];
      bestBorderCount = count;
    }
  }
  const suggestedKeyCoverage = borderOpaquePixels > 0 ? bestBorderCount / borderOpaquePixels : 0;
  let interiorMatching = 0;
  let interiorPixels = 0;
  if (suggestedRgb) {
    const inset = Math.min(2, Math.floor(Math.min(width, height) / 4));
    for (let y = inset; y < height - inset; y++) {
      for (let x = inset; x < width - inset; x++) {
        const i = (y * width + x) * 4;
        interiorPixels++;
        if (data[i] === suggestedRgb[0] && data[i + 1] === suggestedRgb[1] && data[i + 2] === suggestedRgb[2]) interiorMatching++;
      }
    }
  }
  const interiorCoverage = interiorPixels > 0 ? interiorMatching / interiorPixels : 0;
  const warnings: string[] = [];
  if (suggestedRgb && suggestedKeyCoverage >= 0.6 && interiorCoverage > 0.85) {
    warnings.push(
      `The suggested backdrop color ${rgbToHex(suggestedRgb)} also appears across ${Math.round(interiorCoverage * 100)}% of the interior; preview the color-key mask before applying it so similarly colored artwork is not removed.`,
    );
  }
  if (hasTransparency && borderOpaquePixels === 0) {
    warnings.push('Existing transparent alpha already defines the foreground; an extra color key is optional.');
  }
  return {
    width,
    height,
    hasTransparency,
    transparentPixels,
    partialAlphaPixels,
    opaquePixels,
    borderPixels,
    borderOpaquePixels,
    suggestedKeyColor: suggestedRgb ? rgbToHex(suggestedRgb) : null,
    suggestedKeyCoverage,
    interiorCoverage,
    autoApplied: false,
    warnings,
  };
}

/**
 * Apply explicit color keying without mutating the source. Existing alpha is
 * preserved by multiplying source alpha and keyed opacity. Spill/defringe only
 * touches pixels whose keyed opacity transition indicates background mixture.
 */
export function applyColorKey(image: RgbaImage, input?: SchemaColorKeyInput): ColorKeyResult {
  validateImage(image);
  const settings = normalizeColorKeySettings(input);
  const keyColor = parseHexColor(settings.keyColor);
  const { width, height, data } = image;
  const n = width * height;
  const rgba = new Uint8Array(data);
  const alphaMask = new Uint8Array(n);
  let keyedPixels = 0;
  let spillRemovedPixels = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const sr = data[i];
    const sg = data[i + 1];
    const sb = data[i + 2];
    const sa = data[i + 3];
    if (!settings.enabled) {
      alphaMask[p] = sa;
      rgba[i] = sr;
      rgba[i + 1] = sg;
      rgba[i + 2] = sb;
      rgba[i + 3] = sa;
      continue;
    }
    const ka = keyAlphaForPixel(sr, sg, sb, keyColor, settings.tolerance, settings.softness);
    if (ka < 255) keyedPixels++;
    const outA = Math.round((sa * ka) / 255);
    alphaMask[p] = outA;
    if (outA === 0) {
      rgba[i] = 0;
      rgba[i + 1] = 0;
      rgba[i + 2] = 0;
      rgba[i + 3] = 0;
      continue;
    }
    let r = sr;
    let g = sg;
    let b = sb;
    if ((settings.spillRemoval || settings.defringe) && ka > 0 && ka < 255) {
      const a = outA / 255;
      if (a >= 0.03) {
        // Straight-color unblend: C = a*F + (1-a)*K -> F = (C-(1-a)K)/a.
        const nr = clamp(Math.round((sr - (1 - a) * keyColor[0]) / a), 0, 255);
        const ng = clamp(Math.round((sg - (1 - a) * keyColor[1]) / a), 0, 255);
        const nb = clamp(Math.round((sb - (1 - a) * keyColor[2]) / a), 0, 255);
        if (nr !== r || ng !== g || nb !== b) spillRemovedPixels++;
        r = nr;
        g = ng;
        b = nb;
      }
    }
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = outA;
  }
  const analysis = analyzeSourceBackground(image);
  return {
    settings,
    rgba,
    alphaMask,
    keyColor,
    keyedPixels,
    spillRemovedPixels,
    existingAlphaPreserved: analysis.hasTransparency,
  };
}

function morphMask1D(values: Uint8Array, width: number, height: number, radius: number, mode: 'min' | 'max'): Uint8Array {
  const temp = new Uint8Array(values.length);
  const out = new Uint8Array(values.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = mode === 'max' ? 0 : 255;
      for (let dx = -radius; dx <= radius; dx++) {
        const sx = x + dx;
        const v = sx >= 0 && sx < width ? values[row + sx] : 0;
        acc = mode === 'max' ? Math.max(acc, v) : Math.min(acc, v);
      }
      temp[row + x] = acc;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = mode === 'max' ? 0 : 255;
      for (let dy = -radius; dy <= radius; dy++) {
        const sy = y + dy;
        const v = sy >= 0 && sy < height ? temp[sy * width + x] : 0;
        acc = mode === 'max' ? Math.max(acc, v) : Math.min(acc, v);
      }
      out[y * width + x] = acc;
    }
  }
  return out;
}

function boxBlurMask(values: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const temp = new Float64Array(values.length);
  const out = new Uint8Array(values.length);
  const rowWindow = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let dx = -radius; dx <= radius; dx++) sum += values[row + clamp(dx, 0, width - 1)];
    for (let x = 0; x < width; x++) {
      temp[row + x] = sum / rowWindow;
      const outgoing = row + clamp(x - radius, 0, width - 1);
      const incoming = row + clamp(x + radius + 1, 0, width - 1);
      sum += values[incoming] - values[outgoing];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy++) sum += temp[clamp(dy, 0, height - 1) * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = clamp(Math.round(sum / rowWindow), 0, 255);
      const outgoing = clamp(y - radius, 0, height - 1) * width + x;
      const incoming = clamp(y + radius + 1, 0, height - 1) * width + x;
      sum += temp[incoming] - temp[outgoing];
    }
  }
  return out;
}

/** Non-destructive bounded mask grow/shrink and feather. */
export function refineMask(mask: Uint8Array, width: number, height: number, options: MaskRefineOptions = {}): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > MAX_EXTRACTION_PIXELS) {
    throw new Error('Mask dimensions are invalid or exceed extraction limits.');
  }
  if (!(mask instanceof Uint8Array) || mask.length !== width * height) {
    throw new Error('Mask buffer length does not match dimensions.');
  }
  const expand = options.expand ?? 0;
  const feather = options.feather ?? 0;
  if (!Number.isInteger(expand) || Math.abs(expand) > 8) throw new Error('Mask expand/shrink radius is outside bounds [-8, 8].');
  if (!Number.isInteger(feather) || feather < 0 || feather > 8) throw new Error('Mask feather radius is outside bounds [0, 8].');
  let out: Uint8Array = new Uint8Array(mask);
  if (expand > 0) out = morphMask1D(out, width, height, expand, 'max');
  else if (expand < 0) out = morphMask1D(out, width, height, -expand, 'min');
  if (feather > 0) out = boxBlurMask(out, width, height, feather);
  return out;
}

interface RawComponent {
  label: number;
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  sumX: number;
  sumY: number;
}

function findComponents(
  alphaMask: Uint8Array,
  width: number,
  height: number,
  threshold: number,
  maxProposals: number,
): { components: RawComponent[]; labels: Int32Array; skippedSmall: number; truncated: boolean; totalComponents: number } {
  const n = width * height;
  const labels = new Int32Array(n);
  const stack = new Int32Array(n);
  const components: RawComponent[] = [];
  let nextLabel = 1;
  let truncated = false;
  const MAX_COMPONENTS = 4096;
  for (let start = 0; start < n; start++) {
    if (labels[start] !== 0 || alphaMask[start] < threshold) continue;
    if (components.length >= MAX_COMPONENTS) {
      truncated = true;
      break;
    }
    const label = nextLabel++;
    let top = 0;
    stack[top++] = start;
    labels[start] = label;
    let area = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let sumX = 0;
    let sumY = 0;
    while (top > 0) {
      const idx = stack[--top];
      const x = idx % width;
      const y = (idx - x) / width;
      area++;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const ni = ny * width + nx;
          if (labels[ni] !== 0 || alphaMask[ni] < threshold) continue;
          labels[ni] = label;
          stack[top++] = ni;
        }
      }
    }
    components.push({ label, area, minX, minY, maxX, maxY, sumX, sumY });
  }
  void maxProposals;
  return { components, labels, skippedSmall: 0, truncated, totalComponents: components.length };
}

const CATEGORY_LABELS: Record<SceneNodeCategory, string> = {
  character: 'Character',
  'character-part': 'Character Part',
  prop: 'Prop',
  weapon: 'Weapon',
  vehicle: 'Vehicle',
  'mechanical-component': 'Mechanical Component',
  creature: 'Creature',
  background: 'Background',
  foreground: 'Foreground',
  environment: 'Environment',
  effect: 'Effect',
  generic: 'Object',
};

const KEYWORD_CATEGORIES: Array<{ category: SceneNodeCategory; terms: string[] }> = [
  {
    category: 'character-part',
    terms: ['face', 'hand', 'arm', 'leg', 'head', 'hair', 'eye', 'ear', 'tail', 'wing', 'jaw', 'torso', 'body part'],
  },
  { category: 'weapon', terms: ['weapon', 'sword', 'blade', 'gun', 'axe', 'hammer', 'bow', 'spear', 'dagger'] },
  {
    category: 'mechanical-component',
    terms: ['aileron', 'elevator', 'rudder', 'propeller', 'wheel', 'gear', 'engine', 'hinge', 'door', 'mechanical part'],
  },
  { category: 'vehicle', terms: ['vehicle', 'aircraft', 'airplane', 'plane', 'jet', 'car', 'truck', 'boat', 'ship'] },
  { category: 'creature', terms: ['creature', 'animal', 'rabbit', 'bunny', 'cat', 'dog', 'bird', 'dragon', 'monster'] },
  { category: 'character', terms: ['character', 'person', 'human', 'hero', 'heroine', 'man', 'woman', 'boy', 'girl', 'knight', 'warrior'] },
  { category: 'environment', terms: ['environment', 'scenery', 'landscape', 'tree', 'mountain', 'building'] },
  { category: 'background', terms: ['background', 'backdrop', 'sky', 'wall'] },
  { category: 'foreground', terms: ['foreground'] },
  { category: 'effect', terms: ['effect', 'smoke', 'glow', 'fire', 'particle', 'magic'] },
  { category: 'prop', terms: ['prop', 'object', 'item', 'box', 'chair', 'lamp', 'tool', 'crate', 'barrel'] },
];

function categoryFromText(text: string): SceneNodeCategory | null {
  const lower = text.toLowerCase();
  for (const group of KEYWORD_CATEGORIES) {
    for (const term of group.terms) {
      const pattern = term.includes(' ') ? term : `\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`;
      if (new RegExp(pattern, 'i').test(lower)) return group.category;
    }
  }
  return null;
}

interface Classification {
  category: SceneNodeCategory;
  label: string;
  confidence: number;
  reason: string;
  correctionSuggestion: string | null;
}

function classifyGeometry(bounds: Rect, area: number, width: number, height: number, textPrompt: string): Classification {
  const aspect = bounds.height / Math.max(1, bounds.width);
  const areaFraction = area / (width * height);
  const touchesBorder = bounds.x <= 0 || bounds.y <= 0 || bounds.x + bounds.width >= width || bounds.y + bounds.height >= height;
  const hintCategory = textPrompt ? categoryFromText(textPrompt) : null;
  if (hintCategory) {
    const confidence = !touchesBorder && areaFraction >= 0.005 && areaFraction <= 0.8 ? 0.82 : 0.58;
    const suggestion =
      confidence < 0.6
        ? 'Low-confidence keyword hint: verify the category, mask and name before approval.'
        : touchesBorder
          ? 'Component touches the image border; confirm the mask is not clipped or background spill.'
          : null;
    return {
      category: hintCategory,
      label: CATEGORY_LABELS[hintCategory],
      confidence,
      reason: `Text prompt keyword mapped heuristically to ${CATEGORY_LABELS[hintCategory]}; this is not semantic segmentation.`,
      correctionSuggestion: suggestion,
    };
  }
  let category: SceneNodeCategory = 'generic';
  let confidence = 0.35;
  let reason = 'Geometry-only heuristic; no semantic model verifies this classification.';
  if (touchesBorder) {
    category = 'generic';
    confidence = 0.3;
    reason = 'Component touches the image border; geometry cannot reliably identify it.';
  } else if (areaFraction > 0.01 && areaFraction < 0.7 && aspect >= 1.25) {
    category = 'character';
    confidence = 0.42;
    reason = 'Unofficial portrait-shaped geometry hint; verify category and mask manually.';
  } else if (areaFraction > 0.008 && areaFraction < 0.7) {
    category = 'prop';
    confidence = 0.38;
    reason = 'Compact isolated-component geometry hint; verify category and mask manually.';
  }
  return {
    category,
    label: CATEGORY_LABELS[category],
    confidence,
    reason,
    correctionSuggestion: 'Low-confidence heuristic: verify category, name and mask before approval.',
  };
}

function assignDepth(
  mask: Uint8Array,
  bounds: Rect,
  area: number,
  centroid: { x: number; y: number },
  width: number,
  height: number,
  depthMap: DepthMap | null | undefined,
): { depth: number; depthConfidence: number; depthSource: 'depth-map' | 'heuristic' } {
  if (depthMap) {
    if (!Number.isInteger(depthMap.width) || !Number.isInteger(depthMap.height) || depthMap.width <= 0 || depthMap.height <= 0) {
      throw new Error('Depth map dimensions are invalid.');
    }
    if (!(depthMap.data instanceof Uint8Array) || depthMap.data.length !== depthMap.width * depthMap.height) {
      throw new Error('Depth map buffer length does not match its dimensions.');
    }
    let sum = 0;
    let count = 0;
    for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
      const dy = clamp(Math.floor((y * depthMap.height) / height), 0, depthMap.height - 1);
      for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
        if (!mask[y * width + x]) continue;
        const dx = clamp(Math.floor((x * depthMap.width) / width), 0, depthMap.width - 1);
        sum += depthMap.data[dy * depthMap.width + dx] / 255;
        count++;
      }
    }
    return { depth: count > 0 ? clamp(sum / count, 0, 1) : 0.5, depthConfidence: count > 0 ? 0.85 : 0.3, depthSource: 'depth-map' };
  }
  const areaFraction = area / (width * height);
  const heuristicDepth = clamp(0.2 + 0.55 * (centroid.y / height) + 0.25 * areaFraction, 0, 1);
  return { depth: heuristicDepth, depthConfidence: 0.3, depthSource: 'heuristic' };
}

function bboxOverlap(a: Rect, b: Rect): { x: number; y: number; width: number; height: number; area: number } {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  const width = Math.max(0, x1 - x0);
  const height = Math.max(0, y1 - y0);
  return { x: x0, y: y0, width, height, area: width * height };
}

export function analyzeOcclusion(
  proposals: Array<Pick<ObjectProposal, 'id' | 'mask' | 'bounds' | 'depth'>>,
  width: number,
  height: number,
): OcclusionPair[] {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0)
    throw new Error('Occlusion analysis dimensions are invalid.');
  if (proposals.length > 64) throw new Error('Occlusion analysis supports at most 64 proposals.');
  const n = width * height;
  for (const proposal of proposals) {
    if (!(proposal.mask instanceof Uint8Array) || proposal.mask.length !== n) throw new Error(`Proposal "${proposal.id}" mask is invalid.`);
  }
  const sorted = [...proposals].sort((a, b) => a.id.localeCompare(b.id));
  const pairs: OcclusionPair[] = [];
  let inspectedPixels = 0;
  const MAX_OCCLUSION_PIXEL_TESTS = 128_000_000;
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      const overlap = bboxOverlap(a.bounds, b.bounds);
      let maskOverlapPixels = 0;
      if (overlap.area > 0) {
        if (inspectedPixels + overlap.area > MAX_OCCLUSION_PIXEL_TESTS) {
          throw new Error('Occlusion analysis exceeded its bounded overlap-scan budget; reduce object count or image size.');
        }
        inspectedPixels += overlap.area;
        for (let y = overlap.y; y < overlap.y + overlap.height; y++) {
          const row = y * width;
          for (let x = overlap.x; x < overlap.x + overlap.width; x++) {
            const idx = row + x;
            if (a.mask[idx] && b.mask[idx]) maskOverlapPixels++;
          }
        }
      }
      if (overlap.area === 0 && maskOverlapPixels === 0) continue;
      const suggestedFrontId = b.depth > a.depth ? b.id : a.id;
      pairs.push({ aId: a.id, bId: b.id, maskOverlapPixels, bboxOverlapArea: overlap.area, suggestedFrontId });
    }
  }
  return pairs;
}

export function detectExposedHoles(
  selectedMasks: Uint8Array[],
  retainedMasks: Uint8Array[],
  width: number,
  height: number,
): ExposedHoleResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > MAX_EXTRACTION_PIXELS) {
    throw new Error('Hole detection dimensions are invalid or exceed limits.');
  }
  const n = width * height;
  for (const mask of [...selectedMasks, ...retainedMasks]) {
    if (!(mask instanceof Uint8Array) || mask.length !== n) throw new Error('Hole detection mask length does not match dimensions.');
  }
  const out = new Uint8Array(n);
  let pixelCount = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let i = 0; i < n; i++) {
    let selected = false;
    for (const mask of selectedMasks) {
      if (mask[i]) {
        selected = true;
        break;
      }
    }
    if (!selected) continue;
    let retained = false;
    for (const mask of retainedMasks) {
      if (mask[i]) {
        retained = true;
        break;
      }
    }
    if (retained) continue;
    out[i] = 255;
    pixelCount++;
    const x = i % width;
    const y = (i - x) / width;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return {
    mask: out,
    pixelCount,
    bounds: pixelCount > 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : { x: 0, y: 0, width: 0, height: 0 },
    ratio: pixelCount / n,
  };
}

/**
 * Fill exposed holes from the nearest visible source pixels using a bounded
 * 4-neighbour BFS. Pixels farther than maxRadius from any known source pixel
 * stay explicitly unresolved/transparent; large missing areas are never
 * silently stretched across.
 */
export function reconstructExposedRegions(
  image: RgbaImage,
  holeMask: Uint8Array,
  options: ReconstructionOptions = {},
): ReconstructionResult {
  validateImage(image);
  const { width, height, data } = image;
  const n = width * height;
  if (!(holeMask instanceof Uint8Array) || holeMask.length !== n) throw new Error('Hole mask length does not match the source image.');
  const maxRadius = options.maxRadius ?? 12;
  if (!Number.isInteger(maxRadius) || maxRadius < 0 || maxRadius > MAX_HOLE_RADIUS) {
    throw new Error(`Reconstruction radius must be an integer in [0, ${MAX_HOLE_RADIUS}].`);
  }
  const rgba = new Uint8Array(data);
  const filledMask = new Uint8Array(n);
  const unresolvedMask = new Uint8Array(n);
  let holePixels = 0;
  for (let i = 0; i < n; i++) {
    if (holeMask[i]) {
      holePixels++;
      rgba[i * 4] = 0;
      rgba[i * 4 + 1] = 0;
      rgba[i * 4 + 2] = 0;
      rgba[i * 4 + 3] = 0;
    }
  }
  let filledPixels = 0;
  let unresolvedPixels = 0;
  if (holePixels === 0) {
    return {
      rgba,
      filledMask,
      unresolvedMask,
      filledPixels: 0,
      unresolvedPixels: 0,
      holePixels: 0,
      maxRadius,
      method: 'bounded-nearest-source-fill',
    };
  }
  const sourceIndex = new Int32Array(n);
  sourceIndex.fill(-1);
  const dist = new Uint8Array(n);
  dist.fill(255);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  if (maxRadius > 0) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (holeMask[idx] || data[idx * 4 + 3] === 0) continue;
        let touchesHole = false;
        if (x > 0 && holeMask[idx - 1]) touchesHole = true;
        else if (x + 1 < width && holeMask[idx + 1]) touchesHole = true;
        else if (y > 0 && holeMask[idx - width]) touchesHole = true;
        else if (y + 1 < height && holeMask[idx + width]) touchesHole = true;
        if (touchesHole) {
          dist[idx] = 0;
          sourceIndex[idx] = idx;
          queue[tail++] = idx;
        }
      }
    }
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx - x) / width;
      const nextDist = dist[idx] + 1;
      if (nextDist > maxRadius) continue;
      const neighbors = [x > 0 ? idx - 1 : -1, x + 1 < width ? idx + 1 : -1, y > 0 ? idx - width : -1, y + 1 < height ? idx + width : -1];
      for (const ni of neighbors) {
        if (ni < 0 || !holeMask[ni] || dist[ni] !== 255) continue;
        dist[ni] = nextDist;
        sourceIndex[ni] = sourceIndex[idx];
        queue[tail++] = ni;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (!holeMask[i]) continue;
    const src = sourceIndex[i];
    if (src >= 0) {
      const si = src * 4;
      rgba[i * 4] = data[si];
      rgba[i * 4 + 1] = data[si + 1];
      rgba[i * 4 + 2] = data[si + 2];
      rgba[i * 4 + 3] = data[si + 3];
      filledMask[i] = 255;
      filledPixels++;
    } else {
      unresolvedMask[i] = 255;
      unresolvedPixels++;
    }
  }
  return {
    rgba,
    filledMask,
    unresolvedMask,
    filledPixels,
    unresolvedPixels,
    holePixels,
    maxRadius,
    method: 'bounded-nearest-source-fill',
  };
}

/** Leave exposed holes explicitly transparent/unresolved when repair is disabled. */
function leaveHolesUnrepaired(data: Uint8Array, holeMask: Uint8Array, maxRadius: number): ReconstructionResult {
  const rgba = new Uint8Array(data);
  const filledMask = new Uint8Array(holeMask.length);
  const unresolvedMask = new Uint8Array(holeMask.length);
  let unresolvedPixels = 0;
  for (let i = 0; i < holeMask.length; i++) {
    if (!holeMask[i]) continue;
    unresolvedMask[i] = 255;
    unresolvedPixels++;
    const o = i * 4;
    rgba[o] = 0;
    rgba[o + 1] = 0;
    rgba[o + 2] = 0;
    rgba[o + 3] = 0;
  }
  return {
    rgba,
    filledMask,
    unresolvedMask,
    filledPixels: 0,
    unresolvedPixels,
    holePixels: unresolvedPixels,
    maxRadius,
    method: 'holes-unrepaired',
  };
}

function validatePrompt(prompt: ExtractionPrompt | undefined, width: number, height: number): ExtractionPrompt {
  if (prompt === undefined) return {};
  if (!isRecord(prompt)) throw new Error('Extraction prompt is invalid.');
  const out: ExtractionPrompt = {};
  if (prompt.text !== undefined) {
    if (typeof prompt.text !== 'string') throw new Error('Text prompt must be a string.');
    const text = prompt.text
      .trim()
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .slice(0, MAX_TEXT_PROMPT);
    if (text) out.text = text;
  }
  if (prompt.point !== undefined) {
    const point: unknown = prompt.point;
    if (!isRecord(point) || typeof point.x !== 'number' || typeof point.y !== 'number') {
      throw new Error('Prompt point must contain finite x/y coordinates.');
    }
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.y < 0 || point.x >= width || point.y >= height) {
      throw new Error('Prompt point is outside the source image.');
    }
    out.point = { x: point.x, y: point.y };
  }
  if (prompt.box !== undefined) {
    const box: unknown = prompt.box;
    if (
      !isRecord(box) ||
      typeof box.x !== 'number' ||
      typeof box.y !== 'number' ||
      typeof box.width !== 'number' ||
      typeof box.height !== 'number'
    ) {
      throw new Error('Prompt box must contain finite x/y/width/height numbers.');
    }
    if (
      !Number.isFinite(box.x) ||
      !Number.isFinite(box.y) ||
      !Number.isFinite(box.width) ||
      !Number.isFinite(box.height) ||
      box.width <= 0 ||
      box.height <= 0
    ) {
      throw new Error('Prompt box must have finite positive width and height.');
    }
    out.box = { x: box.x, y: box.y, width: box.width, height: box.height };
  }
  return out;
}

function selectByPrompt(
  proposals: ObjectProposal[],
  prompt: ExtractionPrompt,
  width: number,
  height: number,
): { selected: Set<string>; warnings: string[] } {
  const warnings: string[] = [];
  let selected = new Set(proposals.map((p) => p.id));
  if (prompt.point) {
    const px = clamp(Math.floor(prompt.point.x), 0, width - 1);
    const py = clamp(Math.floor(prompt.point.y), 0, height - 1);
    const match = proposals.filter((p) => p.mask[py * width + px] > 0).map((p) => p.id);
    selected = new Set(match);
    if (selected.size === 0) warnings.push('The point prompt did not hit any proposed foreground object; no object was selected.');
  }
  if (prompt.box) {
    const box = prompt.box;
    selected = new Set(
      [...selected].filter((id) => {
        const proposal = proposals.find((p) => p.id === id)!;
        const overlap = bboxOverlap(proposal.bounds, box).area;
        return overlap >= proposal.bounds.width * proposal.bounds.height * 0.35;
      }),
    );
    if (selected.size === 0) warnings.push('The box prompt did not overlap enough of any object proposal.');
  }
  if (prompt.text) {
    const hint = categoryFromText(prompt.text);
    if (hint) {
      const matching = proposals.filter((p) => selected.has(p.id) && p.category === hint).map((p) => p.id);
      if (matching.length > 0) selected = new Set(matching);
    }
  }
  return { selected, warnings };
}

function numberProposals(proposals: ObjectProposal[], selected: Set<string>): Map<string, string> {
  const counters = new Map<SceneNodeCategory, number>();
  const names = new Map<string, string>();
  for (const proposal of proposals) {
    if (!selected.has(proposal.id)) continue;
    const next = (counters.get(proposal.category) ?? 0) + 1;
    counters.set(proposal.category, next);
    names.set(proposal.id, `${proposal.label} ${next}`);
  }
  return names;
}

export function runSemanticExtraction(image: RgbaImage, options: ExtractionOptions): SemanticExtractionResult {
  validateImage(image);
  if (!options || typeof options.sourceSha256 !== 'string' || !SHA256_RE.test(options.sourceSha256)) {
    throw new Error('Extraction requires a valid 64-character lowercase source SHA-256.');
  }
  const { width, height, data } = image;
  const n = width * height;
  const prompt = validatePrompt(options.prompt, width, height);
  const colorKeySettings = normalizeColorKeySettings(options.colorKey);
  const alphaThreshold =
    typeof options.alphaThreshold === 'number' && Number.isFinite(options.alphaThreshold)
      ? clamp(Math.round(options.alphaThreshold), 1, 255)
      : 16;
  const minComponentArea =
    typeof options.minComponentArea === 'number' && Number.isFinite(options.minComponentArea)
      ? clamp(Math.round(options.minComponentArea), 1, n)
      : 16;
  const maxObjects =
    typeof options.maxObjects === 'number' && Number.isFinite(options.maxObjects)
      ? clamp(Math.round(options.maxObjects), 1, MAX_PROPOSALS)
      : 8;
  const maskExpand =
    typeof options.maskExpand === 'number' && Number.isFinite(options.maskExpand) ? clamp(Math.round(options.maskExpand), -8, 8) : 0;
  const maskFeather =
    typeof options.maskFeather === 'number' && Number.isFinite(options.maskFeather) ? clamp(Math.round(options.maskFeather), 0, 8) : 0;
  const reconstructBackground = options.reconstructBackground !== false;
  const maxHoleRadius =
    typeof options.maxHoleRadius === 'number' && Number.isFinite(options.maxHoleRadius)
      ? clamp(Math.round(options.maxHoleRadius), 0, MAX_HOLE_RADIUS)
      : 12;
  const analysis = analyzeSourceBackground(image);
  const colorKey = applyColorKey(image, colorKeySettings);
  const warnings: string[] = [...analysis.warnings];
  if (prompt.text) {
    warnings.push('Text prompt uses a keyword heuristic, not a learned text-to-segmentation model; verify every proposal.');
  }
  if (!colorKeySettings.enabled && !analysis.hasTransparency) {
    warnings.push(
      'Source is fully opaque and background keying is off; only a whole-image proposal is possible. Enable a sampled background key for real separation.',
    );
  }
  warnings.push('Object proposals use deterministic component/geometry heuristics; low-confidence items require human verification.');

  const foregroundPixels = colorKey.alphaMask.reduce((sum, value) => sum + (value >= alphaThreshold ? 1 : 0), 0);
  const found = findComponents(colorKey.alphaMask, width, height, alphaThreshold, maxObjects);
  const sortedComponents = [...found.components].sort((a, b) => b.area - a.area || a.minY - b.minY || a.minX - b.minX || a.label - b.label);
  const eligible = sortedComponents.filter((c) => c.area >= minComponentArea);
  const skippedSmallComponents = sortedComponents.length - eligible.length;
  const chosen = eligible.slice(0, maxObjects);
  if (eligible.length > chosen.length) {
    warnings.push(
      `Object proposal count capped at ${maxObjects}; ${eligible.length - chosen.length} additional components were not proposed.`,
    );
  }
  if (found.truncated) {
    warnings.push('Connected-component scan reached its safety cap; large noisy images may have additional small components.');
  }
  if (eligible.length === 0) {
    warnings.push('No foreground component found. Enable a background key or adjust the alpha threshold; no objects were invented.');
  }
  const proposals: ObjectProposal[] = [];
  for (let ordinal = 0; ordinal < chosen.length; ordinal++) {
    const component = chosen[ordinal];
    let mask: Uint8Array = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (found.labels[i] === component.label) mask[i] = 255;
    }
    if (maskExpand !== 0 || maskFeather !== 0) {
      mask = refineMask(mask, width, height, { expand: maskExpand, feather: maskFeather });
      // Recompute geometry from the refined mask so bounds/pivots follow user correction.
      let rMinX = width;
      let rMinY = height;
      let rMaxX = -1;
      let rMaxY = -1;
      let rArea = 0;
      let rSumX = 0;
      let rSumY = 0;
      for (let i = 0; i < n; i++) {
        if (mask[i] === 0) continue;
        const x = i % width;
        const y = (i - x) / width;
        rArea++;
        rSumX += x;
        rSumY += y;
        if (x < rMinX) rMinX = x;
        if (x > rMaxX) rMaxX = x;
        if (y < rMinY) rMinY = y;
        if (y > rMaxY) rMaxY = y;
      }
      if (rArea === 0) {
        warnings.push(`Proposal ${ordinal + 1} became empty after mask refinement and was skipped.`);
        continue;
      }
      const bounds: Rect = { x: rMinX, y: rMinY, width: rMaxX - rMinX + 1, height: rMaxY - rMinY + 1 };
      const centroid = { x: rSumX / rArea, y: rSumY / rArea };
      const classification = classifyGeometry(
        bounds,
        rArea,
        width,
        height,
        prompt.text && (prompt.point || prompt.box || chosen.length === 1) ? prompt.text : '',
      );
      const depthInfo = assignDepth(mask, bounds, rArea, centroid, width, height, options.depth);
      const touchesBorder = bounds.x <= 0 || bounds.y <= 0 || bounds.x + bounds.width >= width || bounds.y + bounds.height >= height;
      const index = String(ordinal + 1).padStart(2, '0');
      const id = `proposal:${options.sourceSha256.slice(0, 12)}:${index}`;
      const nodeId = `node:obj-${options.sourceSha256.slice(0, 8)}-${index}`;
      proposals.push({
        id,
        nodeId,
        name: classification.label,
        category: classification.category,
        label: classification.label,
        confidence: classification.confidence,
        classificationReason: classification.reason,
        correctionSuggestion: classification.correctionSuggestion,
        bounds,
        area: rArea,
        centroid,
        mask,
        depth: depthInfo.depth,
        depthConfidence: depthInfo.depthConfidence,
        depthSource: depthInfo.depthSource,
        touchesBorder,
        zIndex: ordinal,
        provenance: {
          kind: colorKeySettings.enabled ? 'masked-keyed' : 'deterministic-heuristic',
          sourceAssetId: 'source',
          sourceSha256: options.sourceSha256,
          operation: `connected-component extraction (${rArea} px)${colorKeySettings.enabled ? ` + explicit color key ${colorKeySettings.keyColor}` : ''}${maskExpand !== 0 || maskFeather !== 0 ? ` + mask refinement expand ${maskExpand} feather ${maskFeather}` : ''}`,
          derivedFrom: ['source'],
        },
        validationState: 'unreviewed',
      });
      continue;
    }
    let sumX = 0;
    let sumY = 0;
    let area = 0;
    for (let i = 0; i < n; i++) {
      if (found.labels[i] !== component.label) continue;
      mask[i] = 255;
      area++;
      const x = i % width;
      sumX += x;
      sumY += (i - x) / width;
    }
    const bounds: Rect = {
      x: component.minX,
      y: component.minY,
      width: component.maxX - component.minX + 1,
      height: component.maxY - component.minY + 1,
    };
    const centroid = { x: sumX / Math.max(1, area), y: sumY / Math.max(1, area) };
    const classification = classifyGeometry(
      bounds,
      area,
      width,
      height,
      prompt.text && (prompt.point || prompt.box || chosen.length === 1) ? prompt.text : '',
    );
    const depthInfo = assignDepth(mask, bounds, area, centroid, width, height, options.depth);
    const touchesBorder = bounds.x <= 0 || bounds.y <= 0 || bounds.x + bounds.width >= width || bounds.y + bounds.height >= height;
    const index = String(ordinal + 1).padStart(2, '0');
    const id = `proposal:${options.sourceSha256.slice(0, 12)}:${index}`;
    const nodeId = `node:obj-${options.sourceSha256.slice(0, 8)}-${index}`;
    const provenance: ProvenanceRecord = {
      kind: colorKeySettings.enabled ? 'masked-keyed' : 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256: options.sourceSha256,
      operation: `connected-component extraction (${area} px)${colorKeySettings.enabled ? ` + explicit color key ${colorKeySettings.keyColor}` : ''}`,
      derivedFrom: ['source'],
    };
    proposals.push({
      id,
      nodeId,
      name: classification.label,
      category: classification.category,
      label: classification.label,
      confidence: classification.confidence,
      classificationReason: classification.reason,
      correctionSuggestion: classification.correctionSuggestion,
      bounds,
      area,
      centroid,
      mask,
      depth: depthInfo.depth,
      depthConfidence: depthInfo.depthConfidence,
      depthSource: depthInfo.depthSource,
      touchesBorder,
      zIndex: ordinal,
      provenance,
      validationState: 'unreviewed',
    });
  }
  if (proposals.some((p) => p.depthSource === 'heuristic')) {
    warnings.push('Some or all depth values use a geometric heuristic because no depth map was supplied; they are not measured depth.');
  }
  const selection = selectByPrompt(proposals, prompt, width, height);
  warnings.push(...selection.warnings);
  const names = numberProposals(proposals, selection.selected);
  for (const proposal of proposals) {
    proposal.name = names.get(proposal.id) ?? `${proposal.label} (unselected)`;
  }
  const allPairs = analyzeOcclusion(proposals, width, height);
  const occlusionPairs = allPairs.filter((pair) => selection.selected.has(pair.aId) && selection.selected.has(pair.bId));
  const selectedMasks = proposals.filter((p) => selection.selected.has(p.id)).map((p) => p.mask);
  const retainedMasks = proposals.filter((p) => !selection.selected.has(p.id)).map((p) => p.mask);
  const holes = detectExposedHoles(selectedMasks, retainedMasks, width, height);
  let reconstruction: ReconstructionResult;
  if (reconstructBackground) {
    reconstruction = reconstructExposedRegions(image, holes.mask, { maxRadius: maxHoleRadius });
  } else {
    reconstruction = leaveHolesUnrepaired(data, holes.mask, maxHoleRadius);
  }
  const backgroundRgba = reconstruction.rgba;
  return {
    imageWidth: width,
    imageHeight: height,
    sourceSha256: options.sourceSha256,
    analysis,
    colorKey,
    config: {
      alphaThreshold,
      minComponentArea,
      maxObjects,
      maskExpand,
      maskFeather,
      maxHoleRadius,
      reconstructBackground,
      prompt,
    },
    proposals,
    selectedProposalIds: proposals.filter((p) => selection.selected.has(p.id)).map((p) => p.id),
    skippedSmallComponents,
    truncatedComponents: found.truncated ? 1 : 0,
    occlusionPairs,
    holes,
    reconstruction,
    backgroundRgba,
    warnings,
    stats: {
      foregroundPixels,
      componentCount: found.components.length,
      proposedCount: proposals.length,
      selectedCount: selection.selected.size,
      filledPixels: reconstruction.filledPixels,
      unresolvedPixels: reconstruction.unresolvedPixels,
    },
  };
}

function buildObjectRgba(image: RgbaImage, keyed: ColorKeyResult, mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(image.width * image.height * 4);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const o = i * 4;
    out[o] = keyed.rgba[o];
    out[o + 1] = keyed.rgba[o + 1];
    out[o + 2] = keyed.rgba[o + 2];
    out[o + 3] = Math.round((keyed.rgba[o + 3] * mask[i]) / 255);
  }
  return out;
}

export interface BuildSceneInput {
  sceneId: string;
  image: RgbaImage;
  result: SemanticExtractionResult;
  /** Proposal ids explicitly approved by the user; default: all selected proposals. */
  approvedIds?: string[];
  includeReference?: boolean;
}

/**
 * Build an additive animation bundle from user-approved proposals. Only approved
 * objects become scene nodes; the immutable source reference node and derived
 * background plate are always separate and truthfully labelled.
 */
export function buildSceneFromExtraction(input: BuildSceneInput): AnimationBundle {
  const { image, result } = input;
  validateImage(image);
  if (image.width !== result.imageWidth || image.height !== result.imageHeight) {
    throw new Error('Extraction result dimensions do not match the source image.');
  }
  const sourceSha = result.sourceSha256;
  const approvedSet = new Set(input.approvedIds ?? result.selectedProposalIds);
  const approved = result.proposals.filter((p) => approvedSet.has(p.id));
  for (const id of approvedSet) {
    if (!result.proposals.some((p) => p.id === id)) throw new Error(`Approved proposal "${id}" does not exist.`);
  }
  const selectedMasks = approved.map((p) => p.mask);
  const retainedMasks = result.proposals.filter((p) => !approvedSet.has(p.id)).map((p) => p.mask);
  const holes = detectExposedHoles(selectedMasks, retainedMasks, image.width, image.height);
  const reconstruction = result.config.reconstructBackground
    ? reconstructExposedRegions(image, holes.mask, { maxRadius: result.config.maxHoleRadius })
    : leaveHolesUnrepaired(image.data, holes.mask, result.config.maxHoleRadius);

  const assets: AnimationDerivedAsset[] = [];
  const sourceReferenceProvenance: ProvenanceRecord = {
    kind: 'source-faithful',
    sourceAssetId: 'source',
    sourceSha256: sourceSha,
    operation: 'immutable source reference node',
    derivedFrom: [],
  };
  const repairedBackground = holes.pixelCount > 0 && result.config.reconstructBackground;
  const backgroundProvenance: ProvenanceRecord = {
    kind: repairedBackground ? 'manually-repaired' : 'deterministic-heuristic',
    sourceAssetId: 'source',
    sourceSha256: sourceSha,
    operation: repairedBackground
      ? `background plate: bounded nearby-pixel fill (r=${result.config.maxHoleRadius}) for ${holes.pixelCount} exposed pixels; ${reconstruction.unresolvedPixels} unresolved`
      : holes.pixelCount > 0
        ? `background plate: ${holes.pixelCount} exposed hole pixels left unrepaired and transparent because optional inpainting was disabled`
        : 'background plate preserved from source',
    derivedFrom: ['source', 'holes:exposed'],
    notes: repairedBackground
      ? 'Filled pixels are derived inference/cloning from nearby visible source pixels, not recovered hidden truth.'
      : holes.pixelCount > 0
        ? 'Exposed regions are explicitly unresolved/transparent; no pixels were reconstructed or replaced.'
        : undefined,
  };
  const bgAssetId = `asset:bg-${sourceSha.slice(0, 8)}:rgba`;
  assets.push({
    id: bgAssetId,
    role: 'background',
    width: image.width,
    height: image.height,
    channels: 4,
    data: reconstruction.rgba,
    provenance: backgroundProvenance,
  });

  const nodes: ObjectNode[] = [];
  const referenceVisible = input.includeReference === true;
  nodes.push({
    id: 'node:source',
    name: 'Original composite',
    category: 'background',
    role: 'reference',
    parentId: null,
    children: [],
    visible: referenceVisible,
    locked: true,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: image.width / 2, y: image.height / 2 },
    depth: 0,
    bounds: { x: 0, y: 0, width: image.width, height: image.height },
    sourceAssetId: 'source',
    derivedAssetIds: [],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 0,
    rigId: null,
    provenance: sourceReferenceProvenance,
    confidence: 1,
    validationState: 'approved',
  });
  nodes.push({
    id: `node:bg-${sourceSha.slice(0, 8)}`,
    name: reconstruction.unresolvedPixels > 0 ? 'Reconstructed background (incomplete)' : 'Reconstructed background',
    category: 'background',
    role: 'background',
    parentId: null,
    children: [],
    visible: true,
    locked: true,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: image.width / 2, y: image.height / 2 },
    depth: 0,
    bounds: { x: 0, y: 0, width: image.width, height: image.height },
    sourceAssetId: 'source',
    derivedAssetIds: [bgAssetId],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 1,
    rigId: null,
    provenance: backgroundProvenance,
    confidence: reconstruction.unresolvedPixels > 0 ? 0.4 : 0.78,
    validationState: reconstruction.unresolvedPixels > 0 ? 'needs-correction' : 'unreviewed',
    extraction: { method: result.colorKey.settings.enabled ? 'color-key' : 'manual' },
    userCorrected: false,
  });

  const approvedSorted = [...approved].sort((a, b) => a.zIndex - b.zIndex || b.depth - a.depth || a.id.localeCompare(b.id));
  for (const proposal of approvedSorted) {
    const slug = `${sourceSha.slice(0, 8)}-${proposal.nodeId.slice(-2)}`;
    const rgbaAssetId = `asset:obj-${slug}:rgba`;
    const maskAssetId = `asset:obj-${slug}:mask`;
    const provenance: ProvenanceRecord = {
      ...proposal.provenance,
      derivedFrom: ['source'],
    };
    assets.push({
      id: rgbaAssetId,
      role: 'rgba',
      width: image.width,
      height: image.height,
      channels: 4,
      data: buildObjectRgba(image, result.colorKey, proposal.mask),
      provenance,
    });
    assets.push({
      id: maskAssetId,
      role: 'mask',
      width: image.width,
      height: image.height,
      channels: 1,
      data: new Uint8Array(proposal.mask),
      provenance,
    });
    nodes.push({
      id: proposal.nodeId,
      name: proposal.name,
      category: proposal.category,
      role: 'object',
      parentId: null,
      children: [],
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      pivot: {
        x: proposal.bounds.x + proposal.bounds.width / 2,
        y: proposal.bounds.y + proposal.bounds.height / 2,
      },
      depth: proposal.depth,
      bounds: { ...proposal.bounds },
      sourceAssetId: 'source',
      derivedAssetIds: [rgbaAssetId],
      maskAssetId,
      depthAssetId: null,
      zIndex: 2 + proposal.zIndex,
      rigId: null,
      provenance,
      confidence: proposal.confidence,
      validationState: 'approved',
      extraction: {
        method: result.colorKey.settings.enabled
          ? 'color-key'
          : result.config.prompt.point
            ? 'user-point'
            : result.config.prompt.box
              ? 'user-box'
              : 'alpha-components',
        ...(result.config.prompt.text ? { prompt: result.config.prompt.text } : {}),
        proposalId: proposal.id,
        ...(result.colorKey.settings.enabled
          ? {
              colorKey: {
                color: result.colorKey.settings.keyColor,
                tolerance: result.colorKey.settings.tolerance,
                softness: result.colorKey.settings.softness,
                spillRemoval: result.colorKey.settings.spillRemoval,
              },
            }
          : {}),
      },
      userCorrected: false,
    });
  }

  const scene: AnimationScene = createAnimationScene({
    id: input.sceneId,
    width: image.width,
    height: image.height,
    frameRate: 24,
    duration: 5,
    sourceSha256: sourceSha,
    generator: 'FabPoser v0.10 deterministic extraction prototype',
  });
  scene.nodes = nodes;
  const bundle = { scene, assets };
  return sanitizeAnimationBundle(bundle, {
    width: image.width,
    height: image.height,
    sourceSha256: sourceSha,
  });
}
