// Theme metadata for FabPoser. CSS token definitions live in src/styles.css
// under :root[data-theme='...']. The default "ember" theme is sampled from the
// user-provided Fposer icon palette (charcoal #1D1E22, orange #FD8F04/#FF9F1C,
// yellow #FDC319/#FADD5B, warm cream #F2EBD8). Additional themes are original
// interpretations of researched interface directions (see docs/design/BRANDING-AND-THEMES.md).

export type ThemeId = 'ember' | 'dark' | 'light' | 'midnight' | 'ledger' | 'gilded';

export const THEME_IDS: readonly ThemeId[] = ['ember', 'dark', 'light', 'midnight', 'ledger', 'gilded'];
export const DEFAULT_THEME: ThemeId = 'ember';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  mode: 'dark' | 'light';
  tagline: string;
  description: string;
  swatches: string[];
  preview: { bg: string; panel: string; card: string; accent: string; secondary: string; text: string };
  badge?: string;
  research?: { label: string; url: string };
}

export const THEMES: ThemeDefinition[] = [
  {
    id: 'ember',
    name: 'Fposer Ember',
    mode: 'dark',
    tagline: 'Icon palette · orange, charcoal & warm yellow',
    description: 'Default theme sampled from the Fposer icon: deep charcoal, ember orange, spotlight yellow and warm cream text.',
    swatches: ['#101114', '#1d1e22', '#fd8f04', '#fdc319', '#f2ebd8'],
    preview: { bg: '#101114', panel: '#17181c', card: '#1d1e22', accent: '#ff9f1c', secondary: '#f5c542', text: '#f2ebd8' },
    badge: 'Default',
  },
  {
    id: 'dark',
    name: 'Dark',
    mode: 'dark',
    tagline: 'Classic slate · ember accent',
    description: 'The original FabPoser dark workspace with deep slate surfaces and a warm orange highlight.',
    swatches: ['#0e1116', '#12161d', '#ff7a45', '#5b8def', '#e6ecf3'],
    preview: { bg: '#0e1116', panel: '#12161d', card: '#171d26', accent: '#ff7a45', secondary: '#5b8def', text: '#e6ecf3' },
    badge: 'Classic',
  },
  {
    id: 'light',
    name: 'Light',
    mode: 'light',
    tagline: 'Soft blue-grey neutrals · cobalt accent',
    description:
      'Classic light workspace refined from light-mode research: soft blue-grey neutrals (never pure white), crisp ink text, cobalt actions and green/blue status accents.',
    swatches: ['#f1f4f8', '#fbfcfe', '#1f6feb', '#0f9d63', '#17212c'],
    preview: { bg: '#f1f4f8', panel: '#fbfcfe', card: '#ffffff', accent: '#1f6feb', secondary: '#0f9d63', text: '#17212c' },
    badge: 'Classic',
  },
  {
    id: 'midnight',
    name: 'Midnight Aurora',
    mode: 'dark',
    tagline: 'Violet dusk · cyan signal',
    description:
      'A deep indigo studio inspired by dark entertainment dashboards that pair violet primary actions with teal status signals.',
    swatches: ['#0d0b18', '#1a1630', '#8b7cff', '#36d6c4', '#f0ecff'],
    preview: { bg: '#0d0b18', panel: '#151126', card: '#1a1630', accent: '#8b7cff', secondary: '#36d6c4', text: '#f0ecff' },
    research: { label: 'Dribbble: Movie App / dark violet + green', url: 'https://dribbble.com/shots/18632188-Movie-App' },
  },
  {
    id: 'ledger',
    name: 'Ledger Warmth',
    mode: 'light',
    tagline: 'Paper cream · sage & terracotta',
    description:
      'A warm editorial light theme with paper-cream surfaces, ink-charcoal text, sage positive accents and terracotta clay actions.',
    swatches: ['#f4efe4', '#fffdf8', '#c66a4b', '#7f9c84', '#2a2a24'],
    preview: { bg: '#f4efe4', panel: '#fffdf8', card: '#fbf7ef', accent: '#c66a4b', secondary: '#7f9c84', text: '#2a2a24' },
    research: { label: 'Dribbble: Envelope · Ledger Warmth', url: 'https://dribbble.com/shots/27660261-Envelope-Budgeting-App-UI' },
  },
  {
    id: 'gilded',
    name: 'Obsidian & Gilt',
    mode: 'dark',
    tagline: 'Black lacquer · editorial gold',
    description:
      'A restrained dark editorial workspace with near-black warm surfaces, gilded gold highlights and muted jade secondary accents.',
    swatches: ['#10100e', '#1c1b17', '#e5b95c', '#57b7a4', '#f0eadb'],
    preview: { bg: '#10100e', panel: '#171612', card: '#1c1b17', accent: '#e5b95c', secondary: '#57b7a4', text: '#f0eadb' },
  },
];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

export function sanitizeTheme(value: unknown): ThemeId {
  return isThemeId(value) ? value : DEFAULT_THEME;
}

export function themeDefinition(id: ThemeId): ThemeDefinition {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export interface BackdropPrefs {
  motion: boolean;
  blur: number;
  /** Background image visibility 0..1. */
  visibility: number;
}

export const DEFAULT_BACKDROP_PREFS: BackdropPrefs = { motion: true, blur: 3, visibility: 0.8 };

export function sanitizeBackdropPrefs(input: Partial<BackdropPrefs> | null | undefined): BackdropPrefs {
  const blur = Number(input?.blur);
  const visibility = Number(input?.visibility);
  return {
    motion: input?.motion !== false,
    blur: Number.isFinite(blur) ? Math.max(0, Math.min(16, blur)) : DEFAULT_BACKDROP_PREFS.blur,
    visibility: Number.isFinite(visibility) ? Math.max(0, Math.min(1, visibility)) : DEFAULT_BACKDROP_PREFS.visibility,
  };
}
