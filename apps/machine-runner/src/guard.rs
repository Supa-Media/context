//! The system service: the runner in two accounts, with this computer's key out
//! of every run's reach. Only such a computer takes bots, turns and helpers
//! (`Machine::key_apart`). root starts `guard`, which starts two processes and nothing
//! else:
//!
//! - the **keeper** (`keeper.rs`), under a system account nobody logs in to. It
//!   has the key, the grant and the socket, in a folder only it can open;
//! - the **worker**, under the person's account, which starts the runs.
//!
//! The program itself is in a folder only root can change, and `guard` puts
//! updates there, so no run can swap what starts next. `guard` takes no input
//! from either process but its end, and each leaves root before it does
//! anything of its own.
//!
//! An account that can become root with no password (`sudo` set up that way, the
//! `docker` group) would reach the key all the same: the install refuses it, and
//! a computer set up that way later stops taking bots.

use crate::account::{self, Account, ROOT_PATH};
use crate::service::{self, Platform};
use crate::state::State;
use crate::update;
use anyhow::{bail, Context, Result};
use std::os::fd::OwnedFd;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::process::{Child, Command};

/// Tells the worker that its account can reach the key after all, and why.
pub const REACHES_ROOT: &str = "CONTEXT_MACHINE_REACHES_ROOT";

/// SUPA-520: the runner's own leave-full-runs switch, read from the root service environment and forwarded to the
/// worker only, normalized to "1" or "0".
pub const BOT_LEAVE_FULL_RUNS: &str = "BOT_LEAVE_FULL_RUNS";

/// Only the service environment's exact `"1"` turns the leave-full-runs switch on; absent or anything else is `"0"`.
pub fn leave_full_runs_of(value: Option<&str>) -> &'static str {
    if value == Some("1") {
        "1"
    } else {
        "0"
    }
}

/// Passes only the runner's own BOT_LEAVE_FULL_RUNS into the worker's cleared environment, normalized. Never called
/// for the keeper.
fn forward_leave_full_runs(cmd: &mut Command, value: Option<&str>) {
    cmd.env(BOT_LEAVE_FULL_RUNS, leave_full_runs_of(value));
}

/// The command that installs the service, for a person to paste.
pub const INSTALL_COMMAND: &str = "curl -fsSL https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/install.sh | sudo sh -s -- --service=system";

/// Where the pieces are on this kind of computer.
pub struct Places {
    /// The keeper's account.
    pub account: &'static str,
    /// The program's own folder, which goes with it.
    pub folder: PathBuf,
    /// The program, in a folder only root changes.
    pub exe: PathBuf,
    /// The keeper's own folder: the key, the grant and the pairing.
    pub state: PathBuf,
}

pub fn places() -> Places {
    if cfg!(target_os = "macos") {
        Places {
            account: "_contextmachine",
            folder: "/Library/PrivilegedHelperTools/lc.context.machine".into(),
            exe: "/Library/PrivilegedHelperTools/lc.context.machine/context-machine".into(),
            state: "/var/db/context-machine".into(),
        }
    } else {
        Places {
            account: "context-machine",
            folder: "/opt/context-machine".into(),
            exe: "/opt/context-machine/bin/context-machine".into(),
            state: "/var/lib/context-machine".into(),
        }
    }
}

/// Whether the system service is on this computer, or the start of it (an install that stopped half way).
pub fn here() -> bool {
    service::system_installed() || places().state.exists() || places().exe.exists()
}

/// Whether this process runs in the keeper's own account.
pub fn is_keepers_account() -> Result<bool> {
    Ok(account::named(places().account)?.is_some_and(|a| a.uid == account::uid()))
}

fn need_root(what: &str) -> Result<()> {
    if account::uid() != 0 {
        bail!("{what} needs an administrator. Run it with sudo.");
    }
    Ok(())
}

