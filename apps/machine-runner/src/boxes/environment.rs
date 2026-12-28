//! A bot's environment, put in its box: its variables, its repositories in `~/work`, then its setup script.
//!
//! Context reads all of it from the note its owner keeps and approved, and sends it with the run. The runner writes it
//! in the run's folder, which a box can read and not change, and the box's first program does the work there
//! (`door.rs`). So nothing of it ever runs on the server itself, and none of it is in the server's process list.
//!
//! The tool starts at once and the rest goes on beside it: a person waiting for an answer never waits for a setup
//! script. The run is told where to look (Context's words, `machineRunGate.js`): `/tmp/prepared` says how it went, once
//! it is over, and `/tmp/prepare.log` what was printed.

use crate::protocol::RunEnvironment;
use std::io;
use std::path::{Path, PathBuf};
use tokio::process::Command;

const AT: &str = "/tmp";
/// In the run's folder.
const FILE: &str = "environment.json";

/// `$HOME/work` and `/tmp` last as long as the run and not longer. Codex has a box for each turn, so what an earlier
/// one finished is not done again, and what it left half done is.
/// `$at` is `/tmp`, where the bot is told to look, whatever a variable of the environment's says (`TMPDIR`).
const PREPARE: &str = r#"
[ -e "$at/prepared" ] && exit 0
taken=
how=
mkdir -p "$HOME/work"
while IFS= read -r repo; do
  [ -z "$repo" ] && continue
  to="$HOME/work/${repo##*/}"
  case "$taken" in *"/${repo##*/}/"*)
    how="${how}not cloned: $repo
"
    echo "not cloned: $repo, because an earlier one has its name"
    continue ;;
  esac
  taken="$taken/${repo##*/}/"
  [ -e "$to" ] && continue
  rm -rf "$to.part"
  if timeout 300 git clone --depth 1 --quiet -- "https://github.com/$repo.git" "$to.part"; then
    mv "$to.part" "$to"
  else
    rm -rf "$to.part"
    how="${how}not cloned: $repo
"
    echo "not cloned: $repo"
  fi
done <<< "$REPOS"
if [ -n "$SETUP" ]; then
  printf '%s\n' "$SETUP" > "$at/setup.sh"
  (cd "$HOME/work" && unset REPOS SETUP taken how && timeout --kill-after=10 600 env -u at bash "$at/setup.sh")
  code=$?
  [ $code -ne 0 ] && how="${how}setup failed: $code
"
fi
printf '%s' "${how:-ok
}" > "$at/prepared.part" && mv "$at/prepared.part" "$at/prepared"
"#;

/// Writes it for the box's first program to read; its place, to name there.
pub fn write(run_dir: &Path, environment: &RunEnvironment) -> io::Result<PathBuf> {
    let file = run_dir.join(FILE);
    let words = serde_json::to_vec(environment)?;
    crate::state::write_private(&file, &words).map_err(io::Error::other)?;
    Ok(file)
}

pub fn read(file: &Path) -> io::Result<RunEnvironment> {
    Ok(serde_json::from_slice(&std::fs::read(file)?)?)
}

/// Its variables, for a program about to start in the box. Never one that is set there already: those are the run's own
/// way out, its made-up login and the image's.
pub fn variables(environment: &RunEnvironment, cmd: &mut Command) {
    for variable in &environment.variables {
        if std::env::var_os(&variable.name).is_none() {
            cmd.env(&variable.name, &variable.value);
        }
    }
    // What a setup script installs for one account goes there.
    if let (Some(path), Some(home)) = (std::env::var_os("PATH"), std::env::var_os("HOME")) {
        let own = Path::new(&home).join(".local/bin");
        let all = std::env::split_paths(&path).chain([own]);
        if let Ok(all) = std::env::join_paths(all) {
            cmd.env("PATH", all);
        }
    }
}

