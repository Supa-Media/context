//! A piece of audio out, words back, nothing kept.
//!
//! A port of `core/capture/gatewayTranscriber.ts` and `main/transcribe.ts`.
//! Audio is never queued and never touches the disk: a piece that cannot be
//! sent now is dropped, and the person is told. What is lost is words; the note
//! is never lost.

use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use base64::prelude::{Engine, BASE64_STANDARD};
use serde_json::{json, Value};

use crate::audio::AudioFrame;
use crate::gateway::{Gateway, Http};
use crate::notices;
use crate::protocol::{
    chunk_id, segment_id, transcribe_route, Channel, TranscriptSegment, DRAIN_INTERVAL_MS,
    MAX_INFLIGHT_CHUNKS,
};

const TIMEOUT: Duration = Duration::from_secs(45);

/// How long a meeting keeps trying after "I do not know that meeting".
///
/// The session row travels through the outbox and the audio does not, so the
/// first answers can honestly be "not yet". Two drain periods is long enough
/// for the row to have had its turn, twice.
pub const NOT_YET_GRACE: Duration = Duration::from_millis(2 * DRAIN_INTERVAL_MS);

#[derive(Debug, Clone, PartialEq)]
pub enum Heard {
    Segment(TranscriptSegment),
    Notice(&'static str),
}

pub type HeardSink = Arc<dyn Fn(Heard) + Send + Sync>;

#[derive(Debug, PartialEq, Eq)]
enum Refusal {
    /// The next piece would get the same answer.
    Permanent,
    NotYet,
    Temporary,
}

fn refusal_of(status: u16, code: &str) -> Refusal {
    match status {
        405 | 501 => Refusal::Permanent,
        // "Not yours", "not there" and "not written yet" are one answer on
        // purpose, so one 404 must never end a meeting.
        404 => Refusal::NotYet,
        _ if code == "meeting_forbidden" || code == "meeting_invalid" => Refusal::Permanent,
        _ => Refusal::Temporary,
    }
}

#[derive(Default)]
struct Progress {
    in_flight: usize,
    sent: HashMap<Channel, u64>,
    given_up: bool,
    not_yet_since: Option<Instant>,
}

struct Shared {
    session_id: String,
    http: Arc<dyn Http>,
    gateway: Arc<dyn Gateway>,
    sink: HeardSink,
    grace: Duration,
    progress: Mutex<Progress>,
    landed: Condvar,
}

/// One meeting's pieces on their way out.
pub struct Transcription(Arc<Shared>);

impl Transcription {
    pub fn start(
        session_id: &str,
        http: Arc<dyn Http>,
        gateway: Arc<dyn Gateway>,
        grace: Duration,
        sink: HeardSink,
    ) -> Self {
        Self(Arc::new(Shared {
            session_id: session_id.to_owned(),
            http,
            gateway,
            sink,
            grace,
            progress: Mutex::default(),
            landed: Condvar::new(),
        }))
    }

    /// Send one piece. Returns at once: the recorder never waits on a network.
    pub fn push(&self, frame: AudioFrame) {
        let shared = &self.0;
        let id = {
            let mut progress = shared.progress.lock().unwrap();
            if progress.given_up {
                return;
            }
            if progress.in_flight >= MAX_INFLIGHT_CHUNKS {
                drop(progress);
                (shared.sink)(Heard::Notice(notices::CHUNK_DROPPED));
                return;
            }
            progress.in_flight += 1;
            let next = progress.sent.entry(frame.channel).or_default();
            let id = chunk_id(&shared.session_id, frame.channel, *next);
            *next += 1;
            id
        };
        let worker = shared.clone();
        let spawned = std::thread::Builder::new()
            .name("meeting-transcribe".into())
            .spawn(move || {
                // Counted down however this ends, or `finish` would wait forever.
                let _landed = Landed(&worker);
                worker.send(&id, &frame);
            });
        if spawned.is_err() {
            drop(Landed(shared));
            (shared.sink)(Heard::Notice(notices::CHUNK_FAILED));
        }
    }

    /// Wait for what is already out, so the last words reach the note.
    pub fn finish(&self) {
        let progress = self.0.progress.lock().unwrap();
        drop(
            self.0
                .landed
                .wait_while(progress, |progress| progress.in_flight > 0)
                .unwrap(),
        );
    }
}

struct Landed<'a>(&'a Shared);

impl Drop for Landed<'_> {
    fn drop(&mut self) {
        self.0.progress.lock().unwrap().in_flight -= 1;
        self.0.landed.notify_all();
    }
}

