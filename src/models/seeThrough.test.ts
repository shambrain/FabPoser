import { describe, expect, it } from 'vitest';
import {
  CURRENT_ENVIRONMENT,
  SEETHROUGH_BACKEND,
  SEETHROUGH_MODEL_PROVENANCE,
  SEETHROUGH_MODEL_REVISIONS,
  SEETHROUGH_MODEL_WEIGHT_FILES,
  SEETHROUGH_UPSTREAM_REVISION,
  createSeeThroughJobSpec,
  preflightSeeThrough,
  sceneFromSeeThroughOutput,
  validateSeeThroughOutput,
  verifySeeThroughWeights,
} from './seeThrough';
import { createDefaultScene } from '../state/editing';

describe('See-through integration boundary', () => {
  it('describes the adapter boundary with honest per-component licensing and no bundled weights or cloud upload', () => {
    expect(SEETHROUGH_BACKEND.id).toBe('seethrough');
    expect(SEETHROUGH_BACKEND.bundled).toBe(false);
    expect(SEETHROUGH_BACKEND.remoteUpload).toBe(false);
    expect(SEETHROUGH_BACKEND.revision).toBe(SEETHROUGH_UPSTREAM_REVISION);
    expect(SEETHROUGH_UPSTREAM_REVISION).toBe('fc4440db7c076518e313f378e28b1504e9886a95');
    expect(SEETHROUGH_MODEL_PROVENANCE).toHaveLength(6);
    expect(SEETHROUGH_MODEL_PROVENANCE.find((c) => c.component.includes('Marigold depth') && !c.component.includes('NF4'))!.revision).toBe(
      '4f4ffc46050b6feb764b628859968a26e76e6b6a',
    );
    expect(SEETHROUGH_MODEL_PROVENANCE.find((c) => c.component.includes('LayerDiff 3D') && !c.component.includes('NF4'))!.revision).toBe(
      '4477e6ce529bc6a141732e1a55a4932176db3b89',
    );
    expect(SEETHROUGH_MODEL_PROVENANCE.some((c) => 'noticeFile' in c && c.noticeFile.endsWith('NOTICE'))).toBe(true);
    const code = SEETHROUGH_BACKEND.components.find((c) => c.name === 'See-through code')!;
    expect(code.license).toBe('Apache-2.0');
    const marigold = SEETHROUGH_BACKEND.components.find((c) => c.name.includes('Marigold'))!;
    expect(marigold.license).toContain('Apache-2.0');
    expect(marigold.inheritedRestrictions).toContain('OpenRAIL++-M');
    const layerdiff = SEETHROUGH_BACKEND.components.find((c) => c.name.includes('LayerDiff'))!;
    expect(layerdiff.license).toContain('Apache-2.0');
    expect(layerdiff.inheritedRestrictions).toContain('Open RAIL++-M');
    expect(layerdiff.inheritedRestrictions).toContain('commercial use permitted');
    const parser = SEETHROUGH_BACKEND.components.find((c) => c.name.includes('Body-part'))!;
    expect(parser.license).toContain('Apache-2.0');
    expect(SEETHROUGH_BACKEND.pipeline).not.toMatch(/simple depth/);
    expect(SEETHROUGH_BACKEND.pipeline).toContain('LayerDiff 3D');
    expect(SEETHROUGH_BACKEND.components.every((c) => c.revision.length > 0 && c.repo.startsWith('https://'))).toBe(true);
    expect(SEETHROUGH_MODEL_REVISIONS.nf4).toEqual({
      layerdiff3d: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80',
      marigold: 'e53b344b5aa5beec7c141bd5601decaaff0898c9',
    });
    expect(SEETHROUGH_MODEL_REVISIONS.none.layerdiff3d).toBe('4477e6ce529bc6a141732e1a55a4932176db3b89');
    expect(SEETHROUGH_MODEL_WEIGHT_FILES['seethrough-layerdiff3d-nf4'][3]).toMatchObject({
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 2774123207,
      sha256: '854ce2d0cb639416b9e5eadf95c4eef3ce6ac00c3bb6eee7e7cf8034723b7565',
    });
  });

  it('fails preflight on the current Windows 10 + RX 6700 XT environment without guessing from VRAM', () => {
    const result = preflightSeeThrough({ ...CURRENT_ENVIRONMENT });
    expect(result.available).toBe(false);
    expect(result.reason).toMatch(/OS|GPU runtime|Python/);
    const gpuCheck = result.checks.find((c) => c.name.includes('GPU'))!;
    expect(gpuCheck.ok).toBe(false);
    expect(gpuCheck.detail).toContain('RX 6700 XT');
    // Windows 11 + CUDA + Python 3.12 isolated passes.
    const ok = preflightSeeThrough({
      platform: 'win32',
      osBuild: '22631',
      gpuName: 'NVIDIA RTX 4090',
      cudaAvailable: true,
      rocmValidated: false,
      pythonVersion: '3.12.8',
      isolatedEnvConfigured: true,
      weightsVerified: true,
    });
    expect(ok.available).toBe(true);
    expect(ok.reason).toBeNull();
    // Windows 11 with no CUDA and unvalidated ROCm still fails (no assumption from VRAM).
    const noGpu = preflightSeeThrough({
      platform: 'win32',
      osBuild: '22631',
      gpuName: 'RX 6700 XT',
      cudaAvailable: false,
      rocmValidated: false,
      pythonVersion: '3.12.8',
      isolatedEnvConfigured: true,
    });
    expect(noGpu.available).toBe(false);
    // Linux with validated ROCm passes.
    const linux = preflightSeeThrough({
      platform: 'linux',
      gpuName: 'AMD',
      cudaAvailable: false,
      rocmValidated: true,
      pythonVersion: '3.12.1',
      isolatedEnvConfigured: true,
      weightsVerified: true,
    });
    expect(linux.available).toBe(true);
    const noWeights = preflightSeeThrough({
      platform: 'linux',
      gpuName: 'AMD',
      cudaAvailable: false,
      rocmValidated: true,
      pythonVersion: '3.12.1',
      isolatedEnvConfigured: true,
    });
    expect(noWeights.available).toBe(false);
    expect(noWeights.reason).toContain('weights');
  });

  it('verifies local weight hashes, builds isolated no-shell job spec and validates/imports backend output honestly', () => {
    const hash = 'a'.repeat(64);
    const manifest = { files: [{ component: 'marigold', file: 'depth/model.safetensors', sha256: hash }] };
    expect(verifySeeThroughWeights(null, {})).toMatchObject({ ok: false });
    expect(verifySeeThroughWeights(manifest, { 'depth/model.safetensors': 'b'.repeat(64) })).toMatchObject({ ok: false });
    expect(verifySeeThroughWeights({ files: [{ component: 'x', file: 'f', sha256: 'nope' }] }, { f: 'nope' })).toMatchObject({ ok: false });
    expect(verifySeeThroughWeights(manifest, { 'depth/model.safetensors': hash })).toEqual({ ok: true, reason: null });

    const spec = createSeeThroughJobSpec({ sourceWidth: 512, sourceHeight: 512, maxLayers: 99 });
    expect(spec).toMatchObject({
      isolatedProcess: true,
      shell: false,
      networkAccess: false,
      remoteUpload: false,
      maxLayers: 23,
      supportsCancel: true,
      cancelMechanism: 'terminate-isolated-process',
    });
    expect(spec.progressPhases[0]).toBe('preflight');
    expect(spec.progressPhases[spec.progressPhases.length - 1]).toBe('ready-for-import');
    expect(() => createSeeThroughJobSpec({ sourceWidth: 0, sourceHeight: 10 })).toThrow();
    expect(() => createSeeThroughJobSpec({ sourceWidth: 9000, sourceHeight: 10 })).toThrow();

    const mask = new Uint8Array(16).fill(255);
    const out = validateSeeThroughOutput({ width: 4, height: 4, layers: [{ name: 'Hair', mask }] }, 4, 4);
    expect(out.layers[0].name).toBe('Hair');
    expect(() => validateSeeThroughOutput({ width: 4, height: 4, layers: [] }, 4, 4)).toThrow();
    expect(() => validateSeeThroughOutput({ width: 5, height: 4, layers: [{ name: 'x', mask }] }, 4, 4)).toThrow();
    expect(() => validateSeeThroughOutput({ width: 4, height: 4, layers: [{ name: 'x', mask: new Uint8Array(3) }] }, 4, 4)).toThrow();
    expect(() =>
      validateSeeThroughOutput({ width: 4, height: 4, layers: [{ name: 'x', mask, confidence: new Uint8Array(2) }] }, 4, 4),
    ).toThrow();
    expect(() =>
      validateSeeThroughOutput({ width: 4, height: 4, layers: Array.from({ length: 24 }, () => ({ name: 'x', mask })) }, 4, 4),
    ).toThrow();

    const imported = sceneFromSeeThroughOutput(
      createDefaultScene(),
      { width: 4, height: 4, layers: [{ name: 'Hair', mask, confidence: mask }] },
      4,
      4,
    );
    expect(imported.layerIds).toEqual(['seethrough-1']);
    const layer = imported.scene.layers.find((l) => l.id === 'seethrough-1')!;
    expect(layer).toMatchObject({
      provenance: 'ai-inferred',
      nodeType: 'semantic-part',
      sourceAssetId: 'source',
      kind: 'cutout',
      inferred: false,
    });
    expect(imported.scene.layers.find((l) => l.id === 'source')!.locked).toBe(true);
  });
});
