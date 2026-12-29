//! Pieces of audio out, words back.
//!
//! A port of `core/capture/gatewayTranscriber.ts` and `main/transcribe.ts`,
//! with the phone's rule for a connection that is not there: a piece is
//! written down before it is sent ([`crate::spool`]), and one that cannot be
//! sent now is sent later. The meeting's note waits for it, because the
//! gateway takes no more words once the note is written.

use std::collections::{HashMap, HashSet};
use std::io;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::Instant;

use context_connection::Owner;
use serde_json::{json, Value};

use crate::audio::AudioFrame;
use crate::evidence::evidence_line;
use crate::gateway::{Gateway, Http, MeetingQueue, WriteKind};
use crate::notices;
use crate::protocol::{segment_id, Channel, TranscriptSegment, MAX_INFLIGHT_CHUNKS};
pub use crate::refusal::Patience;
use crate::refusal::Refusal;
use crate::request::{id_of, transcribe};
use crate::spool::{About, Piece, Spool};

#[derive(Debug, Clone, PartialEq)]
pub enum Heard {
    Segments(Vec<TranscriptSegment>),
    Notice(&'static str),
    /// Nothing of this meeting is waiting any more.
    CaughtUp,
}

/// Told which meeting, and what.
pub type HeardSink = Arc<dyn Fn(&str, Heard) + Send + Sync>;

/// How often a piece may fail while others get through before it is set aside.
const MAX_FAILURES: u32 = 3;

/// A piece the gateway got nowhere with.
#[derive(Default)]
struct Failing {
    /// Times it failed and another piece then got through.
    alone: u32,
    /// It has failed since anything last got through.
    again: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Closed {
    NoTranscription,
    /// The gateway does not know the meeting and has had its time to learn.
    Unknown,
}

#[derive(Default)]
struct Meeting {
    /// Being recorded now.
    open: bool,
    checkpoint_failed: Option<Instant>,
    about: About,
    sent: HashMap<Channel, u64>,
    closed: Option<Closed>,
    not_yet_since: Option<Instant>,
    /// Since when every answer has been that it does not transcribe.
    refused_since: Option<Instant>,
}

#[derive(Default)]
struct State {
    meetings: HashMap<String, Meeting>,
    /// On their way out, by chunk id.
    out: HashSet<String>,
    failing: HashMap<String, Failing>,
}

enum Wake {
    Now,
    /// Something is waiting. Try when the next turn comes round.
    InTurn,
}

struct Shared {
    http: Arc<dyn Http>,
    gateway: Arc<dyn Gateway>,
    queue: Arc<dyn MeetingQueue>,
    sink: HeardSink,
    patience: Patience,
    spool: Spool,
    state: Mutex<State>,
    landed: Condvar,
    /// Held while an ending is put aside or let go, so none falls between.
    endings: Mutex<()>,
    /// Meetings whose audio is not this connection's to send, when last counted.
    held: AtomicUsize,
}

/// Every piece of every meeting on its way out.
pub struct Courier {
    shared: Arc<Shared>,
    /// Dropped to stop the thread that sends what is waiting.
    wake: mpsc::Sender<Wake>,
}

impl Courier {
    pub fn new(
        http: Arc<dyn Http>,
        gateway: Arc<dyn Gateway>,
        queue: Arc<dyn MeetingQueue>,
        spool: Spool,
        patience: Patience,
        sink: HeardSink,
    ) -> Self {
        // Before the retry thread or any recorder can see this directory.
        spool.recover_tails();
        let shared = Arc::new(Shared {
            http,
            gateway,
            queue,
            sink,
            patience,
            spool,
            state: Mutex::default(),
            landed: Condvar::new(),
            endings: Mutex::new(()),
            held: AtomicUsize::new(0),
        });
        let turns = patience.not_yet / 2;
        let (wake, woken) = mpsc::channel();
        let sender = Arc::downgrade(&shared);
        let spawned = std::thread::Builder::new()
            .name("meeting-audio-later".into())
            .spawn(move || {
                let mut turn: Option<Instant> = None;
                loop {
                    let asked = match turn {
                        None => woken
                            .recv()
                            .map_err(|_| mpsc::RecvTimeoutError::Disconnected),
                        Some(at) => {
                            woken.recv_timeout(at.saturating_duration_since(Instant::now()))
                        }
                    };
                    match asked {
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                        Ok(Wake::InTurn) => {
                            turn.get_or_insert_with(|| Instant::now() + turns);
                        }
                        Ok(Wake::Now) | Err(mpsc::RecvTimeoutError::Timeout) => {
                            let Some(shared) = sender.upgrade() else {
                                return;
                            };
                            let left = shared.send_what_waits();
                            turn = left.then(|| Instant::now() + turns);
                        }
                    }
                }
            });
        if let Err(error) = spawned {
            log::error!("meeting_audio_later_not_started {error}");
        }
        Self { shared, wake }
    }

