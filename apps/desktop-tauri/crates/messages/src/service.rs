//! The running backup: when a pass is due, what the last one found, and the
//! switch.
//!
//! A pass runs at launch, two seconds after Messages writes something, every 20
//! seconds while history is still going, and every five minutes otherwise. One
//! runs at a time. Switching the backup off ends the one under way at once, a
//! request in flight included.

use reqwest::Client;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::{watch, Notify};
use tokio::time::Instant;

use crate::apple_time::{iso, unix_ms};
use crate::cursor::{Cursor, CursorFile};
use crate::download::{download, Downloaded};
use crate::gateway::{self, Problem, Session, Tokens};
use crate::library::{Library, Permission, Source, Totals, Unreadable, Written};
use crate::pass::{off_thread, Kind, Limits, Pass, Stop};
use crate::queries::Columns;
use crate::status::{machine_label, mask_account, Backup, Files, Phase, Status};
use crate::watch::Watch;

/// While nothing is waiting. The watcher brings new texts sooner.
const IDLE: Duration = Duration::from_secs(5 * 60);
/// While history is still being copied.
const BUSY: Duration = Duration::from_secs(20);
/// After a failure that can pass by itself.
const RETRY: Duration = Duration::from_secs(2 * 60);
/// Granting Full Disk Access sends no event, so look again soon.
const PERMISSION: Duration = Duration::from_secs(15);
/// Lets a burst of writes settle before reading.
const SETTLE: Duration = Duration::from_secs(2);

/// The person's switches, as the app's settings hold them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Settings {
    pub enabled: bool,
    pub pictures: bool,
    pub videos: bool,
}

/// What the backup needs from the app around it.
pub trait Host: Tokens + 'static {
    /// Read fresh each time, so a switch works without a restart.
    fn settings(&self) -> Settings;
    /// The gateway this Mac is connected to, or `None` before it is.
    fn gateway(&self) -> Option<String>;
    /// This Mac's host name.
    fn machine(&self) -> Option<String>;
    fn status_changed(&self, status: &Status);
}

/// What a pass found, kept between passes.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Found {
    phase: Option<Phase>,
    permission: Option<Permission>,
    copied_rows: i64,
    total_rows: i64,
    last_sent_at: Option<i64>,
    reached_back: Option<i64>,
    problem: Option<Problem>,
    account: Option<String>,
    files_bytes: i64,
}

struct State {
    found: Found,
    /// Grows with every change to the switches; a pass of an older one stops.
    generation: u64,
    /// Set true to end a request under way.
    cancel: watch::Sender<bool>,
    watch: Option<Watch>,
    /// When the next pass is due: on the timer, and after Messages wrote.
    timer: Option<Instant>,
    settled: Option<Instant>,
    /// What Messages had written when the last pass began.
    seen: Option<Written>,
    columns: Option<Columns>,
}

pub struct MessagesBackup<H> {
    host: H,
    library: Arc<Library>,
    cursor: CursorFile,
    client: Client,
    state: Mutex<State>,
    /// Held by whoever is running a pass or resetting the cursor.
    passing: tokio::sync::Mutex<()>,
    wake: Notify,
    downloading: AtomicBool,
}

/// Why a pass could not go on to read anything.
enum Halt {
    Unwanted,
    Now(Phase, Duration),
    Problem(Problem),
}

impl From<Unreadable> for Halt {
    fn from(_: Unreadable) -> Self {
        Self::Problem(Problem::Unreadable)
    }
}

impl From<Stop> for Halt {
    fn from(stop: Stop) -> Self {
        match stop {
            Stop::Problem(problem) => Self::Problem(problem),
            Stop::Unwanted => Self::Unwanted,
        }
    }
}

impl<H: Host> MessagesBackup<H> {
    /// `data_folder` is where the app keeps its own files. Nothing runs until
    /// [`run`](Self::run) is spawned and [`reconfigure`](Self::reconfigure) called.
    pub fn new(host: H, library: Library, data_folder: &Path) -> reqwest::Result<Arc<Self>> {
        Ok(Arc::new(Self {
            host,
            library: Arc::new(library),
            cursor: CursorFile::in_folder(data_folder),
            client: gateway::client()?,
            state: Mutex::new(State {
                found: Found::default(),
                generation: 0,
                cancel: watch::Sender::new(false),
                watch: None,
                timer: None,
                settled: None,
                seen: None,
                columns: None,
            }),
            passing: tokio::sync::Mutex::new(()),
            wake: Notify::new(),
            downloading: AtomicBool::new(false),
        }))
    }

