//! Boxes: on a server kept for one person's bots, every run is in a container
//! of its own that is thrown away after (docs/decisions/app-and-console/server-boxes.md).
//!
//! ```text
//! worker (an account with no rights) ── podman, with no root anywhere
//!   └─ box: Claude Code or Codex, one run
//!        its own loopback ── door ── this run's socket ── the run's forwarder
//! ```
//!
//! - **No network at all.** A box has a loopback of its own and nothing else, so
//!   there is no address to try: not another box, not the server, not the
//!   provider's 169.254.169.254, over IPv4 or IPv6. The one thing it is given is
//!   a socket file that leads to its own forwarder (`forwarder.rs`), which adds
//!   nothing to a request and opens public websites only.
//! - **No login.** A run without its environment's logins is refused: there is
//!   nobody signed in here to fall back on.
//! - **A size.** Memory and processes are capped by the kernel, so a run that
//!   grows ends itself and nobody else (`room.rs` says how many fit).
//! - **Nothing kept but the conversation**, for a week, in a folder only the box
//!   that resumes it is given.
//!
//! The service is started with `--boxes` by root, at the server's setup. Nothing
//! Context sends, and nothing a run could write, turns it on or off.

use crate::logins::RunEnv;
use crate::protocol::{Assign, LoginKind, PermissionMode, Tool};
use crate::state::{make_private_dir, State};
use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tokio::process::Command;

pub mod disk;
pub mod door;
pub(crate) mod environment;
mod filter;
pub mod image;
pub mod room;

pub use room::Size;

/// Every box of this runner's carries it, so what a crash left is found.
const LABEL: &str = "context-machine=box";
const PODMAN: &str = "podman";
#[cfg(test)]
thread_local! {
    /// A test's stand-in for podman, for what runs on the test's own thread.
    pub(crate) static STAND_IN: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}
/// The run's home in its box. Claude Code files a conversation under the folder it started in, so this never changes.
const HOME: &str = "/home/bot";
const WORK: &str = "/home/bot/work";
/// How long a conversation waits for the box that carries it on.
const KEPT: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// What stays of a run's home when it ends: the two tools' own conversations.
const CONVERSATIONS: &[&str] = &[".claude", ".codex"];
/// Podman's own stop, should this runner die: a little after the run's deadline.
const GRACE_S: u64 = 60;
/// What a resume is told when the last run's files are still there: the conversation is kept, not lost, and the next
/// resume tries the delete again.
pub const UNCLEARED: &str =
    "cleanupFailed: this conversation's last files could not be deleted; it is kept, resume it again";

/// This program, inside a box.
pub const RUNNER: &str = "/context-machine";

/// Whether a box can't take this run: it must bring its own login, be its owner's, and use the network the only way
/// there is. Codex keeps a run that may only read to that with walls of its own, which no box has room for, so such a run
/// is not for a box either: with its environment's logins it could still change something elsewhere.
pub fn refused(a: &Assign) -> bool {
    let reads = a.permission == PermissionMode::Read;
    (a.tool == Tool::Codex && reads)
        || !a.from_owner
        || !a.network
        || a.computer_use
        || !crate::logins::brings(a, a.tool)
}

/// Whether this computer can't take the run, `boxed` or not. An environment brings a script and a network rule. They are
/// only for a box: elsewhere the script would run on somebody's computer, and nothing would hold the run to the rule.
/// And a box takes no run without one: a rule that is missing must not mean every website.
pub fn turned_away(a: &Assign, boxed: bool) -> bool {
    if boxed {
        refused(a) || a.environment.is_none()
    } else {
        a.environment.is_some()
    }
}

fn program() -> PathBuf {
    #[cfg(test)]
    if let Some(stand_in) = STAND_IN.with(|s| s.borrow().clone()) {
        return stand_in;
    }
    PODMAN.into()
}

