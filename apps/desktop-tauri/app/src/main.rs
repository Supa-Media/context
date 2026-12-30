//! The Context desktop app.
//!
//! One window on the hosted console, a menu bar, and the native work behind
//! `window.desktop`. Everything that is not a window lives in a crate under
//! `crates/` and is plugged in at `services.rs`.

// Without this Windows opens a black console window behind the app.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod calendar;
mod connect;
#[cfg(target_os = "macos")]
mod device;
mod dialogs;
mod flags;
#[cfg(debug_assertions)]
mod folder;
mod ground;
mod head_start;
mod instance;
mod ipc;
mod launch;
mod leave;
mod machine;
#[cfg(target_os = "macos")]
mod meeting_panel;
mod meetings;
mod menu;
mod moving;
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

/// What the crates log, on the error stream with the app's own lines.
struct Stderr;

impl log::Log for Stderr {
    fn enabled(&self, about: &log::Metadata) -> bool {
        about.level() <= log::Level::Info && about.target().starts_with("context_")
    }

    fn log(&self, record: &log::Record) {
        if self.enabled(record.metadata()) {
            eprintln!("[desktop] {}", record.args());
        }
    }

    fn flush(&self) {}
}

fn main() -> ExitCode {
    let _ = log::set_logger(&Stderr);
    log::set_max_level(log::LevelFilter::Info);
    let context = tauri::generate_context!();
    let read = Flags::read(
        std::env::args().skip(1),
        |key| std::env::var(key).ok(),
        &context.config().identifier,
    );
    let flags = match read {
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

    // After the claim: a second copy must not touch what the first is using.
    let moved = moving::bring(&flags);

    #[cfg(target_os = "macos")]
    let asked = flags.clone();
    let app = tauri::Builder::default()
        .register_uri_scheme_protocol(
            context_desktop_bridge::origin::MIRROR_SCHEME,
            |context, request| {
                let shell = Shell::of(context.app_handle());
                #[cfg(target_os = "macos")]
                if request.uri().host() == Some("device")
                    || context.webview_label() == "device-workspaces"
                {
                    return device::serve(shell.as_deref(), context.webview_label(), &request);
                }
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
            ipc::window_drag,
            #[cfg(target_os = "macos")]
            device::device_request
        ])
        .setup(move |app| {
            let shell = Shell::start(app.handle(), flags, moved)?;
            #[cfg(target_os = "macos")]
            device::install(&shell)?;
            only.listen(shell);
            Ok(())
        })
        .build(context);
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
        let over = matches!(event, RunEvent::Exit);
        on_run_event(&shell, event);
        if over {
            // Tauri's own last step, which it would only take after this.
            app.cleanup_before_exit();
            leave::now(0);
        }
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
        RunEvent::Exit => {
            shell.stop_now();
            shell.updates.leaving();
        }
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
