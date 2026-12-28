//! Is the person in a meeting right now?
//!
//! A port of `packages/meetings/src/detect.js`, which stays the source for every
//! other client. Pure functions over what the collectors saw: no operating
//! system here, so the rules that decide whether to offer to record somebody
//! are tested without holding a meeting. `tests/parity.rs` runs both over the
//! same signals.

use serde::{Deserialize, Serialize};
use url::Url;

use crate::protocol::{
    parse_iso, Attendee, MeetingSource, CALENDAR_LEAD_MS, CALENDAR_TRAIL_MS, TO_ACTIVE, TO_INACTIVE,
};

pub const DETECT_MIN_CONFIDENCE: f64 = 0.5;
pub const CONFIRMED_CONFIDENCE: f64 = 0.98;
const MAX_INFERRED_CONFIDENCE: f64 = 0.9;
const CALENDAR_BONUS: f64 = 0.2;
const MIC_BONUS: f64 = 0.1;
const IN_PERSON_CONFIDENCE: f64 = 0.6;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct WindowSignal {
    #[serde(default)]
    pub app: String,
    #[serde(default)]
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub focused: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub starts_at: String,
    pub ends_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conference_url: Option<String>,
    #[serde(default)]
    pub attendees: Vec<Attendee>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DetectionSignals {
    pub now: String,
    pub processes: Vec<String>,
    pub windows: Vec<WindowSignal>,
    pub microphone_in_use: bool,
    pub calendar_events: Vec<CalendarEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectionResult {
    pub detected: bool,
    pub confidence: f64,
    pub source: MeetingSource,
    pub reason: String,
    pub suggested_title: Option<String>,
    pub suggested_attendees: Vec<Attendee>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DetectorState {
    pub active: bool,
    pub positives: u32,
    pub negatives: u32,
    pub source: Option<MeetingSource>,
    pub since: Option<String>,
}

struct Rule {
    kind: &'static str,
    label: &'static str,
    weight: f64,
    reason: &'static str,
    processes: &'static [&'static str],
    apps: &'static [&'static str],
    title_includes: &'static [&'static str],
    url_hosts: &'static [&'static str],
    /// The app is always running, so only a window or a tab counts.
    requires_window_evidence: bool,
}

const RULES: &[Rule] = &[
    Rule {
        kind: "zoom",
        label: "Zoom",
        weight: 0.7,
        reason: "the Zoom meeting process is running",
        processes: &["zoom.us", "zoom", "cpthost", "zoommeeting"],
        apps: &["zoom", "zoom.us", "zoom meeting"],
        title_includes: &["zoom meeting", "zoom workplace"],
        url_hosts: &["zoom.us"],
        requires_window_evidence: false,
    },
    Rule {
        kind: "meet",
        label: "Google Meet",
        weight: 0.75,
        reason: "a Google Meet call is open in a tab",
        processes: &[],
        apps: &[],
        title_includes: &["google meet"],
        url_hosts: &["meet.google.com"],
        requires_window_evidence: true,
    },
    Rule {
        kind: "teams",
        label: "Microsoft Teams",
        weight: 0.6,
        reason: "a Microsoft Teams meeting window is open",
        processes: &[],
        apps: &["microsoft teams", "teams", "ms-teams"],
        title_includes: &["teams meeting", "meeting with", "meeting in", "call with"],
        url_hosts: &["teams.microsoft.com", "teams.live.com"],
        requires_window_evidence: true,
    },
    Rule {
        kind: "slack-huddle",
        label: "Slack huddle",
        weight: 0.6,
        reason: "a Slack huddle window is open",
        processes: &[],
        apps: &["slack"],
        title_includes: &["huddle"],
        url_hosts: &[],
        requires_window_evidence: true,
    },
    Rule {
        kind: "webex",
        label: "Webex",
        weight: 0.7,
        reason: "the Webex meeting client is running",
        processes: &["webexmta", "ciscowebexmeetings", "webexhost", "atmgr"],
        apps: &["webex", "cisco webex meetings", "webex meetings"],
        title_includes: &["webex meeting", "cisco webex"],
        url_hosts: &["webex.com"],
        requires_window_evidence: false,
    },
    Rule {
        kind: "discord",
        label: "Discord",
        weight: 0.55,
        reason: "a Discord voice call is connected",
        processes: &[],
        apps: &["discord"],
        title_includes: &["voice connected", "voice call", "stage channel"],
        url_hosts: &[],
        requires_window_evidence: true,
    },
    Rule {
        kind: "facetime",
        label: "FaceTime",
        weight: 0.7,
        reason: "FaceTime is in a call",
        processes: &["facetime", "avconference"],
        apps: &["facetime"],
        title_includes: &["facetime"],
        url_hosts: &["facetime.apple.com"],
        requires_window_evidence: false,
    },
];

