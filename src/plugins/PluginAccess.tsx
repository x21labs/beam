import { t } from "../i18n.ts";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { Eye, EyeOff, FolderOpen, FolderInput, Unplug } from "lucide-react";
import { commands, type ModuleInfo } from "../bindings";
import { displayPath } from "../displayPath";
import { errorMessage } from "../preferences-client";
import { Alert, Button, Input } from "../ui/controls";

const permissionsInfo: Record<string, string[]> = {
  get network() { return [t("Network"), t("Connect to the configured endpoint or approved domains")]; },
  get "calendar:read"() { return [t("Calendar"), t("Read attached iCalendar files")]; },
  get "notes:folder"() { return [t("Notes folder"), t("Create subfolders and read, edit, move and trash Markdown files in a folder you choose")]; },
  get reminders() { return [t("Reminders"), t("Show scheduled desktop reminders while Beam is running")]; },
  get storage() { return [t("Local storage"), t("Save data locally")]; },
  get "files:pick"() { return [t("File picker"), t("Pick files")]; },
  get "files:open"() { return [t("Open files"), t("Open files and show thumbnails")]; },
  get "search:live"() { return [t("Live search"), t("Read text typed in launcher search when allowed")]; },
  get clipboard() { return [t("Clipboard"), t("Copy text to the clipboard")]; },
  get open_url() { return [t("Open URLs"), t("Open URLs")]; },
};

export function permissionName(permission: string) {
  return permissionsInfo[permission]?.[0] ?? permission;
}

function permissionLabel(permission: string) {
  return permissionsInfo[permission]?.[1] ?? permission;
}

export function Permissions({ permissions, update }: { permissions: string[]; update?: string[] }) {
  const added = update?.filter(permission => !permissions.includes(permission)) ?? [];
  if (!permissions.length && !added.length) return null;
  return <section className="plugin-section">
    <h2 className="preferences-section-label">{t("Permissions")}</h2>
    <ul className="plugin-permissions">
      {permissions.map(permission => <li key={permission}>{permissionLabel(permission)}</li>)}
      {added.map(permission => <li key={permission}><strong>{t("New in update")}</strong> · {permissionLabel(permission)}</li>)}
    </ul>
  </section>;
}

export function PluginAccess({ module, notify, onKeyChange }: { module: ModuleInfo; notify: (message: string) => void; onKeyChange?: () => void }) {
  const profile = module.fields.find(field => field.control.kind === "profiles")?.control;
  const profileId = profile?.kind === "profiles" ? profile.id : "";
  const keyLabel = profile?.kind === "profiles" ? profile.api_key_label : "";
  return <>
    {!!module.network_domains.length && <section className="plugin-section">
      <h2 className="preferences-section-label">{profileId ? <>{keyLabel} <span className="key-optional">{t("Optional")}</span></> : t("Network access")}</h2>
      {(!module.enabled || !profileId) && <p className="plugin-section-hint">{module.enabled
        ? t("Allow each domain separately. Updating the plugin requires a new approval.")
        : t("Enable the plugin to manage connections.")}</p>}
      {module.enabled && <div className="preference-card">
        {module.network_domains.map(domain =>
          <NetworkGrant key={module.id + ":" + module.plugin_revision + ":" + profileId + ":" + domain} module={module} domain={domain}
            profileId={profileId} keyLabel={keyLabel} notify={notify} onKeyChange={onKeyChange}/>)}
      </div>}
    </section>}
    {module.permissions.includes("notes:folder") && <NotesFolder key={module.id} id={module.id} />}
  </>;
}

