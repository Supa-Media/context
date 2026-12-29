//! The panel is local to this Mac. No grant, URL or audio enters its web view.
//! Only the console generation that started a capture can drive its controls.
use crate::{calendar, shell::Shell, window};
use context_connection::{Owner, TokenSource};
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

extern "C" {
    fn context_panel(json: *const c_char) -> *mut c_char;
}

struct Frame {
    owner: Option<Owner>,
    generation: Arc<()>,
    at: Instant,
    state: Value,
    action: Value,
}

static PANEL: Mutex<Option<Frame>> = Mutex::new(None);

struct Start {
    owner: Option<Owner>,
    at: Instant,
    event: Option<String>,
}
static START: Mutex<Option<Start>> = Mutex::new(None);

pub fn start(shell: &Shell, event: Option<String>) {
    *START.lock().unwrap() = Some(Start {
        owner: shell.connection.owner(),
        at: Instant::now(),
        event,
    });
    window::show(shell);
}

pub fn update(shell: &Shell, state: Value) -> Option<Value> {
    let id = state["id"].as_str()?;
    let generation = shell.page.generation();
    let owner = shell.connection.owner();
    if !id.is_empty()
        && !shell
            .page
            .owns_capture(&generation, state["capture"].as_str()?)
    {
        return None;
    }
    let mut held = PANEL.lock().unwrap();
    let mut action = held
        .as_mut()
        .filter(|f| {
            f.owner == owner
                && Arc::ptr_eq(&generation, &f.generation)
                && f.state["id"] == id
                && f.at.elapsed() < Duration::from_secs(4)
        })
        .map(|f| f.action.take())
        .unwrap_or(Value::Null);
    if let Some(start) = START.lock().unwrap().take() {
        if start.owner == owner
            && start.at.elapsed() < Duration::from_secs(15)
            && id.is_empty()
            && !shell.recording()
        {
            action = json!({"action":"start","id":"","event":start.event});
        }
    }
    *held = Some(Frame {
        owner,
        generation,
        at: Instant::now(),
        state,
        action: Value::Null,
    });
    Some(action)
}

pub fn watch(shell: &Arc<Shell>) {
    if shell.flags.fake {
        return;
    }
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            shell.on_main(draw).await;
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    });
}

fn draw(shell: &Arc<Shell>) {
    let mut held = PANEL.lock().unwrap();
    let owner = shell.connection.owner();
    let generation = shell.page.generation();
    if held.as_ref().is_some_and(|f| {
        f.owner != owner
            || !Arc::ptr_eq(&generation, &f.generation)
            || f.at.elapsed() >= Duration::from_secs(4)
    }) {
        *held = None;
    }
    let settings = shell.settings.get();
    let watch = settings.watch_calls() && settings.blocklist.is_empty();
    let detected = settings
        .detection_enabled
        .then(|| shell.services().capture.detection())
        .flatten()
        .and_then(|d| d.episode);
    let mut data = json!({"watch":watch, "episode":detected, "scheduled":calendar::prompt(shell),
        "recording":shell.recording()});
    if let Some(f) = held.as_ref() {
        if let Some(id) = f.state["capture"].as_str().filter(|s| !s.is_empty()) {
            if shell.page.owns_capture(&generation, id) && shell.recording() {
                data["live"] = f.state.clone();
                data["live"].as_object_mut().unwrap().remove("capture");
            }
        }
        data["dark"] = f.state["dark"].clone();
    }
    let Ok(input) = CString::new(data.to_string()) else {
        return;
    };
    // SAFETY: synchronous call on AppKit's main thread. Swift copies the input
    // and returns null or one strdup allocation, released here exactly once.
    let raw = unsafe { context_panel(input.as_ptr()) };
    if raw.is_null() {
        return;
    }
    let parsed = unsafe {
        let parsed = serde_json::from_slice::<Value>(CStr::from_ptr(raw).to_bytes());
        libc::free(raw.cast());
        parsed
    };
    let Ok(action) = parsed else { return };
    if action["action"] == "start" && !shell.recording() {
        drop(held);
        start(shell, action["event"].as_str().map(str::to_owned));
        return;
    }
    if let Some(f) = held.as_mut() {
        if action["id"] == f.state["id"] && f.action.is_null() {
            f.action = action;
        }
    }
}
