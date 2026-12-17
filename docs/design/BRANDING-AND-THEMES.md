# FabPoser branding, backdrop and theme research

Date: 2026-12-17

## User-supplied branding assets

These files were supplied locally by the project author and are used with that authorization:

| Source file | Use in FabPoser | Optimized app asset(s) |
|---|---|---|
| `Fposer Icon.jpeg` (1024×1024) | App icon: browser favicon, titlebar mark, dropzone mark, Settings/About hero, Windows desktop `.exe`/window icon | `public/branding/fposer-icon.png` (512), `favicon.png` (64), `fposer-icon-192.png`, `desktop/FabPoser.Desktop/Assets/fposer-icon.ico` (16–256 multi-size) |
| `projectfile.png` (1024×1024 RGBA) | Project icon: titlebar project subtitle, empty document card, project drop hint, desktop `.fposer` project icon assets | `public/branding/project-file.png` (512), `project-file-256.png`, `desktop/FabPoser.Desktop/Assets/project-file.ico` + `project-file.png` |
| `3dman_upscaled_4x.png` (4096×4096) | App shell background artwork, blurred and slowly drifting behind glass panels | `public/branding/app-background.jpg` (1920×1920, quality 84, 166 KB) |
| `DEVEG LOGO.png` (2048×2048 RGBA) | "FabPoser created by" credit in the About panel of Settings | `public/branding/deveg-logo.png` (trimmed transparent wordmark, 720 px wide max, shown on a light plate so the dark wordmark stays legible in every theme) |

Original files are kept untouched in the repository root as supplied; the web assets are smaller derivatives so the app does not ship a 20 MB background.

### Default theme sampled from the Fposer icon

Sampled icon colors: charcoal `#1D1E22`, orange `#FD8F04`, amber `#FFB214`, yellow `#FDC319`, highlight `#FADD5B`, warm cream `#F2EBD8`.

The default **Fposer Ember** theme applies these directly:

- Surfaces: `#101114` app, `#15161A` titlebar, `#17181C` panel, `#1D1E22` card, `#24262C` raised, `#0C0D10` inset.
- Accent: orange `#FF9F1C` / hover `#FFB33F`, with yellow `#F5C542` as the secondary/renderer accent.
- Text: warm cream `#FFFaf0` strong, `#F2EBD8` body, `#9C978B` muted.
- Semantic: warm green `#9BD36A`, gold warning `#FFC857`, coral danger `#FF6B5E`.
- Backdrop veil: dark warm gradient with subtle orange/yellow radial glows around the 3dman artwork.

## Dribbble research used as design direction

Research looked at current Dribbble interface/theme shots and palette discussions for directions rather than copying any shot:

1. **Modern Fintech Dashboard UI Kit — Dark Mode with Orange Accents** — dark surfaces with bold orange actions as the primary emphasis.
   <https://dribbble.com/shots/26297392-Modern-Fintech-Dashboard-UI-Kit-Dark-Mode-with-Orange-Accents>
2. **Movie App** — dark interface pairing green and violet accents for a dynamic entertainment feel; informed **Midnight Aurora** (`#0D0B18` indigo dusk, violet `#8B7CFF` action, cyan/teal `#36D6C4` secondary).
   <https://dribbble.com/shots/18632188-Movie-App>
3. **Envelope · Budgeting App UI** ("Ledger Warmth" aesthetic) — warm paper-cream backdrop, deep ink-charcoal figures, sage green for positive values, terracotta clay reserved for actions; informed **Ledger Warmth** (`#F4EFE4` cream, `#FFfdf8` paper, ink `#2E2E27`, sage `#6F8D74`, terracotta `#C66A4B`).
   <https://dribbble.com/shots/27660261-Envelope-Budgeting-App-UI>
4. **Design System Color Palette — Dark Mode** — avoids pure black; enriched dark neutral shades with precise tonal steps; reinforced the layered charcoal surfaces for Ember, Midnight Aurora and Obsidian & Gilt.
   <https://dribbble.com/shots/21284305-Design-System-Color-Palette-Dark-Mode>
5. **Futuristic AI-Powered Web Healthcare Dashboard | Light Theme** — subtle gold gradients and glowing highlights on a calm light/dark system; informed the restrained gilded highlight direction of **Obsidian & Gilt** (`#10100E` black lacquer, gold `#E5B95C`, muted jade `#57B7A4`).
   <https://dribbble.com/shots/25901718-Futuristic-AI-Powered-Web-Healthcare-Dashboard-Light-Theme>
6. **Logistics Fleet Management Dashboard** — dark workspace with clearly separated status accents (green, yellow, red, blue) rather than one hue everywhere; informed the per-theme semantic success/warning/danger tokens.
   <https://dribbble.com/shots/27267855-Logistics-Fleet-Management-Dashboard>

Additional search context: Dribbble tags/pages `dark-dashboard`, `color-scheme`, `dark_palette` and `color-theme` were used to confirm the recurring dark-surface/enriched-black, bold single-accent and warm-cream editorial directions. No Dribbble imagery, logos or proprietary layouts are included; all theme implementations are original CSS token sets.

## Theme roster (6)

