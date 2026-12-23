import { describe, expect, it } from 'vitest';
import { classifyHardwareCapabilities, type HardwareCapabilityInput } from './hardwareCapability';

const GiB = 1024 ** 3;

function input(overrides: Partial<HardwareCapabilityInput> = {}): HardwareCapabilityInput {
  return {
    os: { name: 'Windows 10', version: '10.0.19045', architecture: 'x64' },
    cpu: { logicalProcessors: 12, architecture: 'x64', features: ['x64', 'avx2'] },
    totalRamBytes: 31.1 * GiB,
    freeDiskBytes: 72 * GiB,
    gpus: [],
    webglAvailable: true,
    webgpu: { adapterAvailable: false, validated: false },
    onnx: { wasmAvailable: true, webgpuAvailable: false, modelInstalled: false },
    nativeWorker: { available: false },
    ...overrides,
  };
}

function active(report: ReturnType<typeof classifyHardwareCapabilities>) {
  return report.profiles.filter((p) => p.active).map((p) => p.id);
}

describe('hardware capability registry', () => {
  it('records AMD ROCm only from a real worker probe and keeps community state', () => {
    const report = classifyHardwareCapabilities(
      input({
        gpus: [
          {
            name: 'AMD Radeon RX 6700 XT',
            vendor: 'AMD',
            driverVersion: '32.0.21045.35002',
            adapterRamBytes: 12 * GiB,
          },
        ],
        nativeWorker: {
          available: true,
          backend: 'rocm',
          evidence: 'real-probe',
          deviceName: 'AMD Radeon RX 6700 XT (gfx1031)',
          vendorListed: false,
          quantization: 'nf4',
        },
      }),
    );
    expect(active(report)).toContain('amd-supported-gpu');
    expect(active(report)).toContain('remote-compute-available');
    expect(report.ai).toMatchObject({ available: true, backend: 'rocm-worker' });
    expect(report.profiles.find((p) => p.id === 'amd-supported-gpu')?.state).toBe('capability-validated-community');
    expect(report.editor.available).toBe(true);
  });

  it('classifies NVIDIA CUDA and Intel XPU only when the worker probe passed', () => {
    const nvidia = classifyHardwareCapabilities(
      input({
        gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA', driverVersion: '570.1' }],
        nativeWorker: { available: true, backend: 'cuda', evidence: 'real-probe', deviceName: 'RTX 4070', vendorListed: true },
      }),
    );
    expect(active(nvidia)).toContain('nvidia-supported-gpu');
    expect(nvidia.ai.backend).toBe('cuda-worker');

    const intel = classifyHardwareCapabilities(
      input({
        gpus: [{ name: 'Intel Arc A770', vendor: 'Intel', driverVersion: '1.2.3' }],
        nativeWorker: { available: true, backend: 'xpu', evidence: 'real-probe', deviceName: 'Arc A770' },
      }),
    );
    expect(active(intel)).toContain('intel-gpu');
    expect(intel.ai.backend).toBe('xpu-worker');
    expect(intel.profiles.find((p) => p.id === 'intel-gpu')?.state).toBe('experimental');
  });

  it('never marks a vendor GPU supported from the name alone and falls back to ONNX WASM', () => {
    const report = classifyHardwareCapabilities(
      input({
        gpus: [{ name: 'AMD Radeon RX 6700 XT', vendor: 'AMD', driverVersion: '32.0.21045.35002' }],
        webgpu: { adapterAvailable: true, validated: false, adapterName: 'AMD Radeon RX 6700 XT', reason: 'model probe unavailable' },
        onnx: { wasmAvailable: true, webgpuAvailable: true, modelInstalled: true },
      }),
    );
    expect(active(report)).toContain('unsupported-accelerator');
    expect(active(report)).not.toContain('amd-supported-gpu');
    expect(report.ai).toMatchObject({ available: true, backend: 'onnx-wasm' });
    expect(report.warnings.join(' ')).toMatch(/not validated|fallback/i);
  });

  it('treats a WebGPU adapter without a validated operation probe as unvalidated', () => {
    const report = classifyHardwareCapabilities(
      input({
        gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA' }],
        webgpu: { adapterAvailable: true, validated: false, adapterName: 'RTX 4070' },
        onnx: { wasmAvailable: true, webgpuAvailable: true, modelInstalled: true },
      }),
    );
    expect(active(report)).not.toContain('nvidia-supported-gpu');
    expect(report.ai.backend).toBe('onnx-wasm');
  });

  it('supports GPU ONNX WebGPU only after a real validated inference probe and installed model', () => {
    const report = classifyHardwareCapabilities(
      input({
        gpus: [{ name: 'AMD Radeon RX 6700 XT', vendor: 'AMD' }],
        webgpu: { adapterAvailable: true, validated: true, adapterName: 'AMD Radeon RX 6700 XT' },
        onnx: { wasmAvailable: true, webgpuAvailable: true, modelInstalled: true },
      }),
    );
    expect(active(report)).toContain('amd-supported-gpu');
    expect(report.ai).toMatchObject({ available: true, backend: 'onnx-webgpu' });
    expect(report.profiles.find((p) => p.id === 'amd-supported-gpu')?.state).toBe('capability-validated-community');
  });

  it('keeps the editor usable on CPU-only systems and low-memory systems', () => {
    const cpu = classifyHardwareCapabilities(
      input({
        onnx: { wasmAvailable: true, webgpuAvailable: false, modelInstalled: true },
      }),
    );
    expect(active(cpu)).toContain('cpu-only');
    expect(cpu.ai).toMatchObject({ available: true, backend: 'onnx-wasm' });
    expect(cpu.editor.available).toBe(true);

    const low = classifyHardwareCapabilities(
      input({
        totalRamBytes: 4 * GiB,
        onnx: { wasmAvailable: true, webgpuAvailable: false, modelInstalled: true },
      }),
    );
    expect(active(low)).toContain('low-memory');
    expect(low.ai.available).toBe(false);
    expect(low.editor.available).toBe(true);
    expect(low.warnings.join(' ')).toMatch(/low memory/i);
  });

  it('reports no inference runtime while preserving full manual editing', () => {
    const report = classifyHardwareCapabilities(
      input({
        webglAvailable: false,
        onnx: { wasmAvailable: false, webgpuAvailable: false, modelInstalled: false },
      }),
    );
    expect(active(report)).toContain('no-inference-runtime');
    expect(report.ai.available).toBe(false);
    expect(report.editor.available).toBe(true);
  });

  it('reports remote compute even when the local machine has no GPU', () => {
    const report = classifyHardwareCapabilities(
      input({
        nativeWorker: {
          available: true,
          backend: 'cuda',
          evidence: 'real-probe',
          deviceName: 'Remote RTX 4090',
          vendorListed: true,
        },
      }),
    );
    expect(active(report)).toContain('remote-compute-available');
    expect(active(report)).toContain('nvidia-supported-gpu');
    expect(report.ai).toMatchObject({ available: true, backend: 'cuda-worker' });
    expect(report.editor.available).toBe(true);
  });

  it('labels Windows 10 22H2 as compatibility-only and does not imply security support', () => {
    const win10 = classifyHardwareCapabilities(
      input({
        os: { name: 'Windows 10 Pro 22H2 (build 19045)', version: '22H2 (build 19045)', architecture: 'x64' },
      }),
    );
    expect(win10.warnings.join(' ')).toMatch(/Windows 10 22H2.*compatibility target/i);
    expect(win10.warnings.join(' ')).toMatch(/standard support ended 2025-10-14/i);
    expect(win10.warnings.join(' ')).toMatch(/consumer ESU ended 2026-10-13/i);
    expect(win10.warnings.join(' ')).toMatch(/ESU/i);
    const win11 = classifyHardwareCapabilities(
      input({
        os: { name: 'Windows 11 Pro 24H2 (build 26100)', version: '24H2 (build 26100)', architecture: 'x64' },
      }),
    );
    expect(win11.warnings.join(' ')).not.toMatch(/compatibility target only/i);
  });
});