    /// Send what is waiting, soon and on another thread.
    pub fn catch_up(&self) {
        let _ = self.wake.send(Wake::Now);
    }

    /// A recording begins, and is this person's. May wait for the keychain.
    pub fn open(&self, session: &str, page: bool, owner: Option<Owner>) {
        self.open_with_engine(session, page, owner, false);
    }
    pub(crate) fn open_with_engine(&self, session: &str, page: bool, owner: Option<Owner>, local: bool) {
        self.shared.spool.ready();
        let mut state = self.shared.state.lock().unwrap();
        let meeting = state.meetings.entry(session.to_owned()).or_default();
        meeting.open = true;
        meeting.about.page = page;
        meeting.about.local = local;
        meeting.about.addressed |= local;
        meeting.about.owner = owner;
        meeting.closed = None;
        meeting.not_yet_since = None;
        meeting.refused_since = None;
        // This app's own meetings are filed in the person's own workspace.
        meeting.about.addressed |= !page;
    }

    /// Whose meeting it is, as far as is known here. `None` for a meeting this
    /// computer holds nothing of, `Some(None)` for one nobody can be named for.
    pub fn owner_of(&self, session: &str) -> Option<Option<Owner>> {
        let state = self.shared.state.lock().unwrap();
        let held = state.meetings.get(session).map(|m| m.about.owner.clone());
        drop(state);
        held.or_else(|| Some(self.shared.spool.about(session)?.owner))
    }

    /// Which workspace the page files a meeting in.
    pub fn address(&self, session: &str, context: Option<&str>) {
        let spool = &self.shared.spool;
        let changed = |about: &mut About| {
            let new = !about.addressed || about.context.as_deref() != context;
            about.addressed = true;
            about.context = context.map(str::to_owned);
            new
        };
        if let Some(meeting) = self.shared.state.lock().unwrap().meetings.get_mut(session) {
            changed(&mut meeting.about);
        }
        let _ending = self.shared.endings.lock().unwrap();
        if let Some(mut about) = spool.about(session) {
            if changed(&mut about) {
                if let Err(error) = spool.describe(session, &about) {
                    log::error!("meeting_audio_not_addressed session={session} {error}");
                }
            }
        }
    }

    pub(crate) fn checkpoint(&self, session: &str, frame: AudioFrame) {
        let (piece, about) = {
            let state = self.shared.state.lock().unwrap();
            let Some(m) = state.meetings.get(session) else { return };
            if !m.open || m.closed.is_some() { return; }
            if m.checkpoint_failed.is_some_and(|at| at.elapsed() < std::time::Duration::from_secs(5)) { return; }
            let index = m.sent.get(&frame.channel).copied().unwrap_or(0);
            (Piece::of(session, index, &frame), m.about.clone())
        };
        if let Err(error) = self.shared.spool.checkpoint(&piece, &frame.data, &about) {
            log::warn!("meeting_checkpoint_failed {error}");
            let first = self.shared.meeting(session, |m| m.checkpoint_failed.replace(Instant::now()).is_none());
            if first {
                (self.shared.sink)(session, Heard::Notice("Crash recovery is limited. Keep Context open while recording."));
            }
        }
        // Revocation can race the disk write.
        if self.shared.meeting(session, |m| m.closed == Some(Closed::NoTranscription)) {
            self.shared.spool.forget_tails(session);
        }
    }

