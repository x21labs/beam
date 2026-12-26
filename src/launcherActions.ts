import { t } from "./i18n.ts";
import { ArrowUpRight, Copy, Eye, FileText, FolderOpen, Globe, Pin, PinOff, Settings, SlidersHorizontal, Terminal } from "lucide-react";
import type { ActionPanelEntry } from "./ActionPanel";
import type { CommandRow, ItemAction, LauncherItem, LauncherShortcuts, SearchItem } from "./bindings";
import { mac, previewShortcut } from "./shortcuts";

export function rowId(item: LauncherItem) {
  return "path" in item ? item.path : item.id;
}

export function canPreview(item?: LauncherItem): item is SearchItem {
  return !!item && "path" in item && item.category !== "app" && item.category !== "folder" && item.category !== "video";
}

interface Context {
  item?: LauncherItem;
  query: string;
  shortcuts: LauncherShortcuts;
  favorites: ReadonlySet<string>;
  widgets: ActionPanelEntry[];
  open: (action: ItemAction, item: LauncherItem) => void;
  run: (command: CommandRow, action: string) => void;
  preview: (item: SearchItem) => void;
  pin: (item: LauncherItem) => void;
  copy: (text: string, message: string) => void;
  configure: (plugin: string) => void;
  web: () => void;
  scope: () => void;
}

// The keyboard and Actions panel target the same result. Web search can run
// while the local results for the new query are still pending.
export function launcherActions({ item, query, shortcuts, favorites, widgets, open, run,
  preview, pin, copy, configure, web, scope }: Context): ActionPanelEntry[] {
  const webAction = {
    id: "search-web", label: t("Search Web"), group: 0, icon: Globe, keybinding: shortcuts.search_web, run: web,
  };
  if (!item) return query ? [webAction] : [];
  const folders = { id: "scope", label: t("Search Scope…"), group: 2, icon: SlidersHorizontal, run: scope };
  const local = "path" in item;
  if (!local && item.kind === "web") {
    return [
      { ...webAction, label: item.actions[0]?.label ?? webAction.label, shortcut: ["↵"] },
      { id: "copy-query", label: t("Copy Query"), group: 1, icon: Copy, run: () => copy(query, t("Copied query")) },
      folders,
    ];
  }

  const actions: ActionPanelEntry[] = local ? [
    { id: "open", label: t("Open"), group: 0, shortcut: ["↵"], icon: ArrowUpRight, run: () => open("open", item) },
  ] : item.actions.map((action, index) => ({
    ...action, group: 0, shortcut: index ? undefined : ["↵"], icon: ArrowUpRight,
    run: () => run(item, action.id),
  }));
  const primaryWidget = !local && widgets.find(action => action.id === item.id);
  if (primaryWidget && actions.length) {
    // Keep the contextual label, but invoke the same toggle as Enter and double-click.
    actions[0] = { ...actions[0], label: primaryWidget.label, icon: primaryWidget.icon };
  }
  if (canPreview(item)) {
    actions.push({ id: "preview", label: t("Preview"), group: 0, keybinding: previewShortcut, icon: Eye,
      run: () => preview(item) });
  }
  if (local || item.kind === "command") {
    const pinned = favorites.has(rowId(item));
    actions.push({ id: "pin", label: pinned ? t("Unpin from Favorites") : t("Pin to Favorites"), group: 0,
      icon: pinned ? PinOff : Pin, run: () => pin(item) });
  }
  if (local) {
    actions.push({ id: "reveal", label: mac ? t("Reveal in Finder") : t("Reveal in File Explorer"), group: 0,
      keybinding: shortcuts.reveal, icon: FolderOpen, run: () => open("reveal", item) });
    if (item.category !== "app") {
      actions.push({ id: "open-in-terminal", label: t("Open in Terminal"), group: 0,
        keybinding: shortcuts.open_in_terminal, icon: Terminal, run: () => open("open_in_terminal", item) });
    }
  }
  if (query) actions.push(webAction);
  if (local) {
    actions.push({ id: "copy-path", label: t("Copy Path"), group: 1, keybinding: shortcuts.copy_path,
      icon: Copy, run: () => copy(item.path, t("Copied path")) });
  }
  if (local || item.kind !== "command" || item.plugin === "core") {
    actions.push({ id: "copy-name", label: t("Copy Name"), group: 1, icon: FileText,
      run: () => copy(item.name, t("Copied name")) }, folders);
  }
  if (!local && item.plugin !== "core") {
    actions.push(...widgets.filter(action => action !== primaryWidget), {
      id: "configure", label: t("Configure Plugin…"), group: 2, icon: Settings, run: () => configure(item.plugin),
    });
  }
  return actions;
}