    /// Runs each pass when it is due. Spawn this once, for the life of the app.
    pub async fn run(self: Arc<Self>) {
        loop {
            let due = {
                let state = self.state();
                state.timer.into_iter().chain(state.settled).min()
            };
            let sleep = async {
                match due {
                    Some(at) => tokio::time::sleep_until(at).await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                () = self.wake.notified() => continue,
                () = sleep => {}
            }
            {
                let mut state = self.state();
                let now = Instant::now();
                state.timer = state.timer.filter(|at| *at > now);
                state.settled = state.settled.filter(|at| *at > now);
            }
            self.pass().await;
        }
    }

    pub fn status(&self) -> Status {
        self.shown(&self.state().found)
    }

    /// At launch, and after every change to a switch.
    pub fn reconfigure(&self) {
        if self.host.settings().enabled {
            let mut state = self.state();
            state.generation += 1;
            if *state.cancel.borrow() {
                state.cancel = watch::Sender::new(false);
            }
            state.timer = Some(Instant::now());
        } else {
            self.stop();
        }
        self.wake.notify_one();
        self.host.status_changed(&self.status());
    }

    /// Ends the pass under way and starts no more. For quitting, too.
    pub fn stop(&self) {
        let watch = {
            let mut state = self.state();
            state.generation += 1;
            state.cancel.send_replace(true);
            state.timer = None;
            state.settled = None;
            state.watch.take()
        };
        // Outside the lock: closing it waits for its thread, which may want the lock.
        drop(watch);
    }

    /// After the owner deleted the backup: start over, so switching it on again
    /// copies everything again. Switch it off first.
    pub async fn forget(&self) -> std::io::Result<()> {
        self.stop();
        let _passing = self.passing.lock().await;
        self.cursor.write(&Cursor::default())?;
        self.update(|found| *found = Found::default());
        Ok(())
    }

    /// The backup read back into a new folder in `downloads`. The app shows the
    /// folder and tells the console the counts.
    pub async fn download(&self, downloads: &Path) -> Result<Downloaded, Problem> {
        if self.downloading.swap(true, Ordering::AcqRel) {
            return Err(Problem::Busy);
        }
        let _done = ClearOnDrop(&self.downloading);
        let endpoint = self.host.gateway().ok_or(Problem::NotConnected)?;
        // Switching the backup off does not end a download, so nothing ever sends on this.
        let (_keep, cancelled) = watch::channel(false);
        let session = Session::new(&self.client, &endpoint, &self.host, cancelled)
            .ok_or(Problem::NotConnected)?;
        download(&session, downloads, &iso(now_ms())[..10]).await
    }

    /// One pass now, after any already running.
    pub async fn pass(self: &Arc<Self>) {
        let _passing = self.passing.lock().await;
        let (generation, cancelled) = {
            let state = self.state();
            (state.generation, state.cancel.subscribe())
        };
        let next = match self.copy(generation, cancelled).await {
            Ok(more) => {
                self.update(|found| {
                    found.phase = Some(if more {
                        Phase::Copying
                    } else {
                        Phase::UpToDate
                    })
                });
                Some(if more { BUSY } else { IDLE })
            }
            Err(Halt::Unwanted) => return,
            Err(_) if !self.wanted(generation) => return,
            Err(Halt::Now(phase, next)) => {
                self.update(|found| found.phase = Some(phase));
                Some(next)
            }
            Err(Halt::Problem(problem)) => {
                self.update(|found| {
                    found.phase = Some(Phase::Stopped);
                    found.problem = Some(problem);
                });
                problem.passes().then_some(RETRY)
            }
        };
        let mut state = self.state();
        // A switch pressed meanwhile has set a time of its own.
        if state.generation == generation {
            state.timer = next.map(|wait| Instant::now() + wait);
        }
    }

    /// Everything one pass does. True when another should follow soon.
    async fn copy(
        self: &Arc<Self>,
        generation: u64,
        cancelled: watch::Receiver<bool>,
    ) -> Result<bool, Halt> {
        self.check(generation)?;
        let (permission, written) = self
            .read(|library| Ok((library.permission(), library.written())))
            .await?;
        self.check(generation)?;
        self.watch(permission);
        self.state().seen = Some(written);
        self.update(|found| found.permission = Some(permission));
        match permission {
            Permission::Granted => {}
            Permission::Denied => return Err(Halt::Now(Phase::NeedsPermission, PERMISSION)),
            Permission::Unknown => return Err(Halt::Now(Phase::NoMessages, IDLE)),
        }
        let session = self
            .host
            .gateway()
            .and_then(|endpoint| Session::new(&self.client, &endpoint, &self.host, cancelled))
            .ok_or(Halt::Now(Phase::NotConnected, IDLE))?;

        let columns = self.columns().await?;
        if self.state().found.account.is_none() {
            let account = self.read(Library::account).await?;
            self.update(|found| found.account = account.as_deref().and_then(mask_account));
        }
        let Totals { max_row_id, rows } = self.read(Library::totals).await?;
        self.check(generation)?;

        let wanted = || self.wanted(generation);
        let save = |cursor: &Cursor| self.cursor.write(cursor);
        let mut pass = Pass {
            source: Arc::clone(&self.library),
            uplink: &session,
            columns,
            limits: Limits::default(),
            now_ms: now_ms(),
            wanted: &wanted,
            save: &save,
            cursor: self.cursor.read(),
            sent: 0,
            budget: Limits::default().file_bytes,
        };
        self.update(|found| {
            found.total_rows = rows;
            found.phase = Some(Phase::Copying);
            found.problem = None;
            found.files_bytes = pass.cursor.files_bytes;
        });

        let ended = self.texts_then_files(&mut pass, max_row_id).await;
        self.check(generation)?;
        // Said even when the pass stopped short: what was sent before that was kept.
        self.say_reached(&pass.cursor, pass.sent, rows).await?;
        Ok(ended?)
    }

    async fn texts_then_files(
        &self,
        pass: &mut Pass<'_, Library, Session<'_, H>>,
        max: i64,
    ) -> Result<bool, Stop> {
        let mut more = pass.texts(max).await?;
        let settings = self.host.settings();
        for (kind, on) in [
            (Kind::Pictures, settings.pictures),
            (Kind::Videos, settings.videos),
        ] {
            if on {
                more |= pass.files(kind).await?;
            }
        }
        Ok(more)
    }

    async fn say_reached(
        &self,
        cursor: &Cursor,
        sent: usize,
        total: i64,
    ) -> Result<(), Unreadable> {
        let (rows, oldest_ns) = match cursor.oldest {
            Some(from) => self.read(move |library| library.reached(from)).await?,
            None => (0, None),
        };
        self.update(|found| {
            found.files_bytes = cursor.files_bytes;
            found.copied_rows = if cursor.history_done() { total } else { rows };
            found.reached_back = oldest_ns.and_then(unix_ms);
            if sent > 0 {
                found.last_sent_at = Some(now_ms());
            }
        });
        Ok(())
    }

    /// Asked once a launch: they change only with macOS.
    async fn columns(&self) -> Result<Columns, Unreadable> {
        if let Some(columns) = self.state().columns {
            return Ok(columns);
        }
        let columns = self.read(Library::columns).await?;
        self.state().columns = Some(columns);
        Ok(columns)
    }

    /// Watch the Messages folder, afresh once it can be read: a watch begun
    /// before Full Disk Access was granted hears nothing.
    fn watch(self: &Arc<Self>, permission: Permission) {
        {
            let state = self.state();
            if state.watch.is_some() && state.found.permission == Some(permission) {
                return;
            }
        }
        let service = Arc::downgrade(self);
        let watch = Watch::on(&self.library.messages_folder(), move || {
            if let Some(service) = service.upgrade() {
                service.messages_wrote();
            }
        });
        let old = std::mem::replace(&mut self.state().watch, watch);
        drop(old);
    }

    /// Something changed in the folder; a pass follows once it settles, if it is news.
    fn messages_wrote(&self) {
        let written = self.library.written();
        {
            let mut state = self.state();
            let armed = !*state.cancel.borrow();
            if !armed || state.seen.as_ref() == Some(&written) {
                return;
            }
            state.settled = Some(Instant::now() + SETTLE);
        }
        self.wake.notify_one();
    }

    async fn read<T: Send + 'static>(
        &self,
        read: impl FnOnce(&Library) -> Result<T, Unreadable> + Send + 'static,
    ) -> Result<T, Unreadable> {
        off_thread(&self.library, read).await
    }

