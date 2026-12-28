//! One queued write, spelled the way the Electron app spells it on disk.

use context_connection::Owner;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub const INVALID: &str = "meeting_invalid";
pub const FORBIDDEN: &str = "meeting_forbidden";
pub const UNAVAILABLE: &str = "meeting_unavailable";

/// In the order the gateway needs them: it writes the note on finalize, so a finalize that overtook its segments would
/// write half a transcript.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Session,
    Segments,
    Notes,
    Finalize,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Session => "session",
            Self::Segments => "segments",
            Self::Notes => "notes",
            Self::Finalize => "finalize",
        }
    }

    /// Whose turn comes first between meetings: something is waiting on a session or a finalize.
    pub(crate) fn waits_for_others(self) -> bool {
        matches!(self, Self::Segments | Self::Notes)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    #[default]
    Pending,
    /// Refused in a way trying again cannot fix. Kept, and shown to a person.
    Parked,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Parked {
    pub code: String,
    pub message: String,
    pub noticed_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub session_id: String,
    pub kind: Kind,
    /// The workspace's name, or null for the one this computer is connected to. Any other value was damaged, and is
    /// refused rather than read as null: that would file a meeting in the wrong workspace.
    #[serde(default)]
    pub context: Value,
    pub body: Map<String, Value>,
    /// Whose meeting it is. It goes out on that person's connection and no other. `None` was written before this was
    /// kept, or damaged: nobody can say, so it waits here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<Owner>,
    #[serde(default)]
    pub queued_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub attempts: u32,
    #[serde(default)]
    pub state: State,
    #[serde(default)]
    pub next_attempt_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parked: Option<Parked>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    /// When a finalize that kept being refused was given its one forced retry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retried_at: Option<i64>,
    /// The first and the latest time the gateway itself refused this content. Never set by a request that did not arrive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answered_at: Option<i64>,
    /// Which content this is, so an answer about older content is not taken for one about this. Not the time: two writes
    /// can share a millisecond.
    #[serde(skip)]
    pub(crate) revision: u64,
}

impl Entry {
    pub(crate) fn belongs_to(&self, who: &Owner) -> bool {
        self.owner.as_ref().is_some_and(|owner| owner.is(who))
    }

    pub fn id_of(session_id: &str, kind: Kind) -> String {
        format!("{session_id}:{}", kind.name())
    }

    /// Reads one entry off disk. Bookkeeping that makes no sense is dropped and the meeting is kept.
    pub(crate) fn from_disk(value: &Value) -> Option<Self> {
        if let Ok(entry) = Self::deserialize(value) {
            return Some(entry);
        }
        let mut content = value.as_object()?.clone();
        content.retain(|key, value| match key.as_str() {
            "id" | "sessionId" | "kind" | "context" | "body" => true,
            "owner" => Owner::deserialize(&*value).is_ok(),
            _ => false,
        });
        Self::deserialize(Value::Object(content)).ok()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Sent {
        note_path: Option<String>,
    },
    Refused {
        status: Option<u16>,
        code: String,
        message: String,
        /// Whether it was the gateway that said so, and not a proxy, a sign-in page or this computer.
        by_gateway: bool,
    },
}

impl Outcome {
    pub(crate) fn unavailable(message: &str) -> Self {
        Self::Refused {
            status: None,
            code: UNAVAILABLE.into(),
            message: message.into(),
            by_gateway: false,
        }
    }
}

/// A code nobody here has heard of is tried again: being wrong costs a wait, where parking would strand a meeting.
pub fn retryable(code: &str) -> bool {
    code != INVALID && code != FORBIDDEN
}
