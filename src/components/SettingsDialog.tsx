import { useEffect, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { APP_VERSION } from '../state/project';
import { DEFAULT_BACKDROP_PREFS, THEMES, themeDefinition, type BackdropPrefs, type ThemeId } from '../theme/themes';
import { Badge, SliderRow, Toggle } from './ui';

export type SettingsTab = 'themes' | 'background' | 'about';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  backdrop: BackdropPrefs;
  onBackdropChange: (patch: Partial<BackdropPrefs>) => void;
  onClose: () => void;
  initialTab?: SettingsTab;
}

export function SettingsDialog({ state, dispatch, backdrop, onBackdropChange, onClose, initialTab = 'themes' }: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const current = themeDefinition(state.theme);

  return (
    <div className="modal-backdrop" role="presentation" data-testid="settings-dialog">
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-head">
          <div className="settings-title-row">
            <img src="/branding/fposer-icon.png" alt="" className="settings-head-icon" draggable={false} />
            <div>
              <h2 id="settings-title">Settings</h2>
              <p className="modal-sub">Appearance, backdrop and about · local only, saved on this device</p>
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} data-testid="settings-close-btn">
            Esc
          </button>
        </div>

        <div className="settings-tabs" role="tablist" aria-label="Settings sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'themes'}
            className={`settings-tab${tab === 'themes' ? ' is-active' : ''}`}
            data-testid="settings-tab-themes"
            onClick={() => setTab('themes')}
          >
            Themes
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'background'}
            className={`settings-tab${tab === 'background' ? ' is-active' : ''}`}
            data-testid="settings-tab-background"
            onClick={() => setTab('background')}
          >
            Background
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'about'}
            className={`settings-tab${tab === 'about' ? ' is-active' : ''}`}
            data-testid="settings-tab-about"
            onClick={() => setTab('about')}
          >
            About
          </button>
        </div>

        {tab === 'themes' && (
          <div className="settings-panel" role="tabpanel" data-testid="settings-panel-themes">
            <div className="settings-intro">
              <div>
                <h3>Choose a workspace theme</h3>
                <p className="modal-sub">
                  Current: <strong>{current.name}</strong> · {current.tagline}
                </p>
              </div>
              <Badge tone={current.mode === 'dark' ? 'amber' : 'blue'}>
                {current.mode === 'dark' ? 'DARK WORKSPACE' : 'LIGHT WORKSPACE'}
              </Badge>
            </div>
            <div className="theme-grid" role="radiogroup" aria-label="Workspace themes" data-testid="theme-grid">
              {THEMES.map((theme) => {
                const active = state.theme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`theme-card${active ? ' is-active' : ''}`}
                    data-testid={`theme-card-${theme.id}`}
                    onClick={() => dispatch({ type: 'SET_THEME', theme: theme.id as ThemeId })}
                    style={
                      {
                        '--theme-preview-bg': theme.preview.bg,
                        '--theme-preview-panel': theme.preview.panel,
                        '--theme-preview-card': theme.preview.card,
                        '--theme-preview-accent': theme.preview.accent,
                        '--theme-preview-secondary': theme.preview.secondary,
                        '--theme-preview-text': theme.preview.text,
                      } as React.CSSProperties
                    }
                  >
                    <span className="theme-card-preview" aria-hidden="true">
                      <span className="theme-preview-side" />
                      <span className="theme-preview-main">
                        <span className="theme-preview-bar" />
                        <span className="theme-preview-row">
                          <span className="theme-preview-chip accent" />
                          <span className="theme-preview-chip secondary" />
                          <span className="theme-preview-chip text" />
                        </span>
                        <span className="theme-preview-line" />
                        <span className="theme-preview-line short" />
                      </span>
                    </span>
                    <span className="theme-card-head">
                      <span className="theme-card-name">{theme.name}</span>
                      {theme.badge ? <span className="mini-badge amber">{theme.badge}</span> : null}
                      {active ? <span className="theme-card-check">ACTIVE</span> : null}
                    </span>
                    <span className="theme-card-tagline">{theme.tagline}</span>
                    <span className="theme-card-desc">{theme.description}</span>
                    <span className="theme-swatches" aria-hidden="true">
                      {theme.swatches.map((c) => (
                        <span key={c} className="theme-swatch" style={{ background: c }} />
                      ))}
                    </span>
                    {theme.research ? <span className="theme-research-note">Research direction · {theme.research.label}</span> : null}
                  </button>
                );
              })}
            </div>
            <div className="hint-box">
              <strong>Fposer Ember</strong> is the default and takes its charcoal, orange, yellow and cream palette directly from the Fposer
              app icon. Dark and Light keep the original FabPoser workspaces; the additional themes are original interpretations of
              researched Dribbble directions. The theme is stored with each project and remembered locally for new projects.
            </div>
          </div>
        )}

        {tab === 'background' && (
          <div className="settings-panel" role="tabpanel" data-testid="settings-panel-background">
            <div className="settings-intro">
              <div>
                <h3>Brand background</h3>
                <p className="modal-sub">The 3dman artwork sits behind the glass shell; blur and motion keep it atmospheric and legible.</p>
              </div>
              <Badge tone={backdrop.motion ? 'green' : 'neutral'}>{backdrop.motion ? 'MOTION ON' : 'MOTION OFF'}</Badge>
            </div>
            <div className="backdrop-preview" aria-hidden="true">
              <div
                className={`backdrop-preview-img${backdrop.motion ? ' has-motion' : ''}`}
                style={{ filter: `blur(${backdrop.blur}px) saturate(1.05)`, opacity: Math.max(0.2, backdrop.visibility) }}
              />
              <div className="backdrop-preview-veil" />
              <div className="backdrop-preview-copy">
                <strong>3dman · app background</strong>
                <span>Glass panels keep text contrast in every theme.</span>
              </div>
            </div>
            <div className="toggle-row">
              <span>Background motion (slow drift; disabled automatically with reduced-motion)</span>
              <Toggle
                label="Background motion"
                checked={backdrop.motion}
                onChange={(motion) => onBackdropChange({ motion })}
                testId="bg-motion-toggle"
              />
            </div>
            <SliderRow
              label="Background blur"
              value={backdrop.blur}
              min={0}
              max={16}
              step={0.5}
              onChange={(blur) => onBackdropChange({ blur })}
              format={(v) => `${v.toFixed(1)} px`}
              testId="bg-blur-slider"
            />
            <SliderRow
              label="Background visibility"
              value={backdrop.visibility}
              min={0.2}
              max={1}
              step={0.02}
              onChange={(visibility) => onBackdropChange({ visibility })}
              format={(v) => `${Math.round(v * 100)}%`}
              testId="bg-visibility-slider"
            />
            <div className="btn-grid">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid="bg-reset-btn"
                onClick={() => onBackdropChange({ ...DEFAULT_BACKDROP_PREFS })}
              >
                Reset background
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => dispatch({ type: 'SET_THEME', theme: 'ember' })}>
                Reset to Ember theme
              </button>
            </div>
            <div className="hint-box">
              Motion is a very slow CSS drift on a scaled copy of the background; export, clean preview and the 2D/3D viewports never
              include it. If the operating system requests reduced motion, the drift stops while blur remains.
            </div>
          </div>
        )}

        {tab === 'about' && (
          <div className="settings-panel about-panel" role="tabpanel" data-testid="settings-panel-about">
            <div className="about-hero">
              <img src="/branding/fposer-icon.png" alt="FabPoser app icon" className="about-app-icon" draggable={false} />
              <div>
                <h3 className="about-name">FabPoser</h3>
                <span className="about-version">Version {APP_VERSION} · local-first 2.5D camera &amp; painting workspace</span>
                <p className="about-desc">
                  Move the camera, keep the artwork. Edit masks, depth and layered cutouts non-destructively — every render is deterministic
                  and your source image never leaves this device.
                </p>
              </div>
            </div>
            <div className="about-divider" />
            <div className="about-credit" data-testid="about-credit">
              <span className="overline">CREDITS</span>
              <p className="about-created-by">FabPoser created by</p>
              <div className="deveg-plate">
                <img src="/branding/deveg-logo.png" alt="DEVEG logo" className="deveg-logo" data-testid="deveg-logo" draggable={false} />
              </div>
            </div>
            <div className="about-notes">
              <div>
                <strong>Local first</strong>
                <span>No account, no telemetry, no source upload. Models and files stay on your machine.</span>
              </div>
              <div>
                <strong>Open formats</strong>
                <span>
                  Versioned .fposer projects (legacy .fabposer files still open), 16-bit depth PNG + sidecar, GLB 2.5D and layered
                  OpenRaster (.ora).
                </span>
              </div>
              <div>
                <strong>Branding</strong>
                <span>
                  App icon and project icon are derived from the supplied Fposer icon; the background artwork is 3dman by the project
                  author.
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
