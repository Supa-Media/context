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
        self.process_queue(id, action, chunk, context_recordings::local::decode)
    }

    pub(super) fn process_queue(
        &self,
        id: &str,
        action: &str,
        chunk: &str,
        decode: impl Fn(&[u8]) -> Option<String>,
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
        let _ending = self.shared.endings.lock().unwrap();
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
        let authorized = || match &about.owner {
            Some(owner) => self
                .shared
                .gateway
                .credential()
                .is_some_and(|now| owner.is(&now.owner)),
            None => self.shared.gateway.owner().is_none(),
        };
        if !authorized() {
            return Err(unavailable());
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
                let cursor = self.shared.meeting(id, |m| m.retry_after.clone());
                let start = cursor
                    .and_then(|last| pieces.iter().position(|p| p == &last))
                    .map_or(0, |n| n + 1);
                for piece in pieces[start..].iter().chain(&pieces[..start]) {
                    let Ok(data) = spool.read(piece) else {
                        continue;
                    };
                    // System speech can wait on an OS service. Other sessions
                    // must remain free to start or finish during that wait.
                    drop(_ending);
                    let text = decode(&data);
                    let _ending = self.shared.endings.lock().unwrap();
                    if self.shared.meeting(id, |m| m.open)
                        || !authorized()
                        || !spool
                            .checked_queue(id, false)
                            .map_err(|_| unavailable())?
                            .is_some_and(|(now, pending)| now == about && pending.contains(piece))
                        || spool.read(piece).map_err(|_| unavailable())? != data
                    {
                        return Err(unavailable());
                    }
                    let Some(text) = text else {
                        // Bound each request to one OS call. On the next request
                        // try later audio first, then wrap to the failed piece.
                        self.shared
                            .meeting(id, |m| m.retry_after = Some(piece.clone()));
                        return Err(unavailable());
                    };
                    return Ok(json!({
                        "id": segment_id(&id_of(piece), 0), "text": text,
                        "channel": piece.channel.as_str(), "startMs": piece.at_ms,
                        "endMs": piece.at_ms + piece.duration_ms, "speaker": null, "confidence": null
                    }));
                }
                if !pieces.is_empty() {
                    return Err(unavailable());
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
