import { t, label as uiLabel } from "./i18n.ts";
import { Notice, PluginLoading, useToast } from "./ui/feedback";
import { useWidgetActions } from "./widgets/useWidgetActions";
import { isLiveRow, useLiveSearch } from "./plugins/liveSearch";
import { flushSync } from "react-dom";
import { resultName, ResultTitle, ResultIcon } from "./Result";
import { useLauncherLock } from "./useLauncherLock";
import { useLauncherSize } from "./useLauncherSize";
import { previewShortcut, runBoundAction } from "./shortcuts";
import { canPreview, launcherActions, rowId } from "./launcherActions";
import { createLauncherReset, oneShotArgument, PendingOpen } from "./launcherActivation";
import { AskAIButton, askShortcut } from "./ai/AskAIButton";
import { AI_CHAT_ID } from "./ai/access";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "./useLauncherFocus";
import { FilePreview } from "./FilePreview";
import { displayParent, displayPath } from "./displayPath";
import { ActionPanel } from "./ActionPanel";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Pin, ArrowDown, ArrowUp, CircleAlert, CornerDownLeft, FolderPlus, LoaderCircle, X,
} from "lucide-react";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  commands, WEB_COMMAND_ID,
  type CommandRow,
  type Favorites,
  type FileCategory,
  type ItemAction,
  type LauncherItem as Row,
  type LauncherResponse,
  type Preferences,
  type SearchItem,
  type SearchScope,
} from "./bindings";
import { defaultLauncherShortcuts, errorMessage, formatShortcut, formatShortcutParts, isEmptyBackspace, mac, matchesShortcut } from "./preferences-client";
import type { ActivePluginTarget } from "./plugins/usePluginSession";
import { initialIndexStatus } from "./search-client";

const Tutorial = lazy(() => import("./Tutorial"));
const PluginView = lazy(() => import("./plugins/PluginView"));

const native = isTauri();
const scopeLabels: Record<SearchScope, string> = {
  get all() { return t("All"); },
  get apps() { return t("Apps"); },
  get files() { return t("Files"); },
  get images() { return t("Images"); },
  get audio() { return t("Audio"); },
  get videos() { return t("Videos"); },
};

const categoryShortLabels: Record<FileCategory, string> = {
  get app() { return t("App"); },
  get folder() { return t("Folder"); },
  get document() { return t("Document"); },
  get text() { return t("Text"); },
  get image() { return t("Image"); },
  get audio() { return t("Audio"); },
  get video() { return t("Video"); },
  get archive() { return t("Archive"); },
  get other() { return t("File"); },
};
let querySequence = Number(sessionStorage.getItem("beam.searchSequence")) || 0;

type Search = { term: string; scope: SearchScope };

function isWebSearchItem(item?: Row) {
  return item && "kind" in item && item.kind === "web";
}