    fn check(&self, generation: u64) -> Result<(), Halt> {
        if self.wanted(generation) {
            Ok(())
        } else {
            Err(Halt::Unwanted)
        }
    }

    fn wanted(&self, generation: u64) -> bool {
        self.state().generation == generation && self.host.settings().enabled
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Change what was found, and tell the app if that shows.
    fn update(&self, change: impl FnOnce(&mut Found)) {
        let found = {
            let mut state = self.state();
            let before = state.found.clone();
            change(&mut state.found);
            (state.found != before).then(|| state.found.clone())
        };
        if let Some(found) = found {
            self.host.status_changed(&self.shown(&found));
        }
    }

    fn shown(&self, found: &Found) -> Status {
        let settings = self.host.settings();
        let phase = found
            .phase
            .filter(|_| settings.enabled)
            .unwrap_or(Phase::Off);
        Status {
            enabled: settings.enabled,
            permission: found.permission.unwrap_or(Permission::Unknown),
            last_synced_at: found.last_sent_at,
            last_error: None,
            backup: Backup {
                phase,
                copied_rows: found.copied_rows,
                total_rows: found.total_rows,
                reached_back: found.reached_back,
                problem: found.problem.filter(|_| phase == Phase::Stopped),
                account: found.account.clone(),
                machine: self.host.machine().as_deref().and_then(machine_label),
                files: Files {
                    pictures: settings.pictures,
                    videos: settings.videos,
                    bytes: found.files_bytes,
                },
            },
        }
    }
}

struct ClearOnDrop<'a>(&'a AtomicBool);

impl Drop for ClearOnDrop<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}

#[cfg(test)]
#[path = "service_tests.rs"]
mod tests;
