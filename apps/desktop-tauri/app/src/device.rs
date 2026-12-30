//! Mac-only, separate from the cloud window and its bridge. No HTTP server.
use crate::{dialogs, shell::Shell};
use context_device_link::{Selection, Shares};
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

pub fn install(shell: &Shell) -> tauri::Result<()> {
    shell.app.manage(Shares::default());
    shell.app.manage(Mutex::new(Device::new(
        shell.data_dir.join("device-workspaces"),
    )));
    shell.app.add_capability(
        CapabilityBuilder::new("device-workspaces")
            .local(true)
            .webview(LABEL)
            .permission("allow-device-request"),
    )
}

pub fn show(shell: &Arc<Shell>) {
    if let Some(window) = shell.app.get_webview_window(LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let (x, y) = context_desktop_bridge::window::TRAFFIC_LIGHTS;
    let opened = WebviewWindowBuilder::new(&shell.app, LABEL, WebviewUrl::App("index.html".into()))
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
        .build();
    if let Ok(window) = opened {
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
    } else {
        dialogs::tell(
            shell,
            dialogs::Words {
                title: "Couldn’t open local workspaces",
                detail: "Restart Context and try again.",
            },
        );
    }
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
            let db = shell
                .app
                .state::<Mutex<Device>>()
                .lock()
                .map_err(|_| 503u16)?
                .reader(&selection.id)
                .map_err(|_| 400u16)?;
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
            let _ = window.set_focus();
            let reply = dialogs::on_main(&shell, |shell| {
                let mut dialog = rfd::AsyncMessageDialog::new()
                    .set_title("This edit may not be saved")
                    .set_description("Keep the window open to copy the text or try saving again. Discarding loses unsaved changes.")
                    .set_buttons(rfd::MessageButtons::YesNoCancelCustom("Keep Editing".into(), "Discard Changes".into(), "Cancel".into()));
                if let Some(view) = shell.app.get_webview_window(LABEL) { dialog=dialog.set_parent(&view); }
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
            Finish::Reload => window.reload().is_ok(),
            Finish::Close => window.destroy().is_ok(),
            Finish::Quit => {
                shell.quit_after_save();
                true
            }
        };
        if !done {
            let _ = window.eval("document.body.inert=false");
            let _ = window.set_focus();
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