/// A command of this program's, to run as `who`: started as root with a clean environment, it moves into that account
/// before it does anything (`leave_root`).
fn as_account(exe: &Path, who: &Account, dir: Option<&Path>, args: &[&str]) -> Command {
    // On a Mac a person's keychain, where Claude Code keeps its sign-in, opens only inside their login session.
    let mut cmd = if cfg!(target_os = "macos") && who.uid >= 500 {
        let mut c = Command::new("/bin/launchctl");
        c.args(["asuser", &who.uid.to_string()]).arg(exe);
        c
    } else {
        Command::new(exe)
    };
    cmd.args(["--as", &who.name]);
    if let Some(dir) = dir {
        cmd.arg("--dir").arg(dir);
    }
    cmd.args(args)
        .env_clear()
        .env("PATH", ROOT_PATH)
        .env("HOME", &who.home)
        .env("USER", &who.name)
        .env("LOGNAME", &who.name)
        .env("SHELL", &who.shell)
        .current_dir("/")
        .kill_on_drop(true);
    if let Some(lang) = std::env::var_os("LANG") {
        cmd.env("LANG", lang);
    }
    // Where a person's own `systemctl --user` listens.
    cmd.env("XDG_RUNTIME_DIR", format!("/run/user/{}", who.uid));
    cmd
}

/// `--as NAME`, before anything else this process does: root becomes that account and stays it.
/// `boxes`: see `account::become_account`.
pub fn leave_root(name: &str, boxes: bool) -> Result<()> {
    need_root("--as")?;
    let who = account::named(name)?.with_context(|| format!("there is no account {name}"))?;
    account::become_account(&who, boxes)
}

/// The PATH the person's own shell has, so Claude Code, Codex and what they start are found. Run in their account.
pub fn person_path() -> String {
    let home = crate::rules::home_dir().unwrap_or_default();
    let exe = std::env::current_exe().unwrap_or_default();
    let shell = std::env::var_os("SHELL").map(PathBuf::from);
    let said = shell
        .filter(|s| s.is_absolute())
        .and_then(|s| shell_path(&s, Duration::from_secs(10)))
        .unwrap_or_default();
    let found: Vec<PathBuf> = std::env::split_paths(&said).collect();
    service::service_path(&home, &exe, crate::install::tools_dir().as_deref(), &found)
}

fn shell_path(shell: &Path, within: Duration) -> Option<String> {
    use std::io::Read;
    const MARK: &str = "context-machine-path:";
    let mut child = std::process::Command::new(shell)
        // Interactive too: that is where nvm and the like put themselves.
        .args([
            "-lic",
            &format!("printf '\\n%s%s\\n' '{MARK}' \"$PATH\"; exit"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut text = vec![];
        let _ = out.read_to_end(&mut text);
        let _ = tx.send(String::from_utf8_lossy(&text).into_owned());
    });
    let said = rx.recv_timeout(within);
    let _ = child.kill();
    let _ = child.wait();
    said.ok()?
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix(MARK).map(str::to_string))
}

/// How long to wait before starting the two again after they ended this many times: 5 seconds, doubling to 5 minutes.
fn pause(failures: u32) -> Duration {
    Duration::from_secs((5u64 << failures.saturating_sub(1).min(6)).min(300))
}

/// Long enough up to call the next end a new one.
const SETTLED: Duration = Duration::from_secs(10 * 60);

