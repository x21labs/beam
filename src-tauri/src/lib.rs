mod core;
mod db;
mod icons;
mod index;
mod preferences;
mod shortcut_capture;
mod terminal;
mod updates;
mod watch;

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};

use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::Deserialize;
use specta::Type;
use tauri::{
    image::Image,
    menu::{IconMenuItem, IsMenuItem, Menu, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::ShortcutState;
use tauri_plugin_opener::OpenerExt;
use tauri_specta::{collect_commands, Builder, ErrorHandlingMode};

use crate::{
    core::search::{in_scope, SearchFilters, SearchResponse, SearchScope},
    db::Database,
    index::{Index, IndexStatus},
    preferences::{PreferenceState, PreferencesSection},
    watch::FileWatch,
};

#[cfg(target_os = "windows")]
const BLUR_GRACE_PERIOD: Duration = Duration::from_millis(800);
#[cfg(not(target_os = "windows"))]
const BLUR_GRACE_PERIOD: Duration = Duration::from_millis(300);

#[cfg(target_os = "windows")]
const INITIAL_BLUR_GRACE_PERIOD: Duration = Duration::from_millis(2500);
#[cfg(not(target_os = "windows"))]
const INITIAL_BLUR_GRACE_PERIOD: Duration = Duration::from_millis(600);

const INITIAL_SHOW_FALLBACK_DELAY: Duration = Duration::from_millis(1500);
const COPYRIGHT: &str = "© 2026 x21labs";

struct NativeState {
    picking_folder: AtomicBool,
    pending_initial_show: AtomicBool,
    ignore_blur_until: Mutex<Option<Instant>>,
    anchor_y: Mutex<Option<i32>>,
}

impl NativeState {
    fn new(show_on_launch: bool) -> Self {
        Self {
            picking_folder: AtomicBool::new(false),
            pending_initial_show: AtomicBool::new(show_on_launch),
            ignore_blur_until: Mutex::new(None),
            anchor_y: Mutex::new(None),
        }
    }

    fn arm_blur_grace(&self, duration: Duration) {
        if let Ok(mut until) = self.ignore_blur_until.lock() {
            *until = Some(Instant::now() + duration);
        }
    }

    fn reset_anchor_y(&self) {
        if let Ok(mut anchor) = self.anchor_y.lock() {
            *anchor = None;
        }
    }

    fn should_ignore_blur(&self) -> bool {
        if self.picking_folder.load(Ordering::Acquire) {
            return true;
        }
        self.ignore_blur_until
            .lock()
            .ok()
            .and_then(|until| *until)
            .is_some_and(|deadline| Instant::now() < deadline)
    }
}

fn should_show_on_launch<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    !args
        .into_iter()
        .any(|arg| matches!(arg.as_ref(), "--background" | "--hidden"))
}

struct FolderPicker<'a>(&'a AtomicBool);

impl Drop for FolderPicker<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Deserialize, Type)]
#[serde(rename_all = "snake_case")]
enum ItemAction {
    Open,
    Reveal,
    OpenInTerminal,
}

#[tauri::command]
#[specta::specta]
async fn search_query(
    app: AppHandle,
    query: String,
    scope: SearchScope,
    query_id: u32,
) -> Result<SearchResponse, String> {
    if query.chars().count() > 256 {
        return Err("Search queries are limited to 256 characters.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Index>().search(&query, scope, query_id)
    })
    .await
    .map_err(error_message)
}

#[tauri::command]
#[specta::specta]
fn index_status(app: AppHandle) -> IndexStatus {
    app.state::<Index>().status()
}

#[tauri::command]
#[specta::specta]
fn set_search_filters(app: AppHandle, filters: SearchFilters) -> Result<IndexStatus, String> {
    app.state::<Index>()
        .set_filters(&app, filters)
        .map_err(error_message)
}

