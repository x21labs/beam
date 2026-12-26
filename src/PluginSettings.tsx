import { t } from "./i18n.ts";
import { endpointBase } from "./plugins/endpoint";
import { PluginGallery } from "../packages/plugin-gallery";
import { Tabs } from "@base-ui/react/tabs";
import { CommandHints } from "./CommandHints";
import type { State } from "./plugins/usePlugins";
import { activationConflict, localCommands, localExample } from "./plugins/aliases";
import { CommandAliases } from "./plugins/CommandAliases";
import { ignoreKey, useFocusRecovery, type LauncherKey } from "./useLauncherFocus";
import { ownsEscape } from "./plugins/navigation";
import { SettingsView } from "./plugins/SettingsView";
import { DownloadStatus } from "./plugins/Downloads";
import { matchesPlugin } from "./plugins/discovery";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NewProfile } from "./plugins/NewProfile";
import { ConnectionProfiles } from "./plugins/ConnectionProfiles";
import { BaseUrl, Setting } from "./plugins/PreferenceFields";
import { permissionName, PluginAccess, Permissions } from "./plugins/PluginAccess";
import { ArrowUpRight, ChevronLeft, Search, Settings2, CloudDownload, PackagePlus, RefreshCw, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import {
  commands,
  type CatalogPlugin_Serialize,
  type PluginShowcase_Serialize,
  type Field,
  type ModuleInfo,
} from "./bindings";
import { errorMessage } from "./preferences-client";
import { PluginIcon } from "./PluginIcon";
import { Alert, Badge, Button, MenuItem, OverflowMenu, ConfirmDialog, Input, Switch } from "./ui/controls";
import { TestConnection } from "./ai/TestConnection";
import { AI_CHAT_ID } from "./ai/access";
import { AgentSettings, AgentTools } from "./ai/AgentSettings";

function sourceLabel(module: ModuleInfo): string {
  return module.source === "user" ? t("Installed Plugin") : t("Built-in");
}

type Entry = CatalogPlugin_Serialize;

function PluginIssue({ state, id }: { state: State; id?: string }) {
  return <>
    {state.error && <Alert>{state.error}
      <Button variant="ghost" onClick={() => state.setError("")}>{t("Dismiss")}</Button>
    </Alert>}
    {state.transfers.map(({ entry, progress }) => progress.stage === "failed" && (!id || id === entry.id) &&
      <Alert key={entry.id}>{progress.message}
        <Button variant="ghost" disabled={!state.canDownload(entry.id)}
          onClick={() => void state.installFromCatalog(entry)}>{t("Retry")}</Button>
        <Button variant="ghost" onClick={() => state.dismissTransfer(entry.id)}>{t("Dismiss")}</Button>
      </Alert>)}
  </>;
}

const defaultRegistry = "https://beam.x21labs.com/plugins/catalog.json";

const managementActions = [
  { id: "reset", get label() { return t("Reset to Defaults"); }, Icon: RotateCcw },
  { id: "uninstall", get label() { return t("Uninstall"); }, Icon: Trash2 },
] as const;

type ManagementAction = typeof managementActions[number]["id"];

async function openSettingsAction(state: State, plugin: ModuleInfo) {
  state.setError("");
  try {
    await commands.openPluginSettingsAction(plugin.id, plugin.plugin_revision);
  } catch (reason) {
    state.setError(errorMessage(reason));
  }
}

function actionsForPlugin(plugin: ModuleInfo) {
  return managementActions.filter(({ id }) => id === "reset" || plugin.source === "user");
}

function ManagementDialog({ state, target, action, close, trigger, done }: {
  state: State;
  target: ModuleInfo;
  action: ManagementAction;
  close: () => void;
  trigger: React.RefObject<HTMLButtonElement | null>;
  done: (notice: string) => void;
}) {
  const [purge, setPurge] = useState(false);
  const [pending, setPending] = useState(false);
  const { id, name } = target;
  const reset = action === "reset";
  const busy = pending || state.busy;
  async function confirm() {
    if (busy) return;
    setPending(true);
    const success = reset ? await state.update({ kind: "reset", id })
      : await state.uninstallPlugin(id, purge);
    setPending(false);
    if (success) {
      close();
      done(reset ? t("{0} defaults restored.", name) : t("{0} uninstalled.", name));
    }
  }
  return <ConfirmDialog
    title={reset ? t("Reset {0} to defaults?", name) : t("Uninstall {0}?", name)}
    description={reset ? t("This enables the plugin and restores its original settings and command aliases. Saved data and files are kept.")
      : t("Remove the plugin from Beam. Keep saved data for a future reinstall or delete it permanently.")}
    confirmLabel={reset ? t("Reset to Defaults") : t("Uninstall")}
    busy={busy} error={state.error} returnFocus={trigger} onCancel={() => { close(); state.setError(""); }}
    onConfirm={() => void confirm()}>
    {action === "uninstall" && <div className="plugin-purge-option"><span>{t("Also delete saved data")}</span>
      <Switch aria-label={t("Also delete saved data")} checked={purge} disabled={busy} onCheckedChange={setPurge} />
    </div>}
  </ConfirmDialog>;
}

function PermissionChanges({ local, entry }: { local: ModuleInfo; entry: Entry }) {
  const added = entry.permissions.filter(permission => !local.permissions.includes(permission));
  return added.length ? <small className="permission-changes">{t("New access ·")} {added.map(permissionName).join(", ")}</small> : null;
}

function InstalledRow({ item, state, update, open, ask }: {
  item: ModuleInfo;
  state: State;
  update?: Entry;
  open: (configure: boolean) => void;
  ask: (action: ManagementAction, button: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const busy = state.busy || saving;
  const builtIn = item.source === "builtin";
  const conflict = activationConflict(state.settings, item);
  return <div className="manager-row" data-disabled={!item.enabled || undefined}>
    <button className="manager-summary" data-plugin-row={item.id} onClick={() => open(false)} title={item.description}>
      <PluginIcon icon={item.icon} pluginId={item.id} />
      <span><strong>{item.name}</strong>{" "}
        {item.tools && <Badge accent>Beam AI</Badge>}{" "}
        {builtIn ? <Badge>{t("Built-in")}</Badge> : <small>v{item.version}{update && " → v" + update.version}</small>}
        {update && <PermissionChanges local={item} entry={update}/>}
      </span>
    </button>
    <DownloadStatus transfer={state.pending.get(item.id)}>
      {update && <Button className="plugin-update" disabled={saving || !state.canDownload(item.id)} title={t("Update to v") + update.version}
        aria-label={t("Update {0} to {1}", item.name, update.version)} onClick={() => void state.installFromCatalog(update)}>{t("Update")}</Button>}
    </DownloadStatus>
    {conflict && <Button variant="ghost" disabled={busy} title={conflict.issue}
      onClick={() => open(true)}>{t("Fix alias")}</Button>}
    <Switch checked={item.enabled} aria-label={t("Enable ") + item.name} disabled={busy}
      onCheckedChange={async enabled => {
        if (enabled && conflict) return open(true);
        setSaving(true);
        await state.update({ kind: "toggle", id: item.id, enabled });
        setSaving(false);
      }} />
    <OverflowMenu trigger={trigger} label={t("Manage ") + item.name} disabled={busy}>
      <MenuItem onClick={() => open(true)}><Settings2 size={14}/> {t("Settings")}</MenuItem>
      {item.live_access && <MenuItem onClick={() => void state.update({
        kind: "live_access", id: item.id, revision: item.plugin_revision, enabled: false,
      })}>{t("Turn off live search")}</MenuItem>}
      {item.settings_action && <MenuItem disabled={!item.enabled}
        onClick={() => void openSettingsAction(state, item)}>
        <ArrowUpRight size={14}/> {item.settings_action.label}
      </MenuItem>}
      {actionsForPlugin(item).map(({ id, label, Icon }) => (
        <MenuItem key={id} className={id === "uninstall" ? "danger" : undefined}
          onClick={() => ask(id, trigger.current)}>
          <Icon size={14}/> {label}
        </MenuItem>
      ))}
    </OverflowMenu>
  </div>;
}

export function PluginBrowser({ state, module, browse, focusId, onBrowse, showToast, openTools }: {
  openTools?: boolean;
  showToast: (message: string) => void;
  state: State;
  module?: ModuleInfo;
  browse: boolean;
  focusId?: string;
  onBrowse: () => void;
}) {
  const { entries: catalog, registry, updates, loading, error } = state.catalog;
  const [draft, setDraft] = useState<string>();
  const [checked, setChecked] = useState(false);
  const [selected, setSelected] = useState<Entry | ModuleInfo>();
  const [tab, setTab] = useState(focusId ? "installed" : "registry");
  const [queries, setQueries] = useState<Record<string, string>>({});
  const [configure, setConfigure] = useState(false);
  const [dialog, setDialog] = useState<{target: ModuleInfo; action: ManagementAction}>();
  const [notice, setNotice] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const returnRow = useRef(focusId);
  const modules = state.settings?.modules ?? [];
  const installed = tab === "installed";
  const query = queries[tab] ?? "";
  const installedPlugins = modules.filter(item => item.id !== AI_CHAT_ID);
  const byId = new Map(installedPlugins.map(item => [item.id, item]));
  const matches = (item: ModuleInfo | Entry) => matchesPlugin(item, byId.get(item.id), query);
  const localItems = installedPlugins.filter(matches).sort((a, b) =>
    Number(b.source === "builtin") - Number(a.source === "builtin") || a.name.localeCompare(b.name));
  const available = catalog?.filter(matches) ?? [];
  const failedIds = new Set(state.summary?.failed.map(item => item.id));
  const remaining = [...updates.values()].filter(item => state.canDownload(item.id));
  const { batch } = state;
  const retry = remaining.filter(item => failedIds.has(item.id));
  const pending = state.busy || loading || !state.settings;

  useEffect(() => {
    if (!checked) return;
    const timeout = window.setTimeout(() => setChecked(false), 3500);
    return () => window.clearTimeout(timeout);
  }, [checked]);

  function open(item: Entry | ModuleInfo, settings = false) {
    const container = list.current?.closest(".preferences-content");
    returnRow.current = item.id;
    scroll.current = container?.scrollTop ?? 0;
    container?.scrollTo(0, 0);
    state.setError("");
    setNotice("");
    setConfigure(settings);
    setSelected(item);
  }
  useLayoutEffect(() => {
    if (selected || !list.current || !returnRow.current) return;
    const row = list.current.querySelector<HTMLButtonElement>(`[data-plugin-row="${CSS.escape(returnRow.current)}"]`);
    (row ?? list.current.querySelector<HTMLInputElement>(".manager-search input"))?.focus({ preventScroll: true });
    list.current.closest(".preferences-content")?.scrollTo(0, scroll.current);
    row?.scrollIntoView({ block: "nearest" });
    returnRow.current = undefined;
  }, [selected, browse]);

  async function checkForUpdates() {
    setNotice("");
    setChecked(false);
    state.setError("");
    state.clearSummary();
    setChecked(await state.catalog.refresh(true));
  }

  function updatePlugins(entries: Entry[]) {
    setNotice("");
    setChecked(false);
    void state.updateAll(entries);
  }

  async function saveRegistry() {
    if (draft === undefined || !(await state.catalog.saveRegistry(draft))) return;
    for (const { entry } of state.transfers) state.dismissTransfer(entry.id);
    state.setError("");
    state.clearSummary();
    setChecked(false);
    setDraft(undefined);
  }

  const detail = module ?? selected;
  if (detail) {
    const local = state.settings?.modules.find(item => item.id === detail.id);
    return <PluginDetails showToast={showToast} key={detail.id} state={state} fallback={detail} module={local}
      entry={local?.source === "builtin" ? undefined : catalog?.find(item => item.id === detail.id)}
      openTools={openTools} configure={!browse || configure} back={() => { setSelected(undefined); if (!browse) onBrowse(); }}
      retain={() => setSelected(detail)} />;
  }
  if (!browse) return <Button variant="ghost" onClick={onBrowse}>{t("Plugins")}</Button>;
  return <div className="plugin-page" ref={list}>
    <div className="preferences-header preferences-header-row plugin-header">
      <h1>{t("Plugins")}</h1>
      <div className="plugin-header-actions">
        <Button variant="ghost" disabled={pending} onClick={checkForUpdates}>
          <RefreshCw size={13} className={loading ? "spin" : undefined} />
          {loading ? t("Checking…") : t("Check for Updates")}
        </Button>
        {batch.length > 0 ? (
          <small role="status">{t("{0} of {1} updates processed", batch.filter(t => t.progress.stage === "finished").length, batch.length)}</small>
        ) : remaining.length > 0 && <Button className="plugin-update-all" disabled={loading}
          onClick={() => updatePlugins(remaining)}>{t("Update All (")}{remaining.length})</Button>}
        <Button disabled={state.busy} onClick={() => void state.installFromFile()}>
          <PackagePlus size={14} /> {t("Install from File…")} </Button>
      </div>
    </div>
    <Tabs.Root value={tab} onValueChange={value => { setTab(String(value)); setNotice(""); }}>
      <div className="manager-toolbar">
        <Tabs.List aria-label={t("Plugin lists")} className="manager-tabs">
          <Tabs.Tab value="registry">{t("Registry")}</Tabs.Tab>
          <Tabs.Tab value="installed">{t("Installed")} <span>{installedPlugins.length}</span></Tabs.Tab>
        </Tabs.List>
        <label className="manager-search"><Search size={14}/>
          <Input type="search" placeholder={t("Search plugins…")} aria-label={t("Search plugins")}
            value={query} onChange={event => setQueries({ ...queries, [tab]: event.target.value })}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || !["ArrowDown", "Enter"].includes(event.key)) return;
              const first = list.current?.querySelector<HTMLButtonElement>("[data-plugin-row]");
              if (first) {
                event.preventDefault();
                if (event.key === "ArrowDown") first.focus();
                else first.click();
              }
            }}/>
        </label>
        {!installed && <Button variant="ghost" disabled={state.busy} aria-label={t("Registry settings")} title={t("Registry settings")}
          onClick={() => setDraft(draft === undefined ? registry : undefined)}><Settings2 size={15}/></Button>}
      </div>
      {!dialog && <PluginIssue state={state}/>}
      {notice && <p role="status">{notice}</p>}
      {error && <Alert>{error} <Button variant="ghost" disabled={pending} onClick={checkForUpdates}>{t("Retry")}</Button></Alert>}
      {checked && !state.busy && <p className="plugin-update-note" role="status">
        {updates.size ? t(updates.size === 1 ? "{0} update available" : "{0} updates available", updates.size) : t("All plugins are up to date")}
      </p>}
      {state.summary && <div className="plugin-update-note">
        <div role="status">{state.summary.label}</div>
        {state.summary.failed.length > 0 && <>
          {state.summary.failed.map(item => <div key={item.id}><strong>{item.name}</strong> — {item.message}</div>)}
          {!!retry.length && <Button disabled={loading || batch.length > 0} onClick={() => updatePlugins(retry)}>{t("Retry Failed")}</Button>}
          <Button variant="ghost" onClick={state.clearSummary}>{t("Dismiss")}</Button>
        </>}
      </div>}
      <Tabs.Panel value="installed">
        {!state.settings && !state.error && <p>{t("Loading installed plugins…")}</p>}
        {state.settings && !localItems.length && <p>{t("No matching installed plugins.")}</p>}
        <div className="preference-card manager-list">{localItems.map(item =>
          <InstalledRow key={item.id} item={item} state={state}
            update={loading ? undefined : updates.get(item.id)}
            open={settings => open(item, settings)}
            ask={(action, button) => {
              state.setError("");
              trigger.current = button;
              setDialog({target:item, action});
            }} />
        )}</div>
        {!!state.settings?.plugin_errors.length && <details className="plugin-load-issues">
          <summary><TriangleAlert size={13}/> {t("Plugin Load Issues (")}{state.settings.plugin_errors.length})</summary>
          <ul>{state.settings.plugin_errors.map(({folder,message}) =>
            <li key={folder}><strong>{folder}</strong> {message}</li>)}</ul>
        </details>}
      </Tabs.Panel>
      <Tabs.Panel value="registry">
        {draft !== undefined && <div className="registry-controls">
        <form onSubmit={event => { event.preventDefault(); void saveRegistry(); }}>
        <label>{t("Plugin registry URL")} <Input type="url" disabled={state.busy} autoFocus placeholder={defaultRegistry} value={draft}
            onChange={event => setDraft(event.target.value)} />
        </label>
        <span>{t("Leave blank to use the x21labs registry. Only use sources you trust.")}</span>
        <div className="plugin-actions">
          <Button type="button" variant="ghost" onClick={() => setDraft(undefined)}>{t("Cancel")}</Button>
          <Button type="submit" disabled={pending}>{t("Save")}</Button>
        </div>
        </form></div>}
        {loading && !catalog && <p>{t("Loading registry…")}</p>}
        {!loading && !error && !available.length && <p>{query.trim() ? t("No matching plugins.") : t("No plugins in this registry.")}</p>}
        <div className="preference-card manager-list">{available.map(entry => {
          const local = byId.get(entry.id);
          const action = local ? updates.has(entry.id) ? "Update" : null : "Install";
          return <div className="manager-row registry-row" key={entry.id}>
            <button className="manager-summary" data-plugin-row={entry.id} onClick={() => open(entry)}>
              <PluginIcon icon={entry.icon} pluginId={entry.id} />
              <span><strong>{entry.name}</strong> {entry.tools && <Badge accent>Beam AI</Badge>} <small>{action === "Update" && local && "v" + local.version + " → "}v{entry.version}</small>
                {local && action === "Update" && <PermissionChanges local={local} entry={entry}/>}
                <small className="manager-description" title={entry.description}>{entry.description}</small></span>
            </button>
            <DownloadStatus transfer={state.pending.get(entry.id)}>
              {action ? <Button disabled={!state.canDownload(entry.id) || loading || !!error}
                onClick={() => void state.installFromCatalog(entry)}>{t(action)}</Button> : <small>{t("Installed")}</small>}
            </DownloadStatus>
          </div>;
        })}</div>
      </Tabs.Panel>
    </Tabs.Root>
    {dialog && <ManagementDialog {...dialog} state={state} trigger={trigger} close={() => setDialog(undefined)} done={setNotice}/>}
  </div>;
}