/// `context-machine guard`, as root: starts the keeper and the worker, starts them again when either ends, and keeps
/// the program up to date.
pub async fn guard(person: &str, server: bool) -> Result<()> {
    need_root("the system service")?;
    let exe = update::this_exe()?;
    account::only_root_writes(&exe)?;
    let p = places();
    let person =
        account::named(person)?.with_context(|| format!("there is no account {person}"))?;
    let keeper = account::named(p.account)?
        .with_context(|| format!("the account {} is gone; install again", p.account))?;
    if person.uid == 0 || keeper.uid == 0 || person.uid == keeper.uid {
        bail!("the runner needs a person's account and a system account of its own, neither of them root");
    }
    if update::wanted(std::env::var("CONTEXT_MACHINE_AUTO_UPDATE").ok().as_deref()) {
        tokio::spawn(keep_updated(exe.clone()));
    }
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    let stamp = update::stamp(&exe);
    let mut failures = 0;
    loop {
        let since = Instant::now();
        let (mut keep, mut work) = start(&exe, &keeper, &person, &p.state, server)?;
        let stopping = tokio::select! {
            s = keep.wait() => { eprintln!("the keeper ended ({})", how(s)); false }
            s = work.wait() => { eprintln!("the worker ended ({})", how(s)); false }
            _ = term.recv() => true,
            _ = tokio::signal::ctrl_c() => true,
        };
        let follows = if stopping { Duration::ZERO } else { FOLLOWS };
        let unpaired = end_both(&mut keep, &mut work, follows).await;
        // Here, whatever the worker did itself as it heard the goodbye: no run is left by now to write another.
        if unpaired {
            forget_sessions(&exe, &person, server).await;
        }
        if stopping {
            return Ok(());
        }
        if update::stamp(&exe) != stamp {
            eprintln!("starting the new version");
            update::restart(&exe)?;
        }
        failures = if since.elapsed() > SETTLED {
            1
        } else {
            failures + 1
        };
        tokio::select! {
            _ = tokio::time::sleep(pause(failures)) => {}
            _ = term.recv() => return Ok(()),
        }
    }
}

/// How long one half may take to end by itself once the other has.
const FOLLOWS: Duration = Duration::from_secs(3);

/// Ends both halves, and returns whether either ended because Context had ended this computer's pairing. When it has, the
/// two end within moments of each other in either order, and it may be only the second that knows why.
async fn end_both(keep: &mut Child, work: &mut Child, follows: Duration) -> bool {
    let _ = tokio::time::timeout(follows, async {
        let _ = tokio::join!(keep.wait(), work.wait());
    })
    .await;
    tokio::join!(stop(keep), stop(work));
    let (keep, work) = tokio::join!(keep.wait(), work.wait());
    [keep, work].into_iter().any(|status| {
        status.is_ok_and(|status| status.code() == Some(crate::ending::EXIT_GRANT_REFUSED))
    })
}

fn how(status: std::io::Result<std::process::ExitStatus>) -> String {
    status.map_or_else(|e| e.to_string(), |s| s.to_string())
}

fn start(
    exe: &Path,
    keeper: &Account,
    person: &Account,
    state: &Path,
    server: bool,
) -> Result<(Child, Child)> {
    // Neither end has a name: only these two processes ever hold one.
    let (a, b) = std::os::unix::net::UnixStream::pair()?;
    let keep = as_account(exe, keeper, Some(state), keep_args(server))
        .stdin(Stdio::from(OwnedFd::from(a)))
        .spawn()
        .context("start the keeper")?;
    let mut work = as_account(exe, person, None, work_args(server));
    forward_leave_full_runs(
        &mut work,
        std::env::var(BOT_LEAVE_FULL_RUNS).ok().as_deref(),
    );
    if let Some(why) = account::reaches_root(person) {
        eprintln!(
            "bots are off on this computer: {} can reach the runner's key, because {why}",
            person.name
        );
        work.env(REACHES_ROOT, why);
    }
    let work = work
        .stdin(Stdio::from(OwnedFd::from(b)))
        .spawn()
        .context("start the worker")?;
    Ok((keep, work))
}

/// What the worker is told: on a server, to run everything in a box.
fn work_args(server: bool) -> &'static [&'static str] {
    if server {
        &["work", "--server"]
    } else {
        &["work"]
    }
}

/// What the keeper is told: whether this computer is a server comes from root's own service file, never from the worker.
fn keep_args(server: bool) -> &'static [&'static str] {
    if server {
        &["keep", "--server"]
    } else {
        &["keep"]
    }
}

