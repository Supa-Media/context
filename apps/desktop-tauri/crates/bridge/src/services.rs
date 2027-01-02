//! One trait per area of native work.
//!
//! A crate implements the trait it owns and is plugged in at
//! `app/src/services.rs`. Every method has an honest "not here" answer in
//! [`Unavailable`], so the app launches and the console draws no control for a
//! service that has not arrived.
//!
//! An `Err(String)` is a sentence a person reads. Never put an upstream error,
//! a path, a URL or a channel name in one.

use std::sync::Arc;

use async_trait::async_trait;
use serde_json::Value;

use crate::calendar::{Meeting, Upcoming};
use crate::types::*;

pub type Answer<T> = Result<T, String>;

/// Recording a meeting: microphone, system audio, detection.
#[async_trait]
pub trait CaptureService: Send + Sync + 'static {
    /// Only what this build and this Mac can really do. The shell
    /// fills in `tray` and `connection`.
    fn capabilities(&self) -> Capabilities;
    async fn start(&self, request: StartCaptureRequest) -> Answer<CaptureStarted>;
    async fn pause(&self) -> Answer<()>;
    async fn resume(&self) -> Answer<()>;
    /// Safe to call twice.
    async fn stop(&self) -> Answer<CaptureSummary>;
    async fn dictate(&self, _id: String, _action: String) -> Answer<String> {
        Err("Dictation unavailable".into())
    }
    async fn recording_queue(&self, _id: String, _action: String, _chunk: String) -> Answer<Value> {
        Err("Recording recovery is unavailable.".into())
    }

    /// The menu bar's Record, with no page involved. `meeting` is the calendar
    /// meeting the person pressed Join on, when there was one.
    async fn record_from_tray(&self, meeting: Option<Meeting>) -> Answer<()>;
    /// The menu bar's End & write up.
    async fn end_from_tray(&self) -> Answer<()>;
    /// What the menu bar draws. Asked once a second while recording.
    fn tray(&self) -> CaptureTray;
    fn detection(&self) -> Option<DetectionView>;
    async fn set_detection_enabled(&self, enabled: bool) -> Answer<()>;
}

/// The recorder's state, for the menu bar.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CaptureTray {
    pub phase: CapturePhase,
    pub title: Option<String>,
    pub elapsed_ms: u64,
    /// Things detection cannot see on this Mac.
    pub degraded: Vec<String>,
    pub detection_enabled: bool,
    /// Meetings is turned off: nothing here offers to record.
    pub meetings_off: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum CapturePhase {
    #[default]
    Idle,
    Detected,
    Recording,
    Finalizing,
    Failed,
}

/// The queue that outlives the window.
#[async_trait]
pub trait MeetingsService: Send + Sync + 'static {
    fn outbox(&self) -> OutboxStatus;
    async fn write(&self, write: MeetingWrite) -> Answer<MeetingWriteAck>;
    /// Ask for a drain. Returns at once.
    fn drain(&self);
}

/// This Mac's Messages.
#[async_trait]
pub trait ImessageService: Send + Sync + 'static {
    fn status(&self) -> ImessageStatus;
    /// Texting from this Mac. A shell that can't leaves `status().sending` out, and the page never asks.
    async fn set_sending(&self, _enabled: bool) -> Answer<()> {
        Err(NOT_HERE.into())
    }
    async fn set_enabled(&self, enabled: bool) -> Answer<()>;
    async fn set_files(&self, choice: MessagesBackupFilesChoice) -> Answer<()>;
    async fn download(&self) -> Answer<MessagesBackupDownload>;
    async fn forget(&self) -> Answer<()>;
    /// This machine was connected, disconnected, or its grant ended.
    fn connection_moved(&self) {}
}

/// "Let Tex use this Mac": the context-machine runner.
#[async_trait]
pub trait MachineService: Send + Sync + 'static {
    fn status(&self) -> MachineRunStatus;
    async fn set_enabled(&self, enabled: bool) -> Answer<MachineRunStatus>;
    async fn id(&self) -> Option<String>;
    /// The app has started and its sign-in is read: start what was left on.
    async fn resume(&self) {}
    /// The app is quitting: stop the runner.
    async fn shutdown(&self);
}

/// Asking the coding CLI already on this Mac.
#[async_trait]
pub trait LocalAgentService: Send + Sync + 'static {
    async fn status(&self) -> LocalAgentStatus;
    async fn ask(&self, request: LocalAgentAsk) -> LocalAgentReply;
}

/// The offline copy of notes and of unsent typing. The page owns what is in it.
#[async_trait]
pub trait OfflineService: Send + Sync + 'static {
    /// One method of `OfflineStoreBridge`, as `{"call": name, ...arguments}`.
    async fn call(&self, asked: Value) -> Answer<Value>;
}

