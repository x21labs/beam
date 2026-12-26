use std::sync::{
    atomic::{AtomicU32, Ordering},
    Mutex,
};

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Emitter, Manager, Theme, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

use crate::{
    core::ranking::RankingSettings,
    db::{clamp_opacity, Database, StoredLauncherShortcuts},
    error_message,
    i18n::Language,
    index::Index,
    terminal::{self, TerminalId, TerminalOption},
};

pub const WINDOW_LABEL: &str = "preferences";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum Appearance {
    Dark,
    Light,
    System,
}

impl Appearance {
    pub fn from_storage(value: &str) -> Self {
        match value {
            "light" => Self::Light,
            "system" => Self::System,
            _ => Self::Dark,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Light => "light",
            Self::System => "system",
        }
    }

    fn apply(self, app: &AppHandle) {
        let theme = match self {
            Self::Dark => Some(Theme::Dark),
            Self::Light => Some(Theme::Light),
            Self::System => None,
        };
        app.set_theme(theme);
        for window in app.webview_windows().into_values() {
            let _ = window.set_theme(theme);
        }
    }
}

#[derive(Clone, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum PreferencesSection {
    Hotkeys,
    Appearance,
    Indexing,
    BrowsePlugins,
    Widgets,
    AiTools,
    About,
    Plugin(String),
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum LauncherHotkey {
    SearchWeb,
    Actions,
    Reveal,
    CopyPath,
    OpenInTerminal,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct LauncherShortcuts {
    pub search_web: String,
    pub actions: String,
    pub reveal: String,
    pub copy_path: String,
    pub open_in_terminal: String,
}

impl LauncherShortcuts {
    fn entries(&self) -> [(&str, &'static str); 5] {
        [
            (self.search_web.as_str(), "Search the web"),
            (self.actions.as_str(), "Show Actions panel"),
            (self.reveal.as_str(), "Reveal item"),
            (self.copy_path.as_str(), "Copy path"),
            (self.open_in_terminal.as_str(), "Open in Terminal"),
        ]
    }
}

#[derive(Clone, Serialize, Type)]
pub struct Preferences {
    pub version: String,
    language: Language,
    locale: &'static str,
    appearance: Appearance,
    opacity: u8,
    ranking: RankingSettings,
    preferred_terminal: TerminalId,
    configured_shortcut: Option<String>,
    active_shortcut: Option<String>,
    launcher_shortcuts: LauncherShortcuts,
    open_at_login: bool,
    tutorial_completed: bool,
    reset_ui: bool,
    section: PreferencesSection,
}

pub(crate) fn enable_login_on_first_launch(app: &AppHandle) {
    use tauri_plugin_autostart::ManagerExt;
    if !tauri::is_dev() {
        if let Err(error) = app.autolaunch().enable() {
            eprintln!("Could not enable Open at login: {error}");
        }
    }
}

// The Tauri plugin registers the running executable. A dev binary depends on
// Vite, so explicit opt-ins from development must point to an installed copy.
// Status and removal use the same entry name regardless of the executable.
fn enable_installed_beam(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let paths = [
        Some(std::path::PathBuf::from("/Applications")),
        app.path()
            .home_dir()
            .ok()
            .map(|home| home.join("Applications")),
    ]
    .map(|root| root.map(|dir| dir.join("Beam.app/Contents/MacOS/beam")));
    #[cfg(windows)]
    let paths = [app
        .path()
        .local_data_dir()
        .ok()
        .map(|dir| dir.join("Beam/beam.exe"))];
    #[cfg(not(any(target_os = "macos", windows)))]
    let paths: [Option<std::path::PathBuf>; 0] = [];

    let executable = paths.into_iter().flatten().find(|path| path.is_file());
    let path = executable.as_ref().and_then(|path| path.to_str()).ok_or_else(|| {
        crate::i18n::tr("Install Beam in its default location to enable Open at login from a development build.")
    })?;
    auto_launch::AutoLaunchBuilder::new()
        .set_app_name(&app.package_info().name)
        .set_app_path(path)
        .set_windows_enable_mode(auto_launch::WindowsEnableMode::CurrentUser)
        .set_args(&["--background"])
        .build()
        .and_then(|entry| entry.enable())
        .map_err(error_message)
}

fn open_at_login_enabled(app: &AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

struct Settings {
    data: Preferences,
    reset_ui: bool,
    stored_launcher_shortcuts: StoredLauncherShortcuts,
    active: Option<Shortcut>,
}

pub struct PreferenceState {
    settings: Mutex<Settings>,
    active_id: AtomicU32,
    recording_session: AtomicU32,
}

#[derive(Clone, Serialize)]
struct RecordedShortcut {
    session: u32,
    shortcut: String,
}

fn default_shortcuts() -> [Shortcut; 2] {
    [Modifiers::ALT, Modifiers::ALT | Modifiers::SHIFT]
        .map(|modifiers| Shortcut::new(Some(modifiers), Code::Space))
}

fn register_first(
    app: &AppHandle,
    candidates: impl IntoIterator<Item = Shortcut>,
    active: Option<Shortcut>,
) -> Option<Shortcut> {
    candidates.into_iter().find(|candidate| {
        active == Some(*candidate) || app.global_shortcut().register(*candidate).is_ok()
    })
}

fn default_launcher_shortcut(action: LauncherHotkey, mac: bool) -> Shortcut {
    let primary = if mac {
        Modifiers::SUPER
    } else {
        Modifiers::CONTROL
    };
    match action {
        LauncherHotkey::SearchWeb => Shortcut::new(Some(primary), Code::Enter),
        LauncherHotkey::Actions => Shortcut::new(Some(primary), Code::KeyK),
        LauncherHotkey::Reveal => Shortcut::new(Some(primary | Modifiers::SHIFT), Code::KeyR),
        LauncherHotkey::CopyPath => Shortcut::new(Some(primary | Modifiers::SHIFT), Code::KeyC),
        LauncherHotkey::OpenInTerminal => {
            Shortcut::new(Some(primary | Modifiers::SHIFT), Code::KeyT)
        }
    }
}

fn parse_shortcut(text: &str, reserve_navigation: bool) -> Result<Shortcut, String> {
    let shortcut: Shortcut = text
        .parse()
        .map_err(|_| "That shortcut is not supported.")?;
    if reserve_navigation
        && shortcut.mods.is_empty()
        && matches!(
            shortcut.key,
            Code::ArrowUp | Code::ArrowDown | Code::Enter | Code::NumpadEnter | Code::Escape
        )
    {
        return Err("Up/Down arrows, Enter, and Esc are reserved for launcher navigation.".into());
    }
    if !shortcut
        .mods
        .intersects(Modifiers::ALT | Modifiers::CONTROL | Modifiers::SUPER)
    {
        return Err("Include Alt, Control, or Command/Windows in the shortcut.".into());
    }
    Ok(shortcut)
}

fn resolve_launcher_shortcuts(stored: &StoredLauncherShortcuts) -> LauncherShortcuts {
    resolve_for_platform(stored, cfg!(target_os = "macos"))
}

#[cfg(debug_assertions)]
pub(crate) fn launcher_defaults(mac: bool) -> LauncherShortcuts {
    resolve_for_platform(&StoredLauncherShortcuts::default(), mac)
}

fn resolve_for_platform(stored: &StoredLauncherShortcuts, mac: bool) -> LauncherShortcuts {
    let resolve = |action: LauncherHotkey, raw: &Option<String>| {
        raw.as_deref()
            .and_then(|text| parse_shortcut(text, true).ok())
            .unwrap_or_else(|| default_launcher_shortcut(action, mac))
            .to_string()
    };
    LauncherShortcuts {
        search_web: resolve(LauncherHotkey::SearchWeb, &stored.search_web),
        actions: resolve(LauncherHotkey::Actions, &stored.actions),
        reveal: resolve(LauncherHotkey::Reveal, &stored.reveal),
        copy_path: resolve(LauncherHotkey::CopyPath, &stored.copy_path),
        open_in_terminal: resolve(LauncherHotkey::OpenInTerminal, &stored.open_in_terminal),
    }
}

fn ensure_unique_launcher_shortcuts(shortcuts: &LauncherShortcuts) -> Result<(), String> {
    let entries = shortcuts.entries();
    for (i, (left, left_label)) in entries.iter().enumerate() {
        for (right, right_label) in entries.iter().skip(i + 1) {
            if left == right {
                return Err(format!(
                    "That shortcut is already used by “{left_label}” / “{right_label}”."
                ));
            }
        }
    }
    Ok(())
}

impl PreferenceState {
    pub fn load(app: &AppHandle, db: &Database, reset_ui: bool) -> rusqlite::Result<Self> {
        let (appearance, configured_shortcut) = db.preferences()?;
        let opacity = db.opacity()?;
        let preferred_terminal = db.preferred_terminal()?;
        let stored_launcher_shortcuts = db.launcher_shortcuts()?;
        let launcher_shortcuts = resolve_launcher_shortcuts(&stored_launcher_shortcuts);
        let tutorial_completed = db.tutorial_completed()?;
        let configured = configured_shortcut
            .as_deref()
            .and_then(|text| parse_shortcut(text, false).ok());
        let active = register_first(app, configured.into_iter().chain(default_shortcuts()), None);
        let language = db.language()?;
        appearance.apply(app);
        Ok(Self {
            settings: Mutex::new(Settings {
                reset_ui,
                data: Preferences {
                    reset_ui: false,
                    version: app.package_info().version.to_string(),
                    language,
                    locale: language.apply(),
                    appearance,
                    opacity,
                    ranking: db.ranking_settings()?,
                    preferred_terminal,
                    configured_shortcut,
                    active_shortcut: active.map(|shortcut| shortcut.to_string()),
                    launcher_shortcuts,
                    open_at_login: open_at_login_enabled(app),
                    tutorial_completed,
                    section: PreferencesSection::Hotkeys,
                },
                stored_launcher_shortcuts,
                active,
            }),
            active_id: AtomicU32::new(active.map_or(0, |shortcut| shortcut.id())),
            recording_session: AtomicU32::new(0),
        })
    }

    pub fn is_recording(&self) -> bool {
        self.recording_session.load(Ordering::Acquire) != 0
    }

    pub(crate) fn preferred_terminal(&self) -> TerminalId {
        self.settings.lock().unwrap().data.preferred_terminal
    }

    pub fn stop_recording(&self, app: &AppHandle) {
        self.recording_session.store(0, Ordering::Release);
        crate::shortcut_capture::stop(app);
    }

    pub fn should_toggle_launcher(&self, app: &AppHandle, shortcut: &Shortcut) -> bool {
        if self.active_id.load(Ordering::Acquire) != shortcut.id() {
            return false;
        }
        let session = self.recording_session.load(Ordering::Acquire);
        if session != 0 {
            let _ = app.emit_to(
                tauri::EventTarget::webview_window(WINDOW_LABEL),
                "beam://shortcut-recorded",
                RecordedShortcut {
                    session,
                    shortcut: shortcut.to_string(),
                },
            );
        }
        session == 0
    }
}

fn publish(app: &AppHandle, data: &Preferences) {
    let _ = app.emit("beam://preferences-changed", data.clone());
}

#[tauri::command]
#[specta::specta]
pub fn preferences(window: WebviewWindow) -> Preferences {
    let app = window.app_handle();
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    settings.data.open_at_login = open_at_login_enabled(app);
    let mut result = settings.data.clone();
    if window.label() == "main" {
        result.reset_ui = std::mem::take(&mut settings.reset_ui);
    }
    result
}

#[tauri::command]
#[specta::specta]
pub fn set_open_at_login(app: AppHandle, enabled: bool) -> Result<Preferences, String> {
    use tauri_plugin_autostart::ManagerExt;

    let manager = app.autolaunch();
    if enabled && tauri::is_dev() {
        enable_installed_beam(&app)?;
    } else if enabled {
        manager.enable().map_err(error_message)?;
    } else {
        manager.disable().map_err(error_message)?;
    }
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    settings.data.open_at_login = enabled;
    let data = settings.data.clone();
    drop(settings);
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub async fn terminal_options(app: AppHandle) -> Result<Vec<TerminalOption>, String> {
    let preferred = app.state::<PreferenceState>().preferred_terminal();
    tauri::async_runtime::spawn_blocking(move || terminal::options(preferred))
        .await
        .map_err(error_message)
}

#[tauri::command]
#[specta::specta]
pub async fn set_preferred_terminal(
    app: AppHandle,
    terminal: TerminalId,
) -> Result<Preferences, String> {
    tauri::async_runtime::spawn_blocking(move || {
        terminal::ensure_available(terminal)?;
        let state = app.state::<PreferenceState>();
        let mut settings = state.settings.lock().unwrap();
        app.state::<Index>()
            .db
            .lock()
            .unwrap()
            .save_preferred_terminal(terminal)
            .map_err(error_message)?;
        settings.data.preferred_terminal = terminal;
        let data = settings.data.clone();
        drop(settings);
        publish(&app, &data);
        Ok(data)
    })
    .await
    .map_err(error_message)?
}

/// Show the app in the macOS Dock / Windows taskbar while Settings is open;
/// restore tray-only presence when Settings hides.
pub(crate) fn set_settings_presence(app: &AppHandle, visible: bool) {
    #[cfg(target_os = "macos")]
    {
        let visible = visible || crate::editor_windows::has_editor(app);
        let policy = if visible {
            tauri::ActivationPolicy::Regular
        } else {
            tauri::ActivationPolicy::Accessory
        };
        let _ = app.set_activation_policy(policy);
        // Accessory → Regular reverts the Dock to the bare-binary "exec" glyph
        // unless we reassign Beam's icon after the policy change.
        if visible {
            crate::apply_macos_app_icon(app);
        }
    }
    #[cfg(target_os = "windows")]
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        let _ = window.set_skip_taskbar(!visible);
        if visible {
            if let Some(icon) = app.default_window_icon() {
                let _ = window.set_icon(icon.clone());
            }
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn open_preferences(app: AppHandle, section: PreferencesSection) -> Result<(), String> {
    let window = app
        .get_webview_window(WINDOW_LABEL)
        .ok_or("Settings window is unavailable.")?;
    let state = app.state::<PreferenceState>();
    state.settings.lock().unwrap().data.section = section.clone();
    state.stop_recording(&app);
    set_settings_presence(&app, true);
    window.show().map_err(error_message)?;
    window.set_focus().map_err(error_message)?;
    let _ = window.emit("beam://preferences-section", section);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn set_search_ranking(app: AppHandle, ranking: RankingSettings) -> Result<Preferences, String> {
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    app.state::<Index>()
        .set_ranking(ranking)
        .map_err(error_message)?;
    settings.data.ranking = ranking;
    let data = settings.data.clone();
    drop(settings);
    publish(&app, &data);
    let _ = app.emit("launcher://index-updated", ());
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn clear_search_history(app: AppHandle) -> Result<Preferences, String> {
    app.state::<Index>()
        .clear_search_history()
        .map_err(error_message)?;
    let _ = app.emit("launcher://index-updated", ());
    Ok(app
        .state::<PreferenceState>()
        .settings
        .lock()
        .unwrap()
        .data
        .clone())
}

#[tauri::command]
#[specta::specta]
pub fn set_opacity(app: AppHandle, opacity: u8) -> Result<Preferences, String> {
    let clamped = clamp_opacity(i64::from(opacity));
    let state = app.state::<PreferenceState>();
    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .save_opacity(clamped)
        .map_err(error_message)?;
    let mut settings = state.settings.lock().unwrap();
    settings.data.opacity = clamped;
    let data = settings.data.clone();
    drop(settings);
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn set_language(app: AppHandle, language: Language) -> Result<Preferences, String> {
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .save_language(language)
        .map_err(error_message)?;
    settings.data.language = language;
    settings.data.locale = language.apply();
    let data = settings.data.clone();
    drop(settings);
    crate::tray::refresh_language(&app);
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn set_appearance(app: AppHandle, appearance: Appearance) -> Result<Preferences, String> {
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .save_preferences(appearance, settings.data.configured_shortcut.as_deref())
        .map_err(error_message)?;
    settings.data.appearance = appearance;
    let data = settings.data.clone();
    drop(settings);
    appearance.apply(&app);
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn set_shortcut_recording(window: WebviewWindow, session: Option<u32>) -> Result<(), String> {
    if window.label() != WINDOW_LABEL {
        return Err("Open Settings to record a shortcut.".into());
    }
    if session.is_some() && !window.is_focused().map_err(error_message)? {
        return Err("Focus Settings to record a shortcut.".into());
    }
    let state = window.state::<PreferenceState>();
    if let Some(id) = session {
        state.recording_session.store(id, Ordering::Release);
        if let Err(err) = crate::shortcut_capture::start(&window, id) {
            state.recording_session.store(0, Ordering::Release);
            return Err(err);
        }
    } else {
        state.stop_recording(window.app_handle());
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn set_launcher_shortcut(app: AppHandle, shortcut: String) -> Result<Preferences, String> {
    update_launcher_shortcut(&app, Some(parse_shortcut(&shortcut, false)?))
}

#[tauri::command]
#[specta::specta]
pub fn reset_all_shortcuts(app: AppHandle) -> Result<Preferences, String> {
    update_launcher_shortcut(&app, None)
}

fn update_launcher_shortcut(
    app: &AppHandle,
    candidate: Option<Shortcut>,
) -> Result<Preferences, String> {
    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    let previous = settings.active;
    let next = match candidate {
        Some(candidate) => register_first(app, [candidate], previous)
            .ok_or("Could not register that shortcut. It may be in use by another app.")?,
        None => register_first(app, default_shortcuts(), previous)
            .ok_or("Both default shortcuts are in use. Choose another shortcut.")?,
    };
    let changed = previous != Some(next);
    let manager = app.global_shortcut();
    let configured = candidate.map(|shortcut| shortcut.to_string());
    let index = app.state::<Index>();
    let db = index.db.lock().unwrap();
    let saved = match configured.as_deref() {
        Some(shortcut) => db.save_preferences(settings.data.appearance, Some(shortcut)),
        None => db.reset_shortcuts(),
    };
    if let Err(error) = saved {
        if changed {
            let _ = manager.unregister(next);
        }
        return Err(error_message(error));
    }

    settings.active = Some(next);
    state.active_id.store(next.id(), Ordering::Release);
    settings.data.configured_shortcut = configured;
    settings.data.active_shortcut = Some(next.to_string());
    if candidate.is_none() {
        settings.stored_launcher_shortcuts = StoredLauncherShortcuts::default();
        settings.data.launcher_shortcuts =
            resolve_launcher_shortcuts(&settings.stored_launcher_shortcuts);
    }
    let data = settings.data.clone();
    drop(db);
    drop(settings);
    if changed {
        if let Some(previous) = previous {
            // The handler only accepts the active ID, even if the OS fails to release the old one.
            let _ = manager.unregister(previous);
        }
    }
    publish(app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn complete_tutorial(app: AppHandle) -> Result<Preferences, String> {
    set_tutorial_completed(app, true)
}

#[tauri::command]
#[specta::specta]
pub fn set_launcher_action_shortcut(
    app: AppHandle,
    action: LauncherHotkey,
    shortcut: String,
) -> Result<Preferences, String> {
    let parsed = parse_shortcut(&shortcut, true)?;
    let stored_value = (parsed != default_launcher_shortcut(action, cfg!(target_os = "macos")))
        .then(|| parsed.to_string());

    let state = app.state::<PreferenceState>();
    let mut settings = state.settings.lock().unwrap();
    let mut next_stored = settings.stored_launcher_shortcuts.clone();
    match action {
        LauncherHotkey::SearchWeb => next_stored.search_web = stored_value,
        LauncherHotkey::Actions => next_stored.actions = stored_value,
        LauncherHotkey::Reveal => next_stored.reveal = stored_value,
        LauncherHotkey::CopyPath => next_stored.copy_path = stored_value,
        LauncherHotkey::OpenInTerminal => next_stored.open_in_terminal = stored_value,
    }
    let next_resolved = resolve_launcher_shortcuts(&next_stored);
    ensure_unique_launcher_shortcuts(&next_resolved)?;

    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .save_launcher_shortcuts(&next_stored)
        .map_err(error_message)?;

    settings.stored_launcher_shortcuts = next_stored;
    settings.data.launcher_shortcuts = next_resolved;
    let data = settings.data.clone();
    drop(settings);
    publish(&app, &data);
    Ok(data)
}

#[tauri::command]
#[specta::specta]
pub fn restart_tutorial(app: AppHandle) -> Result<Preferences, String> {
    let data = set_tutorial_completed(app.clone(), false)?;
    crate::show_launcher(&app, false);
    Ok(data)
}

fn set_tutorial_completed(app: AppHandle, completed: bool) -> Result<Preferences, String> {
    let state = app.state::<PreferenceState>();
    app.state::<Index>()
        .db
        .lock()
        .unwrap()
        .set_tutorial_completed(completed)
        .map_err(error_message)?;
    let mut settings = state.settings.lock().unwrap();
    settings.data.tutorial_completed = completed;
    let data = settings.data.clone();
    drop(settings);
    publish(&app, &data);
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn preferences_persist_a_valid_shortcut_and_theme() {
        let db = Database::open(Path::new(":memory:")).unwrap();
        assert_eq!(db.preferences().unwrap(), (Appearance::System, None));
        assert!(parse_shortcut("KeyK", false).is_err());
        let shortcut = parse_shortcut("Control+Alt+KeyK", false)
            .unwrap()
            .to_string();
        assert_eq!(
            parse_shortcut(&shortcut, false).unwrap().to_string(),
            shortcut
        );
        db.save_preferences(Appearance::System, Some(&shortcut))
            .unwrap();
        assert_eq!(
            db.preferences().unwrap(),
            (Appearance::System, Some(shortcut))
        );

        for key in ["ArrowDown", "Enter", "Escape"] {
            assert_eq!(
                parse_shortcut(key, true).unwrap_err(),
                "Up/Down arrows, Enter, and Esc are reserved for launcher navigation."
            );
        }
        let defaults = resolve_launcher_shortcuts(&StoredLauncherShortcuts::default());
        assert!(ensure_unique_launcher_shortcuts(&defaults).is_ok());
        let mut duplicate = defaults.clone();
        duplicate.reveal = duplicate.actions.clone();
        assert!(ensure_unique_launcher_shortcuts(&duplicate).is_err());
    }

    #[test]
    fn terminal_shortcut_cannot_duplicate_another_binding() {
        let stored = StoredLauncherShortcuts {
            reveal: Some(
                default_launcher_shortcut(
                    LauncherHotkey::OpenInTerminal,
                    cfg!(target_os = "macos"),
                )
                .to_string(),
            ),
            ..Default::default()
        };
        assert!(ensure_unique_launcher_shortcuts(&resolve_launcher_shortcuts(&stored)).is_err());
    }
}

#[derive(Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum AboutLink {
    Organization,
    Author,
}

#[tauri::command]
#[specta::specta]
pub async fn open_about_link(app: AppHandle, link: AboutLink) -> Result<(), String> {
    let url = match link {
        AboutLink::Organization => "https://github.com/x21labs",
        AboutLink::Author => "https://github.com/cyborgoat",
    };
    crate::open_browser(app, url.into()).await
}
