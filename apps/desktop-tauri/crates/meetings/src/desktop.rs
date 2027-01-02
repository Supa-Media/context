//! The recorder as the app's shell knows it: its two bridge services, wired to
//! the app's settings, connection and events.
//!
//! The recorder waits on devices and the network, so every call into it leaves
//! the async runtime for a thread that may block.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock, Weak};

use async_trait::async_trait;
use base64::prelude::{Engine, BASE64_STANDARD};
use context_connection::{Credential, Owner, SecretStore, TokenSource};
use context_desktop_bridge::calendar::Meeting;
use context_desktop_bridge::services::{
    Answer, CapturePhase, CaptureService, CaptureTray, MeetingsService,
};
use context_desktop_bridge::types as bridge;
use context_desktop_bridge::{BridgeEvent, EventSink};
use context_settings::{Settings, SettingsStore, Transcription};
use serde_json::Value;
use tokio::runtime::Handle;

use crate::consent::{episode_key, MeetingSettings};
use crate::controller::Deps;
use crate::gateway::{Gateway, Http, HttpReply, MeetingQueue, WriteKind};
use crate::protocol::{MeetingDevice, MeetingState, TranscriptSegment};
use crate::service::{CaptureState, DetectionUpdate, Host, Service};
use crate::{collect, transcribe, Event};
use context_recordings::audio;
use context_recordings::permissions::SystemPermissions;

/// What the app gives the recorder.
pub struct Parts {
    pub runtime: Handle,
    pub data_dir: PathBuf,
    pub settings: Arc<SettingsStore>,
    pub tokens: Arc<dyn TokenSource>,
    pub events: Arc<dyn EventSink>,
    pub queue: Arc<dyn MeetingQueue>,
    /// Where the key that seals waiting audio is kept.
    pub audio_key: Arc<dyn SecretStore>,
    /// This computer's name, for the note, when the person has not set one.
    pub computer: String,
    pub app_version: String,
}

/// Both services. One value, because the page's writes and the recorder's go
/// through the same queue.
pub struct Meetings {
    service: Arc<Service>,
    settings: Arc<SettingsStore>,
    queue: Arc<dyn MeetingQueue>,
}

struct Connected {
    runtime: Handle,
    tokens: Arc<dyn TokenSource>,
}

impl Gateway for Connected {
    fn connected(&self) -> bool {
        self.tokens.base_url().is_some()
    }

    fn owner(&self) -> Option<Owner> {
        self.tokens.owner()
    }

    fn credential(&self) -> Option<Credential> {
        self.runtime.block_on(self.tokens.credential())
    }

    fn refused(&self, token: &str) {
        self.runtime.block_on(self.tokens.refused(token));
    }
}

struct Client {
    runtime: Handle,
    http: reqwest::Client,
}

impl Http for Client {
    fn post_json(
        &self,
        url: &str,
        token: &str,
        body: &[u8],
        timeout: std::time::Duration,
    ) -> Result<HttpReply, String> {
        self.runtime.block_on(async {
            let response = self
                .http
                .post(url)
                .bearer_auth(token)
                .header("content-type", "application/json")
                .timeout(timeout)
                .body(body.to_vec())
                .send()
                .await
                .map_err(|error| error.without_url().to_string())?;
            let status = response.status().as_u16();
            let body = response
                .bytes()
                .await
                .map_err(|error| error.without_url().to_string())?;
            Ok(HttpReply {
                status,
                body: body.into(),
            })
        })
    }
}

fn read(settings: &Settings) -> MeetingSettings {
    MeetingSettings {
        detection_enabled: settings.detection_enabled && !settings.meetings_off,
        capture_enabled: settings.capture_enabled,
        ask_before_every_meeting: settings.ask_before_every_meeting,
        meetings_off: settings.meetings_off,
        blocklist: settings.blocklist.clone(),
        transcription: match settings.transcription {
            Transcription::Cloud => "cloud".into(),
            Transcription::OnDevice => "on-device".into(),
        },
    }
}

