//! One device account. The renderer sees opaque IDs, never disk paths.
//! The native file picker is the only source of an import directory.
use crate::{Command, Engine, Error, Result, Role};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use uuid::Uuid;

pub struct Device {
    root: PathBuf,
    writers: HashMap<String, Arc<Mutex<Engine>>>,
}

fn folder(path: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)?;
    Ok(())
}

fn checked(path: &Path) -> Result<()> {
    if !path.symlink_metadata()?.is_dir() {
        return Err(Error::Forbidden);
    }
    for name in [
        "name",
        "workspace.sqlite",
        "workspace.sqlite-wal",
        "workspace.sqlite-shm",
        "workspace.sqlite-journal",
    ] {
        match path.join(name).symlink_metadata() {
            Ok(m) => {
                if !m.is_file() {
                    return Err(Error::Forbidden);
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    if m.nlink() != 1 {
                        return Err(Error::Forbidden);
                    }
                }
            }
            Err(e)
                if e.kind() == std::io::ErrorKind::NotFound
                    && name.starts_with("workspace.sqlite-") => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

impl Device {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            writers: HashMap::new(),
        }
    }
    pub fn catalog(&self) -> Result<Value> {
        if !self.root.try_exists()? {
            folder(&self.root)?;
        }
        if !self.root.symlink_metadata()?.is_dir() {
            return Err(Error::Forbidden);
        }
        let mut spaces = vec![];
        let mut unavailable = 0;
        for item in fs::read_dir(&self.root)? {
            let item = item?;
            let id = item.file_name().to_string_lossy().into_owned();
            if Uuid::parse_str(&id).is_err() {
                continue;
            }
            let Ok(name) = checked(&item.path())
                .and_then(|_| Ok(fs::read_to_string(item.path().join("name"))?))
            else {
                unavailable += 1;
                continue;
            };
            spaces
                .push(json!({"id":id,"name":name,"editable":true,"canShare":false,"online":false}));
        }
        spaces.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        Ok(json!({"owner":true,"spaces":spaces,"unavailable":unavailable}))
    }
    pub fn create(&mut self, name: &str, source: Option<&Path>) -> Result<String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 48 || name.chars().any(char::is_control) {
            return Err(Error::Invalid("Invalid workspace name".into()));
        }
        if self.catalog()?["spaces"].as_array().is_some_and(|spaces| {
            spaces.iter().any(|s| {
                s["name"]
                    .as_str()
                    .is_some_and(|n| n.to_lowercase() == name.to_lowercase())
            })
        }) {
            return Err(Error::Conflict("Workspace name already used".into()));
        }
        let id = Uuid::new_v4().to_string();
        let staging = self.root.join(format!(".creating-{id}"));
        folder(&staging)?;
        let publish = || -> Result<()> {
            if let Some(src) = source {
                let from = Engine::open_read_only(src)?;
                from.db
                    .backup("main", staging.join("workspace.sqlite"), None)?;
                let copy = Engine::open_read_only(&staging)?;
                let integrity: String = copy
                    .db
                    .query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
                if integrity != "ok" || copy.db.prepare("PRAGMA foreign_key_check")?.exists([])? {
                    return Err(Error::Invalid("Invalid workspace".into()));
                }
                let missing = copy.db.prepare("SELECT 1 FROM nodes n WHERE n.kind='note' AND
                  NOT EXISTS (SELECT 1 FROM revisions r WHERE r.id=n.id AND r.version=(SELECT MAX(version) FROM revisions WHERE id=n.id)
                    AND typeof(r.version)='integer' AND r.version BETWEEN 1 AND n.version AND typeof(r.markdown)='text')
                  LIMIT 1")?.exists([])?;
                if missing {
                    return Err(Error::Invalid("Missing note revision".into()));
                }
                copy.db
                    .prepare("SELECT id,parent,kind,version,name,private FROM nodes")?;
            }
            let mut engine = Engine::open(&staging)?;
            if source.is_none() {
                engine.execute(Role::Owner,Command::Create{kind:"note".into(),name:"Welcome.md".into(),parent:None,private:true,markdown:Some("# Welcome\n\nThis workspace is stored on this Mac. Back it up before removing the app’s data.".into())})?;
            }
            drop(engine);
            fs::write(staging.join("name"), name)?;
            fs::rename(&staging, self.root.join(&id))?;
            Ok(())
        };
        if let Err(err) = publish() {
            let _ = fs::remove_dir_all(&staging);
            return Err(err);
        }
        Ok(id)
    }
    /// Only native code can bind a share to a device database. The reader
    /// gets a separate read-only connection, never a path or the owner's handle.
    pub fn reader(&self, id: &str) -> Result<Engine> {
        if Uuid::parse_str(id).map(|u| u.to_string()).as_deref() != Ok(id) {
            return Err(Error::Forbidden);
        }
        let path = self.root.join(id);
        checked(&path)?;
        Engine::open_read_only(path)
    }
    /// Native callers and runner sessions share one queue for this workspace.
    /// Keep handles held by a session across local workspace switches.
    pub fn writer(&mut self, id: &str) -> Result<Arc<Mutex<Engine>>> {
        if Uuid::parse_str(id).map(|u| u.to_string()).as_deref() != Ok(id) {
            return Err(Error::Forbidden);
        }
        self.writers
            .retain(|key, handle| key == id || Arc::strong_count(handle) > 1);
        if let Some(writer) = self.writers.get(id) {
            return Ok(writer.clone());
        }
        let path = self.root.join(id);
        checked(&path)?;
        let writer = Arc::new(Mutex::new(Engine::open(path)?));
        self.writers.insert(id.to_owned(), writer.clone());
        Ok(writer)
    }
    pub fn execute(&mut self, id: &str, request: Value) -> Result<Value> {
        let command: Command = serde_json::from_value(request)
            .map_err(|_| Error::Invalid("Invalid command".into()))?;
        if !matches!(
            command,
            Command::Read { .. }
                | Command::List { .. }
                | Command::Query { .. }
                | Command::Create { .. }
                | Command::Save { .. }
                | Command::Move { .. }
                | Command::History { .. }
        ) {
            return Err(Error::Forbidden);
        }
        self.writer(id)?
            .lock()
            .map_err(|_| Error::Forbidden)?
            .execute(Role::Owner, command)
    }
}
