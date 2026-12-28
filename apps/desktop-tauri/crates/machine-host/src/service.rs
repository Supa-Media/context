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

/// Whether it is here and works for this person. There is one for a whole computer, so on one that several people
/// share it can be somebody else's, and then this app goes on as before.
pub fn service_works_for_me() -> bool {
    let Some(person) = person_in(Path::new(FILE)) else {
        return false;
    };
    let me = output(
        Command::new("/usr/bin/id").arg("-un"),
        Duration::from_secs(5),
    );
    me.is_some_and(|me| me.trim() == person)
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

    /// The runner is another crate, in another workspace, so the names they share are held here.
    #[test]
    fn it_is_looked_for_where_the_runner_puts_it() {
        let runner = include_str!("../../../../machine-runner/src/service.rs");
        let (folder, name) = FILE.rsplit_once('/').unwrap();
        assert!(runner.contains(&format!("Path::new(\"{folder}\")")));
        let name = name.strip_suffix(".plist").unwrap_or(name);
        assert!(runner.contains(&format!("\"{name}\"")), "{name}");
        assert!(runner.contains("\"--for\"") || runner.contains(" --for "));
    }
}
