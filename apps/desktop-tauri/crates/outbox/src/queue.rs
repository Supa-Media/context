//! The rules of the queue, with no clock, disk or network of their own.

use crate::entry::{retryable, Entry, Kind, Outcome, Parked, State};
use crate::owners::Owners;
use crate::segments;
use context_connection::Owner;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashSet;

pub const FINALIZE_TIMEOUT_MS: i64 = 10 * 60 * 1000;
const MAX_BACKOFF_MS: i64 = 60_000;
const VERSION: u64 = 1;

#[derive(Debug, Clone, Default)]
pub struct Queue {
    entries: Vec<Entry>,
    owners: Owners,
    /// Since when every meeting that starts is in `owners`. One that started earlier and is not there may be anybody's.
    owners_since: Option<i64>,
    revision: u64,
}

pub fn backoff_ms(attempts: u32) -> i64 {
    (1_000_i64 << attempts.saturating_sub(1).min(6)).min(MAX_BACKOFF_MS)
}

/// Whether to press a stuck finalize once more, or say it failed.
enum Stale {
    Retry,
    Fail,
}

/// A finalize is stuck when the gateway itself has gone on refusing it. Time spent with no network does not count: a
/// meeting ended on a flight has been waiting for hours and has not been refused once.
fn stale(entry: &Entry, now: i64) -> Option<Stale> {
    if entry.kind != Kind::Finalize || now - entry.refused_at? < FINALIZE_TIMEOUT_MS {
        return None;
    }
    match entry.retried_at {
        None => Some(Stale::Retry),
        Some(at) => {
            (now - at >= FINALIZE_TIMEOUT_MS && entry.answered_at.is_some()).then_some(Stale::Fail)
        }
    }
}

impl Queue {
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    pub fn of<'a>(&'a self, session_id: &'a str) -> impl Iterator<Item = &'a Entry> {
        self.entries
            .iter()
            .filter(move |e| e.session_id == session_id)
    }

    /// Reads the file's contents. The second answer is whether anything in it had to be left behind.
    pub(crate) fn from_disk(value: &Value) -> (Self, bool) {
        let version = value.get("version").and_then(Value::as_u64);
        let (Some(VERSION), Some(Value::Array(rows))) = (version, value.get("entries")) else {
            return (Self::default(), true);
        };
        let entries: Vec<_> = rows.iter().filter_map(Entry::from_disk).collect();
        let mut lost = entries.len() < rows.len();
        // Not there in a file from before owners were kept, or from the Electron app.
        let mut owners = Owners::default();
        let mut owners_since = value.get("ownersSince").and_then(Value::as_i64);
        match value.get("owners").map(Owners::deserialize) {
            Some(Ok(kept)) => owners = kept,
            Some(Err(_)) => (lost, owners_since) = (true, None),
            None => owners_since = None,
        }
        for entry in &entries {
            owners.keep(&entry.session_id, entry.owner.as_ref());
        }
        (
            Self {
                entries,
                owners,
                owners_since,
                revision: 0,
            },
            lost,
        )
    }

    pub(crate) fn to_disk(&self) -> Value {
        json!({
            "version": VERSION,
            "entries": self.entries,
            "owners": self.owners,
            "ownersSince": self.owners_since,
        })
    }

    fn entry(&mut self, id: &str) -> Option<&mut Entry> {
        self.entries.iter_mut().find(|e| e.id == id)
    }

    /// Whose a meeting is: what was said first, or `owner` for one this queue has not heard of. Kept from here on.
    pub(crate) fn owner_of(&mut self, session_id: &str, owner: Option<&Owner>) -> Option<Owner> {
        let waiting = self.of(session_id).next().map(|e| e.owner.clone());
        let kept = || self.owners.of(session_id).map(Option::<&Owner>::cloned);
        let owner = waiting.or_else(kept).unwrap_or_else(|| owner.cloned());
        self.owners.keep(session_id, owner.as_ref());
        owner
    }

    /// The queue has just been read, and it is now. A time still to come was written by a clock that has since been put
    /// right, and says nothing.
    pub(crate) fn keeps_owners_from(&mut self, now: i64) {
        self.owners_since = Some(
            self.owners_since
                .filter(|since| *since <= now)
                .unwrap_or(now),
        );
    }

    pub(crate) fn owners_since(&self) -> Option<i64> {
        self.owners_since
    }

    pub(crate) fn has_heard_of(&self, session_id: &str) -> bool {
        self.owners.of(session_id).is_some()
    }

