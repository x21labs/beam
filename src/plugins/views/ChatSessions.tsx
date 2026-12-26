import { t, locale } from "../../i18n.ts";
import { formatShortcut } from "../../shortcuts";
import { Popover } from "@base-ui/react/popover";
import type { ActionPanelEntry } from "../../ActionPanel";
import type { Drafts } from "../../ai/chatDraft";
import type { ActionItem, ChatSessions } from "@beam/plugin-sdk";
import { agentRequest } from "../../ai/access";
import { historyScope } from "../../ai/history";
import { Pin, PinOff, Archive, ArchiveRestore, Check, ExternalLink, History as HistoryIcon, LoaderCircle, Pencil, Settings, SquarePen, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Button, ConfirmDialog, Input, MenuItem, OverflowMenu } from "../../ui/controls";
import type { Dispatch, Run } from "../components/ViewTools";

const date = () => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export type ChatMenu = "actions" | "history" | null;

export function BeamChatButtons({ sessions, drafts, inline, detach, dispatch, menu, setMenu }: {
  sessions?: ChatSessions; drafts: Drafts; dispatch: Dispatch; setMenu: (menu: ChatMenu) => void;
  inline: boolean; detach?: () => void; menu: ChatMenu;
}) {
  const historyTrigger = useRef<HTMLButtonElement>(null);
  function newChat() {
    setMenu(null);
    // Only the host knows which blank conversations already have unsent drafts.
    const blank = sessions?.items.find(item => !item.updatedAt && !drafts.has(item.id));
    dispatch({ type: "action", actionId: blank ? "select" : "new", itemId: blank?.id ?? sessions?.activeId });
  }
  function openHistory() {
    dispatch({ type: "action", actionId: "history" });
    setMenu("history");
  }
  return <>
    <button type="button" className="icon-button" title={t("New Chat")} aria-label={t("New Chat")}
      onMouseDown={event => event.preventDefault()} onClick={newChat}>
      <SquarePen size={16} aria-hidden/>
    </button>
    {sessions && <History sessions={sessions} dispatch={dispatch} inlineDrafts={inline ? drafts : undefined}
      aiDrafts={drafts} anchor={historyTrigger} open={menu === "history"} onOpen={openHistory}
      onClose={() => setMenu(null)} />}
    {inline && <button type="button" className="icon-button" aria-label={t("Open in Separate Window")}
      title={detach ? t("Open in Separate Window") + " · " + formatShortcut("mod+shift+Enter")
        : t("Finish or stop the reply to continue in a separate window")}
      disabled={!detach} onMouseDown={event => event.preventDefault()}
      onClick={() => { setMenu(null); detach?.(); }}>
      <ExternalLink size={16} aria-hidden/>
    </button>}
  </>;
}

export function beamChatActions({ onClose, detach, settings }: {
  onClose: () => void; detach?: () => void; settings: () => void;
}): ActionPanelEntry[] {
  const entries: ActionPanelEntry[] = [];
  if (detach) entries.push({
    id: "detach", label: t("Open in Separate Window"), icon: ExternalLink, group: 1, keybinding: "mod+shift+Enter",
    run: () => { onClose(); detach(); },
  });
  entries.push({
    id: "settings", label: t("Beam AI Settings…"), icon: Settings, group: 2,
    run: () => { onClose(); settings(); },
  });
  return entries;
}

type ChatItem = ChatSessions["items"][number];