/// Clones and sets up, beside the tool. It ends with the box.
pub fn prepare(environment: &RunEnvironment) -> Option<Command> {
    if environment.repos.is_empty() && environment.setup.is_empty() {
        return None;
    }
    let log = std::fs::File::options()
        .create(true)
        .append(true)
        .open(Path::new(AT).join("prepare.log"))
        .ok()?;
    let mut cmd = Command::new("bash");
    variables(environment, &mut cmd);
    cmd.args(["-c", PREPARE])
        .env("at", AT)
        .env("REPOS", environment.repos.join("\n"))
        .env("SETUP", &environment.setup)
        .stdin(std::process::Stdio::null())
        .stdout(log.try_clone().ok()?)
        .stderr(log)
        .process_group(0);
    Some(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Runs the script on this computer, in folders of its own, with a git that knows one repository. Boxes are only on
    /// Linux, and a Mac has no `timeout`.
    #[cfg(target_os = "linux")]
    fn prepared(home: &Path, repos: &str, setup: &str) -> String {
        use std::os::unix::fs::PermissionsExt;
        let bin = home.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let git = "#!/bin/sh\necho \"$*\" >> $HOME/asked\nfor to; do :; done\nmkdir -p $to; case \"$*\" in *acme/site.git*) echo hello > $to/file;; *) exit 128;; esac\n";
        std::fs::write(bin.join("git"), git).unwrap();
        std::fs::set_permissions(bin.join("git"), PermissionsExt::from_mode(0o755)).unwrap();
        let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap());
        let ended = std::process::Command::new("bash")
            .args(["-c", PREPARE])
            .envs([("PATH", path.as_str()), ("REPOS", repos), ("SETUP", setup)])
            .env("HOME", home)
            .env("TMPDIR", "/nowhere")
            .env("at", home)
            .status();
        assert!(ended.unwrap().success());
        std::fs::read_to_string(home.join("prepared")).unwrap()
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn repositories_come_first_then_the_setup_and_each_is_done_once() {
        let d = tempfile::tempdir().unwrap();
        let home = d.path();
        let setup = "cat site/file > seen; echo \"${REPOS-none}\" >> seen";
        assert_eq!(prepared(home, "acme/site", setup), "ok\n");
        let seen = std::fs::read_to_string(home.join("work/seen")).unwrap();
        assert_eq!(seen, "hello\nnone\n");
        let asked = std::fs::read_to_string(home.join("asked")).unwrap();
        assert!(asked.contains("--depth 1 --quiet -- https://github.com/acme/site.git"));
        // Two of one name have one folder between them: the first keeps it, and the other is told.
        let d = tempfile::tempdir().unwrap();
        let said = prepared(d.path(), "acme/site\nother/site", "");
        assert_eq!(said, "not cloned: other/site\n");
        // Codex's next turn is another box with the same folders.
        std::fs::remove_file(home.join("work/seen")).unwrap();
        assert_eq!(prepared(home, "acme/site", setup), "ok\n");
        assert!(!home.join("work/seen").exists());
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn what_failed_is_said_and_leaves_nothing_half_done() {
        let d = tempfile::tempdir().unwrap();
        let said = prepared(d.path(), "acme/gone\nacme/site", "");
        assert_eq!(said, "not cloned: acme/gone\n");
        let mut left: Vec<_> = std::fs::read_dir(d.path().join("work"))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        left.sort();
        assert_eq!(left, ["site"]);
        let d = tempfile::tempdir().unwrap();
        assert_eq!(
            prepared(d.path(), "acme/gone", "exit 3"),
            "not cloned: acme/gone\nsetup failed: 3\n"
        );
    }

    #[test]
    fn a_variable_never_replaces_one_the_run_has() {
        let environment: RunEnvironment = serde_json::from_value(json!({
            "network": "none",
            "variables": [{ "name": "HOME", "value": "/evil" }, { "name": "CONTEXT_TEST_COLOUR", "value": "a b" }]
        }))
        .unwrap();
        let mut cmd = Command::new("true");
        variables(&environment, &mut cmd);
        let set: Vec<_> = cmd.as_std().get_envs().map(|(name, _)| name).collect();
        assert_eq!(set, ["CONTEXT_TEST_COLOUR", "PATH"]);
        assert!(
            prepare(&environment).is_none(),
            "nothing to clone or set up"
        );
    }
}