function PluginDetails({ state, fallback, module, entry, configure, back, retain, showToast, openTools }: {
  openTools?: boolean;
  showToast: (message: string) => void;
  state: State;
  fallback: Entry | ModuleInfo;
  module?: ModuleInfo;
  entry?: Entry;
  configure: boolean;
  back: () => void;
  retain: () => void;
}) {
  const { update, busy } = state;
  const plugin = module ?? entry ?? fallback;
  const { id, name, icon, description, version, permissions } = plugin;
  const conflict = module && activationConflict(state.settings, module);
  const [tab, setTab] = useState<"overview" | "commands" | "settings" | "tools">(
    openTools && id === AI_CHAT_ID ? "tools" :
    (!configure && id !== AI_CHAT_ID) || !module ? "overview" : conflict ? "commands" : "settings");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<ManagementAction>();
  const embeddedBack = useRef<(() => void) | null>(null);
  const [resetVersion, setResetVersion] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const showOverview = !module || tab === "overview" || (tab === "commands" && !module.commands.length);
  const canInstall = entry && (!module || state.catalog.updates.has(id));
  const fields = module?.fields ?? [];
  const profileField = fields.find(field => field.control.kind === "profiles");
  const profile = profileField?.control.kind === "profiles" ? profileField.control : undefined;
  const profileId = profile?.id;
  const firstProfile = profile?.options.length === 0;
  const [creating, setCreating] = useState(false);
  const [keyRevision, setKeyRevision] = useState(0);
  useEffect(() => { setCreating(false); }, [tab, module?.plugin_revision]);
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), [profileId]);
  function notify(message: string) {
    window.clearTimeout(toastTimer.current);
    showToast(message);
  }
  async function saveField(field: Field, value: string) {
    if (profileId && field.value === value.trim()) return;
    const saved = await update({ kind: "set", id, profile_id: profileId, key: field.key, value });
    if (saved && profileId) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => showToast(t("Profile updated")), 350);
    }
  }
  const customProxy = fields.some(field => field.key === "network.proxy" && field.value === "Custom");
  const visible = fields.filter(field => (field.control.kind !== "proxy" || customProxy));
  const settings = visible.filter(field => field !== profileField);
  const groups = Array.from(new Set(settings.map(field => field.group)));
  const keyGroup = settings.find(field => field.key === profile?.summary_preference)?.group
    ?? settings.find(field => field.control.kind === "endpoint")?.group;
  const [local, setLocal] = useState<PluginShowcase_Serialize | null>();
  useEffect(() => {
    if (!module || module.source === "builtin" || !showOverview) return;
    let active = true;
    commands.pluginShowcase(id).then(data => {
      if (active) setLocal(data);
    }).catch(() => { if (active) setLocal(null); });
    return () => { active = false; };
  }, [id, module?.source, version, showOverview]);
  const showcase = module && local ? local : entry;
  const current = module && localCommands(module);
  const items = current?.map(command => ({
    ...command,
    subtitle: showcase?.commands.find(item => item.id ? item.id === command.id : item.name === command.name)?.subtitle,
  })) ?? entry?.commands ?? [];

  const catalogExamples = showcase?.examples.map(example =>
    current ? localExample(example, showcase.commands, current) : example) ?? [];
  const featured = module?.search_example;
  const examples = featured
    ? [featured, ...catalogExamples.filter(item => item.input !== featured.input)]
    : catalogExamples.length ? catalogExamples : items.length
      ? [{input: items[0].alias || items[0].shortcuts[0] || items[0].name, description: t("Press Enter to open ") + items[0].name + "."}]
      : [];

  function navigateBack() {
    if (embeddedBack.current) embeddedBack.current();
    else back();
  }
  function handleBack(event: LauncherKey) {
    if (id === AI_CHAT_ID || action || creating || event.key !== "Escape" || ignoreKey(event) || ownsEscape(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) navigateBack();
  }
  useFocusRecovery(true, () => null, handleBack, "escape");
  return <div className="plugin-page" onKeyDown={handleBack}>
    {id !== AI_CHAT_ID && <Button variant="ghost" autoFocus onClick={navigateBack}><ChevronLeft size={14}/> {t("Plugins")}</Button>}
    <header className="showcase-header">
      <PluginIcon icon={icon} pluginId={id} />
      <div>
        <div className="plugin-page-meta">
          <h1>{name}</h1>
          {plugin.tools && <Badge accent>Beam AI</Badge>}
          {module && <Badge accent={module.enabled}>{sourceLabel(module)}</Badge>}
          {module && !module.enabled && <span>{t("Disabled")}</span>}
          <span>v{version}</span>
        </div>
        <p>{description}</p>
        {module && canInstall && <PermissionChanges local={module} entry={entry}/>}
      </div>
      <DownloadStatus transfer={state.pending.get(id)}>
        {canInstall && <Button disabled={!state.canDownload(id)} onClick={() => {
          setNotice("");
          void state.installFromCatalog(entry);
        }}><CloudDownload size={14} />{module ? t("Update to v") + entry.version : t("Install")}</Button>}
      </DownloadStatus>
    </header>
    {notice && <p role="status">{notice}</p>}
    {!action && !creating && !firstProfile && <PluginIssue state={state} id={id}/>}
    {conflict && tab !== "commands" && <Alert>{conflict.issue}
      <Button variant="ghost" onClick={() => setTab("commands")}>{t("Edit alias")}</Button>
    </Alert>}
    {module && <div className="showcase-tabs">
      <button aria-pressed={showOverview} onClick={() => setTab("overview")}>{t("Overview")}</button>
      {module.commands.length > 0 && <button aria-pressed={tab === "commands"} onClick={() => setTab("commands")}>{t("Commands")}</button>}
      <button aria-pressed={tab === "settings"} onClick={() => setTab("settings")}>{t("Settings")}</button>
      {id === AI_CHAT_ID && <button aria-pressed={tab === "tools"} onClick={() => setTab("tools")}>{t("Tools")}</button>}
    </div>}
    {showOverview ? <>
      <PluginGallery previews={(showcase?.previews.length ? showcase.previews : entry?.previews ?? [])} classes={{
        gallery: "showcase-gallery", frame: "showcase-frame", options: "showcase-options",
      }}/>
      {(module && !module.enabled
        ? <p className="plugin-about">{t("Enable")} {name} {t("in Settings to try it in Beam.")}</p>
        : <CommandHints examples={examples} installed={!!module} />)}
      {module && !firstProfile && visible.length > 0 && <section className="plugin-section">
        <div className="scope-section-header">
          <h2 className="preferences-section-label">{t("Customization")}</h2>
          <button className="text-button" onClick={event => {
            event.currentTarget.closest(".preferences-content")?.scrollTo(0, 0);
            setTab("settings");
          }}>{t("Edit Settings →")}</button>
        </div>
        <div className="preference-card">{visible.map(({ key, label, value, control }) =>
          <div className="plugin-row" key={key}>
            <span>{label}</span>
            <span className="plugin-setting-value">{control.kind === "toggle" ? (value === "true" ? t("On") : t("Off"))
              : control.kind === "endpoint" && profile ? endpointBase(value, profile.endpoint_suffix) : value}</span>
          </div>
        )}</div>
      </section>}
      {showcase?.about && <p className="plugin-about">{showcase.about}</p>}
      {(items.length > 1 || items[0]?.shortcuts.length > 0) && <section className="plugin-section">
        <div className="scope-section-header">
          <h2 className="preferences-section-label">{t("Commands")}</h2>
          {module && <button className="text-button" onClick={event => {
            event.currentTarget.closest(".preferences-content")?.scrollTo(0, 0);
            setTab("commands");
          }}>{t("Edit Commands →")}</button>}
        </div>
        <div className="preference-card">{items.map(item => <div key={item.name} className="plugin-row command-info">
          <span>{item.name}<small>{item.subtitle}</small></span>
          <div className="command-shortcuts">{[item.alias, ...item.shortcuts].filter(Boolean)
            .map(shortcut => <kbd key={shortcut}>{shortcut}</kbd>)}</div>
        </div>)}</div>
      </section>}
      <Permissions permissions={permissions} update={module && canInstall ? entry?.permissions : undefined}/>
    </> : tab === "tools" ? <AgentTools enabled={module.enabled}/> : tab === "commands" ? <CommandAliases state={state} module={module} /> : <>
      <div className="preference-card"><div className="plugin-row"><span>{t("Enable")} {name}</span>
        <Switch aria-label={t("Enable ") + name} checked={module.enabled} disabled={busy || creating || !!conflict}
          onCheckedChange={enabled => void update({ kind: "toggle", id, enabled })} />
      </div></div>
      {module.permissions.includes("search:live") && <section className="plugin-section">
        <div className="preference-card"><div className="plugin-row">
          <span>{t("Allow live search")}</span>
          <Switch aria-label={t("Allow live search for ") + name} checked={module.live_access} disabled={busy}
            onCheckedChange={enabled => void update({ kind: "live_access", id, revision: module.plugin_revision, enabled })}/>
        </div></div>
        <p className="plugin-section-hint">{t("Allow")} {name} {t("to read everything you type in the launcher’s main search box, including private text. You can turn this off at any time.")}</p>
      </section>}
      {module.enabled && module.settings_view && <SettingsView exit={back} backRef={embeddedBack} key={resetVersion} module={module} notify={notify}/>}
      {profileField && profile && !firstProfile && <ConnectionProfiles id={id} state={state} label={profileField.group} profile={profile} notify={notify}
        activeAction={id === AI_CHAT_ID && module.enabled && profileId &&
          <TestConnection key={keyRevision} module={module} profileId={profileId} disabled={busy}/>}
        creating={creating} onAdd={() => { state.setError(""); setCreating(true); }}/>}
      {(creating || firstProfile) && profile ? <NewProfile module={module} profile={profile} state={state} onClose={saved => {
        setCreating(false);
        state.setError("");
        if (saved) notify(t("Profile created"));
      }}/> : <>
      {groups.map(group => (
        <Fragment key={group}>
          <section className="plugin-section">
            <h2 className="preferences-section-label">{group}</h2>
            <div className="preference-card">
              {settings.filter(field => field.group === group).map(field => {
                const key = profileId + ":" + field.key;
                const save = (value: string) => void saveField(field, value);
                return field.control.kind === "endpoint" && profile?.endpoint_suffix
                  ? <BaseUrl key={key} field={field} suffix={profile.endpoint_suffix} disabled={busy} save={save}/>
                  : <Setting key={key} field={field} disabled={busy} save={save}/>;
              })}
            </div>
          </section>
          {group === keyGroup && <PluginAccess module={module} notify={notify} onKeyChange={() => setKeyRevision(value => value + 1)}/>}
        </Fragment>
      ))}
      {keyGroup === undefined && <PluginAccess module={module} notify={notify}/>}
      </>}
      {id === AI_CHAT_ID && <AgentSettings />}
      {module.settings_action && <section className="plugin-section">
        <h2 className="preferences-section-label">{t("Plugin Action")}</h2>
        <div className="preference-card">
          <div className="plugin-row">
            <span>{module.enabled ? module.settings_action.description : t("Enable this plugin to open its action.")}</span>
            <Button disabled={busy || !module.enabled} onClick={() => void openSettingsAction(state, module)}>
              {module.settings_action.label} <ArrowUpRight size={14} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </section>}
      <section className="plugin-section">
        <h2 className="preferences-section-label">{t("Management")}</h2>
        <div className="preference-card plugin-management">
          {actionsForPlugin(module).map(({ id, label, Icon }) => (
            <Button key={id} variant="ghost" className="plugin-row" data-action={id} disabled={busy}
              onClick={event => {
                trigger.current = event.currentTarget;
                setNotice("");
                state.setError("");
                if (id !== "reset") retain();
                setAction(id);
              }}>
              <Icon size={15} aria-hidden="true" />{label}
            </Button>
          ))}
        </div>
      </section>
    </>}
    {action && module && <ManagementDialog state={state} target={module} action={action} trigger={trigger}
      close={() => setAction(undefined)} done={message => {
        if (action === "reset") {
          setResetVersion(version => version + 1);
        } else setTab("overview");
        setNotice(message);
      }} />}
  </div>;
}
