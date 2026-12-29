//! The three commands a page can call.
//!
//! Tauri checks the frame that is asking against the console's origin before a
//! command runs, in `window::allow_console`. These check the window again,
//! because a frame's address and the window's are two facts.
//!
//! Every sentence here can reach a person, so none of them is Tauri's.

use std::str::FromStr;
use std::sync::Arc;

use context_desktop_bridge::origin;
use serde_json::Value;
use tauri::ipc::{InvokeBody, JavaScriptChannelId, Request};
use tauri::{AppHandle, Webview};

use crate::shell::Shell;
use crate::window;

const REFUSED: &str = "The Context app did not take that request.";

fn asked(webview: &Webview, request: &Request<'_>) -> Result<(Arc<Shell>, Value), &'static str> {
    let shell = Shell::of(webview.app_handle_ref()).ok_or(REFUSED)?;
    let showing = webview.url().map_err(|_| REFUSED)?;
    if webview.label() != window::LABEL || origin::pinned_origin(&showing, &shell.live).is_none() {
        return Err(REFUSED);
    }
    let InvokeBody::Json(body) = request.body() else {
        return Err(REFUSED);
    };
    Ok((shell, body.clone()))
}

#[tauri::command]
pub async fn bridge(webview: Webview, request: Request<'_>) -> Result<Value, &'static str> {
    let (shell, mut body) = asked(&webview, &request)?;
    let channel = body["channel"].as_str().ok_or(REFUSED)?.to_owned();
    let payload = body["payload"].take();
    let generation = shell.page.generation();
    let result = shell
        .host()
        .handle(&channel, payload)
        .await
        .map_err(|_| REFUSED)?;
    if channel == context_desktop_bridge::channels::START_CAPTURE && result["ok"] == true {
        if let Some(session) = result["value"]["sessionId"].as_str() {
            shell.page.bind_capture(&generation, session);
        }
    }
    Ok(result)
}

/// The page's own channel for what changes. A reload replaces it.
#[tauri::command]
pub async fn bridge_listen(webview: Webview, request: Request<'_>) -> Result<(), &'static str> {
    let (shell, body) = asked(&webview, &request)?;
    let id = body["pushes"]
        .as_str()
        .and_then(|raw| JavaScriptChannelId::from_str(raw).ok())
        .ok_or(REFUSED)?;
    shell.page.listen(id.channel_on(webview));
    Ok(())
}

#[tauri::command]
pub async fn window_drag(webview: Webview, request: Request<'_>) -> Result<(), &'static str> {
    let (_, body) = asked(&webview, &request)?;
    let window = webview.window();
    let done = if body["doubled"] == Value::Bool(true) {
        window::title_bar_double_click(&window)
    } else {
        window.start_dragging()
    };
    done.map_err(|_| REFUSED)
}

trait HandleRef {
    fn app_handle_ref(&self) -> &AppHandle;
}

impl HandleRef for Webview {
    fn app_handle_ref(&self) -> &AppHandle {
        tauri::Manager::app_handle(self)
    }
}
