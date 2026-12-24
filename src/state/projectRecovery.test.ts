import { describe, expect, it } from 'vitest';
import {
  RECOVERY_MAX_BYTES,
  describeRecovery,
  deriveProjectSaveStatus,
  projectContentUnchanged,
  shouldGuardUnsaved,
  type ProjectSavePhase,
} from './projectRecovery';
import { editorReducer, initialEditorState } from './editorReducer';
import { DEFAULT_ORBIT, DEFAULT_PARALLAX, type SourceAsset } from './project';
import { createAnimationScene as createScene } from '../animation/sceneGraph';

function sourceAsset(): SourceAsset {
  const bytes = new Uint8Array([137, 80, 78, 71]);
  return {
    name: 'recovery.png',
    mime: 'image/png',
    width: 1,
    height: 1,
    rgba: new Uint8Array([255, 0, 0, 255]),
    bytes,
    sha256: 'a'.repeat(64),
    pngExact: true,
    byteLength: bytes.length,
  };
}

describe('project save status and recovery decisions', () => {
  it('distinguishes saving, autosaving, failed, downloadable, dirty and saved states', () => {
    const base = {
      hasSource: true,
      dirty: false,
      saving: false,
      autosaving: false,
      lastSaveFailed: false,
      downloadRequested: false,
      savedAt: '2026-12-23T00:00:00.000Z',
    };
    expect(deriveProjectSaveStatus({ ...base, saving: true, dirty: true })).toMatchObject({ phase: 'saving' });
    expect(deriveProjectSaveStatus({ ...base, autosaving: true, dirty: true })).toMatchObject({ phase: 'autosaving' });
    expect(deriveProjectSaveStatus({ ...base, lastSaveFailed: true, dirty: true })).toMatchObject({ phase: 'save-failed' });
    expect(deriveProjectSaveStatus({ ...base, downloadRequested: true, dirty: true })).toMatchObject({ phase: 'download-requested' });
    expect(deriveProjectSaveStatus({ ...base, dirty: true })).toMatchObject({ phase: 'dirty' });
    expect(deriveProjectSaveStatus({ ...base, dirty: true, recoveryAvailable: true })).toMatchObject({ phase: 'recovery-available' });
    expect(deriveProjectSaveStatus(base)).toMatchObject({ phase: 'saved' });
    expect(deriveProjectSaveStatus({ ...base, hasSource: false, savedAt: null })).toMatchObject({ phase: 'idle' });
    const phases: ProjectSavePhase[] = [
      'saving',
      'autosaving',
      'save-failed',
      'download-requested',
      'dirty',
      'recovery-available',
      'saved',
      'idle',
    ];
    expect(phases).toHaveLength(8);
  });

  it('guards destructive project replacement only for a real dirty project', () => {
    expect(shouldGuardUnsaved({ hasSource: true, dirty: true })).toBe(true);
    expect(shouldGuardUnsaved({ hasSource: true, dirty: false })).toBe(false);
    expect(shouldGuardUnsaved({ hasSource: false, dirty: true })).toBe(false);
  });

  it('describes valid, corrupt-metadata and oversized recovery files honestly', () => {
    expect(describeRecovery(null)).toEqual({ available: false, warning: null, label: 'No recovery available' });
    const valid = describeRecovery({
      exists: true,
      bytes: 12345,
      modifiedAtUtc: '2026-12-23T01:02:03.000Z',
      metadataVersion: 1,
      savedAtUtc: '2026-12-23T01:02:03.000Z',
      projectName: 'My project',
      source: 'desktop',
    });
    expect(valid.available).toBe(true);
    expect(valid.warning).toBeNull();
    expect(valid.label).toContain('My project');
    const corrupt = describeRecovery({
      exists: true,
      bytes: 12345,
      modifiedAtUtc: '2026-12-23T01:02:03.000Z',
      metadataVersion: null,
      source: 'desktop',
    });
    expect(corrupt.available).toBe(true);
    expect(corrupt.warning).toMatch(/metadata/i);
    const oversized = describeRecovery({
      exists: true,
      bytes: RECOVERY_MAX_BYTES + 1,
      modifiedAtUtc: '2026-12-23T01:02:03.000Z',
      metadataVersion: 1,
      source: 'desktop',
    });
    expect(oversized.available).toBe(true);
    expect(oversized.warning).toMatch(/too large/i);
  });
  it('detects edits or renames made while an async save/autosave snapshot is in flight', () => {
    const base = initialEditorState('ember');
    expect(projectContentUnchanged(base, base)).toBe(true);
    expect(projectContentUnchanged(base, { ...base, name: 'Renamed' })).toBe(false);
    expect(projectContentUnchanged(base, { ...base, scene: { ...base.scene, layers: [...base.scene.layers] } })).toBe(false);
    expect(projectContentUnchanged(base, { ...base, parallax: { ...base.parallax, cameraMovement: 0.2 } })).toBe(false);
    // Unrelated UI/selection-only changes to dirty/savedAt do not change content refs.
    expect(projectContentUnchanged(base, { ...base, dirty: !base.dirty, savedAt: '2026-12-23T00:00:00.000Z' })).toBe(true);
  });

  it('preserves the optional animation bundle through project load and treats animation changes as content changes', () => {
    const base = initialEditorState('ember');
    const scene = createScene({ id: 'scene:recovery-test', width: 1, height: 1, sourceSha256: 'a'.repeat(64) });
    const animation = { scene, assets: [] };
    const loaded = editorReducer(base, {
      type: 'PROJECT_LOADED',
      source: sourceAsset(),
      depthRaw: null,
      rendererMode: 'tiefling',
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX },
      orbit: { ...DEFAULT_ORBIT },
      editing: { mask: null, workingDepth: null, scene: base.scene },
      animation,
      theme: 'ember',
      name: 'Recovered animation',
      savedAt: '2026-12-24T00:00:00.000Z',
    });
    expect(loaded.animation).toBe(animation);
    expect(projectContentUnchanged(base, { ...base, animation })).toBe(false);
    expect(projectContentUnchanged(loaded, { ...loaded, animation: { ...animation, assets: [] } })).toBe(false);
    const replaced = editorReducer(loaded, { type: 'SOURCE_LOADED', source: sourceAsset() });
    expect(replaced.animation).toBeNull();
    const fresh = editorReducer(loaded, { type: 'NEW_PROJECT' });
    expect(fresh.animation).toBeNull();
  });
});
