//! One meeting, from yes to a note.
//!
//! A port of `core/recording/controller.ts`. This is the only thing that opens
//! a microphone. It refuses without a consent episode, asks for the microphone
//! at that moment, and says `recording` only once the input is open.

use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use context_connection::Owner;
use serde::Serialize;
use serde_json::{json, Value};

use crate::gateway::{Gateway, Http, MeetingQueue, WriteKind};
use crate::journal::{Journal, OpenMeeting};
use crate::notices;
use crate::protocol::{
    iso, now_ms, parse_iso, Attendee, Channel, MeetingDevice, MeetingSource, MeetingState,
    PROTOCOL_VERSION,
};
use crate::spool::{AudioKey, Spool};
use crate::transcribe::{Courier, Heard, Patience};
use crate::{Event, EventSink};
use context_recordings::audio::{Recorder, RecorderEvent, Timing};
use context_recordings::permissions::{ensure_microphone, Permissions};

pub struct Deps {
    pub backend: Arc<dyn context_recordings::audio::AudioBackend>,
    pub permissions: Arc<dyn Permissions>,
    pub gateway: Arc<dyn Gateway>,
    pub http: Arc<dyn Http>,
    pub queue: Arc<dyn MeetingQueue>,
    pub device: MeetingDevice,
    /// Seals the audio that waits on this computer.
    pub audio_key: AudioKey,
    /// Where the open meeting's file and its waiting audio live. The app's own
    /// data folder.
    pub data_dir: std::path::PathBuf,
    pub events: EventSink,
    pub timing: Timing,
    pub patience: Patience,
}

/// What a tray or a page may show. Counts, never the transcript.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub id: String,
    pub title: String,
    pub state: MeetingState,
    pub started_at_ms: i64,
    pub ended_at_ms: Option<i64>,
    pub recorded_ms: u64,
    pub capturing: bool,
    pub frames: u64,
    pub segments: u64,
    pub notice: Option<&'static str>,
    pub failure: Option<&'static str>,
}

pub struct Begin {
    pub local: bool,
    /// Set when the page already minted one.
    pub id: Option<String>,
    pub title: String,
    pub source: MeetingSource,
    pub attendees: Vec<Attendee>,
    /// The episode the person said yes to. Without one, nothing starts.
    pub episode: Option<String>,
    /// Never empty: a meeting with nothing to record is not started here.
    pub channels: Vec<Channel>,
    pub notice: Option<&'static str>,
    /// False when the page started it: then the page files every write, and a
    /// second writer here would finalize before the person's notes arrived.
    pub queue_writes: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BeginError {
    NotConnected,
    NotConsented,
    AlreadyRecording,
    MicrophoneRefused,
    JournalUnavailable,
    /// The input would not open. The text is for a log, not a screen.
    Input(String),
}

struct Live {
    meeting: OpenMeeting,
    state: MeetingState,
    started_ms: i64,
    /// When the recording stopped, whatever was still being sent then.
    ended_ms: Option<i64>,
    /// Time recorded before the stretch now open.
    banked: Duration,
    running_since: Option<Instant>,
    /// The recorder's own count, once it has closed.
    counted: Option<u64>,
    frames: u64,
    queues: bool,
    notice: Option<&'static str>,
    failure: Option<&'static str>,
}

impl Live {
    fn recorded_ms(&self) -> u64 {
        if let Some(counted) = self.counted {
            return counted;
        }
        let time = match self.running_since {
            Some(since) => self.banked + since.elapsed(),
            None => self.banked,
        };
        time.as_millis() as u64
    }

    fn stop_clock(&mut self) {
        if let Some(since) = self.running_since.take() {
            self.banked += since.elapsed();
        }
    }

