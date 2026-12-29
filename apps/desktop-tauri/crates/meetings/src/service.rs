//! Meeting controls for the app, tray and page. Keep these calls off the main
//! thread because they can wait on a dialog, audio device or network.

use std::sync::{mpsc, Arc, Mutex, Weak};
use std::thread;
use std::time::Duration;

use context_desktop_bridge::calendar::Meeting;
use serde::Serialize;
use serde_json::Value;

use crate::collect::{collect, Collectors};
use crate::consent::{
    decide, episode_key, is_blocked_source, redact_blocked, Consent, ConsentAction, Decision,
    MeetingSettings,
};
use crate::controller::{Begin, BeginError, Controller, Deps, SessionView};
use crate::detect::{detect, next_state, DetectionResult, DetectorState};
use crate::gateway::{Gateway, MeetingQueue, WriteKind};
use crate::notices;
use crate::protocol::{
    is_meeting_id, now_ms, Attendee, Channel, MeetingSource, MeetingState, POLL_MS,
};
use crate::{Event, EventSink};

pub type Settings = Arc<dyn Fn() -> MeetingSettings + Send + Sync>;

/// One look at the machine.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectionUpdate {
    pub result: DetectionResult,
    pub state: DetectorState,
    /// What could not be looked at.
    pub degraded: Vec<&'static str>,
    /// The same as a sentence, with what to do about it.
    pub degraded_notice: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub mic: bool,
    pub system_audio: bool,
    pub detection: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Fault {
    pub recoverable: bool,
    pub message: String,
}

/// `CaptureStateUpdate` on the bridge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CaptureState {
    pub state: &'static str,
    pub capturing: bool,
    pub fault: Option<Fault>,
    pub notice: Option<&'static str>,
}

/// `CaptureStarted` on the bridge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started {
    pub session_id: String,
    pub mic: bool,
    pub system_audio: bool,
    pub started_at_ms: i64,
    pub transcribes_at: &'static str,
    pub notice: Option<&'static str>,
}

/// `CaptureSummary` on the bridge.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub session_id: String,
    pub ended_at_ms: i64,
    pub duration_ms: u64,
    pub segments: u64,
    pub frames: u64,
    pub pending: usize,
    pub audio_waiting: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Rejected {
    pub code: String,
    pub message: String,
}

/// `MeetingWriteAck` on the bridge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteAck {
    pub session_id: String,
    pub queued: bool,
    pub note_path: Option<String>,
    pub audio_waiting: usize,
    pub rejected: Option<Rejected>,
}

pub struct Host {
    pub settings: Settings,
    /// `None` where this machine cannot look for meetings.
    pub collectors: Option<Arc<dyn Collectors>>,
    /// Whether this machine can record, and whether it can record its own
    /// sound. `audio::supported()` for the real devices.
    pub audio: (bool, bool),
}

#[derive(Default)]
struct Watching {
    consent: Consent,
    detector: DetectorState,
    latest: Option<DetectionUpdate>,
    /// Dropped to stop the thread that looks.
    watcher: Option<mpsc::Sender<()>>,
    last_summary: Summary,
}

pub struct Service {
    host: Host,
    controller: Arc<Controller>,
    gateway: Arc<dyn Gateway>,
    queue: Arc<dyn MeetingQueue>,
    events: EventSink,
    watching: Mutex<Watching>,
    me: Weak<Self>,
}

/// Who a meeting is with and what it is called.
struct Subject {
    source: MeetingSource,
    title: Option<String>,
    attendees: Vec<Attendee>,
}

impl From<&Meeting> for Subject {
    fn from(meeting: &Meeting) -> Self {
        let kind = match &meeting.conference_url {
            None => "in-person",
            Some(url) => {
                let host = url.host_str().unwrap_or_default();
                // The page's list only holds links to these.
                ["meet", "zoom", "teams", "webex", "facetime"]
                    .into_iter()
                    .find(|kind| host.split('.').any(|part| part == *kind))
                    .unwrap_or("unknown")
            }
        };
        Self {
            source: MeetingSource {
                url: meeting.conference_url.as_ref().map(ToString::to_string),
                calendar_event_id: Some(meeting.id.clone()),
                ..MeetingSource::of(kind)
            },
            title: Some(meeting.title.clone()),
            attendees: meeting
                .attendees
                .iter()
                .map(|person| Attendee {
                    name: person.name.clone(),
                    email: Some(person.email.clone()),
                    via: Some("calendar".into()),
                })
                .collect(),
        }
    }
}

