<p align="center">
  <img src="src-tauri/icons/icon.png" width="112" height="112" alt="Beam app icon">
</p>

<h1 align="center">Beam</h1>

<p align="center">
  <a href="https://github.com/x21labs/beam/releases"><img src="https://img.shields.io/badge/GitHub-Releases-0F766E?style=flat-square&amp;logo=github" alt="GitHub Releases"></a>
  <a href="docs/releases.md"><img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows-334155?style=flat-square" alt="Platforms: macOS and Windows"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">Beam is a free, open-source keyboard launcher for macOS and Windows. Launch apps, search local files offline and run commands from one search bar.</p>

<p align="center">
  <a href="#download"><strong>Download Beam</strong></a> ·
  <a href="https://beam.x21labs.com/docs/install">Getting started</a> ·
  <a href="https://beam.x21labs.com/plugins">Plugins</a> ·
  <a href="#beam-ai">Beam AI</a>
</p>

<p align="center">
  <a href="https://beam.x21labs.com/launcher/beam-demo.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="apps/website/public/launcher/beam-demo-poster.webp">
      <img src="docs/media/beam-demo.gif" width="800" alt="Beam AI creates a list after approval. The user opens it from chat, checks off a task in a desktop widget and reopens the list to see the change.">
    </picture>
  </a>
</p>

<p align="center"><a href="https://beam.x21labs.com/launcher/beam-demo.mp4">Watch the 24-second tour</a> · <a href="https://beam.x21labs.com/examples/widgets.mp4">Watch two desktop widgets stay in sync</a></p>

## What can I do with Beam?

Press **Option+Space** on macOS or **Alt+Space** on Windows to open Beam. Start typing, use the arrow keys to choose a result and press **Enter**.