#[tauri::command]
#[specta::specta]
async fn reset_search_scope(app: AppHandle) -> Result<IndexStatus, String> {
    let defaults = default_user_roots(&app);
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Index>()
            .reset_default_roots(&app, defaults)
            .map_err(error_message)
    })
    .await
    .map_err(error_message)?
}

fn default_user_roots(app: &AppHandle) -> Vec<String> {
    let resolver = app.path();
    let candidates = [
        resolver.desktop_dir().ok(),
        resolver.document_dir().ok(),
        resolver.download_dir().ok(),
    ];
    let mut roots = Vec::new();
    for path in candidates.into_iter().flatten() {
        if !path.is_dir() {
            continue;
        }
        if let Some(text) = path.to_str() {
            let owned = text.to_owned();
            if !roots.contains(&owned) {
                roots.push(owned);
            }
        }
    }
    roots
}

#[tauri::command]
#[specta::specta]
async fn choose_folder(window: WebviewWindow) -> Result<(), String> {
    let app = window.app_handle().clone();
    let native = app.state::<NativeState>();
    if native.picking_folder.swap(true, Ordering::AcqRel) {
        return Ok(());
    }
    let _picker = FolderPicker(&native.picking_folder);
    let selected = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_title("Choose a folder to index")
            .set_parent(&window)
            .blocking_pick_folder()
            .map(|path| path.into_path())
            .transpose()
    })
    .await
    .map_err(error_message)?
    .map_err(error_message)?;

    let Some(path) = selected else { return Ok(()) };
    let path = path
        .to_str()
        .ok_or("Beam could not read this folder’s path.")?;
    update_folder(&app, path, true)
}

#[tauri::command]
#[specta::specta]
async fn remove_folder(app: AppHandle, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || update_folder(&app, &path, false))
        .await
        .map_err(error_message)?
}

fn update_folder(app: &AppHandle, path: &str, add: bool) -> Result<(), String> {
    let index = app.state::<Index>();
    {
        let db = index.db.lock().unwrap();
        if add {
            db.add_root(path).map_err(error_message)?;
        } else {
            db.remove_root(path).map_err(error_message)?;
        }
        *index.roots.write().unwrap() = db.roots().map_err(error_message)?;
    }
    Index::queue_refresh(app, false);
    Ok(())
}

#[tauri::command]
#[specta::specta]
fn refresh_index(app: AppHandle) {
    Index::queue_refresh(&app, false);
}

#[tauri::command]
#[specta::specta]
async fn execute_action(app: AppHandle, path: String, action: ItemAction) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let index = app.state::<Index>();
        let item = {
            let db = index.db.lock().unwrap();
            db.item(&path)
                .map_err(error_message)?
                .filter(|item| in_scope(item, &index.roots.read().unwrap()))
                .ok_or("This item is no longer indexed.")?
        };
        let item_path = PathBuf::from(&item.path);
        if !item_path.exists() {
            Index::queue_refresh(&app, false);
            return Err("This item moved or was deleted. Beam is refreshing the index.".into());
        }
        match action {
            ItemAction::Open => {
                app.opener()
                    .open_path(&path, None::<&str>)
                    .map_err(error_message)?;
                let mut db = index.db.lock().unwrap();
                if let Ok(recents) = db.record_open(&path) {
                    *index.recents.write().unwrap() = recents;
                }
            }
            ItemAction::Reveal => {
                app.opener()
                    .reveal_item_in_dir(&item_path)
                    .map_err(error_message)?;
            }
            ItemAction::OpenInTerminal => {
                let roots = index.roots.read().unwrap().clone();
                let directory = terminal::working_directory(&item, &roots)?;
                let preferred = app.state::<PreferenceState>().preferred_terminal();
                terminal::open(&app, preferred, directory)?;
            }
        }
        hide_launcher(&app);
        Ok(())
    })
    .await
    .map_err(error_message)?
}

