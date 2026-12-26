mod profiles;
mod settings;
use settings::*;
mod registry;
use registry::*;
pub mod dynamic;
mod image_resource;
use crate::{
    core::search::{MatchTier, SearchResponse, SearchScope},
    db::Database,
    index::Index,
    preferences::PreferencesSection,
};
use dynamic::{DynamicPlugin, PluginLoadError, PluginPaths, PluginSource};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::RwLock;
use tauri::{AppHandle, Emitter, Manager};

mod results;
pub use results::LauncherResponse;

pub(crate) struct SearchCandidates {
    indexed: SearchResponse,
    commands: Vec<CommandRow>,
}

impl SearchCandidates {
    // Invocation validation and pinned commands still see all eligible commands.
    pub fn limit_commands(&mut self) {
        let mut commands = 0;
        self.commands.retain(|row| {
            if row.exact || row.alias_hint.is_some() || row.kind != RowKind::Command {
                return true;
            }
            commands += 1;
            commands <= 20
        });
    }

    pub fn retain_explicit_commands(&mut self) {
        self.commands
            .retain(|row| row.kind == RowKind::Web || row.exact || row.alias_hint.is_some());
    }
}

#[derive(Serialize, Type, PartialEq)]
#[serde(rename_all = "snake_case")]
enum RowKind {
    Command,
    Instant,
    Web,
}

#[derive(Clone, Copy, Serialize, Type, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum PluginMatch {
    Entry,
    Command,
}

#[derive(Serialize, Type)]
struct CommandRow {
    id: String,
    plugin: String,
    source: PluginSource,
    group: String,
    icon: String,
    icon_plugin: Option<String>,
    #[serde(skip)]
    exact: bool,
    alias_hint: Option<String>,
    plugin_match: Option<PluginMatch>,
    #[serde(skip)]
    match_tier: MatchTier,
    kind: RowKind,
    name: String,
    subtitle: String,
    version: u32,
    registration: Option<u32>,
    actions: Vec<CommandAction>,
}
#[derive(Serialize, Type)]
struct CommandAction {
    id: String,
    label: String,
}

#[derive(Deserialize, Type)]
pub struct Invocation {
    id: String,
    action: String,
    version: u32,
    registration: Option<u32>,
    query: String,
    scope: SearchScope,
    argument: Option<String>,
}

#[derive(Serialize, Type)]
#[serde(rename_all = "snake_case", tag = "kind", content = "value")]
pub enum Outcome {
    Done,
    Copied {
        hide: bool,
    },
    Prompt(String),
    OpenView {
        plugin_id: String,
        command_id: String,
        title: String,
        icon: String,
        argument: Option<String>,
    },
}
enum Effect {
    Prompt(String),
    Widget {
        plugin: String,
        widget: String,
        revision: u32,
        change: dynamic::widgets::WidgetChange,
    },
    OpenPanel {
        plugin_id: String,
        command_id: String,
        revision: u32,
        panel_id: String,
        title: String,
    },
    Settings(PreferencesSection),
    Url(String),
    OpenView {
        plugin_id: String,
        command_id: String,
        title: String,
        icon: String,
        argument: Option<String>,
    },
}

pub(crate) const COMMAND_NAMESPACE: &str = "beam.";
const STALE_COMMAND: &str = "Command changed or unavailable. Reopen it to try again.";

pub(crate) fn command_id(plugin: &str, key: &str) -> String {
    format!("{COMMAND_NAMESPACE}{plugin}/{key}")
}

pub(crate) fn command_prefix(plugin: &str) -> String {
    command_id(plugin, "")
}

fn split_command_id(id: &str) -> Option<(&str, &str)> {
    let (plugin, key) = id.strip_prefix(COMMAND_NAMESPACE)?.split_once('/')?;
    (!plugin.is_empty() && !key.is_empty()).then_some((plugin, key))
}

