//! Today's meetings, for the menu bar and the notification before one starts.
//!
//! Ported from `core/calendar/upcoming.ts` and `packages/meetings/src/scheduled.js`.

use std::collections::HashSet;

use serde_json::Value;
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use url::Url;

const LEAD_MS: i64 = 15 * 60 * 1000;
const DEFAULT_ASK_BEFORE_MS: i64 = 60 * 1000;
const ASK_BEFORE_CHOICES: [i64; 2] = [60 * 1000, 5 * 60 * 1000];
const NUDGE_GRACE_MS: i64 = 2 * 60 * 1000;
const MAX_MEETINGS: usize = 50;
const MAX_ATTENDEES: usize = 50;
const MAX_ID: usize = 512;
const MAX_TITLE: usize = 300;
const MAX_FIELD: usize = 320;
const MAX_URL: usize = 2048;
const MENU_BAR_TITLE_CHARS: usize = 22;

/// Hosts a Join button may open, with their subdomains, and what to call each.
const JOIN_HOSTS: [(&str, &str); 6] = [
    ("meet.google.com", "Google Meet"),
    ("zoom.us", "Zoom"),
    ("teams.microsoft.com", "Teams"),
    ("teams.live.com", "Teams"),
    ("webex.com", "Webex"),
    ("facetime.apple.com", "FaceTime"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Meeting {
    pub id: String,
    pub title: String,
    pub starts_at_ms: i64,
    pub ends_at_ms: i64,
    pub conference_url: Option<Url>,
    /// Everyone else invited.
    pub attendees: Vec<Person>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Person {
    /// Their address when they gave no name.
    pub name: String,
    pub email: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Upcoming {
    pub meetings: Vec<Meeting>,
    /// `None` is "never ask".
    pub ask_before_ms: Option<i64>,
    /// Meetings is turned off in the person's own workspace. `None` where the page said nothing of it.
    pub meetings_off: Option<bool>,
}

impl Default for Upcoming {
    fn default() -> Self {
        Self {
            meetings: Vec::new(),
            ask_before_ms: Some(DEFAULT_ASK_BEFORE_MS),
            meetings_off: None,
        }
    }
}

fn call_host(url: &Url) -> Option<&'static str> {
    let host = url.host_str()?;
    JOIN_HOSTS.iter().find_map(|(allowed, name)| {
        let inside = host
            .strip_suffix(allowed)
            .is_some_and(|rest| rest.is_empty() || rest.ends_with('.'));
        inside.then_some(*name)
    })
}

/// A call link this app may open, or `None`.
pub fn safe_join_url(candidate: &str) -> Option<Url> {
    if candidate.is_empty() || candidate.len() > MAX_URL {
        return None;
    }
    let url = Url::parse(candidate.trim()).ok()?;
    let plain = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none();
    (plain && call_host(&url).is_some()).then_some(url)
}

fn bounded(value: &Value, max: usize) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty() && text.chars().count() <= max).then(|| text.to_owned())
}

fn instant(value: &Value) -> Option<i64> {
    let at = OffsetDateTime::parse(value.as_str()?, &Rfc3339).ok()?;
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).ok()
}

fn meeting_from(source: &Value) -> Option<Meeting> {
    let starts_at_ms = instant(&source["startsAt"])?;
    let ends_at_ms = instant(&source["endsAt"])?;
    if ends_at_ms <= starts_at_ms {
        return None;
    }
    let title = source["title"].as_str().map(str::trim).unwrap_or("");
    Some(Meeting {
        id: bounded(&source["id"], MAX_ID)?,
        title: if title.is_empty() {
            "Meeting".into()
        } else {
            title.chars().take(MAX_TITLE).collect()
        },
        starts_at_ms,
        ends_at_ms,
        conference_url: source["conferenceUrl"].as_str().and_then(safe_join_url),
        attendees: source["attendees"]
            .as_array()
            .map_or_else(Vec::new, |people| {
                people
                    .iter()
                    .take(MAX_ATTENDEES)
                    .filter_map(|person| {
                        let email = bounded(&person["email"], MAX_FIELD)?;
                        let name =
                            bounded(&person["name"], MAX_FIELD).unwrap_or_else(|| email.clone());
                        Some(Person { name, email })
                    })
                    .collect()
            }),
    })
}

/// The page's list, read rather than trusted.
pub fn upcoming_from(payload: &Value) -> Upcoming {
    let meetings = payload["meetings"]
        .as_array()
        .map(|list| {
            list.iter()
                .take(MAX_MEETINGS)
                .filter_map(meeting_from)
                .collect()
        })
        .unwrap_or_default();
    let ask_before_ms = match payload.get("askBeforeMs") {
        Some(Value::Null) => None,
        Some(value) => value
            .as_i64()
            .filter(|ms| ASK_BEFORE_CHOICES.contains(ms))
            .or(Some(DEFAULT_ASK_BEFORE_MS)),
        None => Some(DEFAULT_ASK_BEFORE_MS),
    };
    Upcoming {
        meetings,
        ask_before_ms,
        meetings_off: payload["meetingsOff"].as_bool(),
    }
}

impl Upcoming {
    /// The meeting happening now, or the next one inside a quarter of an hour.
    pub fn next(&self, now: i64) -> Option<&Meeting> {
        let live = self
            .meetings
            .iter()
            .filter(|m| now >= m.starts_at_ms && now < m.ends_at_ms)
            .max_by_key(|m| m.starts_at_ms);
        live.or_else(|| {
            self.meetings
                .iter()
                .filter(|m| m.starts_at_ms > now && m.starts_at_ms - now <= LEAD_MS)
                .min_by_key(|m| m.starts_at_ms)
        })
    }

    /// A meeting to ask about now, that has not been asked about.
    pub fn nudge_due(&self, now: i64, asked: &HashSet<String>) -> Option<&Meeting> {
        let before = self.ask_before_ms?;
        self.meetings.iter().find(|m| {
            !asked.contains(&m.id)
                && now >= m.starts_at_ms - before
                && now < m.starts_at_ms + NUDGE_GRACE_MS
        })
    }
}

impl Meeting {
    fn until_start(&self, now: i64) -> Option<i64> {
        let ms = self.starts_at_ms - now;
        (ms > 0).then_some((ms + 59_999) / 60_000)
    }

    pub fn menu_bar_title(&self, now: i64) -> String {
        let title = if self.title.chars().count() > MENU_BAR_TITLE_CHARS {
            let cut: String = self.title.chars().take(MENU_BAR_TITLE_CHARS - 1).collect();
            format!("{}…", cut.trim_end())
        } else {
            self.title.clone()
        };
        match self.until_start(now) {
            Some(minutes) => format!("{title} · {minutes} min"),
            None => format!("{title} · now"),
        }
    }

    /// The notification's title and body.
    pub fn nudge_words(&self, now: i64) -> (String, String) {
        let title = match self.until_start(now) {
            Some(minutes) => format!("{} starts in {minutes} min", self.title),
            None => format!("{} is starting", self.title),
        };
        let call = self
            .conference_url
            .as_ref()
            .and_then(call_host)
            .unwrap_or("No call link");
        let body = match self.attendees.len() {
            0 => call.to_owned(),
            others => format!("{call} · {} people", others + 1),
        };
        (title, body)
    }
}
