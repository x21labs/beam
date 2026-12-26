# Beam AI

Choose **Beam AI** in the launcher or a supported plugin to start chatting inline. Select **↗ Open in Separate Window** in the top right to move the conversation and draft into a window with tabs. Both views share model profiles and chat history. Beam AI starts enabled. It contacts your model when you test a connection or send a message.

## Test a connection

In **Settings → Beam AI**, save your profile and select it. Choose **Test Connection** on the selected row to send one message, `Reply with OK.`, to the profile’s endpoint. The test uses the saved API key if present. If you enter a new key, choose **Save** before testing.

Beam checks for a nonempty text reply and shows the HTTP status and elapsed time. The test uses the profile’s timeout and proxy settings. It sends no chat history, attachments or tools and creates no conversation. Your provider may charge for the request. Choose **Cancel test** to stop waiting.

For a redirect, enter the final Base URL. For 401 or 403, check your API key and access to the model. For 404, check the API path and model name. If HTTP 200 comes back without text, check that the endpoint supports non-streaming Chat Completions.

## Connect a model

1. Open **Settings → Beam AI**. Give the connection a name. Use **Add Profile** to set up another connection.
2. Enter the **Base URL** for an OpenAI-compatible Chat Completions server. For a local server listening on port 1234, this might be `http://127.0.0.1:1234/v1`. Beam appends `/chat/completions`.
3. Enter the exact **Model** identifier your server provides. Add the API key if the provider requires one, then choose **Save Profile**.
4. Open Beam and type `ai Give me three ideas for a team lunch`. Press **Enter** to send it. Type follow-ups below the answer or select **↗ Open in Separate Window** to continue in a larger window.

Use **New Chat** (pencil) or **Chat History** (clock) in the top bar of any chat. Open **…** for **Beam AI Settings** and, when chatting inline, **Open in Separate Window**. The Actions shortcut (⌘K or Ctrl+K by default) opens the same menu.

To review a question first, type it in Beam’s search bar and click the **Beam AI** button. You can also press **Tab** after completing or skipping the first-run tour. Beam AI opens inline with an editable draft. Press **Enter** to send it.

Hiding the launcher for 10 seconds stops inline replies and clears unsent drafts. Use **Keep on screen** or a separate chat window to continue while switching apps.

Use the profile selector to switch models. Each profile has its own connection settings. Beam keeps API keys in your system credential store. To change a saved key, type a new one in the masked field and choose **Save**. Leaving the field blank keeps the saved key. Renaming a profile preserves its history. Recreating one with the same name and endpoint starts with empty history.

## Follow a reply

Beam shows progress as it works. **Activity** opens for tool calls and shows action summaries and status. Raw arguments and model reasoning stay hidden. Collapse **Activity** to see just the current step.

When Beam needs your approval, the animation and tool timer pause while you review the proposed changes. The answer appears below **Activity** as the model writes it. When the reply finishes, **Activity** collapses. Reopen the summary above the answer to inspect the steps, or choose **Copy Response** at the bottom left of the answer.

## Can Beam AI search my computer?

