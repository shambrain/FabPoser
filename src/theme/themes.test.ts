import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BACKDROP_PREFS,
  DEFAULT_THEME,
  THEMES,
  THEME_IDS,
  isThemeId,
  sanitizeBackdropPrefs,
  sanitizeTheme,
  themeDefinition,
} from './themes';
import { editorReducer, initialEditorState } from '../state/editorReducer';
import { DEFAULT_PARALLAX, parseProject, serializeProject, type SourceAsset } from '../state/project';
import { encodePng } from '../lib/png';
import { sha256Hex } from '../lib/sha256';

describe('branding themes and backdrop preferences', () => {
  it('defines ember as default from the Fposer icon palette and keeps classic dark/light themes', () => {
    expect(DEFAULT_THEME).toBe('ember');
    expect(THEME_IDS).toEqual(['ember', 'dark', 'light', 'midnight', 'ledger', 'gilded']);
    expect(THEMES).toHaveLength(6);
    expect(new Set(THEME_IDS).size).toBe(6);
    const ember = themeDefinition('ember');
    expect(ember.name).toBe('Fposer Ember');
    expect(ember.research).toBeUndefined();
    expect(ember.swatches).toEqual(expect.arrayContaining(['#101114', '#fd8f04', '#fdc319', '#f2ebd8']));
    expect(themeDefinition('dark').mode).toBe('dark');
    expect(themeDefinition('light').mode).toBe('light');
    expect(themeDefinition('midnight').research?.url).toContain('dribbble.com');
    expect(themeDefinition('ledger').research?.url).toContain('dribbble.com');
    expect(themeDefinition('gilded').mode).toBe('dark');
    for (const t of THEMES) {
      expect(t.name.length).toBeGreaterThan(2);
      expect(t.swatches.length).toBeGreaterThanOrEqual(5);
      expect(t.preview.accent).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('sanitizes theme ids and backdrop preferences', () => {
    expect(isThemeId('midnight')).toBe(true);
    expect(isThemeId('neon')).toBe(false);
    expect(sanitizeTheme('ledger')).toBe('ledger');
    expect(sanitizeTheme('dark')).toBe('dark');
    expect(sanitizeTheme('light')).toBe('light');
    expect(sanitizeTheme('unknown')).toBe('ember');
    expect(sanitizeTheme(null)).toBe('ember');
    expect(initialEditorState().theme).toBe('ember');
    expect(initialEditorState('gilded').theme).toBe('gilded');

    expect(sanitizeBackdropPrefs(undefined)).toEqual(DEFAULT_BACKDROP_PREFS);
    expect(sanitizeBackdropPrefs({ motion: false, blur: 99, visibility: -2 })).toEqual({ motion: false, blur: 16, visibility: 0 });
    expect(sanitizeBackdropPrefs({ motion: true, blur: -1, visibility: 1.5 })).toEqual({ motion: true, blur: 0, visibility: 1 });
    expect(sanitizeBackdropPrefs({ blur: NaN, visibility: NaN })).toEqual({
      motion: true,
      blur: DEFAULT_BACKDROP_PREFS.blur,
      visibility: DEFAULT_BACKDROP_PREFS.visibility,
    });
  });

  it('opens and closes the settings dialog via reducer actions', () => {
    let s = initialEditorState();
    expect(s.ui.settingsOpen).toBe(false);
    s = editorReducer(s, { type: 'UI_SET_SETTINGS_OPEN', open: true });
    expect(s.ui.settingsOpen).toBe(true);
    s = editorReducer(s, { type: 'SET_THEME', theme: 'midnight' });
    expect(s.theme).toBe('midnight');
    s = editorReducer(s, { type: 'UI_SET_SETTINGS_OPEN', open: false });
    expect(s.ui.settingsOpen).toBe(false);
  });

  it('persists new themes in projects and migrates unknown/missing themes to the default', async () => {
    const rgba = new Uint8Array(2 * 2 * 4).fill(255);
    const bytes = encodePng(rgba, 2, 2);
    const sha256 = await sha256Hex(bytes);
    const source: SourceAsset = {
      name: 's.png',
      mime: 'image/png',
      width: 2,
      height: 2,
      rgba,
      bytes,
      sha256,
      pngExact: true,
      byteLength: bytes.length,
    };
    const input = {
      name: 'theme test',
      source,
      depthRaw: null,
      rendererMode: 'tiefling' as const,
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX },
      orbit: initialEditorState().orbit,
      theme: 'midnight' as const,
    };
    const text = await serializeProject(input);
    const parsed = await parseProject(text);
    expect(parsed.manifest.theme).toBe('midnight');

    const raw = JSON.parse(text);
    raw.theme = 'ledger';
    expect((await parseProject(JSON.stringify(raw))).manifest.theme).toBe('ledger');
    raw.theme = 'not-a-theme';
    expect((await parseProject(JSON.stringify(raw))).manifest.theme).toBe('ember');
    delete raw.theme;
    expect((await parseProject(JSON.stringify(raw))).manifest.theme).toBe('ember');
  });
});
