import type { InstalledModelInfo, ModelVerificationResult } from '../nativeHost';
import { formatModelBytes } from '../models/modelManager';
import type { ModelLibraryCompatibility, ModelLibraryEntry } from '../models/modelLibrary';

export interface InstalledManifestEntry {
  revision?: string;
  installedAt?: string;
  license?: string;
  files?: Array<{ file: string; bytes: number; sha256: string }>;
}

interface Props {
  entry: ModelLibraryEntry;
  installedInfo: InstalledModelInfo | null;
  manifestRecord: InstalledManifestEntry | null;
  compatibility: ModelLibraryCompatibility;
  verification: ModelVerificationResult | null;
  verifying: boolean;
  copiedKey: string | null;
  hostAvailable: boolean;
  onCopy: (text: string, key: string, label: string) => void;
  onVerify?: (modelId: string) => void;
  onDelete?: (modelId: string) => void;
}

function CopyButton({
  value,
  label,
  copyKey,
  copiedKey,
  onCopy,
  testId,
}: {
  value: string;
  label: string;
  copyKey: string;
  copiedKey: string | null;
  onCopy: Props['onCopy'];
  testId?: string;
}) {
  const copied = copiedKey === copyKey;
  return (
    <button
      type="button"
      className="library-copy-btn"
      aria-label={`Copy ${label}`}
      data-testid={testId}
      onClick={() => onCopy(value, copyKey, label)}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function FullValue({
  label,
  value,
  copyKey,
  copiedKey,
  onCopy,
  mono = false,
  testId,
}: {
  label: string;
  value: string;
  copyKey?: string;
  copiedKey: string | null;
  onCopy: Props['onCopy'];
  mono?: boolean;
  testId?: string;
}) {
  return (
    <div className="library-meta-row">
      <span className="library-meta-label">{label}</span>
      <div className={`library-meta-value${mono ? ' mono' : ''}`} data-testid={testId}>
        <span>{value}</span>
        {copyKey && (
          <CopyButton
            value={value}
            label={label}
            copyKey={copyKey}
            copiedKey={copiedKey}
            onCopy={onCopy}
            testId={copyKey ? `copy-${copyKey}` : undefined}
          />
        )}
      </div>
    </div>
  );
}

function ListValue({ label, values }: { label: string; values: string[] }) {
  if (values.length === 0) return null;
  return (
    <div className="library-meta-row">
      <span className="library-meta-label">{label}</span>
      <ul className="library-meta-list">
        {values.map((value, index) => (
          <li key={`${label}-${index}`}>{value}</li>
        ))}
      </ul>
    </div>
  );
}

export function ModelLibraryDetails({
  entry,
  installedInfo,
  manifestRecord,
  compatibility,
  verification,
  verifying,
  copiedKey,
  hostAvailable,
  onCopy,
  onVerify,
  onDelete,
}: Props) {
  const installed = entry.installed || Boolean(installedInfo);
  const installedFiles = installedInfo?.files ?? [];
  const manifestFiles = manifestRecord?.files ?? [];
  const installedAt = installedInfo?.installedAt || manifestRecord?.installedAt || '';
  const installedLicense = installedInfo?.license || manifestRecord?.license || '';
  const pinnedRevision = /^[0-9a-f]{40}$/i.test(entry.revision);

  return (
    <aside className="library-detail" data-testid={`model-detail-panel-${entry.id}`} aria-label={`${entry.name} details`}>
      <div className="library-detail-head">
        <div>
          <span className="overline">{entry.category === 'depth' ? 'MODEL DETAILS' : 'WORKER COMPONENT'}</span>
          <h3>{entry.name}</h3>
          <div className="library-detail-id mono">{entry.id}</div>
        </div>
        <span className={`library-compat library-compat-${compatibility.state}`}>{compatibility.label}</span>
      </div>

      <p className="library-detail-task">{entry.task}</p>
      <p className="library-detail-detail">{compatibility.detail}</p>

      <section className="library-detail-section" aria-label="Identity and runtime">
        <h4>Identity &amp; runtime</h4>
        <FullValue label="Variant" value={entry.variant} onCopy={onCopy} copiedKey={copiedKey} />
        <FullValue label="Family" value={entry.family} onCopy={onCopy} copiedKey={copiedKey} />
        <FullValue label="Precision" value={entry.precision} onCopy={onCopy} copiedKey={copiedKey} />
        <FullValue label="Quantization" value={entry.quantization} onCopy={onCopy} copiedKey={copiedKey} />
        <FullValue
          label="Runtime / provider"
          value={
            entry.providers.length > 0
              ? entry.providers.join(' / ')
              : entry.externalWorkerRequired
                ? 'External private worker'
                : 'Not applicable'
          }
          onCopy={onCopy}
          copiedKey={copiedKey}
        />
        {entry.inputSizes.length > 0 && (
          <FullValue
            label="Validated input sizes"
            value={`${entry.inputSizes.join(', ')} px (default ${entry.defaultInputSize} px)`}
            onCopy={onCopy}
            copiedKey={copiedKey}
          />
        )}
        <FullValue label="Preprocessing" value={entry.preprocess} onCopy={onCopy} copiedKey={copiedKey} />
        <FullValue label="Output convention" value={entry.outputConvention} onCopy={onCopy} copiedKey={copiedKey} />
        <FullValue
          label={entry.externalWorkerRequired ? 'Listed worker weight size (manual external install)' : 'Download size'}
          value={
            entry.externalWorkerRequired
              ? entry.files.length > 0
                ? `${formatModelBytes(entry.diskRequirementBytes)} listed weights; never downloaded or bundled by FabPoser`
                : 'No validated artifact'
              : entry.files.length > 0
                ? formatModelBytes(entry.diskRequirementBytes)
                : 'No downloadable artifact'
          }
          onCopy={onCopy}
          copiedKey={copiedKey}
        />
        <FullValue
          label="Disk requirement"
          value={
            entry.externalWorkerRequired
              ? 'No in-app download; provision the external worker separately'
              : entry.files.length > 0
                ? `${formatModelBytes(entry.diskRequiredWithHeadroomBytes)} including 32 MB headroom`
                : 'No downloadable artifact'
          }
          onCopy={onCopy}
          copiedKey={copiedKey}
        />
        <FullValue
          label="Memory requirement (estimate)"
          value={
            entry.approxMemoryMB > 0
              ? `~${entry.approxMemoryMB} MB estimated peak; not a guarantee`
              : entry.externalWorkerRequired
                ? 'Not estimated for this worker component'
                : 'Not estimated for this model'
          }
          onCopy={onCopy}
          copiedKey={copiedKey}
        />
      </section>

      <section className="library-detail-section" aria-label="Provenance and licences">
        <h4>Provenance &amp; licences</h4>
        <FullValue
          label="Source repository"
          value={entry.repository}
          mono
          copyKey={`repo-${entry.id}`}
          copiedKey={copiedKey}
          onCopy={onCopy}
          testId={`model-repository-${entry.id}`}
        />
        <FullValue
          label={pinnedRevision ? 'Pinned revision' : 'Inspected revision / reference'}
          value={entry.revision}
          mono
          copyKey={`revision-${entry.id}`}
          copiedKey={copiedKey}
          onCopy={onCopy}
          testId={`model-revision-${entry.id}`}
        />
        <FullValue label="Code licence" value={entry.codeLicense} onCopy={onCopy} copiedKey={copiedKey} />
        <FullValue label="Weight licence" value={entry.weightsLicense} onCopy={onCopy} copiedKey={copiedKey} />
        {entry.inheritedRestrictions && (
          <FullValue label="Inherited restrictions" value={entry.inheritedRestrictions} onCopy={onCopy} copiedKey={copiedKey} />
        )}
        {entry.licenseFile && (
          <FullValue label="Captured licence file" value={entry.licenseFile} mono onCopy={onCopy} copiedKey={copiedKey} />
        )}
        {entry.noticeFile && <FullValue label="Captured notice file" value={entry.noticeFile} mono onCopy={onCopy} copiedKey={copiedKey} />}
      </section>

      <section className="library-detail-section" aria-label="Model files">
        <h4>{entry.externalWorkerRequired ? 'External worker weight manifest (never downloaded in-app)' : 'Pinned files'}</h4>
        {entry.files.length === 0 ? (
          <p className="library-muted">No validated downloadable artifact exists for this entry.</p>
        ) : (
          <div className="library-file-list">
            {entry.files.map((file, index) => (
              <div className="library-file-card" key={`${file.file}-${file.sha256}`}>
                <div className="library-file-title">
                  <strong className="mono">{file.file}</strong>
                  <span className="library-muted">{formatModelBytes(file.bytes)}</span>
                </div>
                {file.url && (
                  <FullValue
                    label="Source URL"
                    value={file.url}
                    mono
                    copyKey={`url-${entry.id}-${index}`}
                    copiedKey={copiedKey}
                    onCopy={onCopy}
                  />
                )}
                <FullValue
                  label="SHA-256"
                  value={file.sha256}
                  mono
                  copyKey={`sha-${entry.id}-${index}`}
                  copiedKey={copiedKey}
                  onCopy={onCopy}
                  testId={`model-sha-${entry.id}-${index}`}
                />
                <FullValue label="Bytes" value={String(file.bytes)} mono onCopy={onCopy} copiedKey={copiedKey} />
                {installed && installedFiles[index] && (
                  <FullValue
                    label="Installed path"
                    value={installedFiles[index].path}
                    mono
                    copyKey={`path-${entry.id}-${index}`}
                    copiedKey={copiedKey}
                    onCopy={onCopy}
                    testId={`installed-path-${entry.id}-${index}`}
                  />
                )}
                {!installed && manifestFiles[index] && (
                  <div className="library-muted">Installed metadata present; exact paths are provided by the desktop host.</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="library-detail-section" aria-label="Limitations and status">
        <h4>Evaluation &amp; limitations</h4>
        <FullValue
          label="Status"
          value={entry.evaluationStatus}
          onCopy={onCopy}
          copiedKey={copiedKey}
          testId={`model-status-${entry.id}`}
        />
        {entry.evaluationReason && <p className="library-reason">{entry.evaluationReason}</p>}
        <ListValue label="Limitations" values={entry.limitations} />
      </section>

      {installed && (
        <section className="library-detail-section" aria-label="Installed model state">
          <h4>Installed state</h4>
          {installedAt && <FullValue label="Installed at" value={installedAt} onCopy={onCopy} copiedKey={copiedKey} />}
          {installedLicense ? (
            <FullValue label="Installed licence metadata" value={installedLicense} onCopy={onCopy} copiedKey={copiedKey} />
          ) : (
            <p className="library-muted">
              The host did not report installed licence metadata; the registry code and weight licences are shown above.
            </p>
          )}
          {installedFiles.length > 0 ? (
            <FullValue
              label="Installed total"
              value={formatModelBytes(installedFiles.reduce((sum, file) => sum + file.actualBytes, 0))}
              onCopy={onCopy}
              copiedKey={copiedKey}
            />
          ) : (
            <p className="library-muted">
              This is a browser/CLI development cache view; use the desktop host to inspect exact installed paths and verify or delete
              files.
            </p>
          )}
          {verification && (
            <div
              className={`library-verify-result ${verification.ok ? 'is-ok' : 'is-error'}`}
              role="status"
              data-testid={`model-verify-result-${entry.id}`}
            >
              <strong>{verification.ok ? 'Integrity verified' : 'Integrity verification failed'}</strong>
              <span>
                {verification.ok
                  ? `${verification.files.length} file(s) match pinned SHA-256 and bytes.`
                  : verification.errors.join(' ') || 'Installed files do not match pinned metadata.'}
              </span>
            </div>
          )}
          {hostAvailable && (
            <div className="library-detail-actions">
              {onVerify && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  data-testid={`model-detail-verify-${entry.id}`}
                  onClick={() => onVerify(entry.id)}
                  disabled={verifying}
                >
                  {verifying ? 'Verifying…' : 'Verify installation'}
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm library-danger-btn"
                  data-testid={`model-detail-delete-${entry.id}`}
                  onClick={() => onDelete(entry.id)}
                >
                  Delete cached model…
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </aside>
  );
}
