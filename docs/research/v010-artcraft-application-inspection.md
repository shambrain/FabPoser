# ArtCraft Application Inspection (v0.10)

**Inspection date:** 2026-12-24  
**Machine:** Windows 10 19045 x64  
**Purpose:** inspect actually installed ArtCraft applications and automation surfaces before deciding whether any should participate in FabPoser's Animation workspace. Names alone are not treated as capability evidence.

## 1. Installed applications found

Search covered `C:\Program Files\ArtCraft`, `C:\Program Files\Craft Anything`, `C:\Program Files\TextureCraft`, Start Menu shortcuts, `AppData\Local\Programs`, `AppData\Roaming` and ArtCraft Launcher's `data\app.ron` configuration.

| Application | Install location | Observed version / binary | Documented/inspection capability | Decision for v0.10 |
|---|---|---|---|---|
| **ArtCraft Launcher** | `C:\Users\Administrator\AppData\Local\Programs\ArtCraft Launcher` (`artcraft-launcher.exe`, `artcraft-launcher-helper.exe`, `craft-ai-mcp.exe`, `NOTICE`); shortcut on Desktop/Start Menu | Launcher binary present; settings in `AppData\Roaming\ai.storyteller.artcraft-launcher\data\app.ron`; no reliable version extracted | Launches/manages Craft apps, AI integrations and per-app agent controls | Not automated; no FabPoser dependency added |
| **AniCraft** | `C:\Program Files\ArtCraft\AniCraft` (`anicraft.exe`, `anicraft-cli.exe`, README, LICENSE-MIT/APACHE, NOTICE) | `anicraft-cli 0.3.0` | Pure Rust 2D vector animation editor (clean-room Animate-like): stage/timeline/layers/keyframes/classic & shape tweens, symbols, onion skin, command palette, shortcuts, recovery; `.anicraft` JSON, opens `.fla/.xfl`, imports SVG; exports PNG frames/sequences, GIF, APNG, animated WebP, SVG frames, sprite sheets, Lottie, WebM/MP4 via ffmpeg; deterministic `evaluate(doc, frame)`; headless CLI/MCP/JSON-lines automation | **No runtime integration in v0.10.** Potential future optional export/handoff target for vector-centric projects only after an ADR and format compatibility test; FabPoser is raster-first and must not depend on AniCraft |
| **PhotoCraft** | `C:\Program Files\ArtCraft\PhotoCraft` (`photocraft.exe`, `photocraft-cli.exe`, ATTRIBUTION/NOTICE/font licenses) | `photocraft-cli 0.24.6 (3d66f4ef4, 2026-12-10)` | Raster/photo editor CLI commands: `convert` (`.pcraft`, `.psd`, `.png`, `.jpg`, `.tif`, `.webp`, `.exr`, …), `info`, `run` (file/new + engine commands), `batch`, `droplet`, `commands`, `mcp`, `serve` | **No automatic integration.** Useful future manual/CLI handoff for PSD/layered image conversion or format validation; no native `.fposer`/animation schema support observed |
| **VectorCraft** | `C:\Program Files\ArtCraft\VectorCraft` (`vectorcraft.exe`, `vectorcraft-cli.exe`, README, licenses/fonts) | `vectorcraft-cli 0.27.0` | Vector editor CLI: `mcp`, `run` batch, `convert`, `info`, `thumbnail`, `bench`, `perf`; reads `.vectorcraft`, `.drawcraft`, `.svg`, `.ai`, `.eps`, `.pdf` etc; imports/export vectors; automation read/write roots and safe mode documented in `--help` | **No automatic integration; raster stays default.** Optional future opt-in "vector trace/convert" handoff for flat illustrations only if an ADR defines licence/provenance; never auto-convert painterly artwork |
| **TextureCraft** | `C:\Program Files\TextureCraft` (`texturecraft.exe`, `texturecraft-cli.exe`) | `texturecraft-cli 0.7.4 (a9bcffc 2026-12-14)` | 3D texture-set/material project tooling: `info`, `commands`, `run`, `batch`, `bake` mesh maps, `export` textures, `render` viewport, `new` from mesh/built-in mesh, `mcp`/`serve` | **Out of scope for v0.10.** No texture/material workflow is part of the animation foundation; no integration |
| **Craft Anything** | `C:\Program Files\Craft Anything` (`craft-anything.exe`, `craft-anything-cli.exe`) | `craft-anything-cli 0.7.0` | General local analysis/tooling CLI: `mcp`, `setup`, `doctor`, `triage`, `report`, `chat`, `rebuild`, `ai`, `commands`, `capabilities`; AI backends/toolsets; not an animation editor | **Not integrated.** Could be used manually for diagnostics/research, but no product runtime dependency |
| **LightCraft** | Not found in `Program Files`, `Program Files (x86)`, `AppData`, or Start Menu (search for `LightCraft`/`lightcraft` produced no results) | Not installed | No verified capability | **Not available / no integration claimed** |
| DesignCraft / FilmCraft | Also present under `C:\Program Files\ArtCraft\` | `designcraft-cli` / `filmcraft-cli` help probed (`DesignCraft` print/vector design; `FilmCraft` NLE/media export) | Design/Film tools outside the requested six; not needed for v0.10 animation foundation | Not integrated |

CLI help outputs were observed by running `--help`/`--version` with timeouts; no application data was modified and no ArtCraft app was launched interactively. AniCraft's README states its source is MIT OR Apache-2.0; each installed app carries its own notices/font licences; no files/code were copied into FabPoser.

## 2. Offline CLI handoff probe (actually executed, 2026-12-24)

The user confirmed the installed ArtCraft applications/CLIs under `C:\Program Files\ArtCraft`; the capable CLIs were used only in an explicit offline handoff probe on the synthetic v0.10 E2E fixture exports (no private artwork, no runtime integration, no network):

- **PhotoCraft CLI 0.24.6:** `info` on `fabposer-frame-export.png` / PSD, `convert` PNG → `.pcraft` → PNG and PNG → `.psd`; the round-tripped PNG decoded to **65,536/65,536 pixels identical** (RGBA, max channel delta 0) with an 8-bit RGB single-layer document (`256x256`, 1 layer). Native `.psd` / `.pcraft` files were written only under git-ignored `FposerLabs/AnimationResearch/artcraft/`.
- **AniCraft CLI 0.3.0:** `new` 256x256 24 fps document; `serve` JSON-lines import of `fabposer-front-exact.png` at frame 0 and `fabposer-frame-export.png` at frame 1 (bitmap layers), save `.anicraft`; `info` reports 2 frames / 3 layers; `render` frame 1 and 2 matched the respective FabPoser-exported PNG RGBA **pixel-identically**; `apng` and `gif` exports each contain 2 frames.
- **Reproducible probe script:** `scripts/artcraft-handoff-probe.py` (Pillow for pixel comparison; local paths only); summary and SHA-256 inventory: `docs/evidence/v010-artcraft-cli-handoff.md` / `.json` (ignored outputs under `FposerLabs/AnimationResearch/artcraft/` and `FposerLabs/Reports/`).
- **Honest boundary:** this proves those installed CLIs can consume/export FabPoser's PNG handoffs; it does **not** provide native FabPoser cutout-rig/clip transfer to AniCraft, automatic PSD layer decomposition, or any FabPoser runtime dependency. PhotoCraft/AniCraft remain optional manual tools; VectorCraft/TextureCraft/FilmCraft/DesignCraft/Craft Anything were not invoked beyond help/version probes.

## 3. Integration decision

- **No ArtCraft application is a FabPoser runtime dependency or automatic subprocess in v0.10.** The executed PhotoCraft/AniCraft CLI probe is an offline, explicitly invoked handoff check; FabPoser remains fully usable without any ArtCraft application, and no hidden workspace access or telemetry/network call is introduced.
- **Practical handoff paths already available:** FabPoser can export PNG frames and exact-front PNGs (workspace E2E verifies); users can explicitly import those into PhotoCraft/AniCraft/VectorCraft per those tools' own workflows.
- **Future positive-fit options (require ADR + licence/interop tests):**
  - optional AniCraft export/import for vector-symbol animation workflows (format compatibility not tested here; not the same data model as FabPoser cutout rigs);
  - optional PhotoCraft layered PSD/ORA conversion handoff using its documented CLI;
  - optional VectorCraft flat-color vector trace handoff for explicitly selected raster layers, preserving the original raster;
  - TextureCraft/FilmCraft/Craft Anything are not planned as animation-workspace components.
- **FigCraft** is a separate design/prototyping integration; its v0.10 access limitation and handoff are documented in `docs/design/v010-animation-workspace-handoff.md`.
