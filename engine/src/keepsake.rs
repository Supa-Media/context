//! Every note and file this device keeps, taken out as ordinary folders of Markdown and what is beside it.
//!
//! The console opens only what the account's own list names. A workspace never
//! hosted for an account, one deleted in the cloud or handed to another owner,
//! and the backup a move leaves are in no list, and their notes are still here
//! (SUPA-544). So this asks no list: it copies what is kept for whoever is
//! signed in, and what belongs to no account. It never touches or names another
//! account's, and changes and removes nothing.
use crate::{body, device, device::Device, files, tree, Engine, Error, Result, Role};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

/// What was copied, and how many workspaces could not be copied whole.
#[derive(Debug, Default, PartialEq)]
pub struct Copied {
    pub notes: usize,
    pub files: usize,
    pub unread: usize,
}

const NUMBERED: usize = 1000;

/// A new entry in `parent`, called `name` or the first free "name 2". Never one
/// that was there: two names can differ only in case on a volume that can't tell.
fn fresh<T>(
    parent: &Path,
    name: &str,
    make: impl Fn(&Path) -> std::io::Result<T>,
) -> Result<(PathBuf, T)> {
    let (stem, end) = match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    };
    for n in 1..NUMBERED {
        let path = parent.join(if n == 1 {
            name.to_owned()
        } else {
            format!("{stem} {n}{end}")
        });
        match make(&path) {
            Ok(made) => return Ok((path, made)),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
    }
    Err(Error::Conflict("No free name".into()))
}

/// Where the pictures and files that notes name go. The names in the notes are the files' own.
const ATTACHED: &str = "Attachments";

/// Copies one workspace, and says whether every file in it was whole. A damaged file is left out, never copied bent.
fn copy(engine: &Engine, dest: &Path, copied: &mut Copied) -> Result<bool> {
    let db = &engine.db;
    let mut whole = true;
    let mut take = |id: &str, kind: &str, dir: &Path, name: &str| -> Result<()> {
        let Ok(bytes) = engine.outgoing(id, kind) else {
            whole = false;
            return Ok(());
        };
        let (_, mut file) = fresh(dir, name, |path| fs::File::create_new(path))?;
        file.write_all(&bytes)?;
        copied.files += 1;
        Ok(())
    };
    let mut notes = 0;
    let mut pending = vec![(None, dest.to_path_buf())];
    while let Some((parent, dir)) = pending.pop() {
        for node in tree::list(db, parent.as_deref(), Role::Owner)? {
            // Checked when it was made. Asked again before it is a path.
            if !tree::plain_name(&node.name) {
                return Err(Error::Invalid("invalid node name".into()));
            }
            if node.kind == "folder" {
                let (path, ()) = fresh(&dir, &node.name, |path| fs::create_dir(path))?;
                pending.push((Some(node.id), path));
            } else if node.kind == "file" {
                take(&node.id, "file", &dir, &node.name)?;
            } else {
                let markdown = body(db, &node.id, None)?;
                let (_, mut file) = fresh(&dir, &node.name, |path| fs::File::create_new(path))?;
                file.write_all(markdown.as_bytes())?;
                notes += 1;
            }
        }
    }
    let attached = files::attachments(db)?;
    if !attached.is_empty() {
        let (dir, ()) = fresh(dest, ATTACHED, |path| fs::create_dir(path))?;
        for (name, ..) in attached {
            take(&name, "attachment", &dir, &name)?;
        }
    }
    copied.notes += notes;
    Ok(whole)
}

fn entries(dir: &Path) -> Result<Vec<(String, PathBuf)>> {
    device::directory(dir)?;
    let mut found = vec![];
    for item in fs::read_dir(dir)? {
        let item = item?;
        found.push((item.file_name().to_string_lossy().into_owned(), item.path()));
    }
    found.sort();
    Ok(found)
}

impl Device {
    /// Each workspace's folder, and what sets a backup apart from the live one.
    fn kept(&self) -> Result<Vec<(PathBuf, String)>> {
        if !self.root.try_exists()? {
            return Ok(vec![]);
        }
        let mut found = vec![];
        for (name, path) in entries(&self.root)? {
            if Uuid::parse_str(&name).is_ok() {
                found.push((path, String::new()));
            }
        }
        let hosts = self.hosts.as_deref();
        let Some(hosts) = hosts.filter(|h| h.try_exists().unwrap_or(false)) else {
            return Ok(found);
        };
        for (_, workspace) in entries(hosts)? {
            if !workspace.symlink_metadata()?.is_dir() {
                continue;
            }
            for (name, path) in entries(&workspace)? {
                if name == "data" {
                    found.push((path, String::new()));
                } else if let Some(n) = name.strip_prefix("backup-") {
                    found.push((path, format!(" (backup {n})")));
                }
            }
        }
        Ok(found)
    }

    /// Whether there may be anything to copy, for some account or none. Asked
    /// before anybody has signed in, so it says no more than that.
    pub fn keeps_any(&self) -> bool {
        entries(&self.root).is_ok_and(|found| {
            found
                .iter()
                .any(|(name, _)| Uuid::parse_str(name).is_ok() || name.starts_with(".host-"))
        })
    }

