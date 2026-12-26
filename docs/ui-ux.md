# Beam design spec

Beam is a keyboard launcher for macOS and Windows. A user should be able to summon it, act on the right item and return to work without losing a draft or moving focus unexpectedly.

This spec describes `main`. See [release notes](releases.md#release-notes) for shipped behavior and [architecture](architecture.md) for implementation details.

| When designing… | Check… |
| --- | --- |
| [Visual style](#design-tokens) | Are colors, typography, contrast and sizing consistent with the active theme? |
| [Search and results](#views-and-states) | Does Enter act once on the intended result, even while the list updates? |
| [Keyboard and focus](#keyboard-and-focus) | Can someone complete the action without a mouse and return to the original control? |
| [Plugin views](#plugins) | What survives blur, Escape, closing a tab or a failed save? |
| [Editors](#tabbed-plugin-windows) | Can users save, discard or cancel before the window closes? |
| [Beam AI](#beam-ai) | Can a user see what will change, skip an edit and cancel safely? |

## Design tokens

Use the five-ray mark without a dot. The [app icon](../src-tauri/icons/icon.png) uses a dark squircle, the [macOS tray glyph](../src-tauri/icons/trayTemplate@2x.png) uses an alpha mask and the search bar uses a muted mask without a background.

Default to System. Fill primary actions and checked switches with the theme accent. Give active scope pills a soft tint. Use muted rose for destructive actions and errors. Pair index status text with a checkmark, spinner or alert.

The [base stylesheet](../src/styles/base.css) defines the palette. [styles.css](../src/styles.css) loads shared styles in order, grouped by feature. The [native launcher window](../src-tauri/tauri.conf.json) is transparent. The launcher, Actions menu and filter popover blur and softly desaturate the background. The opacity slider defaults to 95%. App and plugin artwork, file previews, syntax highlighting and plugin-provided colors retain their original colors.

| Role | Dark | Light |
| --- | --- | --- |
| Window | `#151515` | `#F7F9FC` |
| Launcher base | `#1A1A1B` | `#FFFFFF` |
| Sidebar | `#19191A` | `#F0F4F9` |
| Panel | `#202021` | `#FFFFFF` |
| Raised surface | `#29292B` | `#EDF1F7` |
| Primary text | `#F2F2F3` | `#17202E` |
| Secondary text | `#A1A1A6` | `#556377` |
| Selected row | `#363638` | `#E1E8F3` |
| Accent | `#D4D4D8` | `#3160BA` |
| Error text | `#F07178` | `#B83B45` |

Use self-hosted Geist Sans (`geist`) with light weights and Lucide icons. Round keycaps at 6 px, controls and icon tiles at 9 px, rows at 10 px, panels and the search field at 14 px. The launcher is 696 px wide. Ordinary results grow to 472 px high, then scroll internally.

## Views and states

### Launcher

| State | Expected behavior |
| --- | --- |
| Summon | Show on launch unless started with `--background` or `--hidden`. Center on the focused window’s display, including full-screen apps. On the Windows desktop, follow the pointer. |
| Empty | Show a translucent bar with the mark and “Search Beam…” on the left. Show [Favorites](#favorites-and-file-previews) when available. |
| Typing | Expand `launcher-shell` downward with a composited transition. Keep the last results visible until replacements arrive. Offer All, Apps and Files. Keep Search Scope in Settings and Actions. |
| Beam AI | The **Beam AI** button, ⌘J or Ctrl+J turns the query into an unsent draft. Tab also works outside the first-run tour. |
| Blur | Clear ordinary search, selection, prompts and scope. [Plugin sessions](#plugins) have separate retention rules. |
| Feedback | Distinguish indexing, searching, no matches and errors. Place alerts above the footer or inside the collapsed bar. Differentiate disabled controls. Respect reduced motion. |

### Results

- Rank explicit aliases and instant answers first. **Best Match** highlights the first strong match. Exact plugin names and declared alternate names lead apps, commands, folders and files. Keep prefixes and weaker matches in their usual groups. Learning breaks ties within a group.
- Display the main command once under the plugin name with **Plugin** on the right. Keep its icon and subtitle. Searching by command title shows the command name. Put the owner on the right of command rows, or beside the title when a shortcut hint takes that space.
- **All** allows 20 apps, 20 ordinary commands, 10 folders and 10 files. **Files** expands indexed results to 50. Pin **Web** below the scrolling results. Show **Open** for URLs such as `example.com` and **Search Web** otherwise, with the platform shortcut.
- Use a left-aligned group heading and subtle divider. Highlight selection immediately in a neutral tone. Show name and category. Give titles priority over muted command sources and descriptions. Expose truncated titles on hover.
- Under file and folder names, left-truncate the parent path so nearby folders stay visible. Hover reveals the full path. Load decorative native icons asynchronously without shifting rows or focus. Use the file opener’s icon for files and a question mark if unavailable.

### Actions

Use the same [launcher actions](../src/launcherActions.ts) for the panel and direct shortcuts. Resolve the open panel’s target before the selected result. Ignore repeated action keys and preserve text editing in the filter. While a new query is pending, allow explicit web search and withhold actions on stale rows.

Anchor this non-modal menu above the footer in search and plugins. Show the item name, grouped icons and keycaps, and a live **Search for actions…** filter. Keep the highlighted action visible. Enter runs it. Reindexing away the target closes the menu.

- Files and folders offer Open, Reveal, Open in Terminal, Copy Path, Copy Name and Search Scope. Shift+Space previews a file. Plain Space types in the filter.
- Commands offer their own actions, Pin or Unpin and Configure Plugin. Web search stays on its own row and shortcut.
- Show copy and favorite confirmations in the subbar during search or the empty field after clearing, including after removing the last pin.

### Settings

Open from the tray or menu bar. Show the Dock or taskbar entry while open, then return to tray-only. Use a resizable 840 × 640 window, minimum 740 × 540. Use borderless groups, title-only rows around 36 px, Title Case labels and inset dividers. Filter the sidebar by section, label and keyword.

| Destination | Search in All or Apps | Layout and behavior |
| --- | --- | --- |
| General | `beam settings`, `hotkeys` | Stack Hotkeys, Search Ranking, Startup and Help. Click to record. Put Reset Hotkeys in the header. Learning and search preferences default on independently. Confirm history clearing. Enable Open at login on first launch of the installed app. Keep the switch editable and in sync with the tour. Include Default terminal and Tutorial. |
| Appearance | `theme` | Preview Dark, Light and System in three columns above launcher opacity. |
| Search Scope | `indexing` | Live counts, Search Folders and Result Types. |
| Plugins | `plugins` | Show the catalog. A plugin name with `settings` or `configure` opens its settings even when disabled. |
| About | `version` | Show version and update check. Also offer update checks from the tray. |

Use each destination’s icon. In [Search Scope](configuration.md#choose-folders-and-file-types), show each folder once in a scrollable list. Keep names visible and use the result path treatment. Mark nested folders, link disabled media types to Result Types and control **Apps · Automatic** through **Applications**. On Windows the **Add Folder** menu also offers **Add Application Folder**. Mark custom application folders **Apps** and show **Apps off** as a link to Result Types when disabled. For a shared folder, keep separate file and app actions in one menu.

Add and edit share a native picker, path validation, Save and Cancel. Remove immediately. Confirm reset to the [initial folders](file-search.md#add-a-search-folder), retaining presets, custom extensions and Search all file types. Windows **Browse Roaming** selects an app subfolder.

### Reset Beam

Place the two reset choices at the end of General. Describe what each keeps before the user confirms. Focus Cancel for a settings reset. For a full erase, focus the confirmation field and enable **Erase and Restart** only for an exact `ERASE`. Escape returns focus to the initiating button. Cancelling an editor save prompt cancels the reset.

### Tutorial

Dock the first-run panel below search. Reserve at least 276 px for a 22 px heading, 16 px instructions, keycaps and navigation. Keep search usable. In **Meet Beam**, show the active launcher and Actions shortcuts. Advance on a new search or Next. **Make it yours** immediately applies language, startup and folder changes. **Extend Beam** uses the Beam AI logo and opens the plugin registry or Beam AI connection settings on request.

Tab moves between controls during the tour. Keep ⌘J or Ctrl+J available for Beam AI. Esc works normally. Preserve the step when hiding the launcher or opening Settings. Skip and Done save completion. Replay from General → Help.

## Keyboard and focus

| Input | Behavior |
| --- | --- |
| Global shortcut | Summon Beam and select the current search text |
| ↑ / ↓ or Ctrl+P / Ctrl+N | Move the highlight with focus in the search field |
| Enter | Open the highlighted result |
| ⌘Enter / Ctrl+Enter | Search the current query in the default browser (Google), or open a typed URL |
| ⌘K / Ctrl+K | Toggle the highlighted result's searchable Actions panel |
| ⇧⌘R / Ctrl+Shift+R | Reveal the highlighted result in Finder / File Explorer |
| ⇧⌘C / Ctrl+Shift+C | Copy the highlighted result's full path |
| Escape | Close Actions, clear the query, hide Beam, or cancel shortcut recording |
| Backspace | Go back one level from a plugin list, detail view, command prompt, Actions or filter menu when its search field is empty. After deleting text, release the key and press again. Plugin forms and the main search keep normal editing behavior. |
| Click any launcher result | Select it, including the automatically highlighted first row. Click the same row again to open it, with no time limit. |
| Right-click a local result | Show Actions for that result |

Right-click a list, calendar, grid or table item for its actions. Keep a multi-selection when clicking within it and show batch actions. Put view-wide commands in Actions.

Keep the calendar month at the top of the left column, with **Today** beside the month arrows. The agenda scrolls independently on the right. Allow the calendar itself to scroll when the panel is too short to show six weeks.

Use [platform shortcuts](plugin-developer-guide.md#platform-shortcuts) for plugin actions and their keycaps. In lists, detail views and Actions, ⌘⌫ on macOS or Delete on Windows requests deletion of the current item when supported. A nonempty search field keeps its editing keys. Selected text takes priority over copying the item. Enter confirms the selected action and Esc cancels.

Launcher rows emphasize matching title characters while preserving the original ranking. Only the selected row displays shortcut hints. Updated items in plugin lists receive a brief highlight while the list keeps its scroll position.

The search input exposes its expansion state, listbox, and active option to assistive technology. Keep the keyboard focus treatment distinct from a selected row. Selecting a result returns keyboard focus to the search field. Closing Actions, a filter, a prompt or a preview restores focus to the underlying view. Opening a plugin clears the launcher query. Back or Esc from the last plugin screen returns to empty search. Restarting Beam AI never resends the initial question. Keep index status and errors available to assistive technology.

If Enter arrives before search results, Beam waits for the current response and runs the highlighted result once. An explicit choice must still match the same item. Changing the query, scope, selection or view, hiding Beam, or receiving no match cancels the pending action. Plugin lists that acknowledge search events also wait for their updated rows.

Use [Base UI Menu](https://base-ui.com/react/components/menu) for menu semantics and keyboard navigation. The [coss UI Command examples](https://coss.com/ui/docs/components/command) informed the compact layout and shortcut treatment.

## About

**About Beam** in the menu bar or tray and the launcher’s About command open **Settings → About**. The icon, installed version and desktop update check sit above the copyright line. The x21labs and cyborgoat links open their respective GitHub profiles in the system browser.

## Plugins

Escape and Back dismiss one layer per press. Close overlays, clear a multi-selection, collapse side chat, then clear any plugin search before leaving a screen. Confirm before leaving an edited form. At the root, the launcher restores search focus, embedded Settings returns to the plugin row and a standalone editor keeps its tab open. In a list, use ↑ and ↓ to select and Enter to run the primary action. Grid navigation wraps within the same column.

### Window and focus

`OpenView` replaces root search. Drag the title or unused header or footer space to move the window. Keep inputs, controls and the center resize grip independent. **Pop Out** releases the original editor only after a [successful transfer](architecture.md#standalone-plugin-windows). Grow to the height limit, then scroll above the fixed footer. Drag the grip or use arrows when focused. Double-click or Enter restores automatic height. Remember height and padlock state per plugin.

| Event | What happens |
| --- | --- |
| Blur or open a link, file or Settings | Hide unless **Keep on screen** is locked. Reopening before 10 seconds restores an ordinary plugin or Beam AI. |
| Hidden for 10 seconds | Close the entire launcher session, discard unsaved input and stop inline replies without prompting. Return to focused, empty search with Favorites. Leave separate windows alone. |
| Summon a pinned view | Refocus if inactive, hide if focused. On macOS keep it in its Space until explicitly summoned elsewhere, including over full-screen apps. |
| Hide a private command or idle five minutes | Discard inputs immediately. Reopening within 10 seconds of hiding restarts the command without arguments. Pinning allows app switching without extending the idle deadline. |
| Esc in a form | Check dirty state even after focus leaves an input. Dim only the rounded launcher during confirmation. |
| Crash, timeout or render failure | Offer Back to Search, Restart Plugin (original command) and Plugin Settings. Keep the view open for recoverable errors. |

The host handles Back, Actions, confirmations and focus restoration. Use themed Base UI controls. Keep Back and search in the header, with filters anchored inside the right edge. Show the command name at bottom left and primary action plus Actions at right. Keep a primary creation shortcut visible alongside the selected row’s Enter action.

### Selecting multiple rows

Lists and agendas support ⌘/Ctrl-click to toggle, Shift-click or Shift+↑/↓ for ranges and ⌘/Ctrl+A for visible results outside text fields. Show the count in the footer and operations in Actions. Esc clears selection. Preserve row checkbox behavior, priority rings, date metadata and chips.

### Form actions

Show a form’s optional status badge beside the title. Pair a short label with a distinct icon and color so the state remains visible while scrolling.

Keep primary submission on the right. A form can replace the command badge with a labeled secondary action on the left. Keep its shortcut visible when space permits. A divider separates the labeled action from an optional icon button with an accessible name and hover label. Destructive actions use a red hover state and should ask for confirmation.

### Agenda and field controls

| Control | Design |
| --- | --- |
| Calendar | Switch views with a segmented control. One blue dot per occupied date, with shades for 1–2, 3–5 and 6+ items. Hover or arrow to reveal the count. Enter selects. Group the agenda from that date forward and navigate in visible order. |
| Document | Title and body share a surface. Enter moves to body. ⌘/Ctrl+S saves. Place Preview in the header, destination and word count above the footer. |
| Form | Pair 32 px controls. Give dates and tags full rows. Show Choose date until focus. Suggest existing tags and complete chips on Enter or comma. Tab and Shift+Tab skip visibility icons and grouped header toggles. |
| Detail | Muted labels, hairline dividers, wrapping values and adjacent actions. Allow compact metadata above the body. Use inspectors for interactive previews, centered prompts for one decision and grouped forms for editing. Highlight only focused or hovered icon choices. |
| Masked input | Submit values with the form. Dice opens a generator. Apply fills only that field. Attempt to clear temporary copies after 30 seconds if unchanged. Other clipboard managers may retain copies. |
| Eyedropper | Hide the launcher, then restore focus and pin state after pick or cancel. On Windows replace the pointer with an 11 × 11 magnifier scaled to the display. Keep it onscreen at edges. Each cell is one physical pixel. Outline the sampled center in black and white. |
| Transform | Drag the divider or focus and arrow. ⌘/Ctrl+Enter runs. Tint input lightly and support right-to-left in both panes. Put a single selector in the header or pairs above panes, with a center button only if supplied. |
| Grid and table | Navigate grid search with arrows. Table headings toggle sorting. Paginate rows. |

### Desktop widgets

In Actions, show a Widgets section with one row per widget. Use the name and switch for visibility and a separate pin button for always on top. Keep the panel open as state changes. Preserve individual commands for searches such as “hide” or “pin”.

When a user enables or re-enables a widget, restore its saved group slot or attach it to the closest free end on that display. Keep the full header draggable during refresh. Preview a join with an outline and soft inset glow on every participating card. Align a row or column with 8-point gaps. Release to group, then drag any member’s header to move them together. Keep the chain beside the pin. A broken chain connects to the closest available end on that display. A linked chain detaches the widget. Keep the state visible on hover and explain the Option/Alt-drag shortcut in the tooltip. Detaching a member closes interior gaps.

Settings → Widgets shows one compact card per plugin, with an enabled count, widget titles and descriptions. Keep the pin and switch visible. Use the **…** menu for size, resetting position and removing a placement. Search matches plugin names, titles and descriptions.

Small cards measure 266 × 178 logical pixels and show about three rows at once. Medium cards measure 324 × 258 and show about five. Scroll the content between the fixed header and footer. Highlight the full row on hover or keyboard focus. Keep row actions inline. The header has controls for grouping, pinning and collapsing. Collapse retains the selected width in a 38-pixel-high bar with the plugin icon, plugin name and widget title. Drag the bar to move it or click anywhere on it to expand. Right-click the card or bar to choose Small or Medium, hide the widget or open widget settings. Mark the current size with a checkmark. Use a native menu so it can extend beyond the window. Keep command links in the footer. Row completion stays on the desktop, with an inline confirmation when requested. Only opening a command should summon the launcher.

### Reminders and checklists

Stack up to three 340 px alerts at top right in the work area. Windows uses the foreground app’s monitor at arrival. The footer’s **Dismiss** button and the header’s **×** both clear only that alert. Give footer buttons a visible outline and all controls distinct hover and pressed states. Preserve keyboard focus through display, updates, snooze and dismissal. Only **Open task** brings Beam forward.

Keep the native picker visible. Clicking or editing an empty reminder starts one hour ahead in local time. Tabbing through leaves it empty. Clearing the picker unsets the value and allows saving by button or keyboard. In forms, order tags under the title, compact options, counted inline checklist and notes. Enter adds a step, Backspace removes an empty one and Alt+↑/↓ reorders.

### Chat

Tell users in the composer that Beam reads up to five public HTTPS links when they send a message. Show a source for each attempted page, including unreadable, skipped and shortened results. Show a collapsible link list beside each source. The title opens the destination in the browser. **Read in chat** starts a summary after confirmation. Show the destination URL and model before requesting a linked page. Focus **Skip** initially. Skipping a page continues the chat. Keep tool reviews separate from page sharing.

Switch directly between launcher search and the composer, preserving the query on entry. Back or Esc returns to search. Offer Open Settings before composing if setup is required. A panel command opens or focuses the standalone window. Transfer after a reply finishes or stops.

- Keep the launcher lock beside the composer. Place a single selector in the header. Empty chats show welcome text and keys. Filter **Chat actions** from the ellipsis or Actions shortcut.
- Enter sends, Shift+Enter adds a line. Anchor each question above the streaming reply. Scroll up to pause following and use **Latest message** to resume. Expanding details never executes tools.
- Horizontal tabs preserve drafts in memory until closed. Chat History manages recent and archived conversations. See [Beam AI](#beam-ai) for shared controls.

### Plugin management

| Surface | Design |
| --- | --- |
| Registry | First and default tab. Tag plugins that declare tools with **Beam AI**. Allow HTTPS catalog selection, clearing to default and local `.beam-plugin` installation. Cache icons on refresh only for matching IDs and glyphs. Preserve custom badges and manifest or view icons. Clear cache on registry change. |
| Installed | Second tab. List built-ins first with a badge. Select a row for its overview. Support per-tab search, offline access, row toggles and Plugin Load Issues. Sidebar search filters installed icons. Sidebar and Configure Plugin go straight to settings. |
| Overview | Start with an optional gallery. Support label clicks, arrows, Home and End. Show packaged examples and images offline. Registry supplies pre-install previews. Link shortcuts to Commands and Customization to Edit Settings. Highlight new permissions. |
| Commands | Between Overview and Settings when available. Clearing an alias preserves search by name. Disabled items release aliases but keep values. Identify conflicts by owner. **Fix alias** lets users replace or clear before enabling. |
| Settings | Put preferences above Management. Mirror settings, reset, eligible restore and uninstall options in **⋯**. Custom actions above Management and in **⋯** open launcher views. |

Separate **Main alias** from **Subcommands** with live previews and comma-separated synonyms. Reject duplicates and invalid tokens inline without changing saved values. List in manifest order, filter partial input and group synonyms per command. Selecting a suggestion opens its command. Only complete subcommands take arguments.

**Try it in Beam** pairs selectable commands with short instructions. Use **After installation** until installed. Prefer `searchExample`, then catalog examples, then the first command.

List registered and manifest commands together in **Commands**. Resolve pinned commands locally and collect required input before launching the handler. Show **Allow live search** for plugins declaring query access. Start new installs with access off. Explain that private text may be included. Mount declarative plugin lists and forms inside the Settings tab. Keep the user on that tab while editing and show destructive confirmations before dispatch.

### Installs and updates

Show one red dot beside **Plugins** in the Settings sidebar when any installed plugin has an update. Include a localized tooltip and accessible label. Keep the dot until no updates remain, regardless of the search query.

**Check for Updates** refreshes the registry immediately. **Update All** includes eligible plugins outside the search results and skips active downloads. Replace each Install or Update button with a spinner and download percentage in the row and overview. Show just the spinner when the size is unknown. Keep it spinning through verification and activation. Allow more requests during transfer.

Registry and website updates require a newer version. Same-version local reinstalls refresh artwork. Install automatically after validation. Failure preserves the installed copy and other transfers. Offer **Retry Failed** for available updates, or identify a single plugin and version with Retry and Dismiss.

Confirm reset before enabling and restoring settings and aliases. Keep data and files. Uninstall preserves data by default with optional deletion. Confirm completion in the open overview and offer Install for catalog items. Beam AI stays installed and has no uninstall action.

### Connections

- Show static domains and status under Network access. Offer Allow, Use token (masked), Sign in when supported and Disconnect to revoke.
- With no endpoint default, start blank. Sort profiles alphabetically. Selecting activates and edits. Add Profile starts a draft, Save Profile validates and activates, Cancel preserves the prior profile. Rename or delete via **…** without activating. Keep at least one saved profile. Show the header selector for multiple profiles.
- Show **Test Connection** only on the selected saved Beam AI profile row, before the **…** menu. Enable it once the endpoint, model and network settings are valid. While waiting, offer **Cancel test**. Show progress and results below the profile name. Clear stale results when the profile or key changes.
- Store URL, preferences, timeout and proxy per profile. Automatic uses system settings, Direct bypasses proxies, Custom accepts HTTP or HTTPS. Loopback always goes direct.
- For fixed paths accept base or complete URLs. Use short placeholders. Allow keyless setup. For a saved key, fill the field with a fixed-length mask and leave the placeholder empty. Reveal only new input. Enable **Save** when the user enters a nonblank key. Saving updates the system credential store. Confirm profile and key changes briefly. Destination changes, updates and reinstalls clear access.

### Tabbed plugin windows

**Pop Out** moves a supported editor into a standard window. Keep the native title bar and place the horizontal tab strip, new tab button and document picker above the content. Label unnamed drafts **Untitled** and number additional unnamed drafts. A dot marks unsaved changes. Keep inactive editors mounted and restore focus, selection and scroll when switching. The standalone editor fills its window without a launcher resize grip.

Use ⌘ on macOS and Ctrl on Windows with Shift+Enter to detach, T or N to create, S to save, W to close the active tab and 1–9 to select a tab. Ctrl+Tab and Ctrl+Shift+Tab cycle tabs on both platforms. Escape dismisses the picker or nested view. Closing the last tab closes the window. Save, Discard and Cancel resolve pending edits before a tab, window or Beam itself closes. Confirmation dialogs focus the primary action. Enter confirms and Esc cancels. For editable documents the default is Save. Tab to another button to use it instead.

## Favorites and file previews

The empty launcher shows Favorites when pins are available. Pin or unpin from Actions. Active searches keep their regular ranking and show a pin beside saved items. Filters such as `ext:pdf`, `in:downloads`, `type:folder` and `modified:today` work alongside search words.

Shift+Space previews a supported file. After keyboard selection, Space also previews it. For video results, omit the preview action and shortcut hints. Shift+Space explains how to open the video in the default player. While typing normally, Space separates words. Space or Esc closes the preview without resetting the query. PDFs have previous and next page controls.

## Beam AI

Show one **Beam AI** launcher command with the default alias `ai`. Keep “Quick AI” as a search term. The launcher and supported plugins open chat inline. All three views share the same chat controls. The five strands on the graphite tile adapt the [x21labs](https://www.x21labs.com/) Convergence artwork for small sizes. Edit the [SVG master](../packages/ai-chat/icon.svg) and export a 128×128 lossless WebP beside it. The website and desktop share this file.

### Composer and history

- Keep mentions inline. Show saved item titles and distinguishing details alongside plugin and action suggestions. **All actions** selects the whole plugin. Navigate with arrows, choose with Enter or Tab, dismiss suggestions first with Esc.
- Paperclip and drop create removable preview chips. Preserve text, mentions and attachments when switching chats or transferring a draft.
- List pins first. Select reveals checkboxes and a count. Select All skips pins, drafts and running replies. Esc exits selection. Switching Recent and Archived clears it. Confirm deletion once and warn for selected pins.

### Side panel and access

Open with ⌘J / Ctrl+J in tool-enabled views, including detached editors. Make space on the right and grow to at least 700 px tall where possible. Overlay on narrow screens and respect reduced motion. Remember divider width (300–520 px, default 360 px). Support drag and arrows. Preserve original plugin height. Esc restores focus while requests continue.

Place **New Chat** and **Chat History** in the top bar. In inline chats, show **↗ Open in Separate Window** before **…**. Disable it while a reply is running. Anchor the history popover to its own button. Keep **Open in Separate Window** (when available) and **Beam AI Settings** under **…**. [Beam AI](ai-chat.md) defaults on. Installing a plugin with tools enables tool calls unless the user turned them off. Settings manages global access and open-only shortcuts. Enabling restores previous plugin selections. Count selected integrations only.

Launcher and full-window switches apply across profiles. Disabling cancels that plugin’s pending edits. The side panel can narrow access per conversation. [Enabled tools may share private results](ai-chat.md#what-your-provider-receives) without another prompt.

### Activity and approval

| Stage | Required feedback |
| --- | --- |
| Reply | Use one progress line for text alone. Open Activity for tool actions, with readable summaries and no raw inputs or reasoning. Shimmer only the current step or use static text for reduced motion. Keep that step visible when collapsed. Count repeats and preserve each result and failure. |
| Review | Pause elapsed time and replace animation with **Waiting for your approval**. Expand a single edit. Collapse batch details with separate checkboxes and disclosure buttons. Keep provider, action, title, summary and warnings visible. |
| Choose | For short fields, show the saved value, an arrow and the proposed value. Label cleared fields **Removed**. For longer text, use red − and green + in the margin, highlight changed words and offer the full text. Update the selected count and keep buttons visible while scrolling. Recheck dependencies after skips. Confirm related single-item deletions from one tool in a separate checklist. Review other destructive operations individually. |
| Finish | Stream the answer below Activity, collapse on completion and place Copy Response at bottom left. Answer lookups directly. Group successful edits’ Open cards by destination. |
| Hand off | Open requires a click for manual steps. Confirm before replacing an edited form, draft or active Beam AI reply. Cancel preserves the current view and contents. |