/// Asks it to end, then ends it.
async fn stop(child: &mut Child) {
    if let Some(pid) = child.id() {
        // SAFETY: signalling our own child, not yet waited for.
        unsafe {
            libc::kill(pid as i32, libc::SIGTERM);
        }
        if tokio::time::timeout(Duration::from_secs(10), child.wait())
            .await
            .is_err()
        {
            let _ = child.kill().await;
        }
    }
}

/// Puts a newer version in place. The worker sees it and ends once nothing is under way (`worker_moves_on`).
async fn keep_updated(exe: PathBuf) {
    tokio::time::sleep(update::FIRST_LOOK).await;
    loop {
        match update::fetch_newer(&exe).await {
            Ok(Some(v)) => {
                eprintln!("updated to {v}; restarting once nothing is running");
                return;
            }
            Ok(None) => {}
            Err(e) => eprintln!("update check: {e:#}"),
        }
        tokio::time::sleep(update::EVERY).await;
    }
}

/// In the worker: ends this process once a new version is in place and no run is under way.
pub async fn worker_moves_on(m: crate::machine::Machine) {
    let Ok(exe) = update::this_exe() else { return };
    let stamp = update::stamp(&exe);
    loop {
        tokio::time::sleep(Duration::from_secs(60)).await;
        if update::stamp(&exe) != stamp && m.idle().await {
            eprintln!("a new version is in place");
            std::process::exit(0);
        }
    }
}

/// `service install --system`, as root for `person`: everything between a downloaded program and bots running, in one
/// command. Safe to run again.
pub async fn install(
    person: Option<&str>,
    endpoint: Option<&str>,
    name: Option<&str>,
    server: bool,
) -> Result<()> {
    let platform = service::platform().context("this system has no service the runner knows")?;
    if account::uid() != 0 {
        bail!("this needs an administrator, because it keeps this computer's key in an account of its own, where no bot can read it. Run:\n\n  {INSTALL_COMMAND}\n");
    }
    let sudo_user = std::env::var("SUDO_USER").ok();
    let person = person
        .map(str::to_string)
        .or(sudo_user)
        .filter(|u| u != "root")
        .context("say whose account the work runs in, with --for NAME: it can't be root's")?;
    let person =
        account::named(&person)?.with_context(|| format!("there is no account {person}"))?;
    if let Some(why) = account::reaches_root(&person) {
        bail!("{} can't be used: {why}, so a bot running there could read this computer's key. Use an account without that, with --for NAME.", person.name);
    }
    println!(
        "Setting up this computer for bots. They work in {}'s account.",
        person.name
    );
    println!("This computer's key goes in a separate system account, where no bot can read it. That is what the administrator password is for, and it is asked for only now.");
    if server && platform == Platform::Mac {
        bail!("only a Linux computer can be a server");
    }
    // Installing again never turns a server back into somebody's own computer by leaving a word out.
    let server = if !server && service::system_is_server()? {
        println!("This computer stays a server, as it was set up. To change that, run `service uninstall --system` first.");
        true
    } else {
        server
    };
    let p = places();
    let keeper = account::ensure_system(p.account)?;
    place_program(&update::this_exe()?, &p)?;
    own_folder(&p.state, &keeper)?;
    if !p.state.join("grant").exists() {
        println!();
        let mut args = vec!["pair", "--for-service"];
        for (flag, value) in [("--endpoint", endpoint), ("--name", name)] {
            if let Some(value) = value {
                args.extend([flag, value]);
            }
        }
        let paired = as_account(&p.exe, &keeper, Some(&p.state), &args)
            .stdin(Stdio::null())
            .status()
            .await?;
        if !paired.success() {
            bail!("pairing did not finish; run the same command again");
        }
    }
    // The earlier runner in the person's account: its key was readable all along, so it is given up, not moved.
    let retired = as_account(&p.exe, &person, None, &["retire"])
        .stdin(Stdio::null())
        .status()
        .await
        .is_ok_and(|s| s.success());
    let body = match platform {
        Platform::Linux => service::guard_unit(&p.exe, &person.name, server)?,
        Platform::Mac => service::guard_plist(&p.exe, &person.name, server)?,
    };
    service::start_system(&body)?;
    println!();
    println!("Done. The runner is on, and starts when this computer does.");
    println!("Next, on this computer's page in Context, say whose bots may use it.");
    println!("To remove it: sudo {} forget", p.exe.display());
    if !retired {
        println!("One thing is left: the earlier pairing in {}'s account may still work. See the message above.", person.name);
    }
    Ok(())
}

