import { describe, expect, it } from 'vitest';
import {
  DEPTH_MODELS,
  DOWNLOADABLE_MODEL_IDS,
  INTEGRATED_MODELS,
  defaultInputSizeFor,
  getModel,
  inputSizesFor,
  modelsForPreset,
} from './registry';

describe('model registry', () => {
  it('pins every downloadable model file with a URL, byte size and 64-hex SHA-256', () => {
    for (const id of DOWNLOADABLE_MODEL_IDS) {
      const m = getModel(id)!;
      expect(m.evaluationStatus).toBe('integrated');
      expect(m.files.length).toBeGreaterThan(0);
      for (const f of m.files) {
        expect(f.url).toMatch(/^https:\/\//);
        expect(f.bytes).toBeGreaterThan(1000);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(m.weightsLicense.length).toBeGreaterThan(3);
      expect(m.codeLicense.length).toBeGreaterThan(3);
      expect(m.revision.length).toBeGreaterThan(5);
    }
  });

  it('keeps provider artifacts accurate: DA2 FP16 is WebGPU-only, quantized is WASM', () => {
    const fp16 = getModel('da2-vits-fp16')!;
    const quant = getModel('da2-vits-quant')!;
    expect(fp16.precision).toBe('fp16');
    expect(fp16.providers).toEqual(['webgpu']);
    expect(fp16.files[0].sha256).toBe('2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04');
    expect(fp16.files[0].bytes).toBe(49642442);
    expect(quant.precision).toBe('int8-dynamic');
    expect(quant.providers).toEqual(['wasm']);
    expect(quant.files[0].sha256).toBe('df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22');
  });

  it('integrates DA3 Small with external-data ONNX files and 504px (multiple of 14)', () => {
    const da3 = getModel('da3-small-onnx')!;
    expect(da3.family).toBe('da3');
    expect(da3.precision).toBe('fp32');
    expect(da3.inputSizes).toEqual([504]);
    expect(da3.inputSizes.every((s) => s % 14 === 0)).toBe(true);
    expect(da3.files.map((f) => f.role).sort()).toEqual(['external-data', 'model']);
    expect(da3.files.find((f) => f.role === 'external-data')?.externalPath).toBe('model.onnx_data');
    expect(modelsForPreset('balanced').map((m) => m.id)).toEqual(['da3-small-onnx']);
  });

  it('reports Tiefling-compatible default input sizes and excludes unvalidated candidates from downloads', () => {
    expect(defaultInputSizeFor('da2-vits-fp16', true)).toBe(1024);
    expect(defaultInputSizeFor('da2-vits-fp16', false)).toBe(512);
    expect(defaultInputSizeFor('da3-small-onnx', true)).toBe(504);
    expect(inputSizesFor('da3-small-onnx')).toEqual([504]);
    for (const m of DEPTH_MODELS.filter((x) => x.evaluationStatus !== 'integrated')) {
      expect(m.files).toEqual([]);
      expect(DOWNLOADABLE_MODEL_IDS).not.toContain(m.id);
      expect(m.evaluationReason && m.evaluationReason.length > 10).toBe(true);
    }
    const anime = getModel('seethrough-marigold-depth')!;
    expect(anime.preset).toBe('anime');
    expect(anime.evaluationStatus).toBe('excluded');
    expect(anime.weightsLicense).toMatch(/OpenRAIL/);
    expect(getModel('apple-depth-pro-2')!.weightsLicense).toMatch(/non-commercial/i);
    expect(getModel('marigold-v2')!.evaluationReason).toMatch(/17 GB/);
    expect(INTEGRATED_MODELS.length).toBe(3);
  });
});