export function ApiKeyInput({ label, value, onChange, disabled, connected }: {
  label: string; value: string; onChange: (value: string) => void; disabled: boolean; connected?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const [cleared, setCleared] = useState(false);
  const showSaved = connected && !value && !cleared;
  useEffect(() => { if (!value) setRevealed(false); }, [value]);
  return <div className="profile-key">
    <Input type={revealed ? "text" : "password"} autoComplete="off" autoCapitalize="off" spellCheck={false}
      aria-label={showSaved ? t("{0} saved", label) : label} disabled={disabled} maxLength={2048}
      placeholder={connected ? "" : t("Enter API key")}
      value={showSaved ? "••••••••••••••••" : value}
      onFocus={event => { if (showSaved) event.currentTarget.select(); }}
      onBlur={() => setCleared(false)}
      onChange={event => {
        // A click can move the caret inside the mask before typing or pasting.
        const next = showSaved ? event.target.value.replaceAll("•", "") : event.target.value;
        setCleared(!next);
        onChange(next);
      }} />
    <button type="button" className="icon-button" aria-label={revealed ? t("Hide API key") : t("Show API key")}
      disabled={disabled || !value} onClick={() => setRevealed(!revealed)}>
      {revealed ? <EyeOff size={14}/> : <Eye size={14}/>}
    </button>
  </div>;
}

function NetworkGrant({ module, domain, profileId, keyLabel, notify, onKeyChange }: {
  onKeyChange?: () => void;
  module: ModuleInfo; domain: string; profileId: string; keyLabel: string; notify: (message: string) => void;
}) {
  const [connected, setConnected] = useState<boolean>();
  const [token, setToken] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const oauth = module.oauth?.domain === domain ? module.oauth : null;

  async function change(operation: "status" | "save" | "remove" | "oauth") {
    setBusy(true);
    setError("");
    try {
      setConnected(await commands.pluginNetworkGrant(module.id, module.plugin_revision, domain, profileId,
        operation, operation === "save" ? token.trim() : ""));
      setToken("");
      setEditing(false);
      if (profileId && operation === "save") {
        onKeyChange?.();
        notify(t("API key saved"));
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void change("status"); }, []);

  if (profileId) return <div className="network-grant">
    {connected === undefined ? <div className="plugin-row">
      <span>{busy ? t("Checking for a saved key…") : t("Key status unavailable")}</span>
      {!busy && <Button variant="ghost" onClick={() => void change("status")}>{t("Retry")}</Button>}
    </div> : <form className="plugin-row" onSubmit={event => {
      event.preventDefault();
      if (!busy && token.trim()) void change("save");
    }}>
      <ApiKeyInput label={keyLabel} value={token} onChange={value => { setToken(value); setError(""); }}
        disabled={busy} connected={connected}/>
      <Button type="submit" disabled={busy || !token.trim()}>{t("Save")}</Button>
    </form>}
    {error && <Alert>{error}</Alert>}
  </div>;

  return <div className="network-grant">
    <div className="plugin-row">
      <span>{domain}<small>{connected === undefined ? busy ? t("Checking access…") : t("Status unavailable")
        : connected ? t("Allowed for this version") : t("Not connected")}</small></span>
      <div className="grant-actions">
        {connected === undefined ? <Button disabled={busy} onClick={() => void change("status")}>{t("Retry")}</Button>
          : connected ? <Button disabled={busy} onClick={() => void change("remove")}>{t("Disconnect")}</Button>
          : !editing && <>
            <Button variant="ghost" disabled={busy} onClick={() => setEditing(true)}>{t("Use token")}</Button>
            <Button disabled={busy} aria-label={t("Allow ") + domain} onClick={() => void change("save")}>{t("Allow")}</Button>
          </>}
      </div>
    </div>
    {editing && <form className="grant-actions grant-token" onSubmit={event => {
      event.preventDefault();
      if (!busy && token.trim()) void change("save");
    }}>
      <Input type="password" autoFocus autoComplete="off" disabled={busy} aria-label={t("Bearer token for ") + domain}
        placeholder={t("Bearer token")} maxLength={2048} value={token} onChange={e => setToken(e.target.value)} />
      <Button type="button" variant="ghost" disabled={busy} onClick={() => {
        setToken(""); setEditing(false); setError("");
      }}>{t("Cancel")}</Button>
      <Button type="submit" disabled={busy || !token.trim()}>{t("Save and allow")}</Button>
      <small>{t("Saved in your system credential store for this destination. Disconnect to remove it.")}</small>
    </form>}
    {oauth && connected === false && !editing && <div className="plugin-row">
      <span>{t("Sign in via")} {new URL(oauth.authorizeUrl).hostname}
        <small>{t("Exchange at")} {new URL(oauth.tokenUrl).hostname} · {oauth.scopes.join(", ")}</small>
      </span>
      <Button disabled={busy} onClick={() => void change("oauth")}>{t("Sign in")}</Button>
    </div>}
    {error && <Alert>{error}</Alert>}
  </div>;
}

function NotesFolder({ id }: { id: string }) {
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => void commands.notesFolder(id, "status").then(setPath, reason => setError(errorMessage(reason)));
    refresh();
    const stop = listen("beam://notes-changed", refresh);
    return () => { void stop.then(remove => remove()); };
  }, [id]);
  async function change(action: "disconnect" | "choose") {
    setBusy(true);
    setError("");
    try {
      const next = await commands.notesFolder(id, action);
      if (next || action === "disconnect") setPath(next);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  return <section className="plugin-section">
    <h2 className="preferences-section-label">{t("Notes folder")}</h2>
    <div className="preference-card notes-folder">
      <div className="notes-folder-path">
        <FolderOpen size={17} aria-hidden="true" />
        <span>{path ? displayPath(path) : t("No folder connected")}</span>
      </div>
      <div className="notes-folder-actions">
        <Button disabled={busy} onClick={() => void change("choose")}>
          <FolderInput size={14} /> {path ? t("Change folder") : t("Choose folder")}
        </Button>
        {path && <Button variant="ghost" disabled={busy} onClick={() => void change("disconnect")}>
          <Unplug size={14} /> {t("Disconnect")} </Button>}
      </div>
    </div>
    <p className="plugin-section-hint">{t("This plugin can read and edit Markdown in this folder and its subfolders.")} {path && " Disconnecting leaves your files in place."}</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