export function App({
  settings,
  preferencesReady,
  onPreferencesChange,
}: {
  settings?: Preferences;
  preferencesReady: boolean;
  onPreferencesChange: (settings: Preferences) => void;
}) {
  const launcherShortcuts = settings?.launcher_shortcuts ?? defaultLauncherShortcuts;
  const [preview, setPreview] = useState<SearchItem>();
  const [favorites, setFavorites] = useState<Favorites>();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [index, setIndex] = useState(initialIndexStatus);
  const [revision, setRevision] = useState(0);
  const [iconRevision, setIconRevision] = useState(0);
  const [response, setResponse] = useState<{ search: Search; result: LauncherResponse }>();
  const [prompt, setPrompt] = useState<{ row: CommandRow; label: string; action: string }>();
  const [argument, setArgument] = useState("");
  const [selection, setSelection] = useState<string | null>(null);
  const [actionRowId, setActionRowId] = useState<string | null>(null);
  const [sideChat, setSideChat] = useState(false);
  const [viewStack, setViewStack] = useState<ActivePluginTarget[]>([]);
  const [pluginRevisions, setPluginRevisions] = useState<Record<string,number>>({});
  const [hidden, setHidden] = useState(false);
  const [summonTick, setSummonTick] = useState(0);
  const [webStuck, setWebStuck] = useState(false);
  const { feedback, showToast, clearToast } = useToast(1600);
  const [error, setError] = useState("");

  const launcher = useRef<HTMLElement>(null);
  const resultsListRef = useRef<HTMLUListElement>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const actionPending = useRef(false);
  const guardHandoff = useRef<((open: () => void) => void) | null>(null);
  const [pendingOpen] = useState(() => new PendingOpen<Search>());
  const readySignaled = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const showTutorial = settings?.tutorial_completed === false;
  // Keep progress when a preview or plugin temporarily replaces search.
  const [tutorialStep, setTutorialStep] = useState(1);
  const activePlugin = viewStack[viewStack.length - 1];
  const windowLock = useLauncherLock(activePlugin?.pluginId, native, setError);

  const activeScope = index.available_scopes.includes(scope) ? scope : "all";

  useEffect(() => {
    if (activeScope !== scope) {
      setScope("all");
    }
  }, [activeScope, scope]);

  const searchTerm = query.trim();
  const hasQuery = searchTerm.length > 0;
  // Returning to a previous query still needs a fresh result (A → B → A).
  const search = useMemo(() => ({ term: searchTerm, scope: activeScope }), [searchTerm, activeScope]);
  useEffect(() => {
    if (!native) return;
    let active = true;
    void commands.favorites().then(data => { if (active) setFavorites(data); })
      .catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [revision]);
  const favoriteIds = useMemo(() => new Set(favorites?.ids), [favorites]);
  const results = hasQuery ? response?.result : favorites?.results;
  const { rows, pending: livePending } = useLiveSearch(native && !hidden && !activePlugin && !showTutorial, pluginRevisions, search, results?.rows ?? []);
  const showResults = hasQuery || rows.length > 0;
  const webItem = results?.web;
  const orderedItems = rows.map(row => row.item);
  if (webItem) orderedItems.push(webItem);

  const selectedPosition = Math.max(0, orderedItems.findIndex((item) => rowId(item) === selection));
  const selected = orderedItems[selectedPosition];
  const actionItem = actionRowId === null ? undefined : orderedItems.find((item) => rowId(item) === actionRowId);
  const awaitingResults = native && hasQuery && response?.search !== search;
  const selectedId = selected && rowId(selected);
  const openLabel = selected && "actions" in selected ? selected.actions[0]?.label : t("Open");

  // Search clears on hide even while a plugin is still available for a quick return.
  const clearSearch = useCallback(() => {
    pendingOpen.cancel();
    clearToast();
    setQuery("");
    setScope("all");
    setResponse(undefined);
    setSelection(null);
    setActionRowId(null);
    setPrompt(undefined);
    setArgument("");
    setPreview(undefined);
    setError("");
  }, [pendingOpen, clearToast]);

  useEffect(() => {
    if (!native) return;

    let active = true;
    let statusRequest = 0;
    const reset = createLauncherReset(() => {
      // Unmount the old session and its draft guard before handling a new destination.
      flushSync(() => {
        clearSearch();
        setViewStack([]);
      });
    });

    function reportError(reason: unknown) {
      if (active) setError(errorMessage(reason));
    }

    function update() {
      const request = ++statusRequest;
      commands.indexStatus().then((status) => {
        if (!active || request !== statusRequest) return;
        setIndex(status);
        setRevision((value) => value + 1);
      }).catch(reportError);
    }

    const onPluginOpen = listen<ActivePluginTarget & { reminderId?: number }>("beam://plugin-open", ({ payload }) => {
      if (!active) return;
      // A targeted open can arrive before the corresponding summon event.
      reset.show();
      pendingOpen.cancel();
      const open = () => {
        clearSearch();
        // A cancelled draft handoff keeps the reminder available.
        if (payload.reminderId) void commands.reminderAction(payload.reminderId, "ack").catch(reportError);
        // Back must not remount Beam AI with a submitted question.
        setViewStack(stack => [...stack.filter(target => target.pluginId !== AI_CHAT_ID), payload]);
      };
      if (guardHandoff.current) guardHandoff.current(open);
      else open();
    }).catch(reportError);
    const onPlugins = listen<import("./bindings").PluginNotification>("beam://plugins-changed", ({ payload }) => {
      if (!active) return;
      setRevision(value => value + 1);
      if (payload.kind === "removed" || payload.kind === "disabled") {
        setViewStack(stack => stack.filter(target => target.pluginId !== payload.id));
      }
      setPluginRevisions(current => ({ ...current, [payload.id]: payload.revision }));
    }).catch(reportError);
    const onIndex = listen("launcher://index-updated", update).then((stop) => {
      if (active) update();
      return stop;
    }).catch(reportError);
    const onHide = listen("launcher://hidden", () => {
      if (!active) return;
      reset.hide();
      // A rapid hide/summon pair must still unmount private inputs.
      flushSync(() => {
        clearSearch();
        setHidden(true);
      });
    }).catch(reportError);
    const onSummon = listen("launcher://summoned", () => {
      if (!active) return;
      reset.show();
      setHidden(false);
      setIconRevision((value) => value + 1);
      setSummonTick((value) => value + 1);
      update();
    }).catch(reportError);
    const cancelOpen = () => pendingOpen.cancel();
    window.addEventListener("blur", cancelOpen);
    return () => {
      window.removeEventListener("blur", cancelOpen);
      active = false;
      reset.cancel();
      void onPluginOpen.then((stop) => stop?.(), reportError);
      void onPlugins.then((stop) => stop?.(), reportError);
      void onIndex.then((stop) => stop?.(), reportError);
      void onHide.then((stop) => stop?.(), reportError);
      void onSummon.then((stop) => stop?.(), reportError);
    };
  }, [pendingOpen, clearSearch]);

  useLauncherSize(launcher, native, sideChat, setError);

  useEffect(() => {
    if (!native || !search.term) return;

    let active = true;
    const id = ++querySequence;
    sessionStorage.setItem("beam.searchSequence", String(id));

    commands.searchQuery(search.term, search.scope, id).then((result) => {
      if (active && result.query_id === id) {
        setResponse({ search, result });
      }
    }).catch((reason: unknown) => {
      if (active) {
        setResponse({ search, result: { query_id: id, rows: [], web: null } });
        setSelection(null);
        setError(errorMessage(reason));
      }
    });

    return () => { active = false; };
  }, [search, revision]);

  const surface = activePlugin ? "plugin" : preview ? "preview" : actionItem ? "actions" : prompt ? "prompt" : "search";
  const previousFocus = useRef({ surface, summonTick, showTutorial });
  useLayoutEffect(() => {
    const before = previousFocus.current;
    previousFocus.current = { surface, summonTick, showTutorial };
    if (surface !== "search") pendingOpen.cancel();
    if (surface !== "search" && surface !== "prompt") return;
    const field = input.current;
    field?.focus({ preventScroll: true });
    if (before.surface === "plugin" || before.summonTick !== summonTick || (before.showTutorial && !showTutorial)) {
      field?.select();
    }
  }, [surface, summonTick, showTutorial, pendingOpen]);

  useFocusRecovery(surface === "search" || surface === "prompt", () => input.current, handleKey);

  useEffect(() => {
    if (!native || !preferencesReady || readySignaled.current) return;
    readySignaled.current = true;
    const initialHeight = Math.ceil(launcher.current?.getBoundingClientRect().height ?? 0);
    void (async () => {
      if (initialHeight > 0) {
        await commands.resizeLauncher(initialHeight, false, null).catch(() => {});
      }
      await commands.launcherReady();
    })();
  }, [preferencesReady]);

  useEffect(() => {
    if (!selected || isWebSearchItem(selected)) return;
    document.getElementById("beam-option-" + selectedPosition)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, selectedPosition, surface]);

  function syncWebSticky() {
    const list = resultsListRef.current;
    if (!list) {
      setWebStuck(false);
      return;
    }
    const stuck = list.scrollHeight - list.scrollTop - list.clientHeight > 2;
    setWebStuck(stuck);
  }

  useLayoutEffect(() => {
    syncWebSticky();
  }, [orderedItems.length, search, actionItem]);

  useEffect(() => {
    if (actionRowId !== null && !actionItem) setActionRowId(null);
  }, [actionRowId, actionItem]);

  function changeQuery(value: string) {
    pendingOpen.cancel();
    setQuery(value);
    const trimmed = value.trim();
    if (trimmed === searchTerm) return;
    if (showTutorial && tutorialStep === 1 && !searchTerm && trimmed) setTutorialStep(2);
    setSelection(null);
    if (!trimmed) setResponse(undefined);
    setActionRowId(null);
    setError("");
  }

  function popPluginView() {
    setViewStack((stack) => stack.slice(0, -1));
    setActionRowId(null);
    setError("");
  }

  function changeScope(value: SearchScope) {
    pendingOpen.cancel();
    setScope(value);
    setSelection(null);
    setActionRowId(null);
    setError("");
    input.current?.focus();
  }

  function openBeamAI() {
    if (!native || prompt || actionPending.current) return;
    clearSearch();
    setViewStack([{
      pluginId: AI_CHAT_ID, commandId: "chat", title: "Beam AI", icon: "message-circle",
      argument: null, initialPrompt: searchTerm || undefined,
    }]);
  }

  function openFolders() {
    pendingOpen.cancel();
    setError("");
    setActionRowId(null);
    if (native) {
      void commands.openPreferences("indexing").then(clearSearch).catch((reason: unknown) => setError(errorMessage(reason)));
    }
  }

  function openMenu() {
    if (!selected || awaitingResults) return;
    setActionRowId(rowId(selected));
  }

  function closeMenu() {
    setActionRowId(null);
    input.current?.focus();
  }

  function clickResult(item: Row) {
    if (awaitingResults || actionPending.current) return;
    const id = rowId(item);
    const open = pendingOpen.click(search, id);
    setSelection(id);
    closeMenu();
    if (open) void execute("open", item);
  }

  async function runCommand(row: CommandRow | { id: string; version: number }, action: string, value?: string) {
    if (actionPending.current) return;
    const stillCurrent = pendingOpen.beginCommand();
    actionPending.current = true;
    closeMenu();
    setError("");
    try {
      const outcome = isLiveRow(row) ? await row.provider.run(row, searchTerm, value) : await commands.runCommand({
        id: row.id, version: row.version, registration: "registration" in row ? row.registration : null, action,
        query: searchTerm || ("name" in row ? row.name : ""), scope: hasQuery ? activeScope : "all", argument: value,
      });
      if ((outcome.kind === "prompt" || outcome.kind === "open_view") && !stillCurrent()) return;
      if (outcome.kind === "prompt" && "kind" in row) {
        if (input.current?.value.trim() !== searchTerm) return;
        setArgument("");
        setPrompt({ row, label: outcome.value, action });
      } else if (outcome.kind === "copied") {
        if (outcome.value.hide) await commands.hideWindow();
        else showToast(t("Copied"));
      } else if (outcome.kind === "open_view") {
        const beamAI = outcome.value.plugin_id === AI_CHAT_ID;
        clearSearch();
        setViewStack((stack) => [
          ...stack,
          {
            pluginId: outcome.value.plugin_id,
            commandId: outcome.value.command_id,
            title: outcome.value.title,
            icon: outcome.value.icon,
            argument: beamAI ? oneShotArgument(outcome.value.argument) : outcome.value.argument,
          },
        ]);
      } else if (outcome.kind === "done") {
        clearSearch();
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      actionPending.current = false;
    }
  }

  function searchWeb() {
    return runCommand({ id: WEB_COMMAND_ID, version: 0 }, "run");
  }

  async function execute(action: ItemAction, item = selected) {
    if (!item || actionPending.current || awaitingResults) return;
    if ("actions" in item) {
      if (action === "open" && item.actions.length) await runCommand(item, item.actions[0].id);
      return;
    }
    actionPending.current = true;
    closeMenu();
    setError("");
    try {
      await commands.executeAction(item.path, action, searchTerm);
      clearSearch();
      setRevision((value) => value + 1);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      actionPending.current = false;
    }
  }

  async function copyText(text: string, label: string) {
    closeMenu();
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  function openSelection() {
    if (actionPending.current || surface !== "search") return;
    if (awaitingResults || (livePending && !selection)) {
      pendingOpen.queue(search, selection);
      return;
    }
    pendingOpen.cancel();
    void execute("open");
  }

  useLayoutEffect(() => {
    if (surface !== "search" || awaitingResults || (livePending && !selection)) return;
    if (pendingOpen.take(search, selectedId)) void execute("open");
  }, [surface, awaitingResults, livePending, selection, search, selectedId, pendingOpen]);

  function backToSearch() {
    setPreview(undefined);
  }

  async function toggleFavorite(item: Row) {
    closeMenu();
    const id = rowId(item);
    const pinned = !favoriteIds.has(id);
    try {
      await commands.setFavorite(id, pinned);
      setRevision(value => value + 1);
      showToast(pinned ? t("Pinned to Favorites") : t("Unpinned"));
    } catch (reason) { setError(errorMessage(reason)); }
  }

  const actionPlugin = actionItem && "plugin" in actionItem && actionItem.plugin !== "core" ? actionItem : undefined;
  const widgetActions = useWidgetActions(actionPlugin?.plugin, actionPlugin?.version, showToast);
  function previewItem(item: SearchItem) {
    closeMenu();
    setPreview(item);
  }

  const allActions = launcherActions({
    item: awaitingResults ? undefined : actionItem ?? selected,
    query: searchTerm, shortcuts: launcherShortcuts, favorites: favoriteIds, widgets: widgetActions,
    open: execute, run: runCommand, preview: previewItem, pin: toggleFavorite, copy: copyText,
    web: searchWeb, scope: openFolders,
    configure(plugin) {
      closeMenu();
      void commands.openPreferences({ plugin }).then(clearSearch)
        .catch(reason => setError(errorMessage(reason)));
    },
  });

  function handleKey(event: LauncherKey) {
    if (ignoreKey(event) || activePlugin || preview) return;
    const inSearch = document.activeElement === input.current;

    if (prompt) {
      if (event.key === "Escape" || isEmptyBackspace(event, argument)) {
        event.preventDefault();
        pendingOpen.cancel();
        setError("");
        setPrompt(undefined);
      } else if (inSearch && event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) void runCommand(prompt.row, prompt.action, argument);
      }
      return;
    }

    if (matchesShortcut(event, launcherShortcuts.actions) && selected) {
      event.preventDefault();
      if (event.repeat) return;
      if (actionItem) closeMenu();
      else openMenu();
      return;
    }

    if (!actionItem && (inSearch || !matchesShortcut(event, previewShortcut)) && runBoundAction(event, allActions)) return;
    if (!actionItem && inSearch && !awaitingResults && selected && "path" in selected &&
        selected.category === "video" && matchesShortcut(event, previewShortcut)) {
      event.preventDefault();
      if (!event.repeat) showToast(t("Press Enter to open this video in your default player."));
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      if (event.repeat) return;
      pendingOpen.cancel();
      if (actionRowId !== null) closeMenu();
      else if (query) {
        changeQuery("");
        input.current?.focus();
      } else if (native) void commands.hideWindow().catch((reason: unknown) => setError(errorMessage(reason)));
      return;
    }

    if (actionItem || !inSearch) return;

    if (native && ((!showTutorial && matchesShortcut(event, "Tab")) || matchesShortcut(event, askShortcut))) {
      event.preventDefault();
      if (!event.repeat) openBeamAI();
      return;
    }

    if (event.key === " " && selection && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
        && !awaitingResults && canPreview(selected)) {
      event.preventDefault();
      if (!event.repeat) previewItem(selected);
      return;
    }
    const nav = event.key === "ArrowDown" || (event.ctrlKey && event.key === "n") ? 1
      : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p") ? -1
      : 0;
    if (nav && orderedItems.length) {
      event.preventDefault();
      const next = (selectedPosition + nav + orderedItems.length) % orderedItems.length;
      pendingOpen.cancel();
      setSelection(rowId(orderedItems[next]));
    } else if (matchesShortcut(event, "Enter")) {
      event.preventDefault();
      if (!event.repeat) openSelection();
    }
  }

  const resultsPending = native && (index.indexing || awaitingResults);
  const localCount = rows.length;
  const noResultsTitle = index.indexing ? t("Indexing…")
    : awaitingResults ? t("Searching…")
    : activeScope !== "all" && activeScope !== "apps" && index.roots.length === 0 ? t("Add a folder to search files")
    : t("No local results");
  const showAddFolder = native && !resultsPending && index.roots.length === 0;
  const displayError = error || index.error;
  const notice = displayError && <Notice>{displayError}</Notice>;
  let optionCursor = 0;

  return (
    <main ref={launcher} className="launcher" onKeyDown={handleKey} onContextMenu={(event) => event.preventDefault()}>
      <div className={"launcher-shell" + (showTutorial && !activePlugin ? " has-tutorial" : "")}>
        {activePlugin ? (
          <Suspense fallback={<PluginLoading title={activePlugin.title} />}>
            <PluginView
              key={activePlugin.pluginId + "/" + activePlugin.commandId + ":" + viewStack.length}
              guardHandoff={guardHandoff}
              onSideChat={setSideChat}
              target={activePlugin}
              revision={pluginRevisions[activePlugin.pluginId] ?? 0}
              summonTick={summonTick}
              launcherShortcuts={launcherShortcuts}
              onPop={popPluginView}
              windowLock={windowLock}
              hidden={hidden}
              onTransferred={() => setViewStack([])}
            />
          </Suspense>
        ) : preview ? (
          <FilePreview file={preview} back={backToSearch} open={() => void execute("open", preview)} />
        ) : (
          <>
        <div className="search-field">
          <span className="search-logo" aria-hidden="true">
            <span className="search-logo-glyph" />
          </span>
          {prompt && <span className="argument-title">{prompt.row.name}</span>}
          <input ref={input} type="text" role="combobox"
            autoComplete="off" spellCheck={false} maxLength={256}
            aria-label={prompt?.label ?? t("Search apps, files, folders, and commands")}
            aria-autocomplete="list" aria-expanded={showResults && !prompt}
            aria-controls={showResults && !prompt ? "beam-results" : undefined}
            aria-activedescendant={selected && !prompt ? "beam-option-" + selectedPosition : undefined}
            placeholder={prompt?.label ?? t("Search Beam…")}
            value={prompt ? argument : query}
            onBlur={() => pendingOpen.cancel()}
            onChange={(event) => {
              if (prompt) {
                pendingOpen.cancel();
                setArgument(event.target.value);
              } else changeQuery(event.target.value);
            }} />
          {prompt ? (
            <button className="open-button" disabled={!argument.trim()} onClick={() => void runCommand(prompt.row, prompt.action, argument)}>
              {t("Open")} <CornerDownLeft size={12} />
            </button>
          ) : query ? (
            <button className="icon-button" aria-label={t("Clear search")} onClick={() => { changeQuery(""); input.current?.focus(); }}>
              <X size={16} />
            </button>
          ) : null}
          {!hasQuery && !prompt && feedback}
          {!hasQuery && displayError && (
            <span className="compact-error" role="alert" title={displayError} aria-label={displayError}>
              <CircleAlert size={16} aria-hidden="true" />
            </span>
          )}
          {!prompt && <AskAIButton tabShortcut={!showTutorial} disabled={!native} onClick={openBeamAI} />}
        </div>

        {showTutorial && (
          <Suspense fallback={<div className="tutorial-tip" aria-hidden="true" />}>
            <Tutorial
              settings={settings}
              folderCount={index.roots.length}
              step={tutorialStep}
              onStep={setTutorialStep}
              onChange={onPreferencesChange}
            />
          </Suspense>
        )}
        {prompt && notice}
        {showResults && !prompt && (
          <section className={"launcher-body" + (actionItem ? " has-actions" : "")}>
                {hasQuery && <div className="subbar">
                  <div className="scopes" role="group" aria-label={t("Search scope")}>
                    {index.available_scopes.map((option) => (
                      <button key={option} aria-pressed={activeScope === option}
                        onClick={() => changeScope(option)}>{scopeLabels[option]}</button>
                    ))}
                  </div>
                  {index.indexing && <span className="index-status" role="status"><LoaderCircle size={13} className="spin" /> {t("Indexing")}</span>}
                  {!index.indexing && feedback}
                </div>}

                <ul
                  id="beam-results"
                  ref={resultsListRef}
                  className="results"
                  role="listbox"
                  aria-label={t("Search results")}
                  aria-busy={awaitingResults}
                  onScroll={syncWebSticky}
                >
                  {rows.map(({ item, heading }) => {
                    const position = optionCursor++;
                    const path = "path" in item && item.category !== "app" ? displayPath(item.path) : undefined;
                    const name = resultName(item);
                    const source = "kind" in item && item.kind === "command" && item.group !== name
                      && (!item.plugin_match || item.alias_hint) ? item.group : undefined;
                    const kindLabel = "path" in item ? categoryShortLabels[item.category]
                      : item.kind === "instant" ? item.group
                      : item.plugin_match === "entry" ? t("Plugin")
                      : item.alias_hint || (item.plugin_match === "command" ? item.group : t("Command"));
                    return (
                      <Fragment key={rowId(item)}>
                        {heading && (
                          <li role="presentation" aria-hidden="true" className="result-group-label">{uiLabel(heading)}</li>
                        )}
                        <li id={"beam-option-" + position} role="option"
                          aria-selected={selectedPosition === position} className="result" title={path}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => clickResult(item)}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            if (awaitingResults) return;
                            setSelection(rowId(item));
                            setActionRowId(rowId(item));
                          }}>
                          <ResultIcon item={item} revision={iconRevision} />
                          <span className={path ? "item-text item-with-path" : "item-text"}>
                            <strong title={path ?? name}><ResultTitle name={name}
                              term={hasQuery && !awaitingResults && !("kind" in item && item.kind === "instant") ? searchTerm : ""}/></strong>
                            {source && <span className="item-source" title={source}>{source}</span>}
                            {path && <span><bdi dir="ltr">{displayParent(path)}</bdi></span>}
                            {"subtitle" in item && item.subtitle && <span title={item.subtitle}>{item.subtitle}</span>}
                          </span>
                          <span className="item-kind" title={kindLabel}>
                            {favoriteIds.has(rowId(item)) && <Pin size={12} className="favorite-mark" aria-label={t("Pinned")} />}
                            {kindLabel}
                            {selectedPosition === position && !awaitingResults &&
                              <span className="web-result-shortcut" aria-hidden="true">
                                {canPreview(item) && <kbd>{selection ? "Space" : "⇧ Space"}</kbd>}
                                <kbd><CornerDownLeft size={11}/></kbd>
                              </span>}
                          </span>
                        </li>
                      </Fragment>
                    );
                  })}
                  {localCount === 0 && (resultsPending || showAddFolder) && (
                    <li role="presentation" className={resultsPending ? "empty-state delayed-loading" : "empty-state"}>
                      {resultsPending && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
                      <p role="status">{noResultsTitle}</p>
                      {showAddFolder && (
                        <button className="text-button" onClick={openFolders}><FolderPlus size={15} /> {t("Add a folder")}</button>
                      )}
                    </li>
                  )}
                  {webItem && (() => {
                    const position = optionCursor++;
                    const webParts = formatShortcutParts(launcherShortcuts.search_web);
                    const webShortcut = webParts.map((part, idx) => (
                      <Fragment key={`${part}-${idx}`}>
                        {!mac && idx > 0 && <span aria-hidden="true">+</span>}
                        <kbd>{part}</kbd>
                      </Fragment>
                    ));
                    return (
                      <li
                        key={webItem.id}
                        id={"beam-option-" + position}
                        role="option"
                        aria-selected={selectedPosition === position}
                        className={"result result-web-sticky" + (webStuck ? " is-stuck" : "")}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => clickResult(webItem)}
                      >
                        <ResultIcon item={webItem} revision={iconRevision} />
                        <span className="item-text">
                          <strong title={webItem.name}>{webItem.name}</strong>
                          <span title={webItem.subtitle}>{webItem.subtitle}</span>
                        </span>
                        {selectedPosition === position && <span className="web-result-shortcut" aria-hidden="true">{webShortcut}</span>}
                      </li>
                    );
                  })()}
                </ul>

                {notice}
                <footer className="footer">
                  <div className="navigation-hint">
                    <kbd><ArrowUp size={11} /></kbd>
                    <kbd><ArrowDown size={11} /></kbd>
                    <span>{t("Navigate")}</span>
                    {canPreview(selected) && <button onClick={() => previewItem(selected)} disabled={awaitingResults}><kbd>{selection ? "Space" : "⇧ Space"}</kbd> {t("Preview")}</button>}
                  </div>
                  <div className="footer-actions">
                    <button className="open-button" disabled={!selected || awaitingResults || !openLabel} onClick={openSelection}>
                      {openLabel ?? t("Unavailable")} <kbd><CornerDownLeft size={12} /></kbd>
                    </button>
                    <span className="footer-divider" aria-hidden="true" />
                    <button
                      ref={actionsTriggerRef}
                      type="button"
                      className={"actions-trigger" + (actionItem ? " is-open" : "")}
                      disabled={!selected}
                      aria-haspopup="menu"
                      aria-expanded={Boolean(actionItem)}
                      aria-keyshortcuts={launcherShortcuts.actions}
                      onClick={() => { if (actionItem) closeMenu(); else openMenu(); }}
                    >
                      {t("Actions")} <kbd>{formatShortcut(launcherShortcuts.actions)}</kbd>
                    </button>
                  </div>
                </footer>

                {actionItem && (
                  <ActionPanel
                    title={resultName(actionItem)}
                    actions={allActions}
                    actionsShortcut={launcherShortcuts.actions}
                    triggerRef={actionsTriggerRef}
                    onClose={closeMenu}
                  />
                )}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
