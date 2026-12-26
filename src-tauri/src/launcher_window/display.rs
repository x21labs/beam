use super::*;

#[cfg(target_os = "macos")]
mod macos_panel {
    use objc2::{define_class, ClassType, MainThreadOnly};
    use objc2_app_kit::NSPanel;

    define_class!(
        #[unsafe(super(NSPanel))]
        #[thread_kind = MainThreadOnly]
        #[name = "BeamLauncherPanel"]
        pub struct BeamLauncherPanel;

        impl BeamLauncherPanel {
            #[unsafe(method(canBecomeKeyWindow))]
            fn can_become_key_window(&self) -> bool {
                true
            }

            #[unsafe(method(canBecomeMainWindow))]
            fn can_become_main_window(&self) -> bool {
                false
            }
        }
    );

    pub fn panel_class() -> &'static objc2::runtime::AnyClass {
        BeamLauncherPanel::class()
    }
}

#[cfg(target_os = "macos")]
fn configure_key_panel(window: &objc2_app_kit::NSWindow) -> &objc2_app_kit::NSPanel {
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSFloatingWindowLevel, NSPanel, NSWindowStyleMask};

    // SAFETY: Tauri owns the window on the main thread. The panel subclass
    // adds no ivars and keeps the existing window, delegate and webview.
    let obj = std::ptr::from_ref(window).cast_mut().cast::<AnyObject>();
    let target_class = macos_panel::panel_class();
    let panel = unsafe {
        if (*obj).class() != target_class {
            objc2::ffi::object_setClass(obj, target_class as *const _ as *const _);
        }
        &*obj.cast::<NSPanel>()
    };
    window.setStyleMask(window.styleMask() | NSWindowStyleMask::NonactivatingPanel);
    // Leave room above the panel for the input method's candidate window.
    window.setLevel(NSFloatingWindowLevel);
    window.setHidesOnDeactivate(false);
    panel.setFloatingPanel(true);
    panel.setBecomesKeyOnlyIfNeeded(false);
    panel
}

#[cfg(target_os = "macos")]
pub(super) fn configure_macos_launcher_window(window: &WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};

    let apply = |window: &WebviewWindow| {
        if MainThreadMarker::new().is_none() {
            return;
        }
        let Ok(ptr) = window.ns_window() else {
            return;
        };
        let ns_window = unsafe { &*ptr.cast::<NSWindow>() };
        let panel = configure_key_panel(ns_window);
        // Replace rather than OR into tao's default behavior: resizable=false sets
        // FullScreenNone, which conflicts with FullScreenAuxiliary in AppKit.
        // Move only when summoned. A pinned panel belongs to its current Space
        // and should disappear with that Space during Mission Control transitions.
        ns_window.setCollectionBehavior(
            NSWindowCollectionBehavior::MoveToActiveSpace
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Transient
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        panel.setWorksWhenModal(true);
    };

    if MainThreadMarker::new().is_some() {
        apply(window);
    } else {
        let win = window.clone();
        let _ = window.run_on_main_thread(move || apply(&win));
    }
}

#[cfg(target_os = "macos")]
pub(crate) type LauncherScreen = objc2::rc::Retained<objc2_app_kit::NSScreen>;

#[cfg(target_os = "macos")]
pub(crate) fn launcher_screen(_window: &WebviewWindow) -> Option<LauncherScreen> {
    use objc2_app_kit::{NSEvent, NSScreen};

    let main_thread = objc2::MainThreadMarker::new()?;
    // AppKit's main screen follows keyboard focus, which can move without the mouse.
    if let Some(screen) = NSScreen::mainScreen(main_thread) {
        return Some(screen);
    }
    let mouse = NSEvent::mouseLocation();
    let screens = NSScreen::screens(main_thread);
    screens
        .iter()
        .find(|screen| {
            let frame = screen.frame();
            mouse.x >= frame.origin.x
                && mouse.x < frame.origin.x + frame.size.width
                && mouse.y >= frame.origin.y
                && mouse.y < frame.origin.y + frame.size.height
        })
        .or_else(|| screens.firstObject())
}

#[cfg(target_os = "macos")]
pub(super) fn launcher_location(
    window: &WebviewWindow,
    target: Option<&LauncherScreen>,
) -> LauncherLocation {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSWindow;

    if MainThreadMarker::new().is_none() {
        return LauncherLocation::Here;
    }
    let Ok(ptr) = window.ns_window() else {
        return LauncherLocation::Here;
    };
    let ns_window = unsafe { &*(ptr as *const NSWindow) };
    if !ns_window.isOnActiveSpace() {
        return LauncherLocation::OtherSpace;
    }
    match (ns_window.screen(), target) {
        (Some(current), Some(target)) if current.frame() != target.frame() => {
            LauncherLocation::OtherDisplay
        }
        _ => LauncherLocation::Here,
    }
}

