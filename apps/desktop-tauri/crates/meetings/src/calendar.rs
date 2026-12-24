//! The next meeting: the menu bar's title, and one nudge before it starts.
//!
//! A port of `core/calendar/upcoming.ts` and the parts of
//! `packages/meetings/src/scheduled.js` it uses. The page sends the meetings;
//! what it sends is checked here before any of it reaches the menu bar.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;

use crate::protocol::{iso, parse_iso, Attendee, MeetingSource};

const MINUTE_MS: i64 = 60_000;
/// How long before a meeting the menu bar starts to name it.
const MENU_BAR_LEAD_MS: i64 = 15 * MINUTE_MS;
const NUDGE_GRACE_MS: i64 = 2 * MINUTE_MS;
const DEFAULT_ASK_BEFORE_MS: i64 = MINUTE_MS;
const ASK_BEFORE_CHOICES: [i64; 2] = [MINUTE_MS, 5 * MINUTE_MS];
const MAX_MEETINGS: usize = 50;
const MAX_ATTENDEES: usize = 50;
const MENU_BAR_TITLE_CHARS: usize = 22;

/// The only hosts a Join button opens, and what each is called.
const CALLS: [(&str, &str, &str); 6] = [
    ("meet.google.com", "meet", "Google Meet"),
    ("zoom.us", "zoom", "Zoom"),
    ("teams.microsoft.com", "teams", "Teams"),
    ("teams.live.com", "teams", "Teams"),
    ("webex.com", "webex", "Webex"),
    ("facetime.apple.com", "facetime", "FaceTime"),
];

fn join_url(candidate: &str) -> Option<(url::Url, &'static str, &'static str)> {
    if candidate.is_empty() || candidate.len() > 2048 {
        return None;
    }
    let url = url::Url::parse(candidate.trim()).ok()?;
    let plain = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none();
    let host = url.host_str().filter(|_| plain)?.to_owned();
    let (_, kind, name) = CALLS.into_iter().find(|(allowed, ..)| {
        host.strip_suffix(allowed)
            .is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
    })?;
    Some((url, kind, name))
}

