//! Pieces of audio out, words back.
//!
//! A port of `core/capture/gatewayTranscriber.ts` and `main/transcribe.ts`,
//! with the phone's rule for a connection that is not there: a piece is
//! written down before it is sent ([`crate::spool`]), and one that cannot be
//! sent now is sent later. The meeting's note waits for it, because the
//! gateway takes no more words once the note is written.

use std::collections::{HashMap, HashSet};
use std::io;
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use base64::prelude::{Engine, BASE64_STANDARD};
use serde_json::{json, Value};

use crate::audio::AudioFrame;
use crate::evidence::evidence_line;
use crate::gateway::{Gateway, Http, MeetingQueue, WriteKind};
use crate::notices;
use crate::protocol::{
    chunk_id, segment_id, transcribe_route, Channel, TranscriptSegment, DRAIN_INTERVAL_MS,
    MAX_INFLIGHT_CHUNKS,
};
use crate::spool::{About, Piece, Spool};

const TIMEOUT: Duration = Duration::from_secs(45);
const MIME_TYPE: &str = "audio/wav";

/// How long a meeting keeps trying after "I do not know that meeting", once
/// its row has gone out.
///
/// The row travels through the outbox and the audio does not, so the first
/// answers can honestly be "not yet". Two drain periods is long enough for the
/// row to have had its turn, twice.
pub const NOT_YET_GRACE: Duration = Duration::from_millis(2 * DRAIN_INTERVAL_MS);

