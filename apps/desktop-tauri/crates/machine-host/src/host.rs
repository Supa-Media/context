//! The thread that owns the runner.

use crate::computer::{output, Computer};
use crate::register::{leave, read_key, register, Answer, Connection, Registration};
use crate::status::{read_line, Line, MachineStatus, RunState};
use std::ffi::OsString;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tempfile::TempDir;

/// The runner's exit codes that mean something here (`Ended` in `apps/machine-runner/src/main.rs`).
const DISCONNECTED: i32 = 3;
const WRONG_KEY: i32 = 4;
const REPLACED: i32 = 5;

const LONGEST_WAIT: Duration = Duration::from_secs(5 * 60);
/// How often the plug is looked at.
const LOOK: Duration = Duration::from_secs(60);
const TO_STOP: Duration = Duration::from_secs(10);

const DISCONNECTED_MESSAGE: &str =
    "This computer was disconnected in Context. Turn this on to connect it again.";

const SERVICE_MESSAGE: &str =
    "This Mac is already set up for Tex and bots, so you can leave this off.";

/// Where the machine's grant is kept: the keychain. Never read by the page.
pub trait GrantStore: Send + 'static {
    fn read(&self) -> Option<String>;
    fn write(&self, grant: &str);
    fn clear(&self);
}

/// The runner, and what goes before its own arguments when it is one program in a larger binary.
#[derive(Debug, Clone)]
pub struct Program {
    pub path: PathBuf,
    pub leading: Vec<OsString>,
}

pub struct Config {
    /// `None` when this build does not have the runner in it.
    pub program: Option<Program>,
    /// The runner's own folder, `machine` in the app's. Its private key is in here and stays here.
    pub data_dir: PathBuf,
    pub grants: Box<dyn GrantStore>,
    pub computer: Box<dyn Computer>,
    /// The person's connection, or `None` when there is none. May block.
    pub connection: Box<dyn Fn() -> Option<Connection> + Send + Sync>,
    /// The gateway answered 401 to this token, so `connection` should have another next time. May block.
    pub refused: Box<dyn Fn(&str) + Send + Sync>,
    /// The PATH to run it with. Asked for once, before the first start; may block.
    pub path: Box<dyn Fn() -> String + Send + Sync>,
    /// Whether the runner's own system service is set up for this person here ([`crate::service_works_for_me`]), or in
    /// a test build also loaded ([`crate::service_runs_for_me`]).
    pub service_here: Box<dyn Fn() -> bool + Send>,
    /// [`restart_after`], unless a test cannot wait that long.
    pub restart_after: fn(u32) -> Duration,
}

/// 2 seconds, doubling, up to 5 minutes.
pub fn restart_after(attempt: u32) -> Duration {
    Duration::from_secs(2 << attempt.min(8)).min(LONGEST_WAIT)
}

enum Message {
    /// `by_person` is false when the app is starting and the switch was left on.
    TurnOn {
        by_person: bool,
        reply: Sender<MachineStatus>,
    },
    TurnOff(Sender<MachineStatus>),
    Shutdown(Sender<()>),
    Prepared(u64, Prepared),
    Said(u64, Line),
    /// What was asked of Context after the system service was found: that registration, and whether it is ended.
    Left(Registration, bool),
    /// The runner closed its output, which is how it ends.
    Closed(u64),
}

enum Prepared {
    Ready(Registration),
    CannotStart,
    SignInAgain,
    NotNow,
}

pub struct MachineHost {
    tell: Mutex<Sender<Message>>,
    status: Arc<Mutex<MachineStatus>>,
    machine_id: Arc<Mutex<Option<String>>>,
}

