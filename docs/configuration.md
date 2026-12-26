# Configuration

Type `beam settings` in the launcher or open **Settings** from the menu bar or system tray. Search settings by name, or select a page in the sidebar.

The [first-run tour](quickstart.md#take-the-first-run-tour) also lets you change the language and startup setting and add folders to file search. Its folder count excludes locations used only for applications. Open **Search Scope** for the full list.

## Interface language

Under **General → Language**, choose **Follow system**, **English** or **简体中文**. Beam follows your system language by default and uses English when the language is unsupported. The setting applies to Beam’s interface. Commands, aliases, plugin names and plugin content stay unchanged. Beam AI decides which language to use for replies.

## AI connections and access

In **Settings → Beam AI**, [connect a model](ai-chat.md) or disable Beam AI. Choose **Tools** to allow agent tool calls and manage access separately for each plugin.

## Change a shortcut

1. Open **General → Hotkeys** and select **Open Beam**.
2. Press the combination you want to use. Choose a different combination if another app already uses it.
3. Close Settings and try the shortcut twice. Beam should appear and then hide.

You can also change shortcuts for Actions, web search, revealing a file, copying a path and opening a terminal. **Reset Hotkeys** in the General header restores the defaults. See the [keyboard reference](shortcuts.md).

## Start at login

On first launch, the installed app enables **General → Startup → Open at login**. Beam starts in the menu bar or tray at sign-in. Turn the switch off to start Beam manually. Use your shortcut to bring up the launcher. The first-run tour and General settings share this switch. Once you turn it off, reopening Beam or replaying the tour leaves it off. In development builds, enabling the switch requires Beam in a standard install location.

## Adjust the appearance

Choose **Appearance** and select **System**, **Light** or **Dark**. System follows the operating system’s theme. Move the opacity slider toward 100% if the desktop shows through the launcher too strongly.

## Choose folders and file types

Use **Search Scope → Search Folders** to add, edit or remove a folder. Removing a path stops Beam from searching it and leaves your files on disk. **Reset to Defaults** restores the default folder list and keeps your file type choices.

In **Result Types**, enable the categories you want. Add a custom extension such as `.sketch` for a design tool. Toggle **Applications** to control both automatic and custom app results. Use **Refresh** to rescan.

On Windows, Beam checks the Start Menu and Windows app registrations at startup and watches for changes while running. If an app is missing, choose **Add Folder → Add Application Folder** and select a folder such as `D:\Apps`. Beam looks for shortcuts and executables up to five levels deep. Both automatic and custom discovery skip common installers, uninstallers, updaters and helpers.

Application folders are separate from file search. If you use a folder for both, open its menu to edit or remove either entry. **Reset to Defaults** clears custom application folders and keeps automatic discovery.

## Manage search history

In **General → Search Ranking**, **Learn from opened items** influences the order of results. **Remember search preferences** helps Beam remember your choices for a query. Turn off both to stop recording and using this history. Choose **Clear search history** to erase earlier entries.

## Choose a terminal

Search Settings for `Default terminal` and choose an available terminal. Select a project folder in Beam and run **Open in Terminal** from Actions to check the result.

**Automatic** uses Apple Terminal on macOS. On Windows, Beam tries Windows Terminal first and falls back to Command Prompt. To use PowerShell or WSL, select the appropriate default profile in Windows Terminal. You can also choose Alacritty or Warp on either platform if installed.

## Configure a plugin

Open **Settings → Plugins → Installed** and choose a plugin. Use **Commands** to change aliases and **Settings** to adjust its preferences, manage live search access and use any embedded editor. See [Plugins and commands](plugins.md).

## Reset Beam

Open **Settings → General → Reset Beam**. Save any unsaved work in the launcher first. Beam asks about open editor tabs before restarting. Cancel an editor prompt to stop the reset.

| Action | What changes |
| --- | --- |
| **Reset Settings…** | Turn off Open at login and restore default shortcuts, appearance, terminal, search scope and ranking. Clear Favorites, search history, widget placements, the custom catalog address and saved window layouts. Beam rebuilds the index. Installed plugins, aliases, permissions, connection profiles, chats and plugin data stay in place. |
| **Erase All Data…** | Type `ERASE` and choose **Erase and Restart**. This also removes installed plugins, their records and managed files, reminders, vaults, chat history, connection profiles and their saved keys. Beam AI remains built in. |

Both actions leave files in your search folders and external notebooks alone. Neither action runs as part of an update. If a reset fails, Beam reports the issue. Resolve it and confirm a new reset to retry.