    /// Copies every such workspace into a new folder of `into`, as Markdown.
    /// One that can't be read is counted and does not stop the others.
    pub fn copy_kept(&self, into: &Path) -> Result<Copied> {
        let mut copied = Copied::default();
        let found = self.kept()?;
        if found.is_empty() {
            return Err(Error::NotFound);
        }
        let (dest, ()) = fresh(into, "Context notes from this computer", |path| {
            fs::create_dir(path)
        })?;
        for (path, backup) in found {
            let mut one = || -> Result<bool> {
                device::checked(&path)?;
                let name = fs::read_to_string(path.join("name"))?;
                let name = name.trim().replace(['/', '\\'], "-");
                let name = if tree::plain_name(&name) {
                    &name
                } else {
                    "Workspace"
                };
                let name = format!("{name}{backup}");
                let (dir, ()) = fresh(&dest, &name, |path| fs::create_dir(path))?;
                copy(&Engine::open_read_only(&path)?, &dir, &mut copied)
            };
            match one() {
                Ok(true) => {}
                Ok(false) | Err(_) => copied.unread += 1,
            }
        }
        Ok(copied)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(path: PathBuf) -> String {
        fs::read_to_string(path).unwrap()
    }

    #[test]
    fn every_note_kept_only_here_comes_out_as_a_file_and_stays() {
        let (home, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut device = Device::new(home.path().join("workspaces"));
        assert!(!device.keeps_any());
        assert!(device.copy_kept(out.path()).is_err());

        let id = device.create("Field notes", None).unwrap();
        assert!(device.keeps_any());
        let mut run = |command| device.execute(&id, command).unwrap();
        let area = run(json!({"op":"create","name":"area","kind":"folder"}));
        let note = run(
            json!({"op":"create","name":"plan.md","kind":"note","parent":area["id"],"markdown":"first"}),
        );
        run(json!({"op":"save","id":note["id"],"expected":1,"markdown":"newest"}));

        let copied = device.copy_kept(out.path()).unwrap();
        assert_eq!(
            copied,
            Copied {
                notes: 2,
                files: 0,
                unread: 0
            }
        );
        let dest = out
            .path()
            .join("Context notes from this computer/Field notes");
        assert_eq!(text(dest.join("area/plan.md")), "newest");
        assert!(text(dest.join("Welcome.md")).contains("# Welcome"));

        // Again: beside the first copy, never over it, with the notes still here.
        fs::write(dest.join("Welcome.md"), "mine").unwrap();
        device.copy_kept(out.path()).unwrap();
        assert_eq!(text(dest.join("Welcome.md")), "mine");
        assert!(out
            .path()
            .join("Context notes from this computer 2")
            .is_dir());
        assert!(device.keeps_any());
    }

    #[test]
    fn a_hosted_workspace_and_its_backup_come_out_whatever_the_cloud_says_and_never_for_someone_else(
    ) {
        let (home, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut device = Device::new(home.path().join("workspaces"));
        device.account(Some("a")).unwrap();
        let server = device.reserve("ws_a").unwrap();
        let keep = |device: &mut Device, words: &str| {
            device.host("ws_a", &server, "Team", "team").unwrap();
            device
                .execute_hosted(
                    "ws_a",
                    json!({"op":"create","name":"a.md","kind":"note","markdown":words}),
                )
                .unwrap();
        };
        keep(&mut device, "before");
        device.still("ws_a", true).unwrap();
        device.retire("ws_a").unwrap();
        keep(&mut device, "after");
        // Copied or not, a half made copy is not the workspace's notes.
        device.reserve("ws_b").unwrap();
        device.moving("ws_b").unwrap();
        drop(device);

        let mut device = Device::new(home.path().join("workspaces"));
        assert!(device.keeps_any());
        for other in [None, Some("b")] {
            device.account(other).unwrap();
            assert!(device.copy_kept(out.path()).is_err());
        }
        assert!(fs::read_dir(out.path()).unwrap().next().is_none());

        device.account(Some("a")).unwrap();
        assert_eq!(
            device.copy_kept(out.path()).unwrap(),
            Copied {
                notes: 2,
                files: 0,
                unread: 0
            }
        );
        let dest = out.path().join("Context notes from this computer");
        assert_eq!(text(dest.join("Team/a.md")), "after");
        assert_eq!(text(dest.join("Team (backup 1)/a.md")), "before");
    }

    #[test]
    fn a_damaged_workspace_is_counted_and_the_rest_are_copied() {
        let (home, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut device = Device::new(home.path().join("workspaces"));
        device.create("Good", None).unwrap();
        let bad = device.create("Bad", None).unwrap();
        fs::write(device.root.join(bad).join("workspace.sqlite"), "torn").unwrap();
        let copied = device.copy_kept(out.path()).unwrap();
        assert_eq!(
            copied,
            Copied {
                notes: 1,
                files: 0,
                unread: 1
            }
        );
    }

    #[test]
    fn a_taken_name_gets_a_number_before_its_ending() {
        let dir = tempfile::tempdir().unwrap();
        let make = |path: &Path| fs::File::create_new(path);
        fresh(dir.path(), "a.md", make).unwrap();
        let (path, _) = fresh(dir.path(), "a.md", make).unwrap();
        assert_eq!(path, dir.path().join("a 2.md"));
    }
}