    /// Take one piece. Returns once it is written down: the recorder never
    /// waits on a network.
    pub fn push(&self, session: &str, frame: AudioFrame) {
        let shared = &self.shared;
        let (piece, about, closed, goes_now) = {
            let mut state = shared.state.lock().unwrap();
            let State { meetings, out, .. } = &mut *state;
            let meeting = meetings.entry(session.to_owned()).or_default();
            if meeting.closed == Some(Closed::NoTranscription) {
                return;
            }
            let next = meeting.sent.entry(frame.channel).or_default();
            let piece = Piece::of(session, *next, &frame);
            *next += 1;
            let goes_now = meeting.closed.is_none() && out.len() < MAX_INFLIGHT_CHUNKS;
            if goes_now {
                out.insert(id_of(&piece));
            }
            (piece, meeting.about.clone(), meeting.closed, goes_now)
        };
        let kept = shared.spool.keep(&piece, &frame.data, &about);
        if let Err(error) = &kept {
            log::warn!("meeting_audio_not_kept session={session} {error}");
        }
        if closed.is_some() {
            shared.spool.set_aside(&piece);
        } else if goes_now {
            let landing = Landing(shared.clone(), id_of(&piece));
            let (kept, wake) = (kept.is_ok(), self.wake.clone());
            let spawned = std::thread::Builder::new()
                .name("meeting-transcribe".into())
                .spawn(move || {
                    let landing = landing;
                    let sent = landing.0.send(&piece, &frame.data, kept, false);
                    let _ = wake.send(match sent {
                        // The way is clear, so what waited behind it can go.
                        Sent::Done => Wake::Now,
                        _ => Wake::InTurn,
                    });
                });
            if spawned.is_err() {
                self.left(session, kept);
            }
        } else {
            self.left(session, kept.is_ok());
        }
    }

    /// A piece that did not go out when it was cut.
    fn left(&self, session: &str, kept: bool) {
        let _ = self.wake.send(Wake::InTurn);
        (self.shared.sink)(
            session,
            Heard::Notice(if kept {
                notices::AUDIO_KEPT
            } else {
                notices::CHUNK_DROPPED
            }),
        );
    }

    /// The recording is over. Waits for what is out now, so the last words
    /// usually reach the note at once, and not for what is waiting its turn.
    pub fn finish(&self, session: &str) {
        let mut state = self.shared.state.lock().unwrap();
        let mine = format!("{session}-");
        let last: Vec<_> = state
            .out
            .iter()
            .filter(|id| id.starts_with(&mine))
            .cloned()
            .collect();
        while last.iter().any(|id| state.out.contains(id)) {
            state = self.shared.landed.wait(state).unwrap();
        }
        if let Some(meeting) = state.meetings.get_mut(session) {
            meeting.open = false;
        }
        drop(state);
        let _ = self.wake.send(Wake::Now);
    }

    /// How many pieces of a meeting are still on this computer to be sent.
    pub fn waiting(&self, session: &str) -> usize {
        self.shared.spool.waiting(session).len()
    }

