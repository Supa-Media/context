use context_connection::Owner;
pub use context_recordings::spool::{replace, AudioKey, Piece};
use serde::{Deserialize, Serialize};
use serde_json::Value;
pub type Spool = context_recordings::spool::Spool<About>;

/// What a meeting's folder says about it, besides its audio.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct About {
    pub local: bool,
    pub lost: bool,
    pub since_ms: i64,
    /// The page started it, so the page asks for its note.
    pub page: bool,
    /// Whether anything has said yet which workspace it belongs to.
    pub addressed: bool,
    pub context: Option<String>,
    /// The ending, held back until the audio is in: the gateway takes no more
    /// words once the note is written.
    pub finalize: Option<Value>,
    /// Whose meeting it is. It goes out on that person's connection and no
    /// other, and with nobody named here it stays on this computer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<Owner>,
}

impl context_recordings::spool::Metadata for About {
    fn device_only(&self) -> bool {
        self.local
    }
    fn since_ms(&self) -> i64 {
        self.since_ms
    }
    fn set_since(&mut self, time: i64) {
        self.since_ms = time;
    }
    fn clear_pending(&mut self) -> bool {
        self.finalize.take().is_some()
    }
    fn accepts(id: &str) -> bool {
        crate::protocol::is_meeting_id(id) || context_desktop_bridge::types::is_recording_id(id)
    }
}
