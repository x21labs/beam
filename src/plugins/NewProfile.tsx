import { t } from "../i18n.ts";
import { useState } from "react";
import type { Control, Field, ModuleInfo } from "../bindings";
import { Alert, Button, Input, Select, Switch } from "../ui/controls";
import { resolveEndpoint } from "./endpoint";
import { ApiKeyInput } from "./PluginAccess";
import type { State } from "./usePlugins";

export function NewProfile({ state, module, profile, onClose }: {
  state: State;
  module: ModuleInfo;
  profile: Extract<Control, { kind: "profiles" }>;
  onClose: (saved: boolean) => void;
}) {
  const first = !profile.options.length;
  const [name, setName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const disabled = state.busy || saving;
  const duplicate = profile.options.some(row => row.name.toLowerCase() === name.trim().toLowerCase());
  const fields = module.fields.filter(field => field.control.kind !== "profiles" &&
    (field.control.kind !== "proxy" || draft["network.proxy"] === "Custom"));
  const endpoint = fields.find(field => field.control.kind === "endpoint");
  const url = endpoint && draft[endpoint.key]?.trim();
  const target = url && profile.endpoint_suffix ? resolveEndpoint(url, profile.endpoint_suffix) : url;
  const complete = name.trim() && !duplicate && target && fields.every(field =>
    (field.control.kind !== "text" && field.control.kind !== "proxy") || draft[field.key]?.trim());

  async function save() {
    if (!complete || disabled || !endpoint || !target) return;
    const values: Record<string, string> = {};
    for (const field of fields) {
      const value = draft[field.key]?.trim();
      if (value) values[field.key] = value;
    }
    values[endpoint.key] = target;
    setSaving(true);
    const saved = await state.update({ kind: "create_profile", id: module.id, revision: module.plugin_revision,
      name: name.trim(), values, api_key: apiKey.trim() });
    if (saved) onClose(true);
    else setSaving(false);
  }

  function renderField({ key, control, label }: Field) {
    const value = draft[key] ?? "";
    const change = (next: string) => setDraft(previous => ({ ...previous, [key]: next }));
    const isUrl = control.kind === "endpoint" || control.kind === "proxy";
    const isBaseUrl = control.kind === "endpoint" && !!profile.endpoint_suffix;
    return <div className="plugin-row" key={key} data-base-url={isBaseUrl || undefined}
      data-endpoint={(isUrl && !isBaseUrl) || undefined}>
      <span>{label}</span>
      {control.kind === "select" ?
        <Select label={label} options={control.options} value={value || control.options[0]} disabled={disabled} onChange={change}/> :
        control.kind === "toggle" ?
          <Switch aria-label={label} checked={value === "true"} disabled={disabled} onCheckedChange={v => change(String(v))}/> :
          <Input aria-label={label} value={value} disabled={disabled} autoComplete="off"
            type={isUrl ? "url" : control.kind === "number" ? "number" : "text"}
            min={control.kind === "number" ? control.min : undefined} max={control.kind === "number" ? control.max : undefined}
            placeholder={control.kind === "proxy" ? "http://127.0.0.1:8080" :
              control.kind === "endpoint" ? "https://example.com/v1" : key === "network.timeout" ? "90" : label}
            onChange={event => change(event.target.value)}/>}
      {control.kind === "endpoint" && url && !target && <small role="alert">{t("Enter a valid HTTP or HTTPS URL.")}</small>}
    </div>;
  }

  return <form className="plugin-section" onSubmit={event => { event.preventDefault(); void save(); }}
    onKeyDown={event => {
      if (!first && event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing && !disabled) {
        event.preventDefault();
        event.stopPropagation();
        onClose(false);
      }
    }}>
    <h2 className="preferences-section-label">{first ? t("Create your first profile") : t("New Profile")}</h2>
    <div className="preference-card">
      <div className="plugin-row">
        <span>{t("Profile name")}</span>
        <Input autoFocus autoComplete="off" aria-label={t("Profile name")} placeholder={t("Profile name")} maxLength={48}
          aria-invalid={duplicate} value={name} disabled={disabled} onChange={event => setName(event.target.value)}/>
        {duplicate && <small role="alert">{t("That profile name is already in use.")}</small>}
      </div>
      {fields.filter(f => !f.key.startsWith("network.")).map(renderField)}
      {module.enabled && <div className="plugin-row" data-endpoint>
        <span>{profile.api_key_label} <span className="key-optional">{t("Optional")}</span></span>
        <ApiKeyInput label={profile.api_key_label} value={apiKey} onChange={setApiKey} disabled={disabled}/>
      </div>}
    </div>
    <section className="plugin-section">
      <h2 className="preferences-section-label">{t("HTTP requests")}</h2>
      <div className="preference-card">{fields.filter(f => f.key.startsWith("network.")).map(renderField)}</div>
    </section>
    {state.error && <Alert>{state.error}</Alert>}
    <div className="grant-actions profile-save">
      {!first && <Button type="button" variant="ghost" disabled={disabled} onClick={() => onClose(false)}>{t("Cancel")}</Button>}
      <Button type="submit" disabled={disabled || !complete}>{saving ? t("Saving…") : t("Save Profile")}</Button>
    </div>
  </form>;
}
