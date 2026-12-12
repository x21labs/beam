<p align="center">
  <img src="src-tauri/icons/icon.png" width="112" height="112" alt="Beam app icon">
</p>

<h1 align="center">Beam</h1>

<p align="center">
  <a href="https://github.com/x21labs/beam/releases"><img src="https://img.shields.io/badge/GitHub-Releases-0F766E?style=flat-square&amp;logo=github" alt="GitHub Releases"></a>
  <a href="docs/releases.md"><img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows-334155?style=flat-square" alt="Platforms: macOS and Windows"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">Beam is a keyboard-first desktop launcher for macOS and Windows. Open one search bar to find and launch apps, files, and folders without leaving the keyboard.</p>

## Download

[beam.x21labs.com](https://beam.x21labs.com) lists the latest installers for macOS and Windows.

[GitHub Releases](https://github.com/x21labs/beam/releases) is where Beam publishes installers. Choose the Apple silicon or Intel `.dmg` for your Mac, or the x64 `.exe` for Windows. See the [release guide](docs/releases.md) for signing details.

## Installation from source

Install Node.js 22.12 or newer, the pnpm version in [package.json](package.json), Rust, and the [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/). From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

Beam opens the search bar when it launches. Hide it with Esc, the global shortcut, or by clicking away; summon it again from the shortcut or **Open Beam** in the menu bar or tray. Pass `--background` or `--hidden` to start quietly in the tray only. On first install, Beam also shows a short interactive tip under the search field; replay it anytime from **Settings… → General → Show tutorial**.

## Usage

Type an app name such as `Calculator`, use the arrow keys to highlight a match, and press Enter to open it. Beam indexes installed apps along with your `Desktop`, `Documents`, and `Downloads` folders out of the box on macOS and Windows. Open **Settings…** from the menu bar or tray, or click the folder button on the right of the search bar for **Search Scope**, to add or remove folders, toggle file types, or add custom extensions.

| Action | macOS | Windows |
| --- | --- | --- |
| Show or hide Beam | Option+Space | Alt+Space |
| Move between results | ↑ / ↓ | ↑ / ↓ |
| Open the selected result | Enter | Enter |
| Search the query in your browser | Command+Enter | Ctrl+Enter |
| Open the searchable Actions panel | Command+K | Ctrl+K |
| Reveal in Finder / File Explorer | Shift+Command+R | Ctrl+Shift+R |
| Copy path | Shift+Command+C | Ctrl+Shift+C |
| Open in Terminal | Shift+Command+T | Ctrl+Shift+T |
| Dismiss Actions, clear search, or hide Beam | Esc | Esc |

If the global launcher shortcut is occupied, Beam tries the same combination with Shift. Use the searchable **Actions** panel to open or reveal a result, copy its path or name, or jump to **Search Scope…**.

**Open in Terminal** starts in the selected folder or the folder containing a selected file. Set your **Default terminal** in **Settings → General**. Beam supports Apple Terminal, Alacritty, and Warp on macOS, and Windows Terminal, Command Prompt, Alacritty, and Warp on Windows. **Automatic** uses Apple Terminal on macOS and prefers Windows Terminal on Windows, with Command Prompt as a fallback. When using Windows Terminal, configure PowerShell or a WSL distribution as its default profile to use that shell from Beam.

## Features and settings

- **Unified expanding launcher with grouped results.** Typing expands the translucent search bar into a single shell and organizes matches by category (`Applications`, `Folders`, `Documents`, `Text & Code`, `Images`, `Audio & Video`, `Archives`) with item counts and native app or file-opener icons.
- **Searchable Actions panel and quick shortcuts.** Press `Command+K` (`Ctrl+K` on Windows) to open the anchored Actions panel and filter actions by typing, or trigger **Reveal** (`Shift+Command+R` / `Ctrl+Shift+R`) and **Copy Path** (`Shift+Command+C` / `Ctrl+Shift+C`) directly with inline toast confirmation. Every query keeps a pinned **Search Web** row under the scrolling results (Google in your default browser); press `Command+Enter` / `Ctrl+Enter`, or open a typed URL such as `example.com`.
- **Ready out of the box.** On first launch, Beam indexes installed apps plus existing `Desktop`, `Documents`, and `Downloads` folders on both macOS and Windows, and shows an interactive tip so you can practice search and Actions without leaving the launcher.
- **Custom search scope and file types.** Open **Settings… → Search Scope** to view live index counts, toggle preset result types, add custom extensions such as `.sketch` or `.blend`, enable **Search all file types**, or reset to default folders.
- **Keep file results current.** Beam searches names and paths up to five levels deep in watched folders, respects ignore rules, and watches for additions, moves, renames, and deletions. Use **Refresh** for a full scan on demand.
- **Make the launcher yours.** Open **Settings…** from the menu bar or tray to click directly on the global hotkey field and record a new shortcut in a live recording dialog, switch between Dark, Light, and System themes, and configure Search Scope. Beam persists all settings across restarts.

## Development

Run these commands from the repository root.

| Command | What it does |
| --- | --- |
| `pnpm build` | Type-check and build the frontend |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Run Rust tests |
| `pnpm tauri build` | Build installers for the host platform |
| `cargo run --manifest-path src-tauri/Cargo.toml -- --export-bindings` | Regenerate the TypeScript IPC bindings |

For changes, open a pull request and run the frontend build and Rust tests locally. To report a bug, [open an issue](https://github.com/x21labs/beam/issues) with your OS and steps to reproduce.

## Project documentation

- [Architecture](docs/architecture.md) covers Tauri, search, indexing, and persistence.
- [UI and UX](docs/ui-ux.md) records the visual and keyboard conventions.
- [Releases](docs/releases.md) explains how pushing a version tag starts the installer builds and publishes them to GitHub.

## License

[MIT](LICENSE) © 2026 x21labs.
