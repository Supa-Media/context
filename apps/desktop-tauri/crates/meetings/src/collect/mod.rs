//! What detection looks at: running apps, window titles, the microphone, and
//! the calendar. Only while the person has "Watch for meetings" on.
//!
//! A port of `core/detection/collectors.ts` and `evidence.ts`. The four look at
//! the same time, and one that cannot look costs its own signal and no more.

mod exec;
#[cfg(target_os = "macos")]
mod macos;
mod parse;

use std::sync::Arc;
use std::thread;

use crate::detect::{CalendarEvent, DetectionSignals, WindowSignal};
use crate::protocol::iso;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    /// The person has not allowed it. The only case with advice to give.
    Permission,
    Failed(String),
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Windows {
    pub windows: Vec<WindowSignal>,
    /// Browsers that would not share a tab's address.
    pub tab_url_refusals: u64,
}

pub trait Collectors: Send + Sync {
    fn processes(&self) -> Result<Vec<String>, Refused>;
    fn windows(&self) -> Result<Windows, Refused>;
    fn microphone_in_use(&self) -> Result<bool, Refused>;
    fn calendar(&self, now_ms: i64) -> Result<Vec<CalendarEvent>, Refused>;
}

/// The real ones for this machine. `None` where detection is not built.
pub fn system_collectors() -> Option<Arc<dyn Collectors>> {
    #[cfg(target_os = "macos")]
    return Some(Arc::new(macos::MacCollectors));
    #[cfg(not(target_os = "macos"))]
    None
}

pub(crate) fn collect(
    collectors: &dyn Collectors,
    now_ms: i64,
) -> (DetectionSignals, Vec<&'static str>, Option<String>) {
    let (processes, windows, microphone, calendar) = thread::scope(|scope| {
        let processes = scope.spawn(|| collectors.processes());
        let windows = scope.spawn(|| collectors.windows());
        let microphone = scope.spawn(|| collectors.microphone_in_use());
        let calendar = collectors.calendar(now_ms);
        let died = |_| Refused::Failed("the collector panicked".into());
        (
            processes.join().map_err(died).and_then(|found| found),
            windows.join().map_err(died).and_then(|found| found),
            microphone.join().map_err(died).and_then(|found| found),
            calendar,
        )
    });
    let mut unseen = Vec::new();
    let mut calendar_refused = false;
    let processes = or_unseen(processes, "running apps", &mut unseen);
    let windows = or_unseen(windows, "window titles", &mut unseen);
    let microphone_in_use = or_unseen(microphone, "microphone use", &mut unseen);
    if calendar == Err(Refused::Permission) {
        calendar_refused = true;
    }
    let calendar_events = or_unseen(calendar, "your calendar", &mut unseen);
    let notice = degraded_notice(&unseen, calendar_refused, windows.tab_url_refusals);
    let signals = DetectionSignals {
        now: iso(now_ms),
        processes,
        windows: windows.windows,
        microphone_in_use,
        calendar_events,
    };
    (signals, unseen, notice)
}

fn or_unseen<T: Default>(
    found: Result<T, Refused>,
    name: &'static str,
    unseen: &mut Vec<&'static str>,
) -> T {
    found.unwrap_or_else(|why| {
        log::debug!("detection_degraded {name}: {why:?}");
        unseen.push(name);
        T::default()
    })
}

const CALENDAR_ADVICE: &str = "Calendar access is often granted for adding events only, which looks identical to a fully working grant in System Settings but hides every event from this app. Open System Settings > Privacy & Security > Calendars and switch Context to Full Access — re-granting it yourself is required either way, since a fuller request from this app cannot upgrade a permission you already gave.";

fn degraded_notice(unseen: &[&str], calendar_refused: bool, tabs: u64) -> Option<String> {
    let mut said = Vec::new();
    if let Some((last, rest)) = unseen.split_last() {
        let listed = if rest.is_empty() {
            (*last).to_owned()
        } else {
            format!("{} and {last}", rest.join(", "))
        };
        said.push(format!(
            "Cannot see {listed} — detection is working with less than usual."
        ));
    }
    if calendar_refused {
        said.push(CALENDAR_ADVICE.to_owned());
    }
    match tabs {
        0 => {}
        1 => said.push("A browser did not share one open tab's address, so a meeting open only in that tab may go unrecognized.".into()),
        _ => said.push(format!("{tabs} open browsers did not share a tab's address, so a meeting open only in one of those tabs may go unrecognized.")),
    }
    (!said.is_empty()).then(|| said.join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Half;

    impl Collectors for Half {
        fn processes(&self) -> Result<Vec<String>, Refused> {
            Ok(vec!["zoom.us".into()])
        }
        fn windows(&self) -> Result<Windows, Refused> {
            panic!("a driver fell over")
        }
        fn microphone_in_use(&self) -> Result<bool, Refused> {
            Ok(true)
        }
        fn calendar(&self, _: i64) -> Result<Vec<CalendarEvent>, Refused> {
            Err(Refused::Permission)
        }
    }

    #[test]
    fn one_that_cannot_look_costs_only_its_own_signal() {
        let (signals, _, notice) = collect(&Half, 0);
        assert_eq!(signals.processes, ["zoom.us"]);
        assert!(signals.microphone_in_use);
        let notice = notice.unwrap();
        assert!(
            notice.starts_with("Cannot see window titles and your calendar — "),
            "{notice}"
        );
        assert!(notice.contains("Full Access"));
    }
}
