import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEPTH_MODELS,
  SEETHROUGH_MODEL_REGISTRY,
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
        expect(f.url).toContain(m.revision);
        expect(f.bytes).toBeGreaterThan(1000);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(m.weightsLicense.length).toBeGreaterThan(3);
      expect(m.codeLicense.length).toBeGreaterThan(3);
      expect(m.revision.length).toBeGreaterThan(5);
    }
  });

  it('keeps the host-side pinned native download catalog in sync with the TypeScript registry', () => {
    const catalog = JSON.parse(readFileSync(join(process.cwd(), 'desktop', 'FabPoser.Desktop', 'model-catalog.json'), 'utf8')) as {
      models: Record<
        string,
        {
          revision: string;
          modelName: string;
          license: string;
          files: Array<{ file: string; url: string; bytes: number; sha256: string; role?: string; externalPath?: string }>;
        }
      >;
    };
    expect(Object.keys(catalog.models).sort()).toEqual([...DOWNLOADABLE_MODEL_IDS].sort());
    for (const id of DOWNLOADABLE_MODEL_IDS) {
      const model = getModel(id)!;
      expect(catalog.models[id].revision).toBe(model.revision);
      expect(catalog.models[id].modelName).toBe(model.name);
      expect(catalog.models[id].license).toBe(`${model.codeLicense} / ${model.weightsLicense}`);
      expect(catalog.models[id].files).toEqual(
        model.files.map((f) => ({
          file: f.file,
          url: f.url,
          bytes: f.bytes,
          sha256: f.sha256,
          role: f.role,
          ...(f.externalPath ? { externalPath: f.externalPath } : {}),
        })),
      );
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
    expect(defaultInputSizeFor('apple-depth-pro-2', true)).toBe(0);
    expect(inputSizesFor('apple-depth-pro-2')).toEqual([]);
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
  it('pins exact See-through upstream/model provenance in the registry without downloadable weights', () => {
    expect(SEETHROUGH_MODEL_REGISTRY).toHaveLength(6);
    const byKey = Object.fromEntries(SEETHROUGH_MODEL_REGISTRY.map((m) => [m.key, m]));
    expect(byKey['seethrough-marigold']).toMatchObject({
      repository: 'https://huggingface.co/layerdifforg/seethroughv0.0.1_marigold',
      revision: '4f4ffc46050b6feb764b628859968a26e76e6b6a',
      bundled: false,
      automaticDownload: false,
      installPolicy: 'explicit-pinned-manual-only',
    });
    expect(byKey['seethrough-marigold-nf4'].revision).toBe('e53b344b5aa5beec7c141bd5601decaaff0898c9');
    expect(byKey['seethrough-marigold-nf4'].weightFiles).toHaveLength(3);
    expect(byKey['seethrough-layerdiff3d'].revision).toBe('4477e6ce529bc6a141732e1a55a4932176db3b89');
    expect(byKey['seethrough-layerdiff3d-nf4'].revision).toBe('96f9311ff449dc86cfaba101ce4dfb4fd4958b80');
    expect(byKey['seethrough-layerdiff3d-nf4'].weightFiles.map((f) => f.file)).toEqual([
      'text_encoder/model.safetensors',
      'text_encoder_2/model.safetensors',
      'trans_vae/diffusion_pytorch_model.safetensors',
      'unet/diffusion_pytorch_model.safetensors',
      'vae/diffusion_pytorch_model.safetensors',
    ]);
    expect(byKey['seethrough-l2d-sam-iter2'].revision).toBe('0b0608310fb7a89e32ecd7397147a249540cf1e7');
    expect(byKey['seethrough-l2d-sam-iter2'].weightFiles[0]).toMatchObject({
      file: 'checkpoint-18000.pt',
      sha256: 'dda82b916f6c340bc5a6c3a077ff1214f9906906abe3707b1076d55b508f253f',
    });
    expect(byKey['seethrough-code'].codeLicense).toContain('Apache-2.0');
    expect(byKey['seethrough-code'].weightsLicense).toMatch(/^n\/a/);
    expect(byKey['seethrough-marigold-nf4'].codeLicense).toContain('Apache-2.0');
    expect(byKey['seethrough-marigold-nf4'].weightsLicense).toContain('OpenRAIL++-M');
    expect(byKey['seethrough-marigold-nf4'].weightsLicense).not.toBe(byKey['seethrough-marigold-nf4'].inheritedRestrictions);
    expect(byKey['seethrough-layerdiff3d-nf4'].weightsLicense).toContain('LayerDiffuse');
    for (const m of SEETHROUGH_MODEL_REGISTRY) {
      expect(m.inheritedRestrictions.length).toBeGreaterThan(20);
      expect(m.codeLicense.length).toBeGreaterThan(3);
      expect(m.weightsLicense.length).toBeGreaterThan(3);
      expect(existsSync(join(process.cwd(), m.licenseFile))).toBe(true);
      if (m.noticeFile) expect(existsSync(join(process.cwd(), m.noticeFile))).toBe(true);
      for (const f of m.weightFiles) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(getModel('seethrough-marigold-depth')!.revision).toBe('4f4ffc46050b6feb764b628859968a26e76e6b6a');
    expect(DOWNLOADABLE_MODEL_IDS).not.toContain('seethrough-marigold-depth');
    expect(SEETHROUGH_MODEL_REGISTRY.every((m) => m.bundled === false && m.automaticDownload === false)).toBe(true);
  });
});
