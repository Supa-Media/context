//! What this crate needs from the rest of the app: who we are to the gateway,
//! how to reach it, and the queue every write goes through.

use std::time::Duration;

use context_connection::{Credential, Owner};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// This machine's own grant. The host keeps the credential.
pub trait Gateway: Send + Sync {
    fn connected(&self) -> bool;
    /// Whose this machine's connection is, without waiting for anything.
    fn owner(&self) -> Option<Owner>;
    /// A token good for a request now, renewed if it had to be, with where it
    /// goes and whose it is. May block.
    fn credential(&self) -> Option<Credential>;
    /// The gateway would not take this one. Do not hand it out again.
    fn refused(&self, token: &str);
}

pub struct HttpReply {
    pub status: u16,
    pub body: Vec<u8>,
}

pub trait Http: Send + Sync {
    /// POST JSON with a bearer header. `Err` only when there was no answer.
    fn post_json(
        &self,
        url: &str,
        token: &str,
        body: &[u8],
        timeout: Duration,
    ) -> Result<HttpReply, String>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WriteKind {
    Session,
    Segments,
    Notes,
    Finalize,
}

/// Where one meeting's writes stand.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Standing {
    pub waiting: usize,
    /// A refusal retrying cannot fix: its code and its message.
    pub parked: Option<(String, String)>,
    pub note_path: Option<String>,
}

/// The whole queue, as the page shows it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct QueueStatus {
    pub pending: usize,
    pub parked: usize,
    pub last_error: Option<String>,
}

/// The durable outbox. Text only: audio never goes in it.
pub trait MeetingQueue: Send + Sync {
    /// A recording begins. Whose it is stays written down, also after its last
    /// write has gone, for when the page writes to it again.
    fn belongs(&self, session_id: &str, owner: Option<&Owner>) -> Result<(), String>;
    /// Whether the queue would know a meeting that started then, in Unix
    /// milliseconds. No for one from before it kept owners.
    fn would_know(&self, started_at_ms: i64) -> bool;
    /// On disk before it returns. `owner` is whose meeting it is, and it goes
    /// out on their connection only. With `None` it is kept and not sent. A
    /// meeting the queue already knows keeps the owner it has.
    fn queue(
        &self,
        session_id: &str,
        kind: WriteKind,
        body: Value,
        context: Option<&str>,
        owner: Option<&Owner>,
    ) -> Result<(), String>;
    /// Send soon, without waiting.
    fn request_drain(&self);
    /// Send what can be sent now, and wait for it.
    fn drain(&self);
    fn standing(&self, session_id: &str) -> Standing;
    fn status(&self) -> QueueStatus;
}