/// Podman, with nothing of this runner's own environment but what it needs to find itself.
fn podman() -> Command {
    let mut cmd = Command::new(program());
    cmd.env_clear().stdin(Stdio::null()).kill_on_drop(true);
    for name in ["PATH", "HOME", "XDG_RUNTIME_DIR", "USER", "LOGNAME"] {
        if let Some(value) = std::env::var_os(name) {
            cmd.env(name, value);
        }
    }
    if let Some(dir) = std::env::var_os("XDG_RUNTIME_DIR") {
        // A service has no session of its own: this is where the account's is, which holds the limits.
        cmd.env(
            "DBUS_SESSION_BUS_ADDRESS",
            format!("unix:path={}/bus", dir.to_string_lossy()),
        );
    }
    cmd
}

/// What a command of podman's said, or why it could not.
async fn said(args: &[&str], within: Duration) -> Result<String, String> {
    let run = podman().args(args).stderr(Stdio::piped()).output();
    let out = tokio::time::timeout(within, run)
        .await
        .map_err(|_| "podman did not answer".to_string())?
        .map_err(|_| "podman is not installed".to_string())?;
    if !out.status.success() {
        let why = String::from_utf8_lossy(&out.stderr);
        return Err(why.lines().last().unwrap_or("podman failed").to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Why no box can start here, or None when one can. A limit the kernel would not keep counts: a box that is only told
/// how much it may use is no box.
pub async fn missing(state: &State) -> Option<String> {
    const ASK: &str = "{{.Host.Security.Rootless}} {{.Host.CgroupsVersion}} {{.Host.Security.SECCOMPEnabled}} {{.Host.CgroupControllers}}";
    match said(&["info", "--format", ASK], Duration::from_secs(60)).await {
        Err(why) => Some(why),
        Ok(answer) => match unfit(&answer) {
            Some(why) => Some(why),
            None => match calls(state).await {
                Err(why) => Some(why),
                Ok(()) if !image::here().await => Some("the box's image is not built yet".into()),
                Ok(()) => None,
            },
        },
    }
}

/// Writes the list of kernel calls a box may make (`filter.rs`), from podman's own.
pub async fn calls(state: &State) -> Result<(), String> {
    let ask = ["info", "--format", "{{.Host.Security.SECCOMPProfilePath}}"];
    let from = said(&ask, Duration::from_secs(60)).await?;
    make_private_dir(&homes(state)).map_err(|e| e.to_string())?;
    filter::write(Path::new(&from), &calls_file(state))
}

fn calls_file(state: &State) -> PathBuf {
    homes(state).join("calls.json")
}

fn unfit(answer: &str) -> Option<String> {
    let words: Vec<&str> = answer.split([' ', '[', ']']).collect();
    let has = |at: usize, what: &str| words.get(at) == Some(&what);
    if !has(0, "true") {
        return Some("podman would run as root".into());
    }
    if !has(1, "v2") || !["memory", "pids"].iter().all(|c| words[2..].contains(c)) {
        return Some("this account can't limit memory and processes".into());
    }
    if !has(2, "true") {
        return Some("there is no system-call filter".into());
    }
    None
}

/// Where the conversations are.
fn homes(state: &State) -> PathBuf {
    kept_in(&state.dir)
}

fn kept_in(state_dir: &Path) -> PathBuf {
    state_dir.join("boxes")
}

/// The folder that holds `session`, by the note its last box left.
fn note_of(state: &State, session: &str) -> Option<PathBuf> {
    crate::protocol::valid_id(session).then(|| homes(state).join("sessions").join(session))
}

fn home_of(state: &State, session: &str) -> Option<PathBuf> {
    let name = std::fs::read_to_string(note_of(state, session)?).ok()?;
    let home = homes(state).join(crate::protocol::valid_id(&name).then_some(name)?);
    // `kept` alone is a clearing cut short: the conversation is in it, and the next one finishes from there.
    (home.join("home").is_dir() || home.join("kept").is_dir()).then_some(home)
}

/// The folders a box is using now: a conversation is carried on by one box at a time.
static IN_USE: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

struct Using(PathBuf);

impl Using {
    fn take(folder: &Path) -> Option<Using> {
        let mut all = IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        all.insert(folder.to_path_buf())
            .then(|| Using(folder.to_path_buf()))
    }
}

impl Drop for Using {
    fn drop(&mut self) {
        IN_USE
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.0);
    }
}

/// One run's box. Dropping it ends the box and everything in it.
pub struct Boxed {
    name: String,
    folder: PathBuf,
    run_dir: PathBuf,
    runner_exe: PathBuf,
    size: Size,
    ends_in_s: u64,
    state: State,
    _door: Option<door::Host>,
    port: u16,
    /// What its first program puts in it (`environment.rs`).
    environment: Option<PathBuf>,
    disk: Option<disk::Watch>,
    /// `close` has ended it, so there is nothing left to end.
    closed: bool,
    /// Taken while its folder is in use; `None` once a dropped box has handed it to the thread that ends it.
    using: Option<Using>,
}

/// Ends a box and everything in it, and waits until it is gone.
async fn end_box(name: &str) {
    let _ = said(
        &["rm", "--force", "--time=0", "--ignore", name],
        Duration::from_secs(60),
    )
    .await;
}

impl Boxed {
    /// Makes the run's folder, or finds the one its conversation is in. `Ok(None)` when that
    /// conversation is not here, or is going on in another box; an error of `UNCLEARED` when its
    /// last run's files would not be deleted.
    pub fn open(
        state: &State,
        a: &Assign,
        runner_exe: &Path,
        now_ms: u64,
    ) -> io::Result<Option<Boxed>> {
        let folder = match &a.resume_session {
            Some(session) => home_of(state, session),
            None => Some(homes(state).join(&a.run_id)),
        };
        let Some((folder, using)) = folder.and_then(|f| Using::take(&f).map(|u| (f, u))) else {
            return Ok(None);
        };
        // After a crash the last box's other files are still there, links and all.
        if a.resume_session.is_some() && !only_the_conversation(&folder) {
            eprintln!("a conversation can't go on yet: its last run's files could not be deleted");
            return Err(io::Error::other(UNCLEARED));
        }
        for part in ["", "home", "tmp"] {
            make_private_dir(&folder.join(part)).map_err(io::Error::other)?;
        }
        make_private_dir(&folder.join("home/work")).map_err(io::Error::other)?;
        let chatgpt = a.logins.as_ref().and_then(|l| l.codex) == Some(LoginKind::SignIn);
        if a.tool == Tool::Codex || chatgpt {
            // Where Codex's sign-in goes, which a run of Claude's can have too. Podman would make it for an account that
            // is only in the box, and neither the run nor the clearing up afterwards could then change it.
            make_private_dir(&folder.join("home/.codex")).map_err(io::Error::other)?;
        }
        let run_dir = state.run_dir(&a.run_id);
        let switch = std::env::var(environment::BOT_LEAVE_FULL_RUNS).ok();
        let environment = match &a.environment {
            Some(note) => Some(environment::write(&run_dir, note, switch.as_deref())?),
            None => None,
        };
        Ok(Some(Boxed {
            name: format!("context-{}", a.run_id),
            folder,
            run_dir,
            runner_exe: runner_exe.to_path_buf(),
            size: Size::of(a),
            ends_in_s: a.deadline.saturating_sub(now_ms) / 1000 + GRACE_S,
            state: state.clone(),
            _door: None,
            port: 0,
            environment,
            disk: None,
            closed: false,
            using: Some(using),
        }))
    }

    /// Where the run starts, as its tool sees it.
    pub fn cwd() -> PathBuf {
        WORK.into()
    }

    /// Opens this run's way out: a socket of its own that leads to its forwarder and nowhere else.
    pub fn way_out(&mut self, port: u16) -> io::Result<()> {
        self._door = Some(door::Host::open(&self.socket(), port)?);
        self.port = port;
        self.watch_disk(disk::share(self.size), disk::COUNT_EVERY);
        Ok(())
    }

    /// Ends the box when its files grow past `share`, counted at one look in `every`.
    pub fn watch_disk(&mut self, share: u64, every: u32) {
        let (name, folder) = (self.name.clone(), self.folder.clone());
        self.disk = Some(disk::Watch::start(name, folder, share, every));
    }

    fn socket(&self) -> PathBuf {
        self.run_dir.join("door")
    }

    /// The command that runs `exe` in the box. A value a run must not show to `ps` is named here and handed over in
    /// podman's own environment.
    pub fn command(
        &self,
        exe: &Path,
        args: &[String],
        stdin: bool,
        env: Option<&RunEnv>,
    ) -> io::Result<Command> {
        // `refused` turned a run without them away; one that got here all the same starts nothing.
        let env = env.ok_or_else(|| io::Error::other("a box has no login of its own"))?;
        let mut cmd = podman();
        cmd.args(self.args(stdin, &env.names()));
        if let Some(sign_in) = env.codexs_sign_in() {
            // Beside the conversations that are kept, which the run could write in: podman puts it there from inside.
            cmd.arg(format!(
                "--mount=type=bind,src={},dst={HOME}/.codex/auth.json,ro,nosuid,nodev,noexec",
                sign_in.display()
            ));
        }
        for (name, value) in &env.set {
            cmd.env(name, value);
        }
        cmd.arg(image::NAME)
            .arg(RUNNER)
            .args(["box-door", "--port", &self.port.to_string(), "--socket"])
            .arg(self.socket());
        if let Some(environment) = &self.environment {
            cmd.arg("--environment").arg(environment);
        }
        cmd.arg("--").arg(exe).args(args);
        Ok(cmd)
    }

    fn args(&self, stdin: bool, names: &[&str]) -> Vec<String> {
        let memory = format!("{}m", self.size.mb());
        let run_dir = self.run_dir.display();
        let mount = |from: PathBuf, to: &str, how: &str| {
            format!("--mount=type=bind,src={},dst={to},{how}", from.display())
        };
        let mut a: Vec<String> = [
            "run",
            "--rm",
            "--replace",
            "--init",
            // Built here and never fetched as a run starts: what runs is what was built.
            "--pull=never",
            "--network=none",
            "--http-proxy=false",
            "--cap-drop=all",
            "--security-opt=no-new-privileges",
            "--userns=keep-id:uid=1000,gid=1000",
            "--user=1000:1000",
            "--read-only",
            "--ipc=private",
            "--pid=private",
            "--log-driver=none",
            "--hostname=box",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        a.extend([
            // Without the file podman starts nothing.
            format!(
                "--security-opt=seccomp={}",
                calls_file(&self.state).display()
            ),
            format!("--name={}", self.name),
            format!("--label={LABEL}"),
            format!("--memory={memory}"),
            // The same number: no swap on top of it.
            format!("--memory-swap={memory}"),
            format!("--pids-limit={}", self.size.processes()),
            format!("--cpu-shares={}", self.size.cpu_shares()),
            format!("--oom-score-adj={}", self.size.first_to_go()),
            format!("--timeout={}", self.ends_in_s),
            format!("--workdir={WORK}"),
            mount(self.folder.join("home"), HOME, "nosuid,nodev"),
            mount(self.folder.join("tmp"), "/tmp", "nosuid,nodev"),
            // Its own grant, words and certificates, under the names its arguments use.
            mount(
                self.run_dir.clone(),
                &run_dir.to_string(),
                "ro,nosuid,nodev,noexec",
            ),
            mount(self.runner_exe.clone(), RUNNER, "ro,nosuid,nodev"),
            format!("--env=HOME={HOME}"),
            // Node's own `fetch` asks for this before it uses the way out.
            "--env=NODE_USE_ENV_PROXY=1".into(),
        ]);
        a.extend(names.iter().map(|name| format!("--env={name}")));
        if stdin {
            a.push("--interactive".into());
        }
        a
    }

    /// The box's first process as this computer numbers it, to see whether the run is at work (`busy.rs`).
    pub async fn process(&self) -> Option<u32> {
        let ask = ["inspect", "--format", "{{.State.Pid}}", &self.name];
        let pid = said(&ask, Duration::from_secs(10)).await.ok()?;
        pid.parse().ok().filter(|pid| *pid != 0)
    }

    /// Keeps the conversation findable by its id, for the box that carries it on.
    pub fn keep(&self, session: &str) {
        let Some(note) = note_of(&self.state, session) else {
            return;
        };
        let name = self.folder.file_name().unwrap_or_default();
        if note.parent().is_some_and(|p| make_private_dir(p).is_ok()) {
            let _ = crate::state::write_private(&note, name.as_encoded_bytes());
        }
    }

    /// Whether the box was ended because its run wrote more than its share of the disk.
    pub fn wrote_too_much(&self) -> bool {
        self.disk.as_ref().is_some_and(|disk| disk.over())
    }

    /// Ends the box, waits until it is gone, and deletes everything of it but the conversation.
    pub async fn close(mut self) {
        end_box(&self.name).await;
        self.closed = true;
        let folder = self.folder.clone();
        let cleared = tokio::task::spawn_blocking(move || only_the_conversation(&folder)).await;
        if !cleared.unwrap_or(false) {
            eprintln!("a run's files could not all be deleted: the next start tries again");
        }
    }
}

impl Drop for Boxed {
    fn drop(&mut self) {
        if self.closed {
            return;
        }
        // The run was dropped before `close`: nothing of it goes on. A thread waits for podman, so it leaves no dead
        // process behind; what it can't end the next start sweeps. The folder stays taken until podman is done.
        let using = self.using.take();
        let started = std::process::Command::new(program())
            .args(["rm", "--force", "--time=0", "--ignore", &self.name])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if let Ok(mut podman) = started {
            std::thread::spawn(move || {
                let _ = podman.wait();
                drop(using);
            });
        }
    }
}

/// Deletes a folder a run could write in. Some tools leave folders nobody may write, which would stay.
/// True only once nothing is there, looked at rather than taken from a program's word.
fn delete(folder: &Path) -> bool {
    if std::fs::remove_dir_all(folder).is_ok() || gone(folder) {
        return true;
    }
    // Never on a name a run chose: `chmod` follows a link it is given, and none it finds.
    let _ = std::process::Command::new("chmod")
        .args(["-R", "u+rwX", "--"])
        .arg(folder)
        .stderr(Stdio::null())
        .status();
    if std::fs::remove_dir_all(folder).is_ok() {
        return true;
    }
    // What podman made there belongs to an account that is only in a box, and only podman may delete it.
    let _ = std::process::Command::new(program())
        .args(["unshare", "rm", "-rf", "--"])
        .arg(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    gone(folder)
}

/// A link that leads nowhere is still there, and so is a folder this account may not look at.
fn gone(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
}

/// Deletes every conversation, when this computer leaves Context (`logins::sessions::forget`). `end_all` comes first: a
/// box still going would write its own again.
pub fn forget(state_dir: &Path) {
    let all = kept_in(state_dir);
    if !delete(&all) {
        eprintln!("some conversations could not be deleted: {}", all.display());
    }
}

/// Ends every box of this account. Podman's outlive the runner that started them.
///
/// True once podman says none is left, which is asked apart: only then may a box's files go without the box.
pub async fn end_all() -> bool {
    let filter = format!("label={LABEL}");
    let end = ["rm", "--force", "--time=0", "--all", "--filter", &filter];
    let left = ["ps", "--all", "--quiet", "--filter", &filter];
    let ended = said(&end, Duration::from_secs(120)).await;
    let none = none_left(said(&left, Duration::from_secs(60)).await);
    if !none {
        let why = ended.err().unwrap_or_else(|| "podman lists one".into());
        eprintln!("a box may still be running: {why}");
    }
    none
}

/// Only an empty list says so: with no answer, a box may still be there.
fn none_left(listed: Result<String, String>) -> bool {
    listed.is_ok_and(|ids| ids.is_empty())
}

/// Clears a run's folder down to its conversation. False when something of the run's could not be deleted: the
/// conversation then waits in `kept`, which the next try finishes from, and no box may open there.
fn only_the_conversation(folder: &Path) -> bool {
    // Set aside first, then the whole home goes: nothing here opens a name the run made.
    let (home, kept) = (folder.join("home"), folder.join("kept"));
    let cleared = delete(&folder.join("tmp"));
    // One that is there already is from a try cut short, and may hold the only copy.
    if !kept.is_dir() && std::fs::create_dir(&kept).is_err() {
        return false;
    }
    for name in CONVERSATIONS {
        let (from, to) = (home.join(name), kept.join(name));
        // A link is not a conversation. One still in the home was not set aside yet, so it is the newer.
        if std::fs::symlink_metadata(&from).is_ok_and(|m| m.is_dir())
            && !(delete(&to) && std::fs::rename(&from, &to).is_ok())
        {
            return false;
        }
    }
    delete(&home) && std::fs::rename(&kept, &home).is_ok() && cleared
}

/// Waits until a box can start here, building the image if need be.
pub async fn ready(state: &State) {
    sweep(state, true).await;
    let mut failed = 0;
    loop {
        match image::renew(&homes(state).join("empty")).await {
            Ok(()) => failed = 0,
            Err(why) => {
                failed += 1;
                eprintln!("the box's image was not built: {why}");
            }
        }
        match missing(state).await {
            None => return,
            Some(why) => eprintln!("no box can start here yet: {why}"),
        }
        tokio::time::sleep(until_next_try(failed)).await;
    }
}

/// A minute, and twice as long after each build that failed, up to an hour: every one may download it all again.
fn until_next_try(failed: u32) -> Duration {
    Duration::from_secs(60 << failed.saturating_sub(1).min(6)).min(Duration::from_secs(60 * 60))
}

/// Once a day: conversations a week old go, and the image is built again when it is that old too.
pub async fn look_after(state: State) {
    loop {
        tokio::time::sleep(Duration::from_secs(24 * 60 * 60)).await;
        sweep(&state, false).await;
        if let Err(why) = image::renew(&homes(&state).join("empty")).await {
            eprintln!("the box's image was not built again: {why}");
        }
    }
}

/// At a start, and once a day: ends boxes nobody holds any more, with what they left (`at_start`), and deletes
/// conversations a week old.
pub async fn sweep(state: &State, at_start: bool) {
    let all_gone = at_start && end_all().await;
    let homes = homes(state);
    let _ = tokio::task::spawn_blocking(move || {
        forget_before(&homes, SystemTime::now() - KEPT);
        // A box podman could not end may still write there. The next start tries again.
        if all_gone {
            finish_closing(&homes);
        }
    })
    .await;
}

/// What `close` had no time for: a runner that was restarted or crashed leaves a run's whole folder, its copy of the
/// code included. `tmp` is there until a box is closed. One that is closed is not touched, or every start would make
/// it a week younger.
fn finish_closing(homes: &Path) {
    for folder in std::fs::read_dir(homes).into_iter().flatten().flatten() {
        let folder = folder.path();
        if !["tmp", "kept"]
            .iter()
            .any(|part| folder.join(part).is_dir())
        {
            continue;
        }
        // Not under a box that is using it.
        if let Some(_using) = Using::take(&folder) {
            only_the_conversation(&folder);
        }
    }
}

/// A conversation's age is its note's, written again by every box that carries it on. A folder with no note is a run
/// that never had one, or one still going, so it is left for the same week.
fn forget_before(homes: &Path, before: SystemTime) {
    let entries = |dir: &Path| std::fs::read_dir(dir).into_iter().flatten().flatten();
    let old = |path: &Path| {
        std::fs::symlink_metadata(path)
            .and_then(|m| m.modified())
            .is_ok_and(|at| at < before)
    };
    let mut wanted = std::collections::HashSet::new();
    for note in entries(&homes.join("sessions")) {
        if old(&note.path()) {
            let _ = std::fs::remove_file(note.path());
        } else if let Ok(name) = std::fs::read_to_string(note.path()) {
            wanted.insert(name);
        }
    }
    for folder in entries(homes) {
        let name = folder.file_name().to_string_lossy().to_string();
        if folder.path().is_dir()
            && name != "sessions"
            && !wanted.contains(&name)
            && old(&folder.path())
        {
            delete(&folder.path());
        }
    }
}

#[cfg(test)]
pub(crate) mod tests;
