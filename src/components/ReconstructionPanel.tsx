import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { Badge, PanelHeader, SectionTitle } from './ui';
import { composeScene } from '../lib/compositor';
import { CURRENT_ENVIRONMENT, SEETHROUGH_BACKEND, SEETHROUGH_MODEL_PROVENANCE, preflightSeeThrough } from '../models/seeThrough';
import { SEETHROUGH_MODEL_REGISTRY } from '../models/registry';
import { assertPrivateTransferConfirmed, validatePrivateComputeEndpoint, type PrivateComputeEndpoint } from '../models/seeThroughProtocol';
import {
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
}

interface CandidateReview {
  manifest: SeeThroughNormalizedManifest;
  files: Map<string, Uint8Array>;
  beforeUrl: string;
  afterUrl: string;
  fixtureOnly: boolean;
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

export function ReconstructionPanel({ state, dispatch, onToast }: Props) {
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
  const [consent, setConsent] = useState(false);
  const [consentSnapshot, setConsentSnapshot] = useState<string | null>(null);
  const [endpointState, setEndpointState] = useState<{ ok: boolean; message: string; endpoint?: PrivateComputeEndpoint } | null>(null);
  const [packageBusy, setPackageBusy] = useState(false);
  const [packageError, setPackageError] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<CandidateReview | null>(null);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [termsAcknowledged, setTermsAcknowledged] = useState(false);
  const endpointFieldsKey = useMemo(
    () => JSON.stringify([endpointUrl.trim(), endpointId.trim(), hostLabel.trim(), pairingToken.trim(), certPin.trim()]),
    [endpointUrl, endpointId, hostLabel, pairingToken, certPin],
  );
  useEffect(() => {
    // Any edit to target/host/token/pin invalidates prior consent and validation.
    setConsent(false);
    setConsentSnapshot(null);
    setEndpointState(null);
  }, [endpointFieldsKey]);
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
      if (!consent || consentSnapshot !== endpointFieldsKey) {
        throw new Error('Explicit confirmation is required for these exact endpoint fields before validating remote transfer.');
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
            ? 'Certificate pin format accepted; pin enforcement requires a native TLS transport (browser fetch cannot pin certificates).'
            : 'HTTPS uses OS/WebView certificate validation.'
        } Live job submission still requires an explicitly paired worker transport.`,
        endpoint,
      });
    } catch (err) {
      setEndpointState({ ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  };

  const clearEndpointUnpair = (): void => {
    setEndpointUrl('');
    setEndpointId('');
    setHostLabel('');
    setPairingToken('');
    setCertPin('');
    setConsent(false);
    setConsentSnapshot(null);
    setEndpointState(null);
    onToast('info', 'Private endpoint fields and pairing token cleared for this session.');
  };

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
      const after = composeScene({
        scene: full.scene,
        sourceRgba: source.rgba,
        width: source.width,
        height: source.height,
        rawDepth: null,
        workingDepth: null,
        revisionKey: 'st-after',
      });
      setCandidate({
        manifest,
        files,
        beforeUrl: rgbaToDataUrl(before.rgba, source.width, source.height),
        afterUrl: rgbaToDataUrl(after.rgba, source.width, source.height),
        fixtureOnly,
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
              value={pairingToken}
              onChange={(e) => setPairingToken(e.target.value)}
            />
          </label>
          <label className="field-label">
            Optional certificate pin SHA-256 (64 lowercase hex)
            <input className="text-input" data-testid="reconstruct-cert-pin" value={certPin} onChange={(e) => setCertPin(e.target.value)} />
          </label>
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
                Models: upstream fc4440db ? NF4 LayerDiff3D 96f9311f + Marigold e53b344b; assets transferred: source PNG bytes +
                filename/dimensions/hash only (no project JSON/tokens).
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
              checked={consent}
              onChange={(e) => {
                const checked = e.target.checked;
                setConsent(checked);
                setConsentSnapshot(checked ? endpointFieldsKey : null);
              }}
            />
            I explicitly confirm sending this source artwork (filename, dimensions, SHA-256) to this specific private host for one
            reconstruction job.
          </label>
          <button type="button" className="btn btn-secondary btn-sm" data-testid="reconstruct-remote-validate" onClick={validateEndpoint}>
            Validate private endpoint contract
          </button>
          <button type="button" className="btn btn-ghost btn-xs" data-testid="reconstruct-unpair" onClick={clearEndpointUnpair}>
            Clear / unpair session fields
          </button>
          {endpointState && (
            <div className={`hint-box${endpointState.ok ? '' : ' warning-box'}`} data-testid="reconstruct-remote-result">
              {endpointState.message}
            </div>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            data-testid="reconstruct-remote-start"
            disabled
            title="No paired private compute host is configured for this session."
          >
            Run on private worker (pairing transport not connected)
          </button>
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
          <div className="hint-box">
            Source-aligned package from job <code>{candidate.manifest.job.id}</code> ? backend{' '}
            <code>{candidate.manifest.upstream.backend}</code> ? upstream <code>{candidate.manifest.upstream.revision.slice(0, 8)}</code> ?{' '}
            {candidate.manifest.upstream.quantization} ? {candidate.manifest.frame.width}?{candidate.manifest.frame.height}. Layers are
            AI-inferred; generated/hidden content is not recovered truth. The immutable original source remains in the scene; per-layer
            derived alpha/depth painting is not implemented in v0.6.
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
                depth-transform corrections are available in Layers.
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