    fn session_body(&self, device: &MeetingDevice) -> Value {
        session_body(&self.meeting, self.state, None, self.recorded_ms(), device)
    }
}

fn session_body(
    meeting: &OpenMeeting,
    state: MeetingState,
    ended_at: Option<&str>,
    recorded_ms: u64,
    device: &MeetingDevice,
) -> Value {
    json!({
        "id": meeting.id,
        "version": PROTOCOL_VERSION,
        "title": meeting.title,
        "state": state,
        "startedAt": meeting.started_at,
        "endedAt": ended_at,
        "recordedMs": recorded_ms,
        "source": meeting.source,
        "attendees": meeting.attendees,
        "device": device,
        // Without it the note says `transcription: none` over a transcript a
        // cloud service made.
        "transcription": if meeting.local { "on-device" } else { "cloud" },
    })
}

pub struct Controller {
    deps: Deps,
    recorder: Recorder,
    courier: Courier,
    journal: Mutex<Journal>,
    /// Held across a whole begin, pause or end, so two of them never overlap.
    step: Mutex<()>,
    live: Mutex<Option<Live>>,
    me: Weak<Self>,
}

impl Controller {
    pub fn new(deps: Deps) -> Arc<Self> {
        let journal = Journal::open(&deps.data_dir);
        let spool = Spool::new(
            &deps.data_dir.join("meeting-audio"),
            journal.ours(),
            deps.audio_key.clone(),
        );
        Arc::new_cyclic(|me: &Weak<Self>| Self {
            recorder: Recorder::new(deps.backend.clone(), deps.timing),
            courier: Courier::new(
                deps.http.clone(),
                deps.gateway.clone(),
                deps.queue.clone(),
                spool,
                deps.patience,
                {
                    let me = me.clone();
                    Arc::new(move |session, heard| {
                        if let Some(me) = me.upgrade() {
                            me.heard(session, heard);
                        }
                    })
                },
            ),
            journal: Mutex::new(journal),
            step: Mutex::new(()),
            live: Mutex::new(None),
            me: me.clone(),
            deps,
        })
    }

    pub fn view(&self) -> Option<SessionView> {
        let live = self.live.lock().unwrap();
        let live = live.as_ref()?;
        Some(SessionView {
            id: live.meeting.id.clone(),
            title: live.meeting.title.clone(),
            state: live.state,
            started_at_ms: live.started_ms,
            ended_at_ms: live.ended_ms,
            recorded_ms: live.recorded_ms(),
            capturing: self.recorder.capturing(),
            frames: live.frames,
            segments: live.meeting.segment_count,
            notice: live.notice,
            failure: live.failure,
        })
    }

    pub(crate) fn expect_receipts(&self, id: &str) {
        self.courier.expect_receipts(id);
    }

    pub fn recording_queue(
        &self,
        id: &str,
        action: &str,
        chunk: &str,
    ) -> Result<serde_json::Value, String> {
        if action == "preview" {
            let allowed = match (self.courier.owner_of(id), self.deps.gateway.owner()) {
                (Some(Some(expected)), Some(current)) => expected.is(&current),
                (Some(None), None) => true,
                _ => false,
            };
            if allowed
                && self.state() == Some(MeetingState::Recording)
                && self.view().is_some_and(|v| v.id == id)
            {
                return self.courier.read_preview(id);
            }
            return Err("Recording unavailable.".into());
        }
        if action == "discard" && context_desktop_bridge::types::is_recording_id(id) {
            let _step = self.step.lock().unwrap();
            if self.recording() && self.view().is_some_and(|view| view.id == id) {
                let owner = self.courier.owner_of(id);
                let allowed = match (owner, self.deps.gateway.owner()) {
                    (Some(Some(expected)), Some(current)) => expected.is(&current),
                    (Some(None), None) => true,
                    _ => false,
                };
                if !allowed {
                    return Err("Recording unavailable.".into());
                }
                self.close(MeetingState::Finalizing, None);
                self.change(|live| live.state = MeetingState::Complete);
            }
            return self.courier.recording_queue(id, action, chunk);
        }
        self.courier.recording_queue(id, action, chunk)
    }

    pub fn recording(&self) -> bool {
        self.state()
            .is_some_and(|state| matches!(state, MeetingState::Recording | MeetingState::Paused))
    }

    fn state(&self) -> Option<MeetingState> {
        self.live.lock().unwrap().as_ref().map(|live| live.state)
    }

    fn emit(&self, event: Event) {
        (self.deps.events)(event);
    }

    fn change(&self, edit: impl FnOnce(&mut Live)) {
        if let Some(live) = self.live.lock().unwrap().as_mut() {
            edit(live);
        }
        self.emit(Event::Changed);
    }

    /// Put a write in the outbox, unless the page files this meeting itself.
    fn file(&self, kind: WriteKind, body: Value) -> bool {
        let Some((meeting, queues)) = self
            .live
            .lock()
            .unwrap()
            .as_ref()
            .map(|live| (live.meeting.clone(), live.queues))
        else {
            return false;
        };
        !queues || self.queue(&meeting, kind, body)
    }