fn browser_target(query: &str) -> Result<String, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("Enter text to search the web.".into());
    }
    if query.chars().count() > 256 {
        return Err("Search queries are limited to 256 characters.".into());
    }
    if let Some(url) = normalize_browser_url(query) {
        return Ok(url);
    }
    Ok(format!(
        "https://www.google.com/search?q={}",
        utf8_percent_encode(query, NON_ALPHANUMERIC)
    ))
}

fn normalize_browser_url(query: &str) -> Option<String> {
    let trimmed = query.trim();
    if trimmed.contains(char::is_whitespace) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Some(trimmed.to_owned());
    }
    if trimmed.contains("://") {
        return None;
    }
    looks_like_hostname(trimmed).then(|| format!("https://{trimmed}"))
}

fn looks_like_hostname(value: &str) -> bool {
    let host = value.split(['/', '?', '#']).next().unwrap_or(value);
    let host = host.split_once('@').map_or(host, |(_, rest)| rest);
    let host = host
        .rsplit_once(':')
        .filter(|(_, port)| !port.is_empty() && port.chars().all(|ch| ch.is_ascii_digit()))
        .map_or(host, |(name, _)| name);
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    let mut labels = host.split('.');
    let Some(first) = labels.next() else {
        return false;
    };
    let Some(tld) = labels.next() else {
        return false;
    };
    !first.is_empty()
        && tld.len() >= 2
        && tld.chars().all(|ch| ch.is_ascii_alphabetic())
        && host.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
}

pub(crate) fn hide_launcher(app: &AppHandle) {
    if let Some(state) = app.try_state::<NativeState>() {
        state.reset_anchor_y();
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[tauri::command]
#[specta::specta]
async fn search_web(app: AppHandle, query: String) -> Result<(), String> {
    let url = browser_target(&query)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.opener()
            .open_url(&url, None::<&str>)
            .map_err(error_message)?;
        hide_launcher(&app);
        Ok(())
    })
    .await
    .map_err(error_message)?
}

#[tauri::command]
#[specta::specta]
fn hide_window(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(error_message)
}

#[tauri::command]
#[specta::specta]
fn resize_launcher(window: WebviewWindow, height: u32) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the launcher can be resized.".into());
    }
    let scale = window.scale_factor().map_err(error_message)?;
    let size = window
        .inner_size()
        .map_err(error_message)?
        .to_logical::<f64>(scale);
    let height = f64::from(height.clamp(96, 780));
    if (size.height - height).abs() < 1.0 {
        return Ok(());
    }

    let position = window.outer_position().map_err(error_message)?;
    let mut target_y = position.y;
    if let Some(state) = window.try_state::<NativeState>() {
        if let Ok(mut anchor) = state.anchor_y.lock() {
            let base_y = *anchor.get_or_insert(position.y);
            target_y = base_y;
            if let Ok(Some(monitor)) = window.current_monitor() {
                let monitor_top = monitor.position().y;
                let monitor_bottom = monitor_top + monitor.size().height as i32;
                let physical_height = (height * scale).round() as i32;
                let max_y = (monitor_bottom - physical_height - 12).max(monitor_top);
                target_y = base_y.min(max_y);
            }
        }
    }

    window
        .set_size(LogicalSize::new(size.width, height))
        .map_err(error_message)?;
    // Keep the search field in place as content below it expands or collapses,
    // nudging upward only if a downward dropdown would overflow the screen bottom.
    window
        .set_position(PhysicalPosition::new(position.x, target_y))
        .map_err(error_message)
}

fn trigger_initial_show(app: &AppHandle) {
    if app
        .try_state::<NativeState>()
        .is_some_and(|state| state.pending_initial_show.swap(false, Ordering::AcqRel))
    {
        show_launcher_with_grace(app, false, INITIAL_BLUR_GRACE_PERIOD);
    }
}

#[tauri::command]
#[specta::specta]
fn launcher_ready(app: AppHandle) {
    trigger_initial_show(&app);
}

