//! One device account. The renderer sees opaque IDs, never disk paths.
//! The native file picker is the only source of an import directory.
use crate::{
    people::{Rules, Shared},
    Command, Engine, Error, Result, Role,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use uuid::Uuid;

pub struct Device {
    pub(crate) root: PathBuf,
    pub(crate) hosts: Option<PathBuf>,
    pub(crate) writers: HashMap<String, Arc<Mutex<Engine>>>,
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

pub(crate) fn checked(path: &Path) -> Result<()> {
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
    // A link in its place would have the app read, or write, somewhere else.
    match path.join("files").symlink_metadata() {
        Ok(m) if !m.is_dir() => Err(Error::Forbidden),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

pub(crate) fn directory(path: &Path) -> Result<()> {
    if !path.symlink_metadata()?.is_dir() {
        return Err(Error::Forbidden);
    }
    Ok(())
}

pub(crate) fn ensure_folder(path: &Path) -> Result<()> {
    if !path.try_exists()? {
        folder(path)?;
    }
    directory(path)
}

pub(crate) fn metadata_text(path: &Path, field: &str) -> Result<String> {
    let file = path.join(field);
    let stat = file.symlink_metadata()?;
    if !stat.is_file() || stat.len() > 1024 {
        return Err(Error::Forbidden);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if stat.nlink() != 1 {
            return Err(Error::Forbidden);
        }
    }
    Ok(fs::read_to_string(file)?)
}

pub(crate) fn titled(name: &str, slug: &str) -> Result<()> {
    if name.trim().is_empty()
        || name.chars().count() > 256
        || name.chars().any(char::is_control)
        || !(2..=32).contains(&slug.len())
        || !slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err(Error::Forbidden);
    }
    Ok(())
}

impl Device {
    /// Native-only partition. Never reuse an open writer after switching accounts.
    pub fn account(&mut self, account: Option<&str>) -> Result<()> {
        if account.is_some_and(|a| {
            a.is_empty() || a.len() > 64 || !a.bytes().all(|b| b.is_ascii_hexdigit())
        }) {
            return Err(Error::Forbidden);
        }
        let next = account.map(|a| self.root.join(format!(".host-{a}")));
        if self.hosts != next {
            self.writers.clear();
            self.hosts = next;
        }
        Ok(())
    }

    pub(crate) fn reservation(&self, id: &str) -> Result<PathBuf> {
        if id.is_empty()
            || id.len() > 64
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return Err(Error::Forbidden);
        }
        let hosts = self.hosts.as_ref().ok_or(Error::Forbidden)?;
        directory(&self.root)?;
        directory(hosts)?;
        // Distinct even on a case-insensitive volume. No supplied path components.
        let key: String = id.bytes().map(|b| format!("{b:02x}")).collect();
        Ok(hosts.join(key))
    }

    /// Bytes free on the disk the hosted workspaces are kept on.
    pub fn free(&self) -> Option<u64> {
        let hosts = self.hosts.as_ref()?;
        hosts.ancestors().find_map(crate::files::free)
    }

    /// Persist the retry identity before the request can reach the gateway.
    /// Pending reservations are invisible and have no database.
    pub fn reserve(&self, id: &str) -> Result<String> {
        ensure_folder(&self.root)?;
        ensure_folder(self.hosts.as_ref().ok_or(Error::Forbidden)?)?;
        let path = self.reservation(id)?;
        if Uuid::parse_str(id).is_ok() && self.root.join(id).try_exists()? {
            return Err(Error::Conflict("Local identity in use".into()));
        }
        if !path.try_exists()? {
            let server = Uuid::new_v4().to_string();
            let staging = path.with_file_name(format!(".pending-{server}"));
            folder(&staging)?;
            fs::write(staging.join("id"), id)?;
            fs::write(staging.join("server"), &server)?;
            fs::rename(staging, &path)?;
        }
        directory(&path)?;
        if metadata_text(&path, "id")? != id {
            return Err(Error::Forbidden);
        }
        let server = metadata_text(&path, "server")?;
        if Uuid::parse_str(&server).map(|u| u.to_string()).as_deref() != Ok(&server) {
            return Err(Error::Forbidden);
        }
        Ok(server)
    }

    /// Only after a successful owner-authorized binding. Replaying a response
    /// never replaces an existing database, including an incomplete one.
    pub fn host(&mut self, id: &str, server: &str, name: &str, slug: &str) -> Result<()> {
        titled(name, slug)?;
        let path = self.reservation(id)?;
        directory(&path)?;
        if metadata_text(&path, "server")? != server || metadata_text(&path, "id")? != id {
            return Err(Error::Forbidden);
        }
        let data = path.join("data");
        if !data.try_exists()? {
            if path.join("published").try_exists()? {
                return Err(Error::NotFound);
            }
            let staging = path.join(format!(".creating-{}", Uuid::new_v4()));
            folder(&staging)?;
            drop(Engine::open(&staging)?);
            fs::write(staging.join("name"), name)?;
            fs::write(staging.join("slug"), slug)?;
            fs::rename(staging, &data)?;
        }
        checked(&data)?;
        self.writer(id)?;
        if metadata_text(&data, "name")? != name {
            let pending = data.join(format!(".name-{}", Uuid::new_v4()));
            fs::write(&pending, name)?;
            fs::rename(pending, data.join("name"))?;
        }
        if !path.join("published").try_exists()? {
            fs::File::create_new(path.join("published"))?;
        }
        let hosts = self.hosts.as_ref().ok_or(Error::Forbidden)?;
        let pending = hosts.join(format!(".selected-{}", Uuid::new_v4()));
        fs::write(&pending, id)?;
        fs::rename(pending, hosts.join(".selected"))?;
        Ok(())
    }

    fn data_path(&self, id: &str) -> Result<PathBuf> {
        directory(&self.root)?;
        if Uuid::parse_str(id).map(|u| u.to_string()).as_deref() == Ok(id)
            && self.root.join(id).try_exists()?
        {
            return Ok(self.root.join(id));
        }
        let path = self.reservation(id)?;
        directory(&path)?;
        if metadata_text(&path, "id")? != id {
            return Err(Error::Forbidden);
        }
        Ok(path.join("data"))
    }

    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            hosts: None,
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
        let mut selected = None;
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
        if let Some(hosts) = &self.hosts {
            if hosts.try_exists()? {
                directory(hosts)?;
                selected = metadata_text(hosts, ".selected").ok();
                for entry in fs::read_dir(hosts)? {
                    let item = entry?;
                    if item.file_name().to_string_lossy().starts_with('.') {
                        continue;
                    }
                    let path = item.path();
                    let hosted = || -> Result<Option<Value>> {
                        directory(&path)?;
                        let id = metadata_text(&path, "id")?;
                        let data = path.join("data");
                        if self.data_path(&id)? != data {
                            return Err(Error::Forbidden);
                        }
                        if !data.try_exists()? {
                            if path.join("published").try_exists()? {
                                return Err(Error::NotFound);
                            }
                            return Ok(None);
                        }
                        checked(&data)?;
                        let name = metadata_text(&data, "name")?;
                        let slug = metadata_text(&data, "slug")?;
                        Ok(Some(
                            json!({"id":id,"slug":slug,"name":name,"editable":true,"canShare":false,"online":false}),
                        ))
                    };
                    match hosted() {
                        Ok(Some(space)) => spaces.push(space),
                        Ok(None) => {}
                        Err(_) => unavailable += 1,
                    }
                }
            }
        }
        spaces.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        let mut catalog = json!({"owner":true,"spaces":spaces,"unavailable":unavailable});
        if let Some(id) = selected {
            catalog["selected"] = json!(id);
        }
        Ok(catalog)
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
                crate::files::Blobs::of(&staging)
                    .copy_from(&crate::files::Blobs::of(src), &copy.db)?;
            }
            let mut engine = Engine::open(&staging)?;
            if source.is_none() {
                engine.execute(Role::Owner,Command::Create{kind:"note".into(),name:"Welcome.md".into(),parent:None,private:true,markdown:Some("# Welcome\n\nThis workspace is stored on this computer. Back it up before removing the app’s data.".into())})?;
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
    /// Native callers and runner sessions share one queue for this workspace.
    /// Keep handles held by a session across local workspace switches.
    pub fn writer(&mut self, id: &str) -> Result<Arc<Mutex<Engine>>> {
        self.writers
            .retain(|key, handle| key == id || Arc::strong_count(handle) > 1);
        if let Some(writer) = self.writers.get(id) {
            return Ok(writer.clone());
        }
        let path = self.data_path(id)?;
        checked(&path)?;
        let mut engine = Engine::open(&path)?;
        engine.still = path.join("asked").try_exists()?;
        let writer = Arc::new(Mutex::new(engine));
        self.writers.insert(id.to_owned(), writer.clone());
        Ok(writer)
    }
    /// The console's own door: a workspace hosted for this account and nothing
    /// else. A workspace that exists only on this device was never listed to
    /// the console, so naming one is refused like an unknown id.
    pub fn execute_hosted(&mut self, id: &str, request: Value) -> Result<Value> {
        self.hosted_writer(id)?;
        let mut request = request;
        // Its owner is told that what they make here is private to them, so it is, whatever folder it is made in.
        if request["op"] == "create" {
            request["private"] = json!(true);
        }
        self.execute(id, request)
    }

    /// Somebody the workspace object let in, by the settings it sent. Never what the owner's own door does.
    pub fn execute_for(&mut self, id: &str, rules: &Rules, request: Value) -> Result<Value> {
        self.hosted_writer(id)?
            .lock()
            .map_err(|_| Error::Forbidden)?
            .execute_for(rules, request)
    }

    pub fn share(&mut self, id: &str, shared: &Shared) -> Result<()> {
        self.hosted_writer(id)?
            .lock()
            .map_err(|_| Error::Forbidden)?
            .share(shared)
    }

    pub fn hosted_writer(&mut self, id: &str) -> Result<Arc<Mutex<Engine>>> {
        if self.data_path(id)? != self.reservation(id)?.join("data") {
            return Err(Error::Forbidden);
        }
        self.writer(id)
    }

    pub fn execute(&mut self, id: &str, request: Value) -> Result<Value> {
        let command: Command = serde_json::from_value(request)
            .map_err(|_| Error::Invalid("Invalid command".into()))?;
        // Each named, with no "anything else": a command added to the engine does not build until it is settled here.
        match command {
            Command::Read { .. }
            | Command::Find { .. }
            | Command::List { .. }
            | Command::Query { .. }
            | Command::Create { .. }
            | Command::Save { .. }
            | Command::Move { .. }
            | Command::Arrange { .. }
            | Command::Sort { .. }
            | Command::Icon { .. }
            | Command::Looks
            | Command::History { .. }
            | Command::Versions { .. }
            | Command::TogetherRead { .. }
            | Command::TogetherSave { .. }
            | Command::FileRead { .. }
            | Command::FilePiece { .. }
            | Command::FileKeep { .. } => {}
            Command::Patch { .. }
            | Command::Delete { .. }
            | Command::Restore { .. }
            | Command::Reindex => return Err(Error::Forbidden),
        }
        self.writer(id)?
            .lock()
            .map_err(|_| Error::Forbidden)?
            .execute(Role::Owner, command)
    }
}

#[cfg(test)]
mod hosting_tests {
    use super::*;

    #[test]
    fn lost_data_is_never_replaced_and_linked_reservations_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = Device::new(dir.path().into());
        device.account(Some("a")).unwrap();
        let server = device.reserve("ws_a").unwrap();
        let path = device.reservation("ws_a").unwrap();
        device.host("ws_a", &server, "Team", "team").unwrap();
        drop(device);
        fs::rename(path.join("data"), dir.path().join("backup")).unwrap();
        let mut device = Device::new(dir.path().into());
        device.account(Some("a")).unwrap();
        assert!(device.host("ws_a", &server, "Team", "team").is_err());
        assert_eq!(device.catalog().unwrap()["unavailable"], 1);
        fs::hard_link(path.join("server"), dir.path().join("linked")).unwrap();
        assert!(device.reserve("ws_a").is_err());
    }

    #[test]
    fn the_consoles_door_opens_only_this_accounts_hosted_workspaces() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = Device::new(dir.path().into());
        let list = json!({"op":"list"});
        let local = device.create("Only here", None).unwrap();
        // Signed out: nothing at all, a device-only workspace included.
        assert!(device.execute_hosted(&local, list.clone()).is_err());
        device.account(Some("a")).unwrap();
        let server = device.reserve("ws_a").unwrap();
        assert!(device.execute_hosted("ws_a", list.clone()).is_err());
        device.host("ws_a", &server, "Team", "team").unwrap();
        assert_eq!(
            device.execute_hosted("ws_a", list.clone()).unwrap(),
            json!([])
        );
        assert!(device.execute(&local, list.clone()).is_ok());
        for id in [local.as_str(), "ws_b", "../ws_a", ""] {
            assert!(device.execute_hosted(id, list.clone()).is_err());
        }
        for command in [
            json!({"op":"reindex"}),
            json!({"op":"delete","id":"n","expected":1}),
            json!({"op":"restore","id":"n","expected":1,"revision":1}),
        ] {
            assert!(device.execute_hosted("ws_a", command).is_err());
        }
        device.account(Some("b")).unwrap();
        assert!(device.execute_hosted("ws_a", list).is_err());
    }

    /// The owner types through this door too. Refused here, every window of theirs quietly kept plain saves and no
    /// cursors, while the engine's own tests, which never pass this door, were green.
    #[test]
    fn an_owner_types_in_a_note_with_others_through_the_consoles_door() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = Device::new(dir.path().into());
        device.account(Some("a")).unwrap();
        let server = device.reserve("ws_a").unwrap();
        device.host("ws_a", &server, "Team", "team").unwrap();
        let mut run = |command: Value| device.execute_hosted("ws_a", command).unwrap();
        let note = run(json!({"op":"create","kind":"note","name":"plan.md","markdown":"one"}));
        let read = run(json!({"op":"together_read","path":"plan.md"}));
        assert_eq!(
            (&read["markdown"], &read["from"]),
            (&json!("one"), &json!(0))
        );
        run(
            json!({"op":"together_save","id":note["id"],"expected":1,"from":0,"etag":"c2.doc.r1",
            "document":"doc","record":"{}","markdown":"one two"}),
        );
        let read = run(json!({"op":"read","id":note["id"]}));
        assert_eq!(
            (&read["markdown"], &read["together"]),
            (&json!("one two"), &json!("c2.doc.r1"))
        );
        let brief = run(json!({"op":"together_read","id":note["id"],"brief":true}));
        assert_eq!(brief["document"], "doc");
    }

    /// The console and AI apps tell the owner that notes here are private to them, so nothing done here opens one.
    #[test]
    fn nothing_made_or_moved_here_becomes_readable_by_the_team() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = Device::new(dir.path().into());
        device.account(Some("a")).unwrap();
        let server = device.reserve("ws_a").unwrap();
        device.host("ws_a", &server, "Team", "team").unwrap();
        // Two folders and a note the team read before the workspace came here.
        let writer = device.hosted_writer("ws_a").unwrap();
        let brought = |kind: &str, name: &str, parent: Value| {
            let command =
                json!({"op":"create","kind":kind,"name":name,"parent":parent,"private":false});
            let command = serde_json::from_value(command).unwrap();
            let made = writer
                .lock()
                .unwrap()
                .execute(crate::Role::Owner, command)
                .unwrap();
            assert_eq!(made["team"], false, "{name}: not until it is let in");
            made
        };
        let plans = brought("folder", "plans", json!(null));
        let later = brought("folder", "later", json!(null));
        let old = brought("note", "old.md", plans["id"].clone());
        writer.lock().unwrap().place_all().unwrap();

        let mut run = |command: Value| device.execute_hosted("ws_a", command).unwrap();
        let read = run(json!({"op":"read","id":old["id"]}));
        assert_eq!(read["node"]["team"], true);
        let mut make = |kind: &str, name: &str, parent: &Value| {
            run(json!({"op":"create","kind":kind,"name":name,"parent":parent,"private":false}))
        };
        let inside = make("note", "new.md", &plans["id"]);
        assert_eq!(
            (&inside["team"], &inside["private"]),
            (&json!(false), &json!(true))
        );
        let mine = make("folder", "mine", &json!(null));
        let within = make("note", "within.md", &mine["id"]);
        // One brought as open, kept only by the private folder it is put in, then taken out again.
        let mut shift = |node: &Value, parent: &Value| {
            run(
                json!({"op":"move","id":node["id"],"expected":node["version"],"parent":parent,"name":node["name"]}),
            )
        };
        let old = shift(&old, &later["id"]);
        assert_eq!(old["team"], false, "until it is shared where it is now");
        let old = shift(&old, &mine["id"]);
        assert_eq!(
            (&old["team"], &old["private"]),
            (&json!(false), &json!(false))
        );
        let old = shift(&old, &plans["id"]);
        assert_eq!(old["team"], false);
        assert_eq!(shift(&mine, &plans["id"])["team"], false);
        let listed = run(json!({"op":"list","parent":plans["id"]}));
        for node in listed.as_array().unwrap() {
            assert_eq!(node["team"], false, "{}", node["name"]);
        }
        let read = run(json!({"op":"read","id":within["id"]}));
        assert_eq!(read["node"]["team"], false, "by the folder above it");
    }

    #[test]
    fn binding_is_private_and_restart_safe_even_if_the_reply_was_lost() {
        let dir = tempfile::tempdir().unwrap();
        let open = |owner: &str| {
            let mut device = Device::new(dir.path().into());
            device.account(Some(owner)).unwrap();
            device
        };
        let mut device = open("a");
        let local = device.create("Alpha", None).unwrap();
        assert!(device.reserve(&local).is_err());
        assert!(device.reserve("../escape").is_err());
        let id = "ws_alpha";
        let server = device.reserve(id).unwrap();
        assert_eq!(
            device.catalog().unwrap()["spaces"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        drop(device);
        let mut device = open("a");
        assert_eq!(device.reserve(id).unwrap(), server);
        assert!(device.host(id, "wrong", "Alpha", "alpha").is_err());
        device.host(id, &server, "Alpha", "alpha").unwrap();
        let note = device.execute(id, json!({"op":"create","name":"Saved.md","kind":"note","private":true,"markdown":"offline"})).unwrap();
        let read = json!({"op":"read","id":note["id"]});
        assert!(device.execute(&local, read.clone()).is_err());
        device.account(Some("b")).unwrap();
        assert_ne!(device.reserve(id).unwrap(), server);
        assert!(device.writer(id).is_err());
        assert_eq!(
            device.catalog().unwrap()["spaces"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        drop(device);
        let mut device = open("a");
        assert_eq!(device.execute(id, read).unwrap()["markdown"], "offline");
        device.host(id, &server, "Renamed", "alpha").unwrap();
        let catalog = device.catalog().unwrap();
        assert_eq!(catalog["selected"], id);
        assert_eq!(catalog["spaces"].as_array().unwrap().len(), 2);
        assert!(!catalog.to_string().contains(&server));
        assert!(catalog["spaces"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["id"] == id && s["slug"] == "alpha" && s["name"] == "Renamed"));
    }
}
