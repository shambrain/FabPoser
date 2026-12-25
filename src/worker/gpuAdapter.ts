// Pure WebGPU adapter classification shared by the depth worker and tests.
// Software rasterizers (WARP, SwiftShader, llvmpipe, etc.) can expose an
// adapter but are far too slow for reliable interactive FP16 inference, so the
// app prefers its portable WASM fallback instead of hanging on validation.
export interface WebGpuAdapterInfoLike {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
}

export interface WebGpuAdapterLike {
  isFallbackAdapter?: boolean;
  info?: WebGpuAdapterInfoLike | null;
}

const SOFTWARE_ADAPTER_RE = /warp|swiftshader|llvmpipe|lavapipe|software|basic render/i;

export function isSoftwareWebGpuAdapter(adapter: WebGpuAdapterLike | null | undefined): boolean {
  if (!adapter) return true;
  if (adapter.isFallbackAdapter === true) return true;
  const info = adapter.info ?? {};
  const text = [info.vendor, info.architecture, info.device, info.description]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ');
  return SOFTWARE_ADAPTER_RE.test(text);
}
