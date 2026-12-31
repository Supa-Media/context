//! Workspaces made on this device and never hosted for an account.
//!
//! The window that opened them is gone (SUPA-544), and the console is never told
//! of them. Their owner takes the notes out as ordinary folders of Markdown.
//! Nothing here changes or removes a workspace.
use crate::{body, device, device::Device, tree, Engine, Error, Result, Role};
use rusqlite::Connection;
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
    let (stem, end) = match name.strip_suffix(".md") {
        Some(stem) if !stem.is_empty() => (stem, ".md"),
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

fn copy(db: &Connection, dest: &Path) -> Result<usize> {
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
            } else {
                let markdown = body(db, &node.id, None)?;
                let (_, mut file) = fresh(&dir, &node.name, |path| fs::File::create_new(path))?;
                file.write_all(markdown.as_bytes())?;
                notes += 1;
            }
        }
    }
    Ok(notes)
}

impl Device {
    fn unhosted(&self) -> Result<Vec<PathBuf>> {
        if !self.root.try_exists()? {
            return Ok(vec![]);
        }
        device::directory(&self.root)?;
        let mut found = vec![];
        for item in fs::read_dir(&self.root)? {
            let item = item?;
            if Uuid::parse_str(&item.file_name().to_string_lossy()).is_ok() {
                found.push(item.path());
            }
        }
        found.sort();
        Ok(found)
    }

    /// Whether this device keeps a workspace that no account hosts.
    pub fn has_unhosted(&self) -> bool {
        self.unhosted().is_ok_and(|found| !found.is_empty())
    }

    /// Copies every such workspace into a new folder of `into`, as Markdown.
    /// One that can't be read is counted and does not stop the others.
    pub fn copy_unhosted(&self, into: &Path) -> Result<Copied> {
        let mut copied = Copied::default();
        let found = self.unhosted()?;
        if found.is_empty() {
            return Err(Error::NotFound);
        }
        let (dest, ()) = fresh(into, "Context notes from this Mac", |path| {
            fs::create_dir(path)
        })?;
        for path in found {
            let one = || -> Result<usize> {
                device::checked(&path)?;
                let name = fs::read_to_string(path.join("name"))?;
                let name = name.trim().replace(['/', '\\'], "-");
                let name = if tree::plain_name(&name) {
                    &name
                } else {
                    "Workspace"
                };
                let (dir, ()) = fresh(&dest, name, |path| fs::create_dir(path))?;
                copy(&Engine::open_read_only(&path)?.db, &dir)
            };
            match one() {
                Ok(notes) => copied.notes += notes,
                Err(_) => copied.unread += 1,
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
        assert!(!device.has_unhosted());
        assert!(device.copy_unhosted(out.path()).is_err());

        device.account(Some("a")).unwrap();
        let server = device.reserve("ws_a").unwrap();
        device.host("ws_a", &server, "Team", "team").unwrap();
        // The console opens this one, so it is not this way's to give.
        assert!(!device.has_unhosted());

        let id = device.create("Field notes", None).unwrap();
        assert!(device.has_unhosted());
        let mut run = |command| device.execute(&id, command).unwrap();
        let area = run(json!({"op":"create","name":"area","kind":"folder"}));
        let note = run(
            json!({"op":"create","name":"plan.md","kind":"note","parent":area["id"],"markdown":"first"}),
        );
        run(json!({"op":"save","id":note["id"],"expected":1,"markdown":"newest"}));

        let copied = device.copy_unhosted(out.path()).unwrap();
        assert_eq!(
            copied,
            Copied {
                notes: 2,
                unread: 0
            }
        );
        let dest = out.path().join("Context notes from this Mac/Field notes");
        assert_eq!(text(dest.join("area/plan.md")), "newest");
        assert!(text(dest.join("Welcome.md")).contains("# Welcome"));

        // Again: beside the first copy, never over it, with the notes still here.
        fs::write(dest.join("Welcome.md"), "mine").unwrap();
        device.copy_unhosted(out.path()).unwrap();
        assert_eq!(text(dest.join("Welcome.md")), "mine");
        assert!(out.path().join("Context notes from this Mac 2").is_dir());
        assert!(device.has_unhosted());
    }

    #[test]
    fn a_damaged_workspace_is_counted_and_the_rest_are_copied() {
        let (home, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut device = Device::new(home.path().join("workspaces"));
        device.create("Good", None).unwrap();
        let bad = device.create("Bad", None).unwrap();
        fs::write(device.root.join(bad).join("workspace.sqlite"), "torn").unwrap();
        let copied = device.copy_unhosted(out.path()).unwrap();
        assert_eq!(
            copied,
            Copied {
                notes: 1,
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
