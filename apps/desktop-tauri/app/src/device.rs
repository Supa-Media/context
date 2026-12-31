//! Mac-only, separate from the cloud window and its bridge. No HTTP server.
use crate::{dialogs, shell::Shell};
use context_connection::TokenSource;
use context_device_link::{Moves, Reach, Selection, Shares};
use context_engine::device::Device;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::{
    ipc::CapabilityBuilder,
    webview::{NewWindowResponse, PermissionResponse},
    Manager, WebviewUrl, WebviewWindowBuilder,
};

const LABEL: &str = "device-workspaces";
const URL: &str = "tauri://localhost/";

struct WindowAccount(Mutex<Option<context_connection::Owner>>);

// Pin the rendered window to its original account until destruction. In
// particular, cancelling a close must never transfer a draft to another user.
fn window_owner(shell: &Shell) -> Result<Option<context_connection::Owner>, u16> {
    let current = shell.connection.owner();
    let state = shell.app.state::<WindowAccount>();
    let pinned = state.inner().0.lock().map_err(|_| 503u16)?;
    if pinned.as_ref().and_then(|o| o.local_partition())
        != current.as_ref().and_then(|o| o.local_partition())
    {
        return Err(403);
    }
    Ok(current)
}

pub fn account_changed(shell: &Arc<Shell>) {
    if let Some(reach) = shell.app.try_state::<Reach>() {
        reach.changed();
    }
    let Some(window) = shell.app.get_webview_window(LABEL) else {
        return;
    };
    if window_owner(shell).is_err() {
        shell.app.state::<Shares>().clear();
        let _ = window.hide();
        let _ = window
            .eval("document.documentElement.style.visibility='hidden';document.body.inert=true");
        finish(shell, Finish::Close);
    }
}

pub fn install(shell: &Shell) -> tauri::Result<()> {
    shell
        .app
        .manage(WindowAccount(Mutex::new(shell.connection.owner())));
    shell.app.manage(Shares::default());
    shell.app.manage(Moves::default());
    shell.app.manage(Mutex::new(Device::new(
        shell.data_dir.join("device-workspaces"),
    )));
    shell.app.manage(reach(shell));
    shell.app.add_capability(
        CapabilityBuilder::new("device-workspaces")
            .local(true)
            .webview(LABEL)
            .permission("allow-device-request"),
    )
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

pub fn show(shell: &Arc<Shell>) {
    if try_show(shell).is_err() {
        dialogs::tell(
            shell,
            dialogs::Words {
                title: "Couldn’t open local workspaces",
                detail: "Restart Context and try again.",
            },
        );
    }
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
        let id = payload["workspaceId"].as_str().map(str::to_owned);
        let device = shell.app.state::<Mutex<Device>>();
        let said = tauri::async_runtime::block_on(shell.app.state::<Moves>().answer(
            shell.connection.as_ref(),
            device.inner(),
            payload,
        ));
        // What a share showed is a backup from here on, or not here yet. Either way it is not the workspace.
        if let Some(id) = id.filter(|_| said["value"]["step"] == "done") {
            shell.app.state::<Shares>().stop(&id);
        }
        said
    })
    .await
    .unwrap_or_else(|_| json!({"ok":false,"status":503}))
}

pub fn try_show(shell: &Arc<Shell>) -> tauri::Result<()> {
    open(shell, false)
}