struct Plan {
    channels: Vec<Channel>,
    notice: Option<&'static str>,
}

impl Service {
    pub fn new(host: Host, deps: Deps) -> Arc<Self> {
        let (gateway, queue, events) = (
            deps.gateway.clone(),
            deps.queue.clone(),
            deps.events.clone(),
        );
        let controller = Controller::new(deps);
        Arc::new_cyclic(|me| Self {
            host,
            controller,
            gateway,
            queue,
            events,
            watching: Mutex::default(),
            me: me.clone(),
        })
    }

    /// Call once at launch: file what the last run left open, then watch.
    pub fn launch(&self) -> Option<String> {
        let recovered = self.controller.recover();
        self.catch_up();
        self.settings_changed();
        recovered
    }

    /// Send the audio an earlier moment, or an earlier run, could not.
    pub fn catch_up(&self) {
        self.controller.catch_up();
    }

    pub fn view(&self) -> Option<SessionView> {
        self.controller.view()
    }

    pub(crate) fn recording_queue(
        &self,
        id: &str,
        action: &str,
        chunk: &str,
    ) -> Result<serde_json::Value, String> {
        self.controller.recording_queue(id, action, chunk)
    }

    pub fn recording(&self) -> bool {
        self.controller.recording()
    }

    pub fn latest_detection(&self) -> Option<DetectionUpdate> {
        self.watching.lock().unwrap().latest.clone()
    }

    pub fn capabilities(&self) -> Capabilities {
        let (mic, system_audio) = self.host.audio;
        Capabilities {
            mic,
            system_audio,
            detection: self.host.collectors.is_some(),
        }
    }

    pub fn capture_state(&self) -> CaptureState {
        let Some(view) = self.controller.view() else {
            return CaptureState {
                state: "idle",
                capturing: false,
                fault: None,
                notice: None,
            };
        };
        CaptureState {
            state: match view.state {
                MeetingState::Idle => "idle",
                MeetingState::Recording => "recording",
                MeetingState::Paused => "paused",
                _ => "stopped",
            },
            capturing: view.capturing,
            fault: (view.state == MeetingState::Failed).then(|| Fault {
                recoverable: false,
                message: view.failure.unwrap_or(notices::CAPTURE_FAILED).to_owned(),
            }),
            notice: view.notice,
        }
    }

    // --- Detection -------------------------------------------------------

    /// Start or stop looking, to match the person's switch. Nothing runs while
    /// it is off, not even a timer.
    pub fn settings_changed(&self) {
        let wanted = (self.host.settings)().detection_enabled && self.host.collectors.is_some();
        let mut watching = self.watching.lock().unwrap();
        if !wanted {
            watching.watcher = None;
            watching.detector = DetectorState::default();
            watching.latest = None;
        } else if watching.watcher.is_none() {
            let (stop, stopped) = mpsc::channel();
            let me = self.me.clone();
            let spawned = thread::Builder::new()
                .name("meeting-watch".into())
                .spawn(move || {
                    let poll = Duration::from_millis(POLL_MS);
                    while stopped.recv_timeout(poll) == Err(mpsc::RecvTimeoutError::Timeout) {
                        let Some(service) = me.upgrade() else { return };
                        service.look();
                    }
                });
            match spawned {
                Ok(_) => watching.watcher = Some(stop),
                Err(error) => log::error!("detection_not_started {error}"),
            }
        }
    }