    fn queue(&self, meeting: &OpenMeeting, kind: WriteKind, body: Value) -> bool {
        let (id, owner) = (&meeting.id, meeting.owner.as_ref());
        match self.deps.queue.queue(id, kind, body, None, owner) {
            Ok(()) => true,
            Err(error) => {
                log::error!("meeting_write_not_queued session={id} kind={kind:?} {error}");
                false
            }
        }
    }

    /// Refresh the file a crash would leave behind.
    fn note_progress(&self) {
        // The disk is slow and the menu bar reads `live`, so it is not held
        // for the write. The journal's own lock keeps the writes in order.
        let journal = self.journal.lock().unwrap();
        let meeting = {
            let mut live = self.live.lock().unwrap();
            let Some(live) = live.as_mut().filter(|live| live.queues) else {
                return;
            };
            live.meeting.recorded_ms = live.recorded_ms();
            live.meeting.last_seen_at = iso(live.ended_ms.unwrap_or_else(now_ms));
            let owner = live.meeting.owner.as_ref();
            if let Some(owner) = owner.and_then(|o| o.learned(&self.deps.gateway.owner()?)) {
                live.meeting.owner = Some(owner);
            }
            live.meeting.clone()
        };
        journal.write(&meeting);
    }

    /// Start a meeting. Blocks while macOS asks about the microphone, so never
    /// call it on the main thread. Answers the channels that really opened.
    pub fn begin(&self, input: Begin) -> Result<Vec<Channel>, BeginError> {
        if input.episode.is_none() {
            return Err(BeginError::NotConsented);
        }
        let _step = self.step.lock().unwrap();
        if self.recording() {
            return Err(BeginError::AlreadyRecording);
        }
        // The tray has one recovery journal. Only a successful ending or
        // recovery on launch clears it. Page recordings have their own store.
        if input.queue_writes && !self.journal.lock().unwrap().vacant(input.local) {
            return Err(BeginError::JournalUnavailable);
        }
        // Only when a microphone is about to open: macOS remembers a refusal,
        // and asks once.
        if input.channels.contains(&Channel::Mic) && !ensure_microphone(&*self.deps.permissions) {
            return Err(BeginError::MicrophoneRefused);
        }

        let id = input.id.unwrap_or_else(crate::protocol::new_meeting_id);
        let started_ms = now_ms();
        let started_at = iso(started_ms);
        // The person this meeting belongs to, whoever is connected when it is sent.
        let owner = self.deps.gateway.owner();
        if input.queue_writes && owner.is_none() {
            return Err(BeginError::NotConnected);
        }
        if !self
            .courier
            .open_with_engine(&id, !input.queue_writes, owner.clone(), input.local)
        {
            return Err(BeginError::Input(
                "Recording storage unavailable or in use".into(),
            ));
        }
        if !context_desktop_bridge::types::is_recording_id(&id) {
            if let Err(error) = self.deps.queue.belongs(&id, owner.as_ref()) {
                log::error!("meeting_owner_not_kept session={id} {error}");
            }
        }
        *self.live.lock().unwrap() = Some(Live {
            meeting: OpenMeeting {
                local: input.local,
                id: id.clone(),
                title: input.title,
                started_at: started_at.clone(),
                source: input.source,
                attendees: input.attendees,
                recorded_ms: 0,
                segment_count: 0,
                last_seen_at: started_at,
                owner,
            },
            state: MeetingState::Idle,
            started_ms,
            ended_ms: None,
            banked: Duration::ZERO,
            running_since: None,
            counted: None,
            frames: 0,
            queues: input.queue_writes,
            notice: input.notice,
            failure: None,
        });

        let (me, session) = (self.me.clone(), id.clone());
        let sink = Arc::new(move |event| {
            if let Some(me) = me.upgrade() {
                me.recorded(&session, event);
            }
        });
        let opened = self
            .recorder
            .start_with_engine(&input.channels, sink, input.local)
            .map_err(|error| {
                self.courier.finish(&id);
                self.change(|live| {
                    live.state = MeetingState::Failed;
                    live.failure = Some(notices::CAPTURE_FAILED);
                });
                BeginError::Input(error)
            })?;
        let degraded =
            input.channels.contains(&Channel::System) && !opened.contains(&Channel::System);
        self.change(|live| {
            live.state = MeetingState::Recording;
            live.running_since = Some(Instant::now());
            if degraded {
                live.notice = Some(notices::MIC_ONLY);
            }
        });
        self.note_progress();
        // The row goes first and goes now: the first piece of audio is refused
        // by a gateway that has not heard of the meeting.
        self.file_session();
        if input.queue_writes {
            self.deps.queue.request_drain();
        }
        Ok(opened)
    }