trait Plugin: Send + Sync {
    fn id(&self) -> &str;
    fn name(&self) -> &str;
    fn icon(&self) -> &str {
        "puzzle"
    }
    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>);
    fn resolve(&self, key: &str, config: &Config, request: &Invocation) -> Result<Effect, String>;
    fn row(&self, key: &str, name: &str, subtitle: &str, label: &str) -> CommandRow {
        CommandRow {
            id: command_id(self.id(), key),
            plugin: self.id().into(),
            source: PluginSource::Builtin,
            group: self.name().into(),
            icon: self.icon().into(),
            icon_plugin: None,
            exact: false,
            alias_hint: None,
            plugin_match: None,
            match_tier: MatchTier::Path,
            kind: RowKind::Command,
            name: name.into(),
            subtitle: subtitle.into(),
            version: 0,
            registration: None,
            actions: vec![CommandAction {
                id: "run".into(),
                label: label.into(),
            }],
        }
    }
}

fn matches_terms(query: &str, terms: &str) -> bool {
    matches_lowercase_terms(&query.to_lowercase(), &terms.to_lowercase(), true)
}

fn matches_lowercase_terms(query: &str, terms: &str, fuzzy: bool) -> bool {
    query.split_whitespace().all(|word| {
        terms.contains(word)
            || (fuzzy
                && word.chars().count() >= 3
                // Metadata joins titles, descriptions and keywords. An abbreviation
                // must come from one word, even when the query has several terms.
                && terms.split_whitespace().any(|term| {
                    let mut chars = term.chars();
                    word.chars().all(|c| chars.any(|other| other == c))
                }))
    })
}

#[test]
fn command_search_keeps_fuzzy_letters_within_one_word() {
    let unrelated = "new entry write a short help reference";
    assert!(!matches_lowercase_terms("weather", unrelated, true));
    let related = "local forecast weather radar";
    assert!(matches_lowercase_terms("weather", related, true));
    assert!(matches_lowercase_terms("wthr forecast", related, true));
    assert!(!matches_lowercase_terms("wthr forecast", related, false));
    assert!(matches_lowercase_terms("radar local", related, false));
}

mod settings_search;
pub(crate) use settings_search::configure_command_id;

struct Core;
impl Plugin for Core {
    fn id(&self) -> &str {
        "core"
    }
    fn name(&self) -> &str {
        "Beam"
    }
    fn search(&self, query: &str, scope: SearchScope, config: &Config, rows: &mut Vec<CommandRow>) {
        if matches!(scope, SearchScope::All | SearchScope::Apps) {
            settings_search::search(query, config, rows);
        }
        let url = crate::normalize_browser_url(query).is_some();
        let (verb, subtitle, label) = if url {
            ("Open", "Default browser", "Open in Browser")
        } else {
            ("Search Web for", "Google in your browser", "Search Web")
        };
        let mut row = self.row("web", &format!("{verb} “{query}”"), subtitle, label);
        row.kind = RowKind::Web;
        rows.push(row);
    }
    fn resolve(&self, key: &str, config: &Config, request: &Invocation) -> Result<Effect, String> {
        if request.version != 0 {
            return Err(STALE_COMMAND.into());
        }
        if key == "web" {
            return crate::browser_target(&request.query).map(Effect::Url);
        }
        if !matches!(request.scope, SearchScope::All | SearchScope::Apps) {
            return Err(STALE_COMMAND.into());
        }
        settings_search::section(key, config)
            .map(Effect::Settings)
            .ok_or_else(|| STALE_COMMAND.into())
    }
}

pub use registry::{PluginNotification, Registry};