    /// Adds a write, or folds it into the one already waiting: the newest content wins, and transcript rows add up.
    /// Answers how many rows were left out because they belong to another meeting.
    pub fn write(
        &mut self,
        session_id: &str,
        kind: Kind,
        mut body: Map<String, Value>,
        context: Option<&str>,
        owner: Option<&Owner>,
        now: i64,
    ) -> usize {
        // A meeting has one owner. What is here already says who, or that nobody knows, and whoever is connected when
        // more is written does not change that. It says so after everything has gone, too.
        let owner = self.owner_of(session_id, owner);
        let mut foreign = 0;
        if kind == Kind::Segments {
            foreign = segments::keep_own(session_id, &mut body);
            if let Some(Value::Array(rows)) = body.get_mut("segments") {
                *rows = segments::merge(vec![], std::mem::take(rows));
            }
        }
        self.revision += 1;
        let revision = self.revision;
        let id = Entry::id_of(session_id, kind);
        let context = context.map_or(Value::Null, Value::from);
        let Some(entry) = self.entry(&id) else {
            self.entries.push(Entry {
                id,
                session_id: session_id.to_owned(),
                kind,
                context,
                body,
                owner,
                queued_at: now,
                updated_at: now,
                attempts: 0,
                state: State::Pending,
                next_attempt_at: now,
                parked: None,
                last_error: None,
                retried_at: None,
                refused_at: None,
                answered_at: None,
                revision,
            });
            return foreign;
        };
        if kind == Kind::Segments {
            let mut merged = std::mem::take(&mut entry.body);
            let rows = |body: &mut Map<String, Value>| match body.remove("segments") {
                Some(Value::Array(rows)) => rows,
                _ => vec![],
            };
            let all = segments::merge(rows(&mut merged), rows(&mut body));
            merged.extend(body);
            merged.insert("segments".into(), all.into());
            body = merged;
        }
        entry.body = body;
        entry.context = context;
        entry.updated_at = now;
        entry.revision = revision;
        // New words do not make a refused grant acceptable, so a parked entry stays parked.
        if entry.state == State::Pending {
            entry.attempts = 0;
            entry.next_attempt_at = now;
            entry.last_error = None;
            entry.retried_at = None;
            entry.refused_at = None;
            entry.answered_at = None;
        }
        foreign
    }

    /// What to send next on this person's connection. Only the first entry of a meeting may go, and one that cannot holds
    /// up its own meeting only.
    pub fn next(&self, who: &Owner, now: i64) -> Option<&Entry> {
        let is_head = |e: &Entry| self.of(&e.session_id).all(|other| other.kind >= e.kind);
        // A time further off than any wait is a clock that has since been put right.
        let due = |e: &Entry| {
            e.next_attempt_at <= now || e.next_attempt_at > now.saturating_add(MAX_BACKOFF_MS)
        };
        self.entries
            .iter()
            .filter(|e| e.state == State::Pending && e.belongs_to(who) && due(e) && is_head(e))
            .min_by_key(|e| (e.kind.waits_for_others(), e.queued_at, &e.id))
    }

    /// How many meetings wait for somebody other than this person.
    pub(crate) fn held_from(&self, who: &Owner) -> usize {
        let held = self.entries.iter().filter(|e| !e.belongs_to(who));
        held.map(|e| &e.session_id).collect::<HashSet<_>>().len()
    }

    /// Writes down the account of this connection's meetings, for when the same person is back on another one.
    pub(crate) fn learn(&mut self, who: &Owner) -> bool {
        let mut learned = self.owners.learn(who);
        for entry in &mut self.entries {
            if let Some(owner) = entry.owner.as_ref().and_then(|owner| owner.learned(who)) {
                entry.owner = Some(owner);
                learned = true;
            }
        }
        learned
    }

    /// Records the answer to `sent`, which is the entry as it was when it went out. If it was written to since, what is
    /// here now has not been acknowledged and stays; sending it whole again is safe, because the gateway upserts.
    pub fn apply(&mut self, sent: &Entry, outcome: &Outcome, now: i64) {
        let Some(place) = self.entries.iter().position(|e| e.id == sent.id) else {
            return;
        };
        let entry = &mut self.entries[place];
        let (code, message, by_gateway) = match outcome {
            Outcome::Sent { .. } => {
                if entry.revision == sent.revision {
                    self.entries.remove(place);
                }
                return;
            }
            Outcome::Refused {
                code,
                message,
                by_gateway,
                ..
            } => (code, message, *by_gateway),
        };
        entry.attempts = sent.attempts.saturating_add(1);
        entry.last_error = Some(message.clone());
        if by_gateway {
            entry.refused_at.get_or_insert(now);
            entry.answered_at = Some(now);
        }
        if retryable(code) {
            entry.next_attempt_at = now + backoff_ms(entry.attempts);
        } else {
            entry.state = State::Parked;
            entry.parked = Some(Parked {
                code: code.clone(),
                message: message.clone(),
                noticed_at: now,
            });
        }
    }