/// The link, if it is one a Join button may open.
pub fn safe_join_url(candidate: &str) -> Option<String> {
    join_url(candidate).map(|(url, ..)| url.into())
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Meeting {
    pub id: String,
    pub title: String,
    pub starts_at: String,
    pub ends_at: String,
    pub conference_url: Option<String>,
    pub attendees: Vec<Person>,
    #[serde(skip)]
    start: i64,
    #[serde(skip)]
    end: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Person {
    pub name: String,
    pub email: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Upcoming {
    pub meetings: Vec<Meeting>,
    /// `None` when the person turned the nudge off.
    pub ask_before_ms: Option<i64>,
}

impl Default for Upcoming {
    fn default() -> Self {
        Self {
            meetings: Vec::new(),
            ask_before_ms: Some(DEFAULT_ASK_BEFORE_MS),
        }
    }
}

fn bounded(value: &Value, max: usize) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty() && text.chars().count() <= max).then(|| text.to_owned())
}

fn meeting_from(value: &Value) -> Option<Meeting> {
    let start = parse_iso(value["startsAt"].as_str()?)?;
    let end = parse_iso(value["endsAt"].as_str()?)?;
    if end <= start {
        return None;
    }
    let title = value["title"]
        .as_str()
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .unwrap_or("Meeting");
    let people = value["attendees"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    Some(Meeting {
        id: bounded(&value["id"], 512)?,
        title: title.chars().take(300).collect(),
        starts_at: iso(start),
        ends_at: iso(end),
        conference_url: value["conferenceUrl"].as_str().and_then(safe_join_url),
        attendees: people
            .iter()
            .take(MAX_ATTENDEES)
            .filter_map(|person| {
                let email = bounded(&person["email"], 320)?;
                Some(Person {
                    name: bounded(&person["name"], 320).unwrap_or_else(|| email.clone()),
                    email,
                })
            })
            .collect(),
        start,
        end,
    })
}

impl Upcoming {
    /// Read what the page sent, keeping only what is well formed.
    pub fn from_page(payload: &Value) -> Self {
        let meetings = payload["meetings"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let ask = payload.get("askBeforeMs");
        Self {
            meetings: meetings
                .iter()
                .take(MAX_MEETINGS)
                .filter_map(meeting_from)
                .collect(),
            ask_before_ms: match ask {
                Some(Value::Null) => None,
                other => other
                    .and_then(Value::as_i64)
                    .filter(|ms| ASK_BEFORE_CHOICES.contains(ms))
                    .or(Some(DEFAULT_ASK_BEFORE_MS)),
            },
        }
    }

    pub fn find(&self, id: &str) -> Option<&Meeting> {
        self.meetings.iter().find(|meeting| meeting.id == id)
    }

    /// The meeting under way that started last, or the next one soon.
    pub fn next_up(&self, now: i64) -> Option<&Meeting> {
        let live = self
            .meetings
            .iter()
            .filter(|meeting| (meeting.start..meeting.end).contains(&now));
        let soon = self
            .meetings
            .iter()
            .filter(|meeting| meeting.start > now && meeting.start - now <= MENU_BAR_LEAD_MS);
        // The first of equals both times, as the page picks.
        live.rev()
            .max_by_key(|meeting| meeting.start)
            .or_else(|| soon.min_by_key(|meeting| meeting.start))
    }

    /// The meeting to nudge about now, once each.
    pub fn nudge_due(&self, now: i64, asked: &HashSet<String>) -> Option<&Meeting> {
        let before = self.ask_before_ms?;
        self.meetings.iter().find(|meeting| {
            !asked.contains(&meeting.id)
                && (meeting.start - before..meeting.start + NUDGE_GRACE_MS).contains(&now)
        })
    }
}

impl Meeting {
    fn until_start(&self, now: i64) -> String {
        match self.start - now {
            ..=0 => "now".into(),
            ms => format!("{} min", (ms + MINUTE_MS - 1) / MINUTE_MS),
        }
    }

    pub fn menu_bar_title(&self, now: i64) -> String {
        let title = if self.title.chars().count() > MENU_BAR_TITLE_CHARS {
            let short: String = self.title.chars().take(MENU_BAR_TITLE_CHARS - 1).collect();
            format!("{}…", short.trim_end())
        } else {
            self.title.clone()
        };
        format!("{title} · {}", self.until_start(now))
    }

    /// The nudge's title and body.
    pub fn nudge_words(&self, now: i64) -> (String, String) {
        let title = match self.until_start(now).as_str() {
            "now" => format!("{} is starting", self.title),
            when => format!("{} starts in {when}", self.title),
        };
        let call = match self.conference_url.as_deref() {
            Some(url) => join_url(url).map_or("the call", |(.., name)| name),
            None => "No call link",
        };
        let people = self.attendees.len() + 1;
        (
            title,
            if people > 1 {
                format!("{call} · {people} people")
            } else {
                call.to_owned()
            },
        )
    }

    pub fn source(&self) -> MeetingSource {
        let kind = match self.conference_url.as_deref() {
            Some(url) => join_url(url).map_or("unknown", |(_, kind, _)| kind),
            None => "in-person",
        };
        MeetingSource {
            url: self.conference_url.clone(),
            calendar_event_id: Some(self.id.clone()),
            ..MeetingSource::of(kind)
        }
    }

    pub fn invited(&self) -> Vec<Attendee> {
        self.attendees
            .iter()
            .map(|person| Attendee {
                name: person.name.clone(),
                email: Some(person.email.clone()),
                via: Some("calendar".into()),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const TEN: i64 = 1_798_106_400_000;

    fn page(start: i64, url: &str) -> Value {
        json!({ "meetings": [{
            "id": "a:1", "title": "A very long planning meeting title", "startsAt": iso(start),
            "endsAt": iso(start + 30 * MINUTE_MS), "conferenceUrl": url,
            "attendees": [{ "email": "a@example.com" }, { "name": "No mail" }],
        }]})
    }

    #[test]
    fn a_join_link_opens_only_a_known_call_over_https() {
        for good in [
            "https://meet.google.com/abc",
            "https://us02web.zoom.us/j/1?pwd=x",
        ] {
            assert!(safe_join_url(good).is_some(), "{good}");
        }
        for bad in [
            "http://meet.google.com/abc",
            "https://notzoom.us/j/1",
            "https://zoom.us.evil.example/j/1",
            "https://user:@zoom.us/j/1",
            "https://zoom.us:8443/j/1",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ] {
            assert!(safe_join_url(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn the_nudge_comes_once_and_only_near_the_start() {
        let upcoming = Upcoming::from_page(&page(TEN, "https://zoom.us/j/1"));
        let mut asked = HashSet::new();
        assert!(upcoming.nudge_due(TEN - 61_000, &asked).is_none());
        let due = upcoming.nudge_due(TEN - 60_000, &asked).unwrap();
        assert_eq!(
            due.nudge_words(TEN - 60_000).0,
            "A very long planning meeting title starts in 1 min"
        );
        assert_eq!(due.nudge_words(TEN).1, "Zoom · 2 people");
        assert!(upcoming.nudge_due(TEN + 121_000, &asked).is_none());
        asked.insert(due.id.clone());
        assert!(upcoming.nudge_due(TEN, &asked).is_none());
    }

    #[test]
    fn the_nudge_can_be_turned_off() {
        let mut payload = page(TEN, "");
        payload["askBeforeMs"] = Value::Null;
        assert!(Upcoming::from_page(&payload)
            .nudge_due(TEN, &HashSet::new())
            .is_none());
        payload["askBeforeMs"] = json!(1);
        assert_eq!(
            Upcoming::from_page(&payload).ask_before_ms,
            Some(DEFAULT_ASK_BEFORE_MS)
        );
    }

    #[test]
    fn the_menu_bar_names_the_next_meeting_briefly() {
        let upcoming = Upcoming::from_page(&page(TEN, "https://evil.example/x"));
        assert!(upcoming.next_up(TEN - 16 * MINUTE_MS).is_none());
        let next = upcoming.next_up(TEN - 90_000).unwrap();
        assert_eq!(
            next.menu_bar_title(TEN - 90_000),
            "A very long planning… · 2 min"
        );
        assert_eq!(next.source().kind, "in-person");
        assert!(upcoming.next_up(TEN + 30 * MINUTE_MS).is_none());
    }

    #[test]
    fn a_page_that_sends_nonsense_gets_nothing() {
        for nonsense in [
            Value::Null,
            json!([]),
            json!({ "meetings": [1, null, { "id": "x" }] }),
        ] {
            assert!(Upcoming::from_page(&nonsense).meetings.is_empty());
        }
    }
}
