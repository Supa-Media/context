//! The three commands a page can call.
//!
//! Tauri checks the frame that is asking against the console's origin before a
//! command runs, in `window::allow_console`. These check the window again,
//! because a frame's address and the window's are two facts.
//!
//! Every sentence here can reach a person, so none of them is Tauri's.

use std::str::FromStr;
use std::sync::Arc;

use context_connection::TokenSource;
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
    // No focus check: autosave runs while another app is in front.
    #[cfg(target_os = "macos")]
    if channel == "context:local-notes" {
        return Ok(crate::device::notes(&shell, payload).await);
    }
    // Nor here: a long copy carries on while another app is in front.
    #[cfg(target_os = "macos")]
    if channel == "context:move-workspace" {
        return Ok(crate::device::move_step(&shell, payload).await);
    }
    #[cfg(target_os = "macos")]
    if channel == "context:open-local-workspaces" || channel == "context:host-local-workspace" {
        if shell.app.config().build.frontend_dist.is_none() {
            return Err(REFUSED);
        }
        let hosting = channel == "context:host-local-workspace";
        if hosting {
            if !window::get(&shell).is_some_and(|w| w.is_focused().unwrap_or(false)) {
                return Err(REFUSED);
            }
            crate::device::host(&shell, payload)
                .await
                .map_err(|_| REFUSED)?;
        } else if !payload.is_null() {
            return Err(REFUSED);
        }
        // Same action as the Mac menu. Only the local window can call device_request.
        let held = shell.clone();
        let opened = crate::dialogs::on_main(&shell, move |_| {
            std::future::ready(crate::device::open(&held, hosting).is_ok())
        })
        .await;
        return (opened == Some(true)).then_some(Value::Null).ok_or(REFUSED);
    }
    if channel == context_desktop_bridge::channels::RECORDING_QUEUE
        && payload["id"]
            .as_str()
            .is_some_and(|id| id.starts_with("mtg_"))
        && shell
            .page
            .segment_listener(payload["chunk"].as_str().ok_or(REFUSED)?)
            .is_none()
    {
        return Err(REFUSED);
    }
    let generation = shell.page.generation();
    let preview = channel == context_desktop_bridge::channels::RECORDING_QUEUE
        && payload["action"] == "preview";
    let preview_id = payload["id"].as_str().unwrap_or_default().to_owned();
    if preview && !shell.page.owns_capture(&generation, &preview_id) {
        return Err(REFUSED);
    }
    #[cfg(target_os = "macos")]
    if channel == "context:meeting-panel" {
        return crate::meeting_panel::update(&shell, payload).ok_or(REFUSED);
    }
    // A cloud transcription opt-in is not consent to a local microphone.
    // Require a native decision for each new capture, even with OS permission.
    let dictation = (channel == context_desktop_bridge::channels::DICTATE)
        .then(|| payload["id"].as_str().unwrap_or_default().to_owned());
    let owner = shell.connection.owner();
    let same_owner = || crate::page::same_registration(&owner, &shell.connection.owner());
    let dictating = dictation.is_some() && payload["action"] == "open";
    if let Some(id) = &dictation {
        if !dictating && !shell.page.owns_dictation(&generation, id, &owner) {
            return Err(REFUSED);
        }
    }
    let recording = channel == context_desktop_bridge::channels::START_CAPTURE
        && payload["localSpeech"] == true;
    if dictating || recording {
        let words = crate::dialogs::Words {
            title: if dictating {
                "Start dictation?"
            } else {
                "Start recording?"
            },
            detail: if dictating {
                "Context will use this Mac’s microphone to type what you say."
            } else {
                "Context will record the selected audio and transcribe it on this Mac."
            },
        };
        if !crate::dialogs::ask(&shell, words, "Start", "Cancel").await
            || !Arc::ptr_eq(&generation, &shell.page.generation())
            || !same_owner()
        {
            return Err(REFUSED);
        }
    }
    #[cfg(target_os = "macos")]
    let requested = (payload["mic"] == true, payload["systemAudio"] == true);
    let result = shell
        .host()
        .handle(&channel, payload)
        .await
        .map_err(|_| REFUSED)?;
    if preview && (!same_owner() || !shell.page.owns_capture(&generation, &preview_id)) {
        return Err(REFUSED);
    }
    if channel == context_desktop_bridge::channels::STOP_CAPTURE
        && result["value"]["sessionId"]
            .as_str()
            .is_some_and(|id| id.starts_with("rec_") && !shell.page.owns_capture(&generation, id))
    {
        return Err(REFUSED);
    }
    if (dictation.is_some() || channel == context_desktop_bridge::channels::RECORDING_QUEUE)
        && (!same_owner() || !Arc::ptr_eq(&generation, &shell.page.generation()))
    {
        return Err(REFUSED);
    }
    if let Some(id) = dictation {
        // A rejected second open must never let a new page renew the old lease.
        if dictating
            && result["value"]
                .as_str()
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
                .is_some_and(|reply| reply["state"] == "opening" || reply["state"] == "listening")
        {
            shell.page.bind_dictation(&generation, &id, &owner);
        }
    }
    if channel == context_desktop_bridge::channels::START_CAPTURE && result["ok"] == true {
        if let Some(session) = result["value"]["sessionId"].as_str() {
            #[cfg(target_os = "macos")]
            crate::meeting_panel::opened(session, requested, &result["value"]);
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