    /// Look once, and ask if a meeting has started.
    pub fn look(&self) {
        let Some(collectors) = &self.host.collectors else {
            return;
        };
        let settings = (self.host.settings)();
        if !settings.detection_enabled {
            return;
        }
        let (signals, degraded, degraded_notice) = collect(&**collectors, now_ms());
        // Before any rule sees it, so a blocked app is not even evidence.
        let signals = redact_blocked(signals, &settings.blocklist);
        let result = detect(&signals);
        let (update, action) = {
            let mut watching = self.watching.lock().unwrap();
            // Turned off while the slow part ran.
            if !(self.host.settings)().detection_enabled {
                return;
            }
            let was_active = watching.detector.active;
            watching.detector = next_state(&watching.detector, &result, &signals.now);
            let update = DetectionUpdate {
                result,
                state: watching.detector.clone(),
                degraded,
                degraded_notice,
            };
            watching.latest = Some(update.clone());
            let action = if was_active && !update.state.active {
                watching.consent = None;
                ConsentAction::Hold("cleared")
            } else {
                decide(
                    &update.state,
                    &watching.consent,
                    &settings,
                    self.controller.recording(),
                )
            };
            if let ConsentAction::Ask(episode) = &action {
                watching.consent = Some((episode.clone(), Decision::Asking));
            }
            (update, action)
        };
        let title = update.result.suggested_title.clone();
        (self.events)(Event::Detection(Box::new(update)));
        match action {
            ConsentAction::Ask(episode) => (self.events)(Event::Ask { episode, title }),
            ConsentAction::Start(episode) => self.begin_detected(episode),
            ConsentAction::Hold(_) => {}
        }
    }

    fn answer(&self, episode: &str, decision: Decision) {
        self.watching.lock().unwrap().consent = Some((episode.to_owned(), decision));
    }

    /// The person said yes to the meeting that was noticed. A yes to one that
    /// is already over starts nothing.
    pub fn accept(&self, episode: &str) {
        let current = episode_key(&self.watching.lock().unwrap().detector);
        if current.as_deref() == Some(episode) && self.allowed().is_ok() && !self.recording() {
            self.answer(episode, Decision::Granted);
            self.begin_detected(episode.to_owned());
        }
    }

    pub fn decline(&self, episode: &str) {
        self.answer(episode, Decision::Declined);
    }

    fn begin_detected(&self, episode: String) {
        let Some(subject) = self.noticed() else {
            return;
        };
        if let Err(why) = self.begin_here(episode.clone(), subject) {
            // Or every look for the rest of the call would try and explain again.
            self.answer(&episode, Decision::Declined);
            (self.events)(Event::Explain(why));
        }
    }

    /// The meeting in front of the person, as detection sees it.
    fn noticed(&self) -> Option<Subject> {
        let latest = self
            .latest_detection()
            .filter(|latest| latest.state.active)?;
        Some(Subject {
            source: latest.state.source.unwrap_or(latest.result.source),
            title: latest.result.suggested_title,
            attendees: latest.result.suggested_attendees,
        })
    }

    // --- Starting --------------------------------------------------------

    fn plan(&self, local: bool) -> Plan {
        if !local && !self.gateway.connected() {
            return Plan {
                channels: vec![],
                notice: Some(notices::NOT_CONNECTED),
            };
        }
        if !local && (self.host.settings)().transcription != "cloud" {
            return Plan {
                channels: vec![],
                notice: Some(notices::ON_DEVICE_UNAVAILABLE),
            };
        }
        // Whether a tap was refused last time is never remembered: the person
        // may have allowed it since.
        match self.host.audio {
            (false, _) => Plan {
                channels: vec![],
                notice: Some(notices::CAPTURE_FAILED),
            },
            (true, false) => Plan {
                channels: vec![Channel::Mic],
                notice: Some(notices::MIC_ONLY),
            },
            (true, true) => Plan {
                channels: vec![Channel::Mic, Channel::System],
                notice: None,
            },
        }
    }

