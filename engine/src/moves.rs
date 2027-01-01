//! A workspace on its way between Context Cloud and this Mac.
//!
//! The copy that arrives is built in `moving`, beside where the live notes go, and nothing lists or opens it until
//! `publish` renames it into place. The copy that leaves is renamed to `backup-…` and is never deleted. Who may move
//! what, and when, is decided by the caller (`context-device-link`) and the gateway, not here.
use crate::{
    body, device::Device, files, index, insert_revision, looks, tree, Engine, Error, Result,
};
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

/// One folder, note or file, as both sides name it. An attachment, which a note names and the tree does not, has its
/// own name for an id. `etag` is the cloud's version: made from a note's words, and given by the cloud's store for a
/// file, whose bytes are checked by their hash as they cross.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct Item {
    pub id: String,
    pub path: String,
    pub kind: String,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub size: u64,
    pub team: bool,
}

/// The cloud's version of a text: the first half of its SHA-256.
pub fn etag(text: &str) -> String {
    Sha256::digest(text.as_bytes())[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// One line for a set of items, the same as the workspace object's `digestOf`. Who may read is left out on the way
/// back, where the cloud's own rules were never replaced.
pub fn digest<'a>(items: impl Iterator<Item = &'a Item>, access: bool) -> String {
    let mut lines: Vec<String> = items
        .map(|i| {
            let who = match (access, i.team) {
                (false, _) => "",
                (true, true) => "team",
                (true, false) => "private",
            };
            let version = i.etag.as_deref().unwrap_or_default();
            [&i.id, &i.path, &i.kind, version, who].join("\n")
        })
        .collect();
    lines.sort();
    etag(&lines.join("\n\n"))
}

/// The cloud names notes by UUIDv7. One made on this Mac has a random id, and gets the same cloud id every time, so a
/// return that stopped halfway never sends a note twice.
pub fn cloud_id(id: &str) -> String {
    match uuid::Uuid::parse_str(id) {
        Ok(at) if at.get_version_num() == 4 => {
            let mut bytes = at.into_bytes();
            bytes[6] = (bytes[6] & 0x0f) | 0x70;
            uuid::Uuid::from_bytes(bytes).to_string()
        }
        _ => id.to_owned(),
    }
}

impl Engine {
    /// Makes what is here exactly these, and names the notes and files whose content is not here yet.
    pub fn place(&mut self, items: &[Item]) -> Result<Vec<String>> {
        let mut folders = HashMap::new();
        let mut ids = HashSet::new();
        let mut paths = HashSet::new();
        for item in items {
            if !ids.insert(item.id.as_str()) || !paths.insert(item.path.as_str()) {
                return Err(Error::Invalid(item.path.clone()));
            }
            match item.kind.as_str() {
                "folder" => drop(folders.insert(item.path.as_str(), item.id.as_str())),
                "note" | "file" if item.etag.is_some() => {}
                "attachment" if item.etag.is_some() => files::attachment_name(&item.id)?,
                _ => return Err(Error::Invalid(item.path.clone())),
            }
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Everything steps aside first, so two notes that traded names never meet.
        tx.execute("UPDATE nodes SET parent=NULL, name='/'||id", [])?;
        let held: Vec<(String, String)> = tx
            .prepare("SELECT id,kind FROM nodes")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let wanted: HashMap<_, _> = items.iter().map(|i| (i.id.as_str(), &i.kind)).collect();
        for (id, kind) in &held {
            // A sheet is a file in the cloud and text here.
            let same = wanted.get(id.as_str()).is_some_and(|w| {
                *w == kind
                    || (*w == "file"
                        && kind == "note"
                        && files::from_cloud(&tx, id).unwrap_or(false))
            });
            if !same {
                index::remove(&tx, id)?;
                tx.execute("DELETE FROM nodes WHERE id=?1", [id])?;
            }
        }
        for (name, ..) in files::attachments(&tx)? {
            if wanted.get(name.as_str()).is_none_or(|w| *w != "attachment") {
                tx.execute("DELETE FROM attachments WHERE name=?1", [name])?;
            }
        }
        let in_tree = || items.iter().filter(|i| i.kind != "attachment");
        for item in in_tree() {
            tx.execute(
                "INSERT INTO nodes(id,parent,name,kind,version,private) VALUES(?1,NULL,'/'||?1,?2,1,?3)
                 ON CONFLICT(id) DO UPDATE SET private=excluded.private",
                params![item.id, item.kind, !item.team],
            )?;
        }
        let mut missing = Vec::new();
        for item in in_tree() {
            let (parent, name) = match item.path.rsplit_once('/') {
                Some((above, name)) => {
                    let parent = folders.get(above);
                    (
                        Some(*parent.ok_or_else(|| Error::Invalid(item.path.clone()))?),
                        name,
                    )
                }
                None => (None, item.path.as_str()),
            };
            if !tree::plain_name(name) {
                return Err(Error::Invalid(item.path.clone()));
            }
            tx.execute(
                "UPDATE nodes SET parent=?2,name=?3 WHERE id=?1",
                params![item.id, parent, name],
            )?;
            if item.kind == "note" {
                let here = body(&tx, &item.id, None).optional_text()?;
                if here.as_deref().map(etag) != item.etag {
                    missing.push(item.id.clone());
                }
            }
        }
        for item in items {
            if matches!(item.kind.as_str(), "file" | "attachment")
                && files::cloud_version(&tx, &self.blobs, &item.id, &item.kind)? != item.etag
            {
                missing.push(item.id.clone());
            }
        }
        looks::undated(&tx)?;
        tx.commit()?;
        Ok(missing)
    }

    /// Texts for notes already placed. One whose note is no longer placed is ignored.
    pub fn take(&mut self, texts: &[(String, String)]) -> Result<()> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        for (id, text) in texts {
            let node = match tree::get(&tx, id, crate::Role::Owner) {
                Ok(node) if node.kind == "note" => node,
                Ok(_) | Err(Error::NotFound) => continue,
                Err(e) => return Err(e),
            };
            tx.execute("DELETE FROM revisions WHERE id=?1", [id])?;
            crate::together::forget(&tx, id)?;
            index::import(&tx, id, text)?;
            insert_revision(&tx, &node, text)?;
        }
        looks::undated(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// What is really stored, read back text by text. `reach` answers who can open each one where it is,
    /// rather than what is set on it alone.
    pub fn inventory(&self, reach: bool) -> Result<Vec<Item>> {
        type Row = (Option<String>, String, String, bool);
        let nodes: HashMap<String, Row> = self
            .db
            .prepare("SELECT id,parent,name,kind,private FROM nodes")?
            .query_map([], |r| {
                Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut items = Vec::with_capacity(nodes.len());
        let known = self.known()?;
        for (id, (parent, name, kind, private)) in &nodes {
            let mut path = name.clone();
            let team = if reach {
                tree::get(&self.db, id, crate::Role::Owner)?.team
            } else {
                !private
            };
            let mut above = parent.as_ref();
            let mut depth = 0;
            while let Some(up) = above {
                let (next, name, _, _) = nodes.get(up).ok_or(Error::NotFound)?;
                path = format!("{name}/{path}");
                above = next.as_ref();
                depth += 1;
                if depth > nodes.len() {
                    return Err(Error::Invalid("folders in a circle".into()));
                }
            }
            let mut item = Item {
                id: id.clone(),
                path,
                kind: kind.clone(),
                etag: None,
                size: 0,
                team,
            };
            // The cloud keeps a note's words by its `.md`, and anything else as a file. What it already has stays
            // what it is there, whatever it is called now.
            if kind == "file"
                || (kind == "note"
                    && (files::from_cloud(&self.db, id)?
                        || (!known.contains(&cloud_id(id)) && !is_note(name))))
            {
                item.kind = "file".into();
                item.etag = files::cloud_version(&self.db, &self.blobs, id, "file")?;
                item.size = files::here(&self.db, id, "file")?.map_or(0, |(_, size)| size);
            } else if kind == "note" {
                let text = body(&self.db, id, None).optional_text()?;
                item.etag = text.as_deref().map(etag);
                item.size = text.map_or(0, |t| t.len() as u64);
            }
            items.push(item);
        }
        for (name, _, size) in files::attachments(&self.db)? {
            items.push(Item {
                path: format!("{ATTACHMENTS}{name}"),
                kind: "attachment".into(),
                etag: files::cloud_version(&self.db, &self.blobs, &name, "attachment")?,
                size,
                team: false,
                id: name,
            });
        }
        items.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(items)
    }

    pub fn text(&self, id: &str) -> Result<String> {
        body(&self.db, id, None)
    }

    /// The ids the cloud has had from here or given here. Only these may be missed as deleted.
    pub fn known(&self) -> Result<HashSet<String>> {
        let kept = self
            .db
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE name='cloud_ids'",
                [],
                |_| Ok(()),
            )
            .optional()?;
        if kept.is_none() {
            return Ok(HashSet::new());
        }
        Ok(self
            .db
            .prepare("SELECT id FROM cloud_ids")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn remember<'a>(&mut self, ids: impl Iterator<Item = &'a str>) -> Result<()> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS cloud_ids(id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID;",
        )?;
        for id in ids {
            tx.execute("INSERT OR IGNORE INTO cloud_ids(id) VALUES(?1)", [id])?;
        }
        tx.commit()?;
        Ok(())
    }
}

/// Where the cloud keeps attachments. Never a place in the tree: its names start with no dot.
pub const ATTACHMENTS: &str = ".context/assets/images/";

fn is_note(name: &str) -> bool {
    name.len() > 3 && name.to_lowercase().ends_with(".md")
}

trait OptionalText {
    fn optional_text(self) -> Result<Option<String>>;
}
impl OptionalText for Result<String> {
    fn optional_text(self) -> Result<Option<String>> {
        match self {
            Ok(text) => Ok(Some(text)),
            Err(Error::NotFound) => Ok(None),
            Err(e) => Err(e),
        }
    }
}

/// Written beside the arriving copy just before the cloud is asked to switch, and beside the leaving one likewise. If
/// the answer is lost, this is how the next try knows to ask again rather than start over.
const ASKED: &str = "asked";
const ASKED_ARRIVING: &str = "asked-arriving";

/// Where one hosted workspace is, as its folder says it: with no account, no grant and no connection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    /// Empty for a folder whose own word for it can't be read.
    pub id: String,
    /// Its notes are here.
    pub here: bool,
    /// The way of a switch nobody has heard the end of.
    pub asked: Option<&'static str>,
    /// It was here, and the last thing that happened was its return to the cloud.
    pub returned: bool,
}

impl Place {
    /// Whether deleting its folder could lose the only copy.
    pub fn kept(&self) -> bool {
        self.here || self.asked.is_some()
    }
}

/// Every hosted workspace with a folder under `root`, for any account. What can't be read is an error, never "none".
pub fn places(root: &Path) -> Result<Vec<Place>> {
    fn folders(at: &Path) -> Result<Vec<PathBuf>> {
        match fs::read_dir(at) {
            Ok(all) => all.map(|entry| Ok(entry?.path())).collect(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
            Err(e) => Err(e.into()),
        }
    }
    let mut all = vec![];
    for account in folders(root)? {
        let hosts = account
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with(".host-"));
        if !hosts || !account.is_dir() {
            continue;
        }
        for path in folders(&account)?.into_iter().filter(|p| p.is_dir()) {
            let (data, moving) = (path.join("data"), path.join("moving"));
            let here = data.try_exists()?;
            let arriving = if here { &data } else { &moving };
            let asked = if here && data.join(ASKED).try_exists()? {
                Some("cloud")
            } else if arriving.join(ASKED_ARRIVING).try_exists()? {
                Some("mac")
            } else {
                None
            };
            all.push(Place {
                id: crate::device::metadata_text(&path, "id").unwrap_or_default(),
                here,
                asked,
                returned: !here && !moving.try_exists()? && path.join("backup-1").try_exists()?,
            });
        }
    }
    Ok(all)
}

impl Device {
    fn arriving(&self, id: &str) -> Result<PathBuf> {
        Ok(self.reservation(id)?.join("moving"))
    }

    /// The copy being built. Made on the first call, carried on with after that, and refused once this Mac has the
    /// workspace itself.
    pub fn moving(&self, id: &str) -> Result<Engine> {
        if self.reservation(id)?.join("data").try_exists()? {
            return Err(Error::Conflict("already on this computer".into()));
        }
        let path = self.arriving(id)?;
        crate::device::ensure_folder(&path)?;
        if !path.join("name").try_exists()? {
            drop(Engine::open(&path)?);
            fs::write(path.join("name"), "-")?;
        }
        crate::device::checked(&path)?;
        Engine::open(path)
    }

    /// Which way a switch was asked for whose answer never came.
    pub fn asked(&self, id: &str) -> Result<Option<&'static str>> {
        let path = match self.reservation(id) {
            // Nothing was ever kept here for this account.
            Err(Error::Io(e)) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            path => path?,
        };
        if path.join("data").join(ASKED).try_exists()? {
            return Ok(Some("cloud"));
        }
        // In `data`, the switch was heard and the copy was still being made the workspace when it stopped.
        let arriving = path.join("data").join(ASKED_ARRIVING).try_exists()?
            || (!path.join("data").try_exists()?
                && path.join("moving").join(ASKED_ARRIVING).try_exists()?);
        Ok(arriving.then_some("mac"))
    }

    pub fn ask_arriving(&self, id: &str, asked: bool) -> Result<()> {
        mark(self.arriving(id)?.join(ASKED_ARRIVING), asked)
    }

    /// The name and address of a copy whose switch was heard, and that stopped while it was being made the workspace.
    /// It only has to be published again: the cloud has already said yes.
    pub fn heard(&self, id: &str) -> Result<Option<(String, String)>> {
        let data = self.reservation(id)?.join("data");
        if !data.join(ASKED_ARRIVING).try_exists()? {
            return Ok(None);
        }
        let said = |field| crate::device::metadata_text(&data, field);
        Ok(Some((said("name")?, said("slug")?)))
    }

    /// The cloud has switched: the finished copy becomes the workspace, in one rename. Safe to repeat.
    pub fn publish(&mut self, id: &str, server: &str, name: &str, slug: &str) -> Result<()> {
        let path = self.reservation(id)?;
        let data = path.join("data");
        if !data.try_exists()? {
            let mut copy = self.moving(id)?;
            let whole: String = copy.db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
            if whole != "ok" {
                return Err(Error::Invalid("the copy is damaged".into()));
            }
            let ids: Vec<String> = copy.inventory(false)?.into_iter().map(|i| i.id).collect();
            copy.remember(ids.iter().map(String::as_str))?;
            copy.sweep_files()?;
            copy.place_all()?;
            drop(copy);
            let arriving = self.arriving(id)?;
            crate::device::titled(name, slug)?;
            fs::write(arriving.join("name"), name)?;
            fs::write(arriving.join("slug"), slug)?;
            fs::rename(arriving, &data)?;
        }
        self.host(id, server, name, slug)?;
        mark(data.join(ASKED_ARRIVING), false)
    }

    /// Drops an unfinished copy. The original it was made from is in the cloud and was never changed.
    pub fn discard(&self, id: &str) -> Result<()> {
        if self.asked(id)?.is_some() {
            return Err(Error::Conflict("the switch was asked for".into()));
        }
        let path = self.arriving(id)?;
        if path.try_exists()? {
            crate::device::directory(&path)?;
            fs::remove_dir_all(path)?;
        }
        Ok(())
    }

    /// Stops or allows changes to a workspace here, whoever already has it open.
    pub fn still(&mut self, id: &str, still: bool) -> Result<()> {
        let data = self.reservation(id)?.join("data");
        let writer = self.hosted_writer(id)?;
        let mut engine = writer.lock().map_err(|_| Error::Forbidden)?;
        mark(data.join(ASKED), still)?;
        engine.still = still;
        Ok(())
    }

    /// The cloud has the notes again: the copy here is put aside as a backup, unlisted and unopened, never deleted.
    pub fn retire(&mut self, id: &str) -> Result<()> {
        let path = self.reservation(id)?;
        let data = path.join("data");
        if self.asked(id)? != Some("cloud") {
            return Err(Error::Forbidden);
        }
        if let Some(open) = self.writers.remove(id) {
            // A session that still holds it can read what it had, and change nothing.
            debug_assert!(Arc::strong_count(&open) >= 1);
            open.lock().map_err(|_| Error::Forbidden)?.still = true;
        }
        mark(path.join("published"), false)?;
        let mut n = 1;
        while path.join(format!("backup-{n}")).try_exists()? {
            n += 1;
        }
        fs::rename(data, path.join(format!("backup-{n}")))?;
        let selected = self
            .hosts
            .as_ref()
            .ok_or(Error::Forbidden)?
            .join(".selected");
        if fs::read_to_string(&selected).is_ok_and(|held| held == id) {
            fs::remove_file(selected)?;
        }
        Ok(())
    }
}

fn mark(path: PathBuf, set: bool) -> Result<()> {
    if set {
        fs::write(path, "")?;
    } else if path.try_exists()? {
        fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
