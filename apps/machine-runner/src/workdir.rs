//! Where a job's Claude Code or Codex starts: plainly, in the person's own
//! folder, as if they had opened a terminal there and typed `claude` (owner,
//! 2026-11-04: "I want to use it as a way to run claude code remotely ... if I
//! started claude code in any directory it pretty much can do anything").
//!
//! When the job names a repository that is already under the folder, the tool
//! starts in that checkout. When it is not, the tool starts in the folder
//! itself and is told the name, so it can clone it there; a missing repo never
//! stops a run. A folder that no longer exists starts in the allowed root
//! instead, and the repository is looked for under that root. Nothing is
//! copied, no worktree or branch is made, and nothing is removed when the run
//! ends.

use std::path::{Path, PathBuf};

/// `owner/name` from a repository's origin remote, for the facts and for
/// finding the repo an assignment names.
pub fn origin_repo(dir: &Path) -> Option<String> {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["remote", "get-url", "origin"])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    repo_from_url(String::from_utf8_lossy(&out.stdout).trim())
}

/// `git@github.com:Supa-Media/context.git` and
/// `https://github.com/Supa-Media/context` are both `Supa-Media/context`.
pub fn repo_from_url(url: &str) -> Option<String> {
    let path = url.trim_end_matches('/').trim_end_matches(".git");
    let mut parts = path.rsplit(['/', ':']);
    let name = parts.next()?;
    let owner = parts.next()?;
    (!name.is_empty() && !owner.is_empty() && !owner.contains('@'))
        .then(|| format!("{owner}/{name}"))
}

/// The repository an assignment names, under its folder: the folder itself or
/// one or two levels down, matched by origin (`owner/name`) or folder name.
/// Only ever inside the allowed root.
pub fn find_repo(root: &Path, folder: &Path, repo: &str) -> Option<PathBuf> {
    let short = repo.rsplit('/').next().unwrap_or(repo);
    let matches = |dir: &Path| {
        dir.join(".git").exists()
            && (origin_repo(dir).is_some_and(|o| o.eq_ignore_ascii_case(repo))
                || dir
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(short)))
    };
    let mut queue = vec![(folder.to_path_buf(), 0)];
    while let Some((dir, depth)) = queue.pop() {
        if matches(&dir) {
            let real = std::fs::canonicalize(&dir).ok()?;
            return real.starts_with(root).then_some(real);
        }
        if depth < 2 {
            for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() && !e.file_name().to_string_lossy().starts_with('.') {
                    queue.push((p, depth + 1));
                }
            }
        }
    }
    None
}

/// Where the tool starts, and whether the named repository was found there.
/// Always inside the allowed root: a checkout that resolves outside it is not
/// used, and the tool starts in the folder instead. A folder that no longer
/// exists starts in the allowed root, and the repository is looked up there.
pub fn start_dir(root: &Path, folder: &Path, repo: Option<&str>) -> (PathBuf, bool) {
    // A folder moved or deleted since the job named it cannot be where the tool starts: the spawn
    // fails with "No such file or directory". Only not-found falls back to the root. Any other stat
    // error keeps the folder, so the real error still shows at the spawn, not a silent fallback.
    let folder = match std::fs::metadata(folder) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => root,
        _ => folder,
    };
    match repo.and_then(|name| find_repo(root, folder, name)) {
        Some(dir) => (dir, true),
        None => (folder.to_path_buf(), false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        assert!(std::process::Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["init", "-q", "-b", "main"])
            .status()
            .unwrap()
            .success());
    }

    #[test]
    fn repo_names_from_remotes() {
        assert_eq!(
            repo_from_url("git@github.com:Supa-Media/context.git").as_deref(),
            Some("Supa-Media/context")
        );
        assert_eq!(
            repo_from_url("https://github.com/Supa-Media/context/").as_deref(),
            Some("Supa-Media/context")
        );
        assert_eq!(repo_from_url("context"), None);
    }

    #[test]
    fn find_repo_stays_inside_the_root() {
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        let r = root.join("org/context");
        repo(&r);
        assert_eq!(
            find_repo(&root, &root, "Supa-Media/context"),
            Some(r.clone())
        );
        assert_eq!(find_repo(&root, &root, "other"), None);
        let elsewhere = tempfile::tempdir().unwrap();
        assert_eq!(find_repo(elsewhere.path(), &root, "context"), None);
    }

    #[test]
    fn a_named_repo_under_the_folder_is_where_the_tool_starts() {
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        let r = root.join("context");
        repo(&r);
        assert_eq!(start_dir(&root, &root, Some("context")), (r, true));
    }

    // 2026-11-04: the only allowed folder was an empty `tex-files`, the job
    // named `context`, and all 96 parts failed "repo not found in the folder"
    // before Claude Code started. A missing repo now starts the tool in the
    // folder, where it can clone it.
    #[test]
    fn a_missing_repo_starts_the_tool_in_the_folder_instead_of_failing() {
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        assert_eq!(
            start_dir(&root, &root, Some("context")),
            (root.clone(), false)
        );
        assert_eq!(start_dir(&root, &root, None), (root, false));
    }

    // A job named a checkout that had been moved or deleted. The tool started in that missing
    // folder, and every command failed "No such file or directory (os error 2)". A gone folder now
    // starts in the allowed root, which holds it, and finds a repo still there from it.
    #[test]
    fn a_gone_folder_starts_in_the_root_instead() {
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        let gone = root.join("context");
        assert_eq!(start_dir(&root, &gone, None), (root.clone(), false));
        assert_eq!(
            start_dir(&root, &gone, Some("context")),
            (root.clone(), false)
        );
        let r = root.join("checkout/context");
        repo(&r);
        let (dir, found) = start_dir(&root, &gone, Some("Supa-Media/context"));
        assert!(dir.is_dir());
        assert_eq!((dir.as_path(), found), (r.as_path(), true));
    }

    // Only a missing folder falls back: a file keeps its path, and its error shows at the spawn.
    #[test]
    fn an_existing_file_is_not_treated_as_a_gone_folder() {
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        let file = root.join("not-a-folder");
        std::fs::write(&file, b"x").unwrap();
        assert_eq!(start_dir(&root, &file, None), (file, false));
    }

    // A folder that exists but can't be looked at is not treated as gone: its path is kept, so the
    // spawn reports the real error. Root can look inside any folder, so the test does nothing as root.
    #[cfg(unix)]
    #[test]
    fn a_folder_that_cannot_be_read_keeps_its_path_and_fails_at_the_spawn() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        let locked = root.join("locked");
        std::fs::create_dir(&locked).unwrap();
        let inner = locked.join("checkout");
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        // Restore before the tempdir is removed.
        let restore = || {
            let _ = std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755));
        };
        if std::fs::read_dir(&locked).is_ok() || std::fs::metadata(&inner).is_ok() {
            restore();
            return; // running as root: the folder can be read, so there is nothing to test
        }
        let got = start_dir(&root, &inner, None);
        let spawn = std::process::Command::new("pwd")
            .current_dir(&got.0)
            .output();
        restore();
        assert_eq!(got, (inner, false));
        assert!(
            spawn.is_err(),
            "the spawn must fail with the real error, not start somewhere else"
        );
    }

    #[test]
    fn nothing_is_made_in_the_folder() {
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        start_dir(&root, &root, Some("context"));
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
    }
}