/// `/Applications/zoom.us.app/Contents/MacOS/zoom.us` and `Zoom.exe` are one
/// process to a rule.
fn normalize_process(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase();
    let stem = [".exe", ".app", ".bin"]
        .iter()
        .find_map(|end| base.strip_suffix(end))
        .unwrap_or(&base);
    stem.trim().to_owned()
}

pub(crate) fn host_of(url: &str) -> Option<String> {
    Url::parse(url).ok()?.host_str().map(str::to_lowercase)
}

fn url_matches(url: Option<&str>, hosts: &[&str]) -> bool {
    url.and_then(host_of).is_some_and(|host| {
        hosts.iter().any(|want| {
            host == *want
                || host
                    .strip_suffix(want)
                    .is_some_and(|rest| rest.ends_with('.'))
        })
    })
}

/// On a word boundary, so "Zoomify" is not Zoom.
fn app_matches(app: &str, candidates: &[&str]) -> bool {
    let app = app.to_lowercase();
    let app = app.trim();
    candidates.iter().any(|want| {
        app.strip_prefix(want)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with([' ', '(']))
    })
}

struct Match<'a> {
    rule: &'static Rule,
    score: f64,
    reason: String,
    app: Option<&'a str>,
    url: Option<&'a str>,
}

fn match_rule<'a>(
    rule: &'static Rule,
    processes: &[String],
    windows: &'a [WindowSignal],
) -> Option<Match<'a>> {
    let mut by_url = None;
    let mut by_title = None;
    let mut by_app = None;
    for window in windows {
        let url = window.url.as_deref().filter(|url| !url.is_empty());
        if by_url.is_none() && url_matches(url, rule.url_hosts) {
            by_url = Some(window);
        }
        let title = window.title.to_lowercase();
        if by_title.is_none()
            && rule
                .title_includes
                .iter()
                .any(|needle| title.contains(needle))
        {
            // A browser tab is known by its address, never by its title: a page
            // called "How to use Google Meet" is a blog post.
            let foreign_tab =
                url.is_some() && !rule.url_hosts.is_empty() && !url_matches(url, rule.url_hosts);
            let right_app = !rule.requires_window_evidence
                || rule.apps.is_empty()
                || app_matches(&window.app, rule.apps);
            if !foreign_tab && right_app {
                by_title = Some(window);
            }
        }
        if by_app.is_none() && app_matches(&window.app, rule.apps) {
            by_app = Some(window);
        }
    }

    let by_process = processes
        .iter()
        .any(|name| rule.processes.contains(&name.as_str()));
    if rule.requires_window_evidence && by_url.is_none() && by_title.is_none() {
        return None;
    }
    let sure = (rule.weight + 0.15).min(MAX_INFERRED_CONFIDENCE);
    let (score, reason) = if by_url.is_some() {
        (sure, format!("a {} URL is open", rule.label))
    } else if by_title.is_some() {
        (sure, rule.reason.to_owned())
    } else if by_process {
        (rule.weight, rule.reason.to_owned())
    } else if by_app.is_some() {
        // The app is open, but nothing says it is in anything.
        (
            (rule.weight - 0.25).max(0.0),
            format!("{} is open", rule.label),
        )
    } else {
        return None;
    };
    let window = by_url.or(by_title).or(by_app);
    Some(Match {
        rule,
        score,
        reason,
        app: window.map(|w| w.app.as_str()).filter(|app| !app.is_empty()),
        url: by_url.and_then(|w| w.url.as_deref()),
    })
}

