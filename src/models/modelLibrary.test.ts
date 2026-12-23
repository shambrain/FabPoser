import { describe, expect, it } from 'vitest';
import {
  buildModelLibraryEntries,
  filterModelLibraryEntries,
  modelIdsWithPartials,
  modelCompatibilityFor,
  modelLibraryCounts,
  type ModelLibraryFilter,
} from './modelLibrary';
import { SEETHROUGH_MODEL_REGISTRY } from './registry';
import type { HardwareCapabilityReport } from './hardwareCapability';

const baseFilter: ModelLibraryFilter = {
  query: '',
  status: 'all',
  family: 'all',
  provider: 'all',
};

function capability(overrides: Partial<HardwareCapabilityReport['facts']> = {}): HardwareCapabilityReport {
  return {
    profiles: [],
    editor: { available: true, label: 'Editor ready', warnings: [] },
    ai: { available: true, backend: 'onnx-wasm', label: 'WASM', warnings: [] },
    warnings: [],
    facts: {
      gpuNames: [],
      hasGpu: true,
      lowMemory: false,
      webglAvailable: true,
      webgpuAdapterAvailable: true,
      webgpuValidated: false,
      modelInstalled: false,
      remoteComputeAvailable: false,
      ...overrides,
    },
  };
}

describe('model library catalogue projection', () => {
  it('exposes every depth and See-through registry entry without duplicating metadata', () => {
    const entries = buildModelLibraryEntries();
    expect(entries.filter((e) => e.category === 'depth')).toHaveLength(7);
    expect(entries.filter((e) => e.category === 'worker-component')).toHaveLength(SEETHROUGH_MODEL_REGISTRY.length);
    const da3 = entries.find((e) => e.id === 'da3-small-onnx')!;
    expect(da3.revision).toBe('0b6a7f3bf5595f9950b91389e0da3a0de130324c');
    expect(da3.files.map((f) => f.sha256)).toEqual([
      '396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a',
      '802bb24741e67f5bb2b369fc64d40afe11439cc895d676d658d65cfb75c9860f',
    ]);
    expect(da3.diskRequirementBytes).toBe(640691 + 104702464);
    expect(da3.diskRequiredWithHeadroomBytes).toBe(640691 + 104702464 + 32 * 1024 * 1024);
    expect(da3.codeLicense).toContain('Apache-2.0');
    expect(da3.weightsLicense).toContain('DA3-SMALL');
    expect(da3.installable).toBe(true);

    const apple = entries.find((e) => e.id === 'apple-depth-pro-2')!;
    expect(apple.family).toBe('research');
    expect(apple.preprocess).toMatch(/not applicable/i);
    expect(apple.installable).toBe(false);
    expect(apple.baseStatus).toBe('excluded');
    expect(apple.weightsLicense).toMatch(/non-commercial/i);
    expect(apple.evaluationReason).toMatch(/restricts weights/i);

    const worker = entries.find((e) => e.id === 'worker:seethrough-layerdiff3d-nf4')!;
    expect(worker.baseStatus).toBe('requires-external-worker');
    expect(worker.installable).toBe(false);
    expect(worker.externalWorkerRequired).toBe(true);
    expect(worker.codeLicense).toContain('Apache-2.0');
    expect(worker.weightsLicense).toContain('LayerDiffuse');
    expect(worker.inheritedRestrictions?.length).toBeGreaterThan(20);
  });

  it('marks installed and downloadable depth models without making excluded entries installable', () => {
    const entries = buildModelLibraryEntries({ 'da2-vits-quant': true });
    const quant = entries.find((e) => e.id === 'da2-vits-quant')!;
    expect(quant.installed).toBe(true);
    expect(quant.installable).toBe(true);
    const unavailable = entries.find((e) => e.id === 'da3-mono-large-onnx')!;
    expect(unavailable.baseStatus).toBe('unavailable');
    expect(unavailable.installable).toBe(false);
  });
});