pub(crate) fn show_launcher(app: &AppHandle, toggle: bool) {
    show_launcher_with_grace(app, toggle, BLUR_GRACE_PERIOD);
}

fn show_launcher_with_grace(app: &AppHandle, toggle: bool, grace: Duration) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if app
        .try_state::<NativeState>()
        .is_some_and(|state| state.picking_folder.load(Ordering::Acquire))
        || app
            .try_state::<PreferenceState>()
            .is_some_and(|state| state.is_recording())
    {
        return;
    }
    if toggle && window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
        hide_launcher(app);
        return;
    }
    if let Some(state) = app.try_state::<NativeState>() {
        state.reset_anchor_y();
        state.arm_blur_grace(grace);
    }
    #[cfg(target_os = "macos")]
    let _ = app.show();
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit("launcher://summoned", ());
}

fn setup_launcher(app: &AppHandle) -> tauri::Result<()> {
    app.manage(NativeState::new(should_show_on_launch(std::env::args().skip(1))));

    let show = tray_menu_item(
        app,
        "show",
        "Open Beam",
        tauri::include_image!("icons/tray/open.png"),
    )?;
    let preferences = tray_menu_item(
        app,
        "preferences",
        "Settings…",
        tauri::include_image!("icons/tray/settings.png"),
    )?;
    let check_for_updates = tray_menu_item(
        app,
        "check_for_updates",
        "Check for Updates…",
        tauri::include_image!("icons/tray/updates.png"),
    )?;
    let about = tray_menu_item(
        app,
        "about",
        "About Beam",
        tauri::include_image!("icons/tray/about.png"),
    )?;
    let quit = tray_menu_item(
        app,
        "quit",
        "Quit Beam",
        tauri::include_image!("icons/tray/quit.png"),
    )?;
    let menu = build_tray_menu(
        app,
        &[
            &show,
            &PredefinedMenuItem::separator(app)?,
            &preferences,
            &PredefinedMenuItem::separator(app)?,
            &check_for_updates,
            &about,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    app.manage(updates::UpdateCheck::new(check_for_updates));

    let mut tray = TrayIconBuilder::new()
        .menu(&menu)
        .show_menu_on_left_click(true)
        .tooltip("Beam")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_launcher(app, false),
            "check_for_updates" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move { updates::run(&app, None).await });
            }
            "preferences" => {
                let _ = preferences::open_preferences(app.clone(), PreferencesSection::Hotkeys);
            }
            "about" => show_about(app),
            "quit" => app.exit(0),
            _ => {}
        });
    #[cfg(target_os = "macos")]
    {
        // Template glyph: macOS recolours from alpha to match the menu bar.
        tray = tray.icon_templated(tauri::include_image!("icons/trayTemplate@2x.png"));
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn build_tray_menu(
    app: &AppHandle,
    items: &[&dyn IsMenuItem<tauri::Wry>],
) -> tauri::Result<Menu<tauri::Wry>> {
    #[cfg(target_os = "macos")]
    if objc2::available!(macos = 27.0) {
        use std::ptr::NonNull;

        use block2::RcBlock;
        use objc2::{msg_send, MainThreadMarker};
        use objc2_app_kit::{NSMenu, NSMenuDidAddItemNotification};
        use objc2_foundation::{NSNotification, NSNotificationCenter};

        // Tauri keeps its NSMenu private. AppKit posts this notification synchronously
        // for each item appended while we build the tray menu on the main thread.
        let on_item_added = RcBlock::new(|notification: NonNull<NSNotification>| {
            if MainThreadMarker::new().is_none() {
                return;
            }
            let notification = unsafe { notification.as_ref() };
            let Some(menu) = notification
                .object()
                .and_then(|object| object.downcast::<NSMenu>().ok())
            else {
                return;
            };
            if let Some(item) = menu
                .itemArray()
                .lastObject()
                .filter(|item| item.image().is_some())
            {
                // NSMenuItemImageVisibilityVisible is 1 in the macOS 27 SDK.
                // objc2-app-kit 0.3 has no binding for this setter yet.
                let _: () = unsafe { msg_send![&*item, setPreferredImageVisibility: 1isize] };
            }
        });

        let center = NSNotificationCenter::defaultCenter();
        let observer = unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(NSMenuDidAddItemNotification),
                None,
                None,
                &on_item_added,
            )
        };
        let menu = Menu::with_items(app, items);
        unsafe { center.removeObserver((*observer).as_ref()) };
        return menu;
    }

    Menu::with_items(app, items)
}

