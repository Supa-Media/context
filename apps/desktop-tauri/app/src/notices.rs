//! Notifications: a sentence, or the question before a meeting.

use std::sync::Arc;

use context_desktop_bridge::calendar::Meeting;

use crate::shell::Shell;
#[cfg(target_os = "macos")]
use crate::{calendar, window};

pub const JOIN_AND_NOTES: &str = "join-notes";
pub const JOIN: &str = "join";

/// Ask the system where answers go. Asks the person nothing.
pub fn prepare(shell: &Arc<Shell>) {
    #[cfg(target_os = "macos")]
    mac::prepare(shell);
    #[cfg(not(target_os = "macos"))]
    let _ = shell;
}

/// Something the person pressed did not work, or finished.
pub fn say(shell: &Arc<Shell>, body: &str) {
    if shell.flags.fake {
        return;
    }
    #[cfg(target_os = "macos")]
    mac::show("Context", body, None);
    #[cfg(target_os = "linux")]
    linux::show(shell, "Context", body, None);
    #[cfg(windows)]
    windows::show(shell, "Context", body, None);
}

pub fn ask_about(shell: &Arc<Shell>, meeting: &Meeting, now: i64) {
    if shell.flags.fake {
        return;
    }
    let (title, body) = meeting.nudge_words(now);
    #[cfg(target_os = "macos")]
    mac::show(&title, &body, Some(meeting));
    #[cfg(target_os = "linux")]
    linux::show(shell, &title, &body, Some(meeting));
    #[cfg(windows)]
    windows::show(shell, &title, &body, Some(meeting));
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use crate::{calendar, window};

    pub fn show(shell: &Arc<Shell>, title: &str, body: &str, meeting: Option<&Meeting>) {
        let mut notice = notify_rust::Notification::new();
        notice.appname("Context").summary(title).body(body);
        notice.action("default", "Open Context");
        if let Some(meeting) = meeting {
            if meeting.conference_url.is_some() {
                notice.action(JOIN_AND_NOTES, "Join and take notes");
                notice.action(JOIN, "Join only");
            } else {
                notice.action(JOIN_AND_NOTES, "Take notes");
            }
        }
        let id = meeting.map(|m| m.id.clone());
        let shell = shell.clone();
        // Waiting for the answer takes a thread for as long as it is up.
        std::thread::spawn(move || {
            let Ok(shown) = notice.show() else { return };
            shown.wait_for_action(|action| match action {
                JOIN_AND_NOTES => calendar::join(&shell, id.as_deref(), true),
                JOIN => calendar::join(&shell, id.as_deref(), false),
                "default" => window::show(&shell),
                _ => {}
            });
        });
    }
}

#[cfg(windows)]
mod windows {
    use tauri_winrt_notification::Toast;

    use super::*;
    use crate::{calendar, window};

    pub fn show(shell: &Arc<Shell>, title: &str, body: &str, meeting: Option<&Meeting>) {
        // Windows shows a notice only for an app whose Start menu shortcut names
        // it, which the installer writes with this same identifier.
        let mut notice = Toast::new(&shell.app.config().identifier)
            .title(title)
            .text1(body);
        if let Some(meeting) = meeting {
            if meeting.conference_url.is_some() {
                notice = notice
                    .add_button("Join and take notes", JOIN_AND_NOTES)
                    .add_button("Join only", JOIN);
            } else {
                notice = notice.add_button("Take notes", JOIN_AND_NOTES);
            }
        }
        let id = meeting.map(|m| m.id.clone());
        let shell = shell.clone();
        let shown = notice
            .on_activated(move |action| {
                match action.as_deref() {
                    Some(JOIN_AND_NOTES) => calendar::join(&shell, id.as_deref(), true),
                    Some(JOIN) => calendar::join(&shell, id.as_deref(), false),
                    _ => window::show(&shell),
                }
                Ok(())
            })
            .show();
        if let Err(why) = shown {
            eprintln!("[desktop] a notification was not shown: {why}");
        }
    }
}

#[cfg(target_os = "macos")]
mod mac;