impl Meetings {
    /// Returns at once. What a crash left open is filed in the background.
    pub fn open(parts: Parts) -> Result<Arc<Self>, String> {
        // Trigger the OS-managed speech asset check before the first meeting.
        let _ = std::thread::Builder::new()
            .name("meeting-speech-prepare".into())
            .spawn(context_recordings::local::available);
        let http = reqwest::Client::builder()
            // A bearer token goes to the address it was minted for.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|error| error.to_string())?;
        let store = parts.settings.clone();
        let host = Host {
            settings: Arc::new(move || read(&store.get())),
            collectors: collect::system_collectors(),
            audio: audio::supported(),
        };
        let device = MeetingDevice {
            // "macos", "linux" or "windows".
            platform: std::env::consts::OS.into(),
            name: parts.settings.get().device_name.unwrap_or(parts.computer),
            app_version: parts.app_version,
        };
        let told: Arc<OnceLock<Weak<Service>>> = Arc::default();
        let tell = {
            let (told, events) = (told.clone(), parts.events);
            move |event| tell(event, &*events, told.get().and_then(Weak::upgrade))
        };
        let service = Service::new(
            host,
            Deps {
                backend: audio::system_backend(),
                permissions: Arc::new(SystemPermissions),
                gateway: Arc::new(Connected {
                    runtime: parts.runtime.clone(),
                    tokens: parts.tokens,
                }),
                http: Arc::new(Client {
                    runtime: parts.runtime.clone(),
                    http,
                }),
                queue: parts.queue.clone(),
                device,
                audio_key: Arc::new(move || audio_key(&*parts.audio_key)),
                data_dir: parts.data_dir,
                events: Arc::new(tell),
                timing: audio::Timing::default(),
                patience: transcribe::Patience::default(),
            },
        );
        let _ = told.set(Arc::downgrade(&service));
        let watched = Arc::downgrade(&service);
        parts.settings.on_change(move |_| {
            if let Some(service) = watched.upgrade() {
                service.settings_changed();
            }
        });
        let launching = service.clone();
        parts.runtime.spawn_blocking(move || launching.launch());
        Ok(Arc::new(Self {
            service,
            settings: parts.settings,
            queue: parts.queue,
        }))
    }

    /// Run something that may wait, off the async runtime.
    async fn blocking<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Service) -> T + Send + 'static,
    ) -> Answer<T> {
        let service = self.service.clone();
        tokio::task::spawn_blocking(move || work(&service))
            .await
            .map_err(|_| crate::notices::CAPTURE_FAILED.to_owned())
    }
}

/// The key waiting audio is sealed with, made the first time. `None` with no
/// keychain: a key that is gone at the next launch would leave audio nobody can
/// open. A key is only made when the keychain says there is none: writing over
/// one it merely could not read would do the same to audio already waiting.
fn audio_key(store: &dyn SecretStore) -> Option<[u8; 32]> {
    if !store.encrypted() {
        return None;
    }
    if let Some(saved) = store.load().ok()? {
        return BASE64_STANDARD.decode(saved).ok()?.try_into().ok();
    }
    let mut key = [0; 32];
    getrandom::fill(&mut key).ok()?;
    store.write(&BASE64_STANDARD.encode(key)).ok()?;
    Some(key)
}

fn tell(event: Event, events: &dyn EventSink, service: Option<Arc<Service>>) {
    match event {
        Event::Segment(segment) => events.emit(BridgeEvent::Segment(row(segment))),
        Event::Level(level) => events.emit(BridgeEvent::Level(bridge::AudioLevel {
            mic: level.mic as f32,
            system_audio: level.system_audio as f32,
        })),
        Event::Changed => {
            if let Some(service) = service {
                events.emit(BridgeEvent::CaptureState(state(service.capture_state())));
            }
        }
        Event::Detection(update) => events.emit(BridgeEvent::Detection(view(&update))),
        // The page and the menu bar ask from what `Detection` said.
        Event::Ask { .. } => {}
        // Nobody pressed anything, so there is nobody to answer.
        Event::Explain(why) => log::warn!("[capture] a noticed meeting was not started: {why}"),
    }
}

fn row(segment: TranscriptSegment) -> bridge::TranscriptSegment {
    bridge::TranscriptSegment {
        id: segment.id,
        start_ms: segment.start_ms as i64,
        end_ms: segment.end_ms as i64,
        text: segment.text,
        speaker: segment.speaker,
        channel: match segment.channel.as_str() {
            "mic" => bridge::SegmentChannel::Mic,
            "system" => bridge::SegmentChannel::System,
            _ => bridge::SegmentChannel::Mixed,
        },
        confidence: segment.confidence,
    }
}

fn state(now: CaptureState) -> bridge::CaptureStateUpdate {
    bridge::CaptureStateUpdate {
        state: match now.state {
            "recording" => bridge::CaptureState::Recording,
            "paused" => bridge::CaptureState::Paused,
            "stopped" => bridge::CaptureState::Stopped,
            _ => bridge::CaptureState::Idle,
        },
        capturing: now.capturing,
        fault: now.fault.map(|fault| bridge::CaptureFault {
            recoverable: fault.recoverable,
            message: fault.message,
        }),
        notice: now.notice.map(str::to_owned),
    }
}