    fn file_session(&self) {
        let body = self
            .live
            .lock()
            .unwrap()
            .as_ref()
            .map(|live| live.session_body(&self.deps.device));
        if let Some(body) = body {
            self.file(WriteKind::Session, body);
        }
    }

    fn recorded(&self, session: &str, event: RecorderEvent) {
        match event {
            RecorderEvent::Checkpoint(frame) => self.courier.checkpoint(session, frame),
            RecorderEvent::Frame(frame) => {
                {
                    let mut live = self.live.lock().unwrap();
                    let Some(live) = live.as_mut().filter(|live| live.meeting.id == session) else {
                        return;
                    };
                    live.frames += 1;
                }
                self.courier.push(session, frame);
                self.note_progress();
                self.emit(Event::Changed);
            }
            RecorderEvent::Level(level) => self.emit(Event::Level(level)),
            RecorderEvent::SystemLost => self.change(|live| live.notice = Some(notices::MIC_ONLY)),
            RecorderEvent::SystemSilent => {
                self.change(|live| live.notice = Some(notices::SYSTEM_SILENT))
            }
            RecorderEvent::SystemHeard => self.change(|live| {
                if live.notice == Some(notices::SYSTEM_SILENT) {
                    live.notice = None;
                }
            }),
            RecorderEvent::Died(why) => {
                log::error!("[capture] the microphone stopped: {why}");
                // Not on this thread: failing stops the recorder, and this is
                // the recorder.
                if let Some(me) = self.me.upgrade() {
                    let session = session.to_owned();
                    std::thread::spawn(move || me.died(&session));
                }
            }
        }
    }

    /// Words may be for a meeting that ended long ago. Those are in the outbox
    /// already, and nobody is watching for them.
    fn heard(&self, session: &str, heard: Heard) {
        let segments = {
            let mut live = self.live.lock().unwrap();
            let Some(live) = live.as_mut().filter(|live| live.meeting.id == session) else {
                return;
            };
            match heard {
                Heard::Notice(notice) => live.notice = Some(notice),
                Heard::CaughtUp if live.notice == Some(notices::AUDIO_KEPT) => live.notice = None,
                Heard::CaughtUp => return,
                Heard::Segments(_) if live.notice == Some(notices::TRANSCRIPTION_REFUSED) => {
                    live.notice = None;
                }
                Heard::Segments(_) => {}
            }
            match heard {
                Heard::Segments(segments) => {
                    live.meeting.segment_count += segments.len() as u64;
                    segments
                }
                _ => vec![],
            }
        };
        if !segments.is_empty() {
            self.note_progress();
        }
        for segment in segments {
            self.emit(Event::Segment(segment));
        }
        self.emit(Event::Changed);
    }

    pub fn pause(&self) {
        let _step = self.step.lock().unwrap();
        if self.state() != Some(MeetingState::Recording) {
            return;
        }
        self.recorder.pause();
        self.change(|live| {
            live.stop_clock();
            live.state = MeetingState::Paused;
        });
        self.note_progress();
    }

    pub fn resume(&self) {
        let _step = self.step.lock().unwrap();
        if self.state() != Some(MeetingState::Paused) {
            return;
        }
        self.recorder.resume();
        self.change(|live| {
            live.running_since = Some(Instant::now());
            live.state = MeetingState::Recording;
        });
    }

    /// Close the microphone, wait for the last words, and ask for the note.
    pub fn end(&self) -> Option<SessionView> {
        let _step = self.step.lock().unwrap();
        if !self.recording() {
            return None;
        }
        self.close(MeetingState::Finalizing, None);
        self.change(|live| live.state = MeetingState::Complete);
        self.view()
    }

    /// The microphone is gone. What was heard is filed at once rather than left
    /// behind a Retry nobody knew to press.
    fn died(&self, session: &str) {
        let _step = self.step.lock().unwrap();
        let current = self
            .live
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|live| live.meeting.id == session);
        if current && self.recording() {
            self.close(MeetingState::Failed, Some(notices::MICROPHONE_LOST));
        }
    }

