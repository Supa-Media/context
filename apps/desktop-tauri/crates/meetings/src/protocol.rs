//! The meeting contract, as this app speaks it.
//!
//! A port of the parts of `packages/meetings/src/protocol.js`, `chunks.js` and
//! `session.js` a recorder needs. The JavaScript stays the source: the phone,
//! the web app and the gateway read it. `tests/parity.rs` compares the two.

use serde::{Deserialize, Serialize};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

pub const PROTOCOL_VERSION: u32 = 1;

/// How long one chunk of audio is. Shared by every recorder, because a segment's
/// start time is the sum of the chunk lengths before it.
pub const SEGMENT_MS: u64 = 20_000;
/// How many chunks may be on their way to the transcriber at once.
pub const MAX_INFLIGHT_CHUNKS: usize = 3;
/// How often the outbox drains on its own.
pub const DRAIN_INTERVAL_MS: u64 = 30_000;

pub const POLL_MS: u64 = 5_000;
pub const TO_ACTIVE: u32 = 2;
pub const TO_INACTIVE: u32 = 4;
pub const CALENDAR_LEAD_MS: i64 = 5 * 60 * 1000;
pub const CALENDAR_TRAIL_MS: i64 = 15 * 60 * 1000;

pub const MEETING_ID_PREFIX: &str = "mtg_";
const MEETING_ID_ALPHABET: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";
const MEETING_ID_LENGTH: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    Mic,
    System,
}

impl Channel {
    pub fn as_str(self) -> &'static str {
        match self {
            Channel::Mic => "mic",
            Channel::System => "system",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MeetingState {
    Idle,
    Recording,
    Paused,
    Finalizing,
    Complete,
    Failed,
}

impl MeetingState {
    /// `MEETING_TRANSITIONS`, minus the moves only the gateway makes.
    pub fn may_become(self, next: MeetingState) -> bool {
        use MeetingState::*;
        matches!(
            (self, next),
            (Idle, Recording | Finalizing | Failed)
                | (Recording, Paused | Finalizing | Failed)
                | (Paused, Recording | Finalizing | Failed)
                | (Finalizing, Recording | Complete | Failed)
                | (Failed, Recording | Finalizing)
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingSource {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar_event_id: Option<String>,
}

impl MeetingSource {
    pub fn of(kind: &str) -> Self {
        Self {
            kind: kind.to_owned(),
            app: None,
            url: None,
            calendar_event_id: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Attendee {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    pub id: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub text: String,
    #[serde(default)]
    pub speaker: Option<String>,
    pub channel: String,
    #[serde(default)]
    pub confidence: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingDevice {
    pub platform: String,
    pub name: String,
    pub app_version: String,
}

/// `mtg_` and twenty characters of the contract's alphabet.
pub fn new_meeting_id() -> String {
    let mut bytes = [0u8; MEETING_ID_LENGTH];
    getrandom::fill(&mut bytes).expect("the operating system has no randomness to give");
    let mut id = String::from(MEETING_ID_PREFIX);
    id.extend(
        bytes
            .iter()
            .map(|byte| MEETING_ID_ALPHABET[(*byte % 32) as usize] as char),
    );
    id
}

pub fn is_meeting_id(value: &str) -> bool {
    value.strip_prefix(MEETING_ID_PREFIX).is_some_and(|rest| {
        rest.len() == MEETING_ID_LENGTH && rest.bytes().all(|b| MEETING_ID_ALPHABET.contains(&b))
    })
}

/// The id a chunk keeps forever, so audio sent twice lands on the same rows.
pub fn chunk_id(session_id: &str, channel: Channel, index: u64) -> String {
    format!("{session_id}-{}-{index}", channel.as_str())
}

pub fn segment_id(chunk_id: &str, index: usize) -> String {
    format!("{chunk_id}-s{index:03}")
}

/// `encodeURIComponent`, with a dot segment reduced to nothing so an id can
/// never walk the path.
pub fn path_segment(id: &str) -> String {
    if id == "." || id == ".." {
        return String::new();
    }
    let mut out = String::with_capacity(id.len());
    for byte in id.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// `context` is the workspace the meeting is filed in, `None` for the person's
/// own. The outbox addresses its writes the same way.
pub fn transcribe_route(session_id: &str, context: Option<&str>) -> String {
    let route = format!("/meetings/sessions/{}/transcribe", path_segment(session_id));
    match context {
        Some(slug) => format!("/@{}{route}", path_segment(slug)),
        None => route,
    }
}

/// Milliseconds since the epoch as JavaScript's `toISOString()` writes them.
pub fn iso(ms: i64) -> String {
    let at = OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .unwrap_or(OffsetDateTime::UNIX_EPOCH);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        at.year(),
        u8::from(at.month()),
        at.day(),
        at.hour(),
        at.minute(),
        at.second(),
        at.millisecond()
    )
}

pub fn parse_iso(value: &str) -> Option<i64> {
    let at = OffsetDateTime::parse(value, &Rfc3339).ok()?;
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).ok()
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| {
            i64::try_from(since.as_millis()).unwrap_or(i64::MAX)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_minted_id_is_one_the_gateway_accepts() {
        for _ in 0..200 {
            assert!(is_meeting_id(&new_meeting_id()));
        }
        assert!(!is_meeting_id("mtg_short"));
        assert!(!is_meeting_id("mtg_iiiiiiiiiiiiiiiiiiii"));
    }

    #[test]
    fn an_id_cannot_walk_the_route() {
        assert_eq!(
            transcribe_route("../x", None),
            "/meetings/sessions/..%2Fx/transcribe"
        );
        assert_eq!(
            transcribe_route("..", None),
            "/meetings/sessions//transcribe"
        );
        assert_eq!(
            transcribe_route("a?b#c", Some("a-team")),
            "/@a-team/meetings/sessions/a%3Fb%23c/transcribe"
        );
    }

    #[test]
    fn times_round_trip_in_javascripts_spelling() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_798_098_245_007), "2026-12-24T07:44:05.007Z");
        assert_eq!(
            parse_iso("2026-12-24T07:44:05.007Z"),
            Some(1_798_098_245_007)
        );
        assert_eq!(
            parse_iso("2026-12-24T02:44:05-05:00"),
            Some(1_798_098_245_000)
        );
        assert_eq!(parse_iso("yesterday"), None);
    }
}
