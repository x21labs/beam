import { t } from "../i18n.ts";
import { listen } from "@tauri-apps/api/event";
import { AI_CHAT_ID } from "../ai/access";
import type { PluginView } from "@beam/plugin-sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LaunchArgument } from "../launcherActivation";
import type { SideContext, ToolRun } from "../ai/broker";
import type { PluginBundle } from "../bindings";
import { PluginSession, type PluginSessionCallbacks, type TabMount } from "./runtime";

export interface ActivePluginTarget {
  pluginId: string;
  commandId: string;
  title: string;
  icon: string;
  argument: LaunchArgument;
  /** Editable launcher text. Unlike a Beam AI command argument, this is never sent on mount. */
  initialPrompt?: string;
  sideContext?: (chatId: string) => SideContext;
}

export function usePluginSession(
  target: ActivePluginTarget, revision: number, onPop: () => void, onToast: (message: string) => void,
  tab?: TabMount, onLock?: () => void, hidden = false, onDataChange?: PluginSessionCallbacks["onDataChange"],
) {
  const { pluginId, commandId, argument, sideContext } = target;
  const sessionRef = useRef<PluginSession | null>(null);
  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;

  const [runs, setRuns] = useState(() => new Map<string, ToolRun>());
  const [view, setView] = useState<PluginView | null>(null);
  const [bundle, setBundle] = useState<PluginBundle | null>(null);
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const [acknowledgedEvent, setAcknowledgedEvent] = useState(0);

  useEffect(() => {
    setView(null);
    setError("");
    setBundle(null);
    setAcknowledgedEvent(0);
    const session = new PluginSession(pluginId, commandId, argument, {
      onLoading() {
        setStopped(false);
        setView(null);
        setError("");
        setAcknowledgedEvent(0);
        setGeneration((value) => value + 1);
      },
      onLoaded: setBundle,
      onDataChange,
      onToolRun(chatId, run) {
        setRuns(previous => {
          const next = new Map(previous);
          if (run) next.set(chatId, run);
          else next.delete(chatId);
          return next;
        });
      },
      onRender(nextView, eventId) {
        if (eventId !== undefined) setAcknowledgedEvent(eventId);
        setView(nextView);
        setError("");
      },
      onError(message, fatal, eventId) {
        if (eventId !== undefined) setAcknowledgedEvent(eventId);
        setError(message);
        if (fatal && tab) {
          setStopped(true);
        } else if (fatal) {
          setView(null);
          setGeneration((value) => value + 1);
        }
      },
      onToast,
      onPop: () => onPopRef.current(),
    }, tab, sideContext);
    sessionRef.current = session;
    const listeners = pluginId === AI_CHAT_ID ? ["beam://agent-settings", "beam://plugins-changed"].map(event =>
      listen(event, () => {
        session.discardUndo();
        setRuns(previous => new Map(previous));
      })) : [];
    listeners.push(listen<string>("beam://draft-error", ({ payload }) => {
      if (payload === pluginId) onToast(t("Recovery copy failed. Save your work before closing."));
    }));
    if (pluginId === AI_CHAT_ID) {
      listeners.push(listen<{ scope: string; ids: string[] }>("beam://chat-history", ({ payload }) => {
        session.dispatch({ type: "action", actionId: "history.sync", itemId: payload.scope, payload: payload.ids });
      }));
    }
    return () => {
      for (const stop of listeners) void stop.then(off => off(), () => {});
      if (sideContext || (pluginId === AI_CHAT_ID && !tab)) void session.finishChat();
      else session.terminate();
      sessionRef.current = null;
    };
  }, [pluginId, commandId, argument, onToast, tab, sideContext, onDataChange]);

  useEffect(() => {
    void sessionRef.current?.refresh();
  }, [pluginId, commandId, argument, revision, onToast, sideContext, tab, onDataChange]);

  // A suspended WebView can miss notifications. Reconcile silently on resume
  // without treating an unchanged snapshot as an AI edit in the UI.
  useEffect(() => {
    if (!bundle?.tools && !bundle?.has_widgets) return;
    const resume = () => {
      if (!document.hidden) sessionRef.current?.dispatch({ type: "agent_data_change", documents: {} });
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [bundle?.tools, bundle?.has_widgets]);

  // Private views lock immediately on hide, before the launcher's session timeout.
  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (!session || tab || !view?.sensitiveSession) return;
    const idleMs = 5 * 60_000;
    let deadline = Date.now() + idleMs;
    let ended = false;
    let timer: number;
    function end() {
      if (ended || sessionRef.current !== session) return;
      ended = true;
      session?.terminate();
      setView(null);
      if (onLock) onLock();
      else onPopRef.current();
    }
    if (hidden) return end();
    function check() {
      if (Date.now() >= deadline) end();
      else timer = window.setTimeout(check, deadline - Date.now());
    }
    function activity(event: Event) {
      if (Date.now() >= deadline) {
        event.stopImmediatePropagation();
        event.preventDefault();
        end();
      } else {
        deadline = Date.now() + idleMs;
      }
    }
    const events = ["keydown", "pointerdown", "wheel", "input"];
    for (const event of events) window.addEventListener(event, activity, true);
    // Background timers can be delayed. Refocusing alone isn't activity.
    function onFocus() {
      if (Date.now() >= deadline) end();
    }
    window.addEventListener("focus", onFocus);
    check();
    return () => {
      ended = true;
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, activity, true);
      window.removeEventListener("focus", onFocus);
    };
  }, [view?.sensitiveSession, tab, generation, onLock, hidden]);

  const toolRun = view?.kind === "chat" && view.stopAction
    ? runs.get(view.sessions?.activeId ?? view.navigationKey ?? "") : undefined;
  return { sessionRef, view, bundle, stopped, error, setError, generation, acknowledgedEvent, toolRun };
}
