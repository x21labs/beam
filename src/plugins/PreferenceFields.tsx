import { t } from "../i18n.ts";
import { useState } from "react";
import type { Field } from "../bindings";
import { Input, Select, Switch } from "../ui/controls";
import { endpointBase, resolveEndpoint } from "./endpoint";

function Editable({ label, value, save, range, placeholder, disabled }: {
  label: string; value: string; save: (value: string) => void;
  range?: { min: number; max: number }; placeholder?: string; disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  return <Input className="plugin-input" aria-label={label} type={range ? "number" : "text"}
    min={range?.min} max={range?.max} value={draft ?? value} placeholder={placeholder} disabled={disabled}
    onChange={(event) => setDraft(event.target.value)}
    onBlur={() => {
      if (draft !== undefined && draft !== value) save(draft);
      setDraft(undefined);
    }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter") event.currentTarget.blur();
      if (event.key === "Escape") {
        event.preventDefault();
        setDraft(undefined);
      }
    }} />;
}

export function BaseUrl({ field, suffix, save, disabled }: {
  field: Field; suffix: string; save: (value: string) => void; disabled: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  const [rejected, setRejected] = useState(false);
  const value = endpointBase(field.value, suffix);
  return <label className="plugin-row" data-base-url>
    <span>{field.label}</span>
    <Input aria-label={field.label} value={draft ?? value} disabled={disabled} type="url"
      autoCapitalize="off" autoComplete="off" spellCheck={false}
      placeholder="https://example.com/v1" onChange={event => {
        setRejected(false);
        setDraft(event.target.value);
      }}
      onBlur={() => {
        if (draft === undefined) return;
        const request = draft.trim() === value ? field.value : resolveEndpoint(draft, suffix);
        setRejected(!request);
        if (request && request !== field.value) save(request);
        setDraft(undefined);
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") { event.preventDefault(); setDraft(undefined); }
      }}/>
    {rejected && <small role="alert">{t("Invalid URL. Beam kept the previous address.")}</small>}
  </label>;
}

export function Setting({ field, save, disabled }: { field: Field; save: (value: string) => void; disabled: boolean }) {
  const { label, value, control } = field;
  return (
    <div className="plugin-row" data-endpoint={control.kind === "endpoint" || control.kind === "proxy" || undefined}>
      <span>{label}
        {control.kind === "endpoint" && <small>{t("Use the complete URL. HTTP sends messages and API keys without encryption.")}</small>}
        {control.kind === "proxy" && <small>{t("Use HTTP or HTTPS without credentials. Local loopback requests always connect directly.")}</small>}
        {field.key === "network.proxy" && <small>{t("Automatic uses system settings. Direct bypasses proxies.")}</small>}
      </span>
      {control.kind === "toggle" ?
        <Switch aria-label={label} checked={value === "true"} disabled={disabled}
          onCheckedChange={(checked) => save(String(checked))} /> :
        control.kind === "select" ?
          <Select label={label} options={control.options} value={value} onChange={save} disabled={disabled} /> :
          <Editable label={label} value={value} save={save} disabled={disabled}
            placeholder={control.kind === "proxy" ? "http://127.0.0.1:8080" : undefined}
            range={control.kind === "number" ? control : undefined} />}
    </div>
  );
}