#[derive(Debug, Clone, PartialEq)]
pub enum Heard {
    Segments(Vec<TranscriptSegment>),
    Notice(&'static str),
    /// Nothing of this meeting is waiting any more.
    CaughtUp,
}

/// Told which meeting, and what.
pub type HeardSink = Arc<dyn Fn(&str, Heard) + Send + Sync>;

#[derive(Debug, PartialEq, Eq)]
enum Refusal {
    /// This account or this gateway does not transcribe. Nobody will ever turn
    /// this audio into words, so it is not kept either.
    NoTranscription,
    /// This piece, for its own sake.
    Piece,
    NotYet,
    /// The gateway took it and got nowhere: an outage, or a piece that breaks
    /// the transcriber. One answer cannot tell which.
    Failed,
    /// Nothing to do with the piece: the network, the sign-in, too many at once.
    Later,
}

fn refusal_of(status: u16, code: &str) -> Refusal {
    match status {
        405 | 501 => Refusal::NoTranscription,
        // "Not yours", "not there" and "not written yet" are one answer on
        // purpose, so one 404 must never end a meeting.
        404 => Refusal::NotYet,
        _ if code == "meeting_forbidden" => Refusal::NoTranscription,
        _ if code == "meeting_invalid" => Refusal::Piece,
        500.. => Refusal::Failed,
        _ => Refusal::Later,
    }
}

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
    about: About,
    sent: HashMap<Channel, u64>,
    closed: Option<Closed>,
    not_yet_since: Option<Instant>,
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
    grace: Duration,
    spool: Spool,
    state: Mutex<State>,
    landed: Condvar,
    /// Held while an ending is put aside or let go, so none falls between.
    endings: Mutex<()>,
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
        grace: Duration,
        sink: HeardSink,
    ) -> Self {
        let shared = Arc::new(Shared {
            http,
            gateway,
            queue,
            sink,
            grace,
            spool,
            state: Mutex::default(),
            landed: Condvar::new(),
            endings: Mutex::new(()),
        });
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
                            turn.get_or_insert_with(|| Instant::now() + grace / 2);
                        }
                        Ok(Wake::Now) | Err(mpsc::RecvTimeoutError::Timeout) => {
                            let Some(shared) = sender.upgrade() else {
                                return;
                            };
                            let left = shared.send_what_waits();
                            turn = left.then(|| Instant::now() + grace / 2);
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

    /// A recording begins. May wait for the keychain.
    pub fn open(&self, session: &str, page: bool) {
        self.shared.spool.ready();
        let mut state = self.shared.state.lock().unwrap();
        let meeting = state.meetings.entry(session.to_owned()).or_default();
        meeting.open = true;
        meeting.about.page = page;
        meeting.closed = None;
        meeting.not_yet_since = None;
        // This app's own meetings are filed in the person's own workspace.
        meeting.about.addressed |= !page;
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

fn id_of(piece: &Piece) -> String {
    chunk_id(&piece.session, piece.channel, piece.index)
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
    /// Nothing would get through now.
    NotNow,
}

impl Shared {
    /// Everything waiting, one piece at a time, the oldest meeting first.
    /// Answers whether something still is.
    fn send_what_waits(self: &Arc<Self>) -> bool {
        let (mut left, mut blocked) = (false, false);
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
                    // A meeting with nothing waiting can still be let go.
                    Sent::NotNow => blocked = true,
                }
            }
            left |= !self.settle(&session);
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
        let about = self.about(session);
        let refusal = match self.post(piece, data, about.context.as_deref()) {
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
        let not_sent = if kept {
            notices::AUDIO_KEPT
        } else {
            notices::CHUNK_FAILED
        };
        let (notice, sent) = match refusal {
            Refusal::Later => (Some(not_sent), Sent::NotNow),
            Refusal::Failed => (Some(not_sent), Sent::Failed),
            Refusal::Piece => {
                self.spool.set_aside(piece);
                (Some(notices::CHUNK_FAILED), Sent::Done)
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
        let mut state = self.state.lock().unwrap();
        let meeting = state.meetings.entry(session.to_owned()).or_insert_with(|| {
            let about = self.spool.about(session).unwrap_or_default();
            Meeting {
                about,
                ..Meeting::default()
            }
        });
        meeting
            .not_yet_since
            .get_or_insert_with(Instant::now)
            .elapsed()
            >= self.grace
    }

    /// No more of this meeting is sent. Answers what to say, once.
    fn close(&self, session: &str, why: Closed) -> Option<&'static str> {
        let already = {
            let mut state = self.state.lock().unwrap();
            let meeting = state.meetings.get_mut(session);
            meeting.and_then(|meeting| meeting.closed.replace(why))
        };
        for piece in self.spool.waiting(session) {
            match why {
                Closed::NoTranscription => self.spool.done(&piece),
                Closed::Unknown => self.spool.set_aside(&piece),
            }
        }
        already.is_none().then_some(notices::TRANSCRIPTION_REFUSED)
    }

    fn post(&self, piece: &Piece, data: &[u8], context: Option<&str>) -> Result<Value, Refusal> {
        let base = self.gateway.base_url().ok_or(Refusal::Later)?;
        // Connected with no token to hand is a network that is down.
        let token = self.gateway.token().ok_or(Refusal::Later)?;
        let body = json!({
            "audioBase64": BASE64_STANDARD.encode(data),
            "mimeType": MIME_TYPE,
            "chunkId": id_of(piece),
            "offsetMs": piece.at_ms,
            "durationMs": piece.duration_ms,
        });
        let route = transcribe_route(&piece.session, context);
        let reply = self
            .http
            .post_json(
                &format!("{base}{route}"),
                &token,
                body.to_string().as_bytes(),
                TIMEOUT,
            )
            .map_err(|_| Refusal::Later)?;
        if reply.status == 401 {
            self.gateway.refused(&token);
        }
        let answer = serde_json::from_slice::<Value>(&reply.body);
        if (200..300).contains(&reply.status) {
            // A sign-in page answers 200 to everything, and has heard nothing.
            return answer
                .ok()
                .filter(|answer| answer["segments"].is_array())
                .ok_or(Refusal::Later);
        }
        let answer = answer.unwrap_or_default();
        Err(refusal_of(
            reply.status,
            answer["error"].as_str().unwrap_or(""),
        ))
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
            let context = about.context.as_deref();
            if let Err(error) = self
                .queue
                .queue(&piece.session, WriteKind::Segments, body, context)
            {
                log::error!("meeting_write_not_queued session={} {error}", piece.session);
                return false;
            }
        }
        (self.sink)(&piece.session, Heard::Segments(segments));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refusal_costs_the_audio_only_when_nobody_will_ever_take_it() {
        assert_eq!(refusal_of(501, ""), Refusal::NoTranscription);
        assert_eq!(refusal_of(405, ""), Refusal::NoTranscription);
        assert_eq!(
            refusal_of(403, "meeting_forbidden"),
            Refusal::NoTranscription
        );
        assert_eq!(refusal_of(400, "meeting_invalid"), Refusal::Piece);
        assert_eq!(refusal_of(404, "meeting_forbidden"), Refusal::NotYet);
        for status in [401, 403, 429] {
            assert_eq!(refusal_of(status, ""), Refusal::Later);
        }
        assert_eq!(refusal_of(503, "meeting_unavailable"), Refusal::Failed);
    }
}