    /// May this machine record what is in front of the person at all?
    fn allowed(&self) -> Result<(), &'static str> {
        let settings = (self.host.settings)();
        if !settings.capture_enabled {
            return Err(notices::CAPTURE_DISABLED);
        }
        self.check_blocklist()
    }

    fn check_blocklist(&self) -> Result<(), &'static str> {
        let settings = (self.host.settings)();
        let watching = self.watching.lock().unwrap();
        let blocked = watching
            .detector
            .source
            .as_ref()
            .is_some_and(|source| is_blocked_source(source, &settings.blocklist));
        if blocked {
            Err(notices::BLOCKED)
        } else {
            Ok(())
        }
    }

    fn begin(
        &self,
        episode: String,
        session_from_page: Option<String>,
        subject: Subject,
        plan: Plan,
        local: bool,
    ) -> Result<Vec<Channel>, BeginError> {
        self.controller.begin(Begin {
            local,
            queue_writes: session_from_page.is_none(),
            id: session_from_page,
            title: subject.title.unwrap_or_else(|| "Untitled meeting".into()),
            source: subject.source,
            attendees: subject.attendees,
            episode: Some(episode),
            channels: plan.channels,
            notice: plan.notice,
        })
    }

    /// The sentence for a start that did not happen. The driver's own words go
    /// to the log.
    fn why(error: BeginError) -> &'static str {
        match error {
            BeginError::MicrophoneRefused => notices::MICROPHONE_PERMISSION,
            BeginError::AlreadyRecording => notices::ALREADY_RECORDING,
            BeginError::NotConsented => notices::CAPTURE_FAILED,
            BeginError::Input(error) => {
                log::error!("[capture] could not open an input: {error}");
                notices::CAPTURE_FAILED
            }
        }
    }

    /// Start a meeting this app files itself.
    fn begin_here(&self, episode: String, subject: Subject) -> Result<(), &'static str> {
        let local =
            context_recordings::local::available() && context_recordings::local::authorize();
        let plan = self.plan(local);
        if plan.channels.is_empty() {
            return Err(plan.notice.unwrap_or(notices::NOTHING_TO_OPEN));
        }
        let started = self.begin(episode, None, subject, plan, local);
        (self.events)(Event::Changed);
        started.map(drop).map_err(Self::why)
    }

    /// "Record a meeting" in the tray, or "Join and take notes" on a nudge.
    /// With no calendar meeting, one that detection has noticed gives its name.
    pub fn record_now(&self, meeting: Option<&Meeting>) -> Result<(), &'static str> {
        if self.recording() {
            return Ok(());
        }
        self.allowed()?;
        let episode = format!("manual:{}", now_ms());
        self.answer(&episode, Decision::Granted);
        let subject = meeting
            .map(Subject::from)
            .or_else(|| self.noticed())
            .unwrap_or_else(|| Subject {
                source: MeetingSource::of("unknown"),
                title: None,
                attendees: vec![],
            });
        self.begin_here(episode, subject)
    }

    /// The page's Record button. The page files this meeting's writes itself.
    pub fn start_from_console(
        &self,
        session_id: &str,
        mic: bool,
        system_audio: bool,
    ) -> Result<Started, &'static str> {
        self.start_with_engine(session_id, mic, system_audio, false, false)
    }

    pub(crate) fn start_with_engine(
        &self,
        session_id: &str,
        mic: bool,
        system_audio: bool,
        local: bool,
        receipts: bool,
    ) -> Result<Started, &'static str> {
        if self.recording() {
            return Err(notices::ALREADY_RECORDING);
        }
        if !(is_meeting_id(session_id)
            || local && context_desktop_bridge::types::is_recording_id(session_id))
        {
            return Err(notices::NOT_TAKEN);
        }
        // An explicit Record in the page can run entirely on this Mac.
        // Machine approval still gates cloud and automatic/tray recording.
        if local {
            self.check_blocklist()?;
        } else {
            self.allowed()?;
        }
        if local && !context_recordings::local::authorize() {
            return Err(
                "Allow Speech Recognition for Context in System Settings, then press Record again.",
            );
        }
        let mut plan = self.plan(local);
        plan.channels.retain(|channel| match channel {
            Channel::Mic => mic,
            Channel::System => system_audio,
        });
        if plan.channels.is_empty() {
            return Err(plan.notice.unwrap_or(notices::NOTHING_TO_OPEN));
        }
        if !system_audio {
            plan.notice = None;
        }
        let episode = format!("console:{}", now_ms());
        self.answer(&episode, Decision::Granted);
        let subject = Subject {
            source: MeetingSource::of("unknown"),
            title: None,
            attendees: vec![],
        };
        let opened = self
            .begin(episode, Some(session_id.to_owned()), subject, plan, local)
            .map_err(Self::why)?;
        if local && receipts {
            self.controller.expect_receipts(session_id);
        }
        let view = self.controller.view();
        Ok(Started {
            session_id: session_id.to_owned(),
            mic: opened.contains(&Channel::Mic),
            system_audio: opened.contains(&Channel::System),
            started_at_ms: view.as_ref().map_or_else(now_ms, |view| view.started_at_ms),
            transcribes_at: if local { "device" } else { "cloud" },
            notice: view.and_then(|view| view.notice),
        })
    }

    // --- While it runs ---------------------------------------------------

    pub fn pause(&self) {
        self.controller.pause();
    }

    pub fn resume(&self) {
        self.controller.resume();
    }

    /// One write from the page. On disk before this answers; a finalize also
    /// waits for the gateway, because its answer is where the note landed. One
    /// whose audio is still here waits for that instead.
    pub fn write_from_console(
        &self,
        session_id: &str,
        kind: WriteKind,
        body: Value,
        context: Option<&str>,
    ) -> Result<WriteAck, String> {
        self.controller.address(session_id, context);
        let audio_waiting = self.controller.audio_waiting(session_id);
        if kind == WriteKind::Finalize && self.controller.hold_ending(session_id, &body, context) {
            return Ok(WriteAck {
                session_id: session_id.to_owned(),
                queued: true,
                note_path: None,
                // At least one, or the page would take the meeting back.
                audio_waiting: audio_waiting.max(1),
                rejected: None,
            });
        }
        let owner = self.controller.owner_of(session_id, kind, &body);
        self.queue
            .queue(session_id, kind, body, context, owner.as_ref())?;
        match kind {
            WriteKind::Finalize => self.queue.drain(),
            WriteKind::Session => self.queue.request_drain(),
            WriteKind::Segments | WriteKind::Notes => {}
        }
        let standing = self.queue.standing(session_id);
        let rejected = standing.parked.map(|(code, message)| Rejected {
            code,
            message: if message.is_empty() {
                notices::NOT_TAKEN.to_owned()
            } else {
                message
            },
        });
        Ok(WriteAck {
            session_id: session_id.to_owned(),
            queued: rejected.is_none() && standing.waiting > 0,
            note_path: if rejected.is_none() {
                standing.note_path
            } else {
                None
            },
            audio_waiting,
            rejected,
        })
    }

    // --- Ending ----------------------------------------------------------

    /// End the meeting and send what can be sent. A meeting that already ended
    /// is only cleared away.
    pub fn end_meeting(&self) -> Option<SessionView> {
        self.finish().0
    }

    /// Also answers how many pieces of audio were waiting while the page could
    /// still hear. The words of those may reach the note and never the page.
    fn finish(&self) -> (Option<SessionView>, usize) {
        let finished = self.controller.end();
        let audio_waiting = self
            .controller
            .view()
            .map_or(0, |view| self.controller.audio_waiting(&view.id));
        (self.events)(Event::Changed);
        if finished.is_some() {
            self.queue.drain();
            // The call is often still open. Having ended the recording, the
            // person is not asked about the same call again.
            let mut watching = self.watching.lock().unwrap();
            watching.consent =
                episode_key(&watching.detector).map(|episode| (episode, Decision::Declined));
        }
        self.controller.clear();
        (finished, audio_waiting)
    }

    /// The page's Stop. Pressed twice, or after the microphone died, it
    /// answers with the last meeting's numbers.
    pub fn stop_from_console(&self) -> Summary {
        let last = self.controller.view();
        let (finished, audio_waiting) = self.finish();
        let Some(finished) = finished.or(last) else {
            return self.watching.lock().unwrap().last_summary.clone();
        };
        let summary = Summary {
            pending: self.queue.standing(&finished.id).waiting,
            session_id: finished.id,
            ended_at_ms: finished.ended_at_ms.unwrap_or_else(now_ms),
            duration_ms: finished.recorded_ms,
            segments: finished.segments,
            frames: finished.frames,
            audio_waiting,
        };
        self.watching.lock().unwrap().last_summary = summary.clone();
        summary
    }
}
