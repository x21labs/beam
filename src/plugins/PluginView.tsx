import { t } from "../i18n.ts";
import { RowMenu } from "../ui/RowMenu";
import { PluginRecovery, PluginRenderBoundary, WindowLock } from "./PluginRecovery";
import { AI_CHAT_ID } from "../ai/access";
import { mergeDocuments, type DataChange } from "../ai/dataChanges";
import { SideChat } from "../ai/SideChat";
import { AskAIButton, askShortcut } from "../ai/AskAIButton";
import { ChatTools } from "../ai/ChatTools";
import { shortcuts, type ListItem } from "@beam/plugin-sdk";
import { Notice, PluginLoading, useToast } from "../ui/feedback";
import { ExternalLink, History as HistoryIcon, MessageSquareText, ChevronDown, ChevronLeft, ChevronUp, Ellipsis, ListFilter, Settings, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LauncherLock } from "../useLauncherLock";
import { PendingOpen } from "../launcherActivation";
import { useWidgetActions } from "../widgets/useWidgetActions";
import { usePluginActions } from "./usePluginActions";
import { usePluginFilter } from "./usePluginFilter";
import { usePluginFocus } from "./usePluginFocus";
import { usePluginKeyboard } from "./usePluginKeyboard";
import type { Drafts } from "../ai/chatDraft";
import { backStep } from "./navigation";
import { ActionPanel, type ActionPanelEntry } from "../ActionPanel";
import { commands, type LauncherShortcuts } from "../bindings";
import { PluginIcon, resolveIconGlyph } from "../PluginIcon";
import { errorMessage } from "../preferences-client";
import { actionKeys, formatShortcut } from "../shortcuts";
import { Button, ConfirmDialog, Select } from "../ui/controls";
import { hasSelectableRows, primaryAction, toPanelEntry, type ViewAction } from "./actions";
import { InlineAction } from "./components/InlineAction";
import { ListBody } from "./views/ListView";
import { beamChatActions, BeamChatButtons, History, type ChatMenu } from "./views/ChatSessions";
import { resolveBatchActions, selectRows, type RowModifiers, type RowSelection } from "./batchSelection";
import { calendarRows } from "./views/calendarRows";
import { FormBody } from "./views/FormView";
import { DetailBody } from "./views/DetailView";
import { Status, ViewTools, type Dispatch } from "./components/ViewTools";
import { useTablePage } from "./views/useTablePage";
import { splitControls } from "./transformControls";
import "./views.css";
import "./compact.css";
import { capturePosition, useDetach, type EditorTab } from "./editorTransfer";
import { usePluginHeight } from "./usePluginHeight";
import { usePluginSession, type ActivePluginTarget } from "./usePluginSession";


const ChatBody = lazy(() => import("./views/ChatView"));
const TransformBody = lazy(() => import("./views/TransformView"));
const TableBody = lazy(() => import("./views/TableView"));
const GridBody = lazy(() => import("./views/GridView"));
const CalendarBody = lazy(() => import("./views/CalendarView"));

type Props = {
  onSideChat?: (open: boolean) => void;
  guardHandoff?: React.Ref<(open: () => void) => void>;
  tab?: EditorTab;
  active?: boolean;
  target: ActivePluginTarget;
  revision: number;
  summonTick: number;
  launcherShortcuts: LauncherShortcuts;
  onPop: () => void;
  onTransferred?: () => void;
  windowLock?: LauncherLock;
  hidden?: boolean;
};

export default function PluginView(props: Props) {
  const [retry, setRetry] = useState(0);
  const [expired, setExpired] = useState(0);
  const lockSession = useCallback(() => setExpired(value => value + 1), []);
  // Keep only the destination after a private session ends. Never replay its argument.
  if (expired && props.hidden) return null;
  const target = expired ? { ...props.target, argument: null } : props.target;
  return (
    <PluginRenderBoundary key={`${props.target.pluginId}/${props.target.commandId}:${retry}:${expired}`}
      fallback={(
        <PluginRecovery target={props.target} message={t("The plugin could not display this view.")}
          back={props.onPop} windowLock={props.windowLock} retry={() => setRetry(attempt => attempt + 1)} />
      )}>
      <PluginContent {...props} target={target} onLock={lockSession} />
    </PluginRenderBoundary>
  );
}

