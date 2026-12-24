import type { EditorState } from './editorReducer';

export type ProjectSavePhase =
  'idle' | 'dirty' | 'saving' | 'autosaving' | 'saved' | 'save-failed' | 'download-requested' | 'recovery-available';

export const RECOVERY_SCHEMA_VERSION = 1;
export const RECOVERY_MAX_BYTES = 1024 * 1024 * 1024 + 4 * 1024 * 1024 + 24;

export interface RecoveryCandidate {
  exists: boolean;
  bytes: number;
  modifiedAtUtc: string;
  metadataVersion?: number | null;
  savedAtUtc?: string | null;
  projectName?: string | null;
  source: 'desktop' | 'browser';
}

export interface RecoveryAdapter {
  source: 'desktop' | 'browser';
  getInfo(): Promise<RecoveryCandidate | null>;
  save(blob: Blob, projectName: string): Promise<void>;
  load(): Promise<Blob>;
  clear(): Promise<void>;
}

export interface SaveStatusInput {
  hasSource: boolean;
  dirty: boolean;
  saving: boolean;
  autosaving: boolean;
  lastSaveFailed: boolean;
  downloadRequested: boolean;
  recoveryAvailable?: boolean;
  savedAt: string | null;
}

export interface ProjectSaveStatus {
  phase: ProjectSavePhase;
  label: string;
}

export function deriveProjectSaveStatus(input: SaveStatusInput): ProjectSaveStatus {
  if (!input.hasSource) return { phase: 'idle', label: 'No project loaded' };
  if (input.saving) return { phase: 'saving', label: 'Saving project…' };
  if (input.autosaving) return { phase: 'autosaving', label: 'Autosaving recovery…' };
  if (input.lastSaveFailed) return { phase: 'save-failed', label: 'Save failed — changes remain unsaved' };
  if (input.downloadRequested) return { phase: 'download-requested', label: 'Download requested — confirm in browser' };
  if (input.dirty && input.recoveryAvailable) return { phase: 'recovery-available', label: 'Unsaved changes · recovery snapshot saved' };
  if (input.dirty) return { phase: 'dirty', label: 'Unsaved changes' };
  if (input.savedAt) return { phase: 'saved', label: 'Saved locally' };
  return { phase: 'dirty', label: 'Imported locally' };
}

export function shouldGuardUnsaved(input: { hasSource: boolean; dirty: boolean }): boolean {
  return input.hasSource && input.dirty;
}

/**
 * True when every field serialized into `.fabposer` still references the same
 * immutable value as the snapshot. Any edit/rename/import during an async save
 * or autosave must keep the project dirty and prevent overwriting newer work
 * with the older snapshot.
 */
export function projectContentUnchanged(base: EditorState, current: EditorState): boolean {
  return (
    base.source === current.source &&
    base.depthRaw === current.depthRaw &&
    base.maskEdited === current.maskEdited &&
    base.workingDepth === current.workingDepth &&
    base.scene === current.scene &&
    base.animation === current.animation &&
    base.parallax === current.parallax &&
    base.orbit === current.orbit &&
    base.exportPrefs === current.exportPrefs &&
    base.editorMode === current.editorMode &&
    base.selectedLayerId === current.selectedLayerId &&
    base.selectedNodeIds === current.selectedNodeIds &&
    base.theme === current.theme &&
    base.name === current.name &&
    base.exactFront === current.exactFront &&
    base.rendererMode === current.rendererMode
  );
}

export function describeRecovery(info: RecoveryCandidate | null): { available: boolean; warning: string | null; label: string } {
  if (!info?.exists) return { available: false, warning: null, label: 'No recovery available' };
  if (info.bytes > RECOVERY_MAX_BYTES) {
    return {
      available: true,
      warning: 'Recovery file is too large for the FabPoser project parser and cannot be loaded. Discard it explicitly.',
      label: `Recovery file (${info.projectName || 'Untitled'}) is too large`,
    };
  }
  if (info.bytes <= 0) {
    return {
      available: true,
      warning: 'Recovery file is empty or incomplete and cannot be loaded.',
      label: 'Empty recovery file',
    };
  }
  const warning =
    info.metadataVersion === undefined || info.metadataVersion === null
      ? 'Recovery metadata is missing or corrupt; the project container will still be validated before loading.'
      : info.metadataVersion !== RECOVERY_SCHEMA_VERSION
        ? `Recovery metadata version ${info.metadataVersion} is not the supported version ${RECOVERY_SCHEMA_VERSION}.`
        : null;
  const projectName = info.projectName?.trim() || 'Untitled project';
  return {
    available: true,
    warning,
    label: `Recover ${projectName} (${Math.max(1, Math.round(info.bytes / 1024))} KB)`,
  };
}

