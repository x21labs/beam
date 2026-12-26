import { t } from "../i18n.ts";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Control, ProfileSummary } from "../bindings";
import { Badge, Button, MenuItem, OverflowMenu, Input } from "../ui/controls";
import type { State } from "./usePlugins";

type Edit = { operation: "rename" | "delete"; target: ProfileSummary };
const notices = { get rename() { return t("Profile renamed"); }, get delete() { return t("Profile deleted"); } };

export function ConnectionProfiles({ state, id, label, profile, notify, creating, onAdd, activeAction }: {
  activeAction?: ReactNode;
  creating: boolean;
  onAdd: () => void;
  state: State;
  id: string;
  label: string;
  profile: Extract<Control, { kind: "profiles" }>;
  notify: (message: string) => void;
}) {
  const [edit, setEdit] = useState<Edit>();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const disabled = state.busy || saving || creating;
  const rows = [...profile.options].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) || a.id.localeCompare(b.id));
  const trimmed = name.trim();
  const duplicate = edit && edit.operation !== "delete" &&
    rows.some(row => row.id !== edit.target.id && row.name.toLowerCase() === trimmed.toLowerCase());

  async function change(action: Edit | { operation: "select"; target: ProfileSummary }) {
    if (disabled) return;
    setSaving(true);
    const { operation, target } = action;
    const saved = await state.update({ kind: "profile", id, operation, profile_id: target.id,
      name: operation === "select" || operation === "delete" ? target.name : trimmed });
    if (saved && operation !== "select") {
      setEdit(undefined);
      notify(notices[operation]);
    }
    setSaving(false);
  }

  const editor = edit && <form key={edit.target.id} className="plugin-row profile-editor"
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing && !disabled) {
        event.preventDefault();
        event.stopPropagation();
        setEdit(undefined);
      }
    }}
    onSubmit={event => {
      event.preventDefault();
      if (edit.operation === "delete" || (trimmed && !duplicate && trimmed !== edit.target.name)) void change(edit);
    }}>
    {edit.operation === "delete" ? <span>{t("Delete “")}{edit.target.name}{t("” and its saved API key?")}</span> :
      <Input aria-label={t("Profile name")} placeholder={t("Profile name")} maxLength={48} autoFocus
        aria-invalid={!!duplicate} value={name} disabled={disabled} onChange={event => setName(event.target.value)} />}
    <div className="grant-actions">
      <Button type="button" variant="ghost"
        disabled={disabled} onClick={() => setEdit(undefined)}>{t("Cancel")}</Button>
      <Button type="submit" autoFocus={edit.operation === "delete"} variant={edit.operation === "delete" ? "destructive" : "default"}
        disabled={disabled || (edit.operation !== "delete" && (!trimmed || duplicate || trimmed === edit.target.name))}>
        {edit.operation === "delete" ? t("Delete") : t("Save")}
      </Button>
    </div>
    {duplicate && <small role="alert">{t("That profile name is already in use.")}</small>}
  </form>;

  return <section className="plugin-section">
    <div className="scope-section-header">
      <h2 className="preferences-section-label">{label}</h2>
      {!creating && <button type="button" className="text-button profile-add" disabled={disabled || !!edit}
        onClick={onAdd}><Plus size={13}/> {t("Add Profile")}</button>}
    </div>
    <div className="preference-card">
      {rows.map(row => {
        if (row.id === edit?.target.id) return editor;
        const active = profile.id === row.id;
        return <div key={row.id} className="plugin-row profile-row">
          <button className="profile-select" type="button" disabled={disabled || !!edit} aria-pressed={active}
            onClick={() => { if (!active) void change({ operation: "select", target: row }); }}>
            <span>{active && <Check size={15}/>}</span>
            <span title={row.name}>{row.name}{row.summary && <small title={row.summary}>{row.summary}</small>}</span>
            {active && <Badge accent>{t("Active")}</Badge>}
          </button>
          {active && !creating && activeAction}
          <OverflowMenu label={t("Manage ") + row.name} disabled={disabled || !!edit}>
            <MenuItem onClick={() => { setName(row.name); setEdit({ operation: "rename", target: row }); }}>
              <Pencil size={14}/> {t("Rename")} </MenuItem>
            <MenuItem className="danger" disabled={rows.length === 1}
              onClick={() => setEdit({ operation: "delete", target: row })}>
              <Trash2 size={14}/> {t("Delete")} </MenuItem>
          </OverflowMenu>
        </div>;
      })}
    </div>
  </section>;
}
