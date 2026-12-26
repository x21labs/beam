# Releases

## Publishing

Pushing a version tag such as `v0.1.31` to the source repository (`x21labs/beam`) starts the [desktop workflow](../.github/workflows/desktop.yml). It builds installers and publishes them to [GitHub Releases](https://github.com/x21labs/beam/releases) after all three builds pass. Workflow jobs are guarded to `x21labs/beam` so forked repositories do not run release Actions.

| Platform | Download |
| --- | --- |
| macOS with Apple silicon | `Beam-<version>-macos-arm64.dmg` |
| macOS with Intel | `Beam-<version>-macos-x64.dmg` |
| Windows x64 | `Beam-<version>-windows-x64.exe` |

## Publish a version

Update the root `package.json`, `src-tauri/tauri.conf.json`, the Beam package in `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`, and the fallback in `apps/website/lib/release.ts`. Run `node --test tests/releaseVersion.test.mjs` before committing and tagging. For version `0.1.31`, the tag is `v0.1.31`.

```sh
git tag -a v0.1.31 -m "Beam v0.1.31"
git push upstream v0.1.31
```

The three build jobs validate the release version, packaged architecture and built-in Beam AI worker. They reject bundled plugin archives. Windows and Intel Mac jobs also verify that first launch and restart leave the downloaded plugin list and live search grants empty. The Intel runner cross-compiles the Apple silicon DMG and checks its contents without launching it.

[Verify Beam](../.github/workflows/verify.yml) runs on pull requests and manual dispatch. Windows checks app discovery, custom folders and live updates. macOS runs the full suites, including plugin updates, rollback, removal and reinstall. The website deployment compares the published catalog, download manifest and all three installers with the staged files.

The release job publishes after the required checks pass. It can resume a draft if an upload is interrupted. A rerun verifies the assets on an already-published release without replacing them.

macOS builds are signed ad hoc and are not notarized. Windows installers are unsigned. The operating system may warn about or block these installers depending on its security settings. When signing changes, update the website notice, FAQ and [installation guide](https://beam.x21labs.com/docs/install). [macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Windows signing](https://v2.tauri.app/distribute/sign/windows/)

## Desktop widget smoke check

Enable two different-sized cards from the switches in Actions. Verify automatic grouping, detach one and check that switching it off and back on reconnects it. Detach again and confirm that Hide All followed by Show All preserves the separation. Drag the cards together. Check the glow on both, pull away to clear it, then release on the preview. Drag either header and check that both move with an 8-point gap. Collapse a member and check that the bar keeps its width and shows the plugin icon, name and widget title. Drag the bar, then click it to expand. Check that the switch remains on and that the group closes and reopens the space. Merge compatible groups, hide and restore a middle card, then test the chain button and Option/Alt-drag. Confirm that scrolling and pending confirmations survive movement. Right-click one card and change its size. Verify that its neighbor keeps its own size and checkmark. Hide the resized card and confirm the other stays visible. Restore the card and verify the group after relaunch and a display change.

For changes to desktop widgets, check both macOS and Windows with a newly installed test plugin. Confirm its widgets appear automatically. Verify that clicking a row leaves the current app focused, opening a command summons Beam, a moved card returns after relaunch and disabling or uninstalling the plugin closes it. Use a plugin with multiple widgets to check independent visibility and pinning across restarts, both launcher commands and contextual Actions. Check that Hide All matches the tray and that showing one restores only the previously visible set plus the requested widget. Pin and unpin twice, then reveal the desktop and verify that the widgets are still visible in place. Verify recovery after disconnecting a display.

## macOS DMG window

The Finder window for the `.dmg` uses a custom light background and icon layout from [`src-tauri/dmg/`](../src-tauri/dmg/) via `bundle.macOS.dmg` in [tauri.conf.json](../src-tauri/tauri.conf.json). The committed asset is a Retina multi-resolution TIFF so labels stay sharp; the light canvas keeps Finder’s “Beam” / “Applications” names readable. The background includes a short Gatekeeper tip for macOS users. Release builds set `TAURI_BUNDLER_DMG_IGNORE_CI=true` on macOS so Tauri still applies that layout in GitHub Actions.

## Plugin SDK

After a successful desktop release, [Publish Beam plugin SDK](../.github/workflows/publish-sdk.yml) checks out the released commit, runs the SDK tests and builds the npm package. It compares the compiled JavaScript, type declarations, manifest helpers and exports with the latest published SDK. Unchanged builds skip publishing. A changed SDK uses the new Beam version, while the manifest API version remains independent.

The [npm package](https://www.npmjs.com/package/@x21labs/beam-plugin-sdk) trusts the GitHub Actions workflow `x21labs/beam` / `publish-sdk.yml` for direct publishing through OIDC. Keep that trust configuration in sync if the workflow moves. No npm token is needed in GitHub. Retry a failed release by rerunning its workflow. A manual run on `main` performs the same checks without publishing.

To inspect the package locally, run `pnpm --filter @x21labs/beam-plugin-sdk build` and `npm pack --dry-run ./packages/plugin-sdk/dist`. The workspace package stays private. Only the generated directory is published. Plugin authors update their exact SDK dependency explicitly.

## Release notes

### Beam 0.1.31

- Beam AI and Quick AI now share one launcher command. Type `ai` to start inline. Choose **↗ Open in Separate Window** to continue with the same chat and unsent draft. Existing chat aliases and Favorites carry over.
- On macOS, the expanded chat stays on the current Space, even over a full-screen app. You can close the floating chat and summon Beam again.
- Choose **Test Connection** on the selected Beam AI profile to check for a reply from the model. This sends a short prompt and uses your API key if configured. Your provider may charge for the request.
- To update a Beam AI API key, enter it in the masked field and choose **Save**.
- Clearing an optional reminder on macOS now lets you save the form.
- Launcher search filters out unrelated commands, files and folders that matched scattered letters. You can still search by initials or compact abbreviations.
- Video results show **Enter** to open the file in your default player. Inline video playback is unavailable.

### Beam 0.1.30

- Try your first search in a three-step tour right below the search bar. Skip it anytime or replay it from **Settings → General → Help → Tutorial**.
- Choose a language, add a search folder or turn off **Open at login** in the tour. Changes take effect immediately and stay saved if you skip the rest.
- Browse plugins or set up Beam AI from the final step. Both are optional.
- During the tour, **Tab** moves between controls. Press **Command+J** on Mac or **Ctrl+J** on Windows to open Quick AI.

### Beam 0.1.29

- Windows finds more apps installed on secondary drives and picks up changes while Beam is running. Use **Search Scope → Add Folder → Add Application Folder** for apps Windows does not register clearly.
- New installations open Beam at login by default. Change this in **Settings → General → Startup**.
- **Plugins** opens on **Registry**, followed by **Installed**. Each tab keeps its own search without separate status and permission filters. Install and update buttons show download progress in place.
- New plugins show their desktop widgets automatically. Plugins tagged **Beam AI** in Beam and on the website enable tool calls unless you previously turned them off.
- Settings checks for plugin updates automatically and shows a red dot beside **Plugins** when an update is available. **Check for Updates** still refreshes the list immediately.

### Beam 0.1.28

- Start a new chat or open chat history directly from the top bar in Beam AI and Quick AI.
- Review short AI edits side by side. Longer passages highlight changed words with red − for removals and green + for additions. Expand the preview to read the full text.
- Open plugin views now stay in sync when you approve or undo an AI edit, including across windows. Update supported plugins to keep unsaved edits and avoid saving confirmed changes twice.
- Collapse a widget to a full-width bar showing its icon, plugin name and title. In **Settings → Widgets**, each plugin’s card groups its widget descriptions, switches and pin controls. Use **…** for size and placement.
- Widgets can now show note titles from a folder you’ve authorized. The read-only index excludes note bodies.
- Beam AI now reads public HTTPS pages only. Existing page snapshots stay in their chats.

### Beam 0.1.27

- Use Beam in English or Simplified Chinese. Beam follows your system language by default. Choose **Settings → General → Language** to switch immediately or return to **Follow system**.
- The language setting applies to Beam’s interface, including the launcher, settings, tray menu and desktop widget controls. Commands, aliases, plugin names and plugin content stay unchanged. Beam AI still chooses the language of its replies.

### Beam 0.1.26

- Manage desktop widgets from one row per widget in **Actions**. Turn one on to connect it to a nearby widget or group. Drag a header to move a row or stack together. Click the broken chain to connect to the nearest available widget. Click a linked chain to detach, or hold Option on Mac or Alt on Windows as you start dragging.
- Collapse a widget to a small letter button. Click the letter to expand or drag it to move. Right-click a card or letter to resize it, hide it or open widget settings. Scroll longer widget lists and hover over a row to highlight it.
- Type **@** in a plugin’s AI sidebar to find saved items, including items outside the current filter, alongside plugins and tools. This replaces **@current**. Update supported plugins in Settings to use item mentions.
- Beam AI can check the current local time. Chat activity shows readable actions and status while keeping internal arguments and provider reasoning out of view.
- Right-click a supported plugin row for its actions. Calendar views keep navigation and the Today shortcut together as lists grow.
- Fixed a flash when opening Beam AI directly from the search bar.

### Beam 0.1.25

- Paste a public HTTPS link into Beam AI to read the page. Ask follow-up questions using the saved snapshot, or expand the links beside a source and choose **Read in chat**. Beam asks before following a suggested link.
- Find saved plugin commands in search and Favorites without granting live search access.
- On macOS, the launcher now floats at a lower window level so it can display Mandarin input candidates above the search field.

### Beam 0.1.24

- Choose **Reset Settings** in **Settings → General** to start over with your plugins and their data intact. **Erase All Data** also removes downloaded plugins, saved data and connection keys. Both choices require confirmation and restart Beam. Updating Beam keeps your data.
- Favorites load faster and stay pinned when a command is renamed. Keyboard shortcuts and the Actions menu now act on the same result.
- Beam AI stays built in. When you uninstall a downloaded plugin, you can keep its data for a later reinstall or delete it. The Restore Bundled option has been removed.
- Beam stops plugin workers when their work ends or is canceled. Escape returns to the launcher from a plugin’s main screen and goes back one screen in nested views.

### Beam 0.1.23

**Before updating**, save any Beam AI conversations you need and make sure you have your connection details and API keys. You’ll need to recreate saved connection profiles and reenter keys. Recreating a profile won’t restore its previous chat history.

- Manage all desktop widgets in **Settings → Widgets**. Expand a plugin to see its widgets and adjust each one. Reenable your widgets after updating. Size, position and pin settings start from defaults.
- Hide a widget from its header or pin it above other apps on the current desktop. Hiding a widget keeps its layout and pin state across restarts.
- Search for a widget’s toggle commands or open **Actions** with Command+K on Mac or Ctrl+K on Windows. Pinning a hidden widget also shows it.
- Use **Hide All** and **Show All** in Settings or the tray to temporarily hide and restore the widgets you had visible.

### Beam 0.1.22

- Beam AI is built in. Fresh installs start without downloaded plugins. Choose plugins under **Settings → Plugins → Registry**. Upgrading keeps your existing plugins and data.
- Add desktop widgets from a supported plugin’s Settings tab. Choose Small or Medium, drag a card by its header, and hide or show all cards from Beam’s menu bar or system tray.
- Use widget actions directly on the desktop. Beam checks for newer changes before saving an edit and keeps reminders in sync.
- Plugin editors can display a status badge beside the title and put frequently used actions in the footer. Check for plugin updates under **Settings → Plugins** to get the new controls.

### Beam 0.1.21

- Escape and Back now handle one layer at a time. Close a menu, clear a filter or step out of a nested view and return to the launcher with keyboard focus restored.
- Use **Test Connection** on new or saved Beam AI profiles to check the endpoint without sending a key or a prompt. Redirect, proxy, timeout and server errors include suggested next steps.
- Find plugins by command, alias or keyword. Filter by status and permission, review version and permission changes before updating, and turn off live search from the Installed menu.
- Existing installations can use **Settings → Plugins → Check for Updates** to get the latest navigation support. Review live search access after updating a worker.

### Beam 0.1.20

- Restored plugin browsing, installation and updates through [catalog.json](https://beam.x21labs.com/plugins/catalog.json). Upgrade from v0.1.19 if the registry returns HTTP 404.
- Fixed copying plugin results on macOS. Beam now uses the system clipboard after checking the plugin’s permission.
- New installations include updated default plugins that return to search when you press Escape. On existing installations, update the plugins in **Settings → Plugins**. Review live search access after updating.
- If you still use v0.1.18 or earlier, open [Beam v0.1.19](https://github.com/x21labs/beam/releases/tag/v0.1.19) once before moving to a later build. It transfers saved website shortcuts into plugin storage. Later builds leave the old records untouched and skip this transfer.

### Beam 0.1.19

- Preinstalled plugins can be updated, removed and reinstalled from the registry. Upgrading Beam respects your removals. Beam AI stays built in.
- Review which plugins can read what you type in main search. Turn live search on or off in each plugin’s settings. Only the verified copies included with Beam start with access.
- Plugin authors can return live search results and embed forms and lists directly in Settings.
- Beam returns to main search after 10 seconds hidden. Save edits before switching away or use **Keep on screen** to keep working.
- Type a plugin’s exact name to open its main command ahead of a same-named app. Command rows identify the plugin they belong to. Authors can set `primaryCommand` and `alternateNames` in the manifest.
- Click a launcher result once to select it and again to open it. Enter still opens the highlighted result immediately.
- Beam can download up to three plugin installs or updates at once. Additional downloads wait in a queue. Track each download and retry failed updates separately.
- On Windows, the screen color picker hides the pointer and centers the magnifier over the sampled pixel where screen space allows.

### Beam 0.1.18

- On Windows, click the desktop and summon Beam to open it on the monitor under the pointer. When an app has focus, Beam still opens on that app’s monitor.
- Windows reminders preserve keyboard focus, and the screen color picker adjusts to each monitor’s display scaling.
- Beam AI shows live tool activity and keeps your latest question in view. Expand proposed changes to compare values, skip individual edits and review related deletions together.
- Plugins can show batch actions and calendar dots with counts on hover. Open views can refresh as soon as you approve a change.
- On macOS, a pinned launcher stays in its Space when you switch desktops. Summon Beam in another Space to bring the same session there.
- Plugin command menus in search now focus on running, pinning and configuring the command. The Web row and web search shortcut remain available.

See [GitHub Releases](https://github.com/x21labs/beam/releases) for the full release history.

## Plugin distribution

Desktop installers include Beam AI. Local builds and release builds use the same resources. Downloadable plugins ship through the registry independently of the desktop release.

For changes to downloadable archives, bump the matching versions in `manifest.json` and `package.json` in [beam-plugins](https://github.com/x21labs/beam-plugins). Verify the exported catalog and versioned `.beam-plugin` archive before merging. Documentation-only edits outside the archive need no version bump. Changes under `plugins/` on the upstream `main` branch automatically trigger the [website workflow](website.md#plugin-pages). Check the website run for the final deployment result.

When a plugin adopts [grouped aliases](plugin-developer-guide.md#grouped-aliases), verify its full shortcuts and command names. Check that disabling the plugin releases its prefix and that a conflict blocks reactivation. A plugin catalog deployment does not update the desktop host or publish the SDK.

Public releases must increase the semantic version whenever archive contents change. The website compares the SHA-256 digest with the current published entry. An identical rebuild is allowed. For rollback, restore the last good sources and release them with a higher version. For local testing use **Install from File…** to replace the same version.

### Packaging downloadable plugins

1. In the plugin checkout run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm build`. Run `node --test scripts/archives.test.mjs` to compare the packaged files with the build outputs.
2. Run the [website build](website.md#local-development) against those archives. Check the catalog revision and SHA-256 after deployment. The production job verifies manifest fields, sizes, static WebP previews and version progression before uploading. Keep the worker within 4 MiB, the unpacked package within 32 MiB and the public download within 25 MiB.
3. After an SDK release, the [SDK upgrade workflow](https://github.com/x21labs/beam-plugins/actions/workflows/update-sdk.yml) checks npm daily, compares the SDK with the tagged Beam build and verifies every consumer. Review the generated branch or pull request using the [upgrade checklist](https://github.com/x21labs/beam-plugins#sdk-upgrades). The CLI packages keep their own release cycle. A desktop build continues to work without the catalog checkout.
