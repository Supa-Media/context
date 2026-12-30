use super::{Rejected, Service, WriteAck};
use crate::gateway::WriteKind;
use crate::notices;
use serde_json::Value;

impl Service {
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
        let audio_waiting = self.controller.audio_waiting(session_id);
        if kind == WriteKind::Finalize && self.controller.hold_ending(session_id, &body, context)? {
            self.controller.address(session_id, context);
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
        // Session writes must precede the first queued cloud clip.
        self.controller.address(session_id, context);
        if kind == WriteKind::Session {
            self.controller.catch_up();
        }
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
}