/// Copies the program where only root can change it.
fn place_program(from: &Path, p: &Places) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = p.exe.parent().context("the program's folder")?;
    // Both, whatever this shell's umask is.
    for d in [p.folder.as_path(), dir] {
        std::fs::create_dir_all(d).with_context(|| format!("make {}", d.display()))?;
        std::fs::set_permissions(d, std::fs::Permissions::from_mode(0o755))?;
    }
    // The folder first: a copy into one somebody else can change would already be lost.
    account::only_root_writes(dir)?;
    if from != p.exe {
        let staged = p.exe.with_extension("new");
        update::copy_program(from, &staged)
            .with_context(|| format!("write {}", staged.display()))?;
        std::fs::rename(&staged, &p.exe)?;
    }
    account::only_root_writes(&p.exe)
}

/// The keeper's folder, which only its account opens. root makes it and never writes inside it.
fn own_folder(dir: &Path, who: &Account) -> Result<()> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    account::only_root_writes(dir.parent().context("the keeper's folder")?)?;
    if let Err(e) = std::fs::create_dir(dir) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(e).with_context(|| format!("make {}", dir.display()));
        }
    }
    let m = std::fs::symlink_metadata(dir)?;
    if !m.is_dir() || (m.uid() != 0 && m.uid() != who.uid) {
        bail!("{} is there already and isn't the runner's", dir.display());
    }
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    std::os::unix::fs::chown(dir, Some(who.uid), Some(who.gid))?;
    Ok(())
}

/// In the person's account, after the system service took over: stops the earlier service, gives its grant back so
/// Context forgets that computer, and deletes its key. When Context doesn't confirm, the grant stays for the next
/// install to try again, and the person is told what is still true: a copy of that key would go on working.
pub async fn retire(state: &State, home: &Path) -> Result<()> {
    if service::is_installed(home) {
        println!("{}", service::uninstall(home)?);
    }
    if state.grant(None).is_ok() {
        let endpoint = crate::default_endpoint(state);
        if !crate::join::give_back(state, &endpoint, 3).await? {
            let _ = std::fs::remove_file(state.dir.join("key"));
            let name = state.machine().name;
            bail!("Context did not confirm that this computer's earlier pairing{} ended. Remove that computer in Context, under Computers: until then, a copy of its key would go on working. Or run the install again to try once more.",
                if name.is_empty() { String::new() } else { format!(", \"{name}\",") });
        }
        crate::join::leave(state, &endpoint).await?;
        println!("This computer's earlier pairing is given up: its key was readable by anything in this account. Its settings in Context start fresh.");
    }
    state.forget()
}

/// On a server the boxes end first, which only the service's file or its command says.
fn forget_args(server: bool) -> &'static [&'static str] {
    if server {
        &["forget-sessions", "--server"]
    } else {
        &["forget-sessions"]
    }
}

/// Deletes the conversations kept for bots (`logins/sessions.rs`). They are in the person's folder, so in their account:
/// root follows no path there.
async fn forget_sessions(exe: &Path, person: &Account, server: bool) -> bool {
    as_account(exe, person, None, forget_args(server))
        .stdin(Stdio::null())
        .status()
        .await
        .is_ok_and(|s| s.success())
}

