import type { EditorAction, EditorState } from '../state/editorReducer';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onOpenImage: () => void;
  onOpenProject: () => void;
  onSaveProject: () => void;
  onOpenExport: () => void;
  onNewProject: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenModelLibrary: () => void;
  statusLabel?: string;
}

export function TitleBar({
  state,
  dispatch,
  onOpenImage,
  onOpenProject,
  onSaveProject,
  onOpenExport,
  onNewProject,
  onToggleTheme,
  onOpenSettings,
  onOpenModelLibrary,
  statusLabel,
}: Props) {
  const hasSource = state.source !== null;
  const canUndo = state.history.past.length > 0;
  const canRedo = state.history.future.length > 0;
  const subtitle = state.source
    ? `${state.name} · ${statusLabel ?? (state.dirty ? 'Unsaved changes' : state.savedAt ? 'Saved locally' : 'Imported locally')}`
    : 'Untitled project · Nothing loaded yet';
  return (
    <header className="titlebar" data-testid="titlebar">
      <div className="brand">
        <div className="logo-mark logo-mark-img">
          <img src="/branding/fposer-icon.png" alt="FabPoser app icon" data-testid="brand-app-icon" draggable={false} />
        </div>
        <div className="brand-text">
          <div className="brand-title">
            FabPoser
            <span className="brand-tag">Move the camera. Keep the artwork.</span>
          </div>
          <div className="brand-sub" data-testid="project-subtitle">
            {hasSource && (
              <img
                src="/branding/project-file.png"
                alt=""
                className="project-file-icon"
                data-testid="project-file-icon"
                draggable={false}
              />
            )}
            <span className="brand-sub-text">{subtitle}</span>
          </div>
        </div>
      </div>

      <nav className="file-actions" aria-label="Project file actions">
        <button type="button" className="ghost-btn" data-testid="open-image-btn" onClick={onOpenImage} title="Open a local image (Ctrl+O)">
          Open image
        </button>
        <button type="button" className="ghost-btn" data-testid="open-project-btn" onClick={onOpenProject} title="Open a .fposer project">
          Open project
        </button>
        <button
          type="button"
          className="ghost-btn"
          data-testid="new-project-btn"
          onClick={onNewProject}
          disabled={!hasSource && !state.dirty}
          title="Start a blank project"
        >
          New
        </button>
        <button
          type="button"
          className="ghost-btn"
          data-testid="open-model-library"
          onClick={onOpenModelLibrary}
          title="Open Model Library (models, storage and downloads)"
        >
          Model Library
        </button>
      </nav>

      <div className="mode-switch" role="radiogroup" aria-label="Renderer mode">
        <button
          type="button"
          role="radio"
          aria-checked={state.rendererMode === 'tiefling'}
          data-testid="mode-tiefling"
          className={`mode-tab${state.rendererMode === 'tiefling' ? ' is-active ember' : ''}`}
          disabled={!hasSource || state.viewLocked}
          onClick={() => dispatch({ type: 'SET_RENDERER_MODE', mode: 'tiefling' })}
          title="Tiefling Parallax — fast cursor-driven shader displacement (not a camera orbit)"
        >
          Tiefling Parallax
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={state.rendererMode === 'orbit'}
          data-testid="mode-orbit"
          className={`mode-tab${state.rendererMode === 'orbit' ? ' is-active blue' : ''}`}
          disabled={!hasSource || state.viewLocked}
          onClick={() => dispatch({ type: 'SET_RENDERER_MODE', mode: 'orbit' })}
          title="Orbitable 2.5D — a real bounded perspective camera around a pivot"
        >
          Orbitable 2.5D
        </button>
      </div>

      <div className="title-actions">
        <button
          type="button"
          className="icon-text-btn"
          data-testid="theme-toggle"
          onClick={onToggleTheme}
          title="Quick switch Dark / Light — open Settings for all themes"
          aria-label="Quick switch Dark / Light"
        >
          {state.theme === 'light' ? 'Dark' : 'Light'}
        </button>
        <button
          type="button"
          className="icon-text-btn"
          data-testid="settings-btn"
          onClick={onOpenSettings}
          title="Settings: themes, background and about"
        >
          Settings
        </button>
        <button
          type="button"
          className="icon-text-btn"
          data-testid="help-btn"
          onClick={() => dispatch({ type: 'UI_SET_HELP_OPEN', open: true })}
          title="Keyboard shortcuts & help (?)"
        >
          Help
        </button>
        <button
          type="button"
          className="icon-text-btn"
          data-testid="undo-btn"
          onClick={() => dispatch({ type: 'UNDO' })}
          disabled={!canUndo || state.viewLocked}
          title="Undo (Ctrl+Z)"
        >
          Undo
        </button>
        <button
          type="button"
          className="icon-text-btn"
          data-testid="redo-btn"
          onClick={() => dispatch({ type: 'REDO' })}
          disabled={!canRedo || state.viewLocked}
          title="Redo (Ctrl+Y)"
        >
          Redo
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="save-btn"
          onClick={onSaveProject}
          disabled={!hasSource}
          title="Save project (Ctrl+S)"
        >
          Save
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          data-testid="export-btn"
          onClick={onOpenExport}
          disabled={!hasSource}
          title="Export (Ctrl+Shift+E)"
        >
          Export
        </button>
      </div>
    </header>
  );
}