pub fn open(shell: &Arc<Shell>, hosting: bool) -> tauri::Result<()> {
    if let Some(window) = shell.app.get_webview_window(LABEL) {
        if window_owner(shell).is_err() {
            finish(shell, Finish::Close);
            return Err(std::io::Error::other("Previous account window is closing").into());
        }
        window.eval("document.documentElement.style.visibility=''")?;
        if hosting {
            window.eval("window.dispatchEvent(new Event('workspace-hosted'))")?;
        }
        window.unminimize()?;
        window.show()?;
        return window.set_focus();
    }
    *shell.app.state::<WindowAccount>().inner().0.lock().unwrap() = shell.connection.owner();
    let (x, y) = context_desktop_bridge::window::TRAFFIC_LIGHTS;
    let window = WebviewWindowBuilder::new(&shell.app, LABEL, WebviewUrl::App("index.html".into()))
        .title("On this Mac")
        .inner_size(1100., 780.)
        .min_inner_size(940., 560.)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(
            x,
            crate::window_buttons::y_for(y),
        ))
        .initialization_script("window.contextLocalDesktop=true;window.contextLocalMac=true;")
        .disable_drag_drop_handler()
        .on_navigation(|url| url.as_str() == URL)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_download(|_, _| false)
        .build()?;
    let _ = crate::window::no_screen_capture(&window);
    let held = shell.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            held.app.state::<Shares>().clear();
        }
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            finish(&held, Finish::Close);
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn device_request(
    webview: tauri::Webview,
    op: String,
    mut args: Value,
) -> Result<Value, u16> {
    if webview.label() != LABEL || webview.url().ok().as_ref().map(url::Url::as_str) != Some(URL) {
        return Err(403);
    }
    if args.to_string().len() > 4 * 1024 * 1024 {
        return Err(413);
    }
    let shell = Shell::of(webview.app_handle()).ok_or(503u16)?;
    let requested_by = window_owner(&shell)?;
    // No network activity on startup, catalog, device edits or status reads.
    // A sharing request originates only in this isolated local window.
    let shares = shell.app.state::<Shares>();
    match op.as_str() {
        "shareStatus" => return Ok(shares.status(args["id"].as_str().ok_or(400u16)?)),
        "stopSharing" => {
            shares.stop(args["id"].as_str().ok_or(400u16)?);
            return Ok(json!({"state":"off"}));
        }
        "shareAudience" => return shares.audience(shell.connection.as_ref()).await,
        "startSharing" => {
            let selection: Selection = serde_json::from_value(args).map_err(|_| 400u16)?;
            let active = shell.app.get_webview_window(LABEL).ok_or(403u16)?;
            if !active.is_focused().unwrap_or(false) {
                return Err(403);
            }
            let state = shell.app.state::<Mutex<Device>>();
            let mut device = state.lock().map_err(|_| 503u16)?;
            let owner = window_owner(&shell)?.ok_or(401u16)?;
            device
                .account(owner.local_partition())
                .map_err(|_| 403u16)?;
            let db = device
                .share_writer(&selection.id, &selection.workspace)
                .map_err(|_| 403u16)?;
            drop(device);
            return shares.start(shell.connection.clone(), db, selection);
        }
        _ => {}
    }
    let source = if op == "import" {
        let picked = dialogs::on_main(&shell, |shell| {
            let mut picker = rfd::AsyncFileDialog::new()
                .set_title("Choose a trusted Context workspace.sqlite file")
                .add_filter("Context workspace", &["sqlite"]);
            if let Some(window) = shell.app.get_webview_window(LABEL) {
                picker = picker.set_parent(&window);
            }
            picker.pick_file()
        })
        .await
        .flatten()
        .ok_or(499u16)?;
        let path = picked.path();
        if path.file_name().and_then(|s| s.to_str()) != Some("workspace.sqlite") {
            return Err(400);
        }
        Some(path.parent().ok_or(400u16)?.to_path_buf())
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = shell.app.state::<Mutex<Device>>();
        let mut device = state.lock().map_err(|_| 503u16)?;
        let owner = window_owner(&shell)?;
        if requested_by != owner {
            return Err(403u16);
        }
        device
            .account(owner.as_ref().and_then(|o| o.local_partition()))
            .map_err(|_| 403u16)?;
        let reply = match op.as_str() {
            "catalog" => device.catalog(),
            "create" | "import" => device
                .create(args["name"].as_str().ok_or(400u16)?, source.as_deref())
                .map(|id| json!({"id":id})),
            "execute" => {
                let command = args.get_mut("command").ok_or(400u16)?.take();
                device.execute(args["id"].as_str().ok_or(400u16)?, command)
            }
            _ => return Err(403u16),
        };
        reply.map_err(|e| match e.code() {
            "conflict" => 409,
            "invalid" => 400,
            "forbidden" => 403,
            "not_found" => 404,
            _ => 503,
        })
    })
    .await
    .map_err(|_| 503u16)?
}

