# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Ornament Buddy is an Autodesk Fusion HTML palette add-in (version 1.2.0) for batch-configuring and exporting personalized ornaments. It links to a specific sketch and a set of timeline groups to update text, switch background styles, and batch-export STL/3MF/STEP files — all from a docked palette UI inside Fusion.

## Architecture

Three-layer architecture, same shape as the rest of the fleet (FingerJointsLive, LiveUtilities, GridfinityGeneratorPlus, LiveConfig):

### 1. Event Handler Layer — [OrnamentBuddy.py](OrnamentBuddy.py)
Entry point registered with Fusion.
- `MyCommandCreatedHandler` / `MyCommandExecuteHandler` — creates the palette on first invocation (or shows it if it already exists), restoring saved geometry via `ornament_logic._restore_palette_geometry()`, then pushes a fresh `scan_model()` payload.
- `MyHTMLEventHandler` — routes every frontend `action` string to the matching `ornament_logic` function.
- `MyPaletteCloseHandler` — saves palette geometry on close (the other save point is `stop()`, since Fusion's `Palette` has no resize/move event — geometry is only readable on demand).

### 2. Business Logic Layer — [ornament_logic.py](ornament_logic.py)
All Fusion API interactions.
- `scan_model()` — finds the `nameText` sketch text/height and every `BG_`-prefixed timeline group's active state, returned as one JSON payload alongside `addin_version` and `imported_themes`. Called after nearly every write action.
- `update_text_entity()` — writes the text/height back onto the `nameText` sketch text entity (mm → cm conversion).
- `set_active_bg()` — suppresses every `BG_` timeline group except the target, then returns a fresh `scan_model()` payload.
- `pick_folder_dialog()` / `export_files()` — output folder picker (remembered on the root component as a `EdJ_Orn`/`Last_Folder` attribute) and STL/3MF/STEP batch export.
- `export_theme_logic(file_type, content, default_name)` / `import_theme_logic(file_type)` — `file_type` is `'css'` or `'json'`, picks the file-dialog filter accordingly. `import_theme_logic` returns the `{"file_type": ..., "content": ...}` envelope itself; `OrnamentBuddy.py` forwards it straight to HTML without re-wrapping it.
- `save_imported_theme()` / `delete_imported_theme()` / `clear_imported_themes()` — host-side persistence for user-imported/edited themes (`imported_themes.json`), independent of the three built-in themes baked into `style.css`.
- `_save_palette_geometry()` / `_restore_palette_geometry()` — width/height/left/top/dockingState, persisted to `config.json`.
- `_read_manifest_version()` — reads `version` from `OrnamentBuddy.manifest` at import time into module-level `ADDIN_VERSION`. Never hardcode a version string anywhere else in this repo.

### 3. Frontend Layer — [resources/html/index.html](resources/html/index.html) + [resources/html/script.js](resources/html/script.js)
Vanilla HTML/CSS/JS, no frameworks. Communicates via `sendToFusion(action, data)` (JS→Python, tries `window.adsk.fusion.sendCommand` then falls back to `window.adsk.fusionSendData`) and `window.fusionJavaScriptHandler.handle(action, data)` (Python→JS).

- **2 tabs:** `#tab-design` (Personalization, Style (BG Groups), Export — everything the add-in does) and `#tab-themes` (theme manager). `switchTab()` persists the active tab to `localStorage` (`edj_orn_active_tab`).
- **Live Preview toggle** lives at the top of the Design tab (not the header — it's app-specific, not a theme control). When off, text/height edits update the filename preview locally but don't push to Fusion; BG style clicks and Export are blocked with a prompt to re-enable it first.
- **Startup round-trip:** `waitForFusion()` retries every 500ms until `window.adsk` exists, then calls `refreshData()`. Any new "ask Python for state on open" flow should piggyback on this existing retry loop rather than adding a fresh unconditional send — a single unconditional send can silently no-op forever if it races Fusion's bridge injection.
- **Theme engine:** built-in themes are `:root` (= `light`) plus `[data-theme="dark"]` / `[data-theme="sepia"]` blocks in `style.css`; `builtInThemeIds` is a fixed `Set(['light', 'dark', 'sepia'])` in `script.js`. `generateFullCSS()` builds a full bundle by temporarily setting `data-theme` to each built-in + custom id and reading `getComputedStyle()`, rather than keeping a second copy of the built-in hex values in JS. `parseStyleCSS()` maps an imported bundle's `:root` block back to id `'light'`.
- Font property overrides (`updateActiveThemeProperty()`) are `localStorage`-only — they are not host-persisted to `imported_themes.json` unless the theme is explicitly imported/exported as a file.

## Data Persistence

| Storage | What it holds |
|---|---|
| `root.attributes` (group `EdJ_Orn`) | Last-used export folder (`Last_Folder`) — travels with the `.f3d` file |
| `imported_themes.json` (gitignored) | User-imported/edited themes, per-machine |
| `config.json` (gitignored) | Palette geometry (width/height/left/top/dockingState) |
| Browser `localStorage` | Active tab, theme selection, custom theme overrides (incl. font overrides not yet imported/exported) |

## Model Conventions

- A sketch named **`nameText`** must contain the text entity that gets updated.
- Timeline groups prefixed **`BG_`** are the selectable background styles; `set_active_bg()` suppresses every other `BG_` group when one is selected.

## UI Layout (post fleet-standardization, 2026-08)

Structural elements now match the rest of the fleet — see `Archive/!Fleet_Standardization_Prompt.md` and `Archive/!Dev_Notes.md` for the full rationale:
- **Header:** title + version stacked left (`#versionTag`), theme `<select>` right — the only header control. The Live Preview toggle moved out of the header into the Design tab since it isn't a theme control.
- **Themes tab:** single collapsible "Theme Manager" section (LiveUtilities pattern) — font family/size overrides, CSS-bundle (`style.css`) and single-theme JSON import/export, Remove Selected Theme, Factory Reset.
- **Footer:** centered two-line `.version-footer` outside both tabs — add-in name + manifest-sourced version. The "Month Year" trailer in `renderUI()` (`script.js`) is a hardcoded string, bump it by hand on every release that ships in a different month.
- **No Common Settings block** — nothing here is shared across just the 2 tabs, so this fleet-standard element was deliberately omitted (same call LiveConfig made).
- **Accessibility tokens** (`--btn-primary-text`, `--btn-success-text`, `--btn-secondary-text`, `--focus-ring`, `--text-danger`, `--overlay-bg`) are defined in `:root` and every `[data-theme]` block. Every button/select/input uses `:focus-visible` (never plain `:focus`) keyed to `--focus-ring`. The Theme Manager's collapsible `.section-header` is keyboard-operable (`tabindex="0"`, `role="button"`, Enter/Space toggles it, `aria-expanded` kept in sync).

## Development Notes

- **No build pipeline.** Pure Python + vanilla JS; no npm, no bundler, no test framework.
- **No external Python dependencies.** Only `adsk.core` / `adsk.fusion` (Fusion's built-in modules).
- **Testing:** manual, inside Fusion, via the Scripts and Add-ins panel. Changes to `.py` files require reloading the add-in; HTML/JS/CSS changes are picked up on palette reload/reopen.
- **`Archive/`** (gitignored) holds `!Dev_Notes.md`, `!Release_Notes.md`, `!Next_Chat.md`, and one-off planning docs like the fleet standardization prompt — personal working notes, not shipped, not for review.
- **Version bumps:** update `OrnamentBuddy.manifest`'s `version` field only — everything else (header, footer, palette title) reads from it via `ADDIN_VERSION`.
