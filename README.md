# dsh-sweep

[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

> Draggable floating orb cleaner for DeepSeek Harness: scan leftover temporary and cache files with nested-Git noise filtering, batch-clean across all workspaces, move items into a reversible quarantine with one-click restore, and purge only after explicit confirmation.
>
> Note: the npm package name is **`dsh-sweep-orb`** (the GitHub repository remains `Ginorva/dsh-sweep`).

English | [中文](./README.zh.md) | [GitHub](https://github.com/Ginorva/dsh-sweep) | [Gitee](https://gitee.com/ginorva/dsh-sweep)

![dsh-sweep preview](./docs/preview.svg)

## Screenshots

> Rendered from the plugin stylesheet with sanitized demo workspaces (`api-gateway`, `ml-sandbox`, `web-app`, `docs-site`).

| All-projects batch cleanup (Dark) | Reversible quarantine & opt-in auto-guard (Light) |
| :---: | :---: |
| ![dsh-sweep dark theme all-projects batch cleanup](./docs/assets/sweep-all-projects-dark.png) | ![dsh-sweep light theme quarantine confirmation and auto tab](./docs/assets/sweep-quarantine-auto-light.png) |

## Why dsh-sweep

AI coding sessions leave behind `__pycache__/`, `.pytest_cache/`, `msedgedriver/`, `se-metadata.json`, leaked `Microsoft/Windows/` caches, `*.tmp`, and loose scratch scripts. Deleting blindly is dangerous — `dsh-sweep` keeps cleanup fast, visible, and reversible right inside DeepSeek Harness.

## Features

- **Draggable floating orb (`shell.overlay`)**:
  - Drag freely (5 px threshold separates drag from click), auto-snap to left/right edge, clamp inside viewport, and persist position in `localStorage` (`dsh-sweep:ui:v1`).
  - Popover opens opposite the docked edge and flips automatically near the bottom.
  - Right-click menu: rescan, scan all projects, open quarantine, auto-guard settings, switch edge, or hide orb (leaves a slim edge pull-tab; **`Ctrl+Shift+Alt+K`** always brings it back).
  - Follows DSH native light/dark theme tokens (`--dsw-alias-*`).
- **Three-tier safety classification with low false positives**:
  - 🟢 **Safe (checked by default)**: `__pycache__/`, `.pytest_cache/`, `.mypy_cache/`, `.ruff_cache/`, `.nyc_output/`, `test-results/`, `playwright-report/`, `.playwright-mcp/`, `msedgedriver/`, `chromedriver/`, `geckodriver/`, `Microsoft/Windows/`, `se-metadata.json`, `*.pyc`, `*.tmp`, `Thumbs.db`, etc.
  - 🟡 **Suspect (unchecked by default)**: `tmp_*`, `temp_*`, `scratch*`, orphan `*.bak`, `*.orig`, `*.rej`, `*.swp`, `*.log`, debug screenshots, and Git-untracked scratch scripts.
  - 🔴 **Hard-protected (never touched)**: `.git/`, `.hg/`, `.svn/`, `.dsh-*` (including `.dsh-sweep/`, `.dsh-progress/`, `.dsh-automation/`, `.dsh-alchemy/`), `node_modules/`, `.venv/`, `.env*`, private keys, credentials, recovery-code files, symlinks, and Windows junctions (`dirent.isSymbolicLink()` + `realpathSync.native()`).
  - **Built-in noise reduction**: skips archive/backup folders (`_archive/`, `archive/`, `backup/`, `*-backup/`), test fixtures (`fixtures/`, `testdata/`), atomic-write `.bak` sidecars (`docs/` backups whose sibling file exists), source-dir `debug_*` modules, and **Git-tracked files** (including **nested Git repositories** inside a multi-project parent workspace).
- **Single-project & All-projects batch mode**:
  - Switch the workspace dropdown to **`All projects (N)`** to scan every detected DSH workspace at once, grouped by collapsible project cards (clean projects collapse into a one-line summary).
  - Independent **Select all / Clear** for both **Safe** and **Suspect** tiers, globally and per project.
  - Each project keeps its own independent quarantine under `<project>/.dsh-sweep/trash/<batchId>/`.
- **Reversible quarantine & two-step permanent purge**:
  - Cleaning moves selected items to `<project>/.dsh-sweep/trash/<batchId>/` with a `manifest.json`.
  - One-click **Restore** returns items without overwriting existing collisions (conflicts are reported clearly).
  - Permanent deletion (`purge` / `purge-all`) requires an explicit **in-card two-step confirmation** and server-side `confirm: true`.
  - Clear, human-readable error reporting for locked Windows files (`EBUSY` / `EPERM` / `EACCES`).
- **Opt-in safe auto-quarantine (`Auto` tab)**:
  - **Off by default**; users explicitly select which workspaces to watch (never auto-adds all workspaces).
  - Configurable interval (`15 / 30 / 60 / 180 min`) and a **Run once now** button.
  - Strictly moves **🟢 safe** items into quarantine only — never touches suspect items and never permanently deletes.
  - Config stored locally at `~/.dsh/dsh-sweep/config.json` (override with `DSH_SWEEP_CONFIG`).
- **Native Agent tools**:
  - `sweep_scan` (read-only), `sweep_trash` (read-only), and `sweep_clean` (moves explicitly listed paths to quarantine only).
  - Permanent deletion is intentionally **not** exposed as an Agent tool.

## Installation

### From local directory (development / pre-release)

1. Clone this repository:

   ```bash
   git clone https://github.com/Ginorva/dsh-sweep.git
   ```

2. In DeepSeek Harness, open **Plugins → Add plugin** and select the `dsh-sweep` directory (or install via `plugin_manager` `install_bundle`).
3. The floating orb appears on the left edge (`Ctrl+Shift+Alt+K` to toggle).

> Targets DeepSeek Harness `^0.3.0-rc.5 || >=0.4.0-alpha.1 <0.5.0-0` and Node.js `>=20`. Zero external dependencies.

## HTTP API

| Route | Method | Description |
|---|---|---|
| `/api/sweep/scan?session=<id>&path=<dir>` | `GET` | Read-only scan for one workspace |
| `/api/sweep/trash?session=<id>&path=<dir>` | `GET` | List quarantine batches for one workspace |
| `/api/sweep/clean` | `POST` | Move selected relative paths to quarantine |
| `/api/sweep/restore` | `POST` | Restore one batch (refuses to overwrite collisions) |
| `/api/sweep/purge` | `POST` | Permanently delete batch or empty trash (`confirm: true` required) |
| `/api/sweep/scan-all` | `POST` | Batch read-only scan across workspaces |
| `/api/sweep/clean-all` | `POST` | Move selected items per project into each project's quarantine |
| `/api/sweep/trash-all` | `POST` | Aggregate quarantine batches across workspaces |
| `/api/sweep/purge-all` | `POST` | Empty quarantine across workspaces (`confirm: true` required) |
| `/api/sweep/auto` | `GET` / `POST` | Read or update opt-in auto-quarantine config |
| `/api/sweep/auto/run` | `POST` | Run one safe-only quarantine pass on specified workspaces |

## Privacy & Security

- 100% local execution; zero external network requests.
- Strict workspace path fencing: rejects `..`, absolute paths, drive roots, symlinks, Windows junctions, `.dsh-*` plugin data dirs, and sensitive credential/key filenames.
- Rollback: disable or remove `dsh-sweep` from **Plugins**; any quarantined items remain intact in `<project>/.dsh-sweep/trash/` until you restore or delete them.

## Tests

```bash
npm run check
npm test
```

## License

[MIT](./LICENSE) © 2026 Ginorva
