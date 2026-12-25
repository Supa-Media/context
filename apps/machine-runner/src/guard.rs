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
pub fn leave_root(name: &str) -> Result<()> {
    need_root("--as")?;
    let who = account::named(name)?.with_context(|| format!("there is no account {name}"))?;
    account::become_account(&who)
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
pub async fn guard(person: &str) -> Result<()> {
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
        let (mut keep, mut work) = start(&exe, &keeper, &person, &p.state)?;
        let stopping = tokio::select! {
            s = keep.wait() => { eprintln!("the keeper ended ({})", how(s)); false }
            s = work.wait() => { eprintln!("the worker ended ({})", how(s)); false }
            _ = term.recv() => true,
            _ = tokio::signal::ctrl_c() => true,
        };
        tokio::join!(stop(&mut keep), stop(&mut work));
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

fn how(status: std::io::Result<std::process::ExitStatus>) -> String {
    status.map_or_else(|e| e.to_string(), |s| s.to_string())
}

fn start(exe: &Path, keeper: &Account, person: &Account, state: &Path) -> Result<(Child, Child)> {
    // Neither end has a name: only these two processes ever hold one.
    let (a, b) = std::os::unix::net::UnixStream::pair()?;
    let keep = as_account(exe, keeper, Some(state), &["keep"])
        .stdin(Stdio::from(OwnedFd::from(a)))
        .spawn()
        .context("start the keeper")?;
    let mut work = as_account(exe, person, None, &["work"]);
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
    let p = places();
    let keeper = account::ensure_system(p.account)?;
    place_program(&update::this_exe()?, &p.exe)?;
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
    let _ = as_account(&p.exe, &person, None, &["retire"])
        .stdin(Stdio::null())
        .status()
        .await;
    let body = match platform {
        Platform::Linux => service::guard_unit(&p.exe, &person.name)?,
        Platform::Mac => service::guard_plist(&p.exe, &person.name)?,
    };
    service::start_system(&body)?;
    println!();
    println!("Done. The runner is on, and starts when this computer does.");
    println!("Next, on this computer's page in Context, say whose bots may use it.");
    Ok(())
}

/// Copies the program where only root can change it.
fn place_program(from: &Path, to: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let dir = to.parent().context("the program's folder")?;
    std::fs::create_dir_all(dir).with_context(|| format!("make {}", dir.display()))?;
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o755))?;
    // The folder first: a copy into one somebody else can change would already be lost.
    account::only_root_writes(dir)?;
    if from != to {
        let staged = to.with_extension("new");
        let _ = std::fs::remove_file(&staged);
        std::fs::copy(from, &staged).with_context(|| format!("write {}", staged.display()))?;
        std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o755))?;
        std::fs::rename(&staged, to)?;
    }
    account::only_root_writes(to)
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
/// Context forgets that computer, and deletes its key.
pub async fn retire(state: &State, home: &Path) -> Result<()> {
    if service::is_installed(home) {
        println!("{}", service::uninstall(home)?);
    }
    if state.grant(None).is_ok() {
        let endpoint = crate::default_endpoint(state);
        crate::join::leave(state, &endpoint).await?;
        println!("This computer's earlier pairing is given up: its key was readable by anything in this account. Its settings in Context start fresh.");
    }
    state.forget()
}

/// `service uninstall --system`; with `forget`, the pairing and the program go too.
pub async fn uninstall(forget: bool) -> Result<()> {
    if !here() {
        println!("No system service was installed.");
        return Ok(());
    }
    need_root("removing the system service")?;
    service::stop_system()?;
    println!("Stopped the runner and removed the system service.");
    if !forget {
        return Ok(());
    }
    let p = places();
    if let Some(keeper) = account::named(p.account)? {
        if p.state.exists() && p.exe.exists() {
            let _ = as_account(&p.exe, &keeper, Some(&p.state), &["leave"])
                .stdin(Stdio::null())
                .status()
                .await;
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
}
