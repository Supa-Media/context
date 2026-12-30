//! The Mac's own answers. The two scripts are the ones the Electron app ran.

use std::time::Duration;

use super::exec::run;
use super::{parse, Collectors, Refused, Windows};
use crate::detect::CalendarEvent;
use crate::protocol::{CALENDAR_LEAD_MS, CALENDAR_TRAIL_MS};

const WINDOWS_SCRIPT: &str = include_str!("windows.jxa.js");
const CALENDAR_SCRIPT: &str = include_str!("calendar.jxa.js");

pub struct MacCollectors;

fn osascript(script: &str, limit: Duration) -> Result<String, Refused> {
    run(
        "/usr/bin/osascript",
        &["-l", "JavaScript", "-e", script],
        limit,
    )
}

impl Collectors for MacCollectors {
    fn processes(&self) -> Result<Vec<String>, Refused> {
        run("/bin/ps", &["-Ac", "-o", "comm="], Duration::from_secs(3))
            .map(|out| parse::processes(&out))
    }

    fn windows(&self) -> Result<Windows, Refused> {
        parse::windows(&osascript(WINDOWS_SCRIPT, Duration::from_secs(4))?)
    }

    fn microphone_in_use(&self) -> Result<bool, Refused> {
        context_recordings::audio::macos::microphone_in_use().map_err(Refused::Failed)
    }

    fn calendar(&self, now_ms: i64) -> Result<Vec<CalendarEvent>, Refused> {
        let script = CALENDAR_SCRIPT
            .replace("FROM_MS", &(now_ms - CALENDAR_TRAIL_MS).to_string())
            .replace("TO_MS", &(now_ms + CALENDAR_LEAD_MS).to_string());
        parse::calendar(&osascript(&script, Duration::from_millis(4_500))?)
    }
}
