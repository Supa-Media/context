//! The Context desktop app.
//!
//! One window on the hosted console, a menu bar, and the native work behind
//! `window.desktop`. Everything that is not a window lives in a crate under
//! `crates/` and is plugged in at `services.rs`.

mod calendar;
mod connect;
mod dialogs;
mod flags;
#[cfg(debug_assertions)]
mod folder;
mod head_start;
mod instance;
mod ipc;
mod launch;
mod machine;
mod menu;
mod notices;
mod offline;
mod page;
mod picture;
mod platform;
mod rest;
mod services;
mod shell;
mod smoke;
mod stores;
mod tray;
mod updates;
mod window;
#[cfg(target_os = "macos")]
mod window_buttons;

use std::process::ExitCode;
use std::sync::Arc;

use tauri::RunEvent;

use crate::flags::Flags;
use crate::shell::Shell;

fn main() -> ExitCode {
    let flags = match Flags::read(std::env::args().skip(1), |key| std::env::var(key).ok()) {
        Ok(flags) => flags,
        Err(why) => {
            eprintln!("[desktop] {why}");
            return ExitCode::FAILURE;
        }
    };
    if flags.smoke.is_some() {
        smoke::arm(&flags);
    }
    if let Err(why) = services::before_state(&flags.data_dir) {
        eprintln!("[desktop] {why}");
        return ExitCode::FAILURE;
    }
    // Held until the process ends.
    let Some(only) = instance::claim(&flags) else {
        return ExitCode::SUCCESS;
    };

    #[cfg(target_os = "macos")]
    let asked = flags.clone();
    let app = tauri::Builder::default()
        .register_uri_scheme_protocol(
            context_desktop_bridge::origin::MIRROR_SCHEME,
            |context, request| {
                let shell = Shell::of(context.app_handle());
                offline::serve(
                    &request,
                    shell.as_ref().map_or("", |shell| shell.live.as_str()),
                    shell.as_ref().and_then(|shell| shell.mirror.as_deref()),
                )
            },
        )
        // Ours is made a moment later, in `Shell::finish_starting`.
        .enable_macos_default_menu(false)
        .invoke_handler(tauri::generate_handler![
            ipc::bridge,
            ipc::bridge_listen,
            ipc::window_drag
        ])
        .setup(move |app| {
            let shell = Shell::start(app.handle(), flags)?;
            only.listen(shell);
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(why) => {
            eprintln!("[desktop] the app could not start: {why}");
            return ExitCode::FAILURE;
        }
    };

    #[cfg(target_os = "macos")]
    head_start::begin(&asked);
    app.run(|app, event| {
        let Some(shell) = Shell::of(app) else { return };
        on_run_event(&shell, event);
    });
    ExitCode::SUCCESS
}

fn on_run_event(shell: &Arc<Shell>, event: RunEvent) {
    match event {
        // `None` is the last window going away. The app lives in the menu bar.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        // Quit from the Dock or a logout, which never asks first.
        RunEvent::Exit => shell.stop_now(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => window::show(shell),
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            for url in urls {
                window::open_link(shell, &url);
            }
        }
        _ => {}
    }
}