// Native destruction cannot wait for a JS beforeunload handler. Freeze edits
// and wait for the exact save promise before destroying this webview.
#[derive(Clone, Copy)]
pub enum Finish {
    Close,
    Quit,
    Reload,
}

pub fn finish(shell: &Arc<Shell>, action: Finish) -> bool {
    use std::sync::atomic::{AtomicBool, Ordering};
    static BUSY: AtomicBool = AtomicBool::new(false);
    let Some(window) = shell.app.get_webview_window(LABEL) else {
        return false;
    };
    if BUSY.swap(true, Ordering::AcqRel) {
        return true;
    }
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        let started=crate::window::ask(&window,"(() => {document.body.inert=true; window.localSaved = null; Promise.resolve(window.flushLocalNote?.() ?? true).then(ok=>window.localSaved=ok,()=>window.localSaved=false); return true;})()").await;
        let mut saved = false;
        if started == Some(Value::Bool(true)) {
            for _ in 0..200 {
                match crate::window::ask(&window, "window.localSaved").await {
                    Some(Value::Bool(ok)) => {
                        saved = ok;
                        break;
                    }
                    Some(Value::Null) => {
                        tokio::time::sleep(std::time::Duration::from_millis(50)).await
                    }
                    _ => break,
                }
            }
        }
        if !saved {
            let reply = dialogs::on_main(&shell, |shell| {
                let mut dialog = rfd::AsyncMessageDialog::new()
                    .set_title("This edit may not be saved")
                    .set_description("Keep the window open to copy the text or try saving again. Discarding loses unsaved changes.")
                    .set_buttons(rfd::MessageButtons::YesNoCancelCustom("Keep Editing".into(), "Discard Changes".into(), "Cancel".into()));
                if window_owner(shell).is_err() {
                    dialog = dialog.set_description("Sign back in to the previous account to recover its unsaved edit. Discarding loses that edit.")
                        .set_buttons(rfd::MessageButtons::YesNoCancelCustom("Keep Draft".into(), "Discard Changes".into(), "Cancel".into()));
                } else if let Some(view) = shell.app.get_webview_window(LABEL) {
                    dialog=dialog.set_parent(&view);
                }
                dialog.show()
            }).await;
            if !matches!(reply,Some(rfd::MessageDialogResult::Custom(ref answer)) if answer=="Discard Changes")
            {
                let _ = window.eval("document.body.inert=false");
                BUSY.store(false, Ordering::Release);
                return;
            }
        }
        let done = match action {
            Finish::Reload if window_owner(&shell).is_err() => window.destroy().is_ok(),
            Finish::Reload => window.reload().is_ok(),
            Finish::Close => window.destroy().is_ok(),
            Finish::Quit => {
                shell.quit_after_save();
                true
            }
        };
        if !done {
            let _ = window.eval("document.body.inert=false");
            if window_owner(&shell).is_ok() {
                let _ = window.set_focus();
            }
            dialogs::tell(
                &shell,
                dialogs::Words {
                    title: "Your workspace is still open",
                    detail: "Check the last edit. Copy any unsaved text before closing.",
                },
            );
        }
        BUSY.store(false, Ordering::Release);
    });
    true
}

pub fn view_command(shell: &Arc<Shell>, command: &str) -> bool {
    let Some(window) = shell
        .app
        .get_webview_window(LABEL)
        .filter(|w| w.is_focused().unwrap_or(false))
    else {
        return false;
    };
    let step = match command {
        "reload" => return finish(shell, Finish::Reload),
        "zoom-in" => 0.5,
        "zoom-out" => -0.5,
        "zoom-reset" => 0.,
        _ => return false,
    };
    static LEVEL: Mutex<f64> = Mutex::new(0.);
    if let Ok(mut level) = LEVEL.lock() {
        *level = if step == 0. {
            0.
        } else {
            (*level + step).clamp(-6., 6.)
        };
        let factor = context_desktop_bridge::window::zoom_factor(*level);
        let _ = window.set_zoom(factor);
        let (width, height) = context_desktop_bridge::window::minimum_size(factor);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(width, height)));
    }
    true
}