pub(crate) fn clear_credentials(db: &Database, paths: &PluginPaths) -> Result<(), String> {
    for (id, slot) in profiles::saved_slots(&db.0)? {
        dynamic::disconnect(&id, &slot)?;
    }
    // Static network and OAuth grants use the declared domain as their slot.
    for plugin in dynamic::discover_plugins(paths).0 {
        for domain in &plugin.manifest.network_domains {
            dynamic::disconnect(plugin.id(), domain)?;
        }
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn run_command(app: AppHandle, request: Invocation) -> Result<Outcome, String> {
    match app.state::<Registry>().resolve(&request)? {
        Effect::Widget {
            plugin,
            widget,
            revision,
            change,
        } => {
            dynamic::widgets::apply(&app, plugin, widget, revision, change)?;
        }
        Effect::OpenPanel {
            plugin_id,
            command_id,
            revision,
            panel_id,
            title,
        } => {
            let payload = serde_json::json!({
                "tab": { "panel": true, "documentId": panel_id, "title": title, "dirty": false }
            });
            crate::editor_windows::open_tab(
                &app,
                plugin_id,
                command_id,
                revision,
                payload.to_string(),
                false,
                false,
            )
            .await?;
        }
        Effect::Prompt(label) => return Ok(Outcome::Prompt(label)),
        Effect::Settings(section) => crate::preferences::open_preferences(app.clone(), section)?,
        Effect::Url(url) => {
            crate::open_browser(app.clone(), url).await?;
            crate::hide_launcher(&app);
        }
        Effect::OpenView {
            plugin_id,
            command_id,
            title,
            icon,
            argument,
        } => {
            return Ok(Outcome::OpenView {
                plugin_id,
                command_id,
                title,
                icon,
                argument,
            });
        }
    }
    Ok(Outcome::Done)
}

#[derive(Serialize, Type)]
struct ModuleInfo {
    widgets: Vec<dynamic::widgets::WidgetSpec>,
    tools: bool,
    keywords: Vec<String>,
    settings_view: Option<String>,
    live_access: bool,
    settings_action: Option<dynamic::PluginSettingsAction>,
    search_example: Option<dynamic::UsageExample>,
    alias_group: Option<dynamic::AliasGroup>,
    icon: String,
    description: String,
    fields: Vec<Field>,
    commands: Vec<CommandSetting>,
    id: String,
    name: String,
    enabled: bool,
    source: PluginSource,
    version: String,
    permissions: Vec<String>,
    network_domains: Vec<String>,
    oauth: Option<dynamic::OAuthConfig>,
    plugin_revision: u32,
}
#[derive(Serialize, Type)]
pub struct PluginSettings {
    modules: Vec<ModuleInfo>,
    plugin_errors: Vec<PluginLoadError>,
    plugins_dir: String,
}
#[derive(Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PluginChange {
    CreateProfile {
        id: String,
        revision: u32,
        name: String,
        values: std::collections::HashMap<String, String>,
        api_key: String,
    },
    Profile {
        id: String,
        profile_id: Option<String>,
        operation: String,
        name: String,
    },
    Set {
        id: String,
        profile_id: Option<String>,
        key: String,
        value: String,
    },
    Command {
        id: String,
        options: CommandOptions,
    },
    GroupAlias {
        id: String,
        alias: String,
    },
    Subcommands {
        id: String,
        command: String,
        aliases: Vec<String>,
    },
    Reset {
        id: String,
    },
    Toggle {
        id: String,
        enabled: bool,
    },
    LiveAccess {
        id: String,
        revision: u32,
        enabled: bool,
    },
    #[serde(skip)]
    #[specta(skip)]
    Items {
        id: String,
        change: dynamic::ItemChange,
    },
}

#[tauri::command]
#[specta::specta]
pub fn plugin_settings(registry: tauri::State<Registry>) -> PluginSettings {
    registry.settings(&registry.config.read().unwrap())
}

#[tauri::command]
#[specta::specta]
pub async fn update_plugins(
    app: AppHandle,
    window: tauri::WebviewWindow,
    change: PluginChange,
) -> Result<PluginSettings, String> {
    let index = app.state::<Index>();
    let registry = app.state::<Registry>();
    let id = match &change {
        PluginChange::CreateProfile { id, .. } => {
            if window.label() != "preferences" {
                return Err("Open plugin settings to create a profile.".into());
            }
            id.clone()
        }
        PluginChange::Command { id, .. } => {
            split_command_id(id).ok_or("Unknown command")?.0.to_owned()
        }
        PluginChange::Toggle { id, .. }
        | PluginChange::Profile { id, .. }
        | PluginChange::Set { id, .. }
        | PluginChange::GroupAlias { id, .. }
        | PluginChange::Subcommands { id, .. }
        | PluginChange::Reset { id } => id.clone(),
        PluginChange::LiveAccess { id, .. } => {
            if window.label() != "preferences" {
                return Err("Change live search access in Settings.".into());
            }
            id.clone()
        }
        PluginChange::Items { .. } => return Err("Use the search items command.".into()),
    };
    let settings = apply_change(&registry, &mut index.db.lock().unwrap(), change)?;
    registry.notify(&app, &id, "preferences");
    Ok(settings)
}

fn apply_change(
    registry: &Registry,
    db: &mut Database,
    change: PluginChange,
) -> Result<PluginSettings, String> {
    let plugins_snapshot = registry.config.read().unwrap().plugins.clone();
    let find_plugin = |id: &str| plugins_snapshot.iter().find(|p| p.id() == id);
    let transaction = db.0.transaction().map_err(crate::error_message)?;
    let mut cleanup = None;
    let mut new_key = None;
    match change {
        PluginChange::CreateProfile {
            id,
            revision,
            name,
            values,
            api_key,
        } => {
            let config = registry.config.read().unwrap();
            let plugin = config
                .plugin(&id)
                .filter(|p| p.fingerprint == revision)
                .ok_or("Plugin changed. Reopen Settings and try again.")?;
            let endpoint = plugin
                .manifest
                .network_endpoint_preference
                .as_ref()
                .ok_or("Profiles unavailable.")?;
            if !values.contains_key(endpoint) {
                return Err("Enter a connection URL.".into());
            }
            for field in &plugin.manifest.preferences {
                if field.field_type == "text"
                    && field.default.is_empty()
                    && !values.contains_key(&field.key)
                {
                    return Err(format!("Enter a value for {}.", field.label));
                }
            }
            if values
                .get("network.proxy")
                .is_some_and(|v| v.trim() == "Custom")
                && !values.contains_key("network.proxyUrl")
            {
                return Err("Enter a proxy URL.".into());
            }
            let profile = config
                .options
                .change_profile(&transaction, &id, "create", None, &name)?
                .ok_or("Could not create profile.")?;
            for (key, value) in values {
                settings::set_field(&transaction, plugin, Some(&profile), &key, value.trim())?;
            }
            if !api_key.trim().is_empty() {
                new_key = Some((id, revision, profile.slot(), api_key));
            }
        }
        PluginChange::Profile {
            id,
            profile_id,
            operation,
            name,
        } => {
            if operation == "create" {
                return Err("Save the new profile with its connection settings.".into());
            }
            let config = registry.config.read().unwrap();
            if let Some(removed) = config.options.change_profile(
                &transaction,
                &id,
                &operation,
                profile_id.as_deref(),
                &name,
            )? {
                cleanup = Some((id, vec![removed.slot()]));
            }
        }
        PluginChange::Set {
            id,
            key,
            value,
            profile_id,
        } => {
            let module = find_plugin(&id).ok_or("Unknown plugin")?;
            let config = registry.config.read().unwrap();
            if config.options.profiles.get(&id).is_some_and(Vec::is_empty) {
                return Err("Create a connection profile first.".into());
            }
            if config.options.profile(&id).map(|p| &p.id) != profile_id.as_ref() {
                return Err("The active profile changed. Try again.".into());
            }
            settings::set_field(
                &transaction,
                module,
                config.options.profile(&id),
                &key,
                value.trim(),
            )?;
            if config.options.get(&id, &key) != value.trim()
                && module
                    .fields()
                    .iter()
                    .any(|f| f.key == key && matches!(f.control, Control::Endpoint))
            {
                if let Some(profile) = config.options.profile(&id) {
                    cleanup = Some((id, vec![profile.slot()]));
                }
            }
        }
        PluginChange::Command { id, options } => {
            let (plugin, key) = split_command_id(&id).ok_or("Unknown command")?;
            let config = registry.config.read().unwrap();
            if config.options.commands.contains_key(&id) {
                options.save(&transaction, &id)?;
            } else {
                let item = &config
                    .items
                    .get(plugin)
                    .and_then(|items| items.get(key))
                    .ok_or("Unknown command")?
                    .item;
                dynamic::update_items(
                    &transaction,
                    &config,
                    plugin,
                    item.rename_alias(&options.alias),
                )?;
            }
        }
        PluginChange::GroupAlias { id, alias } => {
            if !plugins_snapshot
                .iter()
                .any(|p| p.id() == id && p.manifest.alias_group.is_some())
            {
                return Err("Unknown alias group.".into());
            }
            let alias = alias.trim().to_ascii_lowercase();
            CommandOptions::validate_alias(&alias)?;
            transaction.execute(
                "INSERT OR REPLACE INTO command_subaliases(plugin, command, aliases) VALUES(?1,'',?2)",
                rusqlite::params![id, alias],
            ).map_err(crate::error_message)?;
        }
        PluginChange::Subcommands {
            id,
            command,
            aliases,
        } => {
            let mut group = registry
                .config
                .read()
                .unwrap()
                .alias_groups
                .get(&id)
                .cloned()
                .ok_or("Unknown alias group.")?;
            let tokens = group
                .subcommands
                .get_mut(&command)
                .ok_or("Unknown grouped command.")?;
            *tokens = aliases;
            group.validate_tokens()?;
            transaction.execute(
                "INSERT OR REPLACE INTO command_subaliases(plugin, command, aliases) VALUES(?1,?2,?3)",
                rusqlite::params![id, command, group.subcommands[&command].join(" ").to_ascii_lowercase()],
            ).map_err(crate::error_message)?;
        }
        PluginChange::Reset { id } => {
            if let Some(profiles) = registry.config.read().unwrap().options.profiles.get(&id) {
                cleanup = Some((id.clone(), profiles.iter().map(|p| p.slot()).collect()));
            }
            if find_plugin(&id).is_none() {
                return Err("Unknown plugin".into());
            }
            transaction
                .execute("DELETE FROM command_subaliases WHERE plugin=?1", [&id])
                .map_err(crate::error_message)?;
            transaction
                .execute("DELETE FROM plugin_preferences WHERE module=?1", [&id])
                .map_err(crate::error_message)?;
            transaction
                .execute(
                    "DELETE FROM command_preferences WHERE instr(id,?1)=1",
                    [command_prefix(&id)],
                )
                .map_err(crate::error_message)?;
            transaction
                .execute("DELETE FROM disabled_plugins WHERE id=?1", [id])
                .map_err(crate::error_message)?;
        }
        PluginChange::Toggle { id, enabled } => {
            if find_plugin(&id).is_none() {
                return Err("Unknown plugin".into());
            }
            let sql = if enabled {
                "DELETE FROM disabled_plugins WHERE id=?1"
            } else {
                "INSERT OR IGNORE INTO disabled_plugins VALUES (?1)"
            };
            transaction
                .execute(sql, [id])
                .map_err(crate::error_message)?;
        }
        PluginChange::LiveAccess {
            id,
            revision,
            enabled,
        } => {
            let plugin = plugins_snapshot
                .iter()
                .find(|p| p.id() == id && p.fingerprint == revision)
                .ok_or("Plugin changed. Reopen settings.")?;
            dynamic::set_live_access(&transaction, plugin, enabled)?;
        }
        PluginChange::Items { id, change } => {
            let config = registry.config.read().unwrap();
            dynamic::update_items(&transaction, &config, &id, change)?;
        }
    }
    let errors = registry.config.read().unwrap().plugin_errors.clone();
    let mut next = Config::from_snapshot(&transaction, plugins_snapshot, errors)
        .map_err(crate::error_message)?;
    if let Some((id, _, _, _)) = &new_key {
        next.options
            .mark_profile_keys(&transaction, id, true, true)?;
    }
    if let Some((id, slots)) = &cleanup {
        if next
            .options
            .profile(id)
            .is_some_and(|p| slots.contains(&p.slot()))
        {
            next.options
                .mark_profile_keys(&transaction, id, true, false)?;
        }
    }
    let settings = registry.settings(&next);
    settings.alias_owners()?;
    // Only write the new, unique credential slot once the complete draft validates.
    if let Some((id, revision, slot, key)) = &new_key {
        dynamic::save_profile_key(&next, id, *revision, slot, key.trim())?;
    }
    let mut config = registry.config.write().unwrap();
    if let Err(err) = transaction.commit() {
        drop(config);
        if let Some((id, _, slot, _)) = new_key {
            dynamic::clear_connections(&id, &[slot]);
        }
        return Err(crate::error_message(err));
    }
    next.revision = config.revision.wrapping_add(1);
    *config = next;
    drop(config);
    if let Some((id, slots)) = cleanup {
        dynamic::clear_connections(&id, &slots);
    }

    Ok(settings)
}

#[test]
fn launcher_limits_preserve_priority_rows_and_renamed_favorites() {
    let db = Database::open(std::path::Path::new(":memory:")).unwrap();
    let registry = Registry::new(&db).unwrap();
    let pinned = registry.favorites(
        &[
            "beam.core/settings".into(),
            "/file".into(),
            "beam.core/about".into(),
        ],
        vec![],
    );
    let names: Vec<_> = pinned
        .commands
        .iter()
        .map(|r| (r.name.as_str(), r.group.as_str()))
        .collect();
    assert_eq!(names, [("Settings", "Beam"), ("About", "Beam")]);
    let mut result = registry.search(
        "beam settings",
        SearchScope::All,
        SearchResponse {
            query_id: 1,
            items: vec![],
        },
    );
    assert_eq!(result.commands[0].match_tier, MatchTier::Exact);
    for i in 0..30 {
        result
            .commands
            .push(Core.row(&i.to_string(), "Fixture", "", "Run"));
    }
    let mut alias = Core.row("test", "Shortcut", "", "Run");
    alias.exact = true;
    result.commands.push(alias);
    result.limit_commands();
    assert_eq!(result.commands.len(), 22);
    assert!(result.commands.iter().any(|r| r.exact));
    assert!(result.commands.iter().any(|r| r.kind == RowKind::Web));
}

#[test]
fn dynamic_plugin_resolves_open_view_and_hot_reloads() {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(&dir.path().join("beam.sqlite")).unwrap();
    let paths = PluginPaths {
        builtin_dir: dir.path().join("resources"),
        user_dir: dir.path().join("user"),
        data_dir: dir.path().join("data"),
    };
    let fixture_dir = paths.user_dir.join("fixture");
    std::fs::create_dir_all(fixture_dir.join("dist")).unwrap();
    std::fs::write(fixture_dir.join("dist/index.js"), "/* bundle */").unwrap();
    std::fs::write(
        fixture_dir.join("manifest.json"),
        r#"{
          "apiVersion": 1,
          "id": "fixture",
          "name": "Record",
          "version": "1.0.0",
          "description": "Task manager",
          "icon": "check-square",
          "entry": "dist/index.js",
          "permissions": ["storage"],
          "presentation": {
            "mode":"detachable", "window":{"layout":"tabs","width":800,"height":640,"minWidth":480,"minHeight":320},
            "newTabCommand":"panel", "openTabCommand":"panel"
          },
          "commands": [
            { "id": "panel", "name": "Rec Workspace", "panelId": "workspace" },
            { "id": "tool", "name": "Shape Picker", "alias": "shape", "acceptsArgument": false },
            { "id": "list", "name": "My Records", "subtitle": "View tasks", "keywords": ["fixture"] },
            { "id": "add", "name": "Rec Entry", "subtitle": "Create task", "alias": "rec", "keywords": ["fixture"] }
          ]
        }"#,
    )
    .unwrap();

    CommandOptions {
        alias: String::new(),
        enabled: false,
    }
    .save(&db.0, "beam.fixture/list")
    .unwrap();

    let registry = Registry::with_paths(&db, paths.clone()).unwrap();
    assert!(registry.can_pin("beam.fixture/list"));
    assert!(registry.can_pin("beam.core/configure/fixture"));
    for id in [
        "",
        "fixture/list",
        "beam./list",
        "beam.fixture/",
        "beam.fixture/unknown",
        "beam.core/configure/missing",
        "beam.core/web",
    ] {
        assert!(!registry.can_pin(id), "{id}");
    }
    let named_rows = registry.search(
        "My Records",
        SearchScope::All,
        SearchResponse {
            query_id: 1,
            items: Vec::new(),
        },
    );
    assert!(named_rows
        .commands
        .iter()
        .any(|row| row.id == "beam.fixture/list"
            && !row.exact
            && row.source == PluginSource::User));

    let res = registry.search(
        "rec Example entry",
        SearchScope::All,
        SearchResponse {
            query_id: 1,
            items: Vec::new(),
        },
    );
    let add_row = res
        .commands
        .iter()
        .find(|row| row.id == "beam.fixture/add")
        .expect("expected Rec Entry command row");
    assert!(add_row.exact);

    let mut invocation = Invocation {
        registration: None,
        id: add_row.id.clone(),
        action: "run".into(),
        version: add_row.version,
        query: "rec Example entry".into(),
        scope: SearchScope::Files,
        argument: None,
    };
    assert!(registry.resolve(&invocation).is_err());
    invocation.scope = SearchScope::All;
    invocation.action = "unknown".into();
    assert!(registry.resolve(&invocation).is_err());
    invocation.action = "run".into();
    let effect = registry.resolve(&invocation).unwrap();
    assert!(matches!(
        effect,
        Effect::OpenView {
            plugin_id,
            command_id,
            argument: Some(arg),
            ..
        } if plugin_id == "fixture" && command_id == "add" && arg == "Example entry"
    ));

    // An open-only command still matches the alias and partial name.
    for query in ["shape", "shape pi", "shape picker", "shape #fff"] {
        let rows = registry.search(
            query,
            SearchScope::All,
            SearchResponse {
                query_id: 1,
                items: Vec::new(),
            },
        );
        let row = rows
            .commands
            .iter()
            .find(|r| r.id == "beam.fixture/tool")
            .unwrap();
        let invocation = Invocation {
            registration: None,
            id: row.id.clone(),
            action: "run".into(),
            version: row.version,
            query: query.into(),
            scope: SearchScope::All,
            argument: Some("explicit".into()),
        };
        assert!(
            matches!(
                registry.resolve(&invocation),
                Ok(Effect::OpenView { argument: None, .. })
            ),
            "{query}"
        );
    }

    // A full panel name must beat a sibling alias and must never mount an inline view.
    let workspace = registry.search(
        "rec workspace",
        SearchScope::All,
        SearchResponse {
            query_id: 2,
            items: Vec::new(),
        },
    );
    let first = &workspace.commands[0];
    assert_eq!(first.id, "beam.fixture/panel");
    assert!(matches!(registry.resolve(&Invocation {
        registration: None,
        id: first.id.clone(), version: first.version, action: "run".into(),
        query: "rec workspace".into(), scope: SearchScope::All, argument: None,
    }), Ok(Effect::OpenPanel { panel_id, .. }) if panel_id == "workspace"));

    // A pinned command name beginning with its alias must not become an inline argument.
    let favorites = registry.favorites(std::slice::from_ref(&add_row.id), vec![]);
    let pinned = &favorites.commands[0];
    assert!(matches!(
        registry.resolve(&Invocation {
            registration: None,
            id: pinned.id.clone(),
            action: "run".into(),
            version: pinned.version,
            query: pinned.name.clone(),
            scope: SearchScope::All,
            argument: None,
        }),
        Ok(Effect::OpenView { argument: None, .. })
    ));

    // The launcher can open the installed plugin’s settings directly.
    let configure = Invocation {
        registration: None,
        id: "beam.core/configure/fixture".into(),
        action: "run".into(),
        version: 0,
        query: "fixture settings".into(),
        scope: SearchScope::All,
        argument: None,
    };
    assert!(
        matches!(registry.resolve(&configure), Ok(Effect::Settings(PreferencesSection::Plugin(id))) if id == "fixture")
    );

    // Refresh the installed plugin in place.
    std::fs::write(fixture_dir.join("dist/index.js"), "/* updated */").unwrap();
    std::fs::write(
        fixture_dir.join("manifest.json"),
        r#"{
          "apiVersion": 1,
          "id": "fixture",
          "name": "Record Pro",
          "version": "2.0.0",
          "entry": "dist/index.js",
          "commands": [
            { "id": "list", "name": "My Tasks", "keywords": ["fixture"] }
          ]
        }"#,
    )
    .unwrap();

    let settings = registry.reload_plugins(&db).unwrap();
    let fixture_info = settings
        .modules
        .iter()
        .find(|m| m.id == "fixture")
        .expect("fixture module in settings");
    assert_eq!(fixture_info.name, "Record Pro");
    assert_eq!(fixture_info.source, PluginSource::User);

    let favorites = registry.favorites(
        &["beam.fixture/list".into(), "beam.fixture/add".into()],
        vec![],
    );
    assert_eq!(favorites.commands.len(), 1);
    assert_eq!(favorites.commands[0].name, "My Tasks");
    assert_eq!(favorites.commands[0].source, PluginSource::User);
    assert!(registry.resolve(&invocation).is_err());
    registry
        .config
        .write()
        .unwrap()
        .disabled
        .insert("fixture".into());
    assert!(!registry.can_pin("beam.fixture/list"));
    let pins = registry.favorites(&["beam.fixture/list".into(), configure.id.clone()], vec![]);
    assert_eq!(pins.commands.len(), 1);
    assert_eq!(pins.commands[0].id, configure.id);
    assert!(matches!(
        registry.resolve(&configure),
        Ok(Effect::Settings(_))
    ));
}

#[cfg(test)]
mod command_bench;
