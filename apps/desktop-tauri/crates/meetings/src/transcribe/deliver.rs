use super::*;

impl Shared {
    pub(super) fn send_local(
        &self,
        piece: &Piece,
        about: &About,
        text: String,
        kept: bool,
        late: bool,
    ) -> Sent {
        let session = piece.session.as_str();
        let rows = if text.trim().is_empty() {
            json!([])
        } else {
            json!([{"text":text, "startMs":piece.at_ms, "endMs":piece.at_ms + piece.duration_ms}])
        };
        let silent = text.trim().is_empty();
        let live = self.meeting(session, |meeting| meeting.open);
        let wait = kept
            && !silent
            && live
            && self.meeting(session, |m| {
                if m.receipts {
                    m.unconfirmed.insert(id_of(piece), Instant::now());
                }
                m.receipts
            });
        let standalone = context_desktop_bridge::types::is_recording_id(session);
        let queue_words = !standalone && !wait;
        if self.deliver(
            piece,
            &json!({"segments": rows}),
            about,
            queue_words || (late && !live),
        ) {
            if !wait && (silent || !context_desktop_bridge::types::is_recording_id(session)) {
                self.spool.done(piece);
            }
            return Sent::Done;
        }
        if !kept {
            (self.sink)(session, Heard::Notice(notices::CHUNK_FAILED));
        }
        Sent::Failed
    }

    /// Hand the words over. False when they could not be written down.
    pub(super) fn deliver(&self, piece: &Piece, answer: &Value, about: &About, late: bool) -> bool {
        let id = id_of(piece);
        let Some(rows) = answer["segments"].as_array() else {
            return false;
        };
        // Only an explicit empty array means silence. Never acknowledge a
        // partial reply by dropping its malformed rows.
        if rows.iter().any(|row| {
            row["text"]
                .as_str()
                .is_none_or(|text| text.trim().is_empty())
                || ["startMs", "endMs"].iter().any(|field| {
                    row.get(*field)
                        .is_some_and(|value| value.as_f64().is_none_or(|ms| ms < 0.0))
                })
        }) || answer.get("refusedSegments").is_some_and(|n| !n.is_u64())
        {
            return false;
        }
        let refused = answer["refusedSegments"].as_u64().unwrap_or(0);
        log::info!(
            "{}",
            evidence_line(
                if context_desktop_bridge::types::is_recording_id(&piece.session) {
                    "local"
                } else {
                    &id
                },
                rows.len(),
                refused,
                &answer["speechEvidence"]
            )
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
            .map(|(index, row)| {
                let start = row["startMs"].as_f64().unwrap_or(piece.at_ms as f64);
                TranscriptSegment {
                    // Ours, never the answer's: the id decides whether audio
                    // sent twice replaces its rows or doubles them.
                    id: segment_id(&id, index),
                    start_ms: start,
                    end_ms: row["endMs"].as_f64().unwrap_or(start),
                    text: row["text"].as_str().expect("validated above").to_owned(),
                    speaker: row["speaker"].as_str().map(str::to_owned),
                    // Only this machine knows whether it was the room or the call.
                    channel: piece.channel.as_str().to_owned(),
                    confidence: row["confidence"].as_f64(),
                }
            })
            .collect();
        // A cloud clip can contain several rows. Queue them together before
        // publishing any event. A renderer can disappear between two rows.
        // A voice note has no Meetings destination. Never send late words
        // to the meeting gateway or to another open recording.
        if context_desktop_bridge::types::is_recording_id(&piece.session) && late {
            return false;
        }
        if !about.local || !about.page || late {
            if about.page && !about.addressed {
                return false;
            }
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
        // Decoding or network delivery can outlive the connection that started
        // capture. A replacement renderer must never receive the previous words.
        let same = match (about.owner.as_ref(), self.gateway.owner()) {
            (Some(owner), Some(now)) => owner.is(&now),
            (None, None) => about.local && about.page,
            _ => false,
        };
        if !same {
            return !about.local || !about.page || late;
        }
        (self.sink)(&piece.session, Heard::Segments(segments));
        true
    }
}
