import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDown, ArrowUp, ArrowUpRight, Check, CircleAlert, Copy,
  CornerDownLeft, FileText, FolderOpen, FolderPlus, Globe,
  LoaderCircle, Settings, SlidersHorizontal, Terminal, X,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  commands,
  type FileCategory,
  type ItemAction,
  type LauncherShortcuts,
  type Preferences,
  type SearchItem,
  type SearchScope,
} from "./bindings";
import { errorMessage, formatShortcut, formatShortcutParts, mac, matchesShortcut } from "./preferences-client";
import { initialIndexStatus } from "./search-client";
import { Tutorial } from "./Tutorial";

const native = isTauri();
const scopeLabels: Record<SearchScope, string> = {
  all: "All",
  apps: "Apps",
  files: "Files",
  images: "Images",
  audio: "Audio",
  videos: "Videos",
};

const categoryLabels: Record<FileCategory, string> = {
  app: "Applications",
  folder: "Folders",
  document: "Documents",
  text: "Text & Code",
  image: "Images",
  audio: "Audio",
  video: "Videos",
  archive: "Archives",
  other: "Other Files",
};
const categoryShortLabels: Record<FileCategory, string> = {
  app: "App",
  folder: "Folder",
  document: "Document",
  text: "Text",
  image: "Image",
  audio: "Audio",
  video: "Video",
  archive: "Archive",
  other: "File",
};
const emptyItems: SearchItem[] = [];
const WEB_SEARCH_PATH = "beam:web-search";
const PREFERENCES_PATH = "beam:command:preferences";
const revealLabel = mac ? "Reveal in Finder" : "Reveal in File Explorer";
let querySequence = Number(sessionStorage.getItem("beam.searchSequence")) || 0;

const preferencesItem: SearchItem = {
  path: PREFERENCES_PATH,
  name: "Beam Settings",
  category: "app",
};
const preferencesSubtitle = "Open Beam settings, hotkeys, appearance, and search scope";
const preferencesSearchTerms = [
  preferencesItem.name.toLowerCase(), "preferences", "settings", "options", "config", "configuration",
  preferencesSubtitle.toLowerCase(),
];
const preferencesSearchText = preferencesSearchTerms.join(" ");

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (needle[i] === haystack[j]) i++;
  }
  return i === needle.length;
}

function matchPreferences(query: string, scope: SearchScope): SearchItem[] {
  if (scope !== "all" && scope !== "apps") return emptyItems;
  const normalized = query.trim().toLowerCase();
  if (!normalized) return emptyItems;
  const matches = normalized.split(/\s+/).every((token) =>
    preferencesSearchTerms.some((term) => term.includes(token))
    || (token.length >= 3 && isSubsequence(token, preferencesSearchText)),
  );
  return matches ? [preferencesItem] : emptyItems;
}