    fn close(&self, state: MeetingState, failure: Option<&'static str>) {
        let session = {
            let live = self.live.lock().unwrap();
            live.as_ref().map(|live| live.meeting.id.clone())
        };
        self.change(|live| {
            live.stop_clock();
            live.ended_ms = Some(now_ms());
            live.state = state;
            live.failure = failure;
        });
        // Hands over the last piece on its way out.
        let summary = self.recorder.stop();
        self.change(|live| {
            live.counted = Some(summary.recorded_ms);
            live.frames = summary.frames;
        });
        if let Some(session) = session {
            self.courier.finish(&session);
        }
        self.note_progress();
        let meeting = {
            let mut live = self.live.lock().unwrap();
            let Some(live) = live.as_mut() else { return };
            if !live.queues {
                return;
            }
            live.meeting.clone()
        };
        if self.file_ending(&meeting) {
            // An offline segment can arrive after the microphone has closed.
            // Stop refreshing the journal under the same lock as note_progress.
            let journal = self.journal.lock().unwrap();
            if let Some(live) = self.live.lock().unwrap().as_mut() {
                live.queues = false;
            }
            journal.clear(meeting.local);
        }
    }

    /// The last session row and the one finalize, which waits for the meeting's
    /// audio if some is still on this computer.
    fn file_ending(&self, meeting: &OpenMeeting) -> bool {
        let ended_at = &meeting.last_seen_at;
        let session = session_body(
            meeting,
            MeetingState::Finalizing,
            Some(ended_at),
            meeting.recorded_ms,
            &self.deps.device,
        );
        // No `notes`: sending an empty one would erase what the person typed on
        // the page.
        let finalize = json!({
            "sessionId": meeting.id,
            "endedAt": ended_at,
            "recordedMs": meeting.recorded_ms,
            "segmentCount": meeting.segment_count,
        });
        let filed = self.queue(meeting, WriteKind::Session, session)
            && match self.courier.hold(&meeting.id, &finalize, None) {
                Ok(true) => true,
                Ok(false) => self.queue(meeting, WriteKind::Finalize, finalize),
                Err(_) => false, // Keep the journal if even the hold could not be saved.
            };
        self.deps.queue.request_drain();
        filed
    }

    /// File the meeting a previous run was recording when it stopped. Call once
    /// at launch. Answers its id. A meeting the page started is the page's own
    /// to recover, and leaves nothing here.
    pub fn recover(&self) -> Option<String> {
        let _step = self.step.lock().unwrap();
        if self.recording() {
            return None;
        }
        let mut recovered = None;
        for local in [true, false] {
            let meeting = self.journal.lock().unwrap().left_behind(local);
            if let Some(meeting) = meeting {
                if self.file_ending(&meeting) {
                    self.journal.lock().unwrap().clear(local);
                }
                recovered.get_or_insert(meeting.id);
            }
        }
        recovered
    }

    /// Send the audio that is waiting, soon.
    pub fn catch_up(&self) {
        self.courier.catch_up();
    }

    /// How many pieces of a meeting's audio are still here to be sent.
    pub fn audio_waiting(&self, session: &str) -> usize {
        self.courier.waiting(session)
    }

    /// Whose meeting this is, for a write to it: who it was recorded by. The
    /// queue goes by its own answer first, if it has one.
    ///
    /// One neither has heard of was typed and not recorded, and begins with its
    /// row. The page sends the row again when a meeting ends, so it only counts
    /// for a meeting that started since owners are kept. Anything else is the
    /// rest of an earlier one, and nobody can say whose that is.
    pub fn owner_of(&self, session: &str, kind: WriteKind, body: &Value) -> Option<Owner> {
        let began = || parse_iso(body["startedAt"].as_str()?);
        let is_new = || began().is_some_and(|at| self.deps.queue.would_know(at));
        let begins = || (kind == WriteKind::Session && is_new()).then(|| self.deps.gateway.owner());
        let known = self.courier.owner_of(session);
        known.or_else(begins).flatten()
    }

    /// The page is filing a meeting in this workspace.
    pub fn address(&self, session: &str, context: Option<&str>) {
        self.courier.address(session, context);
    }

    /// The page's own finalize. True when it waits here for the audio.
    pub fn hold_ending(
        &self,
        session: &str,
        finalize: &Value,
        context: Option<&str>,
    ) -> Result<bool, String> {
        self.courier.hold(session, finalize, context)
    }

    /// Forget the finished meeting, so the next one can be noticed.
    pub fn clear(&self) {
        let _step = self.step.lock().unwrap();
        if !self.recording() {
            *self.live.lock().unwrap() = None;
            self.emit(Event::Changed);
        }
    }
}