    /// Put a meeting's ending aside until its audio is in. False when nothing
    /// is waiting, and the ending can go to the outbox now.
    pub fn hold(&self, session: &str, finalize: &Value, context: Option<&str>) -> bool {
        let spool = &self.shared.spool;
        let _ending = self.shared.endings.lock().unwrap();
        let waiting = spool.waiting(session).len();
        if waiting == 0 {
            return false;
        }
        let mut finalize = finalize.clone();
        if let Some(body) = finalize.as_object_mut() {
            // There will be more by the time this is sent.
            body.remove("segmentCount");
        }
        let about = About {
            addressed: true,
            context: context.map(str::to_owned),
            finalize: Some(finalize),
            ..spool.about(session).unwrap_or_default()
        };
        if let Err(error) = spool.describe(session, &about) {
            log::error!("meeting_ending_not_held session={session} {error}");
            return false;
        }
        log::info!("meeting_waits_for_audio session={session} pieces={waiting}");
        let _ = self.wake.send(Wake::Now);
        true
    }
}

/// Takes a piece off the list however its sending ends, or `finish` would wait
/// for ever.
struct Landing(Arc<Shared>, String);

impl Drop for Landing {
    fn drop(&mut self) {
        self.0.state.lock().unwrap().out.remove(&self.1);
        self.0.landed.notify_all();
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Sent {
    Done,
    /// Not this one, and perhaps the next.
    Failed,
    /// The rest of this meeting has to wait, or to go.
    NotThisMeeting,
    /// It is not this connection's to send.
    NotTheirs,
    /// Nothing would get through now.
    NotNow,
}

impl Shared {
    /// Everything waiting, one piece at a time, the oldest meeting first.
    /// Answers whether something still is.
    fn send_what_waits(self: &Arc<Self>) -> bool {
        let (mut left, mut blocked, mut held) = (false, false, 0);
        for (session, about) in self.spool.meetings() {
            // The page has not said yet where this meeting belongs.
            if about.page && !about.addressed {
                left = true;
                continue;
            }
            let mut failures = 0;
            for piece in self.spool.waiting(&session) {
                // Two in a row is an outage. The next turn finds out.
                if blocked || failures == 2 {
                    break;
                }
                let id = id_of(&piece);
                {
                    let mut state = self.state.lock().unwrap();
                    if state.out.len() >= MAX_INFLIGHT_CHUNKS || !state.out.insert(id.clone()) {
                        left = true;
                        continue;
                    }
                }
                let _landing = Landing(self.clone(), id);
                let data = match self.spool.read(&piece) {
                    Ok(data) => data,
                    // It went out and came back since the list was made.
                    Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                    Err(error) if error.kind() == io::ErrorKind::InvalidData => {
                        log::error!("meeting_audio_unreadable session={session}");
                        self.spool.set_aside(&piece);
                        continue;
                    }
                    Err(error) => {
                        log::warn!("meeting_audio_not_read session={session} {error}");
                        left = true;
                        break;
                    }
                };
                match self.send(&piece, &data, true, true) {
                    Sent::Done => failures = 0,
                    Sent::Failed => failures += 1,
                    Sent::NotThisMeeting => break,
                    Sent::NotTheirs => {
                        held += 1;
                        break;
                    }
                    // A meeting with nothing waiting can still be let go.
                    Sent::NotNow => blocked = true,
                }
            }
            left |= !self.settle(&session);
        }
        if !blocked && self.held.swap(held, Ordering::Relaxed) != held {
            log::info!("meeting_audio_held meetings={held}");
        }
        left
    }

    /// Let a meeting's ending go once nothing of it is waiting. False when it
    /// has to be looked at again.
    fn settle(&self, session: &str) -> bool {
        if !self.spool.waiting(session).is_empty() {
            return false;
        }
        (self.sink)(session, Heard::CaughtUp);
        let _ending = self.endings.lock().unwrap();
        if let Some(about) = self.spool.about(session) {
            if let Some(finalize) = about.finalize {
                let queued = self.queue.queue(
                    session,
                    WriteKind::Finalize,
                    finalize,
                    about.context.as_deref(),
                    about.owner.as_ref(),
                );
                if let Err(error) = queued {
                    log::error!("meeting_write_not_queued session={session} {error}");
                    return false;
                }
                self.queue.request_drain();
            }
        }
        let recording = {
            let state = self.state.lock().unwrap();
            state.meetings.get(session).is_some_and(|m| m.open)
        };
        if !recording {
            self.spool.finished(session);
        }
        true
    }

    fn about(&self, session: &str) -> About {
        let state = self.state.lock().unwrap();
        match state.meetings.get(session) {
            Some(meeting) => meeting.about.clone(),
            None => self.spool.about(session).unwrap_or_default(),
        }
    }

    /// `kept`: it is on disk, and goes from there only once its words are safe.
    /// `late`: the page may have stopped listening.
    fn send(&self, piece: &Piece, data: &[u8], kept: bool, late: bool) -> Sent {
        let session = &*piece.session;
        let mut about = self.about(session);
        if about.local {
            let Some(text) = crate::local::decode(data) else {
                (self.sink)(session, Heard::Notice(if kept { "Waiting for speech recognition on this Mac. Audio is saved here." } else { notices::CHUNK_FAILED }));
                return Sent::Failed;
            };
            let rows = if text.trim().is_empty() { json!([]) } else {
                json!([{"text":text, "startMs":piece.at_ms, "endMs":piece.at_ms + piece.duration_ms}])
            };
            let live = self.meeting(session, |meeting| meeting.open);
            if self.deliver(piece, &json!({"segments": rows}), &about, late && !live) {
                self.spool.done(piece);
                return Sent::Done;
            }
            return Sent::Failed;
        }
        // Read once, so what is checked here is what it goes with.
        let credential = self.gateway.credential();
        let not_sent = if kept {
            notices::AUDIO_KEPT
        } else {
            notices::CHUNK_FAILED
        };
        if let Some(now) = &credential {
            if !about.owner.as_ref().is_some_and(|o| o.is(&now.owner)) {
                (self.sink)(session, Heard::Notice(not_sent));
                return Sent::NotTheirs;
            }
            if let Some(owner) = about.owner.as_ref().and_then(|o| o.learned(&now.owner)) {
                self.learn(session, &owner);
                about.owner = Some(owner);
            }
        }
        let answer = match &credential {
            Some(credential) => transcribe(
                &*self.http,
                &*self.gateway,
                credential,
                piece,
                data,
                about.context.as_deref(),
            ),
            // Connected with no token to hand is a network that is down.
            None => Err(Refusal::Later),
        };
        let for_good =
            self.refused_for_good(session, matches!(answer, Err(Refusal::NoTranscription)));
        let refusal = match answer {
            Ok(answer) => {
                self.got_through(piece);
                if self.deliver(piece, &answer, &about, late) {
                    self.spool.done(piece);
                    return Sent::Done;
                }
                Refusal::Later
            }
            Err(Refusal::Failed) if self.fails_alone(piece) => Refusal::Piece,
            Err(refusal) => refusal,
        };
        let (notice, sent) = match refusal {
            Refusal::Later => (Some(not_sent), Sent::NotNow),
            Refusal::Failed => (Some(not_sent), Sent::Failed),
            Refusal::Piece => {
                self.spool.set_aside(piece);
                (Some(notices::CHUNK_FAILED), Sent::Done)
            }
            Refusal::NoTranscription if !for_good => {
                (Some(notices::TRANSCRIPTION_REFUSED), Sent::NotThisMeeting)
            }
            Refusal::NoTranscription => (
                self.close(session, Closed::NoTranscription),
                Sent::NotThisMeeting,
            ),
            Refusal::NotYet if self.overdue(session) => {
                (self.close(session, Closed::Unknown), Sent::NotThisMeeting)
            }
            Refusal::NotYet => (Some(not_sent), Sent::NotThisMeeting),
        };
        if let Some(notice) = notice {
            (self.sink)(session, Heard::Notice(notice));
        }
        sent
    }

    /// The gateway has named the account. Written down, for when the same
    /// person is back on another connection.
    fn learn(&self, session: &str, owner: &Owner) {
        self.meeting(session, |m| m.about.owner = Some(owner.clone()));
        let _ending = self.endings.lock().unwrap();
        if let Some(about) = self.spool.about(session) {
            let owner = Some(owner.clone());
            if let Err(error) = self.spool.describe(session, &About { owner, ..about }) {
                log::warn!("meeting_owner_not_kept session={session} {error}");
            }
        }
    }

    fn got_through(&self, piece: &Piece) {
        let mut state = self.state.lock().unwrap();
        if let Some(meeting) = state.meetings.get_mut(&piece.session) {
            meeting.not_yet_since = None;
        }
        state.failing.remove(&id_of(piece));
        for failing in state.failing.values_mut() {
            failing.alone += u32::from(std::mem::take(&mut failing.again));
        }
    }

    /// Whether the fault is this piece's and not an outage: it kept failing
    /// while others got through. Without this, one bad piece would hold its
    /// meeting's note for ever.
    fn fails_alone(&self, piece: &Piece) -> bool {
        let mut state = self.state.lock().unwrap();
        let failing = state.failing.entry(id_of(piece)).or_default();
        failing.again = true;
        failing.alone >= MAX_FAILURES
    }

    /// Whether a meeting the gateway does not know has had long enough. The
    /// time runs only once its row has left this computer.
    fn overdue(&self, session: &str) -> bool {
        if self.queue.standing(session).waiting > 0 {
            return false;
        }
        self.meeting(session, |meeting| {
            let since = meeting.not_yet_since.get_or_insert_with(Instant::now);
            since.elapsed() >= self.patience.not_yet
        })
    }

    /// Whether the gateway has said for long enough, and nothing else, that it
    /// does not transcribe. Any other answer starts the time again.
    fn refused_for_good(&self, session: &str, refused: bool) -> bool {
        self.meeting(session, |meeting| {
            if !refused {
                meeting.refused_since = None;
                return false;
            }
            let since = meeting.refused_since.get_or_insert_with(Instant::now);
            since.elapsed() >= self.patience.refused
        })
    }

    /// What is known of a meeting, which may be from an earlier run.
    fn meeting<T>(&self, session: &str, with: impl FnOnce(&mut Meeting) -> T) -> T {
        let mut state = self.state.lock().unwrap();
        with(state.meetings.entry(session.to_owned()).or_insert_with(|| {
            let about = self.spool.about(session).unwrap_or_default();
            Meeting {
                about,
                ..Meeting::default()
            }
        }))
    }

    /// No more of this meeting is sent. Answers what to say, once.
    fn close(&self, session: &str, why: Closed) -> Option<&'static str> {
        let already = {
            let mut state = self.state.lock().unwrap();
            let meeting = state.meetings.get_mut(session);
            meeting.and_then(|meeting| meeting.closed.replace(why))
        };
        if why == Closed::NoTranscription { self.spool.forget_tails(session); }
        for piece in self.spool.waiting(session) {
            match why {
                Closed::NoTranscription => self.spool.done(&piece),
                Closed::Unknown => self.spool.set_aside(&piece),
            }
        }
        already.is_none().then_some(notices::TRANSCRIPTION_REFUSED)
    }

    /// Hand the words over. False when they could not be written down.
    fn deliver(&self, piece: &Piece, answer: &Value, about: &About, late: bool) -> bool {
        let id = id_of(piece);
        let rows = answer["segments"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let refused = answer["refusedSegments"].as_u64().unwrap_or(0);
        log::info!(
            "{}",
            evidence_line(&id, rows.len(), refused, &answer["speechEvidence"])
        );
        if rows.is_empty() {
            if refused > 0 {
                (self.sink)(&piece.session, Heard::Notice(notices::NO_SPEECH));
            }
            return true;
        }
        let segments: Vec<_> = rows
            .iter()
            .enumerate()
            .filter_map(|(index, row)| {
                let start = row["startMs"].as_f64().unwrap_or(piece.at_ms as f64);
                Some(TranscriptSegment {
                    // Ours, never the answer's: the id decides whether audio
                    // sent twice replaces its rows or doubles them.
                    id: segment_id(&id, index),
                    start_ms: start,
                    end_ms: row["endMs"].as_f64().unwrap_or(start),
                    text: row["text"].as_str()?.to_owned(),
                    speaker: row["speaker"].as_str().map(str::to_owned),
                    // Only this machine knows whether it was the room or the call.
                    channel: piece.channel.as_str().to_owned(),
                    confidence: row["confidence"].as_f64(),
                })
            })
            .collect();
        // The page files the words it hears as they come. Late ones it may
        // never hear, and filing them twice lands on the same rows.
        if !about.page || late {
            let body = json!({ "sessionId": piece.session, "segments": segments });
            let queued = self.queue.queue(
                &piece.session,
                WriteKind::Segments,
                body,
                about.context.as_deref(),
                about.owner.as_ref(),
            );
            if let Err(error) = queued {
                log::error!("meeting_write_not_queued session={} {error}", piece.session);
                return false;
            }
        }
        (self.sink)(&piece.session, Heard::Segments(segments));
        true
    }
}
