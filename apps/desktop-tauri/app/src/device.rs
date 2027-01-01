//! The workspaces kept on this computer. They open in the main window, through its bridge. No HTTP server.
use crate::{awake, dialogs, shell::Shell, window};
use context_connection::TokenSource;
use context_device_link::{Moves, Notes, Reach};
use context_engine::device::Device;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::Manager;

pub fn account_changed(shell: &Shell) {
    if let Some(reach) = shell.app.try_state::<Reach>() {
        reach.changed();
    }
    awake::changed(shell);
}

pub fn install(shell: &Shell) {
    shell.app.manage(Moves::default());
    shell.app.manage(Mutex::new(kept(shell)));
    shell.app.manage(reach(shell));
    awake::install(shell);
}

/// Whether a workspace of whoever is signed in is kept here. Looks at the database, so never on the main thread.
pub fn hosts_any(app: &tauri::AppHandle) -> bool {
    let Some(shell) = Shell::of(app) else {
        return false;
    };
    let device = app.state::<Mutex<Device>>();
    !context_device_link::hosted(shell.connection.as_ref(), device.inner()).is_empty()
}

fn kept(shell: &Shell) -> Device {
    Device::new(shell.data_dir.join("device-workspaces"))
}

/// Whether this computer may keep notes. Asked while the menu is made, so it reads one folder and waits for nothing.
pub fn keeps_any(shell: &Shell) -> bool {
    kept(shell).keeps_any()
}

/// A copy of every note this computer keeps for whoever is signed in, as Markdown, in a folder they pick. It asks the cloud
/// nothing: a workspace deleted there, or given to someone else, still has its notes here. The originals stay.
pub fn save_kept(shell: &Arc<Shell>) {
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
            let mut kept = kept(&held);
            let owner = held.connection.owner();
            let account = owner.as_ref().and_then(|owner| owner.local_partition());
            kept.account(account).ok()?;
            Some(kept.copy_kept(folder.path()))
        })
        .await
        .ok()
        .flatten();
        let words = match copied {
            Some(Err(context_engine::Error::NotFound)) => dialogs::Words {
                title: "No notes to save",
                detail: "This computer keeps no notes for this account.",
            },
            Some(Ok(copied)) if copied.unread == 0 => dialogs::Words {
                title: "Your notes are saved",
                detail: "They are in the folder “Context notes from this computer”. The originals are still on this computer.",
            },
            Some(Ok(_)) => dialogs::Words {
                title: "Some notes couldn’t be saved",
                detail: "What could be read is in the folder “Context notes from this computer”. The originals are still on this computer.",
            },
            _ => dialogs::Words {
                title: "Couldn’t save your notes",
                detail: "Choose another folder, or free some space, and try again. The originals are still on this computer.",
            },
        };
        dialogs::tell(&shell, words);
    });
}

/// The owner's other devices and AI apps, and the people a workspace is shared
/// with, reach the ones hosted here for as long as this app runs and the computer is awake.
fn reach(shell: &Shell) -> Reach {
    let (tokens, app) = (shell.connection.clone(), shell.app.clone());
    let hosted = Arc::new(move || {
        let device = app.state::<Mutex<Device>>();
        context_device_link::hosted(tokens.as_ref(), device.inner())
    });
    let (tokens, app) = (shell.connection.clone(), shell.app.clone());
    let own = Arc::new(move |payload| {
        let device = app.state::<Mutex<Device>>();
        context_device_link::local_notes(tokens.as_ref(), device.inner(), payload)
    });
    let (tokens, app) = (shell.connection.clone(), shell.app.clone());
    let people = Arc::new(move |payload| {
        let device = app.state::<Mutex<Device>>();
        context_device_link::people_notes(tokens.as_ref(), device.inner(), payload)
    });
    let notes = Notes { own, people };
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
    account_changed(shell);
    done
}

/// The main window's notes on this computer (`context_device_link::local_notes`).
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

/// One step of a move between Context Cloud and this computer (`context_device_link::Moves`). Off the main thread: a step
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