Beam AI has no direct access to the launcher’s file index. Use [file search](file-search.md) to find a document, then [attach a supported text file](#attach-text-files) to share its contents. Enabled plugin tools can search the data they have permission to read. Beam AI does not connect to external MCP servers or run arbitrary shell commands.

## Work with plugins

Start with a model that supports tool calls. [Install a plugin](plugins.md) tagged **Beam AI**. This turns on **Allow agent tool calls** for all selected integrations unless you previously switched it off. Review access under **Settings → Beam AI → Tools**. Each plugin has one switch shared across chats and model profiles.

- **Integrations** can look up information and propose edits. Try asking what’s due tomorrow with a task plugin that supports AI tools.
- **Open in Beam** offers a button to open a command, sometimes with fields filled in. You complete the action yourself.

### Review changes

| Proposal | What to do |
| --- | --- |
| One change | Details open automatically. An arrow leads from the saved value to the proposed value. **Removed** means the field will be cleared. In longer text, red − and green + mark changed lines. Choose **Show full content** to read the surrounding text. |
| Several changes | Expand any row. Warnings stay visible. Uncheck edits to skip them and apply the rest. |
| Deletions | Review separately. When one tool proposes several individual deletions, uncheck items to keep and confirm the remaining count. Other destructive actions require individual approval. |

Cancel to leave the pending proposal unapplied. Once Beam applies a change, it is saved. Open plugin views receive the update immediately. If you also edited the same item, check for any unsaved changes or conflicts in the editor.

## Mention an integration

Type `@` at the start of a message or after a space. Search by plugin, action, or alias. Inside a supported plugin, you can also search saved items. Suggestions stay local. Moving the selection leaves your reference intact. If the item changes or disappears, choose it again or remove the mention. Use the arrow keys and Enter or Tab to select a suggestion. Esc closes the suggestions. You can put several mentions next to different instructions in a single message.

- **Plugin mention** lets the model choose an action. **Action mention** suggests a specific step. The model can still look up a record or use other enabled tools. Mentions never grant access or approve changes.
- Edit a mention to turn it into text. Immediately after it, press Backspace once to select and again to remove.
- Suggestions use relevance, the active integration and local usage counts per plugin and action.

### Edit or retry a prompt

Hover over a prompt or use Tab to copy it or edit it in a new conversation. The new draft keeps the earlier turns, mentions and file snapshots. The original chat stays intact. **Retry** requests a text response after a failed or stopped reply. It disables tools for that request so a previous edit cannot run twice.

## Read webpages

Paste a link and send a message such as “Read https://example.org/plan and add the unfinished items to my task list.” Beam checks up to five distinct links in your message when you send. It reads public HTTPS pages without browser cookies. Beam saves up to 40 distinct HTTPS links from the page, including navigation menus.

Ask “Go to Pricing and compare the plans.” A model that supports tool calls can request one saved link per turn. Beam asks before reading the destination. Each new page becomes a source you can ask about or navigate from on the next turn.

You can also expand the link count beside a source. Select a title to open it in your browser, or choose **Read in chat** to request a summary in this conversation. This works even if your model lacks tool support.

Beam can only read public content. If a page requires sign-in or loads its content with JavaScript, paste the relevant text into chat if you’re comfortable sharing it with your model.

Check the source beneath your message for a shortened, skipped or unreadable page. Follow-ups use the saved text, even after the page changes or the tab closes. Send the URL in a new message to read it again. Beam keeps up to 64 KiB per page, with a shared 256 KiB limit for pages and text files per message. Long chats may have less space.

Enabled tools still work. Webpages can contain misleading instructions, so check proposed changes carefully before approving them.

## Attach text files

Choose the paperclip or drop files into any Beam AI conversation. Add a message describing what you want. Click a filename to preview its contents. Use the × beside a draft attachment to remove it before sending.

Attach up to five UTF-8 text files totaling 256 KiB per message. Beam accepts plain text, Markdown, CSV, JSON, logs and common source code formats. Binary files, PDFs and office documents are unsupported. Long conversations or smaller models can leave less room for files.

## Beam AI inside a plugin

In a plugin with AI tools, select **Beam AI** in the toolbar or Actions menu, or press **⌘J** on macOS or **Ctrl+J** on Windows. The side panel uses your active model profile. Opening the panel sends nothing.

| Context | What the model receives |
| --- | --- |
| Enabled integration | Plugin name, ID and view type. Automatic context excludes the search query, selection and unsaved drafts. |
| Saved item | Type `@` and choose an item by title, even outside the current filter. The model receives the title and a temporary reference when you send. |
| Tools | Enabled integrations can read saved data. Use **Tools** to limit this conversation to a subset. |

To transfer the conversation and draft, finish or stop the reply and select **↗ Open in Separate Window**. **Chat History** in the top bar shows recent and archived chats for the current profile. A chat’s menu lets you rename, archive, restore or confirm local deletion. Each chat retains its unsent draft during the session.

Drag the divider or focus it and use the left and right arrow keys. Double-click the divider to reset to 360 px. Beam remembers the width and fits it to the available space.

Press **Esc** to collapse the panel. Reopen it to continue, including any unsent draft. Each editor tab has its own chat. Leaving the plugin or closing its tab ends the session and discards unsent text. Find sent messages in **Beam AI** history under the same profile.

## Undo a change

Use **Undo** beneath the conversation to review and reverse supported changes from the latest applied batch. Supported operations include reversible plugin storage edits, pins and creating, editing or moving Markdown documents. Undoing document creation moves the file to Trash. Deletes and folder operations have no undo.

Undo is available only in this chat session. Closing or transferring the chat, changing access or applying another batch can clear it. Beam checks for newer data and reports skipped changes. If a plugin stores several records together, editing any one of them can prevent undo for the whole group.

## What your provider receives

When you send a message, your configured provider receives conversation text and the local date, time, time zone and UTC offset. With tools enabled, Beam can check the clock again before scheduling relative reminders. This includes the names and text of attached files, even with tools off. Beam keeps a snapshot in this profile’s local chat history and sends it again on follow-ups, including after reopening a chat. Changing or removing the original file leaves the snapshot intact. Beam does not send the local path. Check attachments for secrets before sending. With tools on, it also receives the available tool definitions and command names. Enabled integrations can send results, including private text such as note bodies, to the active model without another prompt. These settings apply across conversations and model profiles. Newly installed plugins start selected.

Your original message includes pasted URLs even if Beam cannot read them. Avoid URLs containing secrets. For readable pages, your provider receives extracted text, link labels, destination hostnames and source details. Follow-ups send the saved snapshots again.

A provider may retain what you send. Later replies can quote shared content. Use a local model if you want to keep the conversation on your computer and check how that server handles requests.

## Organize chat history

Choose **Chat History** in the top bar. Beam moves conversations to **Archived** after three days without activity. Sending a message, opening the conversation to read it, or restoring it restarts that timer. Background tabs can be archived. Active conversations, pinned chats, unsent drafts and running replies are protected. Archiving keeps messages and attachments on this device.

Choose **Pin** from a conversation’s menu to keep it at the top. Use **Settings → Beam AI → Auto-archive inactive chats** to choose Never, 3, 7, 14 or 30 days. The interval applies across profiles. Each profile has its own history.

For permanent local removal, choose **Select** in Recent or Archived. **Select All** stays within that tab and skips pins. You can check a pinned chat individually. Review the count and confirm **Delete Selected** once. Escape exits selection mode. Beam never automatically deletes chats.

Deleting local chats preserves your connection profiles and keys. Your provider may retain copies of messages you sent.

## Turn off access

Turn off a plugin under **Settings → Beam AI → Tools** to prevent future calls. Turn off **Allow agent tool calls** to hide all integrations and keep chatting.