/// `service uninstall --system`; with `forget`, the pairing and the program go too.
pub async fn uninstall(forget: bool) -> Result<()> {
    if !here() {
        println!("No system service was installed.");
        return Ok(());
    }
    need_root("removing the system service")?;
    // Read before the service's file goes. A half-done install has none.
    let said = service::system_person();
    let guessed = said.is_none();
    let person = said.or_else(|| std::env::var("SUDO_USER").ok());
    let server = service::system_is_server().unwrap_or(false);
    service::stop_system()?;
    println!("Stopped the runner and removed the system service.");
    if !forget {
        return Ok(());
    }
    let p = places();
    let person = person.and_then(|name| account::named(&name).ok().flatten());
    let forgotten = match person.filter(|who| who.uid != 0) {
        Some(who) if p.exe.exists() => forget_sessions(&p.exe, &who, server).await,
        _ => false,
    };
    // Whoever typed `sudo` need not be who the runs worked as (`--for`).
    if guessed || !forgotten {
        println!("Conversations kept for bots may be left in .context-machine, in the home folder of the account they worked in. Delete its folders codex-sessions and boxes too.");
    }
    if let Some(keeper) = account::named(p.account)? {
        if p.state.exists() && p.exe.exists() {
            let left = as_account(&p.exe, &keeper, Some(&p.state), &["leave"])
                .stdin(Stdio::null())
                .status()
                .await;
            if !left.is_ok_and(|s| s.success()) {
                println!("Remove this computer in Context too, under Computers.");
            }
        }
    }
    let _ = std::fs::remove_dir_all(&p.state);
    let _ = std::fs::remove_dir_all(&p.folder);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wait_grows_to_five_minutes() {
        assert_eq!(pause(1), Duration::from_secs(5));
        assert_eq!(pause(2), Duration::from_secs(10));
        assert_eq!(pause(40), Duration::from_secs(300));
    }

    #[test]
    fn the_workers_leave_full_runs_switch_is_forwarded_normalized() {
        for (given, want) in [
            (None, "0"),
            (Some("0"), "0"),
            (Some("1"), "1"),
            (Some("true"), "0"),
            (Some(" 1"), "0"),
            (Some(""), "0"),
        ] {
            let mut cmd = Command::new("true");
            cmd.env_clear();
            forward_leave_full_runs(&mut cmd, given);
            let set: Vec<_> = cmd.as_std().get_envs().collect();
            assert_eq!(
                set.len(),
                1,
                "only BOT_LEAVE_FULL_RUNS is forwarded, never the rest of root's environment"
            );
            assert_eq!(set[0].0.to_str(), Some(BOT_LEAVE_FULL_RUNS));
            assert_eq!(
                set[0].1.and_then(|value| value.to_str()),
                Some(want),
                "{given:?}"
            );
        }
    }

    // Threat: "conversations stay on a computer that was unpaired". Seen on a Mac: the worker saw the keeper's end of
    // their pair close and ended before the keeper, with nothing to say of why.
    #[tokio::test]
    async fn either_half_can_say_the_pairing_is_gone_whichever_ends_first() {
        let sh = |line: &str| {
            let mut cmd = Command::new("/bin/sh");
            cmd.args(["-c", line]).kill_on_drop(true).spawn().unwrap()
        };
        let refused = format!("exit {}", crate::ending::EXIT_GRANT_REFUSED);
        let later = format!("sleep 0.5; {refused}");
        for (keep, work, gone) in [
            (&*later, "exit 1", true),
            (&*refused, "sleep 30", true),
            ("sleep 30", &*refused, true),
            ("exit 1", &*refused, true),
            (&*refused, &*refused, true),
            ("exit 1", "exit 1", false),
        ] {
            let (mut k, mut w) = (sh(keep), sh(work));
            // As in `guard`: one of them has ended.
            tokio::select! { _ = k.wait() => {} _ = w.wait() => {} }
            let since = Instant::now();
            assert_eq!(
                end_both(&mut k, &mut w, FOLLOWS).await,
                gone,
                "{keep}, {work}"
            );
            assert!(since.elapsed() < Duration::from_secs(9), "{keep}, {work}");
        }
        // Told to stop, it waits for neither.
        let (mut k, mut w) = (sh("exec sleep 30"), sh("exec sleep 30"));
        let since = Instant::now();
        assert!(!end_both(&mut k, &mut w, Duration::ZERO).await);
        assert!(since.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn a_server_is_said_to_both_halves() {
        assert_eq!(work_args(true), ["work", "--server"]);
        assert_eq!(work_args(false), ["work"]);
        assert_eq!(keep_args(true), ["keep", "--server"]);
        assert_eq!(keep_args(false), ["keep"]);
        assert_eq!(forget_args(true), ["forget-sessions", "--server"]);
        assert_eq!(forget_args(false), ["forget-sessions"]);
    }

    #[test]
    fn the_shells_own_path_is_found_past_what_it_prints() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let shell = d.path().join("sh");
        std::fs::write(
            &shell,
            "#!/bin/sh\necho 'welcome back'\nPATH=/home/x/bin:/bin\nexport PATH\nexec /bin/sh -c \"$2\"\n",
        )
        .unwrap();
        std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            shell_path(&shell, Duration::from_secs(10)).as_deref(),
            Some("/home/x/bin:/bin")
        );
        // One that never answers is given up on.
        std::fs::write(&shell, "#!/bin/sh\nexec sleep 60\n").unwrap();
        let since = Instant::now();
        assert_eq!(shell_path(&shell, Duration::from_millis(300)), None);
        assert!(since.elapsed() < Duration::from_secs(10));
    }

    /// A stand-in Context that gives this answer to every request. Returns its address and how often it was asked.
    fn answering(status: &'static str) -> (String, std::sync::Arc<std::sync::atomic::AtomicU32>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}", l.local_addr().unwrap());
        let asked = std::sync::Arc::<std::sync::atomic::AtomicU32>::default();
        let count = asked.clone();
        std::thread::spawn(move || {
            while let Ok((mut s, _)) = l.accept() {
                let _ = s.read(&mut [0u8; 4096]);
                count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let _ = write!(
                    s,
                    "HTTP/1.1 {status}\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{{}}"
                );
            }
        });
        (at, asked)
    }

    // Threat: "the install says the old key is dead while it still works".
    #[tokio::test]
    async fn an_earlier_pairing_is_given_up_only_when_context_says_so() {
        for (status, given) in [
            ("200 OK", true),
            ("401 Unauthorized", true),
            ("500 Internal Server Error", false),
        ] {
            let d = tempfile::tempdir().unwrap();
            let state = State::open(Some(d.path().join("s"))).unwrap();
            let (at, asked) = answering(status);
            state.public_key().unwrap();
            crate::state::write_private(&state.dir.join("grant"), b"cmg_made-up").unwrap();
            let machine = serde_json::json!({ "machineId": "m_1", "endpoint": at, "name": "old mac", "socketUrl": "" });
            crate::state::write_private(
                &state.dir.join("machine.json"),
                machine.to_string().as_bytes(),
            )
            .unwrap();
            let said = retire(&state, d.path()).await;
            assert_eq!(said.is_ok(), given, "{status}: {said:?}");
            assert!(!state.dir.join("key").exists(), "{status}");
            // Kept for the next install to try again.
            assert_eq!(state.dir.join("grant").exists(), !given, "{status}");
            if let Err(e) = said {
                assert!(asked.load(std::sync::atomic::Ordering::SeqCst) >= 3);
                let words = format!("{e:#}");
                assert!(
                    words.contains("\"old mac\"") && words.contains("Remove that computer"),
                    "{words}"
                );
            }
        }
    }
}