impl MachineHost {
    /// Starts nothing. `on_change` is called from the host's own thread.
    pub fn open(
        config: Config,
        on_change: impl Fn(&MachineStatus) + Send + 'static,
    ) -> io::Result<Self> {
        let status = Arc::new(Mutex::new(MachineStatus {
            available: config.program.is_some(),
            ..Default::default()
        }));
        let stored = config.grants.read();
        let stored = stored.and_then(|stored| Registration::from_stored(&stored));
        let machine_id = Arc::new(Mutex::new(stored.map(|r| r.machine_id)));
        let (tell, heard) = channel();
        let host = Host {
            tell: tell.clone(),
            shared: (status.clone(), machine_id.clone()),
            on_change: Box::new(on_change),
            path: Arc::new(Mutex::new(None)),
            ask: Arc::new((config.connection, config.path, config.refused)),
            program: config.program,
            data_dir: config.data_dir,
            grants: config.grants,
            computer: config.computer,
            service_here: config.service_here,
            restart_after: config.restart_after,
            running: None,
            epoch: 0,
            attempts: 0,
            restart_at: None,
            awake: None,
        };
        host.sweep();
        std::thread::Builder::new()
            .name("machine-host".into())
            .spawn(move || host.run(&heard))?;
        Ok(Self {
            tell: Mutex::new(tell),
            status,
            machine_id,
        })
    }

    fn ask<T: Default>(&self, message: impl FnOnce(Sender<T>) -> Message) -> T {
        let (reply, answer) = channel();
        let _ = lock(&self.tell).send(message(reply));
        answer.recv().unwrap_or_default()
    }

    /// For the start of the app, when the person left the switch on. Unlike turning it on by hand, this does not
    /// reconnect a computer somebody disconnected on the Tex page: the answer then says `enabled: false`, and that is
    /// what to save.
    pub fn resume(&self) -> MachineStatus {
        self.ask(|reply| Message::TurnOn {
            by_person: false,
            reply,
        })
    }

    /// Turning on answers "starting" and the rest arrives as changes. Turning off answers once the runner has stopped,
    /// at most 10 seconds later.
    pub fn set_enabled(&self, on: bool) -> MachineStatus {
        self.ask(|reply| match on {
            true => Message::TurnOn {
                by_person: true,
                reply,
            },
            false => Message::TurnOff(reply),
        })
    }

    pub fn status(&self) -> MachineStatus {
        lock(&self.status).clone()
    }

    /// The id the gateway gave this computer, once it has one.
    pub fn machine_id(&self) -> Option<String> {
        lock(&self.machine_id).clone()
    }

    /// Stops the runner before the app quits.
    pub fn shutdown(&self) {
        self.ask(Message::Shutdown);
    }
}

