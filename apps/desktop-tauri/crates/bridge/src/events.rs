//! What the shell pushes to the page, and to the menu bar on the way.

use serde_json::{json, Value};

use crate::channels;
use crate::types::*;

#[derive(Debug, Clone)]
pub enum BridgeEvent {
    Segment(TranscriptSegment),
    Level(AudioLevel),
    CaptureState(CaptureStateUpdate),
    Connection(ConnectionView),
    /// `None` says the approval is over, so the page stops offering one.
    PendingApproval(Option<PendingApproval>),
    Outbox(OutboxStatus),
    Imessage(ImessageStatus),
    Machine(MachineRunStatus),
    Detection(Option<DetectionView>),
    TrayCommand(TrayCommand),
}

impl BridgeEvent {
    /// The channel and payload, exactly as Electron's main process sends them.
    pub fn wire(&self) -> (&'static str, Value) {
        match self {
            Self::Segment(v) => (channels::SEGMENT, json!(v)),
            Self::Level(v) => (
                channels::LEVEL,
                json!({ "mic": unit(v.mic), "systemAudio": unit(v.system_audio) }),
            ),
            Self::CaptureState(v) => (channels::CAPTURE_STATE, json!(v)),
            Self::Connection(v) => (channels::CONNECTION_CHANGE, json!(v)),
            // In an envelope because the preload drops a bare null.
            Self::PendingApproval(v) => {
                (channels::PENDING_APPROVAL_CHANGE, json!({ "pending": v }))
            }
            Self::Outbox(v) => (channels::OUTBOX_CHANGE, json!(v)),
            Self::Imessage(v) => (channels::IMESSAGE_CHANGE, json!(v)),
            Self::Machine(v) => (channels::MACHINE_CHANGE, json!(v)),
            Self::Detection(v) => (channels::DETECTION, json!(v)),
            Self::TrayCommand(v) => (channels::TRAY_COMMAND, json!(v)),
        }
    }
}

fn unit(value: f32) -> f32 {
    if value.is_finite() {
        value.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Where a service reports what changed. Cheap to call, from any thread, and a
/// page that is closed or on another origin is simply not told.
pub trait EventSink: Send + Sync + 'static {
    fn emit(&self, event: BridgeEvent);
}

/// For a service built in a test that does not care.
pub struct NoEvents;

impl EventSink for NoEvents {
    fn emit(&self, _event: BridgeEvent) {}
}
