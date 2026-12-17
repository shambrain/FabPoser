import { useEffect } from 'react';

const SHORTCUTS: [string, string][] = [
  ['Ctrl+O', 'Open a local image'],
  ['Ctrl+S', 'Save the current project (.fabposer)'],
  ['Ctrl+Shift+E', 'Open the Export PNG dialog'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo settings, camera and mode edits'],
  ['Ctrl+wheel', 'Zoom the picture at the cursor (never the app interface)'],
  ['Ctrl+ + / - / 0', 'Zoom in / out / reset to 100%'],
  ['Shift+0 / Shift+1', 'Zoom to 100% / fit view'],
  ['0', 'Toggle Exact Front (untouched source pixels)'],
  ['F', 'Frame / reset camera zoom & pan (or canvas fit)'],
  ['Esc', 'Close dialog / exit clean preview'],
];

export function HelpDialog({ onClose, onOpenAbout }: { onClose: () => void; onOpenAbout?: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation" data-testid="help-dialog">
      <div className="modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title">
        <div className="modal-head">
          <div>
            <h2 id="help-title">FabPoser help</h2>
            <p className="modal-sub">Move the camera. Keep the artwork.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="help-grid">
          <section>
            <h3>Keyboard shortcuts</h3>
            <dl className="shortcut-list">
              {SHORTCUTS.map(([keys, desc]) => (
                <div key={keys}>
                  <dt>
                    {keys.split(' / ').map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </dt>
                  <dd>{desc}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section>
            <h3>Two renderers, two promises</h3>
            <p>
              <strong>Tiefling Parallax</strong> is a fast cursor-driven shader displacement over a dense depth mesh. The Camera Movement
              slider balances Strafe and Rotate shading; it never rotates a 3D camera.
            </p>
            <p>
              <strong>Orbitable 2.5D</strong> moves a real perspective camera around a pivot: left-drag orbits, right-drag pans, wheel
              zooms. A single depth surface cannot reveal hidden sides or the back; amber marks exposed gaps while orbiting.
            </p>
            <p>
              <strong>Exact Front</strong> shows the untouched source pixels. Exporting “Front / zero angle” with a transparent background
              encodes the decoded source RGBA directly, so pixels and alpha match the imported image at native size.
            </p>
            <p>Camera changes never call image generation and never modify the source file. Everything is local.</p>
          </section>
        </div>
        <div className="help-footer">
          <span>Shortcuts: 1 Camera · 2 Mask · 3 Depth · 4 Layers · [ / ] brush size · B paint/erase · Ctrl+Z/Y undo/redo</span>
          {onOpenAbout && (
            <button type="button" className="btn btn-secondary btn-sm" data-testid="help-about-btn" onClick={onOpenAbout}>
              About FabPoser
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
