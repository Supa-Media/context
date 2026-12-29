//! The payloads, as `contract.ts` declares them. Field names cross in camelCase.
//!
//! Values that come *from a page* are never deserialized straight into these.
//! `host.rs` reads them field by field, so a page cannot add one.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Capabilities {
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub local_speech: bool,
    /// The Mac's own audio. Needs a signed build.
    pub system_audio: bool,
    pub mic: bool,
    /// This shell watches for a call and says so.
    pub detection: bool,
    pub tray: bool,
    /// A queue that outlives the page.
    pub outbox: bool,
    /// This machine holds its own revocable grant on the gateway.
    pub connection: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartCaptureRequest {
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub receipts: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub local_speech: bool,
    /// Already checked by [`is_meeting_id`].
    pub session_id: String,
    pub mic: bool,
    pub system_audio: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TranscribesAt {
    Device,
    Cloud,
    Nowhere,
}

/// What was opened, which may be less than was asked for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStarted {
    pub session_id: String,
    pub mic: bool,
    pub system_audio: bool,
    pub started_at_ms: i64,
    pub transcribes_at: TranscribesAt,
    pub notice: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CaptureSummary {
    pub session_id: String,
    pub ended_at_ms: i64,
    /// Pauses excluded.
    pub duration_ms: i64,
    pub segments: u32,
    /// Chunks of audio produced. Zero means the microphone gave nothing.
    pub frames: u32,
    pub pending: u32,
    /// Pieces of audio still to be sent. Their words reach the note and not the
    /// page, so above zero the page must not call the meeting empty.
    pub audio_waiting: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CaptureState {
    #[default]
    Idle,
    Recording,
    Paused,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CaptureFault {
    pub recoverable: bool,
    /// A sentence for a person. Never a code or an upstream error's text.
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct CaptureStateUpdate {
    pub state: CaptureState,
    pub capturing: bool,
    pub fault: Option<CaptureFault>,
    /// What this meeting is not doing, in one sentence.
    pub notice: Option<String>,
}

/// 0 to 1 for each. A level, never samples.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AudioLevel {
    pub mic: f32,
    pub system_audio: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SegmentChannel {
    Mic,
    System,
    Mixed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    pub id: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
    pub speaker: Option<String>,
    pub channel: SegmentChannel,
    pub confidence: Option<f64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConnectionState {
    #[default]
    Disconnected,
    Connected,
    Revoked,
}

/// This machine's grant, as words the page may say. Never a credential.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ConnectionView {
    pub state: ConnectionState,
    pub gateway: Option<String>,
    /// False when this system gave no encrypted storage.
    pub encrypted: bool,
    pub connecting: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingApproval {
    pub request_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApprovalResult {
    pub request_id: String,
    pub approved: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OutboxStatus {
    pub pending: u32,
    pub parked: u32,
    pub last_error: Option<String>,
}

/// Window titles are somebody else's text. Render as text, never as markup.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DetectionView {
    pub active: bool,
    pub episode: Option<String>,
    pub suggested_title: Option<String>,
    pub source_label: String,
    pub summary: String,
    pub evidence: Vec<String>,
    pub degraded_notice: Option<String>,
    pub attendees: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrayCommand {
    Record,
    Accept,
    Decline,
    Pause,
    Resume,
    End,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MeetingWriteKind {
    Session,
    Segments,
    Notes,
    Finalize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MeetingWrite {
    /// Already checked by [`is_meeting_id`].
    pub session_id: String,
    pub kind: MeetingWriteKind,
    /// `None` is this machine's own context. `Some("")` is a name nobody can
    /// route to, and the queue must refuse it rather than read it as `None`:
    /// that would file a meeting in the wrong workspace without a word.
    pub context: Option<String>,
    pub body: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rejection {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MeetingWriteAck {
    pub session_id: String,
    pub queued: bool,
    pub note_path: Option<String>,
    pub rejected: Option<Rejection>,
    /// Pieces of this meeting's audio still to be sent. Above zero its finalize
    /// waits here, and the page must not file the note itself.
    pub audio_waiting: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FullDiskAccess {
    Granted,
    Denied,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ImessageStatus {
    pub enabled: bool,
    pub permission: FullDiskAccess,
    pub last_synced_at: Option<i64>,
    pub last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup: Option<MessagesBackupView>,
    /// Sent by an app that reads Messages when asked, in place of `backup`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live: Option<MessagesLiveView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sending: Option<ImessageSending>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MessagesLivePhase {
    #[default]
    Off,
    NeedsPermission,
    NoMessages,
    NotConnected,
    NotAllowed,
    Offline,
    Online,
}

/// Whether this Mac's Messages can be read when asked, and whose they are.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MessagesLiveView {
    pub phase: MessagesLivePhase,
    /// Masked: `+1 ••• 4410`.
    pub account: Option<String>,
    pub machine: Option<String>,
}

/// Whether texts may go out from this Mac. `automation` is whether macOS lets the app control Messages.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ImessageSending {
    pub enabled: bool,
    pub automation: FullDiskAccess,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MessagesBackupPhase {
    #[default]
    Off,
    NeedsPermission,
    NoMessages,
    NotConnected,
    Copying,
    UpToDate,
    Stopped,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MessagesBackupView {
    pub phase: MessagesBackupPhase,
    pub copied_rows: u64,
    pub total_rows: u64,
    pub reached_back: Option<i64>,
    pub problem: Option<String>,
    pub account: Option<String>,
    pub machine: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<MessagesBackupFiles>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MessagesBackupFiles {
    pub pictures: bool,
    pub videos: bool,
    pub bytes: u64,
}

/// `None` leaves that switch as it is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MessagesBackupFilesChoice {
    pub pictures: Option<bool>,
    pub videos: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MessagesBackupDownload {
    Done {
        conversations: u64,
        transcripts: u64,
        pictures: u64,
        not_copied: u64,
    },
    /// One of the contract's words, such as `not_connected`.
    Failed { problem: String },
}

impl Serialize for MessagesBackupDownload {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Done {
                conversations,
                transcripts,
                pictures,
                not_copied,
            } => serde_json::json!({
                "ok": true,
                "conversations": conversations,
                "transcripts": transcripts,
                "pictures": pictures,
                "notCopied": not_copied,
            }),
            Self::Failed { problem } => serde_json::json!({ "ok": false, "problem": problem }),
        }
        .serialize(serializer)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LocalAgentStatus {
    pub available: bool,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalAgentAsk {
    pub question: String,
    pub context: Option<String>,
    pub note: Option<LocalAgentNote>,
    pub meeting_live: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalAgentNote {
    pub path: String,
    pub visibility: String,
    pub readable: bool,
    pub unsaved: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LocalAgentStep {
    pub tool: String,
    pub ok: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LocalAgentReply {
    Answer {
        answer: String,
        provider: String,
        steps: Vec<LocalAgentStep>,
    },
    Refused {
        message: String,
    },
}

impl Serialize for LocalAgentReply {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Answer {
                answer,
                provider,
                steps,
            } => serde_json::json!({
                "ok": true, "answer": answer, "provider": provider, "steps": steps,
            }),
            Self::Refused { message } => serde_json::json!({ "ok": false, "message": message }),
        }
        .serialize(serializer)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MachineRunState {
    #[default]
    Off,
    Unavailable,
    Starting,
    Online,
    Offline,
    Paused,
    NotReady,
    Failed,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MachineRunStatus {
    pub available: bool,
    pub enabled: bool,
    pub state: MachineRunState,
    pub slots: u8,
    pub busy: u8,
    pub awake: bool,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct SpellingCheck {
    pub misspelled: bool,
    pub suggestions: Vec<String>,
}

/// `isMeetingId` in `packages/meetings/src/protocol.js`.
///
/// The id is put into a request path and sent with this machine's grant, so
/// whoever picks the id picks the endpoint. Checked before any service sees it.
pub fn is_recording_id(value: &str) -> bool {
    value.strip_prefix("rec_").is_some_and(|id| {
        id.len() == 32
            && id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    })
}

pub fn is_meeting_id(value: &str) -> bool {
    value.strip_prefix("mtg_").is_some_and(|id| {
        id.len() == 20
            && id
                .bytes()
                .all(|b| b"0123456789abcdefghjkmnpqrstvwxyz".contains(&b))
    })
}
