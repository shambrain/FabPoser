import { decodePng, isPngBytes, PngUnsupportedError } from './png';
import { sha256Hex } from './sha256';

export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_IMAGE_PIXELS = 32_000_000;

export class ImageImportError extends Error {
  code: 'UNSUPPORTED_TYPE' | 'TOO_LARGE' | 'DECODE_FAILED' | 'EMPTY';
  constructor(code: ImageImportError['code'], message: string) {
    super(message);
    this.name = 'ImageImportError';
    this.code = code;
  }
}

export interface DecodedSourceImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  mime: string;
  bytes: Uint8Array;
  sha256: string;
  /** True when RGBA came from the exact 8-bit PNG decoder (unpremultiplied, lossless). */
  pngExact: boolean;
}

const SUPPORTED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

export function normalizeMime(fileName: string, mime: string): string {
  const m = (mime || '').toLowerCase();
  if (SUPPORTED_MIME.has(m)) return m;
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return m || 'application/octet-stream';
}

export function validateDimensions(width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new ImageImportError('DECODE_FAILED', 'The image has invalid dimensions.');
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION || width * height > MAX_IMAGE_PIXELS) {
    throw new ImageImportError(
      'TOO_LARGE',
      `Image is ${width}×${height}. FabPoser supports up to ${MAX_IMAGE_DIMENSION} px per side and ${(MAX_IMAGE_PIXELS / 1_000_000).toFixed(
        0,
      )} MP.`,
    );
  }
}

async function decodeWithBrowser(bytes: Uint8Array, mime: string): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  if (typeof createImageBitmap !== 'function') {
    throw new ImageImportError('DECODE_FAILED', 'Browser image decoder is unavailable.');
  }
  let bitmap: ImageBitmap;
  try {
    const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime });
    bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    throw new ImageImportError('DECODE_FAILED', 'Could not decode this image. The file may be corrupt or unsupported.');
  }
  try {
    validateDimensions(bitmap.width, bitmap.height);
    const { width, height } = bitmap;
    let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
    let canvas: OffscreenCanvas | HTMLCanvasElement;
    if (typeof OffscreenCanvas !== 'undefined') {
      canvas = new OffscreenCanvas(width, height);
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    } else {
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!ctx) throw new ImageImportError('DECODE_FAILED', '2D canvas context is unavailable.');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, width, height).data;
    return { width, height, rgba: new Uint8Array(data.buffer.slice(0)) };
  } finally {
    bitmap.close();
  }
}

/**
 * Decode an imported image file. PNGs use the exact decoder when possible so
 * semi-transparent pixels are kept without canvas premultiplication rounding.
 */
export async function decodeSourceImage(input: { bytes: Uint8Array; name: string; mime: string }): Promise<DecodedSourceImage> {
  const mime = normalizeMime(input.name, input.mime);
  if (input.bytes.length === 0) throw new ImageImportError('EMPTY', 'The file is empty.');
  if (!SUPPORTED_MIME.has(mime)) {
    throw new ImageImportError('UNSUPPORTED_TYPE', `Unsupported file type "${mime || 'unknown'}". Use PNG, JPEG or WebP.`);
  }
  const sha256 = await sha256Hex(input.bytes);
  let decoded: { width: number; height: number; rgba: Uint8Array } | null = null;
  let pngExact = false;
  if (mime === 'image/png' || isPngBytes(input.bytes)) {
    try {
      const png = await decodePng(input.bytes);
      decoded = { width: png.width, height: png.height, rgba: png.rgba };
      pngExact = true;
    } catch (err) {
      if (!(err instanceof PngUnsupportedError)) throw err;
      // fall through to browser decoder for unsupported PNG variants
    }
  }
  if (!decoded) {
    decoded = await decodeWithBrowser(input.bytes, mime);
  }
  validateDimensions(decoded.width, decoded.height);
  if (decoded.rgba.length !== decoded.width * decoded.height * 4) {
    throw new ImageImportError('DECODE_FAILED', 'Decoded pixel buffer has an unexpected length.');
  }
  return {
    width: decoded.width,
    height: decoded.height,
    rgba: decoded.rgba,
    mime,
    bytes: input.bytes,
    sha256,
    pngExact,
  };
}

export async function decodeSourceFromProject(input: { bytes: Uint8Array; name: string; mime: string }): Promise<DecodedSourceImage> {
  return decodeSourceImage(input);
}

/**
 * Decode a custom depth-map image (grayscale or color/Turbo) via the browser
 * decoder; depth maps are allowed to be any supported image type.
 */
export async function decodeDepthImage(
  bytes: Uint8Array,
  name: string,
  mime: string,
): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const normalized = normalizeMime(name, mime);
  if (bytes.length === 0) throw new ImageImportError('EMPTY', 'The depth map file is empty.');
  if (!SUPPORTED_MIME.has(normalized)) {
    throw new ImageImportError('UNSUPPORTED_TYPE', `Unsupported depth map type "${normalized || 'unknown'}". Use PNG, JPEG or WebP.`);
  }
  let decoded: { width: number; height: number; rgba: Uint8Array } | null = null;
  if (isPngBytes(bytes)) {
    try {
      const png = await decodePng(bytes);
      decoded = { width: png.width, height: png.height, rgba: png.rgba };
    } catch (err) {
      if (!(err instanceof PngUnsupportedError)) throw err;
    }
  }
  if (!decoded) decoded = await decodeWithBrowser(bytes, normalized);
  validateDimensions(decoded.width, decoded.height);
  return decoded;
}
