//! Asking this computer about itself, and keeping it awake.

use std::collections::HashSet;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

pub trait Computer: Send + 'static {
    /// Its own name, like "Ada's MacBook Pro".
    fn name(&self) -> String;
    /// A computer with no battery is on mains.
    fn on_mains(&self) -> bool;
    /// Keeps it from sleeping until what is returned is dropped. `None` when it could not.
    fn hold_awake(&self) -> Option<Box<dyn Hold>>;
}

/// Keeps the computer awake until it is dropped, or until it ends by itself.
pub trait Hold: Send {
    /// `false` once nothing holds any more: the program that did was refused or ended.
    fn holds(&mut self) -> bool {
        true
    }
}

pub struct ThisComputer;

/// Runs a command for its output, without a shell, and stops waiting after `limit`.
pub(crate) fn output(command: &mut Command, limit: Duration) -> Option<String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (tell, heard) = std::sync::mpsc::channel();
    // On a thread, so a command that starts something of its own and leaves the pipe open cannot hold this up.
    std::thread::spawn(move || {
        let mut text = String::new();
        let read = std::io::Read::read_to_string(&mut stdout, &mut text);
        let _ = tell.send(read.is_ok().then_some(text));
    });
    let end = Instant::now() + limit;
    let text = heard.recv_timeout(limit).ok().flatten();
    while text.is_some() && Instant::now() < end {
        match child.try_wait().ok()? {
            Some(status) => return text.filter(|_| status.success()),
            None => std::thread::sleep(Duration::from_millis(5)),
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    None
}

struct Holder(Child);

impl Hold for Holder {
    fn holds(&mut self) -> bool {
        matches!(self.0.try_wait(), Ok(None))
    }
}

impl Drop for Holder {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

impl Computer for ThisComputer {
    fn name(&self) -> String {
        let mut ask = if cfg!(target_os = "macos") {
            let mut ask = Command::new("/usr/sbin/scutil");
            ask.args(["--get", "ComputerName"]);
            ask
        } else {
            Command::new("hostname")
        };
        output(&mut ask, Duration::from_secs(5)).unwrap_or_default()
    }

    fn on_mains(&self) -> bool {
        if cfg!(target_os = "macos") {
            let mut ask = Command::new("/usr/bin/pmset");
            let said = output(ask.args(["-g", "batt"]), Duration::from_secs(5));
            return said.is_none_or(|said| !said.contains("Battery Power"));
        }
        linux_on_mains(Path::new("/sys/class/power_supply"))
    }

    fn hold_awake(&self) -> Option<Box<dyn Hold>> {
        let me = std::process::id().to_string();
        let mut hold = if cfg!(target_os = "macos") {
            // Tied to this process, so a crash does not leave the Mac awake for ever.
            let mut hold = Command::new("/usr/bin/caffeinate");
            hold.args(["-i", "-w", &me]);
            hold
        } else {
            let mut hold = Command::new("systemd-inhibit");
            hold.args([
                "--what=idle:sleep",
                "--who=Context",
                "--why=Context is used from your other devices",
                "tail",
                "--pid",
                &me,
                "-f",
                "/dev/null",
            ]);
            hold
        };
        let child = hold
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        Some(Box::new(Holder(child.ok()?)))
    }
}

fn linux_on_mains(root: &Path) -> bool {
    let read = |path: &Path| std::fs::read_to_string(path).unwrap_or_default();
    let mut battery = false;
    for supply in std::fs::read_dir(root).into_iter().flatten().flatten() {
        match read(&supply.path().join("type")).trim() {
            "Mains" | "USB" if read(&supply.path().join("online")).trim() == "1" => return true,
            // A wireless mouse has a battery of its own, and says it is a device's.
            "Battery" => battery |= read(&supply.path().join("scope")).trim() != "Device",
            _ => {}
        }
    }
    !battery
}

/// The PATH of the person's login shell. An app opened from the Finder has only `/usr/bin:/bin:/usr/sbin:/sbin`, where
/// nobody's `claude` is. Can take seconds, because it runs their whole profile.
pub fn login_path() -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let shell = std::env::var("SHELL").ok();
    let shell = shell
        .filter(|s| s.starts_with('/'))
        .unwrap_or_else(|| "/bin/zsh".into());
    let mut ask = Command::new(shell);
    // Marked, because a profile that prints a greeting prints it here too.
    ask.args(["-lc", r#"printf '\n<path>%s</path>' "$PATH""#]);
    let said = output(&mut ask, Duration::from_secs(5))?;
    let path = said.rsplit_once("<path>")?.1.strip_suffix("</path>")?;
    Some(path.to_owned())
}

/// The login shell's PATH, then where the two tools' own installers put them, then what this app was given.
pub fn runner_path(login: Option<&str>, home: &str, inherited: Option<&str>) -> String {
    let known = [
        ".local/bin",
        ".claude/local",
        "/opt/homebrew/bin",
        "/usr/local/bin",
        ".npm-global/bin",
        ".bun/bin",
        ".volta/bin",
    ]
    .map(|dir| match dir.starts_with('/') {
        true => dir.to_owned(),
        false => format!("{home}/{dir}"),
    });
    let split = |path: Option<&str>| -> Vec<String> {
        let entries = path.unwrap_or_default().split(':');
        entries.map(|dir| dir.trim().to_owned()).collect()
    };
    let mut seen = HashSet::new();
    let all = split(login)
        .into_iter()
        .chain(known)
        .chain(split(inherited));
    // A relative entry would run whatever is in the folder Tex is working in.
    let good: Vec<_> = all
        .filter(|dir| dir.starts_with('/') && seen.insert(dir.clone()))
        .collect();
    good.join(":")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_runner_looks_where_a_shell_would() {
        let path = runner_path(
            Some("/Users/a/.nvm/bin:/usr/bin"),
            "/Users/a",
            Some("/usr/bin:/sbin:rel:"),
        );
        let dirs: Vec<_> = path.split(':').collect();
        assert_eq!(dirs[0], "/Users/a/.nvm/bin");
        assert!(dirs.contains(&"/Users/a/.local/bin") && dirs.contains(&"/opt/homebrew/bin"));
        assert!(dirs.contains(&"/sbin") && dirs.iter().all(|dir| dir.starts_with('/')));
        assert_eq!(dirs.iter().filter(|dir| **dir == "/usr/bin").count(), 1);
    }

    #[test]
    fn a_command_that_never_answers_is_given_up_on() {
        let limit = Duration::from_millis(100);
        assert_eq!(
            output(Command::new("echo").arg("hi"), limit * 50).unwrap(),
            "hi\n"
        );
        assert_eq!(output(&mut Command::new("false"), limit * 50), None);
        let began = Instant::now();
        assert_eq!(output(Command::new("sleep").arg("20"), limit), None);
        assert!(began.elapsed() < limit * 50);
    }

    #[test]
    fn a_computer_with_no_battery_is_on_mains() {
        let dir = tempfile::tempdir().unwrap();
        let supply = |name: &str, kind: &str, online: &str| {
            std::fs::create_dir_all(dir.path().join(name)).unwrap();
            std::fs::write(dir.path().join(name).join("type"), kind).unwrap();
            std::fs::write(dir.path().join(name).join("online"), online).unwrap();
        };
        assert!(linux_on_mains(dir.path()));
        supply("hidpp_battery_0", "Battery\n", "");
        std::fs::write(dir.path().join("hidpp_battery_0/scope"), "Device\n").unwrap();
        assert!(linux_on_mains(dir.path()));
        supply("BAT0", "Battery\n", "");
        supply("AC", "Mains\n", "0\n");
        assert!(!linux_on_mains(dir.path()));
        supply("AC", "Mains\n", "1\n");
        assert!(linux_on_mains(dir.path()));
    }

    #[cfg(unix)]
    #[test]
    fn a_hold_whose_program_ended_holds_no_more() {
        let run =
            |program: &str, wait: &str| Holder(Command::new(program).arg(wait).spawn().unwrap());
        assert!(run("sleep", "60").holds());
        let mut ended = run("sleep", "0");
        let limit = Instant::now() + Duration::from_secs(10);
        while ended.holds() {
            assert!(Instant::now() < limit);
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}
