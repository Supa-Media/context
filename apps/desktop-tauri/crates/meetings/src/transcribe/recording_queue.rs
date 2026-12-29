use super::{id_of, json, segment_id, Courier, Value};
use context_desktop_bridge::types::is_recording_id;

impl Courier {
    pub(crate) fn expect_receipts(&self, id: &str) {
        self.shared
            .meeting(id, |m| m.receipts = m.open && m.about.page && m.about.local);
    }

    // Only a caller holding the per-recording random ID can retrieve its
    // pending text. There is no operation for listing sessions or reading audio.
    pub(crate) fn recording_queue(
        &self,
        id: &str,
        action: &str,
        chunk: &str,
    ) -> Result<Value, String> {
        let unavailable = || "Recording unavailable.".to_owned();
        // A meeting page can only confirm a piece actually delivered to it.
        // It cannot enumerate, read or discard the native meeting queue.
        if context_desktop_bridge::types::is_meeting_id(id) && action == "confirm" {
            let pending = self
                .shared
                .state
                .lock()
                .unwrap()
                .meetings
                .get(id)
                .is_some_and(|m| {
                    m.receipts
                        && m.unconfirmed.contains_key(chunk)
                        && match (&m.about.owner, self.shared.gateway.owner()) {
                            (Some(owner), Some(current)) => owner.is(&current),
                            (None, None) => true,
                            _ => false,
                        }
                });
            if !pending {
                return Err(unavailable());
            }
            let spool = &self.shared.spool;
            if let Some(piece) = spool.waiting(id).iter().find(|piece| id_of(piece) == chunk) {
                spool.done(piece);
                if spool
                    .checked_queue(id, action == "next")
                    .map_err(|_| unavailable())?
                    .is_some_and(|(_, pending)| pending.contains(piece))
                {
                    return Err(unavailable());
                }
            }
            self.shared.meeting(id, |m| m.unconfirmed.remove(chunk));
            self.catch_up();
            return Ok(Value::Null);
        }
        if !is_recording_id(id) {
            return Err(unavailable());
        }
        // Before the first durable slice a live recorder may have no directory yet.
        let open = self
            .shared
            .state
            .lock()
            .unwrap()
            .meetings
            .get(id)
            .is_some_and(|m| m.open);
        let lost = || "A recording slice could not be saved.".to_owned();
        if open && action != "confirm" {
            return Err("Recording still active.".into());
        }
        let spool = &self.shared.spool;
        let _ending = self.shared.endings.lock().unwrap();
        if action == "next" && spool.has_tail(id) {
            spool.recover_session(id);
        }
        // Deliver intact clips before reporting any unresolved checkpoint.
        // The sealed inventory below is still required to report exhaustion.
        let Some((about, pieces)) = spool.checked_queue(id, false).map_err(|_| unavailable())?
        else {
            if action == "next" && self.shared.meeting(id, |m| m.lost) {
                return Err(lost());
            }
            return Ok(Value::Null);
        };
        if !about.page || !about.local {
            return Err(unavailable());
        }
        if let Some(owner) = &about.owner {
            if !self
                .shared
                .gateway
                .credential()
                .is_some_and(|current| owner.is(&current.owner))
            {
                return Err(unavailable());
            }
        }
        match action {
            "confirm" => {
                if let Some(piece) = pieces.iter().find(|piece| id_of(piece) == chunk) {
                    spool.done(piece);
                    if spool
                        .checked_queue(id, action == "next")
                        .map_err(|_| unavailable())?
                        .is_some_and(|(_, pending)| pending.contains(piece))
                    {
                        return Err(unavailable());
                    }
                }
            }
            "discard" => {
                self.shared.meeting(id, |m| m.lost = false);
                spool.forget_tails(id);
                spool.finished(id);
                if spool
                    .checked_queue(id, action == "next")
                    .map_err(|_| unavailable())?
                    .is_some()
                {
                    return Err(unavailable());
                }
                return Ok(Value::Null);
            }
            "next" => {
                if let Some(piece) = pieces.first() {
                    let data = spool.read(piece).map_err(|_| unavailable())?;
                    let text = context_recordings::local::decode(&data).ok_or_else(unavailable)?;
                    return Ok(json!({
                        "id": segment_id(&id_of(piece), 0), "text": text,
                        "channel": piece.channel.as_str(), "startMs": piece.at_ms,
                        "endMs": piece.at_ms + piece.duration_ms, "speaker": null, "confidence": null
                    }));
                }
                if about.lost || self.shared.meeting(id, |m| m.lost) {
                    return Err(lost());
                }
            }
            _ => return Err(unavailable()),
        }
        if !open
            && action == "next"
            && spool
                .checked_queue(id, action == "next")
                .map_err(|_| unavailable())?
                .is_some_and(|(_, pending)| pending.is_empty())
        {
            spool.finished(id);
        }
        Ok(Value::Null)
    }
}