    pub(crate) fn needs_recovery(&self, who: &Owner, now: i64) -> bool {
        let mut own = self.entries.iter().filter(|e| e.belongs_to(who));
        own.any(|e| stale(e, now).is_some())
    }

    /// A finalize the gateway keeps refusing gets one more try, and then the meeting is marked failed so a person can
    /// press Retry, instead of reading "Finalizing" for ever.
    pub fn recover_stale_finalize(&mut self, who: &Owner, now: i64) {
        let due: Vec<_> = self
            .entries
            .iter()
            .filter(|e| e.belongs_to(who))
            .filter_map(|e| Some((e.id.clone(), stale(e, now)?)))
            .collect();
        for (id, action) in due {
            let Some(place) = self.entries.iter().position(|e| e.id == id) else {
                continue;
            };
            match action {
                Stale::Retry => {
                    let entry = &mut self.entries[place];
                    entry.retried_at = Some(now);
                    // Failing needs an answer to this try, and not only to the ones before it.
                    entry.answered_at = None;
                    entry.state = State::Pending;
                    entry.parked = None;
                    entry.next_attempt_at = now;
                    entry.attempts = 0;
                }
                Stale::Fail => {
                    let session_id = self.entries[place].session_id.clone();
                    // The note is only given up on once everything the meeting said has arrived.
                    if self.of(&session_id).count() > 1 {
                        continue;
                    }
                    let finalize = self.entries.remove(place);
                    let body = json!({
                        "id": session_id,
                        "events": [{
                            "type": "fail",
                            "at": iso(now),
                            "reason": "finalize still had not completed 10 minutes after a retry",
                        }],
                    });
                    let Value::Object(body) = body else { continue };
                    let owner = finalize.owner.as_ref();
                    self.write(&session_id, Kind::Session, body, None, owner, now);
                    let failed = Entry::id_of(&session_id, Kind::Session);
                    if let Some(entry) = self.entry(&failed) {
                        entry.context = finalize.context;
                    }
                }
            }
        }
    }

    /// Clears out rows an older build filed under the wrong meeting, and answers how many. A parked entry gets no other
    /// chance: nothing writes to it again.
    pub(crate) fn drop_misaddressed(&mut self) -> usize {
        let mut dropped = 0;
        self.entries.retain_mut(|entry| {
            if entry.kind != Kind::Segments {
                return true;
            }
            let foreign = segments::keep_own(&entry.session_id, &mut entry.body);
            dropped += foreign;
            let rows = entry.body.get("segments").and_then(Value::as_array);
            foreign == 0 || rows.is_none_or(|rows| !rows.is_empty())
        });
        dropped
    }

    /// Takes in another queue. What is here is newer: only transcript rows, which add up, are taken for a write both have.
    pub(crate) fn adopt(&mut self, other: Self) {
        self.owners.adopt(other.owners);
        for mut entry in other.entries {
            self.revision += 1;
            let revision = self.revision;
            entry.owner = self.owner_of(&entry.session_id, entry.owner.as_ref());
            let Some(ours) = self.entry(&entry.id) else {
                entry.revision = revision;
                self.entries.push(entry);
                continue;
            };
            if let (Some(Value::Array(theirs)), Some(Value::Array(rows))) = (
                entry.body.get_mut("segments"),
                ours.body.get_mut("segments"),
            ) {
                *rows = segments::merge(std::mem::take(theirs), std::mem::take(rows));
                ours.revision = revision;
            }
        }
    }

    /// Whose it was is kept: the page may still be writing to it.
    pub fn forget(&mut self, session_id: &str) {
        self.entries.retain(|e| e.session_id != session_id);
    }
}

/// `2026-12-24T07:44:00.000Z`. Days to a date by Howard Hinnant's `civil_from_days`.
fn iso(ms: i64) -> String {
    let (days, ms) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let (s, milli) = (ms / 1000, ms % 1000);
    let (h, m, s) = (s / 3600, s / 60 % 60, s % 60);
    format!("{year:04}-{month:02}-{day:02}T{h:02}:{m:02}:{s:02}.{milli:03}Z")
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_time_is_spelled_the_way_the_gateway_reads_it() {
        assert_eq!(super::iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(super::iso(951_782_400_000), "2000-02-29T00:00:00.000Z");
        assert_eq!(super::iso(1_798_098_240_005), "2026-12-24T07:44:00.005Z");
    }
}
