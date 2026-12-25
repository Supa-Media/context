//! Why a piece of audio was not taken, and how long that is believed.

use std::time::Duration;

use crate::protocol::DRAIN_INTERVAL_MS;

/// How long a meeting keeps trying after "I do not know that meeting", once
/// its row has gone out.
///
/// The row travels through the outbox and the audio does not, so the first
/// answers can honestly be "not yet". Two drain periods is long enough for the
/// row to have had its turn, twice.
const NOT_YET: Duration = Duration::from_millis(2 * DRAIN_INTERVAL_MS);

/// How long the gateway has to go on saying no before a meeting's audio is
/// deleted. It says the same no when it could not look up the answer.
const REFUSED: Duration = Duration::from_secs(10 * 60);

/// How long an answer that may still change gets to change.
#[derive(Debug, Clone, Copy)]
pub struct Patience {
    pub not_yet: Duration,
    pub refused: Duration,
}

impl Default for Patience {
    fn default() -> Self {
        Self {
            not_yet: NOT_YET,
            refused: REFUSED,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    /// This account or this gateway does not transcribe. If that is still so
    /// after a while, nobody will ever turn this audio into words, and it goes.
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

/// Only the gateway's own codes may cost any audio. A proxy or a sign-in page
/// answers with the same statuses and has none.
pub fn refusal_of(status: u16, code: &str) -> Refusal {
    match (status, code) {
        // "Not yours", "not there" and "not written yet" are one answer on
        // purpose, so one 404 must never end a meeting.
        (404, code) if code.starts_with("meeting_") => Refusal::NotYet,
        (501, "meeting_unavailable") | (_, "meeting_forbidden") => Refusal::NoTranscription,
        (_, "meeting_invalid") => Refusal::Piece,
        (500.., _) => Refusal::Failed,
        _ => Refusal::Later,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refusal_costs_the_audio_only_when_nobody_will_ever_take_it() {
        assert_eq!(
            refusal_of(501, "meeting_unavailable"),
            Refusal::NoTranscription
        );
        assert_eq!(
            refusal_of(403, "meeting_forbidden"),
            Refusal::NoTranscription
        );
        assert_eq!(refusal_of(400, "meeting_invalid"), Refusal::Piece);
        assert_eq!(refusal_of(404, "meeting_forbidden"), Refusal::NotYet);
        // Something between here and the gateway.
        assert_eq!(refusal_of(501, ""), Refusal::Failed);
        for status in [400, 401, 403, 404, 405, 429] {
            assert_eq!(refusal_of(status, ""), Refusal::Later);
        }
        assert_eq!(refusal_of(503, "meeting_unavailable"), Refusal::Failed);
    }
}