describe('model library search and filters', () => {
  const entries = buildModelLibraryEntries();

  it('searches names, tasks, IDs, families, revisions, licences and metadata', () => {
    for (const query of [
      'da2-vits-fp16',
      'huggingface',
      'marigold',
      'OpenRAIL',
      '4f4ffc46050b6feb764b628859968a26e76e6b6a',
      'LayerDiffuse',
      'metric depth',
    ]) {
      const result = filterModelLibraryEntries(entries, { ...baseFilter, query }, new Set());
      expect(result.length, query).toBeGreaterThan(0);
      expect(
        result.every((entry) =>
          JSON.stringify({
            name: entry.name,
            id: entry.id,
            task: entry.task,
            family: entry.family,
            revision: entry.revision,
            repository: entry.repository,
            licenses: [entry.codeLicense, entry.weightsLicense, entry.inheritedRestrictions],
            limitations: entry.limitations,
          })
            .toLowerCase()
            .includes(query.toLowerCase()),
        ),
        query,
      ).toBe(true);
    }
  });

  it('filters installed, available, downloading, partial, unavailable and research/excluded entries', () => {
    const installed = new Set(['da2-vits-quant']);
    const downloading = new Set(['da2-vits-fp16']);
    const partial = new Set(['da3-small-onnx']);
    expect(
      filterModelLibraryEntries(entries, { ...baseFilter, status: 'installed' }, downloading, partial, installed).map((e) => e.id),
    ).toEqual(['da2-vits-quant']);
    expect(
      filterModelLibraryEntries(entries, { ...baseFilter, status: 'downloading' }, downloading, partial, installed).map((e) => e.id),
    ).toEqual(['da2-vits-fp16']);
    expect(
      filterModelLibraryEntries(entries, { ...baseFilter, status: 'partial' }, downloading, partial, installed).map((e) => e.id),
    ).toEqual(['da3-small-onnx']);
    const available = filterModelLibraryEntries(entries, { ...baseFilter, status: 'available' }, downloading, partial, installed);
    expect(available.every((e) => e.installable && !e.installed && e.baseStatus === 'available')).toBe(true);
    expect(available.map((e) => e.id)).not.toContain('da2-vits-quant');
    const unavailable = filterModelLibraryEntries(entries, { ...baseFilter, status: 'unavailable' }, downloading, partial, installed);
    expect(unavailable.map((e) => e.id)).toContain('da3-mono-large-onnx');
    expect(unavailable.every((e) => !e.installable)).toBe(true);
    const excluded = filterModelLibraryEntries(entries, { ...baseFilter, status: 'excluded' }, downloading, partial, installed);
    expect(excluded.map((e) => e.id)).toEqual(
      expect.arrayContaining(['seethrough-marigold-depth', 'apple-depth-pro-2', 'worker:seethrough-code']),
    );
    expect(excluded.every((e) => !e.installable)).toBe(true);
  });

  it('filters by family and provider/runtime', () => {
    expect(filterModelLibraryEntries(entries, { ...baseFilter, family: 'da3' }, new Set()).every((e) => e.family === 'da3')).toBe(true);
    expect(filterModelLibraryEntries(entries, { ...baseFilter, provider: 'webgpu' }, new Set()).map((e) => e.id)).toEqual(
      expect.arrayContaining(['da2-vits-fp16', 'da3-small-onnx']),
    );
    expect(filterModelLibraryEntries(entries, { ...baseFilter, provider: 'wasm' }, new Set()).map((e) => e.id)).toEqual(
      expect.arrayContaining(['da2-vits-quant', 'da3-small-onnx']),
    );
    expect(
      filterModelLibraryEntries(entries, { ...baseFilter, provider: 'external-worker' }, new Set()).every((e) => e.externalWorkerRequired),
    ).toBe(true);
  });

  it('counts integrated, installed, available, active and external-worker entries truthfully', () => {
    const counts = modelLibraryCounts(entries, new Set(['da2-vits-fp16']), new Set(['da2-vits-quant']), new Set());
    expect(counts.integrated).toBe(3);
    expect(counts.installed).toBe(1);
    expect(counts.activeDownloads).toBe(1);
    expect(counts.externalWorker).toBe(SEETHROUGH_MODEL_REGISTRY.length);
    expect(counts.available).toBe(1);
    expect(counts.excludedOrUnavailable).toBeGreaterThanOrEqual(10);
  });
});

describe('model compatibility reporting', () => {
  const entries = buildModelLibraryEntries();
  it('never claims GPU compatibility from a vendor string alone', () => {
    const fp16 = entries.find((e) => e.id === 'da2-vits-fp16')!;
    expect(modelCompatibilityFor(fp16, capability({ webgpuAdapterAvailable: false, webgpuValidated: false })).state).toBe('unavailable');
    expect(modelCompatibilityFor(fp16, capability({ webgpuAdapterAvailable: true, webgpuValidated: false })).state).toBe('experimental');
    expect(modelCompatibilityFor(fp16, capability({ webgpuAdapterAvailable: true, webgpuValidated: true })).state).toBe(
      'capability-validated',
    );
    const quant = entries.find((e) => e.id === 'da2-vits-quant')!;
    expect(modelCompatibilityFor(quant, capability({ webgpuAdapterAvailable: false })).state).toBe('fallback');
    const da3 = entries.find((e) => e.id === 'da3-small-onnx')!;
    expect(modelCompatibilityFor(da3, capability({ webgpuAdapterAvailable: false })).state).toBe('fallback');
    const worker = entries.find((e) => e.id === 'worker:seethrough-code')!;
    expect(modelCompatibilityFor(worker, capability())).toMatchObject({ state: 'requires-external-worker' });
    const apple = entries.find((e) => e.id === 'apple-depth-pro-2')!;
    expect(modelCompatibilityFor(apple, capability())).toMatchObject({ state: 'unavailable' });
  });
  it('maps native partial file names with .part suffix to the owning model rather than double-suffixing', () => {
    const entries = buildModelLibraryEntries();
    expect([...modelIdsWithPartials(entries, ['depthanythingv2_model_fp16.onnx.part'])]).toEqual(['da2-vits-fp16']);
    expect([...modelIdsWithPartials(entries, ['depthanythingv2-vits-dynamic-quant.onnx.part'])]).toEqual(['da2-vits-quant']);
    expect([...modelIdsWithPartials(entries, ['unrelated.onnx.part'])]).toEqual([]);
  });
});
