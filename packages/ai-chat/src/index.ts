import { defineCommand, definePlugin, type CommandContext, type PluginEvent } from "@x21labs/beam-plugin-sdk";
import type { UIMessage } from "ai";
import { contextOf, remainingBytes, textOf } from "./chat";
import { Sessions } from "./sessions";
import { connect, type Result } from "./agent";
import { liveTransport } from "./live";
import { destinationActions } from "./destinations.ts";

// The optional chatActivity fields are ignored by earlier SDK v1 hosts.
function activityLabel(activity: import("@x21labs/beam-plugin-sdk").ChatActivity[]) {
  const calls = activity.filter((a) => a.kind === "tool");
  if (!calls.length) return undefined;
  const pending = calls.find((c) => c.state === "pending");
  if (pending) return pending.name + "…";
  const failed = calls.filter((c) => c.state === "error" || c.state === "unavailable").length;
  if (failed) return failed + " of " + calls.length + " skipped or failed";
  return calls.length === 1 ? "1 action" : calls.length + " actions";
}

function activityOf(message: UIMessage, liveParts?: UIMessage["parts"]) {
  const activity: import("@x21labs/beam-plugin-sdk").ChatActivity[] = [];
  for (const part of message.parts) {
    if (part.type === "dynamic-tool") {
      activity.push({
        kind: "tool",
        name: part.toolName === "suggest_open" ? "Plugin shortcut" :
          part.toolName === "get_current_time" ? "Local time" :
          part.toolName === "follow_link" ? "Read webpage" : "Plugin action",
        input: "",
        output: part.state === "output-available" ? (part.output as Result)?.summary :
          part.state === "output-error" ? "Action skipped or unsuccessful" : undefined,
        state:
          part.state === "output-available"
            ? "success"
            : part.state === "output-error"
              ? "error"
              : liveParts?.includes(part)
                ? "pending"
                : "unavailable",
      });
    }
  }
  return activity;
}

async function newChat(ctx: CommandContext, fresh = false) {
  const { endpoint, model } = ctx.preferences;
  const setupRequired =
    !ctx.preferences["network.profileId"] ||
    !endpoint?.trim() ||
    !model?.trim();
  const transport = liveTransport(
    ctx.http,
    { endpoint, model },
    ctx.capabilities.includes("agent") ? connect : undefined,
  );
  return { setupRequired, sessions: await Sessions.load(ctx, transport, fresh) };
}

const chat = defineCommand<Awaited<ReturnType<typeof newChat>>>({
  async init(ctx) {
    const state = await newChat(ctx, !!ctx.argument);
    if (ctx.presentation === "tab" && ctx.capabilities.includes("chatPanel")) {
      await state.sessions.openPanel();
    } else if (ctx.argument && !state.setupRequired) {
      state.sessions.send(ctx.argument);
    }
    return state;
  },
  exportState({ sessions }) {
    return sessions.transfer();
  },
  async restoreState(snapshot, ctx) {
    const state = await newChat(ctx);
    await state.sessions.openPanel(snapshot);
    return state;
  },
  render({ sessions, setupRequired }, ctx) {
    const panel = ctx.capabilities.includes("chatPanel");
    const { messages, busy, error, progress } = sessions.current;
    const problem = error ?? sessions.saveError;
    return {
      kind: "chat",
      title: "Beam AI",
      tab: panel ? { title: "Beam AI", documentId: "chat-panel", dirty: false, panel: true } : undefined,
      setupRequired,
      badge: setupRequired ? undefined : { label: ctx.preferences.model },
      navigationKey: sessions.activeId,
      canGoBack: false,
      branchDraft: sessions.current.branchDraft,
      retryId: sessions.current.retryId,
      remainingBytes: busy ? undefined : remainingBytes(messages),
      textPreview: sessions.current.textPreview,
      sessions: sessions.view,
      placeholder: messages.length ? "Ask a follow-up…" : "Message Beam AI…",
      stopAction: busy ? { id: "stop", label: "Stop generating" } : undefined,
      status: setupRequired
        ? { kind: "empty", message: "Set up an LLM profile to start chatting" }
        : problem
          ? { kind: "error", message: problem }
          : progress
            ? { kind: "loading", message: progress }
            : !messages.length
              ? { kind: "empty", message: "How can I help?" }
              : undefined,
      messages: messages.map((message, index) => {
        const generating = busy && index === messages.length - 1;
        const body = textOf(message);
        const context = contextOf(message);
        const activity = activityOf(message, generating ? sessions.current.liveParts : undefined);
        return {
          id: message.id,
          role: message.role,
          mentions: context?.mentions,
          sources: context?.pages?.map(({ url, title, error, truncated, links }) => ({
            url, links, label: (title || new URL(url).hostname) + (error ? " · " + error : truncated ? " · Partial" : ""),
          })),
          textFiles: context?.textFiles?.map(({ name, sizeBytes }) => ({ name, sizeBytes })),
          body,
          bodyFormat: message.role === "assistant" ? "markdown" : "text",
          activity,
          activityLabel: activityLabel(activity),
          actions:
            message.role === "assistant" && !generating
              ? [
                  ...destinationActions(message),
                  ...(body ? [{ id: "copy", label: "Copy Response", icon: "copy" }] : []),
                ]
              : undefined,
        };
      }),
    };
  },
  async onEvent(
    event: PluginEvent | { type: "panel_open"; snapshot?: string } | { type: "panel_close" },
    { sessions, setupRequired },
    ctx,
  ) {
    if (event.type === "panel_open")
      return sessions.openPanel(event.snapshot ? JSON.parse(event.snapshot) : undefined);
    if (event.type === "panel_close") return sessions.finish();
    if (event.type === "pop" || event.type === "preferences_change") {
      await sessions.finish();
      sessions.dispose();
      return event.type === "pop" ? ctx.popToRoot() : newChat(ctx);
    }
    if (event.type === "chat_submit") {
      if (!setupRequired) sessions.send(event.value, event.context);
      return;
    }
    if (event.type !== "action") return;
    if (event.actionId === "chat.follow") {
      const message = sessions.current.messages.find(m => m.id === event.itemId);
      if (message && Array.isArray(event.payload) && event.payload.every(Number.isSafeInteger)) {
        const [page, index] = event.payload;
        const link = contextOf(message)?.pages?.[page]?.links?.[index];
        if (link && !setupRequired) sessions.send("Read this linked page and summarize it.", undefined, link.url);
      }
      return;
    }
    if (event.actionId === "chat.preview") {
      const message = sessions.current.messages.find(m => m.id === event.itemId);
      sessions.current.textPreview = message && typeof event.payload === "number"
        ? contextOf(message)?.textFiles?.[event.payload] : undefined;
      return;
    }
    if (event.actionId === "copy") {
      const message = sessions.current.messages.find((m) => m.id === event.itemId);
      if (!message || message.role === "system") return;
      await ctx.copyText(textOf(message));
      await ctx.showToast(message.role === "user" ? "Prompt copied" : "Response copied");
    } else {
      await sessions.action(event.actionId, event.itemId, event.confirmed, event.payload);
    }
  },
});

definePlugin({ commands: { chat } });
