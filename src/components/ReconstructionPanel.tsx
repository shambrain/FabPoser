import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { isNativeHost } from '../nativeHost';
import { Badge, PanelHeader, SectionTitle } from './ui';
import type { HardwareWorkerSignal } from '../models/hardwareCapability';
import { composeScene } from '../lib/compositor';
import { CURRENT_ENVIRONMENT, SEETHROUGH_BACKEND, SEETHROUGH_MODEL_PROVENANCE, preflightSeeThrough } from '../models/seeThrough';
import { SEETHROUGH_MODEL_REGISTRY } from '../models/registry';
import {
  assertPrivateTransferConfirmed,
  validatePrivateComputeEndpoint,
  type PrivateComputeEndpoint,
  type SeeThroughWorkerRequest,
  type SeeThroughWorkerProgress,
} from '../models/seeThroughProtocol';
import { PrivateComputeClient, type WorkerPairing, type WorkerPreflight } from '../models/seeThroughClient';
import { reviewReconstructionQuality, type ReconstructionQualityReview } from '../models/reconstructionReview';
import {
  SEETHROUGH_MAX_LAYERS,
  SEETHROUGH_MAX_LAYER_FILE_BYTES,
  SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES,
  buildSeeThroughSceneFromPackage,
  parseSeeThroughPackageManifestJson,
  validateSeeThroughPackageFileNames,
  type SeeThroughNormalizedManifest,
} from '../models/seeThroughPackage';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onToast: (tone: 'info' | 'success' | 'warning' | 'error', message: string) => void;
  onWorkerCapabilityChange?: (worker: HardwareWorkerSignal | undefined) => void;
}

function workerCapabilityFromReport(report: WorkerPreflight, mock: boolean): HardwareWorkerSignal | undefined {
  if (mock || !report.available) return undefined;
  const raw = report as Record<string, unknown>;
  const accelerator =
    typeof raw.accelerator === 'object' && raw.accelerator !== null
      ? (raw.accelerator as { backend?: unknown; deviceName?: unknown; vendorListed?: unknown })
      : undefined;
  const evidenceText = JSON.stringify(raw);
  const backend =
    raw.backend === 'rocm' || accelerator?.backend === 'rocm'
      ? 'rocm'
      : raw.backend === 'xpu' || accelerator?.backend === 'xpu'
        ? 'xpu'
        : /cuda/i.test(evidenceText)
          ? 'cuda'
          : undefined;
  if (!backend) return undefined;
  const deviceName =
    typeof accelerator?.deviceName === 'string'
      ? accelerator.deviceName
      : typeof raw.gpu === 'object' && raw.gpu !== null && typeof (raw.gpu as { name?: unknown }).name === 'string'
        ? (raw.gpu as { name: string }).name
        : undefined;
  return {
    available: true,
    backend,
    evidence: 'real-probe',
    ...(deviceName ? { deviceName } : {}),
    ...(typeof accelerator?.vendorListed === 'boolean' ? { vendorListed: accelerator.vendorListed } : {}),
    ...(typeof raw.quantization === 'string' ? { quantization: raw.quantization } : {}),
  };
}

interface CandidateReview {
  manifest: SeeThroughNormalizedManifest;
  files: Map<string, Uint8Array>;
  beforeUrl: string;
  afterUrl: string;
  fixtureOnly: boolean;
  qualityReview?: ReconstructionQualityReview;
  imported?: { groupId: string; layerIds: string[]; groupName: string; tag: string };
}

interface SelectedPackageFile {
  path: string;
  file: File;
  size: number;
}

function rgbaToDataUrl(rgba: Uint8Array, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(rgba);
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

function selectedRelativePath(file: File): string {
  return ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, '/');
}

/** Serialized remote-job cleanup with retries: cancel (if still active) then delete. */
async function cleanupRemoteJob(client: PrivateComputeClient, jobId: string, attempts = 30): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    try {
      await client.deleteJob(jobId);
      return true;
    } catch (err) {
      const status = typeof err === 'object' && err !== null ? (err as { status?: unknown }).status : undefined;
      if (status === 404) return true;
      await client.cancelJob(jobId).catch(() => undefined);
      if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  return false;
}

/**
 * Validate names and compressed byte budgets before reading any File into memory.
 * Returns relative paths (common selected directory prefix stripped) and File handles.
 */
function planPackageFileReads(fileList: FileList): SelectedPackageFile[] {
  const manifests = Array.from(fileList).filter((f) => selectedRelativePath(f).split('/').pop() === 'manifest.json');
  if (manifests.length !== 1) throw new Error('Selected folder must contain exactly one manifest.json.');
  const manifestPath = selectedRelativePath(manifests[0]);
  const segments = manifestPath.split('/');
  const root = segments.length > 1 ? `${segments.slice(0, -1).join('/')}/` : '';
  const planned: SelectedPackageFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const file of Array.from(fileList)) {
    const full = selectedRelativePath(file);
    const rel = root && full.startsWith(root) ? full.slice(root.length) : full;
    if (!rel) continue;
    if (seen.has(rel)) throw new Error(`Selected folder contains duplicate relative path: ${rel}`);
    seen.add(rel);
    if (file.size === 0) throw new Error(`Selected file is empty: ${rel}`);
    if (rel.toLowerCase().endsWith('.json') && file.size > 2 * 1024 * 1024) {
      throw new Error(`JSON file exceeds the 2 MB metadata limit: ${rel}`);
    }
    if (file.size > SEETHROUGH_MAX_LAYER_FILE_BYTES) {
      throw new Error(`Selected file exceeds the 32 MB per-asset limit: ${rel}`);
    }
    total += file.size;
    if (total > SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES) {
      throw new Error('Selected package exceeds the 128 MB total package byte limit.');
    }
    planned.push({ path: rel, file, size: file.size });
  }
  validateSeeThroughPackageFileNames(planned.map((p) => p.path));
  if (!planned.some((p) => p.path === 'manifest.json')) throw new Error('Selected folder has no manifest.json at its package root.');
  return planned;
}

