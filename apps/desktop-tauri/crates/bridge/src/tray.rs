//! What the menu bar shows. Ported from `core/tray/presentation.ts`.

use crate::services::{CapturePhase, CaptureTray};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayIcon {
    Idle,
    Armed,
    Detected,
    Recording,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrayPresentation {
    pub icon: TrayIcon,
    pub title: String,
    pub tooltip: String,
}

pub fn format_elapsed(ms: u64) -> String {
    let total = ms / 1000;
    let (hours, minutes, seconds) = (total / 3600, total / 60 % 60, total % 60);
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

/// `pending` counts meetings waiting to save. `next_up` is the next meeting's
/// menu bar title.
pub fn presentation(
    capture: &CaptureTray,
    pending: u32,
    next_up: Option<&str>,
) -> TrayPresentation {
    let queued = match pending {
        0 => String::new(),
        n => format!(" · {n} waiting to save"),
    };
    let title = capture.title.as_deref();
    let elapsed = format_elapsed(capture.elapsed_ms);
    let meeting = title.unwrap_or("this meeting");
    let (icon, shown, tooltip) = match capture.phase {
        CapturePhase::Idle if capture.detection_enabled => {
            let mut degraded = capture.degraded.clone();
            degraded.sort();
            let limited = if degraded.is_empty() {
                String::new()
            } else {
                format!(" · limited: {}", degraded.join(", "))
            };
            (
                TrayIcon::Armed,
                next_up.unwrap_or("").to_owned(),
                format!("Context — watching for meetings{limited}{queued}"),
            )
        }
        CapturePhase::Idle => (
            TrayIcon::Idle,
            next_up.unwrap_or("").to_owned(),
            format!("Context — not watching for meetings{queued}"),
        ),
        CapturePhase::Detected => (
            TrayIcon::Detected,
            String::new(),
            format!("{} — waiting for you{queued}", title.unwrap_or("A meeting")),
        ),
        CapturePhase::Recording => (
            TrayIcon::Recording,
            elapsed,
            format!("Recording {meeting}{queued}"),
        ),
        CapturePhase::Finalizing => (
            TrayIcon::Recording,
            elapsed,
            format!("Writing up {meeting}{queued}"),
        ),
        CapturePhase::Failed => (
            TrayIcon::Idle,
            elapsed.clone(),
            format!("Stopped recording {meeting} — {elapsed} kept, open Context to retry{queued}"),
        ),
    };
    TrayPresentation {
        icon,
        title: shown,
        tooltip,
    }
}