#[cfg(target_os = "macos")]
pub(super) fn position_launcher(window: &WebviewWindow, screen: &LauncherScreen) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSWindow;
    use objc2_foundation::NSPoint;

    if MainThreadMarker::new().is_none() {
        return;
    }
    let Ok(ptr) = window.ns_window() else {
        return;
    };
    let ns_window = unsafe { &*(ptr as *const NSWindow) };

    let visible = screen.visibleFrame();
    let window_frame = ns_window.frame();
    let anchor_height = LAUNCHER_ANCHOR_LOGICAL_HEIGHT.min(visible.size.height);
    let top_y = visible.origin.y + (visible.size.height + anchor_height) / 2.0;
    let origin_x = visible.origin.x + (visible.size.width - window_frame.size.width) / 2.0;
    let origin_y = (top_y - window_frame.size.height).max(visible.origin.y);
    ns_window.setFrameOrigin(NSPoint::new(origin_x.round(), origin_y.round()));
}

#[cfg(not(target_os = "macos"))]
pub(crate) type LauncherScreen = tauri::Monitor;

#[cfg(any(target_os = "windows", test))]
pub(super) fn is_desktop_class(class: &[u16]) -> bool {
    ["Progman", "WorkerW"]
        .iter()
        .any(|name| class.iter().copied().eq(name.encode_utf16()))
}

#[cfg(target_os = "windows")]
fn foreground_monitor(window: &WebviewWindow) -> Option<LauncherScreen> {
    use windows::Win32::{
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONULL},
        UI::WindowsAndMessaging::{
            GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow,
        },
    };

    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let foreground = GetForegroundWindow();
        // Explorer can host the desktop in a separate WorkerW spanning every
        // display. Let launcher_screen use the pointer for either desktop host.
        if foreground.is_invalid()
            || foreground == GetDesktopWindow()
            || foreground == GetShellWindow()
        {
            return None;
        }
        let mut class = [0u16; 256];
        let len = GetClassNameW(foreground, &mut class);
        if is_desktop_class(&class[..len as usize]) {
            return None;
        }
        // Keep following the focused app even if the pointer is elsewhere.
        let monitor = MonitorFromWindow(foreground, MONITOR_DEFAULTTONULL);
        if monitor.is_invalid() || !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return None;
        }
    }
    let rect = info.rcMonitor;
    window
        .monitor_from_point(
            f64::from(rect.left + rect.right) / 2.0,
            f64::from(rect.top + rect.bottom) / 2.0,
        )
        .ok()
        .flatten()
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn launcher_screen(window: &WebviewWindow) -> Option<LauncherScreen> {
    #[cfg(target_os = "windows")]
    if let Some(monitor) = foreground_monitor(window) {
        return Some(monitor);
    }
    window
        .cursor_position()
        .ok()
        .and_then(|cursor| window.monitor_from_point(cursor.x, cursor.y).ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten())
}

#[cfg(not(target_os = "macos"))]
pub(super) fn launcher_location(
    window: &WebviewWindow,
    target: Option<&LauncherScreen>,
) -> LauncherLocation {
    match (window.current_monitor().ok().flatten(), target) {
        (Some(current), Some(target)) if current.position() != target.position() => {
            LauncherLocation::OtherDisplay
        }
        _ => LauncherLocation::Here,
    }
}

#[cfg(not(target_os = "macos"))]
pub(super) fn position_launcher(window: &WebviewWindow, monitor: &LauncherScreen) {
    let (Ok(window_size), Ok(old_scale)) = (window.outer_size(), window.scale_factor()) else {
        return;
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let anchor_height =
        ((LAUNCHER_ANCHOR_LOGICAL_HEIGHT * scale).round() as i32).min(area.size.height as i32);
    let size = window_size
        .to_logical::<f64>(old_scale)
        .to_physical::<i32>(scale);
    let x = area.position.x + ((area.size.width as i32 - size.width) / 2).max(0);
    let available = area.size.height as i32;
    let offset = ((available - anchor_height) / 2).max(12);
    let y = area.position.y + offset.min((available - size.height).max(0));
    let _ = window.set_position(PhysicalPosition::new(x, y));
}