let browserDbPromise: Promise<IDBDatabase> | null = null;

function openBrowserRecoveryDb(): Promise<IDBDatabase> {
  if (browserDbPromise) return browserDbPromise;
  const pendingDb = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Browser recovery storage is unavailable in this environment.'));
      return;
    }
    const request = indexedDB.open('fabposer-recovery-v1', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('recovery')) db.createObjectStore('recovery');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open browser recovery storage.'));
  });
  browserDbPromise = pendingDb;
  // A rejected open must not poison the cached promise for the rest of the session.
  pendingDb.catch(() => {
    if (browserDbPromise === pendingDb) browserDbPromise = null;
  });
  return pendingDb;
}

async function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Browser recovery storage request failed.'));
  });
}

interface BrowserRecoveryRecord {
  schemaVersion: number;
  blob: Blob;
  bytes: number;
  projectName: string;
  savedAtUtc: string;
}

/** Bounded IndexedDB recovery slot for browser development mode (no native file APIs). */
export function createBrowserRecoveryAdapter(): RecoveryAdapter {
  const key = 'autosave-v1';
  return {
    source: 'browser',
    async getInfo() {
      const db = await openBrowserRecoveryDb();
      const tx = db.transaction('recovery', 'readonly');
      const record = (await idbRequest(tx.objectStore('recovery').get(key))) as Partial<BrowserRecoveryRecord> | undefined;
      if (!record) return null;
      const blob = record.blob instanceof Blob ? record.blob : null;
      const savedAt = typeof record.savedAtUtc === 'string' ? record.savedAtUtc : '';
      // Surface unsupported versions/corrupt records to the prompt instead of
      // pretending no snapshot exists; the loader still rejects them explicitly.
      return {
        exists: true,
        bytes: blob ? blob.size : typeof record.bytes === 'number' && Number.isFinite(record.bytes) ? Math.max(0, record.bytes) : 0,
        modifiedAtUtc: savedAt,
        metadataVersion: typeof record.schemaVersion === 'number' ? record.schemaVersion : null,
        savedAtUtc: savedAt || null,
        projectName: typeof record.projectName === 'string' ? record.projectName.slice(0, 120) : null,
        source: 'browser',
      };
    },
    async save(blob, projectName) {
      if (blob.size <= 0 || blob.size > RECOVERY_MAX_BYTES) {
        throw new Error('Recovery snapshot is outside the supported size limit.');
      }
      const db = await openBrowserRecoveryDb();
      const tx = db.transaction('recovery', 'readwrite');
      const record: BrowserRecoveryRecord = {
        schemaVersion: RECOVERY_SCHEMA_VERSION,
        blob,
        bytes: blob.size,
        projectName: projectName.slice(0, 120),
        savedAtUtc: new Date().toISOString(),
      };
      tx.objectStore('recovery').put(record, key);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Could not write browser recovery snapshot.'));
        tx.onabort = () => reject(tx.error ?? new Error('Browser recovery write was aborted.'));
      });
    },
    async load() {
      const db = await openBrowserRecoveryDb();
      const tx = db.transaction('recovery', 'readonly');
      const record = (await idbRequest(tx.objectStore('recovery').get(key))) as BrowserRecoveryRecord | undefined;
      if (!record) throw new Error('No valid browser recovery snapshot was found.');
      if (record.schemaVersion !== RECOVERY_SCHEMA_VERSION) {
        throw new Error(
          `Unsupported browser recovery snapshot metadata version (${String(record.schemaVersion)}); supported version is ${RECOVERY_SCHEMA_VERSION}.`,
        );
      }
      if (!(record.blob instanceof Blob)) throw new Error('Browser recovery snapshot payload is corrupt or missing.');
      if (record.blob.size <= 0 || record.blob.size > RECOVERY_MAX_BYTES) {
        throw new Error('Recovery snapshot is empty or too large to load.');
      }
      return record.blob;
    },
    async clear() {
      const db = await openBrowserRecoveryDb();
      const tx = db.transaction('recovery', 'readwrite');
      tx.objectStore('recovery').delete(key);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Could not clear browser recovery snapshot.'));
      });
    },
  };
}
