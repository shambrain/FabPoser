import { useEffect, useRef } from 'react';
import { describeRecovery, type RecoveryCandidate } from '../state/projectRecovery';

interface Props {
  info: RecoveryCandidate;
  busy: boolean;
  error: string | null;
  onRecover: () => void;
  onDiscard: () => void;
}

export function RecoveryDialog({ info, busy, error, onRecover, onDiscard }: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const summary = describeRecovery(info);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.querySelector<HTMLElement>('[data-testid="recovery-recover"]')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled])')).filter(
        (element) => element.offsetParent !== null,
      );
      if (items.length === 0) return;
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

  const timestamp = info.savedAtUtc || info.modifiedAtUtc;
  return (
    <div className="unsaved-dialog-backdrop" data-testid="recovery-dialog-backdrop">
      <div
        className="unsaved-dialog recovery-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="recovery-dialog-title"
        aria-describedby="recovery-dialog-description"
        ref={dialogRef}
        tabIndex={-1}
        data-testid="recovery-dialog"
      >
        <span className="overline">RECOVERY SNAPSHOT</span>
        <h2 id="recovery-dialog-title">Recover unsaved work?</h2>
        <p id="recovery-dialog-description">
          A bounded autosave recovery snapshot was found from a previous session. Recovering loads it through the normal project parser and
          marks it unsaved; it will never silently overwrite a saved destination until you explicitly save.
        </p>
        <dl className="library-confirm-list">
          <div>
            <dt>Project</dt>
            <dd>{info.projectName || 'Untitled project'}</dd>
          </div>
          <div>
            <dt>Snapshot size</dt>
            <dd>{info.bytes.toLocaleString()} bytes</dd>
          </div>
          <div>
            <dt>Snapshot time (UTC)</dt>
            <dd>{timestamp || 'unknown'}</dd>
          </div>
        </dl>
        {summary.warning && (
          <div className="library-inline-error" role="alert" data-testid="recovery-warning">
            <strong>Recovery caution</strong>
            <span>{summary.warning}</span>
          </div>
        )}
        {error && (
          <div className="library-inline-error" role="alert" data-testid="recovery-error">
            <strong>Recovery failed</strong>
            <span>{error}</span>
          </div>
        )}
        <div className="unsaved-dialog-actions">
          <button type="button" className="btn btn-secondary" data-testid="recovery-discard" onClick={onDiscard} disabled={busy}>
            Discard snapshot
          </button>
          <button type="button" className="btn btn-primary" data-testid="recovery-recover" onClick={onRecover} disabled={busy}>
            {busy ? 'Recovering…' : 'Recover unsaved work'}
          </button>
        </div>
      </div>
    </div>
  );
}
