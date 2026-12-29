use super::*;

impl Shared {
    /// Hand the words over. False when they could not be written down.
    pub(super) fn deliver(&self, piece: &Piece, answer: &Value, about: &About, late: bool) -> bool {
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
        // A voice note has no Meetings destination. Never send late words
        // to the meeting gateway or to another open recording.
        if context_desktop_bridge::types::is_recording_id(&piece.session) && late {
            return false;
        }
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
