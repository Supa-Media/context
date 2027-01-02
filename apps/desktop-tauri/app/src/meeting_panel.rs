//! The panel is local to this Mac. No grant, URL or audio enters its web view.
//! Only the console generation that started a capture can drive its controls.
use crate::{calendar, shell::Shell, window};
use context_connection::{Owner, TokenSource};
use context_desktop_bridge::calendar::Meeting;
use context_meetings::protocol::iso;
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

// A successful start may have opened only one of the two requested inputs.
static LIMITED: Mutex<Option<(String, &'static str)>> = Mutex::new(None);

pub fn opened(id: &str, (mic, system): (bool, bool), inputs: &Value) {
    *LIMITED.lock().unwrap() = if mic && inputs["mic"] == false {
        Some((id.to_owned(), "mic"))
    } else if system && inputs["systemAudio"] == false {
        Some((id.to_owned(), "system"))
    } else {
        None
    };
}

static PANEL: Mutex<Option<Frame>> = Mutex::new(None);

struct Start {
    owner: Option<Owner>,
    at: Instant,
    event: Option<Value>,
}
static START: Mutex<Option<Start>> = Mutex::new(None);

pub fn start(shell: &Shell, meeting: Option<Meeting>) {
    // A sleeping page has no calendar cache. Join the validated URL here
    // and carry this exact event across wake, without asking Google again.
    let event = meeting.map(|m| {
        if let Some(url) = &m.conference_url {
            window::open_in_browser(url);
        }
        let attendees: Vec<_> = m
            .attendees
            .iter()
            .map(|a| json!({"name":a.name,"email":a.email}))
            .collect();
        json!({"id":m.id,"title":m.title,"startsAt":iso(m.starts_at_ms),
            "endsAt":iso(m.ends_at_ms),"attendees":attendees,
            "conferenceUrl":m.conference_url.as_ref().map(|url|url.as_str())})
    });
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
    // Off, no call is looked for and nothing is offered. A recording that runs keeps its card.
    let on = !settings.meetings_off;
    let watch = on && settings.watch_calls() && settings.blocklist.is_empty();
    let detected = (on && settings.detection_enabled)
        .then(|| shell.services().capture.detection())
        .flatten()
        .and_then(|d| d.episode);
    let scheduled = calendar::prompt(shell).filter(|_| on);
    let mut data = json!({"watch":watch, "episode":detected, "scheduled":scheduled.as_ref().map(|m| &m.id),
        "recording":shell.recording()});
    if let Some(f) = held.as_ref() {
        if let Some(id) = f.state["capture"].as_str().filter(|s| !s.is_empty()) {
            if shell.page.owns_capture(&generation, id) && shell.recording() {
                data["live"] = f.state.clone();
                if let Some((_, missing)) = LIMITED
                    .lock()
                    .unwrap()
                    .as_ref()
                    .filter(|(session, _)| session == id)
                {
                    data["live"]["limited"] = json!(missing);
                }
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
    if action["action"] == "open" {
        drop(held);
        window::show(shell);
        return;
    }
    if action["action"] == "start" && !shell.recording() {
        drop(held);
        if let Some(event) = action["event"].as_str() {
            if let Some(meeting) = scheduled.filter(|m| m.id == event) {
                start(shell, Some(meeting));
            }
        } else {
            start(shell, None);
        }
        return;
    }
    if let Some(f) = held.as_mut() {
        if action["id"] == f.state["id"] && f.action.is_null() {
            f.action = action;
        }
    }
}
