//! The next meeting: its place in the menu bar and the question before it starts.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use context_desktop_bridge::calendar::{Meeting, Upcoming};

use crate::shell::Shell;
use crate::{notices, tray, window};

const TICK: Duration = Duration::from_secs(15);

#[derive(Default)]
pub struct Calendar {
    upcoming: Upcoming,
    /// One question per meeting, whatever the answer.
    asked: HashSet<String>,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}

pub fn set_upcoming(shell: &Arc<Shell>, upcoming: Upcoming) {
    #[cfg(debug_assertions)]
    eprintln!("[desktop] the day: {} meetings", upcoming.meetings.len());
    if let Some(off) = upcoming.meetings_off {
        if shell.settings.get().meetings_off != off {
            // What could not be written still holds until the app quits.
            let _ = shell
                .settings
                .update(|settings| settings.meetings_off = off);
        }
    }
    shell.calendar.lock().unwrap().upcoming = upcoming;
    look(shell);
}

pub fn next(shell: &Shell) -> Option<Meeting> {
    shell
        .calendar
        .lock()
        .unwrap()
        .upcoming
        .next(now_ms())
        .cloned()
}

pub fn menu_bar_title(shell: &Shell) -> Option<String> {
    next(shell).map(|meeting| meeting.menu_bar_title(now_ms()))
}

pub fn tick(shell: &Arc<Shell>) {
    #[cfg(target_os = "macos")]
    crate::meeting_panel::watch(shell);
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        let mut every = tokio::time::interval(TICK);
        loop {
            every.tick().await;
            look(&shell);
        }
    });
}

fn look(shell: &Arc<Shell>) {
    if !shell.recording() {
        let due = {
            let mut held = shell.calendar.lock().unwrap();
            let due = held.upcoming.nudge_due(now_ms(), &held.asked).cloned();
            if let Some(meeting) = &due {
                held.asked.insert(meeting.id.clone());
            }
            due
        };
        if let Some(meeting) = due {
            notices::ask_about(shell, &meeting, now_ms());
        }
    }
    tray::refresh(shell);
}

/// Join, from the menu bar or the question. `id` is `None` for the next one.
pub fn join(shell: &Arc<Shell>, id: Option<&str>, take_notes: bool) {
    let meeting = match id {
        None => next(shell),
        Some(id) => {
            let held = shell.calendar.lock().unwrap();
            held.upcoming.meetings.iter().find(|m| m.id == id).cloned()
        }
    };
    let Some(meeting) = meeting else { return };
    shell
        .calendar
        .lock()
        .unwrap()
        .asked
        .insert(meeting.id.clone());
    let take_notes = take_notes && !shell.settings.get().meetings_off;
    #[cfg(target_os = "macos")]
    if take_notes && !shell.recording() && !shell.flags.fake {
        crate::meeting_panel::start(shell, Some(meeting));
        return;
    }
    if let Some(call) = &meeting.conference_url {
        window::open_in_browser(call);
    }
    if take_notes && !shell.recording() {
        record(shell, Some(meeting));
    }
}

pub fn record(shell: &Arc<Shell>, meeting: Option<Meeting>) {
    // Off, the recorder itself refuses and says why.
    #[cfg(target_os = "macos")]
    if !shell.flags.fake && !shell.settings.get().meetings_off {
        crate::meeting_panel::start(shell, meeting);
        return;
    }
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(why) = shell.services().capture.record_from_tray(meeting).await {
            notices::say(&shell, &why);
        }
        tray::refresh(&shell);
    });
}

pub fn end(shell: &Arc<Shell>) {
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(why) = shell.services().capture.end_from_tray().await {
            notices::say(&shell, &why);
        }
        tray::refresh(&shell);
    });
}

#[cfg(target_os = "macos")]
pub fn prompt(shell: &Shell) -> Option<Meeting> {
    let held = shell.calendar.lock().unwrap();
    held.upcoming.nudge_due(now_ms(), &HashSet::new()).cloned()
}