function PluginContent({ onSideChat, guardHandoff, tab, active = true, target, revision, summonTick, launcherShortcuts,
  onPop, onTransferred, windowLock, hidden, onLock }: Props & { onLock: () => void }) {
  const [side, setSide] = useState<"new" | "open" | "collapsed">("new");
  const [drafts] = useState<Drafts>(() => tab?.chatDrafts ?? new Map());
  const [sideBusy, setSideBusy] = useState(false);
  const sidePanel = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const { feedback, showToast } = useToast(1800);
  const [selection, setSelection] = useState<{ id: string; index: number; returning?: boolean } | null>(null);
  const [multi, setMulti] = useState<RowSelection>();
  const [actionMenu, setActionMenu] = useState<ChatMenu>(null);
  const actionsOpen = actionMenu === "actions";
  const [urlDrafts, setUrlDrafts] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<(ViewAction & { generation: number; leaving?: boolean }) | null>(null);
  const [pendingOpen] = useState(() => new PendingOpen<number>());
  const [searchEdit, setSearchEdit] = useState<{ eventId: number; value: string; choice?: string }>();
  const contentRef = useRef<HTMLDivElement>(null);
  const actionsTriggerRef = useRef<HTMLButtonElement>(null);
  const pendingChange = useRef<{ eventId: number; ids: Set<string>; anchor?: string; offset: number;
    documents: DataChange["documents"]; changeType?: DataChange["changeType"] } | null>(null);
  const onDataChange = useCallback((payload: DataChange, eventId: number) => {
    const { documents, affectedIds, changeType } = payload;
    setMulti(undefined);
    setConfirmation(current => current?.itemIds ? null : current);
    const pane = contentRef.current?.querySelector<HTMLElement>(".ext-scroll");
    const top = pane?.getBoundingClientRect().top ?? 0;
    const first = pane && Array.from(pane.querySelectorAll<HTMLElement>("[data-list-id]"))
      .find(row => row.getBoundingClientRect().bottom > top);
    const prior = pendingChange.current;
    pendingChange.current = {
      eventId, ids: new Set([...(prior?.ids ?? []), ...(affectedIds ?? [])]), changeType,
      documents: mergeDocuments(prior?.documents, documents),
      anchor: first?.dataset.listId, offset: (first?.getBoundingClientRect().top ?? top) - top,
    };
  }, []);
  const { sessionRef, view, bundle, stopped, error, setError, generation, acknowledgedEvent, toolRun } =
    usePluginSession(target, revision, onPop, showToast, tab, onLock, hidden, onDataChange);

  const formDirty = useCallback(() => view?.kind === "form" &&
    (view.dirty || !!contentRef.current?.querySelector(".ext-form[data-edited]")), [view]);

  function hasUnsavedWork(transferred = false) {
    return sideBusy || (!transferred && sidePanel.current?.querySelector(".ext-prompt[data-dirty], .ext-prompt[data-reading]")) ||
      view?.tab?.dirty || formDirty() ||
      (view?.kind === "chat" && (view.stopAction || view.sessions?.items.some(item => item.busy) || drafts.size > 0 ||
        contentRef.current?.querySelector(".ext-prompt[data-dirty], .ext-prompt[data-reading]")));
  }

  const [pendingHandoff, setPendingHandoff] = useState<() => void>();

  const panel = view?.kind === "chat" && !!view.tab?.panel;
  const setupRequired = view?.kind === "chat" && view.setupRequired;
  const inlineChat = panel && !tab && !setupRequired;
  const showPopOut = !!(!tab && bundle?.presentation && view?.tab && !setupRequired);
  const popOutLabel = panel ? t("Open in Separate Window") : t("Pop Out");
  const detachable = showPopOut && !(panel && view.stopAction);
  function finishTransfer() {
    if (inlineChat && target.pluginId === AI_CHAT_ID && view.sessions) {
      drafts.delete(view.sessions.activeId);
      if (drafts.size || view.sessions.items.some(item => item.busy)) {
        sessionRef.current?.dispatch({ type: "action", actionId: "transferred" });
        return;
      }
    }
    (onTransferred ?? onPop)();
  }
  const { detach, moving, lastField } = useDetach(detachable, panel, bundle, sessionRef, contentRef, finishTransfer, setError, drafts);
  useLayoutEffect(() => {
    if (tab && stopped) tab.onFailure(error);
    else if (tab && view && bundle && sessionRef.current) tab.onReady(sessionRef.current, view.tab, bundle);
  }, [tab, stopped, error, view, bundle, sessionRef]);
  // An Open card in another window can replace the mounted launcher worker.
  useImperativeHandle(guardHandoff, () => (open) => {
    if (moving) return;
    if (!hasUnsavedWork()) return open();
    setConfirmation(null);
    setPendingHandoff(() => open);
  });

  const dispatch = useCallback<Dispatch>(event => sessionRef.current?.dispatch(event), [sessionRef]);
  const thumbnail = useCallback((fileId: string) => sessionRef.current?.thumbnail(fileId), [sessionRef]);
  const openLink = bundle?.permissions.includes("open_url")
    ? (url: string) => void sessionRef.current?.openLink(url).catch(reason => setError(errorMessage(reason)))
    : undefined;
  const table = useTablePage(view?.kind === "table" ? view : undefined);
  const searchable = view?.kind === "list" || view?.kind === "grid" ? view : undefined;
  const chat = view?.kind === "chat";
  const transform = view?.kind === "transform";
  const paired = transform ? splitControls(view) : undefined;
  const canAsk = !!(view && bundle?.tools && target.pluginId !== AI_CHAT_ID && tab?.presentation !== "picker");
  const sideOpen = canAsk && side === "open";
  const { height, grip, style } = usePluginHeight(contentRef, target.pluginId, tab ? undefined : view?.preferredHeight, sideOpen && !tab);
  useLayoutEffect(() => {
    if (!sideOpen || !onSideChat) return;
    onSideChat(true);
    return () => onSideChat(false);
  }, [sideOpen, onSideChat]);
  const hasEditor = view?.kind === "form" || chat || transform;
  const list = view?.kind === "list" ? view : undefined;
  const closeActions = useCallback(() => setActionMenu(null), []);
  const clearSelection = useCallback(() => setMulti(undefined), []);
  const pendingSearch = searchEdit && searchEdit.eventId > acknowledgedEvent ? searchEdit.value : undefined;
  const searchValue = searchable ? pendingSearch ?? searchable.searchValue ?? "" : "";
  // A selector or an inline action can change the results just like a query edit.
  const trackListChange = useCallback((eventId: number | undefined, value = searchValue) => {
    pendingOpen.cancel();
    if (eventId !== undefined) setSearchEdit({ eventId, value });
  }, [pendingOpen, searchValue]);

  const filter = usePluginFilter(view, dispatch, closeActions, clearSelection, trackListChange);
  const { mainFilter, activeFilter, filterOpen, setFilterId, toggleFilter } = filter;
  const pendingConfirmation = view && confirmation?.generation === generation ? confirmation : null;
  useEffect(() => {
    if (pendingConfirmation?.leaving && !formDirty()) setConfirmation(null);
  }, [pendingConfirmation, formDirty]);

  const overlay = pendingConfirmation || pendingHandoff ? "confirmation" : actionMenu ?? (filterOpen ? "filter" : null);
  const { searchInputRef, firstFormInputRef, focusTarget, restoreWidgetFocus } = usePluginFocus({
    view, tab, active, moving, summonTick, hasPairedControls: !!paired, overlay, filter, lastField, contentRef,
  });
  useEffect(() => {
    setActionMenu(null);
    setFilterId(undefined);
    setConfirmation(null);
    setMulti(undefined);
    setUrlDrafts({});
    setSearchEdit(undefined);
  }, [generation, view?.navigationKey]);

  useEffect(() => {
    setMulti(undefined);
    if (!searchable) {
      setSearchEdit(undefined);
      setSelection(current => current && { ...current, returning: true });
    }
  }, [view?.kind]);

  function changeSearch(value: string) {
    setMulti(undefined);
    trackListChange(sessionRef.current?.dispatch({ type: "search_change", value }), value);
  }

  const toggleSide = useCallback(() => {
    if (sideOpen) {
      setSide("collapsed");
      const field = returnFocus.current;
      (field?.isConnected ? field : focusTarget())?.focus({ preventScroll: true });
    } else {
      const field = document.activeElement;
      returnFocus.current = field instanceof HTMLElement && contentRef.current?.contains(field)
        && !field.closest("button, .action-panel") ? field : focusTarget();
      setFilterId(undefined);
      setActionMenu(null);
      setSide("open");
    }
  }, [sideOpen, focusTarget]);

  useLayoutEffect(() => {
    if (!active) {
      setActionMenu(null);
      setFilterId(undefined);
      setConfirmation(null);
      pendingOpen.cancel();
    }
  }, [active, pendingOpen]);

  const flatListItems: ListItem[] = useMemo(() => {
    if (view?.kind === "table") return table.rows;
    if (view?.kind === "calendar") return calendarRows(view);
    if (!searchable) return [];
    return searchable.sections.flatMap((section) => section.items);
  }, [view, searchable, table.rows]);

  // On return a split view may already be previewing a newly created or moved item.
  const [history] = useState(() => new Map<string, { id?: string; scroll: number }>());
  const screen = view?.navigationKey;
  const composed = (view?.kind === "form" || view?.kind === "detail") && view.composition;
  const ownTitle = composed && composed.kind !== "grouped";
  const previousScreen = useRef<string>(undefined);
  const returning = screen !== undefined && previousScreen.current !== screen;
  const previewSelection = !selection || selection.returning ? list?.preview?.itemId : undefined;
  const selectionId = returning ? history.get(screen)?.id ?? previewSelection : previewSelection ?? selection?.id;
  const change = pendingChange.current;
  const movedId = change && change.eventId <= acknowledgedEvent && selectionId && Object.hasOwn(change.documents, selectionId)
    ? change.documents[selectionId] : selectionId;
  const foundIndex = flatListItems.findIndex((item) => item.id === movedId);
  const selectedIndex = foundIndex >= 0 ? foundIndex :
    Math.min(returning ? 0 : selection?.index ?? 0, flatListItems.length - 1);
  const selectedItem = flatListItems[selectedIndex];
  const batchActions = tab?.presentation !== "picker" && (view?.kind === "list" || view?.kind === "calendar")
    ? view.batchActions : undefined;
  const selectedIds = batchActions?.length && pendingSearch === undefined ? multi?.ids : undefined;
  const reviewIds = useMemo(() => pendingConfirmation?.itemIds && new Set(pendingConfirmation.itemIds), [pendingConfirmation]);
  const batch = useMemo(() => selectedIds && batchActions
    ? resolveBatchActions(batchActions, flatListItems, selectedIds) : undefined, [batchActions, flatListItems, selectedIds]);
  const previewId = view?.kind === "list" && view.split ? selectedItem?.id : undefined;
  const trackSelection = list ? list.trackSelection : view && hasSelectableRows(view);
  const trackedId = trackSelection ? selectedItem?.id : previewId;
  useEffect(() => {
    if (!trackedId) return;
    const select = () => sessionRef.current?.dispatch({ type: "selection_change", itemId: trackedId });
    // A sensitive preview needs to clear reveals even on a quick round trip between rows.
    if (list?.sensitiveSession) {
      select();
      return;
    }
    const timer = setTimeout(select, 60);
    return () => clearTimeout(timer);
  }, [trackedId, generation, screen, list?.sensitiveSession]);

  const [changedIds, setChangedIds] = useState<Set<string>>();
  const preserveScroll = useRef(false);
  useEffect(() => {
    if (!changedIds) return;
    const timer = window.setTimeout(() => setChangedIds(undefined), 1800);
    return () => clearTimeout(timer);
  }, [changedIds]);

  useLayoutEffect(() => { pendingChange.current = null; }, [generation]);

  useLayoutEffect(() => {
    const change = pendingChange.current;
    if (!change || change.eventId > acknowledgedEvent) return;
    pendingChange.current = null;
    const pane = contentRef.current?.querySelector<HTMLElement>(".ext-scroll");
    if (!pane || (!list && view?.kind !== "calendar")) return;
    preserveScroll.current = true;
    const bounds = pane.getBoundingClientRect();
    const rows = Array.from(pane.querySelectorAll<HTMLElement>("[data-list-id]"));
    const mapped = (id?: string) => id && Object.hasOwn(change.documents, id) ? change.documents[id] : id;
    const anchor = rows.find(row => row.dataset.listId === mapped(change.anchor));
    // Keeping the old first row pinned can hide a newly inserted row just above it.
    const created = change.changeType === "create" && rows.find(row => change.ids.has(row.dataset.listId!));
    if (created) created.scrollIntoView({ block: "nearest" });
    else if (anchor) pane.scrollTop += anchor.getBoundingClientRect().top - bounds.top - change.offset;
    const visible = rows.filter(row => {
      if (!change.ids.has(row.dataset.listId!)) return false;
      const rect = row.getBoundingClientRect();
      return rect.bottom > bounds.top && rect.top < bounds.bottom;
    });
    setChangedIds(prev => new Set([...prev ?? [], ...change.ids]));
    if (change.changeType === "delete") showToast(t("Item removed"));
    else if (visible.length < change.ids.size) showToast(created ? t("More items added outside this view") :
      change.changeType === "create" ? t("Added outside this view") : t("Updated outside this view"));
    else if (!change.ids.size) showToast(t("Changes applied"));
  }, [acknowledgedEvent]);

  useEffect(() => {
    if (!selectedItem) return;
    setSelection((current) => current?.id === selectedItem.id && current.index === selectedIndex && !current.returning
      ? current : { id: selectedItem.id, index: selectedIndex });
  }, [selectedIndex, selectedItem?.id]);
  useEffect(() => {
    if (preserveScroll.current || (returning && history.has(screen))) return;
    contentRef.current?.querySelector(`#beam-ext-option-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, selectedItem?.id, height, screen]);
  useEffect(() => { preserveScroll.current = false; }, [acknowledgedEvent]);

  useLayoutEffect(() => {
    previousScreen.current = screen;
    if (screen === undefined) return;
    const scroll = history.get(screen)?.scroll;
    const pane = contentRef.current?.querySelector<HTMLElement>(".ext-scroll");
    if (pane && scroll !== undefined) pane.scrollTop = scroll;
  }, [screen, history]);

  useEffect(() => { history.clear(); }, [generation, history]);
  useEffect(() => {
    if (screen === undefined) return;
    history.set(screen, { id: selectedItem?.id, scroll: history.get(screen)?.scroll ?? 0 });
    if (history.size > 64) history.delete(history.keys().next().value!);
  }, [screen, selectedItem?.id, history]);

  function selectItem(id: string, keys?: RowModifiers) {
    if (batchActions?.length && pendingSearch === undefined && selectedItem && keys && (keys.metaKey || keys.ctrlKey || keys.shiftKey)) {
      const next = selectRows(flatListItems, selectedItem.id, multi, id, keys);
      setMulti(next.ids.size > 1 ? next : undefined);
      if (!next.ids.has(id)) id = next.anchor;
    } else setMulti(undefined);
    const index = flatListItems.findIndex((item) => item.id === id);
    if (index < 0) return;
    pendingOpen.cancel();
    if (pendingSearch !== undefined && searchEdit) setSearchEdit({ ...searchEdit, choice: id });
    setSelection({ id, index });
    (searchInputRef.current ?? contentRef.current)?.focus({ preventScroll: true });
  }

  const beforeAction = useCallback(() => {
    pendingOpen.cancel();
    closeActions();
  }, [pendingOpen, closeActions]);
  const confirmAction = useCallback((entry: ViewAction) => setConfirmation({ ...entry, generation }), [generation]);
  const actions = usePluginActions({
    view, target, detached: !!tab, sessionRef, contentRef, searchInputRef, batch, selectedItem, setError,
    clearSelection, trackListChange, beforeAction, confirm: confirmAction,
  });
  const { activePrimaryAction, availableActions, footerAction, iconAction, dispatchAction, runAction } = actions;
  const footerKeys = footerAction && actionKeys(footerAction);
  const FooterIcon = footerAction?.icon && resolveIconGlyph(footerAction.icon);

  function activatePrimary() {
    if (!batch && searchable && pendingSearch !== undefined && searchEdit) {
      pendingOpen.queue(searchEdit.eventId, searchEdit.choice ?? null);
    } else if (activePrimaryAction) {
      dispatchAction(activePrimaryAction.action, activePrimaryAction.itemId);
    }
  }

  useLayoutEffect(() => {
    pendingOpen.cancel();
    const cancel = () => pendingOpen.cancel();
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, [pendingOpen, generation, summonTick]);

  useLayoutEffect(() => {
    if (overlay || !searchable || error || !searchEdit) {
      pendingOpen.cancel();
    } else if (pendingSearch === undefined && pendingOpen.take(searchEdit.eventId, selectedItem?.id)) {
      activatePrimary();
    }
  }, [overlay, view, error, searchEdit, pendingSearch, pendingOpen]);

  const configurePlugin = useCallback(() => {
    setActionMenu(null);
    void commands.openPreferences({ plugin: target.pluginId }).catch(reason => setError(errorMessage(reason)));
  }, [target.pluginId, setError]);

  const chatSessions = chat && !setupRequired ? view.sessions : undefined;
  const beamChat = chat && !setupRequired && target.pluginId === AI_CHAT_ID;
  const widgetActions = useWidgetActions(actionsOpen && bundle?.has_widgets ? target.pluginId : undefined,
    bundle?.revision, showToast, () => { restoreWidgetFocus.current = true; });
  const actionPanelEntries: ActionPanelEntry[] = useMemo(() => {
    if (beamChat) {
      return beamChatActions({ onClose: closeActions,
        detach: detachable ? () => void detach(false) : undefined, settings: configurePlugin });
    }
    const entries = availableActions.map(({ action, itemId }) =>
      toPanelEntry(action, () => dispatchAction(action, itemId)),
    );
    if (chatSessions) entries.push({
      id: "__beam_chat_history", label: t("Chat History"), group: 0, icon: HistoryIcon,
      run: () => setActionMenu("history"),
    });
    entries.push(...widgetActions);
    if (canAsk) entries.push({
      id: "__beam_ask_ai", label: sideOpen ? t("Collapse Beam AI") : "Beam AI",
      group: 98, icon: MessageSquareText, keybinding: askShortcut,
      run: () => { setActionMenu(null); toggleSide(); },
    });
    if (detachable) entries.push({
      id: "__beam_pop_out", label: popOutLabel, group: 98, icon: ExternalLink, keybinding: "mod+shift+Enter",
      run: () => { setActionMenu(null); void detach(false); },
    });
    entries.push({
      id: "__beam_configure_plugin",
      label: target.pluginId === AI_CHAT_ID ? t("Beam AI Settings…") : t("Configure Plugin…"),
      group: 99,
      icon: Settings,
      run: configurePlugin,
    });
    return entries;
  }, [availableActions, widgetActions, beamChat, chatSessions, closeActions, dispatchAction, configurePlugin, target.pluginId, detachable, detach, popOutLabel, canAsk, sideOpen, toggleSide]);

  function navigateBack(discard = false) {
    if (!active || moving || (pendingConfirmation && !discard) || pendingHandoff) return;
    pendingOpen.cancel();
    const step = backStep({
      overlay: filterOpen || !!actionMenu, selected: !!selectedIds, side: sideOpen,
      query: searchValue, presentation: tab?.presentation, canGoBack: view?.canGoBack,
      dirty: !discard && formDirty(),
    });
    switch (step) {
      case "dismiss": setFilterId(undefined); setActionMenu(null); return;
      case "deselect": setMulti(undefined); return;
      case "collapse": toggleSide(); return;
      case "clear": changeSearch(""); searchInputRef.current?.focus(); return;
      case "stay": return;
      case "confirm":
        setConfirmation({ generation, leaving: true, action: {
          id: "discard", label: t("Discard changes"), style: "destructive", confirmation: {
            title: t("Discard changes?"), description: t("Your unsaved edits will be lost."), confirmLabel: t("Discard"),
          },
        } });
        return;
      case "pop": sessionRef.current?.dispatch({ type: "pop" }); return;
      case "exit":
        if (discard && view?.recovery) {
          const current = sessionRef.current;
          void current?.discardRecovery().then(() => {
            if (current === sessionRef.current) onPop();
          }).catch(reason => setError(errorMessage(reason)));
        } else onPop();
    }
  }

  function toggleActions() {
    setFilterId(undefined);
    setActionMenu(current => current === "actions" ? null : "actions");
  }

  const handleKeyDown = usePluginKeyboard({
    enabled: active && !moving, view, overlay, hasEditor, filter, actions,
    actionsShortcut: launcherShortcuts.actions, toggleActions,
    detach: detachable ? () => void detach(false) : undefined, toggleSide: canAsk ? toggleSide : undefined,
    navigateBack, searchInputRef, focusTarget, searchValue, pendingSearch, flatListItems, selectedIndex,
    canBatch: !!batchActions?.length, batch: !!batch, setMulti, selectItem, activatePrimary,
  });

  const documentForm = view?.kind === "form" && view.layout === "document";
  const statusBadge = view?.kind === "form" ? view.statusBadge : undefined;
  const StatusIcon = statusBadge?.icon && resolveIconGlyph(statusBadge.icon);
  const badgeIcon = view?.badge?.icon ?? bundle?.icon ?? target.icon;
  const badgeLabel = view?.badge?.label ?? target.title;
  // A row can take over Enter while the list's create shortcut stays available.
  const listPrimary = view?.kind === "list" ? view.primaryAction : undefined;
  const createHint = listPrimary?.keybinding === shortcuts.new
    ? availableActions.find(({ action }) => action.id === listPrimary.id && action.keybinding === shortcuts.new)
    : undefined;
  const separateCreate = createHint && createHint.action.id !== activePrimaryAction?.action.id;
  const primaryKeys = activePrimaryAction && (hasEditor || batch
    ? actionKeys(activePrimaryAction.action) : ["↵"]);
  const commandLabel = selectedIds ? t("{0} selected", selectedIds.size) : transform && paired && !view.badge ? view.title : badgeLabel;
  const controls = view?.controls ?? [];
  const headerTools = (chat || transform) && controls.length === 1 && controls[0].kind === "combobox";
  function changeControl(controlId: string, value: string) {
    setMulti(undefined);
    const id = dispatch({ type: "control_change", controlId, value });
    if (searchable) trackListChange(id);
  }
  const tools = controls.length > 0 && <ViewTools controls={controls} run={dispatchAction}
    activeFilter={activeFilter} toggleFilter={toggleFilter} onChange={changeControl} />;
  const back = (
    <button
      type="button"
      className="icon-button ext-back-button"
      aria-label={t("Back")}
      title={hasEditor || searchValue ? t("Back (Esc)") : t("Back (Esc or Backspace)")}
      onClick={() => navigateBack()}
    >
      <ChevronLeft size={18} />
    </button>
  );
  const askButton = canAsk && <AskAIButton expanded={sideOpen} busy={sideBusy && !sideOpen} onClick={toggleSide} />;
  // Tauri's deep regions exclude interactive descendants such as inputs and buttons.
  const dragRegion = windowLock && "deep";
  const lockButton = windowLock && <WindowLock {...windowLock} />;
  const actionsLabel = chat ? t("Chat actions") : t("Actions");
  const actionsTrigger = (
    <button
      ref={actionsTriggerRef}
      disabled={!view}
      type="button"
      className={"actions-trigger" + (chat ? " icon-button" : "") + (actionsOpen ? " is-open" : "")}
      title={actionsLabel + " · " + formatShortcut(launcherShortcuts.actions)}
      aria-label={actionsLabel}
      aria-haspopup="menu"
      aria-expanded={actionsOpen || (!beamChat && actionMenu === "history")}
      aria-keyshortcuts={launcherShortcuts.actions}
      onClick={toggleActions}
    >
      {chat ? <Ellipsis size={18} aria-hidden="true" /> : <>{t("Actions")} <kbd>{formatShortcut(launcherShortcuts.actions)}</kbd></>}
    </button>
  );

  return <>
    <div ref={contentRef} inert={moving || !active} aria-busy={moving}
      onFocusCapture={event => {
        if (event.target.matches(".ext-form input,.ext-form textarea")) lastField.current = event.target;
      }}
      onBlurCapture={event => {
        if (tab && contentRef.current && event.target.matches(".ext-form input,.ext-form textarea")) {
          tab.position = capturePosition(contentRef.current, event.target);
        }
      }}
      data-inline-chat={inlineChat || undefined}
      data-composition={composed ? composed.kind : undefined}
      data-compact-list={list?.headerActions ? true : undefined}
      data-view={view?.kind} tabIndex={-1} className="ext-view" onKeyDown={handleKeyDown}
      onScrollCapture={event => {
        if (screen === undefined || !(event.target instanceof HTMLElement) || !event.target.classList.contains("ext-scroll")) return;
        history.set(screen, { id: selectedItem?.id, scroll: event.target.scrollTop });
      }}
      data-resizable={style || tab ? true : undefined} data-document={documentForm || undefined} style={style}>
      {!paired && <div className="ext-topbar" data-tauri-drag-region={dragRegion}>
        {!(tab && (panel || (view?.kind === "form" && view.editor))) && back}
        {chat && <PluginIcon icon={badgeIcon} pluginId={target.pluginId} />}

        {view?.kind === "list" || view?.kind === "grid" ? (
          <>
            <input
              ref={searchInputRef}
              type="text"
              className="ext-search-input"
              autoComplete="off"
              spellCheck={false}
              placeholder={view.searchPlaceholder ?? t("Filter…")}
              aria-label={view.searchPlaceholder ?? t("Filter items")}
              value={searchValue}
              onBlur={() => pendingOpen.cancel()}
              onChange={(event) => changeSearch(event.target.value)}
            />
            {searchValue.length > 0 && (
              <button
                type="button"
                className="icon-button"
                aria-label={t("Clear filter")}
                onClick={() => {
                  changeSearch("");
                  searchInputRef.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            )}
            {selectedItem && <span className="sr-only" role="status">{selectedItem.title}</span>}
          </>
        ) : (
          <div className="ext-topbar-title">
            <strong>{ownTitle ? target.title : view?.title ?? target.title}</strong>
            {statusBadge && <div role="status" className={`ext-form-status ext-chip ext-chip-${statusBadge.color ?? "default"}`}>
              {StatusIcon && <StatusIcon size={15} strokeWidth={2.4} aria-hidden="true" />}
              <span>{statusBadge.label}</span>
            </div>}
            {chat && badgeLabel !== view.title && (bundle?.connection_profiles.length ?? 0) <= 1 && <span>{badgeLabel}</span>}
            {!ownTitle && view?.kind === "detail" && view.subtitle && <span>{view.subtitle}</span>}
          </div>
        )}
        {mainFilter && (
          <button
            type="button"
            className={"ext-filter-trigger" + (activeFilter === mainFilter ? " is-open" : "")}
            aria-haspopup="menu"
            aria-expanded={activeFilter === mainFilter}
            onClick={event => toggleFilter(mainFilter.id, event.currentTarget)}
          >
            {(() => {
              const Icon = mainFilter.icon ? resolveIconGlyph(mainFilter.icon) : ListFilter;
              return <Icon size={14} aria-hidden="true" />;
            })()}
            <span>{mainFilter.label}</span>
            {activeFilter === mainFilter ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        )}
        {list?.headerActions?.map(action => <InlineAction key={action.id} action={action} run={dispatchAction} />)}
        {askButton}
        {beamChat && <ChatTools />}
        {chat && bundle && bundle.connection_profiles.length > 1 &&
          <Select label={t("Connection profile")} options={bundle.connection_profiles} value={bundle.connection_profiles[0]}
            disabled={!!view.stopAction}
            onChange={name => void commands.updatePlugins({ kind: "profile", id: bundle.plugin_id, operation: "select", name })
              .catch(reason => showToast(errorMessage(reason)))} />}
        {headerTools && tools}
        {showPopOut && target.pluginId !== AI_CHAT_ID && <button className={panel ? "toolbar-button" : "icon-button"}
          title={!detachable ? t("Finish or stop the reply to continue in a separate window")
            : panel ? t("Continue this conversation in a separate window.") : popOutLabel + " · " + formatShortcut("mod+shift+Enter")}
          aria-label={popOutLabel} disabled={moving || !detachable} onMouseDown={e => e.preventDefault()} onClick={() => void detach(false)}>
          <ExternalLink size={16} />{panel && popOutLabel}
        </button>}
        {beamChat && <BeamChatButtons sessions={chatSessions} drafts={drafts} inline={inlineChat} dispatch={dispatch}
          detach={detachable && !moving ? () => void detach(false) : undefined}
          menu={actionMenu} setMenu={setActionMenu} />}
        {chat && !setupRequired && actionsTrigger}
        {!beamChat && chatSessions && <History sessions={chatSessions} dispatch={dispatch} anchor={actionsTriggerRef}
          inlineDrafts={inlineChat ? drafts : undefined}
          open={actionMenu === "history"} onClose={closeActions} />}
        {documentForm && view.toolbar?.map(action => {
          const Icon = action.icon && resolveIconGlyph(action.icon);
          return <button key={action.id} type="button" className="toolbar-button ext-document-action"
            onClick={() => dispatchAction(action)}>
            {Icon && <Icon size={15} aria-hidden="true" />}
            {action.label}
          </button>;
        })}
      </div>}

      <RowMenu generation={view && hasSelectableRows(view) ? generation + ":" + screen : undefined}
        disabled={!view || !hasSelectableRows(view) || !active || !!overlay || tab?.presentation === "picker" || pendingSearch !== undefined}
        select={id => { if (!selectedIds?.has(id)) selectItem(id); }}
        actions={id => {
          const row = flatListItems.find(item => item.id === id);
          if (!row) return [];
          if (selectedIds?.has(id) && batch) return batch.map(({ action }) =>
            toPanelEntry(action, () => dispatchAction(action)));
          const unique = new Map<string, NonNullable<ListItem["primaryAction"]>>();
          for (const action of [row.primaryAction, ...(row.actions ?? []), row.openAction, row.trailingAction]) {
            if (action && !unique.has(action.id)) unique.set(action.id, action);
          }
          return [...unique.values()].sort((a, b) => (a.group ?? 0) - (b.group ?? 0))
            .map(action => toPanelEntry(action, () => dispatchAction(action, id)));
        }}>
      <section className={"launcher-body ext-body" + (actionsOpen ? " has-actions" : "")}>
        {!headerTools && !paired && tools}
        {view && view.kind !== "detail" && view.kind !== "transform" && view.kind !== "chat" &&
          view.status && <Status status={view.status} />}
        {filter.popover}

        {!view && !error && <PluginLoading title={target.title} />}

        {view?.kind === "list" && (
          <div key={screen} className={previewId ? "ext-split" : "ext-list-only"}>
            <ListBody
              changedIds={changedIds} selectedIds={selectedIds} view={view}
              selectedIndex={selectedIndex}
              onSelect={(id, keys) => {
                selectItem(id, keys);
                if (tab?.presentation === "picker") {
                  const action = primaryAction(view, flatListItems.find(item => item.id === id));
                  if (action) dispatchAction(action.action, id);
                }
              }}
              onAction={dispatchAction}
            />
            {previewId && <aside key={previewId} aria-label={t("Preview")}>
              {!view.preview?.detail.composition && <strong>{selectedItem.title}</strong>}
              {view.preview?.itemId === previewId && <DetailBody
                view={{ ...view.preview.detail, sensitiveSession: view.sensitiveSession || view.preview.detail.sensitiveSession }}
                onAction={action => dispatchAction(action, previewId)}/>}
            </aside>}
          </div>
        )}

        {view?.kind === "form" && (
          <FormBody key={screen}
            view={view}
            acknowledgedEvent={acknowledgedEvent}
            copyTemporary={async value => { await commands.pluginCopy(target.pluginId, bundle!.revision, value, true); }}
            firstInputRef={firstFormInputRef}
            urlDrafts={urlDrafts}
            onUrlDraftChange={(fieldId, value) =>
              setUrlDrafts((prev) => ({ ...prev, [fieldId]: value }))
            }
            onFieldChange={(fieldId, value) =>
              sessionRef.current?.dispatch({ type: "form_change", fieldId, value })
            }
            onAction={dispatchAction}
            onSubmit={() => { if (activePrimaryAction) dispatchAction(activePrimaryAction.action); }}
          />
        )}

        {view?.kind === "detail" && (
          <DetailBody key={screen} view={view} onAction={dispatchAction} openLink={openLink} />
        )}

        <Suspense key={chat && view.sessions ? "chat-sessions" : `lazy:${screen ?? ""}`}
          fallback={<Status status={{ kind: "loading", message: t("Loading…") }} />}>
          {chat && (setupRequired ? <div className="ext-chat ext-chat-setup">
            <div className="ext-welcome">
              <Settings size={25} aria-hidden="true" />
              <strong>{view.status?.message ?? t("Set up a connection")}</strong>
              <Button onClick={configurePlugin}>{t("Open Settings")}</Button>
            </div>
            {lockButton}
          </div> : <ChatBody view={view} toolRun={toolRun} tab={tab} drafts={drafts} initialPrompt={target.initialPrompt}
            ai={target.pluginId === AI_CHAT_ID ? { session: sessionRef } : undefined} dispatch={dispatch} run={dispatchAction} openLink={openLink}
            lockButton={lockButton} feedback={feedback} grip={tab ? null : grip} />)}
          {transform && <TransformBody view={view} dispatch={dispatch}
            panes={paired} back={<>{back}{paired && askButton}</>} onControlChange={changeControl}
            acknowledgedEvent={acknowledgedEvent} run={dispatchAction} openLink={openLink} />}
          {view?.kind === "grid" && <GridBody view={view} selectedIndex={selectedIndex} select={selectItem}
            run={dispatchAction} thumbnail={thumbnail} />}
          {view?.kind === "table" && <TableBody view={view} page={table} selectedIndex={selectedIndex}
            select={selectItem} run={dispatchAction} />}
          {view?.kind === "calendar" && <CalendarBody view={view} dispatch={event => {
            if (event.type === "date_change") { setMulti(undefined); setSelection(null); }
            return dispatch(event);
          }} selectedIndex={selectedIndex} selectedIds={selectedIds} changedIds={changedIds}
            select={selectItem} run={dispatchAction} />}
        </Suspense>

        {error && (view || stopped
          ? <Notice plugin>{error}</Notice>
          : <PluginRecovery target={target} message={error} back={onPop}
              retry={() => void sessionRef.current?.refresh(true)} />)}

        {!chat && <footer className="footer ext-footer" data-tauri-drag-region={dragRegion} data-create-hint={separateCreate || undefined}>
          <div className="ext-footer-left">
            {footerAction ? <>
              <button type="button" className="toolbar-button ext-form-action"
                title={footerAction.label} data-destructive={footerAction.style === "destructive" || undefined}
                onClick={() => dispatchAction(footerAction)}>
                {FooterIcon && <FooterIcon size={15} aria-hidden="true" />}
                <span>{footerAction.label}</span>
                {footerKeys && <kbd>{footerKeys.join(" ")}</kbd>}
              </button>
              {iconAction && <>
                <span className="footer-divider" aria-hidden="true" />
                <InlineAction action={iconAction} run={dispatchAction} />
              </>}
            </> : <span className="ext-command-pill" title={windowLock ? commandLabel + " · Drag to move Beam" : commandLabel}>
              <PluginIcon icon={badgeIcon} pluginId={target.pluginId} />
              <span className="ext-command-label">{commandLabel}</span>
            </span>}
            {feedback}
          </div>
          {grip}
          <div className="footer-actions">
            {activePrimaryAction && (
              <button
                type="button"
                className="open-button"
                onClick={activatePrimary}
              >
                <span>{activePrimaryAction.action.label}</span>
                {(documentForm || footerAction) && primaryKeys ? <kbd>{primaryKeys.join(" ")}</kbd> :
                  primaryKeys?.map((key, index) => <kbd key={index}>{key}</kbd>)}
                {createHint && !separateCreate && <kbd>{formatShortcut(shortcuts.new)}</kbd>}
              </button>
            )}
            {separateCreate && (
              <>
                <span className="footer-divider" aria-hidden="true" />
                <button type="button" className="open-button" title={createHint.action.label}
                  onClick={() => dispatchAction(createHint.action, createHint.itemId)}>
                  <span>{createHint.action.label}</span>
                  <kbd>{formatShortcut(shortcuts.new)}</kbd>
                </button>
              </>
            )}
            {activePrimaryAction && <span className="footer-divider" aria-hidden="true" />}
            {actionsTrigger}
            {lockButton}
          </div>
        </footer>}

        {actionsOpen && (
          <ActionPanel
            title={
              selectedIds ? commandLabel : view?.kind === "list" && selectedItem
                ? selectedItem.title
                : view?.title ?? target.title
            }
            compact={chat}
            actions={actionPanelEntries}
            actionsShortcut={launcherShortcuts.actions}
            triggerRef={actionsTriggerRef}
            onClose={closeActions}
          />
        )}
        {pendingHandoff && (
          <ConfirmDialog title={chat ? t("Leave Beam AI?") : t("Discard changes?")}
            description={chat ? t("Opening this plugin stops active replies and discards unsent drafts.") : t("Opening this plugin discards your unsaved changes.")}
            confirmLabel={chat ? t("Leave and Open") : t("Discard and Open")} returnFocus={focusTarget}
            onCancel={() => setPendingHandoff(undefined)}
            onConfirm={() => void sessionRef.current?.discardRecovery().then(pendingHandoff).catch(reason => setError(errorMessage(reason)))} />
        )}
        {pendingConfirmation?.action.confirmation && (
          <ConfirmDialog {...pendingConfirmation.action.confirmation} returnFocus={focusTarget}
            neutral={!!pendingConfirmation.itemIds && pendingConfirmation.action.style !== "destructive"}
            onCancel={() => setConfirmation(null)}
            onConfirm={() => {
              setConfirmation(null);
              if (pendingConfirmation.leaving) navigateBack(true);
              else runAction(pendingConfirmation, true);
            }}>
            {reviewIds && <div className="ext-batch-review">
              {flatListItems.filter(row => reviewIds.has(row.id)).map(row =>
                <div key={row.id}>{row.title}{row.batchNote && <small>{row.batchNote}</small>}</div>)}
            </div>}
          </ConfirmDialog>
        )}
      </section>
      </RowMenu>
    </div>
    {canAsk && bundle && view && side !== "new" && <SideChat
      pluginId={target.pluginId} name={bundle.name} kind={view.kind} open={sideOpen}
      placeholder={view.aiPlaceholder}
      panel={sidePanel} tab={tab} actionsShortcut={launcherShortcuts.actions}
      onTransferred={hasOtherDrafts => {
        if (!tab && !hasOtherDrafts && !hasUnsavedWork(true)) onTransferred?.();
        else toggleSide();
      }}
      active={active && !moving} toggle={toggleSide} onBusy={setSideBusy} onToast={showToast} />}
  </>;
}