function looksLikeUrl(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (trimmed.includes("://")) return false;
  const host = trimmed.split(/[/?#]/)[0]?.split("@").pop()?.replace(/:\d+$/, "") ?? "";
  if (/^localhost$/i.test(host)) return true;
  const parts = host.split(".");
  const tld = parts.at(-1) ?? "";
  return parts.length >= 2 && tld.length >= 2 && /^[a-z]+$/i.test(tld)
    && /^[a-z0-9.-]+$/i.test(host);
}

function webSearchItem(query: string): SearchItem {
  return {
    name: looksLikeUrl(query) ? `Open “${query}”` : `Search Web for “${query}”`,
    path: WEB_SEARCH_PATH,
    category: "other",
  };
}

function isWebSearchItem(item: SearchItem | undefined): boolean {
  return item?.path === WEB_SEARCH_PATH;
}

function canOpenInTerminal(item: SearchItem): boolean {
  return item.category !== "app" && item.path !== PREFERENCES_PATH && !isWebSearchItem(item);
}

interface ResultGroup {
  key: string;
  label: string;
  items: SearchItem[];
}

interface LauncherAction {
  id: string;
  label: string;
  group: number;
  shortcut?: string[];
  icon: typeof ArrowUpRight;
  run: () => void;
}

function groupResults(items: SearchItem[], preferencesMatches: SearchItem[]): ResultGroup[] {
  const result: ResultGroup[] = [];
  if (preferencesMatches.length > 0) {
    result.push({ key: "beam-commands", label: "Beam", items: preferencesMatches });
  }
  const map = new Map<FileCategory, ResultGroup>();
  for (const item of items) {
    let group = map.get(item.category);
    if (!group) {
      group = { key: item.category, label: categoryLabels[item.category], items: [] };
      map.set(item.category, group);
    }
    group.items.push(item);
  }
  result.push(...map.values());
  return result;
}

function location(path: string): string {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (separator < 0) return path;
  const atRoot = separator === 0 || (separator === 2 && path[1] === ":");
  return path.slice(0, atRoot ? separator + 1 : separator);
}

function ResultIcon({ path, revision }: { path: string; revision: number }) {
  const [image, setImage] = useState<{ source: string; loaded: boolean }>();
  const Glyph = path === WEB_SEARCH_PATH ? Globe : path === PREFERENCES_PATH ? Settings : null;
  if (Glyph) {
    return (
      <span className="result-icon result-icon-glyph" aria-hidden="true">
        <Glyph size={16} />
      </span>
    );
  }
  const source = native
    ? `${convertFileSrc("icon", "beam-icon")}?path=${encodeURIComponent(path)}&revision=${revision}`
    : "";
  const failed = !source || (image?.source === source && !image.loaded);
  return (
    <span className="result-icon" aria-hidden="true">
      {failed ? "?" : (
        <img key={source} src={source} alt="" loading="lazy" decoding="async"
          onLoad={() => setImage({ source, loaded: true })}
          onError={() => setImage({ source, loaded: false })}
          className={image?.source === source ? undefined : "pending"} />
      )}
    </span>
  );
}

export function App({
  shortcut,
  launcherShortcuts,
  tutorialCompleted,
  preferencesReady,
  onPreferencesChange,
}: {
  shortcut: string | null;
  launcherShortcuts: LauncherShortcuts;
  tutorialCompleted: boolean;
  preferencesReady: boolean;
  onPreferencesChange: (settings: Preferences) => void;
}) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [index, setIndex] = useState(initialIndexStatus);
  const [revision, setRevision] = useState(0);
  const [iconRevision, setIconRevision] = useState(0);
  const [response, setResponse] = useState<{ key: string; items: SearchItem[] }>();
  const [selection, setSelection] = useState<string | null>(null);
  const [actionPath, setActionPath] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("");
  const [actionIndex, setActionIndex] = useState(0);
  const [webStuck, setWebStuck] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");

  const launcher = useRef<HTMLElement>(null);
  const resultsListRef = useRef<HTMLUListElement>(null);
  const actionPanelRef = useRef<HTMLDivElement>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const actionInputRef = useRef<HTMLInputElement>(null);
  const actionPending = useRef(false);
  const readySignaled = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const showTutorial = !tutorialCompleted;

  const activeScope = index.available_scopes.includes(scope) ? scope : "all";

  useEffect(() => {
    if (activeScope !== scope) {
      setScope("all");
    }
  }, [activeScope, scope]);

  const searchTerm = query.trim();
  const hasQuery = searchTerm.length > 0;
  const searchKey = activeScope + ":" + searchTerm;
  const rawItems = hasQuery && response?.key === searchKey ? response.items : emptyItems;
  const preferencesMatches = useMemo(
    () => matchPreferences(searchTerm, activeScope),
    [searchTerm, activeScope],
  );

  const groups = useMemo(() => groupResults(rawItems, preferencesMatches), [rawItems, preferencesMatches]);
  const webItem = useMemo(() => hasQuery ? webSearchItem(searchTerm) : null, [hasQuery, searchTerm]);
  const orderedItems = useMemo(() => {
    const local = groups.flatMap((group) => group.items);
    return webItem ? [...local, webItem] : local;
  }, [groups, webItem]);

  const selectedPosition = Math.max(0, orderedItems.findIndex((item) => item.path === selection));
  const selected = orderedItems[selectedPosition];
  const actionItem = actionPath === null ? undefined : orderedItems.find((item) => item.path === actionPath);
  const awaitingResults = native && hasQuery && response?.key !== searchKey;
  const webSelected = isWebSearchItem(selected);
  const preferencesSelected = selected?.path === PREFERENCES_PATH;

  function showToast(message: string) {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 1600);
  }

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    if (!native) return;

    let active = true;
    let statusRequest = 0;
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

    const onIndex = listen("launcher://index-updated", update).then((stop) => {
      if (active) update();
      return stop;
    }).catch(reportError);
    const onSummon = listen("launcher://summoned", () => {
      if (!active) return;
      setActionPath(null);
      setIconRevision((value) => value + 1);
      update();
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
      });
    }).catch(reportError);
    return () => {
      active = false;
      void onIndex.then((stop) => stop?.(), reportError);
      void onSummon.then((stop) => stop?.(), reportError);
    };
  }, []);

  useEffect(() => {
    const element = launcher.current;
    if (!native || !element) return;

    let active = true;
    let height = 0;
    let resize = Promise.resolve();
    const observer = new ResizeObserver(() => {
      const nextHeight = Math.ceil(element.getBoundingClientRect().height);
      if (height === nextHeight) return;
      height = nextHeight;
      resize = resize.then(async () => {
        if (active && height === nextHeight) await commands.resizeLauncher(nextHeight);
      }).catch((reason: unknown) => {
        if (active) setError(errorMessage(reason));
      });
    });
    observer.observe(element, { box: "border-box" });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!native || !searchTerm) return;

    let active = true;
    const id = ++querySequence;
    sessionStorage.setItem("beam.searchSequence", String(id));

    commands.searchQuery(searchTerm, activeScope, id).then((result) => {
      if (active && result.query_id === id) {
        setResponse({ key: searchKey, items: result.items });
        const firstPath = preferencesMatches[0]?.path ?? result.items[0]?.path ?? WEB_SEARCH_PATH;
        setSelection((current) => (
          current === WEB_SEARCH_PATH
          || preferencesMatches.some((item) => item.path === current)
          || result.items.some((item) => item.path === current)
        ) ? current : firstPath);
      }
    }).catch((reason: unknown) => {
      if (active) {
        setResponse({ key: searchKey, items: [] });
        setSelection(WEB_SEARCH_PATH);
        setError(errorMessage(reason));
      }
    });

    return () => { active = false; };
  }, [searchTerm, activeScope, revision, searchKey, preferencesMatches]);

  useEffect(() => {
    input.current?.focus();
  }, [showTutorial]);

  useEffect(() => {
    if (!native || !preferencesReady || readySignaled.current) return;
    readySignaled.current = true;
    const initialHeight = Math.ceil(launcher.current?.getBoundingClientRect().height ?? 0);
    void (async () => {
      if (initialHeight > 0) {
        await commands.resizeLauncher(initialHeight).catch(() => {});
      }
      await commands.launcherReady();
    })();
  }, [preferencesReady]);

  useEffect(() => {
    if (!selected || isWebSearchItem(selected)) return;
    document.getElementById("beam-option-" + selectedPosition)?.scrollIntoView({ block: "nearest" });
  }, [selected?.path, selectedPosition]);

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
  }, [orderedItems.length, searchKey, actionItem]);

  useEffect(() => {
    if (actionPath === null) return;
    if (!actionItem) {
      setActionPath(null);
      input.current?.focus();
      return;
    }
    const frame = requestAnimationFrame(() => actionInputRef.current?.focus());
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (
        actionPanelRef.current
        && target
        && !actionPanelRef.current.contains(target)
        && !actionsTriggerRef.current?.contains(target)
      ) {
        closeMenu();
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [actionPath, actionItem]);

  function changeQuery(value: string) {
    setQuery(value);
    if (value.trim() === searchTerm) return;
    setResponse(undefined);
    setSelection(null);
    setActionPath(null);
    setError("");
  }

  function changeScope(value: SearchScope) {
    setScope(value);
    setSelection(null);
    setActionPath(null);
    setError("");
    input.current?.focus();
  }

  function openFolders() {
    setError("");
    setActionPath(null);
    if (native) {
      void commands.openPreferences("indexing").catch((reason: unknown) => setError(errorMessage(reason)));
    }
  }

  function openMenu() {
    if (!selected) return;
    setActionPath(selected.path);
    setActionFilter("");
    setActionIndex(0);
  }

  function closeMenu() {
    setActionPath(null);
    input.current?.focus();
  }

  function selectItem(path: string) {
    setSelection(path);
    if (actionItem) closeMenu();
  }

  async function searchWeb() {
    if (!searchTerm || actionPending.current) return;
    actionPending.current = true;
    closeMenu();
    setError("");
    try {
      await commands.searchWeb(searchTerm);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      actionPending.current = false;
    }
  }

  async function openPreferences() {
    if (actionPending.current) return;
    closeMenu();
    setError("");
    if (!native) return;
    actionPending.current = true;
    try {
      await commands.openPreferences("hotkeys");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      actionPending.current = false;
    }
  }

  async function execute(action: ItemAction, item = selected) {
    if (!item || actionPending.current) return;
    if (isWebSearchItem(item)) {
      if (action === "open") void searchWeb();
      return;
    }
    if (item.path === PREFERENCES_PATH) {
      if (action === "open") void openPreferences();
      return;
    }
    actionPending.current = true;
    closeMenu();
    setError("");
    try {
      await commands.executeAction(item.path, action);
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

  const allActions: LauncherAction[] = useMemo(() => {
    if (!actionItem) return [];
    const searchScopeAction: LauncherAction = {
      id: "scope",
      label: "Search Scope…",
      group: 2,
      icon: SlidersHorizontal,
      run: openFolders,
    };
    if (isWebSearchItem(actionItem)) {
      return [
        {
          id: "open",
          label: looksLikeUrl(searchTerm) ? "Open in Browser" : "Search Web",
          group: 0,
          shortcut: ["↵"],
          icon: Globe,
          run: () => void searchWeb(),
        },
        {
          id: "copy-query",
          label: "Copy Query",
          group: 1,
          icon: Copy,
          run: () => void copyText(searchTerm, "Copied query"),
        },
        searchScopeAction,
      ];
    }
    const actions: LauncherAction[] = [{
      id: "open",
      label: "Open",
      group: 0,
      shortcut: ["↵"],
      icon: ArrowUpRight,
      run: () => void execute("open", actionItem),
    }];
    const isLocal = actionItem.path !== PREFERENCES_PATH;
    if (isLocal) {
      actions.push({
        id: "reveal",
        label: revealLabel,
        group: 0,
        shortcut: formatShortcutParts(launcherShortcuts.reveal),
        icon: FolderOpen,
        run: () => void execute("reveal", actionItem),
      });
    }
    if (canOpenInTerminal(actionItem)) {
      actions.push({
        id: "open-in-terminal",
        label: "Open in Terminal",
        group: 0,
        shortcut: launcherShortcuts.open_in_terminal
          ? formatShortcutParts(launcherShortcuts.open_in_terminal)
          : undefined,
        icon: Terminal,
        run: () => void execute("open_in_terminal", actionItem),
      });
    }
    actions.push({
      id: "search-web",
      label: "Search Web",
      group: 0,
      shortcut: formatShortcutParts(launcherShortcuts.search_web),
      icon: Globe,
      run: () => void searchWeb(),
    });
    if (isLocal) {
      actions.push({
        id: "copy-path",
        label: "Copy Path",
        group: 1,
        shortcut: formatShortcutParts(launcherShortcuts.copy_path),
        icon: Copy,
        run: () => void copyText(actionItem.path, "Copied path"),
      });
    }
    actions.push({
      id: "copy-name",
      label: "Copy Name",
      group: 1,
      icon: FileText,
      run: () => void copyText(actionItem.name, "Copied name"),
    }, searchScopeAction);
    return actions;
  }, [actionItem, searchTerm, launcherShortcuts]);

  const filteredActions = useMemo(() => {
    const q = actionFilter.trim().toLowerCase();
    if (!q) return allActions;
    return allActions.filter((action) => action.label.toLowerCase().includes(q));
  }, [allActions, actionFilter]);

  const safeActionIndex = filteredActions.length
    ? Math.min(actionIndex, filteredActions.length - 1)
    : 0;

  function handleActionPanelKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" || matchesShortcut(event, launcherShortcuts.actions)) {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      event.stopPropagation();
      if (filteredActions.length) setActionIndex((i) => (i + 1) % filteredActions.length);
      return;
    }
    if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      event.stopPropagation();
      if (filteredActions.length) setActionIndex((i) => (i - 1 + filteredActions.length) % filteredActions.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      filteredActions[safeActionIndex]?.run();
    }
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;

    if (matchesShortcut(event, launcherShortcuts.actions) && selected) {
      event.preventDefault();
      if (actionItem) closeMenu();
      else openMenu();
      return;
    }

    if (matchesShortcut(event, launcherShortcuts.search_web) && hasQuery) {
      event.preventDefault();
      void searchWeb();
      return;
    }

    if (selected && canOpenInTerminal(selected) && matchesShortcut(event, launcherShortcuts.open_in_terminal)) {
      event.preventDefault();
      if (!event.repeat) void execute("open_in_terminal", selected);
      return;
    }

    if (selected && !webSelected && !preferencesSelected) {
      if (matchesShortcut(event, launcherShortcuts.reveal)) {
        event.preventDefault();
        void execute("reveal", selected);
        return;
      }
      if (matchesShortcut(event, launcherShortcuts.copy_path)) {
        event.preventDefault();
        void copyText(selected.path, "Copied path");
        return;
      }
    }

    if (event.key === "Escape") {
      event.preventDefault();
      if (actionPath !== null) closeMenu();
      else if (query) changeQuery("");
      else if (native) void commands.hideWindow().catch((reason: unknown) => setError(errorMessage(reason)));
      return;
    }

    if (actionItem || event.target !== input.current) return;

    const nav = event.key === "ArrowDown" || (event.ctrlKey && event.key === "n") ? 1
      : event.key === "ArrowUp" || (event.ctrlKey && event.key === "p") ? -1
      : 0;
    if (nav && orderedItems.length) {
      event.preventDefault();
      const next = (selectedPosition + nav + orderedItems.length) % orderedItems.length;
      setSelection(orderedItems[next].path);
    } else if (event.key === "Enter") {
      event.preventDefault();
      void execute("open");
    }
  }

  const resultsPending = native && (index.indexing || awaitingResults);
  const localCount = orderedItems.length - (webItem ? 1 : 0);
  const noResultsTitle = index.indexing ? "Indexing…"
    : awaitingResults ? "Searching…"
    : activeScope !== "all" && activeScope !== "apps" && index.roots.length === 0 ? "Add a folder to search files"
    : "No local results";
  const showAddFolder = native && !resultsPending && index.roots.length === 0;
  const displayError = error || index.error;
  const notice = displayError && <div className="notice" role="alert">{displayError}</div>;
  const openLabel = webSelected
    ? (looksLikeUrl(searchTerm) ? "Open" : "Search Web")
    : "Open";

  let optionCursor = 0;

  const shellExpanded = hasQuery || showTutorial;

  return (
    <main ref={launcher} className="launcher" onKeyDown={handleKey} onContextMenu={(event) => event.preventDefault()}>
      <div className={"launcher-shell" + (shellExpanded ? " is-expanded" : "") + (showTutorial ? " has-tutorial" : "")}>
        <div className="search-field">
          <span className="search-logo" aria-hidden="true"><span className="search-logo-glyph" /></span>
          <input ref={input} type="text" role="combobox"
            autoComplete="off" spellCheck={false} maxLength={256}
            aria-label="Search apps, files, and folders"
            aria-autocomplete="list" aria-expanded={hasQuery}
            aria-controls={hasQuery ? "beam-results" : undefined}
            aria-activedescendant={selected ? "beam-option-" + selectedPosition : undefined}
            placeholder="Search apps, files, and folders…"
            value={query}
            onChange={(event) => changeQuery(event.target.value)} />
          {query ? (
            <button className="icon-button" aria-label="Clear search" onClick={() => { changeQuery(""); input.current?.focus(); }}>
              <X size={16} />
            </button>
          ) : shortcut && <kbd className="shortcut">{formatShortcut(shortcut)}</kbd>}
          {!hasQuery && displayError && (
            <span className="compact-error" role="alert" title={displayError} aria-label={displayError}>
              <CircleAlert size={16} aria-hidden="true" />
            </span>
          )}
          <button className="icon-button" type="button" title="Search scope" aria-label="Search scope" disabled={!native} onClick={openFolders}>
            <FolderOpen size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="launcher-expand" aria-hidden={!shellExpanded}>
          <div className="launcher-expand-inner">
            {showTutorial && (
              <Tutorial
                shortcut={shortcut}
                actionsShortcut={launcherShortcuts.actions}
                hasQuery={hasQuery}
                actionsOpen={Boolean(actionItem)}
                onComplete={(settings) => {
                  onPreferencesChange(settings);
                  requestAnimationFrame(() => {
                    input.current?.focus();
                    input.current?.select();
                  });
                }}
                onError={setError}
              />
            )}
            {hasQuery && (
              <section className={"launcher-body" + (actionItem ? " has-actions" : "")}>
                <div className="subbar">
                  <div className="scopes" role="group" aria-label="Search scope">
                    {index.available_scopes.map((option) => (
                      <button key={option} aria-pressed={activeScope === option}
                        onClick={() => changeScope(option)}>{scopeLabels[option]}</button>
                    ))}
                  </div>
                  {index.indexing && <span className="index-status" role="status"><LoaderCircle size={13} className="spin" /> Indexing</span>}
                  {!index.indexing && toast && (
                    <span className="launcher-toast" role="status"><Check size={12} aria-hidden="true" /> {toast}</span>
                  )}
                </div>

                <ul
                  id="beam-results"
                  ref={resultsListRef}
                  className="results"
                  role="listbox"
                  aria-label="Search results"
                  aria-busy={awaitingResults}
                  onScroll={syncWebSticky}
                >
                  {groups.map((group) => (
                    <Fragment key={group.key}>
                      <li role="presentation" className="result-group-title">
                        <span>{group.label}</span>
                        <span className="result-group-count">{group.items.length}</span>
                      </li>
                      {group.items.map((item) => {
                        const position = optionCursor++;
                        const isPreferences = item.path === PREFERENCES_PATH;
                        const subtitle = isPreferences ? preferencesSubtitle : location(item.path);
                        const kindLabel = isPreferences ? "Command" : categoryShortLabels[item.category];
                        return (
                          <li key={item.path} id={"beam-option-" + position} role="option"
                            aria-selected={selectedPosition === position} className="result"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => selectItem(item.path)}
                            onDoubleClick={() => void execute("open", item)}>
                            <ResultIcon path={item.path} revision={iconRevision} />
                            <span className="item-text">
                              <strong>{item.name}</strong>
                              <span title={isPreferences ? subtitle : item.path}>{subtitle}</span>
                            </span>
                            <span className="item-kind">{kindLabel}</span>
                          </li>
                        );
                      })}
                    </Fragment>
                  ))}
                  {localCount === 0 && (resultsPending || showAddFolder) && (
                    <li role="presentation" className="empty-state">
                      {resultsPending && <LoaderCircle size={18} className="spin" aria-hidden="true" />}
                      <p role="status">{noResultsTitle}</p>
                      {showAddFolder && (
                        <button className="text-button" onClick={openFolders}><FolderPlus size={15} /> Add a folder</button>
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
                        key={webItem.path}
                        id={"beam-option-" + position}
                        role="option"
                        aria-selected={selectedPosition === position}
                        className={"result result-web-sticky" + (webStuck ? " is-stuck" : "")}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => selectItem(webItem.path)}
                        onDoubleClick={() => void searchWeb()}
                      >
                        <ResultIcon path={webItem.path} revision={iconRevision} />
                        <span className="item-text">
                          <strong>{webItem.name}</strong>
                          <span>{looksLikeUrl(searchTerm) ? "Default browser" : "Google in your browser"}</span>
                        </span>
                        <span className="web-result-shortcut" aria-hidden="true">{webShortcut}</span>
                      </li>
                    );
                  })()}
                </ul>

                {notice}
                <footer className="footer">
                  <div className="navigation-hint">
                    <kbd><ArrowUp size={11} /></kbd>
                    <kbd><ArrowDown size={11} /></kbd>
                    <span>Navigate</span>
                  </div>
                  <div className="footer-actions">
                    <button className="open-button" disabled={!selected} onClick={() => void execute("open")}>
                      {openLabel} <kbd><CornerDownLeft size={12} /></kbd>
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
                      Actions <kbd>{formatShortcut(launcherShortcuts.actions)}</kbd>
                    </button>
                  </div>
                </footer>

                {actionItem && (
                  <div
                    ref={actionPanelRef}
                    className="action-panel"
                    role="dialog"
                    aria-label="Actions"
                    onKeyDown={handleActionPanelKey}
                  >
                    <div className="action-panel-header" title={actionItem.name}>
                      {actionItem.name}
                    </div>
                    <div className="action-panel-list" role="menu">
                      {filteredActions.length > 0 ? filteredActions.map((action, idx) => {
                        const Icon = action.icon;
                        const prev = filteredActions[idx - 1];
                        const showDivider = prev && prev.group !== action.group;
                        const active = idx === safeActionIndex;
                        return (
                          <Fragment key={action.id}>
                            {showDivider && <div className="action-panel-divider" role="separator" />}
                            <button
                              type="button"
                              role="menuitem"
                              className={"action-panel-item" + (active ? " is-active" : "")}
                              onMouseEnter={() => setActionIndex(idx)}
                              onClick={() => action.run()}
                            >
                              <Icon size={15} aria-hidden="true" />
                              <span className="action-panel-label">{action.label}</span>
                              {action.shortcut && (
                                <span className="action-panel-keys">
                                  {action.shortcut.map((part, keyIdx) => <kbd key={keyIdx}>{part}</kbd>)}
                                </span>
                              )}
                            </button>
                          </Fragment>
                        );
                      }) : (
                        <div className="action-panel-empty">No matching actions</div>
                      )}
                    </div>
                    <div className="action-panel-search">
                      <input
                        ref={actionInputRef}
                        type="text"
                        value={actionFilter}
                        placeholder="Search for actions…"
                        aria-label="Search for actions"
                        onChange={(event) => {
                          setActionFilter(event.target.value);
                          setActionIndex(0);
                        }}
                      />
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
