import { describe, expect, it } from 'vitest';
import { isSoftwareWebGpuAdapter } from './gpuAdapter';

describe('WebGPU adapter preflight classification', () => {
  it('accepts hardware adapters from common GPU vendors', () => {
    expect(isSoftwareWebGpuAdapter({ info: { vendor: 'amd', architecture: 'rdna-2' } })).toBe(false);
    expect(isSoftwareWebGpuAdapter({ info: { vendor: 'nvidia', architecture: 'ampere' } })).toBe(false);
    expect(isSoftwareWebGpuAdapter({ info: { vendor: 'intel', architecture: 'gen-12lp' } })).toBe(false);
    expect(isSoftwareWebGpuAdapter({ info: { vendor: 'apple', architecture: 'metal-3' } })).toBe(false);
  });

  it('rejects WARP, SwiftShader, llvmpipe, fallback and missing adapters', () => {
    expect(isSoftwareWebGpuAdapter({ info: { vendor: 'microsoft', architecture: 'warp' } })).toBe(true);
    expect(isSoftwareWebGpuAdapter({ info: { vendor: 'google', architecture: 'swiftshader' } })).toBe(true);
    expect(isSoftwareWebGpuAdapter({ info: { description: 'llvmpipe (LLVM 17)' } })).toBe(true);
    expect(isSoftwareWebGpuAdapter({ info: { device: 'Microsoft Basic Render Driver' } })).toBe(true);
    expect(isSoftwareWebGpuAdapter({ isFallbackAdapter: true, info: { vendor: 'amd', architecture: 'rdna-2' } })).toBe(true);
    expect(isSoftwareWebGpuAdapter(null)).toBe(true);
    expect(isSoftwareWebGpuAdapter(undefined)).toBe(true);
    expect(isSoftwareWebGpuAdapter({})).toBe(false);
  });
});