/// `None` when no meeting is going on.
fn view(update: &DetectionUpdate) -> Option<bridge::DetectionView> {
    if !update.state.active {
        return None;
    }
    let source = update.state.source.as_ref();
    let summary = update.result.reason.trim().to_owned();
    Some(bridge::DetectionView {
        active: true,
        episode: episode_key(&update.state),
        suggested_title: update.result.suggested_title.clone(),
        source_label: source.map_or_else(
            || "a meeting".into(),
            |source| source.app.clone().unwrap_or_else(|| source.kind.clone()),
        ),
        evidence: summary
            .split([';', '\n', '·', '•'])
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .map(str::to_owned)
            .collect(),
        summary,
        degraded_notice: update.degraded_notice.clone(),
        attendees: update.result.suggested_attendees.len() as u32,
    })
}

#[async_trait]
impl CaptureService for Meetings {
    fn capabilities(&self) -> bridge::Capabilities {
        let here = self.service.capabilities();
        bridge::Capabilities {
            local_speech: context_recordings::local::available(),
            system_audio: here.system_audio,
            mic: here.mic,
            detection: here.detection,
            outbox: true,
            ..Default::default()
        }
    }

    async fn start(&self, request: bridge::StartCaptureRequest) -> Answer<bridge::CaptureStarted> {
        let started = self
            .blocking(move |service| {
                service.start_with_engine(
                    &request.session_id,
                    request.mic,
                    request.system_audio,
                    request.local_speech,
                    request.receipts,
                )
            })
            .await??;
        Ok(bridge::CaptureStarted {
            session_id: started.session_id,
            mic: started.mic,
            system_audio: started.system_audio,
            started_at_ms: started.started_at_ms,
            transcribes_at: if started.transcribes_at == "device" {
                bridge::TranscribesAt::Device
            } else {
                bridge::TranscribesAt::Cloud
            },
            notice: started.notice.map(str::to_owned),
        })
    }

    async fn pause(&self) -> Answer<()> {
        self.blocking(Service::pause).await
    }

    async fn resume(&self) -> Answer<()> {
        self.blocking(Service::resume).await
    }

    async fn stop(&self) -> Answer<bridge::CaptureSummary> {
        let summary = self.blocking(Service::stop_from_console).await?;
        Ok(bridge::CaptureSummary {
            session_id: summary.session_id,
            ended_at_ms: summary.ended_at_ms,
            duration_ms: summary.duration_ms as i64,
            segments: summary.segments as u32,
            frames: summary.frames as u32,
            pending: summary.pending as u32,
            audio_waiting: summary.audio_waiting as u32,
        })
    }

    async fn dictate(&self, id: String, action: String) -> Answer<String> {
        self.blocking(move |service| {
            if action != "cancel" {
                if let Err(reason) = service.check_blocklist() {
                    let _ = context_recordings::local::dictate(&id, "cancel");
                    return Err(reason.to_owned());
                }
            }
            if action == "open" && service.capture_state().capturing {
                return Ok(r#"{"state":"no-microphone"}"#.to_owned());
            }
            context_recordings::local::dictate(&id, &action)
                .ok_or_else(|| "Dictation unavailable".to_owned())
        })
        .await?
    }
    async fn recording_queue(&self, id: String, action: String, chunk: String) -> Answer<Value> {
        self.blocking(move |service| service.recording_queue(&id, &action, &chunk))
            .await?
    }

    async fn record_from_tray(&self, meeting: Option<Meeting>) -> Answer<()> {
        Ok(self
            .blocking(move |service| service.record_now(meeting.as_ref()))
            .await??)
    }

    async fn end_from_tray(&self) -> Answer<()> {
        self.blocking(|service| drop(service.end_meeting())).await
    }

    fn tray(&self) -> CaptureTray {
        let session = self.service.view();
        let seen = self.service.latest_detection();
        let settings = self.settings.get();
        let phase = match session.as_ref().map(|session| session.state) {
            Some(MeetingState::Failed) => CapturePhase::Failed,
            Some(MeetingState::Finalizing) => CapturePhase::Finalizing,
            Some(MeetingState::Recording | MeetingState::Paused) => CapturePhase::Recording,
            _ if seen.as_ref().is_some_and(|seen| seen.state.active) => CapturePhase::Detected,
            _ => CapturePhase::Idle,
        };
        let degraded = seen.as_ref().map_or_else(Vec::new, |seen| {
            seen.degraded.iter().map(ToString::to_string).collect()
        });
        CaptureTray {
            phase,
            elapsed_ms: session.as_ref().map_or(0, |session| session.recorded_ms),
            title: session
                .map(|session| session.title)
                .or_else(|| seen.and_then(|seen| seen.result.suggested_title)),
            degraded,
            detection_enabled: !settings.meetings_off
                && if cfg!(target_os = "macos") {
                    settings.watch_calls()
                } else {
                    settings.detection_enabled
                },
            meetings_off: settings.meetings_off,
        }
    }

    fn detection(&self) -> Option<bridge::DetectionView> {
        self.service.latest_detection().as_ref().and_then(view)
    }

    async fn set_detection_enabled(&self, enabled: bool) -> Answer<()> {
        // The recorder hears about it from the settings.
        self.settings
            .update(|settings| {
                if cfg!(target_os = "macos") {
                    settings.set_watch_calls(enabled);
                } else {
                    settings.detection_enabled = enabled;
                }
            })
            .map_err(|_| "That choice could not be saved on this computer.".into())
    }
}

#[async_trait]
impl MeetingsService for Meetings {
    fn outbox(&self) -> bridge::OutboxStatus {
        let status = self.queue.status();
        bridge::OutboxStatus {
            pending: status.pending as u32,
            parked: status.parked as u32,
            last_error: status.last_error,
        }
    }