/// Events happening now, widened because people join early and run over.
fn active_events(signals: &DetectionSignals) -> Vec<&CalendarEvent> {
    let Some(now) = parse_iso(&signals.now) else {
        return Vec::new();
    };
    let mut active: Vec<(i64, &CalendarEvent)> = signals
        .calendar_events
        .iter()
        .filter_map(|event| {
            let (start, end) = (parse_iso(&event.starts_at)?, parse_iso(&event.ends_at)?);
            (now >= start - CALENDAR_LEAD_MS && now <= end + CALENDAR_TRAIL_MS)
                .then_some((start, event))
        })
        .collect();
    active.sort_by_key(|(start, _)| *start);
    active.into_iter().map(|(_, event)| event).collect()
}

/// Host and path, without the query: passcodes differ between invite and tab.
fn same_conference(a: Option<&str>, b: Option<&str>) -> bool {
    let (Some(a), Some(b)) = (
        a.and_then(|u| Url::parse(u).ok()),
        b.and_then(|u| Url::parse(u).ok()),
    ) else {
        return false;
    };
    if a.host_str().map(str::to_lowercase) != b.host_str().map(str::to_lowercase) {
        return false;
    }
    let (a, b) = (
        a.path().trim_end_matches('/'),
        b.path().trim_end_matches('/'),
    );
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    !short.is_empty()
        && long
            .strip_prefix(short)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

fn kind_for_url(url: Option<&str>) -> &'static str {
    RULES
        .iter()
        .find(|rule| url_matches(url, rule.url_hosts))
        .map_or("unknown", |rule| rule.kind)
}

fn attendees_of(event: &CalendarEvent) -> Vec<Attendee> {
    event
        .attendees
        .iter()
        .map(|one| Attendee {
            via: Some("calendar".into()),
            ..one.clone()
        })
        .collect()
}

fn is_format_character(c: char) -> bool {
    matches!(c as u32,
        0xAD | 0x600..=0x605 | 0x61C | 0x6DD | 0x70F | 0x890..=0x891 | 0x8E2 | 0x180E
        | 0x200B..=0x200F | 0x202A..=0x202E | 0x2060..=0x2064 | 0x2066..=0x206F | 0xFEFF
        | 0xFFF9..=0xFFFB | 0x110BD | 0x110CD | 0x13430..=0x1343F | 0x1BCA0..=0x1BCA3
        | 0x1D173..=0x1D17A | 0xE0001 | 0xE0020..=0xE007F)
}

/// A title somebody else chose, inside a sentence this app wrote. One U+202E in
/// an invite would otherwise reverse our own words after it.
/// `packages/shared/src/displayText.cjs` holds the argument.
fn in_sentence(title: &str) -> String {
    let kept: String = title
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '\u{2028}' | '\u{2029}' | '\u{2069}' | '\u{202c}')
        })
        .collect();
    if kept.chars().any(is_format_character) {
        format!("\u{2068}{kept}\u{2069}")
    } else {
        kept
    }
}

fn some_id(id: &str) -> Option<String> {
    (!id.is_empty()).then(|| id.to_owned())
}