fn tray_menu_item(
    app: &AppHandle,
    id: &str,
    title: &str,
    icon: Image<'_>,
) -> tauri::Result<IconMenuItem<tauri::Wry>> {
    let item = IconMenuItem::with_id(app, id, title, true, None, None::<&str>)?;
    item.set_icon_templated(Some(icon))?;
    Ok(item)
}

#[cfg(target_os = "macos")]
fn show_about(app: &AppHandle) {
    use objc2::{rc::Retained, AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{
        NSAboutPanelOptionApplicationIcon, NSAboutPanelOptionApplicationName,
        NSAboutPanelOptionApplicationVersion, NSApplication, NSImage,
    };
    use objc2_foundation::{NSData, NSDictionary, NSString};

    let version = app.package_info().version.to_string();
    let _ = app.run_on_main_thread(move || {
        let Some(main_thread) = MainThreadMarker::new() else {
            return;
        };
        let application = NSApplication::sharedApplication(main_thread);
        let copyright_key = NSString::from_str("Copyright");
        let mut keys = unsafe {
            vec![
                NSAboutPanelOptionApplicationName,
                NSAboutPanelOptionApplicationVersion,
                &copyright_key,
            ]
        };
        let mut values = [
            NSString::from_str("Beam"),
            NSString::from_str(&version),
            NSString::from_str(COPYRIGHT),
        ]
        .map(|value| Retained::into_super(Retained::into_super(value)))
        .to_vec();
        let data = NSData::with_bytes(include_bytes!("../icons/128x128.png"));
        if let Some(icon) = NSImage::initWithData(NSImage::alloc(), &data) {
            keys.push(unsafe { NSAboutPanelOptionApplicationIcon });
            values.push(Retained::into_super(Retained::into_super(icon)));
        }

        let options = NSDictionary::from_retained_objects(&keys, &values);
        // AppKit expects strings for the name, version and copyright, and an NSImage for the icon.
        unsafe { application.orderFrontStandardAboutPanelWithOptions(&options) };
    });
}

#[cfg(not(target_os = "macos"))]
fn show_about(app: &AppHandle) {
    let version = &app.package_info().version;
    app.dialog()
        .message(format!(
            "Beam {version}\n\nMIT License\nhttps://beam.x21labs.com\n\n{COPYRIGHT}"
        ))
        .title("About Beam")
        .show(|_| {});
}

fn error_message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{browser_target, normalize_browser_url, should_show_on_launch, NativeState};

    #[test]
    fn browser_target_builds_google_search_and_normalizes_urls() {
        assert!(browser_target("").is_err());
        assert_eq!(
            browser_target("hello world").unwrap(),
            "https://www.google.com/search?q=hello%20world"
        );
        assert_eq!(
            normalize_browser_url("https://example.com/path"),
            Some("https://example.com/path".into())
        );
        assert_eq!(
            normalize_browser_url("example.com"),
            Some("https://example.com".into())
        );
        assert_eq!(normalize_browser_url("not a url"), None);
        assert_eq!(
            browser_target("github.com/x21labs/beam").unwrap(),
            "https://github.com/x21labs/beam"
        );
    }

    #[test]
    fn launch_visibility_respects_background_flags_and_blur_grace() {
        assert!(should_show_on_launch(["--verbose"]));
        assert!(!should_show_on_launch(["--background"]));
        assert!(!should_show_on_launch(["--hidden"]));

        let state = NativeState::new(true);
        assert!(!state.should_ignore_blur());
        state.arm_blur_grace(Duration::from_secs(5));
        assert!(state.should_ignore_blur());
        state.arm_blur_grace(Duration::ZERO);
        assert!(!state.should_ignore_blur());
    }
}