| Task | Try it in Beam |
| --- | --- |
| Find a downloaded PDF | Type `invoice ext:pdf in:downloads`. Replace `invoice` with part of the file name. |
| Check a file before opening it | Press Shift+Space to preview a PDF, image, text file or source code. |
| Start a terminal in a project | Select a folder, press Command+K on Mac or Ctrl+K on Windows and choose **Open in Terminal**. |
| Open a plugin | Type its full name and press Enter on the **Plugin** result. Search by command title for a specific action. |
| Add a [desktop widget](docs/plugins.md#desktop-widgets) | Use the switch under **Actions → Widgets** or in **Settings → Widgets**. A widget joins a nearby row or stack when there’s room. Click the chain to detach or reconnect. Use **Collapse widget** to keep just the icon, plugin name and widget title in a slim bar. Right-click to resize or hide it. |
| Keep a command close at hand | Choose **Pin to Favorites** in Actions. Clear the search field to see it. |

Use the [first-run tour](docs/quickstart.md#take-the-first-run-tour) to choose a language, turn off **Open at login** or add a search folder. Skip keeps your changes. To replay it, open **Settings → General → Help** and choose **Show** beside **Tutorial**.

Local file search works offline and matches names and paths. You choose which folders and file types Beam indexes. See the [file search guide](https://beam.x21labs.com/docs/file-search), [keyboard shortcuts](#usage) and [plugin directory](https://beam.x21labs.com/plugins).

## Beam AI

Ask Beam AI to turn a webpage checklist into tomorrow’s tasks. In this [18-second walkthrough](https://beam.x21labs.com/ai/todos.mp4), you mention a task plugin with `@`, approve two of three tasks and open the updated calendar from the reply. The recordings use sample data and scripted AI replies.

<p align="center">
  <a href="https://beam.x21labs.com/ai/todos.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="apps/website/public/ai/todos-poster.webp">
      <img src="docs/media/review-tasks.gif" width="720" alt="The user skips printing, approves two tasks and opens the plugin from the reply. Both tasks appear on tomorrow’s calendar.">
    </picture>
  </a>
</p>

Connect an OpenAI-compatible model in **Settings → Beam AI**. Use [Test Connection](docs/ai-chat.md#test-a-connection) to send a short prompt and verify that the model replies. Your provider may charge for the test. Type `ai` followed by a question and press **Enter** to send it. To review first, type the question alone and press **Tab**. Choose **↗** to continue the chat in a separate window. You can attach text files. Their contents stay in the conversation and go to your provider again on follow-ups.

Paste a public HTTPS link into a message to read the page and save its text with the chat. Ask Beam to follow a link by name or expand the source’s links and choose **Read in chat**. Beam asks before opening the linked page.

Installing a plugin tagged **Beam AI** enables tool calls unless you turned them off. Manage access in **Settings → Beam AI → Tools**. Type `@` to mention an action or search saved items in a supported plugin’s Beam AI panel. See [Beam AI setup and review](docs/ai-chat.md) and [what your provider receives](docs/ai-chat.md#what-your-provider-receives).

## Download

Get Beam from the [download page](https://beam.x21labs.com/#download) or [GitHub Releases](https://github.com/x21labs/beam/releases).

- **macOS** — Choose the Apple silicon or Intel `.dmg` for your Mac. Drag Beam into Applications, eject the disk image and open Beam from Applications.
- **Windows** — Download the x64 `.exe` and run the installer.

Beam is under development. The macOS build is signed ad hoc and isn’t notarized. The Windows installer is unsigned. See the [installation guide](https://beam.x21labs.com/docs/install) for help with Gatekeeper, SmartScreen and your first search.

## Installation from source

Use Node.js 24, the pnpm version in [package.json](package.json), stable Rust and the [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/). Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

Pass `--background` or `--hidden` to the desktop app to start in the tray. For more build options, see [Development](docs/development.md).

## Usage

Clicking away hides Beam. Reopen it within 10 seconds to return to a plugin. After that, Beam starts at main search. Use the padlock beside **Actions** to [keep a plugin open](docs/using-beam.md#keep-a-plugin-open).

| Action | macOS | Windows |
| --- | --- | --- |
| Show or hide Beam | Option+Space | Alt+Space |
| Open Beam AI with your search as a draft | Command+J or Tab after the tour | Ctrl+J or Tab after the tour |
| Open Beam AI inside a supported plugin | Command+J | Ctrl+J |
| Move an inline chat to a separate window | Command+Shift+Enter | Ctrl+Shift+Enter |
| Move between results | ↑ / ↓ | ↑ / ↓ |
| Open the selected result | Enter | Enter |
| Preview the selected file | Shift+Space | Shift+Space |
| Search the query in your browser | Command+Enter | Ctrl+Enter |
| Open the searchable Actions panel | Command+K | Ctrl+K |
| Reveal in Finder / File Explorer | Shift+Command+R | Ctrl+Shift+R |
| Copy path | Shift+Command+C | Ctrl+Shift+C |
| Open in Terminal | Shift+Command+T | Ctrl+Shift+T |
| Go back from a plugin search, command prompt or Actions with an empty field | ⌫ | Backspace |
| Dismiss Actions, clear search, or hide Beam | Esc | Esc |

If the launcher shortcut is taken, try adding Shift or choose **Open Beam** from the menu bar or system tray. Type `beam settings` to [configure shortcuts, startup, appearance and search scope](docs/configuration.md).

On Windows, Beam finds registered apps across local drives. If an app is missing, add its folder in **Settings → Search Scope → Add Folder → Add Application Folder**.

## Favorites, filters and previews

- [Pin a favorite](docs/using-beam.md#pin-a-favorite) to see it when search is empty.
- [Combine filters](docs/file-search.md#filter-your-results) to narrow a search. Try `type:image modified:today`.
- [Preview a file](docs/file-search.md#preview-a-file) with **Shift+Space**. Press **Esc** to return or **Enter** to open it.

## Downloadable plugins

[Beam AI](#beam-ai) is built in. New installations start with **Open at login** enabled and no downloaded plugins. Installing a plugin shows its desktop widgets automatically. Upgrading Beam keeps your existing plugins and their data.

Browse the [plugin directory](https://beam.x21labs.com/plugins) or open **Settings → Plugins → Registry**. Search commands and aliases and review new access before updating. A red dot beside **Plugins** in Settings means an installed plugin has an update. Use **Check for Updates** to refresh immediately.

Beam matches saved plugin commands locally. You can give them aliases and pin them to Favorites without enabling live search.

See [Plugins and commands](docs/plugins.md) for local installs, aliases, editor windows and troubleshooting. To build your own, follow [Build your first plugin](docs/build-a-plugin.md).

To start over, open **Settings → General → Reset Beam**. You can [reset launcher settings or erase local Beam data](docs/configuration.md#reset-beam). Both options require confirmation and restart Beam.

## Development

Run these commands from the repository root.

| Command | What it does |
| --- | --- |
| `pnpm build:plugins` | Run the [catalog packager](docs/plugin-developer-guide.md#local-development) from a trusted checkout selected by `BEAM_PLUGINS_DIR`. Install its dependencies first. |
| `pnpm build` | Type-check and build the desktop frontend without a plugin checkout |
| `node --test tests/*.test.mjs` | Run the Node.js test suite |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | Run Rust tests |
| `pnpm tauri build` | Build installers for the host platform |
| `cargo run --manifest-path src-tauri/Cargo.toml -- --export-bindings` | Regenerate the TypeScript IPC bindings |

For changes, open a pull request and run the frontend build and Rust tests locally. To report a bug, [open an issue](https://github.com/x21labs/beam/issues) with your OS and steps to reproduce.

## Project documentation

[Documentation index](docs/README.md) · [Online guides](https://beam.x21labs.com/docs) · [Design spec](docs/ui-ux.md) · [Architecture](docs/architecture.md) · [Release notes](docs/releases.md#release-notes)

## License

[MIT](LICENSE) © 2026 x21labs.