export function History({ sessions, dispatch, inlineDrafts, anchor, open, onOpen, onClose, aiDrafts }: {
  sessions: ChatSessions; dispatch: Dispatch; inlineDrafts?: Drafts; aiDrafts?: Drafts;
  anchor: RefObject<HTMLButtonElement | null>; open: boolean; onOpen?: () => void; onClose: () => void;
}) {
  const scope = aiDrafts && historyScope(sessions);
  const [archived, setArchived] = useState(false);
  const [edit, setEdit] = useState<{ item: ChatItem; action: ActionItem }>();
  const [title, setTitle] = useState("");
  const [selection, setSelection] = useState<Set<string>>();
  const [batch, setBatch] = useState<ChatItem[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const activity = (item: ChatItem) => item.lastActiveAt ?? item.updatedAt;
  const items = open ? sessions.items.filter(item => (item.updatedAt || inlineDrafts?.has(item.id)) && (item.state === "archived") === archived)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || activity(b) - activity(a)) : [];
  const eligible = (item: ChatItem) => !!item.updatedAt && !item.busy && !aiDrafts?.has(item.id);
  const selectable = items.filter(eligible);
  const unpinned = selectable.filter(item => !item.pinned);
  const selected = selectable.filter(item => selection?.has(item.id));
  const all = unpinned.length > 0 && unpinned.every(item => selection?.has(item.id));
  const rename = sessions.rename;
  const move = archived ? sessions.restore : sessions.archive;
  const Move = archived ? ArchiveRestore : Archive;
  const renaming = !!edit && edit.action.id === sessions.rename?.id;
  useEffect(() => {
    if (open) setError("");
    if (open && scope) void agentRequest("history.sweep").catch(reason => setError(String(reason)));
    if (!open) setSelection(undefined);
  }, [open, scope]);
  useEffect(() => {
    setBatch(undefined);
    setSelection(undefined);
    setEdit(undefined);
    setError("");
  }, [scope]);

  function choose(action: ActionItem, item: ChatItem) {
    if (scope && action === sessions.delete) {
      setBatch([item]);
      setError("");
      return;
    }
    onClose();
    if (action === sessions.rename || action.confirmation || action === sessions.delete) {
      setTitle(item.title);
      setEdit({ action, item });
    } else {
      dispatch({ type: "action", actionId: action.id, itemId: item.id, payload: action.payload });
    }
  }
  function confirm() {
    if (!edit || (renaming && !title.trim())) return;
    dispatch({ type: "action", actionId: edit.action.id, itemId: edit.item.id,
      payload: renaming ? title.trim() : edit.action.payload, confirmed: true });
    setEdit(undefined);
  }
  async function remove() {
    if (!batch || !scope || busy) return;
    setError("");
    setBusy(true);
    try {
      await agentRequest("history.delete", { scope, archived, confirmed: true,
        ids: batch.map(item => item.id), pinned: batch.filter(item => item.pinned).map(item => item.id) });
      setBatch(undefined);
      setSelection(undefined);
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }
  function toggle(ids: string[], checked: boolean) {
    const next = new Set(selection);
    for (const id of ids) checked ? next.add(id) : next.delete(id);
    setSelection(next);
  }
  return <>
    <Popover.Root open={open && !batch} onOpenChange={(next, details) => {
      if (next) return onOpen?.();
      if (batch) { details.cancel(); return; }
      if (selection && details.reason === "escape-key") {
        details.cancel();
        setSelection(undefined);
      } else onClose();
    }}>
      {onOpen && <Popover.Trigger ref={anchor} className="icon-button" title={t("Chat History")} aria-label={t("Chat History")}>
        <HistoryIcon size={17} aria-hidden/>
      </Popover.Trigger>}
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} align="end" side="bottom" sideOffset={5} className="ext-chat-position">
          <Popover.Popup finalFocus={batch ? false : anchor} className="ext-chat-popover ext-chat-history">
            <div className="ext-history-heading">
              <Popover.Title>{t("Chat history")}</Popover.Title>
              {scope && <button type="button" className="toolbar-button" disabled={!selection && !selectable.length}
                onClick={() => setSelection(selection ? undefined : new Set())}>{selection ? t("Cancel") : t("Select")}</button>}
            </div>
            <div className="ext-history-filters">
              <button aria-pressed={!archived} onClick={() => { setArchived(false); setSelection(undefined); }}>{t("Recent")}</button>
              <button aria-pressed={archived} onClick={() => { setArchived(true); setSelection(undefined); }}>{t("Archived")}</button>
            </div>
            {selection && <div className="ext-history-select">
              <label title={t("Pinned chats must be selected individually")}>
                <input type="checkbox" checked={all} disabled={!unpinned.length}
                  onChange={e => toggle(unpinned.map(item => item.id), e.target.checked)} /> {t("Select All")} </label>
              <span aria-live="polite">{selected.length} {t("selected")}</span>
            </div>}
            {error && !batch && <div role="alert" className="ext-history-error">{error}</div>}
            <div className="ext-history-list" key={String(archived)}>
              {!items.length && <p>{archived ? t("No archived chats") : t("No saved chats yet")}</p>}
              {items.map(item => {
                const label = (!item.updatedAt && inlineDrafts?.get(item.id)?.text.trim()) || item.title;
                const PinIcon = item.pinned ? PinOff : Pin;
                const content = <>
                  <span dir="auto">{label}</span>
                  <small>{archived && !selection ? t("Restore · ") : ""}{item.updatedAt ? date().format(activity(item)) : t("Unsent")}</small>
                </>;
                return <div key={item.id} className="ext-history-row">
                  {selection ? <label className="ext-history-check">
                    <input type="checkbox" aria-label={label} disabled={!eligible(item)}
                      checked={eligible(item) && selection.has(item.id)} onChange={e => toggle([item.id], e.target.checked)} />
                    <span className="ext-history-open">{content}</span>
                  </label> : <button className="ext-history-open" title={item.title}
                    onClick={() => choose(archived ? sessions.restore : sessions.select, item)}>{content}</button>}
                  {item.pinned && <Pin size={13} aria-label={t("Pinned")} />}
                  {item.busy && <LoaderCircle size={13} className="spin" aria-label={t("Generating")} />}
                  {item.id === sessions.activeId && <Check size={14} aria-label={t("Current chat")} />}
                  {!selection && !!item.updatedAt && <OverflowMenu label={t("Manage chat “") + item.title + "”"}>
                    {scope && <MenuItem onClick={() => dispatch({ type: "action", actionId: item.pinned ? "unpin" : "pin", itemId: item.id })}>
                      <PinIcon size={14} /> {item.pinned ? t("Unpin") : t("Pin")}
                    </MenuItem>}
                    {rename && <MenuItem onClick={() => choose(rename, item)}>
                      <Pencil size={14} /> {t("Rename")} </MenuItem>}
                    <MenuItem onClick={() => choose(move, item)}>
                      <Move size={14} /> {archived ? t("Restore") : t("Archive")}
                    </MenuItem>
                    <MenuItem className="danger" disabled={!!scope && !eligible(item)} onClick={() => choose(sessions.delete, item)}>
                      <Trash2 size={14} /> {t("Delete")} </MenuItem>
                  </OverflowMenu>}
                </div>;
              })}
            </div>
            {selection && <div className="ext-history-delete">
              <Button variant="destructive" disabled={!selected.length} onClick={() => { setError(""); setBatch(selected); }}>
                <Trash2 size={14} /> {t("Delete Selected")} </Button>
            </div>}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
    {batch && <ConfirmDialog title={batch.length === 1 ? t("Delete chat?") : t("Delete {0} chats?", batch.length)}
      description={(batch.length === 1 ? t("“{0}” will be permanently deleted.", batch[0].title) : t("These chats will be permanently deleted from this profile.")) +
        (batch.some(item => item.pinned) ? t(" Your selection includes pinned chats.") : "") + " " + t("This cannot be undone.")}
      confirmLabel={batch.length === 1 ? t("Delete") : t("Delete Selected")} busy={busy} error={error}
      onCancel={() => { setBatch(undefined); setError(""); }} onConfirm={() => void remove()} />}
    {edit && <ConfirmDialog
      title={renaming ? t("Rename chat") : edit.action.confirmation?.title ?? t("Delete chat?")}
      description={renaming ? t("Choose a title for this conversation.")
        : "“" + edit.item.title + "” — " + (edit.action.confirmation?.description ?? t("This cannot be undone."))}
      neutral={renaming} confirmLabel={renaming ? t("Save") : edit.action.confirmation?.confirmLabel ?? t("Delete")}
      initialFocus={renaming ? input : undefined} returnFocus={anchor}
      confirmDisabled={renaming && (!title.trim() || title.trim() === edit.item.title)}
      onCancel={() => setEdit(undefined)} onConfirm={confirm}>
      {renaming && <Input ref={input} className="ext-history-title" aria-label={t("Chat title")}
        maxLength={100} value={title} onChange={event => setTitle(event.target.value)}
        onFocus={event => event.currentTarget.select()} />}
    </ConfirmDialog>}
  </>;
}

export function SessionTabs({ sessions, run }: { sessions: ChatSessions; run: Run }) {
  const current = useRef<HTMLDivElement>(null);
  const tabs = sessions.items.filter(item => item.state === "open");
  useLayoutEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [sessions.activeId, tabs.length]);

  if (tabs.length === 0 || (tabs.length === 1 && !tabs[0].updatedAt)) return null;
  return <nav className="ext-session-tabs" aria-label={t("Open chats")} onWheel={event => {
    if (!event.deltaX && !event.shiftKey) event.currentTarget.scrollLeft += event.deltaY;
  }}>
    {tabs.map(item => {
      const selected = item.id === sessions.activeId;
      return <div className="ext-session-tab" key={item.id} ref={selected ? current : undefined}
        data-current={selected || undefined}>
        <button aria-current={selected || undefined} title={item.title}
          onClick={() => run(sessions.select, item.id)}>
          {item.busy && <LoaderCircle size={12} className="spin" />}
          <span dir="auto">{item.title}</span>
        </button>
        <button title={sessions.close.label}
          aria-label={sessions.close.label + " " + item.title} onClick={() => run(sessions.close, item.id)}>
          <X size={12} />
        </button>
      </div>;
    })}
  </nav>;
}