    async fn write(&self, write: bridge::MeetingWrite) -> Answer<bridge::MeetingWriteAck> {
        let kind = match write.kind {
            bridge::MeetingWriteKind::Session => WriteKind::Session,
            bridge::MeetingWriteKind::Segments => WriteKind::Segments,
            bridge::MeetingWriteKind::Notes => WriteKind::Notes,
            bridge::MeetingWriteKind::Finalize => WriteKind::Finalize,
        };
        let ack = self
            .blocking(move |service| {
                let body = Value::Object(write.body);
                service.write_from_console(&write.session_id, kind, body, write.context.as_deref())
            })
            .await?
            .map_err(|error| {
                log::error!("meeting_write_not_queued {error}");
                "This computer could not save that meeting, so it is being kept where it is."
                    .to_owned()
            })?;
        Ok(bridge::MeetingWriteAck {
            session_id: ack.session_id,
            queued: ack.queued,
            note_path: ack.note_path,
            audio_waiting: ack.audio_waiting as u32,
            rejected: ack.rejected.map(|rejected| bridge::Rejection {
                code: rejected.code,
                message: rejected.message,
            }),
        })
    }

    fn drain(&self) {
        self.queue.request_drain();
        self.service.catch_up();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// A keychain that can be locked, or not be there at all.
    #[derive(Default)]
    struct Keychain {
        saved: Mutex<Option<String>>,
        silent: Mutex<bool>,
        missing: bool,
    }

    impl SecretStore for Keychain {
        fn encrypted(&self) -> bool {
            !self.missing
        }
        fn load(&self) -> Result<Option<String>, String> {
            if *self.silent.lock().unwrap() {
                return Err("locked".into());
            }
            Ok(self.saved.lock().unwrap().clone())
        }
        fn write(&self, value: &str) -> Result<(), String> {
            *self.saved.lock().unwrap() = Some(value.to_owned());
            Ok(())
        }
        fn clear(&self) {}
    }

    #[test]
    fn a_key_that_cannot_be_read_is_left_alone() {
        let keychain = Keychain::default();
        let key = audio_key(&keychain).unwrap();
        *keychain.silent.lock().unwrap() = true;
        assert_eq!(audio_key(&keychain), None);
        *keychain.silent.lock().unwrap() = false;
        assert_eq!(audio_key(&keychain), Some(key));
    }

    #[test]
    fn something_else_under_the_name_is_left_alone() {
        let keychain = Keychain::default();
        keychain.write("not a key").unwrap();
        assert_eq!(audio_key(&keychain), None);
        assert_eq!(keychain.read().as_deref(), Some("not a key"));
    }

    #[test]
    fn turned_off_no_call_is_looked_for_and_the_choice_to_watch_is_kept() {
        let mut settings = Settings::default();
        settings.detection_enabled = true;
        assert!(read(&settings).detection_enabled);
        settings.meetings_off = true;
        let off = read(&settings);
        assert!(off.meetings_off && !off.detection_enabled);
        settings.meetings_off = false;
        assert!(read(&settings).detection_enabled);
    }

    #[test]
    fn with_no_keychain_there_is_no_key() {
        let keychain = Keychain {
            missing: true,
            ..Keychain::default()
        };
        assert_eq!(audio_key(&keychain), None);
        assert_eq!(keychain.read(), None);
    }
}
