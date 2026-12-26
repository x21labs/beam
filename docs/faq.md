# Beam FAQ

## Is Beam free?

Yes. Beam is open source under the [MIT license](../LICENSE).

## Which computers can run Beam?

Beam supports Apple silicon and Intel Macs, and Windows x64 PCs. [Download Beam](https://beam.x21labs.com/#download).

## Why do I see a security warning when installing Beam?

Beam is under development. Apple hasn’t notarized the Mac app, and the Windows installer is unsigned. Check the download source and follow the [installation guide](https://beam.x21labs.com/docs/install) for your platform. Stop if your computer reports malware or a damaged file.

## Can I skip or replay the first-run tour?

Yes. **Skip** keeps your changes. To replay the [three-step tour](quickstart.md#take-the-first-run-tour), open **Settings → General → Help** and choose **Show** beside **Tutorial**. If you already finished an earlier tour, updating Beam won’t start it again.

## How do I stop Beam from opening at login?

Turn off **Open at login** in step two of the tour or under **Settings → General → Startup**. New installations start Beam in the menu bar or system tray at sign-in. Replaying the tour keeps your choice.

## Where is my desktop widget?

New plugins show their widgets automatically. Open [Settings → Widgets](plugins.md#desktop-widgets) and find the plugin’s card. If widgets are temporarily hidden, choose **Show All**. If you chose **Hide Widget** in the right-click menu, turn that widget back on individually. Make sure the plugin and widget are on. If you see a narrow bar with the widget’s name, click it to expand the card. Unpinned cards sit behind app windows while Beam runs. Reveal the desktop or click the pin to keep a card on top. If it was on another monitor, open the widget’s **…** menu in Settings and choose **Reset Position**.

## How do I stack widgets?

When you turn on a widget, Beam restores its place in a saved group or connects it to the nearest widget or group with room on that display. Click a broken chain to connect to the nearest available widget. To choose the stack yourself, drag one widget above or below another and release when both glow. Drag either header to move the stack. You can also form horizontal rows. To separate a widget, click its chain button or hold Option on Mac or Alt on Windows while starting a drag. Hiding a widget temporarily closes the gap and preserves its place.

## Do reminders work with Beam hidden?

Yes. Leave Beam running in the tray. If you quit, pending reminders appear the next time you start Beam. Up to three stay visible at once. Snooze waits ten minutes. Choose **Dismiss** or **×** to clear just that alert. Titles and subtitles can be seen by anyone viewing your screen.

## How do I open Beam?

Press **Option+Space** on macOS or **Alt+Space** on Windows. To change the shortcut, open **Settings → General → Hotkeys** from the menu bar or system tray.

## Which monitor does Beam open on in Windows?

Beam opens on the monitor with the focused app. If you click the desktop wallpaper first, Beam uses the monitor under the pointer.

## Does Beam follow me between macOS Spaces?

A plugin with **Keep on screen** enabled stays in the Space where you opened it. Press **Option+Space** in another Space or full-screen app to bring the same session there.

## What if the shortcut does nothing?

Look for Beam in the menu bar or system tray. If it isn’t there, launch Beam from your applications. If **Open Beam** works from the menu, [record a different shortcut](configuration.md#change-a-shortcut) and try again.

## What if a plugin and an app have the same name?

In **All**, an exact plugin name or alternate name puts its main command ahead of the app. Explicit shortcuts still take priority. Use **Apps** to find just the application. Shorter searches follow the usual ranking.

## How do I keep a plugin visible when switching apps?

Click the padlock beside **Actions** to keep the window on screen. Click it again to hide Beam when it loses focus. Beam remembers your choice per plugin. After 10 seconds hidden, Beam closes the launcher session and clears unsaved input. Private commands lock immediately on hide or after five minutes of inactivity.

## Can I keep an editor open while searching?

Choose **Pop Out** in a supported plugin. Beam opens a separate window that stays visible while you search or switch applications. Opening the same document again selects its existing tab. Beam remembers the window size and position. Save your work before quitting. Some editors also support [draft recovery](#can-plugins-recover-unfinished-edits).

## Why does Beam AI report HTTP 301?

The server redirected the request. Enter its final Base URL in **Settings → Beam AI**. Check the scheme and API path, then choose **Test Connection**. Beam keeps redirects disabled. The [test](ai-chat.md#test-a-connection) sends a short prompt with the profile’s model and optional API key. If you receive 401 or 403, check the key and your access to that model.

## Does Beam work offline?

Yes. You can launch apps, search local files, preview documents and run local plugin commands offline. Web searches, hosted models, plugin downloads and update checks need an internet connection.

## What does Beam search on my computer?

Beam finds installed apps automatically. File search uses names and paths. Beam doesn’t index document contents. Choose folders and file types in **Settings → Search Scope**. The [file search guide](https://beam.x21labs.com/docs/file-search) shows how to narrow results.

## Why is a Windows app on another drive missing?

Beam checks Start Menu shortcuts and Windows registrations across local drives. Some apps have no shortcut or clear launch target. Check that **Applications** is enabled in **Settings → Search Scope**, then use **Add Folder → Add Application Folder** to select the app’s installation folder. Choose **Refresh** to check again immediately.

## Can I turn off search history?

Yes. Beam stores ranking history on your computer. In **Settings → General → Search Ranking**, turn off **Learn from opened items** and **Remember search preferences** to stop recording and using that history. Choose **Clear search history** to erase existing entries.

## Why can’t I find a file?

Search for part of the file name without filters. Check that its folder and file type are enabled in **Settings → Search Scope**. See the [file search checklist](file-search.md#why-is-a-file-missing) to refresh the index.

## How do I report a bug?

[Check open issues](https://github.com/x21labs/beam/issues) for an existing report. Include your Beam version, operating system, steps to reproduce, expected behavior and actual result. Remove personal data and private file paths from screenshots or logs.

## Can I follow links from a page in Beam AI?

Ask for a destination by name or expand the links beside the source and choose **Read in chat**. Beam asks before reading the linked page. If the list misses a menu item, open the page yourself and paste its exact URL. Scripted controls without a link address may be missing.

## Why couldn’t Beam AI read my link?

Beam [reads public HTTPS pages](ai-chat.md#read-webpages) without browser cookies. Pages that require a login or load content with JavaScript may return a sign-in screen or an empty document. You can paste the text you want to share with your model into the chat.

## Can I use Beam without AI?

Yes. Disable [Beam AI](ai-chat.md) in **Settings → Beam AI** or leave it unconfigured. Beam needs a connection profile, base URL and model before it can send a chat.

## Which plugins come with Beam?

Beam AI is built in. Choose additional plugins under **Settings → Plugins → Registry**. Upgrading keeps the plugins you already have.

## What does the red dot beside Plugins mean?

At least one installed plugin has an [update available](plugins.md#update-a-plugin). Beam checks automatically in Settings. You choose which updates to install.

## Can I start over without losing plugin data?

Yes. Choose **Settings → General → Reset Settings…** to keep installed plugins, their settings and data. **Erase All Data…** also removes local plugin data and saved connections. Both restart Beam. See [Reset Beam](configuration.md#reset-beam) for the full list.

## Can plugins read my searches?

Only plugins with **Allow live search** enabled receive what you type in the main launcher in **All**. Beam matches saved commands locally. A plugin receives the argument you submit when you run its command. Check each plugin’s Settings tab to turn live access off. See [Live search](plugins.md#live-search).

## Can plugins recover unfinished edits?

Editors that support recovery keep local copies separate from your saved files. The last half-second of typing may be lost in a crash. Explicitly discarding a draft removes its recovery copy. Recovery is unavailable for sensitive views and masked inputs.

## What does a plugin receive when I pick a screen color?

Beam returns the selected color as a hex value. Press Escape to cancel. On Windows the temporary desktop image used for magnification stays in native memory and is released when the picker closes.

## Where did my older chats go?

With the same Beam AI profile selected, open **Chat History → Archived** from the top bar and choose a chat to restore it. Beam archives inactive conversations after three days by default and never deletes them automatically. Pin a chat to keep it in Recent, or change the interval in **Settings → Beam AI → Auto-archive inactive chats**.

## What can an AI model see?

Your provider receives conversation text and attached filenames and contents, including on follow-ups. Installing a plugin tagged **Beam AI** enables tool calls for all selected integrations unless you turned them off. Enabled tools also share definitions, command names and potentially private results without another prompt. Edits still require review. [Check what your provider receives](ai-chat.md#what-your-provider-receives) before sharing sensitive data.

**Tools** in the launcher or Beam AI window applies across chats and profiles. The [plugin side panel](ai-chat.md#quick-ai-inside-a-plugin) can narrow access per chat. Type `@` in the panel to search saved items in supported plugins. Selecting an item shares its title and a temporary reference when you send. Unsaved edits stay in the editor.

[Deleting chats from local history](ai-chat.md#organize-chat-history) keeps your connections. Your provider may retain copies.