pub fn detect(signals: &DetectionSignals) -> DetectionResult {
    let processes: Vec<String> = signals
        .processes
        .iter()
        .map(|name| normalize_process(name))
        .filter(|name| !name.is_empty())
        .collect();
    let events = active_events(signals);

    // The strongest signal there is: the invite's own link, open right now.
    for event in &events {
        let open = signals
            .windows
            .iter()
            .find(|w| same_conference(event.conference_url.as_deref(), w.url.as_deref()));
        if let Some(window) = open {
            return DetectionResult {
                detected: true,
                confidence: CONFIRMED_CONFIDENCE,
                source: MeetingSource {
                    kind: kind_for_url(window.url.as_deref()).to_owned(),
                    app: some_id(&window.app),
                    url: window.url.clone(),
                    calendar_event_id: Some(event.id.clone()),
                },
                reason: format!(
                    "the conference link from \"{}\" is open right now",
                    in_sentence(&event.title)
                ),
                suggested_title: Some(event.title.clone()),
                suggested_attendees: attendees_of(event),
            };
        }
    }

    // First of the highest, which is what a stable sort by score leaves on top.
    let mut best: Option<Match> = None;
    for found in RULES
        .iter()
        .filter_map(|rule| match_rule(rule, &processes, &signals.windows))
    {
        if best
            .as_ref()
            .is_none_or(|current| found.score > current.score)
        {
            best = Some(found);
        }
    }

    let event = events.first().copied();
    if let (None, Some(event)) = (&best, event) {
        // In person: nothing on screen, an invite with people on it, no link.
        if event.conference_url.as_deref().unwrap_or("").is_empty() && event.attendees.len() >= 2 {
            return DetectionResult {
                detected: true,
                confidence: IN_PERSON_CONFIDENCE,
                source: MeetingSource {
                    calendar_event_id: Some(event.id.clone()),
                    ..MeetingSource::of("in-person")
                },
                reason: format!(
                    "\"{}\" is on the calendar now with {} people and no link to join",
                    in_sentence(&event.title),
                    event.attendees.len()
                ),
                suggested_title: Some(event.title.clone()),
                suggested_attendees: attendees_of(event),
            };
        }
    }

    let mut confidence = best.as_ref().map_or(0.0, |found| found.score);
    let mut reasons: Vec<String> = best.iter().map(|found| found.reason.clone()).collect();
    if signals.microphone_in_use {
        // Alone this is a voice memo, so it only adds to something else.
        if best.is_some() {
            confidence += MIC_BONUS;
        }
        reasons.push("another app is using the microphone".into());
    }
    if let Some(event) = event {
        confidence += CALENDAR_BONUS;
        reasons.push(format!(
            "\"{}\" is on the calendar now",
            in_sentence(&event.title)
        ));
    }
    let confidence = confidence.clamp(0.0, MAX_INFERRED_CONFIDENCE);

    DetectionResult {
        detected: confidence >= DETECT_MIN_CONFIDENCE,
        confidence,
        source: MeetingSource {
            kind: best
                .as_ref()
                .map_or("unknown", |found| found.rule.kind)
                .to_owned(),
            app: best.as_ref().and_then(|found| found.app.map(str::to_owned)),
            url: best.as_ref().and_then(|found| found.url.map(str::to_owned)),
            calendar_event_id: event.and_then(|event| some_id(&event.id)),
        },
        reason: if reasons.is_empty() {
            "nothing that looks like a meeting".into()
        } else {
            reasons.join("; ")
        },
        suggested_title: event.map(|event| event.title.clone()),
        suggested_attendees: event.map(attendees_of).unwrap_or_default(),
    }
}

/// Fold one poll in. Slower to clear than to notice: missing ten seconds of a
/// meeting is cheap, cutting one in half is not.
pub fn next_state(previous: &DetectorState, result: &DetectionResult, now: &str) -> DetectorState {
    let positives = if result.detected {
        (previous.positives + 1).min(TO_ACTIVE)
    } else {
        0
    };
    let negatives = if result.detected {
        0
    } else {
        (previous.negatives + 1).min(TO_INACTIVE)
    };
    if !previous.active && positives >= TO_ACTIVE {
        return DetectorState {
            active: true,
            positives,
            negatives,
            source: Some(result.source.clone()),
            since: Some(now.to_owned()),
        };
    }
    if previous.active && negatives >= TO_INACTIVE {
        return DetectorState {
            positives,
            negatives,
            ..DetectorState::default()
        };
    }
    DetectorState {
        positives,
        negatives,
        ..previous.clone()
    }
}
