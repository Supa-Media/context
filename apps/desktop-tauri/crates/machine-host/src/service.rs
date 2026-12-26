//! The runner's own system service (`context-machine service install --system`), which does this app's work once it is
//! set up on this computer.

use crate::computer::output;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

/// Where the runner puts it (`system_unit_path` in `apps/machine-runner/src/service.rs`).
const FILE: &str = if cfg!(target_os = "macos") {
    "/Library/LaunchDaemons/lc.context.machine.system.plist"
} else {
    "/etc/systemd/system/context-machine.service"
};

/// launchd's name for it (`SYSTEM_LABEL` in the same file).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const LAUNCHD: &str = "system/lc.context.machine.system";

/// Whether its file is here and names this person. There is one for a whole computer, so on one that several people
/// share it can be somebody else's, and then this app goes on as before. The file alone does not say that the
/// service runs: an install or an uninstall that stopped half way can leave it.
pub fn service_works_for_me() -> bool {
    set_up_for_me(Path::new(FILE))
}

fn set_up_for_me(file: &Path) -> bool {
    let Some(person) = person_in(file) else {
        return false;
    };
    let me = output(
        Command::new("/usr/bin/id").arg("-un"),
        Duration::from_secs(5),
    );
    me.is_some_and(|me| me.trim() == person)
}

/// The same, and the system has it too. A test build asks this (`app/src/machine.rs`).
pub fn service_runs_for_me() -> bool {
    runs(Path::new(FILE), loaded)
}

/// [`service_runs_for_me`], with the file and the system's answer given. For `tests/service.rs`.
#[doc(hidden)]
pub fn runs(file: &Path, loaded: impl FnOnce() -> bool) -> bool {
    set_up_for_me(file) && loaded()
}

/// Asked without an administrator. No answer counts as not loaded.
#[cfg(target_os = "macos")]
fn loaded() -> bool {
    // It is loaded or `print` fails. A loaded one is kept alive, so between two runs of it counts as well.
    output(
        Command::new("/bin/launchctl").args(["print", LAUNCHD]),
        Duration::from_secs(5),
    )
    .is_some()
}

/// Asked without an administrator. No answer counts as not loaded.
#[cfg(not(target_os = "macos"))]
fn loaded() -> bool {
    let unit = FILE.rsplit('/').next().unwrap_or(FILE);
    let state = output(
        Command::new("systemctl").args(["show", "--property=ActiveState", "--value", unit]),
        Duration::from_secs(5),
    );
    state.is_some_and(|state| is_up(&state))
}

/// systemd's `activating` includes the wait before it starts a service again.
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn is_up(state: &str) -> bool {
    matches!(state.trim(), "active" | "activating" | "reloading")
}

fn person_in(file: &Path) -> Option<String> {
    says_person(&std::fs::read_to_string(file).ok()?)
}

/// The name after `--for`: a word of systemd's command, or launchd's next `<string>`.
fn says_person(body: &str) -> Option<String> {
    let mut lines = body.lines().map(str::trim);
    let command = lines.clone().find(|l| l.starts_with("ExecStart="));
    let name = match command {
        Some(command) => command.split_once(" --for ")?.1.split(' ').next()?,
        None => {
            lines.find(|l| *l == "<string>--for</string>")?;
            let next = lines.next()?;
            next.strip_prefix("<string>")?.strip_suffix("</string>")?
        }
    };
    (!name.is_empty()).then(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whose_it_is_is_read_from_either_kind_of_file() {
        let launchd = "<array>\n  <string>/x/context-machine</string>\n  <string>guard</string>\n  <string>--for</string>\n  <string>ada</string>\n</array>";
        assert_eq!(says_person(launchd).as_deref(), Some("ada"));
        let systemd = "[Service]\nExecStart=\"/x/context-machine\" guard --for ada --server\n";
        assert_eq!(says_person(systemd).as_deref(), Some("ada"));
        for other in [
            "",
            "ExecStart=/x/context-machine run",
            "<string>--for</string>",
        ] {
            assert_eq!(says_person(other), None, "{other}");
        }
    }

    #[test]
    fn a_service_systemd_has_up_or_is_bringing_up_counts() {
        for up in ["active\n", "activating\n", "reloading\n"] {
            assert!(is_up(up), "{up}");
        }
        for down in ["inactive\n", "failed\n", "deactivating\n", ""] {
            assert!(!is_up(down), "{down}");
        }
    }

    /// The runner is another crate, in another workspace, so the names they share are held here.
    #[test]
    fn it_is_looked_for_where_the_runner_puts_it() {
        let runner = include_str!("../../../../machine-runner/src/service.rs");
        let (folder, name) = FILE.rsplit_once('/').unwrap();
        assert!(runner.contains(&format!("Path::new(\"{folder}\")")));
        let name = name.strip_suffix(".plist").unwrap_or(name);
        assert!(runner.contains(&format!("\"{name}\"")), "{name}");
        assert!(runner.contains("\"--for\"") || runner.contains(" --for "));
        if let Some(label) = LAUNCHD.strip_prefix("system/") {
            assert!(runner.contains(&format!("\"{label}\"")), "{label}");
        }
    }
}