impl Shared {
    fn send(&self, id: &str, frame: &AudioFrame) {
        match self.post(id, frame) {
            Ok(answer) => {
                self.progress.lock().unwrap().not_yet_since = None;
                self.deliver(id, frame, &answer);
            }
            Err(refusal) => {
                let notice = {
                    let mut progress = self.progress.lock().unwrap();
                    let gives_up = match refusal {
                        Refusal::Permanent => true,
                        Refusal::Temporary => false,
                        Refusal::NotYet => {
                            progress
                                .not_yet_since
                                .get_or_insert_with(Instant::now)
                                .elapsed()
                                >= self.grace
                        }
                    };
                    if gives_up && std::mem::replace(&mut progress.given_up, true) {
                        return; // Already said once.
                    }
                    if gives_up {
                        notices::TRANSCRIPTION_REFUSED
                    } else {
                        notices::CHUNK_FAILED
                    }
                };
                (self.sink)(Heard::Notice(notice));
            }
        }
    }

    fn post(&self, id: &str, frame: &AudioFrame) -> Result<Value, Refusal> {
        let base = self.gateway.base_url().ok_or(Refusal::Permanent)?;
        // Connected with no token to hand is a network that is down.
        let token = self.gateway.token().ok_or(Refusal::Temporary)?;
        let body = json!({
            "audioBase64": BASE64_STANDARD.encode(&frame.data),
            "mimeType": frame.mime_type,
            "chunkId": id,
            "offsetMs": frame.at_ms,
            "durationMs": frame.duration_ms,
        });
        let url = format!("{base}{}", transcribe_route(&self.session_id));
        let reply = self
            .http
            .post_json(&url, &token, body.to_string().as_bytes(), TIMEOUT)
            .map_err(|_| Refusal::Temporary)?;
        if reply.status == 401 {
            self.gateway.refused(&token);
        }
        let answer = serde_json::from_slice::<Value>(&reply.body);
        if (200..300).contains(&reply.status) {
            return answer.map_err(|_| Refusal::Temporary);
        }
        let answer = answer.unwrap_or_default();
        Err(refusal_of(
            reply.status,
            answer["error"].as_str().unwrap_or(""),
        ))
    }

    fn deliver(&self, id: &str, frame: &AudioFrame, answer: &Value) {
        let segments = answer["segments"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let refused = answer["refusedSegments"].as_u64().unwrap_or(0);
        log::info!(
            "{}",
            evidence_line(id, segments.len(), refused, &answer["speechEvidence"])
        );
        if segments.is_empty() && refused > 0 {
            (self.sink)(Heard::Notice(notices::NO_SPEECH));
        }
        for (index, segment) in segments.iter().enumerate() {
            let Some(text) = segment["text"].as_str() else {
                continue;
            };
            let start = segment["startMs"].as_f64().unwrap_or(frame.at_ms as f64);
            (self.sink)(Heard::Segment(TranscriptSegment {
                // Ours, never the answer's: the id decides whether audio sent
                // twice replaces its rows or doubles them.
                id: segment_id(id, index),
                start_ms: start,
                end_ms: segment["endMs"].as_f64().unwrap_or(start),
                text: text.to_owned(),
                speaker: segment["speaker"].as_str().map(str::to_owned),
                // Only this machine knows whether it was the room or the call.
                channel: frame.channel.as_str().to_owned(),
                confidence: segment["confidence"].as_f64(),
            }));
        }
    }
}

/// The engine's own numbers about one piece: counts and readings, never a word.
fn evidence_line(id: &str, kept: usize, refused: u64, evidence: &Value) -> String {
    let head = format!("meeting_speech_evidence chunk={id} kept={kept} refused={refused}");
    let Some(evidence) = evidence.as_object() else {
        return format!("{head} evidence=absent");
    };
    [
        ("segments", "segments"),
        ("stated_no_speech", "statedNoSpeech"),
        ("stated_logprob", "statedLogprob"),
        ("kept_no_speech_max", "keptNoSpeechMax"),
        ("kept_logprob_min", "keptLogprobMin"),
        ("refused_no_speech_min", "refusedNoSpeechMin"),
        ("refused_logprob_max", "refusedLogprobMax"),
        ("duration", "duration"),
        ("duration_after_vad", "durationAfterVad"),
    ]
    .iter()
    .fold(head, |line, (name, key)| {
        match evidence.get(*key).and_then(Value::as_f64) {
            Some(value) => format!("{line} {name}={value}"),
            None => format!("{line} {name}=absent"),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_settled_answer_is_permanent() {
        assert_eq!(refusal_of(501, ""), Refusal::Permanent);
        assert_eq!(refusal_of(405, ""), Refusal::Permanent);
        assert_eq!(refusal_of(403, "meeting_forbidden"), Refusal::Permanent);
        assert_eq!(refusal_of(404, "meeting_forbidden"), Refusal::NotYet);
        assert_eq!(refusal_of(503, "meeting_unavailable"), Refusal::Temporary);
        assert_eq!(refusal_of(429, ""), Refusal::Temporary);
    }

    #[test]
    fn evidence_never_carries_a_word_and_never_invents_a_zero() {
        let line = evidence_line(
            "c-0",
            1,
            2,
            &json!({ "segments": 3, "text": "secret plan" }),
        );
        assert!(line.contains("segments=3") && line.contains("duration=absent"));
        assert!(!line.contains("secret"));
        assert!(evidence_line("c-0", 0, 0, &Value::Null).ends_with("evidence=absent"));
    }
}
