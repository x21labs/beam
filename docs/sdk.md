# SDK guide

A Beam plugin is a TypeScript worker. It receives a command, returns a description of the view, and handles the user’s actions. Beam renders the interface. Start with the [plugin tutorial](build-a-plugin.md) if you don’t have a project yet.

## Connect a command

The command ID in `manifest.json` must match a key in `definePlugin({ commands })`. An alias is what a user types. People can change aliases, so use the stable ID when routing events.

The starter registers `show`. Replace `src/index.ts` with this example to turn its greeting into a counter. Keep the same manifest ID for this exercise.

```ts
import { defineCommand, definePlugin } from "@x21labs/beam-plugin-sdk";

const increment = { id: "increment", label: "Add one" };

definePlugin({
  commands: {
    show: defineCommand<{ count: number }>({
      init() {
        return { count: 0 };
      },
      render({ count }) {
        return {
          kind: "detail",
          title: "Counter",
          metadata: [{ label: "Count", value: String(count) }],
          primaryAction: increment,
          actions: [increment],
        };
      },
      onEvent(event, state) {
        if (event.type === "action" && event.actionId === increment.id) {
          return { count: state.count + 1 };
        }
      },
    }),
  },
});
```

Run `pnpm build` and reinstall the archive. Open the original starter command. Press **Enter** twice and check that Count shows **2**. The launcher still uses the greeting name from the manifest. Rename that command in the manifest when you’re ready.

## Follow the lifecycle

| Function | Responsibility |
| --- | --- |
| `init(ctx)` | Read the argument and load the initial state. This may be asynchronous. |
| `render(state, ctx)` | Return a view synchronously. Keep writes and other side effects out of rendering. |
| `onEvent(event, state, ctx)` | Handle user actions and return the next state. Match the event type before reading action-specific fields. |

In the counter, the action in the detail view and the event handler share the same ID. Without that match, pressing Enter won’t increment the count.

The SDK sends a protocol version 1 ready message, serializes events and includes each event ID in its response. Use the SDK entry points to get this behavior automatically. The render context supplies presentation details, the command ID, preferences and host capabilities. Use the command context in `init` and `onEvent` for host operations.

Omit `canGoBack` on a root view. When a command pushes a nested screen, set `canGoBack: true` and handle `pop` by returning to the preceding screen. See [navigation](plugin-developer-guide.md#workspace-views-and-controls).

## Pick a view

Use a list for search results, a form for editable fields and a detail view for a single item. For more complex workflows, see [workspace controls](plugin-developer-guide.md#workspace-views-and-controls), [rich views](plugin-developer-guide.md#rich-views-and-icons) and [detachable editors](plugin-developer-guide.md#detachable-editors).

## Request access

The counter needs no permissions. To persist data across sessions, declare `storage` in the manifest before calling the storage API. For web requests, review the [network and domain requirements](plugin-developer-guide.md#http-and-connections). Rebuild and reinstall to review permission changes in Beam.

See the [permission table](plugin-developer-guide.md#permissions) and [SDK types](../packages/plugin-sdk/src/schema.ts) for the available operations.

For plugins with storage permission, `readListPreference(ctx.storage)` and `saveListPreference(ctx.storage, { filter })` keep explicit list choices in the plugin’s storage. Check saved filters against current data before applying them.

## Optional Beam AI metadata

Plugins with tools can provide a `mentionItems` handler on `definePlugin`. Return saved, tool-addressable items with a title and optional detail for disambiguation. Keep drafts out of results. See [declaring agent tools](plugin-developer-guide.md#declaring-agent-tools). Use `aiPlaceholder` for a short contextual prompt.

A tool definition can include a short `progress` label, such as “Searching records”. Use `{count}` for repeated calls. A storage effect can include `affectedIds` and `changeType` (create, update or delete). The host forwards these through `agent_data_change` after commit. Set `undoable: true` only when restoring the previous storage value or document fully reverses an ordinary write.

Use `toolReview` and `reviewField` to [present a proposed change](plugin-developer-guide.md#presenting-a-proposed-change). Beam renders the comparison and handles approval. See [SDK dependencies](plugin-developer-guide.md#sdk-dependencies) to update your project.

## Package and share

Keep command IDs stable when adding aliases. Test a fresh install and an upgrade with existing preferences. Increase the manifest version before distributing a new archive. The [reference](plugin-developer-guide.md#publishing-previews-and-configuring-a-registry) explains how to add screenshots and command examples.
