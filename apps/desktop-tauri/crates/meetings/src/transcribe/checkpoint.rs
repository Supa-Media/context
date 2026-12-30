use super::{AudioFrame, Closed, Courier, Heard, Instant, Piece};

impl Courier {
    pub(crate) fn checkpoint(&self, session: &str, frame: AudioFrame) {
        let (piece, about) = {
            let state = self.shared.state.lock().unwrap();
            let Some(m) = state.meetings.get(session) else {
                return;
            };
            if !m.open || m.closed.is_some() {
                return;
            }
            if m.checkpoint_failed
                .is_some_and(|at| at.elapsed() < std::time::Duration::from_secs(5))
            {
                return;
            }
            let index = m.sent.get(&frame.channel).copied().unwrap_or(0);
            (Piece::of(session, index, &frame), m.about.clone())
        };
        if about.local && about.page {
            self.preview(session, &frame);
        }
        if let Err(error) = self.shared.spool.checkpoint(&piece, &frame.data, &about) {
            log::warn!("meeting_checkpoint_failed {error}");
            let first = self.shared.meeting(session, |m| {
                m.checkpoint_failed.replace(Instant::now()).is_none()
            });
            if first {
                (self.shared.sink)(
                    session,
                    Heard::Notice("Crash recovery is limited. Keep Context open while recording."),
                );
            }
        }
        // Revocation can race the disk write.
        if self
            .shared
            .meeting(session, |m| m.closed == Some(Closed::NoTranscription))
        {
            self.shared.spool.forget_tails(session);
        }
    }
}
