//! Meetings waiting to reach the gateway.
//!
//! A laptop records on aeroplanes and in basements, so nothing is sent directly: a write goes to `outbox.json` first
//! and [`Outbox::queue`] only answers once it is there. It leaves the file when the gateway acknowledges it, or when a
//! person deletes the meeting. There is no cap and nothing is dropped to save space.
//!
//! The file is the Electron app's own, in its own format, so meetings it had not sent yet are picked up as they are.
//! `docs/decisions/desktop/meeting-outbox.md` says where the rules differ from that app's and why.

mod client;
mod disk;
mod entry;
mod owners;
mod queue;
mod segments;

pub use client::{covers_meetings, post, Grant, TIER_REFUSAL};
pub use entry::{Entry, Kind, Outcome, Parked, State};
pub use queue::{backoff_ms, Queue, FINALIZE_TIMEOUT_MS};

use context_connection::Owner;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const DRAIN_INTERVAL: Duration = Duration::from_secs(30);

/// So a full queue on a connection that has just come back is not sent in one burst.
const REQUESTS_PER_PASS: usize = 25;

/// Something to put on a screen or in a log. Nothing here is content: no words, no title, no credential, no address.
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Changed,
    Refused(Refusal),
    /// The queue could not be read; what was there is at this path and the queue starts empty.
    Damaged(PathBuf),
    /// Rows minted for another meeting were left out of this one.
    Misaddressed {
        rows: usize,
    },
    /// How many meetings are not this connection's to send, whenever that number changes. They stay here.
    Held {
        meetings: usize,
    },
    /// The gateway answered and the disk would not record it. The write is sent again later, which is harmless.
    NotSaved(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Refusal {
    pub session_id: String,
    pub kind: Kind,
    pub status: Option<u16>,
    pub code: String,
    pub message: String,
    pub parked: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Report {
    pub sent: usize,
    pub refusals: Vec<Refusal>,
    /// Session id and where its note is, for each finalize the gateway answered with one.
    pub written: Vec<(String, String)>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct SessionStatus {
    pub pending: bool,
    pub parked: Option<Parked>,
    pub last_error: Option<String>,
    /// Known only for a meeting finished since the app started.
    pub note_path: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Status {
    pub pending: usize,
    pub parked: usize,
    pub last_error: Option<String>,
}

type OnEvent = Box<dyn Fn(Event) + Send + Sync>;

struct Held {
    queue: Queue,
    note_paths: HashMap<String, String>,
    /// What [`Event::Held`] last said.
    said_held: usize,
}

/// The queue and its file, with nothing that sends. [`Outbox`] is this with the network attached.
pub struct Shelf {
    path: PathBuf,
    held: Mutex<Held>,
    on_event: OnEvent,
}

impl Shelf {
    /// `dir` is the folder the Electron app kept `outbox.json` in.
    ///
    /// Fails when the file is there and cannot be read: starting empty would replace it with the next write.
    pub fn open(dir: &Path, on_event: impl Fn(Event) + Send + Sync + 'static) -> io::Result<Self> {
        let path = dir.join("outbox.json");
        let read = disk::read(&path)?;
        let mut queue = read.queue;
        let rows = queue.drop_misaddressed();
        queue.keeps_owners_from(now_ms());
        let shelf = Self {
            path,
            held: Mutex::new(Held {
                queue,
                note_paths: HashMap::new(),
                said_held: 0,
            }),
            on_event: Box::new(on_event),
        };
        if let Some(aside) = read.damaged {
            (shelf.on_event)(Event::Damaged(aside));
        }
        if rows > 0 {
            (shelf.on_event)(Event::Misaddressed { rows });
        }
        Ok(shelf)
    }

    /// Brings in the queue another folder holds, once: its file is renamed when everything in it is safely in this one.
    /// The Electron app kept its files in a folder of a different name on some computers.
    pub fn adopt(&self, dir: &Path) -> io::Result<()> {
        let theirs = dir.join("outbox.json");
        let same = theirs.canonicalize().ok() == self.path.canonicalize().ok();
        if !theirs.exists() || (same && self.path.exists()) {
            return Ok(());
        }
        let mut read = disk::read(&theirs)?;
        read.queue.drop_misaddressed();
        self.change(|q| q.adopt(read.queue))?;
        disk::retire(&theirs)?;
        if let Some(aside) = read.damaged {
            (self.on_event)(Event::Damaged(aside));
        }
        (self.on_event)(Event::Changed);
        Ok(())
    }

    fn held(&self) -> MutexGuard<'_, Held> {
        self.held.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Makes a change and has it on disk before anyone hears it was made. A change that could not be saved is undone.
    fn change<T>(&self, change: impl FnOnce(&mut Queue) -> T) -> io::Result<T> {
        let mut held = self.held();
        let mut next = held.queue.clone();
        let answer = change(&mut next);
        disk::write(&self.path, &next)?;
        held.queue = next;
        Ok(answer)
    }

    pub fn queue(
        &self,
        session_id: &str,
        kind: Kind,
        body: Map<String, Value>,
        context: Option<&str>,
        owner: Option<&Owner>,
        now: i64,
    ) -> io::Result<()> {
        let rows = self.change(|q| q.write(session_id, kind, body, context, owner, now))?;
        if rows > 0 {
            (self.on_event)(Event::Misaddressed { rows });
        }
        (self.on_event)(Event::Changed);
        Ok(())
    }

    /// A recording begins, and is this person's, or nobody's anyone can name. Said before there is anything to send, so
    /// it is known however late the first write comes.
    pub fn belongs(&self, session_id: &str, owner: Option<&Owner>) -> io::Result<()> {
        if self.held().queue.has_heard_of(session_id) {
            return Ok(());
        }
        self.change(|q| q.owner_of(session_id, owner)).map(drop)
    }

    /// Whether this queue would know whose a meeting is that started then. It says no to one from before it kept owners.
    pub fn would_know(&self, started_at: i64) -> bool {
        let since = self.held().queue.owners_since();
        since.is_some_and(|since| started_at >= since)
    }

    /// A person deleted the meeting. The only call that discards something the gateway has not acknowledged.
    pub fn forget(&self, session_id: &str) -> io::Result<()> {
        self.change(|q| q.forget(session_id))?;
        self.held().note_paths.remove(session_id);
        (self.on_event)(Event::Changed);
        Ok(())
    }

    pub fn session(&self, session_id: &str) -> SessionStatus {
        let held = self.held();
        let mut status = SessionStatus {
            note_path: held.note_paths.get(session_id).cloned(),
            ..Default::default()
        };
        for entry in held.queue.of(session_id) {
            status.pending = true;
            status.parked = status.parked.or_else(|| entry.parked.clone());
            status.last_error = status.last_error.or_else(|| entry.last_error.clone());
        }
        status
    }

    pub fn status(&self) -> Status {
        let held = self.held();
        let entries = held.queue.entries();
        let parked = entries.iter().filter(|e| e.state == State::Parked).count();
        Status {
            pending: entries.len() - parked,
            parked,
            last_error: entries.iter().rev().find_map(|e| e.last_error.clone()),
        }
    }

    /// What each new grant is good for: learns the account, and says how much waits for somebody else.
    fn meet(&self, who: &Owner, now: i64) {
        if self.held().queue.learn(who) {
            self.record(|_| ());
        }
        if self.held().queue.needs_recovery(who, now) {
            self.record(|q| q.recover_stale_finalize(who, now));
        }
        let mut held = self.held();
        let meetings = held.queue.held_from(who);
        if std::mem::replace(&mut held.said_held, meetings) != meetings {
            drop(held);
            (self.on_event)(Event::Held { meetings });
        }
    }

    /// Sends what is ready, one request at a time, never holding the lock while a request is out: people go on talking.
    ///
    /// `grant` is asked before each request, and that one answer both chooses what may go and is what it goes with, so
    /// somebody else connecting in between changes nothing.
    pub fn pass(
        &self,
        grant: impl Fn() -> Option<Grant>,
        send: impl Fn(&Grant, &Entry) -> Outcome,
        now: impl Fn() -> i64,
    ) -> Report {
        let mut report = Report::default();
        for _ in 0..REQUESTS_PER_PASS {
            let Some(grant) = grant() else { break };
            self.meet(&grant.owner, now());
            let Some(entry) = self.held().queue.next(&grant.owner, now()).cloned() else {
                break;
            };
            let outcome = send(&grant, &entry);
            self.record(|q| q.apply(&entry, &outcome, now()));
            match outcome {
                Outcome::Sent { note_path } => {
                    report.sent += 1;
                    if let (Kind::Finalize, Some(path)) = (entry.kind, note_path) {
                        let session = entry.session_id;
                        self.held().note_paths.insert(session.clone(), path.clone());
                        report.written.push((session, path));
                    }
                }
                Outcome::Refused {
                    status,
                    code,
                    message,
                    ..
                } => {
                    let refusal = Refusal {
                        parked: !entry::retryable(&code),
                        session_id: entry.session_id,
                        kind: entry.kind,
                        status,
                        code,
                        message,
                    };
                    (self.on_event)(Event::Refused(refusal.clone()));
                    report.refusals.push(refusal);
                }
            }
            (self.on_event)(Event::Changed);
        }
        report
    }

    /// Unlike [`Self::change`], kept in memory when the disk refuses: the gateway has already answered.
    fn record(&self, change: impl FnOnce(&mut Queue)) {
        let mut held = self.held();
        change(&mut held.queue);
        let saved = disk::write(&self.path, &held.queue);
        drop(held);
        if let Err(error) = saved {
            (self.on_event)(Event::NotSaved(error.to_string()));
        }
    }
}

fn now_ms() -> i64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map_or(0, |d| d.as_millis() as i64)
}

/// The queue with a thread of its own that sends it: every 30 seconds, and whenever it is asked to.
pub struct Outbox {
    shelf: Arc<Shelf>,
    wake: Mutex<Sender<Option<Sender<Report>>>>,
}

impl Outbox {
    /// `grant` is read before each request, on the sending thread, so it may block on a token refresh. `None` means this
    /// computer is not connected, and the queue waits without counting it as a failure.
    pub fn open(
        dir: &Path,
        grant: impl Fn() -> Option<Grant> + Send + 'static,
        on_event: impl Fn(Event) + Send + Sync + 'static,
    ) -> io::Result<Self> {
        let shelf = Arc::new(Shelf::open(dir, on_event)?);
        let (wake, asked) = channel();
        let sending = shelf.clone();
        std::thread::Builder::new()
            .name("meeting-outbox".into())
            .spawn(move || send_until_closed(&sending, &asked, grant))?;
        let _ = wake.send(None);
        Ok(Self {
            shelf,
            wake: Mutex::new(wake),
        })
    }

    /// Answers once the write is on disk. A new session is sent at once, because the gateway refuses the audio of a
    /// meeting it has not heard of; a finalize too, though the caller should [`Self::drain`] to learn where the note is.
    ///
    /// `owner` is whose meeting it is, which may not be who is connected now. It counts only for a meeting this
    /// queue has not heard of. With `None` the meeting is kept and not sent.
    pub fn queue(
        &self,
        session_id: &str,
        kind: Kind,
        body: Map<String, Value>,
        context: Option<&str>,
        owner: Option<&Owner>,
    ) -> io::Result<()> {
        self.shelf
            .queue(session_id, kind, body, context, owner, now_ms())?;
        if matches!(kind, Kind::Session | Kind::Finalize) {
            self.request_drain();
        }
        Ok(())
    }

    /// See [`Shelf::belongs`].
    pub fn belongs(&self, session_id: &str, owner: Option<&Owner>) -> io::Result<()> {
        self.shelf.belongs(session_id, owner)
    }

    /// See [`Shelf::would_know`].
    pub fn would_know(&self, started_at: i64) -> bool {
        self.shelf.would_know(started_at)
    }

    fn ask(&self, reply: Option<Sender<Report>>) {
        let wake = self.wake.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = wake.send(reply);
    }

    /// Asks for a pass and returns.
    pub fn request_drain(&self) {
        self.ask(None);
    }

    /// Waits for a pass that began after this call, so everything queued before it had its chance. Can take minutes on a
    /// network that hangs: not for a thread that draws.
    pub fn drain(&self) -> Report {
        let (reply, answer) = channel();
        self.ask(Some(reply));
        answer.recv().unwrap_or_default()
    }

    pub fn forget(&self, session_id: &str) -> io::Result<()> {
        self.shelf.forget(session_id)
    }

    /// See [`Shelf::adopt`].
    pub fn adopt(&self, dir: &Path) -> io::Result<()> {
        self.shelf.adopt(dir)?;
        self.request_drain();
        Ok(())
    }

    pub fn session(&self, session_id: &str) -> SessionStatus {
        self.shelf.session(session_id)
    }

    pub fn status(&self) -> Status {
        self.shelf.status()
    }
}

fn send_until_closed(
    shelf: &Shelf,
    asked: &Receiver<Option<Sender<Report>>>,
    grant: impl Fn() -> Option<Grant>,
) {
    let http = client::http();
    loop {
        let mut waiting = match asked.recv_timeout(DRAIN_INTERVAL) {
            Ok(reply) => vec![reply],
            Err(RecvTimeoutError::Timeout) => vec![],
            Err(RecvTimeoutError::Disconnected) => return,
        };
        waiting.extend(asked.try_iter());
        let report = match &http {
            Ok(http) => shelf.pass(&grant, |grant, entry| post(http, grant, entry), now_ms),
            Err(_) => Report::default(),
        };
        for reply in waiting.into_iter().flatten() {
            let _ = reply.send(report.clone());
        }
    }
}