| Id | Name | Mode | Direction |
|---|---|---|---|
| `ember` | Fposer Ember | dark | **Default.** Icon-sampled charcoal + orange + yellow + cream. |
| `dark` | Dark | dark | Original FabPoser slate workspace, kept unchanged as "Classic". |
| `light` | Light | light | Original FabPoser porcelain/cobalt workspace, kept unchanged as "Classic". |
| `midnight` | Midnight Aurora | dark | Dribbble-inspired violet dusk with cyan signal (research 2). |
| `ledger` | Ledger Warmth | light | Dribbble-inspired paper-cream, sage and terracotta (research 3). |
| `gilded` | Obsidian & Gilt | dark | Black lacquer, editorial gold and muted jade (research 5). |

Themes are stored in each `.fposer` project (`theme` field) and remembered locally for new projects under `localStorage["fabposer-theme-v2"]`. Older projects with `dark`/`light` reopen unchanged; missing/unknown values fall back to `ember`. The header keeps a quick Dark/Light toggle; the Settings dialog has the full theme picker.

## Background treatment

- Fixed full-window backdrop layer (`app-backdrop`) renders the optimized 3dman image with `background-size: cover`, centered near the figure.
- Default blur is `3px`; users can adjust **Background blur** 0–16 px and **Background visibility** 20–100% in Settings → Background. Default visibility 80%.
- Motion is a very slow 46 s alternate drift/scale on the pre-scaled image layer (`prefers-reduced-motion` disables it automatically), with a Settings toggle. No canvas/WebGL render, export, clean preview or 2D edit overlay includes the backdrop.
- The titlebar, mode bar, side panels, status bar and mode surface are glass-tinted with `backdrop-filter` so the artwork stays atmospheric while text contrast stays readable in every theme. Theme-specific veil gradients add a dark, violet, gilded or warm-cream tint.

## About / credits

Settings → About shows the Fposer icon, version, local-first description, the text **"FabPoser created by"**, and below it the supplied DEVEG wordmark on a light plate for legibility. The Help dialog also links directly to the About tab.

## Desktop host branding

`desktop/FabPoser.Desktop` now uses `Assets/fposer-icon.ico` as `ApplicationIcon` and window `Icon`; the startup overlay displays the Fposer icon on the `#101114` Ember background. `Assets/project-file.ico` and `project-file.png` are included in the desktop output for `.fposer` project-file association when packaged by an installer.

## Light theme repair & light-mode research (2026-12-17)

**Bug found:** the v0.5 glass-shell tokens (`--bg-titlebar-glass`, `--bg-panel-glass`, `--bg-status-glass` and the default backdrop veil) were defined only on `:root` with dark values. The classic Light theme did not override them, so panels, titlebar and statusbar rendered as dark translucent glass over dark-on-light text — effectively dark colors inside the Light theme.
**Fix:** `:root[data-theme='light']` now defines its own light glass tokens, light backdrop base and light veil. The dark root tokens remain for the dark themes; Ledger Warmth has its own warm cream glass tokens.

**Light-mode research applied:**
- *How I Design Light Theme UI* (Focotik, Medium) — avoid pure white `#FFFFFF`; use soft neutral surfaces such as `#F4F6F8` / `#F9FAFB` for depth and reduced glare.
  <https://medium.com/@focotik.agency/how-i-design-light-theme-ui-dafd4d467b48>
- Dribbble **Light Mode** tag — 6,000+ light interface references; confirms minimal soft neutral layouts with one clear action colour.
  <https://dribbble.com/tags/light-mode>
- **Fintech Web App Design** — neutral light backgrounds with green, blue and purple used for status/visualization accents.
  <https://dribbble.com/shots/25742426-Fintech-Web-App-Design>
- **FinGuard Dashboard** & **Credly Watchlist** — light-mode fintech dashboards emphasizing clarity, low-strain surfaces and carefully limited pop colours.
  <https://dribbble.com/shots/25466323-FinGuard-Dashboard-for-Smarter-Financial-Management>
  <https://dribbble.com/shots/25581025--Credly-Watchlist-Fintech-Dashboard>
- **Task Management Dashboard UI Design** — minimal light SaaS layout with structured panels and soft borders.
  <https://dribbble.com/shots/27610524-Task-Management-Dashboard-Ui-Design>

**Refined Light palette:** app `#F1F4F8`, titlebar glass `rgba(248,250,253,0.88)`, panel glass `rgba(251,252,254,0.86)`, cards `#FFFFFF` (at 91% in cards), ink text `#17212C` / strong `#0E1722`, cobalt action `#1F6FEB`, success green `#0F9D63`, warning `#B86A00`, danger `#D93B3B`, checkers `#E9EEF5`/`#F7F9FC`. Light veil uses subtle cobalt/green glows over the 3dman artwork.
### Project extension renamed to `.fposer` (v0.5.3)
- New project files are saved as `*.fposer` (Save dialog default extension/filter and project file icon assets updated).
- Legacy `*.fabposer` project files remain supported for opening, drag-and-drop and the native Open dialog; JSON schema/format identifiers are unchanged so existing projects keep working.
- Tests cover `.fposer` save filename/round-trip and legacy `.fabposer` reopen.