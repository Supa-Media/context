//! What may start a recording, and which apps are never looked at.
//!
//! A port of `core/consent/gate.ts` and `blocklist.ts`. Detection only ever
//! asks; a yes covers the one meeting it was given for.

use serde::{Deserialize, Serialize};

use crate::detect::{host_of, DetectionSignals, DetectorState};
use crate::protocol::MeetingSource;

/// The settings this crate reads. The host owns where they are kept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MeetingSettings {
    pub detection_enabled: bool,
    pub capture_enabled: bool,
    pub ask_before_every_meeting: bool,
    /// Meetings is turned off: nothing is looked for, and only the page starts a recording.
    pub meetings_off: bool,
    pub blocklist: Vec<String>,
    /// `"cloud"` or `"on-device"`, as `settings.json` spells it.
    pub transcription: String,
}

impl Default for MeetingSettings {
    fn default() -> Self {
        Self {
            detection_enabled: false,
            capture_enabled: false,
            ask_before_every_meeting: true,
            meetings_off: false,
            blocklist: Vec::new(),
            transcription: "on-device".into(),
        }
    }
}

fn normalize_app(name: &str) -> String {
    let lowered = name.trim().to_lowercase();
    let leaf = lowered
        .rsplit('/')
        .find(|part| !part.is_empty())
        .unwrap_or(&lowered);
    leaf.strip_suffix(".app").unwrap_or(leaf).to_owned()
}

struct Blocklist(Vec<String>);

impl Blocklist {
    fn new(entries: &[String]) -> Self {
        Self(
            entries
                .iter()
                .map(|entry| normalize_app(entry))
                .filter(|entry| !entry.is_empty())
                .collect(),
        )
    }

    fn has(&self, candidate: &str) -> bool {
        self.0.iter().any(|entry| entry == candidate)
    }

    /// The whole name, or any dotted part of it: `zoom` blocks `us.zoom.xos`.
    fn app(&self, name: &str) -> bool {
        let name = normalize_app(name);
        !name.is_empty()
            && (self.has(&name)
                || name
                    .split('.')
                    .any(|part| !part.is_empty() && self.has(part)))
    }

    /// The host, any label but the last, or any parent domain.
    fn url(&self, url: Option<&str>) -> bool {
        let Some(host) = url.and_then(host_of) else {
            return false;
        };
        let labels: Vec<&str> = host.split('.').filter(|part| !part.is_empty()).collect();
        self.has(&host)
            || (0..labels.len().saturating_sub(1))
                .any(|at| self.has(labels[at]) || self.has(&labels[at..].join(".")))
    }
}

pub fn is_blocked_source(source: &MeetingSource, blocklist: &[String]) -> bool {
    let list = Blocklist::new(blocklist);
    source.app.as_deref().is_some_and(|app| list.app(app)) || list.url(source.url.as_deref())
}

/// Drop everything about a blocked app before any rule sees it.
pub fn redact_blocked(mut signals: DetectionSignals, blocklist: &[String]) -> DetectionSignals {
    let list = Blocklist::new(blocklist);
    if list.0.is_empty() {
        return signals;
    }
    signals.processes.retain(|name| !list.app(name));
    signals
        .windows
        .retain(|window| !list.app(&window.app) && !list.url(window.url.as_deref()));
    signals
        .calendar_events
        .retain(|event| !list.url(event.conference_url.as_deref()));
    signals
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Asking,
    Granted,
    Declined,
}

/// The one episode an answer was given for, and the answer.
pub type Consent = Option<(String, Decision)>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConsentAction {
    Ask(String),
    Start(String),
    Hold(&'static str),
}

/// Names one activation of the detector, so a "no" lasts exactly that long.
pub fn episode_key(state: &DetectorState) -> Option<String> {
    let since = state.since.as_deref().filter(|_| state.active)?;
    let (kind, app) = match &state.source {
        Some(source) => (source.kind.as_str(), source.app.as_deref().unwrap_or("")),
        None => ("unknown", ""),
    };
    Some(format!("{kind}:{app}:{since}"))
}

pub fn decide(
    detector: &DetectorState,
    consent: &Consent,
    settings: &MeetingSettings,
    recording: bool,
) -> ConsentAction {
    let Some(episode) = episode_key(detector) else {
        return ConsentAction::Hold("no-meeting");
    };
    if detector
        .source
        .as_ref()
        .is_some_and(|source| is_blocked_source(source, &settings.blocklist))
    {
        return ConsentAction::Hold("app-blocked");
    }
    if !settings.capture_enabled {
        return ConsentAction::Hold("capture-disabled");
    }
    if recording {
        return ConsentAction::Hold("already-recording");
    }
    match consent {
        Some((asked, decision)) if *asked == episode => match decision {
            Decision::Declined => ConsentAction::Hold("declined-this-meeting"),
            Decision::Asking => ConsentAction::Hold("already-asking"),
            Decision::Granted => ConsentAction::Start(episode),
        },
        _ if settings.ask_before_every_meeting => ConsentAction::Ask(episode),
        _ => ConsentAction::Start(episode),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn active() -> DetectorState {
        DetectorState {
            active: true,
            positives: 2,
            negatives: 0,
            source: Some(MeetingSource {
                app: Some("zoom.us".into()),
                ..MeetingSource::of("zoom")
            }),
            since: Some("2026-12-24T10:00:00.000Z".into()),
        }
    }

    fn on() -> MeetingSettings {
        MeetingSettings {
            capture_enabled: true,
            ..MeetingSettings::default()
        }
    }

    #[test]
    fn a_detected_meeting_asks_and_never_starts_itself() {
        assert!(matches!(
            decide(&active(), &None, &on(), false),
            ConsentAction::Ask(_)
        ));
    }

    #[test]
    fn capture_is_off_until_the_person_turns_it_on() {
        let action = decide(&active(), &None, &MeetingSettings::default(), false);
        assert_eq!(action, ConsentAction::Hold("capture-disabled"));
    }

    #[test]
    fn a_no_covers_that_meeting_and_not_the_next() {
        let consent = Some((episode_key(&active()).unwrap(), Decision::Declined));
        assert_eq!(
            decide(&active(), &consent, &on(), false),
            ConsentAction::Hold("declined-this-meeting")
        );
        let later = DetectorState {
            since: Some("2026-12-24T14:00:00.000Z".into()),
            ..active()
        };
        assert!(matches!(
            decide(&later, &consent, &on(), false),
            ConsentAction::Ask(_)
        ));
    }

    #[test]
    fn a_blocked_app_wins_over_a_standing_yes() {
        let settings = MeetingSettings {
            blocklist: vec!["Zoom".into()],
            ask_before_every_meeting: false,
            ..on()
        };
        assert_eq!(
            decide(&active(), &None, &settings, false),
            ConsentAction::Hold("app-blocked")
        );
    }

    #[test]
    fn a_blocked_host_blocks_its_subdomains_and_not_its_lookalikes() {
        let list = Blocklist::new(&["meet.google.com".into(), "zoom.us".into()]);
        assert!(list.url(Some("https://meet.google.com/abc")));
        assert!(list.url(Some("https://us02web.zoom.us/j/1")));
        assert!(!list.url(Some("https://notzoom.us/j/1")));
    }
}