export function ReconstructionPanel({ state, dispatch, onToast, onWorkerCapabilityChange }: Props) {
  const source = state.source;
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    // React JSX typings do not expose webkitdirectory; set it on the DOM node.
    const el = inputRef.current;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, []);

  const localPreflight = useMemo(() => preflightSeeThrough({ ...CURRENT_ENVIRONMENT }), []);
  const [backend, setBackend] = useState<'local' | 'private-compute'>('local');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [endpointId, setEndpointId] = useState('');
  const [hostLabel, setHostLabel] = useState('');
  const [pairingToken, setPairingToken] = useState('');
  const [certPin, setCertPin] = useState('');
  const [preparedRotationPin, setPreparedRotationPin] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [consentSnapshot, setConsentSnapshot] = useState<string | null>(null);
  const [endpointState, setEndpointState] = useState<{ ok: boolean; message: string; endpoint?: PrivateComputeEndpoint } | null>(null);
  const [pairing, setPairing] = useState<WorkerPairing | null>(null);
  const [pairConsent, setPairConsent] = useState(false);
  const [profile, setProfile] = useState<'low' | 'balanced' | 'quality'>('balanced');
  const [remotePreflight, setRemotePreflight] = useState<WorkerPreflight | null>(null);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteBusyLabel, setRemoteBusyLabel] = useState('');
  const [remoteJob, setRemoteJob] = useState<{
    jobId: string;
    status: string;
    events: SeeThroughWorkerProgress[];
    error: string | null;
    manifestHint?: { sha256: string; layers: number };
  } | null>(null);
  const remoteClientRef = useRef<PrivateComputeClient | null>(null);
  const remoteJobAbortRef = useRef<AbortController | null>(null);
  const pendingCleanupRef = useRef<{ client: PrivateComputeClient; jobId: string } | null>(null);
  const [packageBusy, setPackageBusy] = useState(false);
  const [packageError, setPackageError] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<CandidateReview | null>(null);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [termsAcknowledged, setTermsAcknowledged] = useState(false);
  const endpointFieldsKey = useMemo(
    () => JSON.stringify([endpointUrl.trim(), endpointId.trim(), hostLabel.trim(), pairingToken.trim(), certPin.trim()]),
    [endpointUrl, endpointId, hostLabel, pairingToken, certPin],
  );
  const sourceIdentityKey = useMemo(() => (source ? `${source.sha256}:${source.width}x${source.height}` : 'no-source'), [source]);
  const consentKey = `${endpointFieldsKey}|${sourceIdentityKey}`;
  useEffect(() => {
    // Any edit to target/host/token/pin invalidates pairing/validation and cancels/cleans pending work.
    const old = remoteClientRef.current;
    remoteClientRef.current = null;
    remoteJobAbortRef.current?.abort();
    remoteJobAbortRef.current = null;
    const pending = pendingCleanupRef.current;
    pendingCleanupRef.current = null;
    // Serialize cleanup before session revocation: unpair (DELETE /v1/pair) only after
    // cancel/delete have completed, otherwise the cleanup requests would receive 401
    // and could leave a GPU job running on the worker.
    void (async () => {
      if (pending) await cleanupRemoteJob(pending.client, pending.jobId);
      if (old) await old.unpair().catch(() => undefined);
    })();
    setConsent(false);
    setConsentSnapshot(null);
    setEndpointState(null);
    setPairing(null);
    setPairConsent(false);
    setRemotePreflight(null);
    setPreparedRotationPin(null);
    onWorkerCapabilityChange?.(undefined);
    setRemoteJob((prev) => (prev && ['running', 'created', 'ready', 'cancelling'].includes(prev.status) ? prev : null));
  }, [endpointFieldsKey, onWorkerCapabilityChange]);
  useEffect(() => {
    // Consent is bound to the exact source hash/dimensions as well as the endpoint; a new
    // artwork requires fresh per-job confirmation.
    setConsent(false);
    setConsentSnapshot(null);
  }, [sourceIdentityKey]);
  useEffect(
    () => () => {
      remoteJobAbortRef.current?.abort();
      const pending = pendingCleanupRef.current;
      pendingCleanupRef.current = null;
      const client = remoteClientRef.current;
      remoteClientRef.current = null;
      void (async () => {
        if (pending) await cleanupRemoteJob(pending.client, pending.jobId);
        if (client) await client.unpair().catch(() => undefined);
      })();
    },
    [],
  );
  const sourcePreviewUrl = useMemo(() => (source ? rgbaToDataUrl(source.rgba, source.width, source.height) : null), [source]);

  const validateEndpoint = (): void => {
    try {
      const endpoint = validatePrivateComputeEndpoint({
        baseUrl: endpointUrl,
        endpointId,
        hostLabel,
        pairingToken,
        ...(certPin.trim() ? { certificatePinSha256: certPin.trim() } : {}),
      });
      if (!source) throw new Error('Import a source image first.');
      if (!consent || consentSnapshot !== consentKey) {
        throw new Error('Explicit confirmation is required for this exact source and endpoint before validating remote transfer.');
      }
      assertPrivateTransferConfirmed(
        endpoint,
        {
          explicitRemoteTransferConsent: true,
          endpointHost: new URL(endpoint.baseUrl).host,
          endpointId: endpoint.endpointId,
        },
        { width: source.width, height: source.height, sha256: source.sha256 },
      );
      setEndpointState({
        ok: true,
        message: `Endpoint contract valid (${endpoint.baseUrl}, ${endpoint.endpointId}). No image has been sent. ${
          endpoint.certificatePinSha256
            ? isNativeHost()
              ? 'Certificate pin format accepted; the desktop native TLS transport will enforce chain, hostname and leaf pin during connection.'
              : 'Certificate pin format accepted; pin enforcement requires the desktop native TLS transport (browser fetch cannot pin certificates).'
            : isNativeHost()
              ? 'HTTPS uses the desktop native TLS transport with standard OS chain/hostname validation.'
              : 'HTTPS uses OS/WebView certificate validation.'
        } Live job submission still requires an explicitly paired worker transport.`,
        endpoint,
      });
    } catch (err) {
      setEndpointState({ ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  };

  const buildPrivateEndpoint = (): PrivateComputeEndpoint => {
    if (!source) throw new Error('Import a source image first.');
    return validatePrivateComputeEndpoint({
      baseUrl: endpointUrl,
      endpointId,
      hostLabel,
      pairingToken,
      ...(certPin.trim() ? { certificatePinSha256: certPin.trim() } : {}),
    });
  };

  const handleConnectPrivate = async () => {
    const cleaned = await cleanupPrivateJob();
    if (!cleaned) {
      onToast('warning', 'Previous remote job cleanup is still pending; wait a moment and retry.');
      return;
    }
    setRemoteBusy(true);
    setRemoteBusyLabel('Checking worker identity and pairing…');
    setEndpointState(null);
    setRemotePreflight(null);
    setPreparedRotationPin(null);
    onWorkerCapabilityChange?.(undefined);
    setRemoteJob(null);
    try {
      if (!pairConsent) throw new Error('Confirm that you trust this exact endpoint before pairing.');
      if (certPin.trim() && !isNativeHost()) {
        throw new Error(
          'Certificate pin enforcement requires the desktop native TLS transport; browser fetch cannot enforce a pin. Remove the pin field for OS certificate validation, or use the Windows desktop host.',
        );
      }
      const endpoint = buildPrivateEndpoint();
      const client = new PrivateComputeClient(endpoint);
      remoteClientRef.current = client;
      const health = await client.health();
      if (health.protocolVersion !== 1) throw new Error(`Unsupported worker protocol version ${health.protocolVersion}.`);
      const paired = await client.pair('FabPoser desktop reconstruction panel');
      setPairing(paired);
      setEndpointState({
        ok: true,
        message: `Paired with ${paired.workerName} (endpoint ${paired.endpointId}, worker ${paired.workerVersion}) using a short-lived session. ${
          paired.mockMode ? 'MOCK protocol worker: no real inference is performed.' : 'Live private compute worker.'
        } Session token is memory-only and not written to project files.`,
        endpoint,
      });
      setRemoteBusyLabel('Running worker hardware/model preflight…');
      const report = await client.preflight(profile);
      setRemotePreflight(report);
      onWorkerCapabilityChange?.(workerCapabilityFromReport(report, paired.mockMode));
      onToast(
        report.available ? 'success' : 'warning',
        report.available
          ? paired.mockMode
            ? 'Connected to MOCK protocol worker (fixture only, not real inference).'
            : `Worker preflight passed for ${paired.workerName}.`
          : `Worker preflight blocked: ${report.reason ?? 'see report'}`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      remoteClientRef.current = null;
      setPairing(null);
      setRemotePreflight(null);
      onWorkerCapabilityChange?.(undefined);
      setEndpointState({ ok: false, message });
      onToast('error', `Private worker connection failed: ${message}`);
    } finally {
      setRemoteBusy(false);
      setRemoteBusyLabel('');
    }
  };

  const refreshPrivatePreflight = async (nextProfile = profile) => {
    const client = remoteClientRef.current;
    if (!client || !client.isPaired()) {
      onToast('warning', 'Connect and pair a private worker before preflight.');
      return;
    }
    setRemoteBusy(true);
    setRemoteBusyLabel('Running worker hardware/model preflight…');
    try {
      const report = await client.preflight(nextProfile);
      setRemotePreflight(report);
      onWorkerCapabilityChange?.(workerCapabilityFromReport(report, client.pairing()?.mockMode === true));
      onToast(
        report.available ? 'success' : 'warning',
        report.available ? 'Worker preflight passed.' : (report.reason ?? 'Worker preflight blocked.'),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setRemotePreflight(null);
      onWorkerCapabilityChange?.(undefined);
      onToast('error', `Worker preflight failed: ${message}`);
    } finally {
      setRemoteBusy(false);
      setRemoteBusyLabel('');
    }
  };

  const prepareCertificateRotation = async () => {
    const client = remoteClientRef.current;
    if (!client || !client.isPaired()) {
      onToast('warning', 'Connect and pair a private worker before requesting a rotation pin.');
      return;
    }
    setRemoteBusy(true);
    setRemoteBusyLabel('Requesting authenticated next certificate pin…');
    try {
      const result = await client.prepareCertificateRotation();
      setPreparedRotationPin(result.nextPinSha256);
      onToast(
        'info',
        'Next certificate pin received over the authenticated pinned session. Current trust is unchanged until you explicitly adopt it.',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPreparedRotationPin(null);
      onToast('error', `Certificate rotation request failed: ${message}`);
    } finally {
      setRemoteBusy(false);
      setRemoteBusyLabel('');
    }
  };

  const adoptPreparedCertificateRotation = async () => {
    const client = remoteClientRef.current;
    if (!client?.preparedCertificatePin()) {
      onToast('warning', 'No authenticated next certificate pin has been prepared.');
      return;
    }
    // Revoke the old server session before switching trust; a failed network
    // revocation still clears the local session, and the prepared pin is retained
    // only for this explicit adoption step.
    await client.revoke({ keepPreparedRotation: true }).catch(() => undefined);
    const adopted = client.adoptPreparedCertificatePin();
    if (!adopted) {
      onToast('warning', 'No authenticated next certificate pin has been prepared.');
      return;
    }
    remoteClientRef.current = null;
    setPreparedRotationPin(null);
    setCertPin(adopted);
    setPairing(null);
    setRemotePreflight(null);
    setPairConsent(false);
    setRemoteJob(null);
    onWorkerCapabilityChange?.(undefined);
    setEndpointState({
      ok: true,
      message: `Adopted the authenticated next certificate pin (${adopted.slice(0, 12)}…). Reconnect after the operator switches the worker certificate; the previous pin is no longer trusted by this form.`,
    });
    onToast('info', 'Next certificate pin adopted for reconnect. Current session was cleared.');
  };

  const clearEndpointUnpair = async () => {
    const client = remoteClientRef.current;
    remoteClientRef.current = null;
    remoteJobAbortRef.current?.abort();
    remoteJobAbortRef.current = null;
    const pending = pendingCleanupRef.current;
    pendingCleanupRef.current = null;
    if (pending) {
      await cleanupRemoteJob(pending.client, pending.jobId);
    }
    if (client) {
      try {
        await client.unpair();
      } catch {
        // unpair still clears local session state even if the host is unreachable
      }
    }
    setEndpointUrl('');
    setEndpointId('');
    setHostLabel('');
    setPairingToken('');
    setCertPin('');
    setConsent(false);
    setConsentSnapshot(null);
    setPairConsent(false);
    setPreparedRotationPin(null);
    setEndpointState(null);
    setPairing(null);
    setRemotePreflight(null);
    onWorkerCapabilityChange?.(undefined);
    setRemoteJob(null);
    onToast('info', 'Private endpoint session revoked/cleared. Pairing secrets were never stored in project files.');
  };

  const profileOptions = (p: 'low' | 'balanced' | 'quality') => {
    if (p === 'low')
      return { quantization: 'nf4' as const, resolution: 1024, depthResolution: 768, steps: 30, groupOffload: true, cpuOffload: true };
    if (p === 'balanced')
      return { quantization: 'nf4' as const, resolution: 1280, depthResolution: 768, steps: 30, groupOffload: true, cpuOffload: true };
    return { quantization: 'none' as const, resolution: 1536, depthResolution: 1024, steps: 30, groupOffload: false, cpuOffload: false };
  };

  const startPrivateJob = async () => {
    const client = remoteClientRef.current;
    if (!source) {
      onToast('warning', 'Import a source artwork first.');
      return;
    }
    if (!client || !client.isPaired() || !pairing) {
      onToast('warning', 'Connect and pair the trusted private worker first.');
      return;
    }
    if (!termsAcknowledged) {
      onToast('warning', 'Acknowledge the See-through LICENSE/NOTICE terms before sending a job.');
      return;
    }
    if (!remotePreflight?.available) {
      onToast('warning', 'Worker preflight is not ready; resolve the compatibility report before sending artwork.');
      return;
    }
    if (!consent || consentSnapshot !== consentKey) {
      onToast('warning', 'Explicit per-job transfer confirmation is required for this exact source and endpoint.');
      return;
    }
    const cleaned = await cleanupPrivateJob();
    if (!cleaned) {
      onToast('warning', 'Previous remote job cleanup is still pending; wait a moment and retry.');
      return;
    }
    const endpoint = buildPrivateEndpoint();
    const confirmation = {
      explicitRemoteTransferConsent: true as const,
      endpointHost: new URL(endpoint.baseUrl).host,
      endpointId: endpoint.endpointId,
    };
    assertPrivateTransferConfirmed(endpoint, confirmation, { width: source.width, height: source.height, sha256: source.sha256 });
    const jobId = `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`.slice(0, 79);
    const options = profileOptions(profile);
    const request: SeeThroughWorkerRequest = {
      protocolVersion: 1,
      jobId,
      source: { name: source.name, width: source.width, height: source.height, sha256: source.sha256 },
      options: {
        backend: 'private-compute',
        upstreamRepository: SEETHROUGH_BACKEND.repository,
        upstreamRevision: SEETHROUGH_BACKEND.revision,
        ...options,
        seed: 42,
        maxLayers: SEETHROUGH_MAX_LAYERS,
        outputFormat: 'fabposer-seethrough-package',
        outputSchemaVersion: 1,
      },
      confirmation,
    };
    const abort = new AbortController();
    remoteJobAbortRef.current = abort;
    setRemoteBusy(true);
    setPackageError(null);
    setRemoteJob({ jobId, status: 'created', events: [], error: null });
    pendingCleanupRef.current = { client, jobId };
    try {
      setRemoteBusyLabel('Creating isolated private job…');
      await client.createJob(request, { signal: abort.signal });
      setRemoteJob((prev) => (prev ? { ...prev, status: 'uploading' } : prev));
      setRemoteBusyLabel('Transferring verified source bytes…');
      await client.uploadSource(
        jobId,
        source.bytes,
        source.mime === 'image/jpeg' ? 'image/jpeg' : source.mime === 'image/webp' ? 'image/webp' : 'image/png',
        { signal: abort.signal },
      );
      setRemoteJob((prev) => (prev ? { ...prev, status: 'ready' } : prev));
      await client.startJob(jobId, { signal: abort.signal });
      // Per-job consent is consumed once the confirmed job starts; retries/next jobs require re-confirmation.
      setConsent(false);
      setConsentSnapshot(null);
      setRemoteJob((prev) => (prev ? { ...prev, status: 'running' } : prev));
      setRemoteBusyLabel('Worker is reconstructing (structured progress streaming)…');
      const result = await client.waitForResult(jobId, {
        signal: abort.signal,
        pollIntervalMs: 150,
        timeoutMs: 120 * 60 * 1000,
        onEvent: (event) => {
          setRemoteJob((prev) => {
            if (!prev || prev.jobId !== jobId) return prev;
            const events = [...prev.events, event].slice(-120);
            const status = event.status === 'cancelled' ? 'cancelled' : event.status === 'failed' ? 'failed' : prev.status;
            return { ...prev, events, status };
          });
        },
      });
      if (result.status !== 'succeeded') {
        setRemoteJob((prev) => (prev ? { ...prev, status: result.status, error: result.error?.message ?? null } : prev));
        if (result.error?.code === 'cancelled')
          onToast('info', 'Private reconstruction job cancelled; temporary worker data is cleaned up.');
        else onToast('error', `Private worker failed: ${result.error?.message ?? result.status}`);
        await cleanupPrivateJob();
        return;
      }
      setRemoteBusyLabel('Verifying result manifest and downloading selected layer assets…');
      // Keep the job in a cancellable running state until download/review preparation completes.
      const downloaded = await client.downloadResults(jobId, result, { signal: abort.signal });
      const importSource = { width: source.width, height: source.height, sha256: source.sha256, rgba: source.rgba };
      const full = await buildSeeThroughSceneFromPackage({
        scene: state.scene,
        source: importSource,
        manifest: downloaded.manifest,
        files: downloaded.files,
      });
      const before = composeScene({
        scene: state.scene,
        sourceRgba: source.rgba,
        width: source.width,
        height: source.height,
        rawDepth: null,
        workingDepth: null,
        revisionKey: `st-before:${state.editRevision}`,
      });
      const reviewLayers = new Set(full.layerIds);
      const reviewComposite = composeScene({
        scene: { ...full.scene, layers: full.scene.layers.filter((l) => reviewLayers.has(l.id)) },
        sourceRgba: source.rgba,
        width: source.width,
        height: source.height,
        rawDepth: null,
        workingDepth: null,
        revisionKey: `st-review-after:${jobId}`,
      });
      const fixtureOnly = downloaded.manifest.stats?.fixtureOnly === true || /fixture|mock/i.test(downloaded.manifest.upstream.backend);
      const qualityReview = reviewReconstructionQuality({
        sourceRgba: source.rgba,
        compositeRgba: reviewComposite.rgba,
        width: source.width,
        height: source.height,
        layers: downloaded.manifest.layers,
      });
      setCandidate({
        manifest: downloaded.manifest,
        files: downloaded.files,
        beforeUrl: rgbaToDataUrl(before.rgba, source.width, source.height),
        afterUrl: rgbaToDataUrl(reviewComposite.rgba, source.width, source.height),
        fixtureOnly,
        qualityReview,
      });
      setSelectedTags(new Set(downloaded.manifest.layers.map((l) => l.tag)));
      setRemoteJob((prev) =>
        prev
          ? {
              ...prev,
              status: 'succeeded',
              events: [
                ...prev.events,
                {
                  protocolVersion: 1,
                  jobId,
                  stage: 'ready-for-import',
                  status: 'completed',
                  fraction: null,
                  message: `Downloaded ${downloaded.files.size} verified files (${downloaded.downloadedBytes} bytes).`,
                } satisfies SeeThroughWorkerProgress,
              ].slice(-120),
              manifestHint: { sha256: downloaded.manifestSha256, layers: downloaded.manifest.layers.length },
            }
          : prev,
      );
      onToast(
        'success',
        `Private worker result verified (${downloaded.manifest.layers.length} layers, ${downloaded.downloadedBytes} bytes). Review before importing; temporary worker data is deleted after import or rejection.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setRemoteJob((prev) => (prev ? { ...prev, status: abort.signal.aborted ? 'cancelled' : 'failed', error: message } : prev));
      onToast(
        abort.signal.aborted ? 'info' : 'error',
        abort.signal.aborted ? 'Private job wait cancelled; worker cleanup requested.' : `Private reconstruction failed: ${message}`,
      );
      // Cancel any active/failed job before retrying deletion so the worker stops GPU work
      // and releases its job directory before the next job can start.
      await client.cancelJob(jobId).catch(() => undefined);
      await cleanupPrivateJob();
    } finally {
      remoteJobAbortRef.current = null;
      setRemoteBusy(false);
      setRemoteBusyLabel('');
    }
  };

  const cancelPrivateJob = () => {
    remoteJobAbortRef.current?.abort();
    const client = remoteClientRef.current;
    const jobId = remoteJob?.jobId;
    if (client && jobId) {
      void client.cancelJob(jobId).catch(() => undefined);
    }
  };

  const cleanupPrivateJob = async (): Promise<boolean> => {
    const pending = pendingCleanupRef.current;
    if (!pending) return true;
    const cleared = await cleanupRemoteJob(pending.client, pending.jobId);
    if (cleared && pendingCleanupRef.current === pending) pendingCleanupRef.current = null;
    return cleared;
  };

  const jobLocked =
    remoteBusy || Boolean(remoteJob && ['created', 'uploading', 'ready', 'running', 'cancelling'].includes(remoteJob.status));

  const openPackagePicker = () => inputRef.current?.click();

  const handlePackageFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (!source) {
      setPackageError('Import the source artwork first; See-through packages are checked against its dimensions and SHA-256.');
      return;
    }
    if (!termsAcknowledged) {
      setPackageError('Acknowledge the model LICENSE/NOTICE terms above before importing See-through packages.');
      return;
    }
    setPackageError(null);
    setPackageBusy(true);
    try {
      const planned = planPackageFileReads(fileList);
      const files = new Map<string, Uint8Array>();
      let totalRead = 0;
      for (const item of planned) {
        const bytes = new Uint8Array(await item.file.arrayBuffer());
        totalRead += bytes.length;
        if (bytes.length > SEETHROUGH_MAX_LAYER_FILE_BYTES || totalRead > SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES) {
          throw new Error('Selected package exceeded the 32 MB per-asset / 128 MB total byte limits while reading.');
        }
        files.set(item.path, bytes);
      }
      validateSeeThroughPackageFileNames([...files.keys()]);
      const manifestBytes = files.get('manifest.json');
      if (!manifestBytes) throw new Error('Selected folder has no manifest.json.');
      const manifestText = new TextDecoder().decode(manifestBytes);
      const manifest = parseSeeThroughPackageManifestJson(manifestText);
      const fixtureOnly = manifest.stats?.fixtureOnly === true || /fixture/i.test(manifest.upstream.backend);
      const importSource = { width: source.width, height: source.height, sha256: source.sha256, rgba: source.rgba };
      const full = await buildSeeThroughSceneFromPackage({
        scene: state.scene,
        source: importSource,
        manifest,
        files,
      });
      const before = composeScene({
        scene: state.scene,
        sourceRgba: source.rgba,
        width: source.width,
        height: source.height,
        rawDepth: null,
        workingDepth: null,
        revisionKey: `st-before:${state.editRevision}`,
      });
      const reviewComposite = composeScene({
        scene: { ...full.scene, layers: full.scene.layers.filter((l) => new Set(full.layerIds).has(l.id)) },
        sourceRgba: source.rgba,
        width: source.width,
        height: source.height,
        rawDepth: null,
        workingDepth: null,
        revisionKey: `st-review-after:${manifest.job.id}`,
      });
      const qualityReview = reviewReconstructionQuality({
        sourceRgba: source.rgba,
        compositeRgba: reviewComposite.rgba,
        width: source.width,
        height: source.height,
        layers: manifest.layers,
      });
      setCandidate({
        manifest,
        files,
        beforeUrl: rgbaToDataUrl(before.rgba, source.width, source.height),
        afterUrl: rgbaToDataUrl(reviewComposite.rgba, source.width, source.height),
        fixtureOnly,
        qualityReview,
      });
      setSelectedTags(new Set(manifest.layers.map((l) => l.tag)));
      onToast(
        'info',
        `See-through package validated: ${manifest.layers.length} semantic layer${manifest.layers.length === 1 ? '' : 's'} ready for review.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setCandidate(null);
      setSelectedTags(new Set());
      setPackageError(message);
      onToast('error', `See-through package rejected: ${message}`);
    } finally {
      setPackageBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  };

  const importSelected = async () => {
    if (!candidate || !source || candidate.imported) return;
    if (selectedTags.size === 0) {
      onToast('warning', 'Select at least one semantic layer to import.');
      return;
    }
    setPackageBusy(true);
    setPackageError(null);
    try {
      const result = await buildSeeThroughSceneFromPackage({
        scene: state.scene,
        source: { width: source.width, height: source.height, sha256: source.sha256, rgba: source.rgba },
        manifest: candidate.manifest,
        files: candidate.files,
        includeTags: [...selectedTags],
      });
      const group = result.scene.groups?.find((g) => g.id === result.groupId);
      const importTag = `Import See-through reconstruction (${result.layerCount} layers)`;
      dispatch({
        type: 'SET_SCENE',
        scene: result.scene,
        selectedIds: [result.groupId],
        selectedLayerId: state.selectedLayerId,
        tag: importTag,
      });
      setCandidate({
        ...candidate,
        imported: {
          groupId: result.groupId,
          layerIds: result.layerIds,
          groupName: group?.name ?? 'See-through Reconstruction',
          tag: importTag,
        },
      });
      await cleanupPrivateJob();
      onToast(
        'success',
        `Imported ${result.layerCount} AI-inferred semantic layer${result.layerCount === 1 ? '' : 's'} into “${group?.name ?? 'See-through Reconstruction'}”. Original composite retained and immutable.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPackageError(message);
      onToast('error', `See-through import failed: ${message}`);
    } finally {
      setPackageBusy(false);
    }
  };

  const rejectAll = () => {
    setCandidate(null);
    setSelectedTags(new Set());
    setPackageError(null);
    void cleanupPrivateJob();
    onToast('info', 'See-through review rejected. The scene and original source were not changed.');
  };

  const undoImport = () => {
    if (!candidate?.imported || state.history.past.length === 0 || state.history.lastTag !== candidate.imported.tag) {
      onToast('warning', 'The reconstruction import is not the latest undo step; use Layers history to undo deliberately.');
      return;
    }
    dispatch({ type: 'UNDO' });
    setCandidate(null);
    setSelectedTags(new Set());
    onToast('info', 'See-through import undone. Original scene restored.');
  };

  return (
    <aside className="right-panel reconstruction-panel" data-testid="reconstruction-panel">
      <PanelHeader title="Anime Reconstruction" right={<Badge tone={localPreflight.available ? 'green' : 'amber'}>See-through</Badge>} />
      <div className="reconstruct-card" data-testid="reconstruct-source-preview">
        {source ? (
          <>
            <div className="reconstruct-source-row">
              {sourcePreviewUrl && <img src={sourcePreviewUrl} alt="Source artwork preview" className="reconstruct-source-thumb" />}
              <div className="reconstruct-source-meta">
                <strong>{source.name}</strong>
                <div>
                  {source.width} ? {source.height} ? {source.mime} ? immutable source
                </div>
                <code data-testid="reconstruct-source-hash" title={source.sha256}>
                  SHA-256 {source.sha256}
                </code>
              </div>
            </div>
            <div className="hint-box">
              Source pixels and hash remain immutable; derived AI layers are stored separately and labeled ai-inferred.
            </div>
          </>
        ) : (
          <div className="hint-box">Import a source artwork to enable reconstruction review.</div>
        )}
      </div>
      <SectionTitle right={<Badge tone="blue">upstream {SEETHROUGH_BACKEND.revision.slice(0, 8)}</Badge>}>
        Compute &amp; preflight
      </SectionTitle>
      <div className="hint-box" data-testid="reconstruct-preflight">
        <strong>{SEETHROUGH_BACKEND.name}</strong>
        <div>
          Pinned upstream: <code>{SEETHROUGH_BACKEND.revision}</code> (inference/scripts/ inference_psd_quantized.py; utilities live under
          common/utils at this revision).
        </div>
        <div>
          Anime Marigold depth: <code>{SEETHROUGH_MODEL_PROVENANCE[1].revision.slice(0, 12)}</code> · NF4{' '}
          <code>{SEETHROUGH_MODEL_PROVENANCE[2].revision.slice(0, 12)}</code>. LayerDiff 3D:{' '}
          <code>{SEETHROUGH_MODEL_PROVENANCE[3].revision.slice(0, 12)}</code> · NF4{' '}
          <code>{SEETHROUGH_MODEL_PROVENANCE[4].revision.slice(0, 12)}</code>. Weights inherit OpenRAIL++-M / Open RAIL-M use restrictions;
          never bundled or auto-downloaded.
        </div>
      </div>
      <div className="reconstruct-backend-tabs" role="group" aria-label="Compute backend">
        <button
          type="button"
          className={`btn btn-sm ${backend === 'local' ? 'btn-primary' : 'btn-secondary'}`}
          data-testid="reconstruct-backend-local"
          onClick={() => setBackend('local')}
        >
          Local isolated worker
        </button>
        <button
          type="button"
          className={`btn btn-sm ${backend === 'private-compute' ? 'btn-primary' : 'btn-secondary'}`}
          data-testid="reconstruct-backend-private"
          onClick={() => setBackend('private-compute')}
        >
          Private compute worker
        </button>
      </div>

      {backend === 'local' ? (
        <div className="reconstruct-card" data-testid="reconstruct-local-panel">
          <div className="reconstruct-status-line">
            <Badge tone={localPreflight.available ? 'green' : 'red'}>{localPreflight.available ? 'available' : 'blocked'}</Badge>
            <span>
              Python {CURRENT_ENVIRONMENT.pythonVersion} · {CURRENT_ENVIRONMENT.gpuName} · build {CURRENT_ENVIRONMENT.osBuild}
            </span>
          </div>
          <ul className="reconstruct-checks">
            {localPreflight.checks.map((check) => (
              <li key={check.name} data-ok={check.ok ? 'true' : 'false'}>
                <strong>{check.ok ? 'OK' : 'BLOCKED'}</strong> {check.name}: {check.detail}
              </li>
            ))}
          </ul>
          {localPreflight.reason && (
            <div className="hint-box warning-box" data-testid="reconstruct-local-blocker">
              {localPreflight.reason}. No Torch/CUDA/ROCm runtime or model weights were installed automatically. Real inference is not
              claimed on this host; use the pinned worker in an isolated compatible Python 3.12 + CUDA/ROCm environment, or import a
              validated source-aligned package below.
            </div>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            data-testid="reconstruct-local-start"
            disabled={!localPreflight.available || !termsAcknowledged}
            title={
              !termsAcknowledged ? 'Acknowledge the applicable model LICENSE/NOTICE terms first.' : (localPreflight.reason ?? 'unavailable')
            }
          >
            Start local inference (blocked without compatible runtime / live launch not wired)
          </button>
        </div>
      ) : (
        <div className="reconstruct-card" data-testid="reconstruct-private-panel">
          <div className="hint-box">
            Private compute receives your source image only when you confirm the exact host and endpoint for one job. HTTPS origin, pairing
            token, OS certificate validation and no cloud fallback are required. An optional certificate pin is accepted only by a native
            TLS transport that enforces pinning (browser fetch cannot enforce it). Pairing secrets are never stored in project JSON.
          </div>
          <label className="field-label">
            Endpoint HTTPS origin
            <input
              className="text-input"
              data-testid="reconstruct-endpoint-url"
              placeholder="https://10.0.0.5:8443"
              disabled={jobLocked}
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
            />
          </label>
          <div className="field-row">
            <label className="field-label grow">
              Endpoint id
              <input
                className="text-input"
                data-testid="reconstruct-endpoint-id"
                placeholder="worker-1"
                disabled={jobLocked}
                value={endpointId}
                onChange={(e) => setEndpointId(e.target.value)}
              />
            </label>
            <label className="field-label grow">
              Host label
              <input
                className="text-input"
                data-testid="reconstruct-host-label"
                placeholder="Studio GPU worker"
                disabled={jobLocked}
                value={hostLabel}
                onChange={(e) => setHostLabel(e.target.value)}
              />
            </label>
          </div>
          <label className="field-label">
            Pairing token (session-only, never saved in .fposer)
            <input
              className="text-input"
              type="password"
              data-testid="reconstruct-pairing-token"
              autoComplete="off"
              disabled={jobLocked}
              value={pairingToken}
              onChange={(e) => setPairingToken(e.target.value)}
            />
          </label>
          <label className="field-label">
            Optional certificate pin SHA-256 (64 lowercase hex)
            <input
              className="text-input"
              data-testid="reconstruct-cert-pin"
              disabled={jobLocked}
              value={certPin}
              onChange={(e) => setCertPin(e.target.value)}
            />
          </label>
          <div className="hint-box">
            Live pairing is explicit: FabPoser performs a liveness check, exchanges the session-only pairing token for a 2-hour in-memory
            session (matching the 120-minute maximum job wait window) and then retrieves the worker capability/hardware/model preflight
            report. No artwork is transferred until you confirm the exact source hash, target endpoint and per-job consent below.
          </div>
          <label className="reconstruct-consent">
            <input
              type="checkbox"
              data-testid="reconstruct-pair-consent"
              disabled={jobLocked}
              checked={pairConsent}
              onChange={(e) => setPairConsent(e.target.checked)}
            />
            I explicitly confirm that this exact endpoint ({endpointUrl.trim() || 'unset'} / {endpointId.trim() || 'unset'}) is a trusted
            worker I intend to pair with.
          </label>
          <div className="btn-grid">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="reconstruct-connect-btn"
              disabled={
                !source ||
                remoteBusy ||
                !pairConsent ||
                !endpointUrl.trim() ||
                !endpointId.trim() ||
                !hostLabel.trim() ||
                !pairingToken.trim()
              }
              onClick={() => void handleConnectPrivate()}
            >
              {remoteBusy && !remoteJob ? remoteBusyLabel || 'Connecting…' : pairing ? 'Re-pair worker' : 'Connect & pair trusted worker'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="reconstruct-preflight-refresh"
              disabled={!pairing || remoteBusy}
              onClick={() => void refreshPrivatePreflight(profile)}
            >
              Refresh hardware preflight
            </button>
          </div>
          <label className="field-label">
            Inference profile (recorded with result; no silent quality downgrade)
            <select
              className="text-input"
              data-testid="reconstruct-profile"
              value={profile}
              disabled={remoteBusy || remoteJob?.status === 'running'}
              onChange={(e) => {
                const next = e.target.value as 'low' | 'balanced' | 'quality';
                setProfile(next);
                if (pairing) void refreshPrivatePreflight(next);
              }}
            >
              <option value="low">Low memory — NF4, 1024 px LayerDiff / 768 px depth, group+CPU offload, sequential loading</option>
              <option value="balanced">Balanced — NF4, 1280 px / 768 px, group+CPU offload</option>
              <option value="quality">Quality - BF16, 1536 px / 1024 px, requires validated high-VRAM CUDA/ROCm hardware</option>
            </select>
          </label>
          {pairing && (
            <div className="hint-box success-box" data-testid="reconstruct-connection-state">
              <strong>
                {pairing.mockMode ? 'MOCK protocol worker paired (no real inference)' : 'Private worker paired'}: {pairing.workerName}
              </strong>
              <div>
                Endpoint <code>{pairing.endpointId}</code> · worker <code>{pairing.workerVersion}</code> · session expires{' '}
                {new Date(pairing.expiresAt).toLocaleTimeString()} (short-lived, memory-only).
              </div>
              {pairing.mockMode && (
                <div>
                  This host is a synthetic protocol-test worker. Its output is explicitly labelled fixture/mock and is not See-through
                  inference.
                </div>
              )}
            </div>
          )}
          {pairing && (
            <div className="reconstruct-card" data-testid="reconstruct-rotation-card">
              <div className="reconstruct-status-line">
                <strong>Certificate rotation</strong>
                <Badge tone={preparedRotationPin ? 'amber' : 'neutral'}>{preparedRotationPin ? 'next pin prepared' : 'not prepared'}</Badge>
              </div>
              <div className="card-meta">
                A replacement pin is accepted only from the operator-authenticated pinned session. Fetching never changes current trust;
                adopt explicitly, then reconnect after the worker switches certificates.
              </div>
              <div className="btn-grid">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  data-testid="reconstruct-prepare-rotation"
                  disabled={remoteBusy || !pairing}
                  onClick={() => void prepareCertificateRotation()}
                >
                  Fetch next certificate pin
                </button>
                {preparedRotationPin && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    data-testid="reconstruct-adopt-rotation"
                    disabled={remoteBusy || !pairing}
                    onClick={() => void adoptPreparedCertificateRotation()}
                  >
                    Adopt next pin for reconnect
                  </button>
                )}
              </div>
              {preparedRotationPin && (
                <code className="fetch-hint" data-testid="reconstruct-next-cert-pin">
                  {preparedRotationPin}
                </code>
              )}
            </div>
          )}
          {remotePreflight && (
            <div className="reconstruct-card" data-testid="reconstruct-preflight-report">
              <div className="reconstruct-status-line">
                <Badge tone={remotePreflight.available ? 'green' : 'red'}>{remotePreflight.available ? 'worker ready' : 'blocked'}</Badge>
                <span>
                  Its {remotePreflight.workerVersion ? `worker ${String(remotePreflight.workerVersion)}` : 'worker'} compatibility report
                </span>
              </div>
              <ul className="reconstruct-checks">
                {remotePreflight.checks.map((check) => (
                  <li key={check.name} data-ok={check.ok ? 'true' : 'false'}>
                    <strong>{check.ok ? 'OK' : 'BLOCKED'}</strong> {check.name}: {check.detail}
                  </li>
                ))}
              </ul>
              {remotePreflight.reason && <div className="hint-box warning-box">{remotePreflight.reason}</div>}
              {typeof remotePreflight.profiles === 'object' && remotePreflight.profiles !== null && (
                <div className="hint-box">
                  Model installation/cache state is reported by the pinned snapshot checks above. Model profiles available:{' '}
                  {Object.entries(remotePreflight.profiles as Record<string, { quantization?: string; description?: string }>).map(
                    ([name, def]) => (
                      <code key={name}>
                        {name}:{def.quantization}
                      </code>
                    ),
                  )}
                  . Install weights explicitly with <code>install_models.py --profile &lt;low|balanced|quality&gt;</code>.
                </div>
              )}
            </div>
          )}
          {source && (
            <div className="hint-box" data-testid="reconstruct-transfer-summary">
              <strong>Per-job transfer summary (no image sent yet)</strong>
              <div>
                Source: {source.name} ? {source.width} ? {source.height} ? SHA-256 <code>{source.sha256}</code>
              </div>
              <div>
                Target: {endpointUrl.trim() || '(not set)'} ? endpoint id {endpointId.trim() || '(not set)'} ? host label{' '}
                {hostLabel.trim() || '(not set)'}
              </div>
              <div>
                Models: upstream {SEETHROUGH_BACKEND.revision.slice(0, 8)} ? profile {profile} (
                {profileOptions(profile).quantization === 'nf4'
                  ? `NF4 LayerDiff3D 96f9311f + Marigold e53b344b ? ${profileOptions(profile).resolution} px / ${profileOptions(profile).depthResolution} px`
                  : `BF16 LayerDiff3D 4477e6ce + Marigold 4f4ffc46 ? ${profileOptions(profile).resolution} px / ${profileOptions(profile).depthResolution} px`}
                ); assets transferred: source image bytes + filename/dimensions/hash only (no project JSON/tokens).
              </div>
              <div>
                Stages: preflight -&gt; validate-source -&gt; load-layerdiff -&gt; layerdiff -&gt; write-semantic-layers -&gt;
                unload-layerdiff -&gt; load-marigold -&gt; depth -&gt; unload-marigold -&gt; postprocess -&gt; validate-outputs -&gt;
                ready-for-import.
              </div>
              <div>Retention: private job temporary storage is deleted after completion/cancellation unless explicitly retained.</div>
            </div>
          )}
          <label className="reconstruct-consent">
            <input
              type="checkbox"
              data-testid="reconstruct-remote-consent"
              disabled={jobLocked}
              checked={consent}
              onChange={(e) => {
                const checked = e.target.checked;
                setConsent(checked);
                setConsentSnapshot(checked ? consentKey : null);
              }}
            />
            I explicitly confirm sending this source artwork (filename, dimensions, SHA-256) to this specific private host for one
            reconstruction job.
          </label>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-testid="reconstruct-remote-validate"
            disabled={jobLocked}
            onClick={validateEndpoint}
          >
            Validate private endpoint contract
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            data-testid="reconstruct-unpair"
            disabled={jobLocked}
            onClick={clearEndpointUnpair}
          >
            Clear / unpair session fields
          </button>
          {endpointState && (
            <div className={`hint-box${endpointState.ok ? '' : ' warning-box'}`} data-testid="reconstruct-remote-result">
              {endpointState.message}
            </div>
          )}
          <div className="btn-grid">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="reconstruct-remote-start"
              disabled={
                !pairing ||
                !remotePreflight?.available ||
                remoteBusy ||
                !termsAcknowledged ||
                !consent ||
                consentSnapshot !== consentKey ||
                remoteJob?.status === 'running'
              }
              onClick={() => void startPrivateJob()}
              title={
                !pairing
                  ? 'Connect and pair the trusted private worker first.'
                  : !remotePreflight?.available
                    ? 'Worker preflight is blocked or not refreshed.'
                    : !consent
                      ? 'Explicit per-job confirmation is required.'
                      : 'Create an isolated job, transfer the source, run inference and review results'
              }
            >
              {remoteBusy
                ? remoteBusyLabel || 'Working…'
                : remoteJob?.status === 'failed'
                  ? 'Retry private job (new job id)'
                  : 'Start private reconstruction job'}
            </button>
            {remoteJob && ['created', 'uploading', 'ready', 'running', 'cancelling'].includes(remoteJob.status) && (
              <button type="button" className="btn btn-danger btn-sm" data-testid="reconstruct-job-cancel" onClick={cancelPrivateJob}>
                Cancel job
              </button>
            )}
          </div>
          {remoteJob && (
            <div className="reconstruct-card" data-testid="reconstruct-job-status">
              <div className="reconstruct-status-line">
                <Badge
                  tone={
                    remoteJob.status === 'succeeded'
                      ? 'green'
                      : remoteJob.status === 'failed' || remoteJob.status === 'cancelled'
                        ? 'red'
                        : 'amber'
                  }
                >
                  {remoteJob.status}
                </Badge>
                <span>
                  Job <code>{remoteJob.jobId}</code> · {remoteJob.events.length} progress event{remoteJob.events.length === 1 ? '' : 's'}
                </span>
              </div>
              {remoteJob.manifestHint && (
                <div className="hint-box success-box" data-testid="reconstruct-job-result-summary">
                  Manifest SHA-256 <code>{remoteJob.manifestHint.sha256}</code> · {remoteJob.manifestHint.layers} verified semantic layers
                  downloaded. Review below before importing; rejection or import purges worker job data.
                </div>
              )}
              {remoteJob.error && (
                <div className="hint-box warning-box" data-testid="reconstruct-job-error">
                  {remoteJob.error}
                </div>
              )}
              {remoteJob.status === 'running' && (
                <div className="hint-box" data-testid="reconstruct-job-progress">
                  {remoteJob.events.length > 0
                    ? `${remoteJob.events[remoteJob.events.length - 1].stage} · ${remoteJob.events[remoteJob.events.length - 1].status} · ${
                        remoteJob.events[remoteJob.events.length - 1].message ?? 'working'
                      }`
                    : 'Waiting for structured worker stage progress…'}
                </div>
              )}
              {remoteJob.events.length > 0 && (
                <details data-testid="reconstruct-job-events">
                  <summary>Structured stage progress</summary>
                  <ul className="reconstruct-checks">
                    {remoteJob.events.slice(-30).map((event, idx) => (
                      <li key={`${event.stage}-${event.status}-${idx}`} data-ok={event.status === 'completed' ? 'true' : 'false'}>
                        <strong>{event.status}</strong> {event.stage}
                        {event.message ? `: ${event.message}` : ''}
                        {event.elapsedMs !== undefined ? ` (${event.elapsedMs} ms)` : ''}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {remoteJob.status === 'failed' && (
                <div className="hint-box">
                  Failed inference left the original source, existing scene and project data unchanged. Fix the reported issue or switch
                  worker profile, then retry to create a new isolated job id. Temporary worker data is deleted on failure/cancel.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <SectionTitle right={<Badge tone="amber">no bundled weights</Badge>}>Model provenance &amp; license terms</SectionTitle>
      <div className="reconstruct-card" data-testid="reconstruct-licenses">
        <div className="hint-box">
          Pinned upstream <code>{SEETHROUGH_BACKEND.revision}</code>. Each checkpoint is audited individually; inherited OpenRAIL++-M /
          OpenRAIL-M terms are not replaced by the See-through code Apache-2.0 license. Full verbatim LICENSE/NOTICE texts:{' '}
          <code>docs/third-party/see-through/</code> and machine-readable hashes <code>docs/evidence/v06-model-manifest.json</code>.
        </div>
        <details className="reconstruct-license-details" data-testid="reconstruct-license-details">
          <summary>Exact components, revisions, weight pins &amp; use restrictions</summary>
          <ul className="reconstruct-license-list">
            {SEETHROUGH_MODEL_REGISTRY.map((model) => (
              <li key={model.key} data-testid={`reconstruct-license-${model.key}`}>
                <strong>{model.component}</strong>
                <div>
                  <code>{model.repository.replace('https://huggingface.co/', 'hf:')}</code> @ <code>{model.revision.slice(0, 12)}</code>
                </div>
                <div>Code: {model.codeLicense}</div>
                <div>Weights: {model.weightsLicense}</div>
                <div className="reconstruct-license-restrictions">{model.inheritedRestrictions}</div>
                {model.weightFiles.length > 0 && (
                  <div>
                    {model.weightFiles.length} pinned weight file{model.weightFiles.length === 1 ? '' : 's'} (SHA-256):
                    {model.weightFiles.map((f) => (
                      <code key={f.file} title={`${f.file} ? ${f.bytes} bytes ? ${f.sha256}`}>
                        {f.file.split('/').pop()}:{f.sha256.slice(0, 8)}
                      </code>
                    ))}
                  </div>
                )}
                <div className="reconstruct-license-file">
                  LICENSE <code>{model.licenseFile.split('/').pop()}</code>
                  {model.noticeFile ? (
                    <>
                      {' '}
                      ? NOTICE <code>{model.noticeFile.split('/').pop()}</code>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <div className="hint-box">
            Authors&apos; clarification ({'https://github.com/shitagaki-lab/see-through/issues/43'}): commercial use is permitted for the
            released weights, but the OpenRAIL-derived families require their applicable use restrictions to be included in enforceable
            terms governing use when distributed or hosted as a service. This summary is not legal advice; read the captured texts before
            installing or redistributing weights.
          </div>
        </details>
        <label className="reconstruct-consent">
          <input
            type="checkbox"
            data-testid="reconstruct-terms-ack"
            checked={termsAcknowledged}
            onChange={(e) => setTermsAcknowledged(e.target.checked)}
          />
          I reviewed the applicable LICENSE/NOTICE terms and will retain attribution and satisfy inherited use restrictions before
          installing, using or redistributing any See-through weights.
        </label>
        {termsAcknowledged ? (
          <div className="hint-box success-box" data-testid="reconstruct-install-flow">
            <strong>Explicit manual install only ? FabPoser never bundles or auto-downloads weights.</strong>
            <pre className="reconstruct-install-code">{`git clone https://github.com/shitagaki-lab/see-through.git <upstream-dir>
git -C <upstream-dir> checkout fc4440db7c076518e313f378e28b1504e9886a95
# Isolated Python 3.12 env on a compatible CUDA/ROCm host only:
#   pip install -r requirements.txt -r requirements-inference-bnb.txt
#   torch==2.8.0+cu128 (upstream requirements.txt)
# Place explicit pinned snapshots in <models-dir>/seethrough-layerdiff3d-nf4 and
# <models-dir>/seethrough-marigold-nf4 (or non-suffix for --quantization none).
python worker/seethrough/worker.py preflight --upstream-dir <upstream-dir> --models-dir <models-dir> --quantization nf4
python worker/seethrough/worker.py run --request request.json --source <source.png> --package-dir <out-package> --upstream-dir <upstream-dir> --models-dir <models-dir>`}</pre>
            <div>
              Then return here and import the validated source-aligned package folder. Preflight verifies the exact pinned checkout, weight
              byte sizes and SHA-256 before any job can start.
            </div>
          </div>
        ) : (
          <div className="hint-box" data-testid="reconstruct-install-locked">
            Acknowledge the terms above to view the explicit manual install commands. Local and remote inference remain unavailable on this
            host without a compatible runtime/weights or a paired private worker.
          </div>
        )}
      </div>

      <SectionTitle right={<Badge tone="neutral">local package</Badge>}>Import worker output</SectionTitle>
      <div className="reconstruct-card">
        <div className="hint-box">
          Select a validated <code>manifest.json</code> package directory produced by the isolated worker. Every layer is checked for source
          dimensions, SHA-256, alignment, alpha and depth before review; compressed file count/size limits are enforced before reading. No
          network request is made. Acknowledge the license terms above to enable package import.
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden-input"
          data-testid="seethrough-package-input"
          onChange={(e) => void handlePackageFiles(e.target.files)}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          data-testid="reconstruct-import-package"
          disabled={!source || !termsAcknowledged || packageBusy || Boolean(candidate?.imported)}
          onClick={openPackagePicker}
        >
          {packageBusy ? 'Validating package…' : 'Select package folder…'}
        </button>
        {!source && <div className="hint-box">Import a source artwork first.</div>}
        {source && !termsAcknowledged && (
          <div className="hint-box" data-testid="reconstruct-import-locked">
            Acknowledge the model LICENSE/NOTICE terms to enable package import.
          </div>
        )}
        {packageError && (
          <div className="hint-box warning-box" data-testid="reconstruct-error">
            {packageError}
          </div>
        )}
      </div>

      {candidate && source && (
        <div data-testid="reconstruct-review" className="reconstruct-review">
          <SectionTitle
            right={
              <Badge tone={candidate.imported ? 'green' : 'blue'}>
                {candidate.manifest.layers.length} semantic layer{candidate.manifest.layers.length === 1 ? '' : 's'}
              </Badge>
            }
          >
            Review reconstruction
          </SectionTitle>
          <div className="reconstruct-preview-grid">
            <figure>
              <img data-testid="reconstruct-before" src={candidate.beforeUrl} alt="Original composite preview" />
              <figcaption>Before · original scene</figcaption>
            </figure>
            <figure>
              <img data-testid="reconstruct-after" src={candidate.afterUrl} alt="See-through reconstruction preview" />
              <figcaption>After · AI-inferred composite</figcaption>
            </figure>
          </div>
          {candidate.fixtureOnly && (
            <div className="hint-box warning-box" data-testid="reconstruct-fixture-warning">
              <strong>Fixture-only contract test package ? NOT real See-through model inference.</strong> Backend:{' '}
              <code>{candidate.manifest.upstream.backend}</code>. This synthetic package exercises import/review behavior and says nothing
              about real artwork decomposition quality.
            </div>
          )}
          {candidate.qualityReview && (
            <div
              className={`hint-box ${candidate.qualityReview.level === 'ok' ? 'success-box' : 'warning-box'}`}
              data-testid="reconstruct-quality-review"
              data-level={candidate.qualityReview.level}
            >
              <strong>
                Quality review: {candidate.qualityReview.level === 'ok' ? 'no retention warnings' : candidate.qualityReview.level}
              </strong>
              {candidate.qualityReview.metrics.sourceTransparent && candidate.qualityReview.metrics.foregroundRecall !== null ? (
                <div>
                  Authored-source-alpha diagnostic (review only, not ground truth): foreground retained{' '}
                  {Math.round(candidate.qualityReview.metrics.foregroundRecall * 100)}% · background contamination{' '}
                  {Math.round((1 - (candidate.qualityReview.metrics.foregroundPrecision ?? 1)) * 100)}%
                </div>
              ) : candidate.qualityReview.metrics.opaqueSourceDroppedFraction !== null ? (
                <div>
                  Effectively opaque source diagnostic: {Math.round(candidate.qualityReview.metrics.opaqueSourceDroppedFraction * 100)}% of
                  source pixels became transparent.
                </div>
              ) : null}
              {candidate.qualityReview.warnings.length > 0 && (
                <ul data-testid="reconstruct-quality-warnings">
                  {candidate.qualityReview.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
              <div>
                Review-only observations: reject, edit layer alpha/depth, or hide/delete problematic layers. No automatic class suppression
                or source modification is applied.
              </div>
            </div>
          )}
          <div className="hint-box">
            Source-aligned package from job <code>{candidate.manifest.job.id}</code> ? backend{' '}
            <code>{candidate.manifest.upstream.backend}</code> ? upstream <code>{candidate.manifest.upstream.revision.slice(0, 8)}</code> ?{' '}
            {candidate.manifest.upstream.quantization} ? {candidate.manifest.frame.width}?{candidate.manifest.frame.height}. Layers are
            AI-inferred; generated/hidden content is not recovered truth. The immutable original source remains in the scene. After import,
            select a semantic layer and open <strong>Layer Edit</strong> to paint its own alpha and local depth without changing the global
            mask/depth or original source.
          </div>
          {!candidate.imported ? (
            <>
              <div className="reconstruct-review-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  data-testid="reconstruct-select-all"
                  onClick={() => setSelectedTags(new Set(candidate.manifest.layers.map((l) => l.tag)))}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  data-testid="reconstruct-select-none"
                  onClick={() => setSelectedTags(new Set())}
                >
                  Select none
                </button>
              </div>
              <ul className="reconstruct-layer-list" data-testid="reconstruct-layers">
                {candidate.manifest.layers.map((layer) => {
                  const slug = layer.tag.replace(/[^a-z0-9]+/g, '-');
                  return (
                    <li key={layer.tag}>
                      <label>
                        <input
                          type="checkbox"
                          data-testid={`reconstruct-layer-${slug}`}
                          checked={selectedTags.has(layer.tag)}
                          onChange={() => toggleTag(layer.tag)}
                        />
                        <span className="reconstruct-layer-order">#{layer.order}</span>
                        <span className="reconstruct-layer-name">{layer.displayName || layer.tag}</span>
                        <code>{layer.tag}</code>
                        {layer.depth && <Badge tone="neutral">depth</Badge>}
                        {layer.opacity !== undefined && layer.opacity < 1 && <Badge tone="amber">{Math.round(layer.opacity * 100)}%</Badge>}
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="btn-grid">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="reconstruct-import-selected"
                  disabled={packageBusy || selectedTags.size === 0}
                  onClick={() => void importSelected()}
                >
                  Import selected ({selectedTags.size})
                </button>
                <button type="button" className="btn btn-danger btn-sm" data-testid="reconstruct-reject-all" onClick={rejectAll}>
                  Reject all
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="hint-box success-box" data-testid="reconstruct-imported">
                Imported {candidate.imported.layerIds.length} layer{candidate.imported.layerIds.length === 1 ? '' : 's'} into{' '}
                <code>{candidate.imported.groupName}</code> as one undoable scene command. Rename/reorder/visibility/lock/opacity and
                depth-transform corrections are available in Layers; per-layer alpha/local-depth painting is available in the Layer Edit
                mode.
              </div>
              <div className="btn-grid">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="reconstruct-open-layers"
                  onClick={() => dispatch({ type: 'SET_EDITOR_MODE', mode: 'layers' })}
                >
                  Open Layers to inspect/correct
                </button>
                <button type="button" className="btn btn-secondary btn-sm" data-testid="reconstruct-undo-import" onClick={undoImport}>
                  Undo import
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <div className="hint-box">
        Privacy: source art stays local by default. No automatic upload, cloud fallback, telemetry or model download occurs. Remote compute
        requires explicit per-job consent and a paired authenticated HTTPS endpoint. See-through outputs are derived AI-inferred assets,
        never source-faithful recovery.
      </div>
    </aside>
  );
}