pub fn run() {
    let bindings = Builder::new()
        .error_handling(ErrorHandlingMode::Throw)
        .commands(collect_commands![
            search_query,
            index_status,
            set_search_filters,
            reset_search_scope,
            preferences::preferences,
            preferences::terminal_options,
            preferences::set_preferred_terminal,
            preferences::open_preferences,
            preferences::set_appearance,
            preferences::set_opacity,
            preferences::set_launcher_shortcut,
            preferences::set_launcher_action_shortcut,
            preferences::reset_all_shortcuts,
            preferences::set_shortcut_recording,
            preferences::complete_tutorial,
            preferences::restart_tutorial,
            updates::check_for_updates,
            choose_folder,
            remove_folder,
            refresh_index,
            execute_action,
            search_web,
            hide_window,
            resize_launcher,
            launcher_ready
        ]);
    #[cfg(debug_assertions)]
    if std::env::args().any(|arg| arg == "--export-bindings") {
        bindings
            .export(
                specta_typescript::Typescript::default(),
                concat!(env!("CARGO_MANIFEST_DIR"), "/../src/bindings.ts"),
            )
            .expect("Could not export Beam’s IPC bindings");
        return;
    }

    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("beam-icon", |context, request, responder| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(icons::response(&app, request))
            });
        })
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_launcher(app, false)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed
                        && app
                            .try_state::<PreferenceState>()
                            .is_some_and(|state| state.should_toggle_launcher(app, shortcut))
                    {
                        show_launcher(app, true);
                    }
                })
                .build(),
        )
        .invoke_handler(bindings.invoke_handler())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let mut db = Database::open(&data.join("beam.sqlite"))?;
            if !db.defaults_seeded()? {
                if db.roots()?.is_empty() {
                    let defaults = default_user_roots(app.handle());
                    if !defaults.is_empty() {
                        db.replace_roots(&defaults)?;
                    }
                }
                db.mark_defaults_seeded()?;
            }
            app.manage(PreferenceState::load(app.handle(), &db)?);
            app.manage(Index::new(db)?);
            app.manage(icons::ResultIcons::default());
            setup_launcher(app.handle())?;
            if let Err(error) = FileWatch::start(app.handle()) {
                app.state::<Index>()
                    .set_watch_error(Some(format!("Live file indexing is unavailable: {error}")));
            }
            Index::queue_refresh(app.handle(), true);
            if app
                .try_state::<NativeState>()
                .is_some_and(|state| state.pending_initial_show.load(Ordering::Acquire))
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(INITIAL_SHOW_FALLBACK_DELAY);
                    let show = handle.clone();
                    let _ = handle.run_on_main_thread(move || trigger_initial_show(&show));
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == preferences::WINDOW_LABEL {
                if matches!(
                    event,
                    WindowEvent::Focused(false) | WindowEvent::CloseRequested { .. }
                ) {
                    if let Some(state) = window.try_state::<PreferenceState>() {
                        state.stop_recording(window.app_handle());
                    }
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
                return;
            }
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                WindowEvent::Focused(false) => {
                    let tutorial_active = window
                        .try_state::<PreferenceState>()
                        .is_some_and(|prefs| prefs.is_tutorial_active());
                    if !tutorial_active
                        && window
                            .try_state::<NativeState>()
                            .is_some_and(|state| !state.should_ignore_blur())
                    {
                        hide_launcher(window.app_handle());
                    }
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("Could not start Beam")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_launcher(_app, false);
            }
        });
}
