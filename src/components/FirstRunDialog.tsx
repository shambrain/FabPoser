import { useEffect, useRef } from 'react';
import type { HostEnvironmentInfo } from '../nativeHost';
import type { HardwareCapabilityReport } from '../models/hardwareCapability';
import { APP_VERSION } from '../state/project';

interface Props {
  hostInfo: HostEnvironmentInfo | null;
  capability: HardwareCapabilityReport;
  installedModels: Record<string, boolean>;
  integratedModelIds: string[];
  onContinueManual: () => void;
  onContinueToModels: () => void;
}

function formatGiB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

export function FirstRunDialog({ hostInfo, capability, installedModels, integratedModelIds, onContinueManual, onContinueToModels }: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>('[data-testid="first-run-continue"]')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, select, textarea')).filter(
        (element) => element.offsetParent !== null,
      );
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !dialog.contains(active)) {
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
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);
  const installedCount = integratedModelIds.filter((id) => installedModels[id]).length;
  const activeProfiles = capability.profiles.filter((p) => p.active);
  const desktop = hostInfo !== null;
  const gpuLabel =
    hostInfo && hostInfo.gpus.length > 0
      ? hostInfo.gpus.map((g) => g.name).join(' · ')
      : capability.facts.webgpuAdapterAvailable
        ? 'WebGPU adapter detected (not yet operation-validated)'
        : 'No validated GPU detected';
  return (
    <div
      className="first-run-overlay"
      data-testid="first-run-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="first-run-title"
      ref={dialogRef}
      tabIndex={-1}
    >
      <div className="first-run-card">
        <div className="first-run-head">
          <img src="/branding/fposer-icon.png" alt="" width={42} height={42} />
          <div>
            <div className="overline">FIRST-RUN SETUP · v{APP_VERSION}</div>
            <h2 id="first-run-title">Welcome to FabPoser</h2>
            <p>
              Move the camera. Keep the artwork. Your source art stays local, no model is downloaded automatically, and the full editor
              works without a GPU or AI model.
            </p>
          </div>
        </div>

        <div className="first-run-grid">
          <section className="first-run-section" data-testid="first-run-components">
            <h3>Component checks</h3>
            <ul className="first-run-checks">
              <li>
                <strong>Editor build</strong>
                <span>FabPoser v{APP_VERSION} loaded</span>
              </li>
              <li>
                <strong>Desktop host</strong>
                <span>{desktop ? 'Native Windows host bridge ready' : 'Browser mode (CLI model installer only)'}</span>
              </li>
              <li>
                <strong>WebView2 runtime</strong>
                <span>{hostInfo?.webView2Version ? hostInfo.webView2Version : desktop ? 'detected' : 'browser-managed'}</span>
              </li>
              <li>
                <strong>Disk space</strong>
                <span>{hostInfo ? `${formatGiB(hostInfo.freeDiskBytes)} free for models and projects` : 'Managed by the browser/OS'}</span>
              </li>
              <li>
                <strong>Depth models</strong>
                <span>
                  {installedCount} of {integratedModelIds.length} integrated models installed; install explicitly in the Model Library
                </span>
              </li>
            </ul>
          </section>

          <section className="first-run-section" data-testid="first-run-hardware">
            <h3>Hardware capability</h3>
            <div className="first-run-kv">
              <span>OS</span>
              <strong>{hostInfo?.osDescription ?? 'Browser environment'}</strong>
              <span>CPU</span>
              <strong>{hostInfo ? `${hostInfo.cpuName} · ${hostInfo.logicalProcessors} threads` : 'Detected by browser runtime'}</strong>
              <span>Memory</span>
              <strong>{hostInfo ? formatGiB(hostInfo.totalRamBytes) : 'Browser-reported estimate'}</strong>
              <span>GPU</span>
              <strong>{gpuLabel}</strong>
            </div>
            <div className="first-run-profiles">
              {activeProfiles.map((profile) => (
                <span key={profile.id} className="first-run-profile" title={profile.detail} data-testid={`first-run-profile-${profile.id}`}>
                  {profile.label} · {profile.state}
                </span>
              ))}
            </div>
            <div className="first-run-status">
              <strong>Editor: ready.</strong> {capability.editor.label}. Import, custom depth, mask/layer editing, save/reopen and export
              work without an AI runtime.
            </div>
            <div className="first-run-status" data-testid="first-run-ai-status">
              <strong>AI:</strong> {capability.ai.label}.
              {!capability.ai.available && ' Use custom depth or install a verified model/connect an approved worker when ready.'}
            </div>
            {capability.warnings.length > 0 && (
              <ul className="first-run-warnings">
                {capability.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="first-run-note">
          AI weights are never bundled. Model downloads are explicit, resumable, hash-verified and stay in your user model cache. Projects
          embed their own source/depth/scene data, so deleting a depth model later does not damage saved projects.
        </div>

        <div className="first-run-actions">
          <button type="button" className="btn btn-secondary" data-testid="first-run-open-models" onClick={onContinueToModels}>
            Open Model Library
          </button>
          <button type="button" className="btn btn-primary" data-testid="first-run-continue" onClick={onContinueManual}>
            Continue in manual / CPU mode
          </button>
        </div>
      </div>
    </div>
  );
}