/// No runner is left behind by whoever forgets to call [`MachineHost::shutdown`].
impl Drop for MachineHost {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Running {
    child: Child,
    grant: Option<TempDir>,
}

type Ask = (
    Box<dyn Fn() -> Option<Connection> + Send + Sync>,
    Box<dyn Fn() -> String + Send + Sync>,
    Box<dyn Fn(&str) + Send + Sync>,
);

struct Host {
    tell: Sender<Message>,
    shared: (Arc<Mutex<MachineStatus>>, Arc<Mutex<Option<String>>>),
    on_change: Box<dyn Fn(&MachineStatus) + Send>,
    path: Arc<Mutex<Option<String>>>,
    ask: Arc<Ask>,
    program: Option<Program>,
    data_dir: PathBuf,
    grants: Box<dyn GrantStore>,
    computer: Box<dyn Computer>,
    service_here: Box<dyn Fn() -> bool + Send>,
    restart_after: fn(u32) -> Duration,
    running: Option<Running>,
    /// Which start this is. Anything that arrives about an earlier one is about a runner nobody wants any more.
    epoch: u64,
    attempts: u32,
    restart_at: Option<Instant>,
    awake: Option<Box<dyn Send>>,
}

impl Host {
    fn run(mut self, heard: &Receiver<Message>) {
        loop {
            let wait = match self.restart_at {
                Some(at) => at.saturating_duration_since(Instant::now()).min(LOOK),
                // Nothing to look after: no reason to wake up.
                None if !self.status().enabled => Duration::MAX,
                None => LOOK,
            };
            match heard.recv_timeout(wait) {
                Ok(Message::TurnOn { by_person, reply }) => {
                    self.turn_on(by_person);
                    let _ = reply.send(self.status());
                }
                Ok(Message::TurnOff(reply)) => {
                    self.stop();
                    self.set(|s| {
                        *s = MachineStatus {
                            available: s.available,
                            ..Default::default()
                        }
                    });
                    let _ = reply.send(self.status());
                }
                Ok(Message::Shutdown(reply)) => {
                    self.stop();
                    self.awake = None;
                    let _ = reply.send(());
                    return;
                }
                Ok(Message::Prepared(epoch, prepared)) if epoch == self.epoch => {
                    self.prepared(prepared);
                }
                Ok(Message::Said(epoch, line)) if epoch == self.epoch => {
                    self.said(line);
                    self.give_way_when_idle();
                }
                Ok(Message::Closed(epoch)) if epoch == self.epoch => self.closed(),
                Ok(Message::Left(registration, ended)) => self.left(&registration, ended),
                Ok(_) => {}
                Err(RecvTimeoutError::Timeout) => {
                    self.give_way_when_idle();
                    if self.restart_at.is_some_and(|at| at <= Instant::now()) {
                        self.start();
                    }
                    self.set(|_| ());
                }
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    fn status(&self) -> MachineStatus {
        lock(&self.shared.0).clone()
    }

    /// Changes the status, and keeps the computer awake or lets it sleep to match.
    fn set(&mut self, change: impl FnOnce(&mut MachineStatus)) {
        let before = self.status();
        let mut status = before.clone();
        change(&mut status);
        let wanted = status.wants_awake() && self.computer.on_mains();
        if !wanted {
            self.awake = None;
        } else if self.awake.is_none() {
            self.awake = self.computer.hold_awake();
        }
        status.awake = self.awake.is_some();
        if status != before {
            *lock(&self.shared.0) = status.clone();
            (self.on_change)(&status);
        }
    }

    /// Says a person disconnected this computer, across a restart of the app. Not a secret, so not in the keychain,
    /// which may be out of reach.
    fn mark(&self) -> PathBuf {
        self.data_dir.join("disconnected")
    }

    fn turn_on(&mut self, by_person: bool) {
        self.stop();
        if by_person {
            let _ = fs::remove_file(self.mark());
        } else if self.mark().exists() {
            return self.disconnected();
        }
        self.attempts = 0;
        self.start();
    }

    fn disconnected(&mut self) {
        self.set(|s| {
            s.enabled = false;
            s.state = RunState::Failed;
            s.message = Some(DISCONNECTED_MESSAGE.into());
            s.busy = 0;
        });
    }

    fn start(&mut self) {
        self.restart_at = None;
        self.epoch += 1;
        let Some(program) = self.program.clone() else {
            return self.set(|s| {
                s.enabled = true;
                s.state = RunState::Unavailable;
                s.message = Some("This build of the app can't run Tex's jobs.".into());
            });
        };
        if (self.service_here)() {
            return self.leave_it_to_the_service();
        }
        self.set(|s| {
            s.enabled = true;
            s.state = RunState::Starting;
            s.message = None;
        });
        let stored = self.stored();
        let (tell, epoch) = (self.tell.clone(), self.epoch);
        let (ask, path, data_dir) = (self.ask.clone(), self.path.clone(), self.data_dir.clone());
        let name = self.computer.name();
        // Off this thread, because a slow shell or network must not hold up turning it off.
        std::thread::spawn(move || {
            let path = lock(&path).get_or_insert_with(|| (ask.1)()).clone();
            let prepared = prepare(&program, &path, &data_dir, stored, &ask, &name);
            let _ = tell.send(Message::Prepared(epoch, prepared));
        });
    }

    fn stored(&self) -> Option<Registration> {
        let stored = self.grants.read()?;
        Registration::from_stored(&stored)
    }

    /// Two runners would do one computer's work twice. This one's pairing ends too: its key is in the person's own
    /// account, where anything the service runs for them could read it.
    fn leave_it_to_the_service(&mut self) {
        self.set(|s| s.enabled = true);
        self.fail(SERVICE_MESSAGE);
        let Some(registration) = self.stored() else {
            return;
        };
        let tell = self.tell.clone();
        std::thread::spawn(move || {
            let ended = leave(&registration);
            let _ = tell.send(Message::Left(registration, ended));
        });
    }

    /// The service was set up while this app's runner was going. A job it has is let finish.
    fn give_way_when_idle(&mut self) {
        let idle = self.running.is_some() && self.status().busy == 0;
        if idle && (self.service_here)() {
            self.stop();
            self.leave_it_to_the_service();
        }
    }

    fn left(&mut self, registration: &Registration, ended: bool) {
        // Turned off and on since, with the service gone: another pairing is not this answer's to end.
        if self.stored().as_ref() != Some(registration) {
            return;
        }
        if ended {
            self.forget_grant();
            let _ = fs::remove_file(self.data_dir.join("key"));
        } else if self.running.is_none() && self.status().enabled {
            self.restart_at = Some(Instant::now() + (self.restart_after)(self.attempts));
            self.attempts = self.attempts.saturating_add(1);
        }
    }

    fn prepared(&mut self, prepared: Prepared) {
        let registration = match prepared {
            Prepared::Ready(registration) => registration,
            Prepared::CannotStart => return self.fail("Tex's runner didn't start on this Mac."),
            Prepared::SignInAgain => {
                return self.fail("Sign in to Context on this Mac again, then turn this back on.");
            }
            Prepared::NotNow => {
                return self
                    .retry("Context can't be reached right now. It tries again on its own.");
            }
        };
        let kept = registration.to_stored();
        if self.grants.read().as_ref() != Some(&kept) {
            self.grants.write(&kept);
        }
        *lock(&self.shared.1) = Some(registration.machine_id.clone());
        match self.spawn(&registration) {
            Ok(running) => self.running = Some(running),
            Err(_) => self.retry("Tex's runner didn't start on this Mac."),
        }
    }

    fn spawn(&self, registration: &Registration) -> io::Result<Running> {
        let Some(program) = &self.program else {
            return Err(io::ErrorKind::NotFound.into());
        };
        // `tempfile` makes the folder 0700.
        let folder = tempfile::Builder::new()
            .prefix(GRANT_FOLDER)
            .tempdir_in(&self.data_dir)?;
        let grant_file = folder.path().join("grant");
        write_private(&grant_file, &registration.grant)?;
        let path = lock(&self.path).clone().unwrap_or_default();
        let mut child = command(program, &path)
            .args(["run", "--data-dir"])
            .arg(&self.data_dir)
            .arg("--grant-file")
            .arg(&grant_file)
            .args(["--socket-url", &registration.socket_url])
            .args(["--machine-id", &registration.machine_id])
            .args(["--status-json", "--no-keep-awake", "--stop-with-stdin"])
            // Never written to. It closes when this app ends, a crash and a force quit included, and the runner stops.
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // It can carry what somebody's tools print, which is not ours to log.
            .stderr(Stdio::null())
            .spawn()?;
        let stdout = child.stdout.take();
        let (tell, epoch) = (self.tell.clone(), self.epoch);
        std::thread::spawn(move || {
            for line in stdout
                .into_iter()
                .flat_map(|out| BufReader::new(out).lines())
            {
                let Ok(line) = line else { break };
                if let Some(line) = read_line(&line) {
                    let _ = tell.send(Message::Said(epoch, line));
                }
            }
            let _ = tell.send(Message::Closed(epoch));
        });
        Ok(Running {
            child,
            grant: Some(folder),
        })
    }

    fn said(&mut self, line: Line) {
        // "starting" is printed before the grant is read. Anything after it means the runner has it.
        if line.state != RunState::Starting {
            if let Some(running) = &mut self.running {
                running.grant = None;
            }
        }
        if line.state == RunState::Online {
            self.attempts = 0;
        }
        self.set(|s| {
            s.state = line.state;
            s.slots = line.slots;
            s.busy = line.busy;
            s.message = line.message;
        });
    }

    fn closed(&mut self) {
        let Some(running) = self.running.take() else {
            return;
        };
        match end(running, Duration::from_secs(1)) {
            Some(DISCONNECTED) => {
                self.epoch += 1;
                self.forget_grant();
                let _ = write_private(&self.mark(), "");
                self.disconnected();
            }
            Some(REPLACED) => {
                // Two copies that both came straight back would push each other out all day.
                self.retry("Another copy of Context on this Mac is running Tex's jobs.");
                self.restart_at = Some(Instant::now() + LONGEST_WAIT);
            }
            code => {
                if code == Some(WRONG_KEY) {
                    self.forget_grant();
                }
                self.retry("Tex's runner stopped. It starts again on its own.");
            }
        }
    }

    fn forget_grant(&self) {
        self.grants.clear();
        *lock(&self.shared.1) = None;
    }

    fn fail(&mut self, message: &str) {
        self.set(|s| {
            s.state = RunState::Failed;
            s.message = Some(message.into());
            s.busy = 0;
        });
    }

    fn retry(&mut self, message: &str) {
        self.set(|s| {
            s.state = RunState::Offline;
            s.message = Some(message.into());
            s.busy = 0;
        });
        self.restart_at = Some(Instant::now() + (self.restart_after)(self.attempts));
        self.attempts = self.attempts.saturating_add(1);
    }

    fn stop(&mut self) {
        self.epoch += 1;
        self.restart_at = None;
        if let Some(running) = self.running.take() {
            #[cfg(unix)]
            // SAFETY: the child has not been waited for, so its id is still its own.
            unsafe {
                libc::kill(running.child.id() as libc::pid_t, libc::SIGTERM);
            }
            end(running, TO_STOP);
        }
    }

    /// A force quit leaves a grant behind in a folder nobody will look in again.
    fn sweep(&self) {
        for entry in fs::read_dir(&self.data_dir).into_iter().flatten().flatten() {
            let ours = entry
                .file_name()
                .to_string_lossy()
                .starts_with(GRANT_FOLDER);
            if ours && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

const GRANT_FOLDER: &str = "grant-";

/// Waits for it to end, and ends it when it has had long enough. Its grant file goes with it.
fn end(mut running: Running, limit: Duration) -> Option<i32> {
    let until = Instant::now() + limit;
    loop {
        match running.child.try_wait() {
            Ok(Some(status)) => return status.code(),
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(10)),
            _ => break,
        }
    }
    let _ = running.child.kill();
    let _ = running.child.wait();
    None
}

fn command(program: &Program, path: &str) -> Command {
    let mut command = Command::new(&program.path);
    command.args(&program.leading);
    if !path.is_empty() {
        command.env("PATH", path);
    }
    command
}

fn write_private(path: &Path, text: &str) -> io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(text.as_bytes())
}

fn prepare(
    program: &Program,
    path: &str,
    data_dir: &Path,
    stored: Option<Registration>,
    (connection, _, refused): &Ask,
    name: &str,
) -> Prepared {
    if private_dir(data_dir).is_err() {
        return Prepared::CannotStart;
    }
    // Every time, and not only to register: it makes the key when there is none, and shows the runner runs at all.
    let mut ask = command(program, path);
    ask.args(["key", "--data-dir"]).arg(data_dir).arg("--json");
    let Some(key) = output(&mut ask, Duration::from_secs(20)).and_then(|said| read_key(&said))
    else {
        return Prepared::CannotStart;
    };
    if let Some(stored) = stored {
        return Prepared::Ready(stored);
    }
    // Twice at most: a token the gateway no longer takes is renewed once.
    for _ in 0..2 {
        let Some(connection) = connection() else {
            return Prepared::NotNow;
        };
        match register(&connection, &key, name) {
            Answer::Registered(registration) => return Prepared::Ready(registration),
            Answer::Refused => refused(&connection.token),
            Answer::NotAllowed => break,
            Answer::NotNow => return Prepared::NotNow,
        }
    }
    Prepared::SignInAgain
}

fn private_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}