/// This machine's grant on the gateway. The shell implements it.
#[async_trait]
pub trait ConnectionService: Send + Sync + 'static {
    fn view(&self) -> ConnectionView;
    fn connect(&self);
    fn disconnect(&self);
    fn pending_approval(&self) -> Option<PendingApproval>;
    fn resolve_approval(&self, result: ApprovalResult);
}

/// The few things that need the window system. The shell implements it.
#[async_trait]
pub trait PlatformService: Send + Sync + 'static {
    async fn check_spelling(&self, word: &str) -> SpellingCheck;
    /// The folder picker. `None` is Cancel.
    async fn pick_folders(&self) -> Option<Vec<String>>;
    fn open_full_disk_access_settings(&self);
    fn set_upcoming(&self, upcoming: Upcoming);
}

#[derive(Clone)]
pub struct Services {
    pub capture: Arc<dyn CaptureService>,
    pub meetings: Arc<dyn MeetingsService>,
    pub imessage: Arc<dyn ImessageService>,
    pub machine: Arc<dyn MachineService>,
    pub local_agent: Arc<dyn LocalAgentService>,
    /// `None` when it would not open. The page is then offered none.
    pub offline: Option<Arc<dyn OfflineService>>,
    pub connection: Arc<dyn ConnectionService>,
    pub platform: Arc<dyn PlatformService>,
}

/// The stand-in for a service that has not been plugged in.
pub struct Unavailable;

const NOT_HERE: &str = "This version of the Context app cannot do that yet.";

#[async_trait]
impl CaptureService for Unavailable {
    fn capabilities(&self) -> Capabilities {
        Capabilities::default()
    }
    async fn start(&self, _request: StartCaptureRequest) -> Answer<CaptureStarted> {
        Err(NOT_HERE.into())
    }
    async fn pause(&self) -> Answer<()> {
        Ok(())
    }
    async fn resume(&self) -> Answer<()> {
        Ok(())
    }
    async fn stop(&self) -> Answer<CaptureSummary> {
        Ok(CaptureSummary::default())
    }
    async fn record_from_tray(&self, _meeting: Option<Meeting>) -> Answer<()> {
        Err(NOT_HERE.into())
    }
    async fn end_from_tray(&self) -> Answer<()> {
        Ok(())
    }
    fn tray(&self) -> CaptureTray {
        CaptureTray::default()
    }
    fn detection(&self) -> Option<DetectionView> {
        None
    }
    async fn set_detection_enabled(&self, _enabled: bool) -> Answer<()> {
        Err(NOT_HERE.into())
    }
}

#[async_trait]
impl MeetingsService for Unavailable {
    fn outbox(&self) -> OutboxStatus {
        OutboxStatus::default()
    }
    async fn write(&self, _write: MeetingWrite) -> Answer<MeetingWriteAck> {
        // Refused rather than acknowledged: `queued: true` would tell the page
        // it can let go of a meeting nothing is holding.
        Err("This machine could not take that meeting, so it is being kept where it is.".into())
    }
    fn drain(&self) {}
}

#[async_trait]
impl ImessageService for Unavailable {
    fn status(&self) -> ImessageStatus {
        ImessageStatus::default()
    }
    async fn set_enabled(&self, _enabled: bool) -> Answer<()> {
        Err(NOT_HERE.into())
    }
    async fn set_files(&self, _choice: MessagesBackupFilesChoice) -> Answer<()> {
        Err(NOT_HERE.into())
    }
    async fn download(&self) -> Answer<MessagesBackupDownload> {
        Ok(MessagesBackupDownload::Failed {
            problem: "not_available".into(),
        })
    }
    /// Nothing here is backing up, so it has stopped: the page asks this before
    /// it deletes the backup, and a refusal would keep somebody's texts.
    async fn forget(&self) -> Answer<()> {
        Ok(())
    }
}

#[async_trait]
impl MachineService for Unavailable {
    fn status(&self) -> MachineRunStatus {
        MachineRunStatus {
            state: MachineRunState::Unavailable,
            ..Default::default()
        }
    }
    async fn set_enabled(&self, _enabled: bool) -> Answer<MachineRunStatus> {
        Ok(MachineService::status(self))
    }
    async fn id(&self) -> Option<String> {
        None
    }
    async fn shutdown(&self) {}
}

#[async_trait]
impl LocalAgentService for Unavailable {
    async fn status(&self) -> LocalAgentStatus {
        LocalAgentStatus::default()
    }
    async fn ask(&self, _request: LocalAgentAsk) -> LocalAgentReply {
        LocalAgentReply::Refused {
            message: NOT_HERE.into(),
        }
    }
}
