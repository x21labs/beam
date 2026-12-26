//! macOS native regression. Run explicitly with cargo run --example chat_panel_close.
//! AppKit requires the process main thread, which the Rust test runner does not use.
#[cfg(target_os = "macos")]
#[path = "../src/editor_windows/chat_panel.rs"]
mod chat_panel;

#[cfg(target_os = "macos")]
fn main() {
    use objc2_app_kit::NSWindow;
    use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};

    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    let mut app = tauri::Builder::default().build(context).unwrap();
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    let mut closed = 0;
    let mut requests = 0;
    let open = |app: &tauri::AppHandle| {
        let window = WebviewWindowBuilder::new(
            app,
            "chat-test",
            WebviewUrl::External("about:blank".parse().unwrap()),
        )
        .visible(false)
        .focused(false)
        .title("Beam panel close test")
        .build()
        .unwrap();
        // SAFETY: The native owner is alive throughout this main-thread callback.
        let owner = unsafe { &*window.ns_window().unwrap().cast::<NSWindow>() };
        let panel = chat_panel::attach(owner).unwrap();
        chat_panel::order_chat(&panel);
        assert!(panel.isVisible() && panel.canBecomeKeyWindow());
        assert!(!owner.isVisible());
        panel.performClose(None);
    };
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(15));
        eprintln!("Timed out waiting for native close");
        std::process::exit(1);
    });
    let code = app.run_return(move |app, event| match event {
        RunEvent::Ready => open(app),
        RunEvent::WindowEvent {
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } => {
            api.prevent_close();
            requests += 1;
            let window = app.get_webview_window("chat-test").unwrap();
            // SAFETY: Close was intercepted and the owner is still alive.
            let owner = unsafe { &*window.ns_window().unwrap().cast::<NSWindow>() };
            let panel = chat_panel::current().unwrap();
            assert!(panel.isVisible());
            if requests == 1 {
                // Cancel once. The original panel must remain usable.
                assert_eq!(panel, chat_panel::attach(owner).unwrap());
                panel.performClose(None);
                return;
            }
            let view = panel.contentView().unwrap();
            chat_panel::detach(owner);
            assert_eq!(owner.contentView().unwrap(), view);
            assert!(chat_panel::current().is_none());
            window.destroy().unwrap();
        }
        RunEvent::WindowEvent {
            event: WindowEvent::Destroyed,
            ..
        } => {
            closed += 1;
            if closed == 1 {
                open(app);
            } else {
                assert_eq!((requests, closed), (3, 2));
                app.exit(0);
            }
        }
        RunEvent::ExitRequested { api, .. } if closed < 2 => api.prevent_exit(),
        _ => {}
    });
    assert_eq!(code, 0);
}

#[cfg(not(target_os = "macos"))]
fn main() {}
