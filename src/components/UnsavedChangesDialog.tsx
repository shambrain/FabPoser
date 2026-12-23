import { useEffect, useRef } from 'react';

interface Props {
  title: string;
  message: string;
  canSave?: boolean;
  saving?: boolean;
  error?: string | null;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export function UnsavedChangesDialog({ title, message, canSave = true, saving = false, error, onSave, onDiscard, onCancel }: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(dialog?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []).filter((element) => element.offsetParent !== null);
    focusable()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (saving) return;
        event.preventDefault();
        event.stopPropagation();
        cancelRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const items = focusable();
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
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (opener?.isConnected) opener.focus();
    };
  }, [saving]);

  return (
    <div className="unsaved-dialog-backdrop" data-testid="unsaved-dialog-backdrop">
      <div
        className="unsaved-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-dialog-title"
        aria-describedby="unsaved-dialog-description"
        ref={dialogRef}
        tabIndex={-1}
        data-testid="unsaved-dialog"
      >
        <span className="overline">UNSAVED CHANGES</span>
        <h2 id="unsaved-dialog-title">{title}</h2>
        <p id="unsaved-dialog-description">{message}</p>
        {error && (
          <div className="library-inline-error" role="alert">
            <strong>Save failed</strong>
            <span>{error}</span>
          </div>
        )}
        <div className="unsaved-dialog-actions">
          <button type="button" className="btn btn-secondary" data-testid="unsaved-cancel" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-secondary library-danger-btn"
            data-testid="unsaved-discard"
            onClick={onDiscard}
            disabled={saving}
          >
            Discard changes
          </button>
          {canSave && (
            <button type="button" className="btn btn-primary" data-testid="unsaved-save" onClick={onSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save project'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
