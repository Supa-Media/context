//! The workspaces kept on this Mac. They open in the main window, through its bridge. No HTTP server.
use crate::{dialogs, shell::Shell, window};
use context_device_link::{Moves, Reach};
use context_engine::device::Device;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::Manager;

pub fn account_changed(shell: &Shell) {
    if let Some(reach) = shell.app.try_state::<Reach>() {
        reach.changed();
    }
}

pub fn install(shell: &Shell) {
    shell.app.manage(Moves::default());
    shell.app.manage(Mutex::new(kept(shell)));
    shell.app.manage(reach(shell));
}

fn kept(shell: &Shell) -> Device {
    Device::new(shell.data_dir.join("device-workspaces"))
}

/// Whether this Mac has a workspace that no account hosts, which the window can't open.
/// Asked while the menu is made, so it reads the folder and waits for nothing.
pub fn has_unhosted(shell: &Shell) -> bool {
    kept(shell).has_unhosted()
}

/// The way to those notes: a copy of them all as Markdown, in a folder the person picks. The originals stay.
pub fn save_unhosted(shell: &Arc<Shell>) {
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        let picked = dialogs::on_main(&shell, |shell| {
            let mut picker =
                rfd::AsyncFileDialog::new().set_title("Choose where to save your notes");
            if let Some(window) = window::get(shell) {
                picker = picker.set_parent(&window);
            }
            picker.pick_folder()
        })
        .await
        .flatten();
        let Some(folder) = picked else { return };
        let held = shell.clone();
        let copied = tauri::async_runtime::spawn_blocking(move || {
            kept(&held).copy_unhosted(folder.path()).ok()
        })
        .await
        .ok()
        .flatten();
        let words = match copied {
            Some(copied) if copied.unread == 0 => dialogs::Words {
                title: "Your notes are saved",
                detail: "They are in the folder “Context notes from this Mac”. The originals are still on this Mac.",
            },
            Some(_) => dialogs::Words {
                title: "Some notes couldn’t be saved",
                detail: "What could be read is in the folder “Context notes from this Mac”. The originals are still on this Mac.",
            },
            None => dialogs::Words {
                title: "Couldn’t save your notes",
                detail: "Choose another folder, or free some space, and try again. The originals are still on this Mac.",
            },
        };
        dialogs::tell(&shell, words);
    });
}

/// The owner's other devices and connected apps reach the workspaces hosted
/// here for as long as this app runs and the Mac is awake.
fn reach(shell: &Shell) -> Reach {
    let (tokens, app) = (shell.connection.clone(), shell.app.clone());
    let hosted = Arc::new(move || {
        let device = app.state::<Mutex<Device>>();
        context_device_link::hosted(tokens.as_ref(), device.inner())
    });
    let (tokens, app) = (shell.connection.clone(), shell.app.clone());
    let notes = Arc::new(move |payload| {
        let device = app.state::<Mutex<Device>>();
        context_device_link::local_notes(tokens.as_ref(), device.inner(), payload)
    });
    let connection = shell.connection.clone();
    let computer = gethostname::gethostname().to_string_lossy().into_owned();
    // `install` runs before the app's own runtime is entered.
    tauri::async_runtime::block_on(async { Reach::start(connection, hosted, notes, &computer) })
}

pub async fn host(shell: &Shell, payload: Value) -> Result<(), u16> {
    let device = shell.app.state::<Mutex<Device>>();
    let done =
        context_device_link::host_workspace(shell.connection.as_ref(), device.inner(), payload)
            .await;
    shell.app.state::<Reach>().changed();
    done
}

/// The main window's notes on this Mac (`context_device_link::local_notes`).
/// Off the main thread: a large save must not stall the window.
pub async fn notes(shell: &Arc<Shell>, payload: Value) -> Value {
    let shell = shell.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let device = shell.app.state::<Mutex<Device>>();
        context_device_link::local_notes(shell.connection.as_ref(), device.inner(), payload)
    })
    .await
    .unwrap_or_else(|_| json!({"ok":false,"status":503}))
}

/// One step of a move between Context Cloud and this Mac (`context_device_link::Moves`). Off the main thread: a step
/// reads and hashes notes between its calls.
pub async fn move_step(shell: &Arc<Shell>, payload: Value) -> Value {
    let shell = shell.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let device = shell.app.state::<Mutex<Device>>();
        tauri::async_runtime::block_on(shell.app.state::<Moves>().answer(
            shell.connection.as_ref(),
            device.inner(),
            payload,
        ))
    })
    .await
    .unwrap_or_else(|_| json!({"ok":false,"status":503}))
}
