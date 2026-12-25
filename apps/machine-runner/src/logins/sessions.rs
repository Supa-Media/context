//! Codex's sessions for runs on an environment's ChatGPT sign-in, kept so a later part of the same work goes on where
//! the last one stopped. Everything else in a run's made-up home goes with the run, its sign-in first of all.
//!
//! A run that starts anew gets a folder of its own, and one that resumes gets the folder its session is in. So a run sees
//! the sessions it follows on from and no other bot's or helper's.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const FOLDER: &str = "codex-sessions";
/// One nobody has resumed for this long is deleted when the next is made.
const KEPT_FOR: Duration = Duration::from_secs(30 * 24 * 60 * 60);

pub fn root(state_dir: &Path) -> PathBuf {
    state_dir.join(FOLDER)
}

/// All of them, once the computer is unpaired. Every way it can be unpaired ends here, in the account the runs work in:
/// whatever else is kept of a run's conversation goes here too.
pub fn forget(state_dir: &Path) {
    let _ = std::fs::remove_dir_all(root(state_dir));
    crate::boxes::forget(state_dir);
}

/// Links the run's folder of sessions into its Codex home. Without a link (Windows has none for everyone) the run works
/// the same and its session can't be resumed.
pub fn link(root: &Path, resume: Option<&str>, home: &Path) -> std::io::Result<()> {
    if !cfg!(unix) {
        return Ok(());
    }
    let found = resume.and_then(|id| holding(root, id));
    let kept = found.unwrap_or_else(|| {
        sweep(root, SystemTime::now());
        root.join(uuid::Uuid::new_v4().to_string())
    });
    for dir in [root, &kept] {
        crate::state::make_private_dir(dir).map_err(std::io::Error::other)?;
    }
    // When it was last used, which `sweep` goes by.
    let _ = std::fs::write(kept.join(USED), b"");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&kept, home.join("sessions"))?;
    Ok(())
}

const USED: &str = ".used";

/// The folder that has session `id`, by the name Codex gives its file: `<year>/<month>/<day>/rollout-<time>-<id>.jsonl`.
fn holding(root: &Path, id: &str) -> Option<PathBuf> {
    if id.is_empty() {
        return None;
    }
    let ending = format!("-{id}.jsonl");
    folders(root).find(|kept| has(kept, &ending, 3))
}

fn has(dir: &Path, ending: &str, deeper: u8) -> bool {
    entries(dir).any(|entry| match entry.file_type() {
        Ok(kind) if kind.is_dir() => deeper > 0 && has(&entry.path(), ending, deeper - 1),
        Ok(kind) => kind.is_file() && entry.file_name().to_string_lossy().ends_with(ending),
        Err(_) => false,
    })
}

fn sweep(root: &Path, now: SystemTime) {
    for kept in folders(root) {
        let used = std::fs::metadata(kept.join(USED)).and_then(|file| file.modified());
        let old = used.is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age > KEPT_FOR));
        if old {
            let _ = std::fs::remove_dir_all(kept);
        }
    }
}

fn folders(root: &Path) -> impl Iterator<Item = PathBuf> {
    entries(root)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path())
}

fn entries(dir: &Path) -> impl Iterator<Item = std::fs::DirEntry> {
    std::fs::read_dir(dir).into_iter().flatten().flatten()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// A run that leaves session `id`, and what it saw when it started.
    fn run(root: &Path, resume: Option<&str>, id: &str) -> Vec<String> {
        let home = tempfile::tempdir().unwrap();
        link(root, resume, home.path()).unwrap();
        let day = home.path().join("sessions/2026/12/25");
        let mut seen: Vec<String> = entries(&day)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        seen.sort();
        std::fs::create_dir_all(&day).unwrap();
        std::fs::write(
            day.join(format!("rollout-2026-12-25T03-00-00-{id}.jsonl")),
            "{}",
        )
        .unwrap();
        seen
    }

    // Threat: "a helper reads what another bot's session was about".
    #[test]
    fn a_run_sees_the_session_it_resumes_and_no_other() {
        let d = tempfile::tempdir().unwrap();
        let root = root(d.path());
        assert!(run(&root, None, "one").is_empty());
        assert!(run(&root, None, "two").is_empty());
        let one = "rollout-2026-12-25T03-00-00-one.jsonl";
        assert_eq!(run(&root, Some("one"), "one"), [one]);
        for unknown in ["", "gone", "ne", "../one"] {
            assert!(run(&root, Some(unknown), "x").is_empty(), "{unknown}");
        }
        crate::state::check_private(&root).unwrap();
    }

    #[test]
    fn one_nobody_resumed_for_a_month_goes_and_no_other() {
        let d = tempfile::tempdir().unwrap();
        let root = root(d.path());
        run(&root, None, "one");
        let day = Duration::from_secs(24 * 60 * 60);
        sweep(&root, SystemTime::now() + 29 * day);
        assert!(holding(&root, "one").is_some());
        sweep(&root, SystemTime::now() + 31 * day);
        assert!(holding(&root, "one").is_none());
    }
}
