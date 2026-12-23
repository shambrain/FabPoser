import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { HostEnvironmentInfo, InstalledModelInfo, ModelLibraryInfo, ModelVerificationResult } from '../nativeHost';
import type { HardwareCapabilityReport } from '../models/hardwareCapability';
import type { ModelDownloadManagerSnapshot } from '../models/modelDownloadManager';
import { formatModelBytes } from '../models/modelManager';
import {
  MODEL_LIBRARY_SECTIONS,
  buildModelLibraryEntries,
  filterModelLibraryEntries,
  modelCompatibilityFor,
  modelIdsWithPartials,
  modelLibraryCounts,
  type ModelLibraryEntry,
  type ModelLibraryFamilyFilter,
  type ModelLibraryFilter,
  type ModelLibraryProviderFilter,
  type ModelLibrarySection,
  type ModelLibraryStatusFilter,
} from '../models/modelLibrary';
import { ModelLibraryDetails, type InstalledManifestEntry } from './ModelLibraryDetails';

interface Props {
  onClose: () => void;
  installedModels: Record<string, boolean>;
  installedRecords: Record<string, InstalledManifestEntry>;
  libraryInfo: ModelLibraryInfo | null;
  libraryInfoLoading: boolean;
  libraryInfoError: string | null;
  hostInfo: HostEnvironmentInfo | null;
  capability: HardwareCapabilityReport | null;
  downloads: ModelDownloadManagerSnapshot;
  initialSection?: ModelLibrarySection;
  onRefresh: () => void | Promise<void>;
  onInstall: (modelId: string) => void | Promise<void>;
  onCancelDownload: () => void;
  onDeleteModel: (modelId: string) => Promise<void>;
  onVerifyModel: (modelId: string) => Promise<ModelVerificationResult>;
  onOpenModelFolder: () => Promise<void>;
}

function statusLabel(entry: ModelLibraryEntry, activeModelId: string | undefined, partialIds: ReadonlySet<string>): string {
  if (entry.externalWorkerRequired) return 'REQUIRES EXTERNAL WORKER';
  if (entry.installed) return 'INSTALLED';
  if (activeModelId === entry.id) return 'DOWNLOADING';
  if (partialIds.has(entry.id)) return 'PARTIAL / RESUMABLE';
  if (entry.baseStatus === 'available') return 'AVAILABLE';
  if (entry.baseStatus === 'excluded') return 'EXCLUDED';
  return 'UNAVAILABLE';
}

function statusTone(entry: ModelLibraryEntry, activeModelId: string | undefined, partialIds: ReadonlySet<string>): string {
  if (entry.installed) return 'green';
  if (activeModelId === entry.id) return 'blue';
  if (partialIds.has(entry.id) || entry.baseStatus === 'available') return 'amber';
  if (entry.baseStatus === 'excluded' || entry.externalWorkerRequired) return 'red';
  return 'neutral';
}

function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function isVisibleFocusable(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled') || element.getAttribute('aria-hidden') === 'true') return false;
  return element.offsetParent !== null || element === document.activeElement;
}

function fallbackCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function ModelLibrary({
  onClose,
  installedModels,
  installedRecords,
  libraryInfo,
  libraryInfoLoading,
  libraryInfoError,
  hostInfo,
  capability,
  downloads,
  initialSection = 'overview',
  onRefresh,
  onInstall,
  onCancelDownload,
  onDeleteModel,
  onVerifyModel,
  onOpenModelFolder,
}: Props) {
  const [section, setSection] = useState<ModelLibrarySection>(initialSection);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ModelLibraryStatusFilter>('all');
  const [familyFilter, setFamilyFilter] = useState<ModelLibraryFamilyFilter>('all');
  const [providerFilter, setProviderFilter] = useState<ModelLibraryProviderFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [verifyingIds, setVerifyingIds] = useState<Set<string>>(new Set());
  const [verificationByModel, setVerificationByModel] = useState<Record<string, ModelVerificationResult | undefined>>({});
  const [verifyErrorByModel, setVerifyErrorByModel] = useState<Record<string, string | undefined>>({});
  const [openingFolder, setOpeningFolder] = useState(false);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const deleteOpenerRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const deleteTargetRef = useRef<string | null>(null);
  deleteTargetRef.current = deleteTargetId;
  const deletingRef = useRef(false);
  deletingRef.current = deleting;

  const hostAvailable = Boolean(hostInfo);

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = openerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const autofocus = dialog?.querySelector<HTMLElement>('[data-library-autofocus]');
    autofocus?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (deletingRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        if (deleteTargetRef.current) {
          setDeleteTargetId(null);
          setDeleteError(null);
        } else {
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const trapRoot = dialog.querySelector<HTMLElement>('[data-testid="model-delete-dialog"]') ?? dialog;
      const focusable = Array.from(
        trapRoot.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ).filter(isVisibleFocusable);
      if (focusable.length === 0) {
        event.preventDefault();
        trapRoot.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !trapRoot.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus();
      else document.querySelector<HTMLElement>('[data-testid="open-model-library"]')?.focus();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const setBackgroundInert = (inert: boolean) => {
      for (const element of Array.from(
        dialog.querySelectorAll<HTMLElement>(':scope > .model-library-header, :scope > .model-library-body'),
      )) {
        (element as HTMLElement & { inert: boolean }).inert = inert;
        if (inert) element.setAttribute('aria-hidden', 'true');
        else element.removeAttribute('aria-hidden');
      }
    };
    if (!deleteTargetId) {
      const opener = deleteOpenerRef.current;
      deleteOpenerRef.current = null;
      if (opener) {
        if (opener.isConnected && isVisibleFocusable(opener)) opener.focus();
        else dialog.querySelector<HTMLElement>('[data-library-autofocus]')?.focus();
      }
      return;
    }
    // While the destructive confirmation is open, the underlying library
    // surfaces are removed from pointer, focus and assistive-tech access.
    setBackgroundInert(true);
    dialog.querySelector<HTMLElement>('[data-testid="model-delete-dialog"]')?.setAttribute('tabindex', '-1');
    const timer = window.setTimeout(() => {
      dialog.querySelector<HTMLElement>('[data-testid="model-delete-cancel"]')?.focus();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      setBackgroundInert(false);
    };
  }, [deleteTargetId]);

  const mergedInstalled = useMemo(() => {
    const installed: Record<string, boolean> = { ...installedModels };
    for (const key of Object.keys(installedRecords)) installed[key] = true;
    for (const model of libraryInfo?.models ?? []) installed[model.modelId] = true;
    return installed;
  }, [installedModels, installedRecords, libraryInfo]);

  const entries = useMemo(() => buildModelLibraryEntries(mergedInstalled), [mergedInstalled]);
  const installedIds = useMemo(() => new Set(entries.filter((entry) => entry.installed).map((entry) => entry.id)), [entries]);
  const activeModelId = downloads.active?.modelId;
  const downloadingIds = useMemo(() => new Set(activeModelId ? [activeModelId] : []), [activeModelId]);
  const partialIds = useMemo(
    () =>
      modelIdsWithPartials(
        entries,
        (libraryInfo?.partials ?? []).map((part) => part.file),
      ),
    [entries, libraryInfo],
  );
  const counts = useMemo(
    () => modelLibraryCounts(entries, installedIds, downloadingIds, partialIds),
    [entries, installedIds, downloadingIds, partialIds],
  );
  const filter: ModelLibraryFilter = useMemo(
    () => ({ query, status: statusFilter, family: familyFilter, provider: providerFilter }),
    [query, statusFilter, familyFilter, providerFilter],
  );
  const availableEntries = useMemo(
    () =>
      filterModelLibraryEntries(
        entries.filter((entry) => entry.category === 'depth' && entry.evaluationStatus === 'integrated'),
        filter,
        downloadingIds,
        partialIds,
        installedIds,
      ),
    [entries, filter, downloadingIds, partialIds, installedIds],
  );
  const installedEntries = useMemo(
    () =>
      filterModelLibraryEntries(
        entries.filter((entry) => entry.installed),
        statusFilter === 'all' || statusFilter === 'installed' ? { ...filter, status: 'all' } : filter,
        downloadingIds,
        partialIds,
        installedIds,
      ),
    [entries, filter, statusFilter, downloadingIds, partialIds, installedIds],
  );
  const researchEntries = useMemo(
    () =>
      filterModelLibraryEntries(
        entries.filter(
          (entry) =>
            entry.baseStatus === 'excluded' || entry.baseStatus === 'unavailable' || entry.baseStatus === 'requires-external-worker',
        ),
        filter,
        downloadingIds,
        partialIds,
        installedIds,
      ),
    [entries, filter, downloadingIds, partialIds, installedIds],
  );

  const visibleEntries =
    section === 'available' ? availableEntries : section === 'installed' ? installedEntries : section === 'research' ? researchEntries : [];
  useEffect(() => {
    if (section !== 'available' && section !== 'installed' && section !== 'research') return;
    if (selectedId && visibleEntries.some((entry) => entry.id === selectedId)) return;
    setSelectedId(visibleEntries[0]?.id ?? null);
  }, [section, visibleEntries, selectedId]);

  const selectedEntry = entries.find((entry) => entry.id === selectedId) ?? null;
  const selectedInstalledInfo: InstalledModelInfo | null = libraryInfo?.models.find((model) => model.modelId === selectedId) ?? null;
  const deleteEntry = deleteTargetId ? (entries.find((entry) => entry.id === deleteTargetId) ?? null) : null;
  const deleteInstalledInfo = deleteTargetId ? (libraryInfo?.models.find((model) => model.modelId === deleteTargetId) ?? null) : null;
  const deleteManifest = deleteTargetId ? (installedRecords[deleteTargetId] ?? null) : null;
  const deleteFiles =
    deleteInstalledInfo?.files.map((file) => ({ file: file.file, path: file.path, bytes: file.actualBytes })) ??
    (deleteManifest?.files ?? []).map((file) => ({
      file: file.file,
      path: `${libraryInfo?.modelsRoot ?? hostInfo?.modelsRoot ?? 'model cache'}/${file.file}`,
      bytes: file.bytes,
    }));
  const deleteBytes = deleteFiles.reduce((sum, file) => sum + file.bytes, 0);
  const cacheRoot = libraryInfo?.modelsRoot ?? hostInfo?.modelsRoot ?? '';
  const freeDisk = libraryInfo?.freeDiskBytes ?? hostInfo?.freeDiskBytes ?? null;

  const announce = (message: string) => setAnnouncement(message);

  const copyText = async (text: string, key: string, label: string) => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else if (!fallbackCopy(text)) throw new Error('Clipboard is unavailable in this window.');
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
      announce(`${label} copied to clipboard.`);
    } catch (error) {
      announce(`Could not copy ${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const openFolder = async () => {
    if (!hostAvailable) {
      announce('Opening the model folder requires the desktop host.');
      return;
    }
    setOpeningFolder(true);
    try {
      await onOpenModelFolder();
      announce('Opened model cache folder in Windows Explorer.');
    } catch (error) {
      announce(`Could not open model folder: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setOpeningFolder(false);
    }
  };

  const verifyModel = async (modelId: string) => {
    setVerifyingIds((prev) => new Set(prev).add(modelId));
    setVerifyErrorByModel((prev) => ({ ...prev, [modelId]: undefined }));
    try {
      const result = await onVerifyModel(modelId);
      setVerificationByModel((prev) => ({ ...prev, [modelId]: result }));
      announce(
        result.ok
          ? `${modelId}: installed files match pinned SHA-256 and byte sizes.`
          : `${modelId}: integrity verification failed: ${result.errors.join(' ')}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setVerifyErrorByModel((prev) => ({ ...prev, [modelId]: message }));
      announce(`Integrity verification failed for ${modelId}: ${message}`);
    } finally {
      setVerifyingIds((prev) => {
        const next = new Set(prev);
        next.delete(modelId);
        return next;
      });
    }
  };

  const requestDelete = (modelId: string) => {
    deleteOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDeleteError(null);
    setDeleteTargetId(modelId);
  };

  const confirmDelete = async () => {
    if (!deleteTargetId || !deleteEntry) return;
    if (!hostAvailable) {
      setDeleteError('Deleting cached files requires the desktop host. Use the documented CLI remove command in browser development mode.');
      return;
    }
    if (activeModelId === deleteTargetId) {
      setDeleteError('A download is active for this model. Cancel it explicitly before deleting.');
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteModel(deleteTargetId);
      setAnnouncement(`${deleteEntry.name} deleted from the model cache. Saved projects keep their embedded assets.`);
      setDeleteTargetId(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeleting(false);
    }
  };

  const close = () => {
    if (deletingRef.current) return;
    onCloseRef.current();
  };

  const renderDownloadState = (entry: ModelLibraryEntry) => {
    const active = downloads.active?.modelId === entry.id ? downloads.active : null;
    const error = downloads.errorsByModel[entry.id];
    if (active) {
      const percent = active.total > 0 ? Math.min(100, Math.round((active.loaded / active.total) * 100)) : 0;
      return (
        <div className="library-download" data-testid={`model-download-${entry.id}`}>
          <div className="library-download-top">
            <strong>
              {active.phase === 'downloading'
                ? `Downloading ${active.currentFile ?? entry.name}`
                : active.phase === 'verifying'
                  ? 'Verifying downloaded files and finalizing installation…'
                  : 'Installing complete'}
            </strong>
            <span className="mono">{percent}%</span>
          </div>
          <div
            className="library-progress"
            role="progressbar"
            aria-label={`${entry.name} download progress`}
            aria-valuemin={0}
            aria-valuemax={active.total}
            aria-valuenow={active.loaded}
            data-testid={`model-progress-${entry.id}`}
          >
            <div className="library-progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <div className="library-download-meta">
            <span>
              {formatModelBytes(active.loaded)} / {formatModelBytes(active.total)} · file {active.fileIndex + 1} of {active.fileCount}
            </span>
            <span>Integrity verification runs before the model is marked installed.</span>
          </div>
          {active.phase === 'downloading' && (
            <button type="button" className="btn btn-secondary btn-sm" data-testid={`model-cancel-${entry.id}`} onClick={onCancelDownload}>
              Cancel download
            </button>
          )}
        </div>
      );
    }
    if (error) {
      return (
        <div className="library-inline-error" role="alert" data-testid={`model-error-${entry.id}`}>
          <strong>Could not install {entry.name}</strong>
          <span>{error}</span>
          {entry.installable && hostAvailable && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid={`model-retry-${entry.id}`}
              onClick={() => void onInstall(entry.id)}
              disabled={Boolean(downloads.active)}
            >
              Try again
            </button>
          )}
        </div>
      );
    }
    return null;
  };

  const renderEntryCard = (entry: ModelLibraryEntry) => {
    const compatibility = capability
      ? modelCompatibilityFor(entry, capability)
      : { state: 'unavailable' as const, label: 'Hardware probe pending', detail: 'Waiting for host capability probe.' };
    const active = downloads.active?.modelId === entry.id;
    const otherDownloadActive = Boolean(downloads.active) && !active;
    const installedInfo = libraryInfo?.models.find((model) => model.modelId === entry.id) ?? null;
    const manifestRecord = installedRecords[entry.id] ?? null;
    const verification = verificationByModel[entry.id] ?? null;
    const verifyError = verifyErrorByModel[entry.id];
    const verifying = verifyingIds.has(entry.id);
    const isSelected = selectedId === entry.id;
    const label = statusLabel(entry, activeModelId, partialIds);
    const tone = statusTone(entry, activeModelId, partialIds);
    return (
      <article
        key={entry.id}
        className={`library-card${isSelected ? ' is-selected' : ''}${entry.installed ? ' is-installed' : ''}`}
        data-testid={`model-card-${entry.id}`}
        data-model-id={entry.id}
        data-status={label}
      >
        <div className="library-card-head">
          <div className="library-card-title">
            <h3>{entry.name}</h3>
            <span className="mono library-card-id">{entry.id}</span>
          </div>
          <Badge tone={tone}>{label}</Badge>
        </div>
        <div className="library-card-grid">
          <div>
            <span className="library-kicker">Family · task</span>
            <span>
              {entry.family} · {entry.task}
            </span>
          </div>
          <div>
            <span className="library-kicker">Variant · precision</span>
            <span>
              {entry.variant} · {entry.precision}
            </span>
          </div>
          <div>
            <span className="library-kicker">Runtime / provider</span>
            <span>
              {entry.providers.length > 0
                ? entry.providers.join(' / ')
                : entry.externalWorkerRequired
                  ? 'External private worker'
                  : 'Not applicable'}
            </span>
          </div>
          <div>
            <span className="library-kicker">Download size</span>
            <span>
              {entry.externalWorkerRequired
                ? 'Not downloaded by FabPoser (manual external worker only)'
                : entry.files.length > 0
                  ? formatModelBytes(entry.diskRequirementBytes)
                  : 'No validated artifact'}
            </span>
          </div>
          <div>
            <span className="library-kicker">Memory requirement (estimate)</span>
            <span>{entry.approxMemoryMB > 0 ? `~${entry.approxMemoryMB} MB peak (estimate)` : 'Not estimated'}</span>
          </div>
          <div>
            <span className="library-kicker">Disk preflight</span>
            <span>
              {entry.externalWorkerRequired
                ? 'No in-app download; provision worker storage separately'
                : entry.files.length > 0
                  ? `Requires ${formatModelBytes(entry.diskRequiredWithHeadroomBytes)} free (${formatModelBytes(entry.diskRequirementBytes)} model + 32 MB headroom)`
                  : 'No validated download artifact'}
            </span>
          </div>
          <div>
            <span className="library-kicker">Compatibility</span>
            <span className={`library-compat-text library-compat-${compatibility.state}`}>{compatibility.label}</span>
          </div>
          <div>
            <span className="library-kicker">Licences</span>
            <span>
              Code: {entry.codeLicense}
              <br />
              Weights: {entry.weightsLicense}
            </span>
          </div>
        </div>
        <div className="library-card-meta">
          <span>
            Revision <span className="mono">{entry.revision}</span>
          </span>
          <span>
            {entry.files.length} pinned file{entry.files.length === 1 ? '' : 's'}
          </span>
        </div>
        {entry.files.length > 0 && (
          <div className="library-card-source">
            {entry.files.map((file) => (
              <code key={`${entry.id}-${file.file}-${file.sha256}`} data-testid={`model-source-${entry.id}`}>
                {file.url ?? file.file}
              </code>
            ))}
          </div>
        )}
        {entry.evaluationReason && <p className="library-reason">{entry.evaluationReason}</p>}
        {entry.limitations.length > 0 && (
          <ul className="library-card-limitations">
            {entry.limitations.slice(0, 3).map((limitation, index) => (
              <li key={index}>{limitation}</li>
            ))}
          </ul>
        )}
        <div className="library-card-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-testid={`model-details-${entry.id}`}
            aria-pressed={isSelected}
            onClick={() => setSelectedId(entry.id)}
          >
            {isSelected ? 'Details shown' : 'View full details'}
          </button>
          {entry.installable && !entry.installed && hostAvailable && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid={`model-install-${entry.id}`}
              disabled={Boolean(active) || otherDownloadActive || downloads.active?.phase === 'verifying'}
              title={
                otherDownloadActive
                  ? `Another model is downloading (${downloads.active?.modelName}). Cancel it or wait before starting this install.`
                  : undefined
              }
              onClick={() => void onInstall(entry.id)}
            >
              {formatModelBytes(entry.diskRequirementBytes)} · Install verified
            </button>
          )}
          {entry.installable && !entry.installed && !hostAvailable && (
            <code className="library-cli-hint">Browser mode: npm run fetch:model -- {entry.id}</code>
          )}
          {entry.installed && hostAvailable && (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid={`model-verify-${entry.id}`}
                disabled={verifying}
                onClick={() => void verifyModel(entry.id)}
              >
                {verifying ? 'Verifying…' : 'Verify installation'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm library-danger-btn"
                data-testid={`model-delete-${entry.id}`}
                onClick={() => requestDelete(entry.id)}
              >
                Delete cached model…
              </button>
            </>
          )}
          {entry.installed && !hostAvailable && (
            <code className="library-cli-hint">CLI parity: npm run fetch:model -- --remove {entry.id}</code>
          )}
        </div>
        {renderDownloadState(entry)}
        {entry.installed && verification && (
          <div
            className={`library-verify-result ${verification.ok ? 'is-ok' : 'is-error'}`}
            role="status"
            data-testid={`model-verify-result-card-${entry.id}`}
          >
            <strong>{verification.ok ? 'Integrity verified' : 'Integrity verification failed'}</strong>
            <span>
              {verification.ok ? `${verification.files.length} file(s) match pinned SHA-256 and sizes.` : verification.errors.join(' ')}
            </span>
          </div>
        )}
        {verifyError && (
          <div className="library-inline-error" role="alert" data-testid={`model-verify-error-${entry.id}`}>
            <strong>Verification error</strong>
            <span>{verifyError}</span>
          </div>
        )}
        {entry.installed && installedInfo && installedInfo.files.length > 0 && (
          <div className="library-card-paths">
            {installedInfo.files.map((file) => (
              <code key={file.file} title={`SHA-256 ${file.sha256}`}>
                {file.path}
              </code>
            ))}
          </div>
        )}
        {entry.installed && !installedInfo && manifestRecord?.files && (
          <div className="library-card-paths">
            {manifestRecord.files.map((file) => (
              <code key={file.file} title={`SHA-256 ${file.sha256}`}>
                {file.file}
              </code>
            ))}
          </div>
        )}
      </article>
    );
  };

  const renderDetail = () => {
    if (!selectedEntry) return null;
    const compatibility = capability
      ? modelCompatibilityFor(selectedEntry, capability)
      : { state: 'unavailable' as const, label: 'Hardware probe pending', detail: 'Waiting for host capability probe.' };
    return (
      <ModelLibraryDetails
        entry={selectedEntry}
        installedInfo={selectedInstalledInfo}
        manifestRecord={installedRecords[selectedEntry.id] ?? null}
        compatibility={compatibility}
        verification={verificationByModel[selectedEntry.id] ?? null}
        verifying={verifyingIds.has(selectedEntry.id)}
        copiedKey={copiedKey}
        hostAvailable={hostAvailable}
        onCopy={(text, key, label) => void copyText(text, key, label)}
        onVerify={hostAvailable && selectedEntry.installed ? (modelId) => void verifyModel(modelId) : undefined}
        onDelete={hostAvailable && selectedEntry.installed ? (modelId) => requestDelete(modelId) : undefined}
      />
    );
  };

  const installedSummary = hostAvailable && libraryInfo ? libraryInfo.totalInstalledBytes : 0;
  const hardwareSummary =
    capability?.profiles
      .filter((profile) => profile.active)
      .map((profile) => `${profile.label} · ${profile.state}`)
      .join(' / ') || 'No validated accelerator profile';
  const hasActiveDownload = Boolean(downloads.active);
  const lastCompleted = downloads.lastCompleted;

  return (
    <div className="model-library-backdrop" data-testid="model-library-backdrop">
      <div
        className="model-library"
        role="dialog"
        aria-modal="true"
        aria-labelledby="model-library-title"
        ref={dialogRef}
        tabIndex={-1}
        data-testid="model-library"
      >
        <header className="model-library-header">
          <button
            type="button"
            className="btn btn-secondary btn-sm library-back-btn"
            data-testid="model-library-back"
            data-library-autofocus
            onClick={close}
            disabled={deleting}
          >
            ← Back to Workspace
          </button>
          <div className="model-library-heading">
            <span className="overline">MODEL LIBRARY</span>
            <h2 id="model-library-title">Model Library</h2>
            <p>Manage local AI and depth models, inspect exact storage, and install verified artifacts explicitly.</p>
          </div>
          <div className="model-library-stats" aria-label="Model Library summary">
            <div className="library-stat" data-testid="model-library-installed-count">
              <span>Installed</span>
              <strong>{counts.installed}</strong>
            </div>
            <div className="library-stat" data-testid="model-library-active-count">
              <span>Active downloads</span>
              <strong>{counts.activeDownloads}</strong>
            </div>
            <div className="library-stat" data-testid="model-library-free-disk">
              <span>Free disk</span>
              <strong>{freeDisk === null ? 'Unavailable' : formatModelBytes(freeDisk)}</strong>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="model-library-refresh"
              onClick={() => void onRefresh()}
              disabled={libraryInfoLoading}
            >
              {libraryInfoLoading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </header>

        <div className="model-library-body">
          <nav className="model-library-nav" aria-label="Model Library sections">
            {MODEL_LIBRARY_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`library-nav-item${section === item.id ? ' is-active' : ''}`}
                aria-current={section === item.id ? 'page' : undefined}
                data-testid={`model-library-nav-${item.id}`}
                onClick={() => setSection(item.id)}
              >
                <strong>{item.label}</strong>
                <span>{item.description}</span>
              </button>
            ))}
            {lastCompleted && (
              <div className="library-last-completed" role="status" data-testid="model-library-last-completed">
                Last installed: <strong>{lastCompleted.modelName}</strong>
              </div>
            )}
          </nav>

          <main className="model-library-content" data-testid={`model-library-section-${section}`}>
            <div className="library-toolbar" role="search">
              <label className="library-search">
                <span>Search models</span>
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Name, ID, family, task, revision, licence, metadata…"
                  data-testid="model-library-search"
                  aria-label="Search models"
                />
              </label>
              <label>
                <span>Status</span>
                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as ModelLibraryStatusFilter)}
                  data-testid="model-library-filter-status"
                >
                  <option value="all">All statuses</option>
                  <option value="installed">Installed</option>
                  <option value="available">Available to install</option>
                  <option value="downloading">Downloading</option>
                  <option value="partial">Partial / resumable</option>
                  <option value="unavailable">Unavailable</option>
                  <option value="excluded">Excluded / research-only</option>
                </select>
              </label>
              <label>
                <span>Family</span>
                <select
                  value={familyFilter}
                  onChange={(event) => setFamilyFilter(event.target.value as ModelLibraryFamilyFilter)}
                  data-testid="model-library-filter-family"
                >
                  <option value="all">All families</option>
                  <option value="da2">Depth Anything V2</option>
                  <option value="da3">Depth Anything V3</option>
                  <option value="see-through">See-through worker</option>
                </select>
              </label>
              <label>
                <span>Provider / runtime</span>
                <select
                  value={providerFilter}
                  onChange={(event) => setProviderFilter(event.target.value as ModelLibraryProviderFilter)}
                  data-testid="model-library-filter-provider"
                >
                  <option value="all">All providers</option>
                  <option value="webgpu">WebGPU</option>
                  <option value="wasm">WASM</option>
                  <option value="external-worker">External worker</option>
                  <option value="none">No in-app runtime</option>
                </select>
              </label>
            </div>

            {libraryInfoError && (
              <div className="library-inline-error" role="alert" data-testid="model-library-refresh-error">
                <strong>Could not refresh desktop model cache details</strong>
                <span>{libraryInfoError}</span>
              </div>
            )}

            {hasActiveDownload && downloads.active && (
              <div className="library-active-banner" role="status" data-testid="model-library-active-banner">
                <span>
                  <strong>{downloads.active.modelName}</strong>{' '}
                  {downloads.active.phase === 'downloading'
                    ? `is downloading (${formatModelBytes(downloads.active.loaded)} / ${formatModelBytes(downloads.active.total)})`
                    : 'is verifying and finalizing installation'}
                  . Closing the Model Library will not cancel it.
                </span>
                {downloads.active.phase === 'downloading' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onCancelDownload}
                    data-testid="model-library-banner-cancel"
                  >
                    Cancel download
                  </button>
                )}
              </div>
            )}

            {section === 'overview' && (
              <section className="library-section" aria-labelledby="library-overview-title">
                <h3 id="library-overview-title">Overview</h3>
                <div className="library-overview-grid">
                  <div className="library-panel">
                    <span className="overline">CATALOGUE</span>
                    <strong>{counts.integrated} integrated models</strong>
                    <p>
                      {counts.installed} installed · {counts.available} available to install · {counts.activeDownloads} active download(s)
                    </p>
                    <p>{counts.externalWorker} See-through worker component entries require an external private worker.</p>
                  </div>
                  <div className="library-panel">
                    <span className="overline">MODEL CACHE</span>
                    <strong>{hostAvailable ? cacheRoot || 'Path unavailable' : 'Desktop host required'}</strong>
                    <p>
                      {hostAvailable
                        ? `${formatModelBytes(installedSummary)} installed · ${freeDisk === null ? 'free disk unavailable' : `${formatModelBytes(freeDisk)} free`}`
                        : 'Browser development mode uses the explicit CLI installer and public/models/ for development assets.'}
                    </p>
                  </div>
                  <div className="library-panel">
                    <span className="overline">HARDWARE CAPABILITY</span>
                    <strong>{hardwareSummary}</strong>
                    <p>{capability ? capability.ai.label : 'Capability probe pending.'}</p>
                    {capability?.warnings.map((warning) => (
                      <p key={warning} className="library-warning">
                        {warning}
                      </p>
                    ))}
                  </div>
                  <div className="library-panel library-panel-callout" data-testid="model-library-manual-available">
                    <span className="overline">EDITOR REMAINS USABLE</span>
                    <strong>Manual / custom-depth workflow is always available</strong>
                    <p>
                      Image import, project saving, mask/layer editing, custom depth maps, camera movement and export work without any AI
                      model installed or validated accelerator detected.
                    </p>
                  </div>
                </div>
                <div className="library-overview-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setSection('available')}
                    data-testid="overview-browse-models"
                  >
                    Browse Available Models
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setSection('installed')}>
                    Installed Models ({counts.installed})
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setSection('research')}>
                    Research &amp; Unavailable ({counts.excludedOrUnavailable})
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setSection('storage')}>
                    Storage &amp; Paths
                  </button>
                </div>
              </section>
            )}

            {(section === 'available' || section === 'installed' || section === 'research') && (
              <section className="library-section" aria-label={`${section} models`}>
                {section === 'available' && (
                  <div className="library-section-heading">
                    <div>
                      <h3>Available Models</h3>
                      <p>
                        Integrated models with pinned revisions, exact hashes and explicit verified downloads. Installed models remain
                        visible here too.
                      </p>
                    </div>
                    <span className="library-count" data-testid="model-library-available-count">
                      {availableEntries.length} shown
                    </span>
                  </div>
                )}
                {section === 'installed' && (
                  <div className="library-section-heading">
                    <div>
                      <h3>Installed Models</h3>
                      <p>
                        Exact files and paths returned by the desktop host. Projects embed their own assets, so removing a cached model
                        never damages saved projects.
                      </p>
                    </div>
                    <span className="library-count" data-testid="model-library-installed-section-count">
                      {installedEntries.length} shown
                    </span>
                  </div>
                )}
                {section === 'research' && (
                  <div className="library-section-heading">
                    <div>
                      <h3>Research &amp; Unavailable</h3>
                      <p>
                        Complete catalogue of candidates that cannot be installed here, with the exact reason, provenance and licence
                        restrictions.
                      </p>
                    </div>
                    <span className="library-count" data-testid="model-library-research-count">
                      {researchEntries.length} shown
                    </span>
                  </div>
                )}
                {visibleEntries.length === 0 ? (
                  <div className="library-empty">
                    <strong>No models match this view.</strong>
                    <span>
                      Clear search/filter values or switch section. Catalogue entries are never hidden because they are unavailable.
                    </span>
                    {section === 'installed' && (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => setSection('available')}>
                        Browse Available Models
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="library-split">
                    <div className="library-list">{visibleEntries.map(renderEntryCard)}</div>
                    {renderDetail()}
                  </div>
                )}
              </section>
            )}

            {section === 'storage' && (
              <section className="library-section" aria-labelledby="library-storage-title">
                <div className="library-section-heading">
                  <div>
                    <h3 id="library-storage-title">Storage &amp; Paths</h3>
                    <p>
                      Paths and disk figures come from the native desktop host. Nothing is guessed or constructed from an assumed
                      environment.
                    </p>
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void onRefresh()} disabled={libraryInfoLoading}>
                    Refresh storage
                  </button>
                </div>
                {!hostAvailable ? (
                  <div className="library-empty" data-testid="model-library-storage-browser">
                    <strong>Desktop host required for storage inspection</strong>
                    <span>
                      Browser development mode cannot read a native model cache. Use the desktop app or the explicit CLI installer (
                      <code>npm run fetch:model</code>). No native path is invented in browser mode.
                    </span>
                    <span>
                      Changing the cache location is restart-time configuration only: in the desktop app close FabPoser and start it with{' '}
                      <code>--models-dir &lt;path&gt;</code> or set <code>FABPOSER_MODELS_DIR</code>. No fake Browse or Move control is
                      offered.
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="library-storage-grid">
                      <div className="library-panel">
                        <span className="overline">MODEL CACHE ROOT</span>
                        <code className="library-path" data-testid="model-library-storage-root">
                          {cacheRoot || 'Unavailable'}
                        </code>
                        <div className="library-actions">
                          {cacheRoot && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => void copyText(cacheRoot, 'storage-root', 'Model cache path')}
                              data-testid="model-library-copy-root"
                            >
                              {copiedKey === 'storage-root' ? 'Copied' : 'Copy path'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void openFolder()}
                            disabled={openingFolder}
                            data-testid="model-library-open-folder"
                          >
                            {openingFolder ? 'Opening…' : 'Open model folder'}
                          </button>
                        </div>
                        <p>
                          {hostInfo?.modelsRootIsDefault
                            ? 'Default location under this user’s FabPoser data root.'
                            : 'Explicitly configured location (CLI --models-dir or FABPOSER_MODELS_DIR).'}
                        </p>
                        {hostInfo?.defaultModelsRoot && (
                          <div className="library-storage-row">
                            <span>Default path</span>
                            <code>{hostInfo.defaultModelsRoot}</code>
                          </div>
                        )}
                      </div>
                      <div className="library-panel">
                        <span className="overline">CAPACITY</span>
                        <strong data-testid="model-library-storage-total">
                          {formatModelBytes(libraryInfo?.totalInstalledBytes ?? installedSummary)}
                        </strong>
                        <p>Total existing installed model files</p>
                        <p>
                          <strong data-testid="model-library-storage-free">
                            {freeDisk === null ? 'Unavailable' : formatModelBytes(freeDisk)}
                          </strong>{' '}
                          free on the model volume
                        </p>
                      </div>
                      <div className="library-panel">
                        <span className="overline">INSTALLED MANIFEST</span>
                        <code className="library-path" data-testid="model-library-storage-manifest">
                          {libraryInfo?.installedManifestPath ?? 'Unavailable'}
                        </code>
                        {libraryInfo?.installedManifestPath && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void copyText(libraryInfo.installedManifestPath, 'storage-manifest', 'Installed manifest path')}
                          >
                            {copiedKey === 'storage-manifest' ? 'Copied' : 'Copy manifest path'}
                          </button>
                        )}
                        <p>
                          Verification checks installed files against the pinned catalogue hashes; use Verify installation on any installed
                          model.
                        </p>
                      </div>
                    </div>

                    <div className="library-panel">
                      <span className="overline">INSTALLED FILES</span>
                      {installedEntries.length === 0 ? (
                        <p className="library-muted">No installed models are recorded in this cache.</p>
                      ) : (
                        installedEntries.map((entry) => {
                          const info = libraryInfo?.models.find((model) => model.modelId === entry.id);
                          return (
                            <div className="library-storage-model" key={entry.id}>
                              <strong>{entry.name}</strong>
                              <span className="mono">{entry.id}</span>
                              {info ? (
                                info.files.map((file) => (
                                  <div className="library-storage-row" key={file.file}>
                                    <code>{file.path}</code>
                                    <span className="library-muted">
                                      {formatModelBytes(file.actualBytes)} · SHA-256 <span className="mono">{file.sha256}</span>
                                    </span>
                                  </div>
                                ))
                              ) : (
                                <p className="library-muted">
                                  Exact installed file paths are available when the desktop host reports the cache.
                                </p>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className="library-panel" data-testid="model-library-partials">
                      <span className="overline">PARTIAL DOWNLOADS</span>
                      {(libraryInfo?.partials ?? []).length === 0 ? (
                        <p className="library-muted">No partial download files were found in the model cache.</p>
                      ) : (
                        (libraryInfo?.partials ?? []).map((part) => (
                          <div className="library-storage-row" key={part.file}>
                            <code>{part.path}</code>
                            <span className="library-muted">
                              {formatModelBytes(part.bytes)} on disk ·{' '}
                              {part.hasVerifiedSidecar
                                ? `verified sidecar covers ${formatModelBytes(part.verifiedBytes)}; Range resume possible`
                                : 'no verified sidecar; next download restarts safely from zero'}
                            </span>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="library-panel library-panel-callout">
                      <span className="overline">CHANGING THE CACHE LOCATION</span>
                      <strong>Restart-time configuration only in v0.9.2</strong>
                      <p>
                        The model cache directory cannot be safely repointed at runtime because the native model cache and WebView2 mapping
                        are bound at startup. No fake Browse or Move control is offered. To use a different location, close FabPoser and
                        start it with
                        <code>--models-dir &lt;path&gt;</code> or set <code>FABPOSER_MODELS_DIR</code> before launch; existing files are not
                        moved automatically. A staged copy/verify migration is an explicit future design item.
                      </p>
                    </div>
                  </>
                )}
              </section>
            )}
          </main>
        </div>

        {deleteEntry && (
          <div className="library-confirm-backdrop">
            <div
              className="library-confirm"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="model-delete-title"
              aria-describedby="model-delete-description"
              data-testid="model-delete-dialog"
            >
              <span className="overline">DELETE CACHED MODEL</span>
              <h3 id="model-delete-title">Delete {deleteEntry.name}?</h3>
              <p id="model-delete-description">
                This removes only verified files for <strong>{deleteEntry.id}</strong> from the model cache. Saved FabPoser projects keep
                their embedded source, depth and scene assets and are not modified.
              </p>
              <dl className="library-confirm-list">
                <div>
                  <dt>Model cache path</dt>
                  <dd className="mono">{cacheRoot || 'Unavailable in browser mode'}</dd>
                </div>
                <div>
                  <dt>Files to remove ({deleteFiles.length})</dt>
                  <dd>
                    <ul>
                      {deleteFiles.map((file) => (
                        <li key={file.file}>
                          <span className="mono">{file.file}</span>
                          <span className="library-muted"> — {file.path}</span>
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
                <div>
                  <dt>Approximate storage freed</dt>
                  <dd>{formatModelBytes(deleteBytes)}</dd>
                </div>
                <div>
                  <dt>Download state</dt>
                  <dd>
                    {activeModelId === deleteTargetId
                      ? 'Download is active for this model — cancel it explicitly before deleting.'
                      : 'No active download for this model.'}
                  </dd>
                </div>
              </dl>
              {deleteError && (
                <div className="library-inline-error" role="alert" data-testid="model-delete-error">
                  <strong>Deletion failed</strong>
                  <span>{deleteError}</span>
                </div>
              )}
              <div className="library-confirm-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  data-testid="model-delete-cancel"
                  onClick={() => {
                    setDeleteTargetId(null);
                    setDeleteError(null);
                  }}
                  disabled={deleting}
                >
                  Keep model
                </button>
                <button
                  type="button"
                  className="btn btn-primary library-danger-btn"
                  data-testid="model-delete-confirm"
                  onClick={() => void confirmDelete()}
                  disabled={deleting || activeModelId === deleteTargetId || !hostAvailable}
                >
                  {deleting ? 'Deleting…' : 'Delete cached model'}
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="sr-only" role="status" aria-live="polite" data-testid="model-library-announcement">
          {announcement}
        </div>
      </div>
    </div>
  );
}
