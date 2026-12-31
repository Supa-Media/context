//! Files kept beside the notes: pictures, PDFs, sheets, sounds, anything a workspace holds that is not a note's text.
//!
//! The bytes are in `files/<sha256>` in the workspace's own folder, so a rename or a backup of that folder carries
//! them, and what they are called is what they must hash to. A file in the tree is a node like a note; an attachment
//! is what a note names (`![[paste-….webp]]`) and has no place in the tree. Bytes come in as pieces, into a `.part`
//! that nothing reads until the whole of it has been hashed (`docs/decisions/storage-and-credentials/hosting-moves.md`).
use crate::{body, device, index, tree, Engine, Error, Node, Result, Role};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{ErrorKind, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::Duration,
};

/// The most one answer carries: small enough for a slow home line to send in the seconds the relay waits.
pub const PIECE: u64 = 512 * 1024;
/// The most one file may be, here and on its way between the cloud and a Mac.
pub const LARGEST: u64 = 25 * 1024 * 1024;
/// A sheet or a mock is text the app edits, up to what a note may be. A larger one is kept and shown as a file.
const LARGEST_TEXT: u64 = 2 * 1024 * 1024;

pub fn init(db: &Connection) -> Result<()> {
    // Only the list of kinds grows, which SQLite documents as safe to do in place.
    let made: String = db.query_row(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='nodes'",
        [],
        |r| r.get(0),
    )?;
    if !made.contains("'file'") {
        let version: i64 = db.query_row("PRAGMA schema_version", [], |r| r.get(0))?;
        db.execute_batch("PRAGMA writable_schema=ON;")?;
        db.execute(
            "UPDATE sqlite_master SET sql=replace(sql,'(''note'',''folder'')','(''note'',''folder'',''file'')')
             WHERE type='table' AND name='nodes'",
            [],
        )?;
        db.execute_batch(&format!(
            "PRAGMA schema_version={}; PRAGMA writable_schema=OFF;",
            version + 1
        ))?;
    }
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS files(
             id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
             version INTEGER NOT NULL, hash TEXT NOT NULL, size INTEGER NOT NULL,
             PRIMARY KEY(id,version)) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS attachments(
             name TEXT PRIMARY KEY NOT NULL, hash TEXT NOT NULL, size INTEGER NOT NULL) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS cloud_files(
             id TEXT PRIMARY KEY NOT NULL, hash TEXT NOT NULL, etag TEXT NOT NULL) WITHOUT ROWID;",
    )?;
    Ok(())
}

/// A sheet or a mock: text the app reads and writes itself (`fileKinds.cjs`).
fn is_text(name: &str) -> bool {
    let name = name.to_lowercase();
    [".csv", ".html"]
        .iter()
        .any(|end| name.len() > end.len() && name.ends_with(end))
}

pub fn hash(bytes: &[u8]) -> String {
    hex(Sha256::new_with_prefix(bytes))
}
fn hex(sum: Sha256) -> String {
    sum.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn valid_hash(hash: &str) -> Result<()> {
    if hash.len() != 64
        || !hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err(Error::Invalid("invalid file hash".into()));
    }
    Ok(())
}

/// The name a note gives an attachment: one plain segment, as the gateway reads it.
pub fn attachment_name(name: &str) -> Result<()> {
    let plain = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-');
    if name.len() > 200
        || name.contains("..")
        || !name.bytes().all(plain)
        || !name.starts_with(|c: char| c.is_ascii_alphanumeric())
    {
        return Err(Error::Invalid("invalid attachment name".into()));
    }
    Ok(())
}

/// Bytes free for this user on the disk that holds `path`.
pub fn free(path: &Path) -> Option<u64> {
    #[cfg(unix)]
    {
        let at = rustix::fs::statvfs(path).ok()?;
        Some(at.f_bavail.saturating_mul(at.f_frsize))
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        None
    }
}

/// What a path holds: a plain file of its own, and nothing linked in from elsewhere.
fn plain_size(path: &Path) -> Result<Option<u64>> {
    let stat = match path.symlink_metadata() {
        Ok(stat) => stat,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    if !stat.is_file() {
        return Err(Error::Forbidden);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if stat.nlink() != 1 {
            return Err(Error::Forbidden);
        }
    }
    Ok(Some(stat.len()))
}

/// The folder of bytes, by the hash each file is called.
#[derive(Clone)]
pub(crate) struct Blobs(PathBuf);
impl Blobs {
    pub fn of(workspace: &Path) -> Self {
        Self(workspace.join("files"))
    }
    fn path(&self, hash: &str) -> Result<PathBuf> {
        valid_hash(hash)?;
        if self.0.try_exists()? {
            device::directory(&self.0)?;
        }
        Ok(self.0.join(hash))
    }
    fn holds(&self, hash: &str, size: u64) -> Result<bool> {
        Ok(plain_size(&self.path(hash)?)? == Some(size))
    }

    /// How much of a file is here.
    fn have(&self, hash: &str, size: u64) -> Result<u64> {
        if self.holds(hash, size)? {
            return Ok(size);
        }
        let part = self.path(hash)?.with_extension("part");
        match plain_size(&part)? {
            // As long as the whole and never finished: nothing that could be carried on with.
            Some(have) if have >= size => {
                fs::remove_file(part)?;
                Ok(0)
            }
            have => Ok(have.unwrap_or(0)),
        }
    }

    /// Adds one piece and says how much is here. A piece that does not follow what is here adds nothing, so whoever
    /// sends carries on from the answer. Whole and not what it was called, it is dropped and has to come again.
    pub fn piece(&self, hash: &str, size: u64, at: u64, bytes: &[u8]) -> Result<u64> {
        let whole = self.path(hash)?;
        if size > LARGEST || at.saturating_add(bytes.len() as u64) > size {
            return Err(Error::Invalid("file is too large".into()));
        }
        let have = self.have(hash, size)?;
        if self.holds(hash, size)? || have != at || (bytes.is_empty() && size > 0) {
            return Ok(have);
        }
        device::ensure_folder(&self.0)?;
        let part = self.0.join(format!("{hash}.part"));
        let mut file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&part)?;
        file.write_all(bytes)?;
        let have = at + bytes.len() as u64;
        if have < size {
            return Ok(have);
        }
        file.sync_all()?;
        drop(file);
        if hashed(&part)? != hash {
            fs::remove_file(&part)?;
            return Err(Error::Invalid("the file arrived damaged".into()));
        }
        fs::rename(part, whole)?;
        Ok(have)
    }

    /// A piece as it is written in a command.
    pub fn take(&self, hash: &str, size: u64, at: u64, data: &str) -> Result<Value> {
        let bytes = STANDARD
            .decode(data)
            .map_err(|_| Error::Invalid("invalid file piece".into()))?;
        Ok(json!({"have":self.piece(hash, size, at, &bytes)?}))
    }

    fn slice(&self, hash: &str, at: u64, most: u64) -> Result<Vec<u8>> {
        let path = self.path(hash)?;
        plain_size(&path)?.ok_or(Error::NotFound)?;
        let mut file = fs::File::open(path)?;
        file.seek(SeekFrom::Start(at))?;
        let mut bytes = vec![];
        file.take(most).read_to_end(&mut bytes)?;
        Ok(bytes)
    }

    /// The whole file, only if it still is what it is called.
    pub fn whole(&self, hash: &str) -> Result<Vec<u8>> {
        let bytes = self.slice(hash, 0, LARGEST + 1)?;
        if self::hash(&bytes) != hash {
            return Err(Error::Invalid("the file here is damaged".into()));
        }
        Ok(bytes)
    }

    /// A whole file already in hand.
    pub fn add(&self, bytes: &[u8]) -> Result<(String, u64)> {
        let (hash, size) = (self::hash(bytes), bytes.len() as u64);
        let have = self.have(&hash, size)?;
        if !self.holds(&hash, size)? {
            self.piece(&hash, size, have, &bytes[have as usize..])?;
        }
        Ok((hash, size))
    }

    /// Takes in everything another workspace's database names, checked on the way.
    pub fn copy_from(&self, from: &Blobs, db: &Connection) -> Result<()> {
        for (hash, _) in named(db)? {
            self.add(&from.whole(&hash)?)?;
        }
        Ok(())
    }

    /// Removes what no row names: pieces of a file that never finished, and files the workspace no longer holds.
    fn sweep(&self, db: &Connection) -> Result<()> {
        if !self.0.try_exists()? {
            return Ok(());
        }
        device::directory(&self.0)?;
        let named: HashSet<String> = named(db)?.into_iter().map(|(hash, _)| hash).collect();
        for item in fs::read_dir(&self.0)? {
            let item = item?;
            if !named.contains(item.file_name().to_string_lossy().as_ref()) {
                fs::remove_file(item.path())?;
            }
        }
        Ok(())
    }
}

fn hashed(path: &Path) -> Result<String> {
    let mut sum = Sha256::new();
    std::io::copy(&mut fs::File::open(path)?, &mut sum)?;
    Ok(hex(sum))
}

fn named(db: &Connection) -> Result<Vec<(String, u64)>> {
    if !kept(db)? {
        return Ok(vec![]);
    }
    Ok(db
        .prepare("SELECT hash,size FROM files UNION SELECT hash,size FROM attachments")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}

/// Whether this database has ever been opened by an app that keeps files. A backup from before has none.
fn kept(db: &Connection) -> Result<bool> {
    let found: i64 = db.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='attachments'",
        [],
        |r| r.get(0),
    )?;
    Ok(found == 1)
}

pub(crate) fn attachments(db: &Connection) -> Result<Vec<(String, String, u64)>> {
    if !kept(db)? {
        return Ok(vec![]);
    }
    Ok(db
        .prepare("SELECT name,hash,size FROM attachments ORDER BY name")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?)
}

pub(crate) fn current(db: &Connection, id: &str) -> Result<(String, u64)> {
    db.query_row(
        "SELECT hash,size FROM files WHERE id=?1 ORDER BY version DESC LIMIT 1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .ok_or(Error::NotFound)
}

pub(crate) fn versions(db: &Connection, id: &str) -> Result<Vec<(i64, String)>> {
    Ok(db
        .prepare("SELECT version,hash FROM files WHERE id=?1 ORDER BY version")?
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}

pub(crate) fn attachment(db: &Connection, name: &str) -> Result<(String, u64)> {
    db.query_row(
        "SELECT hash,size FROM attachments WHERE name=?1",
        [name],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()?
    .ok_or(Error::NotFound)
}

pub(crate) fn record(db: &Connection, node: &Node, hash: &str, size: u64) -> Result<()> {
    db.execute(
        "INSERT INTO files(id,version,hash,size) VALUES(?1,?2,?3,?4)",
        params![node.id, node.version, hash, size],
    )?;
    Ok(())
}

pub(crate) fn attach(db: &Connection, name: &str, hash: &str, size: u64) -> Result<()> {
    attachment_name(name)?;
    db.execute(
        "INSERT INTO attachments(name,hash,size) VALUES(?1,?2,?3)
         ON CONFLICT(name) DO UPDATE SET hash=excluded.hash,size=excluded.size",
        params![name, hash, size],
    )?;
    Ok(())
}

/// Where a file that has arrived goes: over the version it was opened at, to a new place, or to a note's attachments.
pub(crate) enum Into {
    New {
        parent: Option<String>,
        name: String,
    },
    Over {
        id: String,
        expected: i64,
    },
    Attachment(String),
}

/// Names bytes that are here already. A new file is private to its owner unless said otherwise.
pub(crate) fn put(
    db: &Connection,
    hash: &str,
    size: u64,
    into: Into,
    private: bool,
) -> Result<Value> {
    Ok(match into {
        Into::Attachment(name) => {
            attach(db, &name, hash, size)?;
            json!({"attachment":name})
        }
        Into::New { parent, name } => {
            let node = tree::insert(db, parent.as_deref(), &name, "file", private)?;
            record(db, &node, hash, size)?;
            json!(node)
        }
        Into::Over { id, expected } => {
            let mut node = tree::get(db, &id, Role::Owner)?;
            if node.kind != "file" {
                return Err(Error::Invalid("expected a file".into()));
            }
            if node.version != expected {
                return Err(Error::Conflict("stale version".into()));
            }
            db.execute("UPDATE nodes SET version=version+1 WHERE id=?1", [&id])?;
            node.version += 1;
            record(db, &node, hash, size)?;
            json!(node)
        }
    })
}

impl Engine {
    /// One piece of a file in the tree, or of an attachment, which only the owner reads: it has no access of its own.
    pub(crate) fn file_read(
        &self,
        role: Role,
        id: Option<&str>,
        name: Option<&str>,
        at: u64,
    ) -> Result<Value> {
        let (hash, size) = match (id, name) {
            (Some(id), None) => {
                tree::get(&self.db, id, role)?;
                current(&self.db, id)?
            }
            (None, Some(name)) if role == Role::Owner => attachment(&self.db, name)?,
            (None, Some(_)) => return Err(Error::Forbidden),
            _ => return Err(Error::Invalid("name one file".into())),
        };
        self.file_slice(&(hash, size), at)
    }

    pub(crate) fn file_slice(&self, (hash, size): &(String, u64), at: u64) -> Result<Value> {
        let bytes = self.blobs.slice(hash, at, PIECE)?;
        if at > *size || bytes.len() as u64 != PIECE.min(size - at) {
            return Err(Error::Invalid("the file here is damaged".into()));
        }
        Ok(json!({"hash":hash,"size":size,"at":at,"data":STANDARD.encode(bytes)}))
    }

    /// Where other people's files arrive, apart from the workspace's own: whether this Mac already holds some bytes
    /// is not theirs to learn, and knowing a file's hash is not having the file. One folder a person, for the same
    /// reason. What was left there a day ago never got its place and goes.
    pub(crate) fn arrivals(&self, who: &str) -> Result<Blobs> {
        if who.is_empty() {
            return Err(Error::Forbidden);
        }
        let all = self.blobs.0.with_file_name("arrivals");
        device::ensure_folder(&all)?;
        let theirs = Blobs(all.join(hash(who.as_bytes())));
        device::ensure_folder(&theirs.0)?;
        for item in fs::read_dir(&theirs.0)? {
            let item = item?;
            let old = item.metadata()?.modified()?.elapsed().unwrap_or_default();
            if old > Duration::from_secs(24 * 60 * 60) {
                fs::remove_file(item.path())?;
            }
        }
        Ok(theirs)
    }

    /// A whole file that arrived there becomes one the workspace may name.
    pub(crate) fn keep_arrived(&self, who: &str, hash: &str, size: u64) -> Result<()> {
        let arrivals = self.arrivals(who)?;
        if !arrivals.holds(hash, size)? {
            return Err(Error::NotFound);
        }
        self.blobs.add(&arrivals.whole(hash)?)?;
        fs::remove_file(arrivals.path(hash)?)?;
        Ok(())
    }

    pub(crate) fn file_piece(&self, hash: &str, size: u64, at: u64, data: &str) -> Result<Value> {
        self.blobs.take(hash, size, at, data)
    }

    pub(crate) fn file_keep(&mut self, hash: &str, size: u64, into: Into) -> Result<Value> {
        if !self.blobs.holds(hash, size)? {
            return Err(Error::NotFound);
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let answer = put(&tx, hash, size, into, true)?;
        tx.commit()?;
        Ok(answer)
    }

    // --- On its way to or from the cloud (`moves.rs`) ---

    /// Adds a piece of a file that is moving, and says how much of it is here.
    pub fn arrive(&self, hash: &str, size: u64, at: u64, bytes: &[u8]) -> Result<u64> {
        self.blobs.piece(hash, size, at, bytes)
    }

    /// How much of a file that is moving is here already.
    pub fn arrived(&self, hash: &str, size: u64) -> Result<u64> {
        self.blobs.have(hash, size)
    }

    /// Puts a whole file in the place its item was given. A sheet becomes text here, as the app edits it.
    pub fn settle(
        &mut self,
        id: &str,
        kind: &str,
        etag: &str,
        hash: &str,
        size: u64,
    ) -> Result<()> {
        if !self.blobs.holds(hash, size)? {
            return Err(Error::NotFound);
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if kind == "attachment" {
            attach(&tx, id, hash, size)?;
        } else {
            let node = match tree::get(&tx, id, Role::Owner) {
                Ok(node) if node.kind != "folder" => node,
                // Gone from the list since: the next list decides.
                Ok(_) | Err(Error::NotFound) => return Ok(()),
                Err(e) => return Err(e),
            };
            tx.execute("DELETE FROM revisions WHERE id=?1", [id])?;
            crate::together::forget(&tx, id)?;
            tx.execute("DELETE FROM files WHERE id=?1", [id])?;
            index::remove(&tx, id)?;
            let text = if is_text(&node.name) && size <= LARGEST_TEXT {
                String::from_utf8(self.blobs.whole(hash)?).ok()
            } else {
                None
            };
            let kind = if text.is_some() { "note" } else { "file" };
            tx.execute("UPDATE nodes SET kind=?2 WHERE id=?1", params![id, kind])?;
            match text {
                Some(text) => {
                    index::import(&tx, id, &text)?;
                    crate::insert_revision(&tx, &node, &text)?;
                }
                None => record(&tx, &node, hash, size)?,
            }
        }
        in_cloud(&tx, id, hash, etag)?;
        crate::looks::undated(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// The bytes of a file or a sheet as they would be sent, checked against what they were when they were kept.
    pub fn outgoing(&self, id: &str, kind: &str) -> Result<Vec<u8>> {
        if kind == "attachment" {
            return self.blobs.whole(&attachment(&self.db, id)?.0);
        }
        match tree::get(&self.db, id, Role::Owner)?.kind.as_str() {
            "note" => Ok(body(&self.db, id, None)?.into_bytes()),
            _ => self.blobs.whole(&current(&self.db, id)?.0),
        }
    }

    /// The cloud has these bytes now, at this version of its own.
    pub fn sent(&self, id: &str, hash: &str, etag: &str) -> Result<()> {
        in_cloud(&self.db, id, hash, etag)
    }

    /// Reads every file here again and forgets the damaged ones, so the next list asks for them.
    pub fn recheck(&self) -> Result<()> {
        for (hash, _) in named(&self.db)? {
            let path = self.blobs.path(&hash)?;
            if plain_size(&path)?.is_some() && hashed(&path)? != hash {
                fs::remove_file(path)?;
            }
        }
        Ok(())
    }

    pub(crate) fn sweep_files(&self) -> Result<()> {
        self.blobs.sweep(&self.db)
    }
}

fn in_cloud(db: &Connection, id: &str, hash: &str, etag: &str) -> Result<()> {
    db.execute(
        "INSERT INTO cloud_files(id,hash,etag) VALUES(?1,?2,?3)
         ON CONFLICT(id) DO UPDATE SET hash=excluded.hash,etag=excluded.etag",
        params![id, hash, etag],
    )?;
    Ok(())
}

/// Whether the cloud keeps this node as a file: it came from there as one, or was sent as one.
pub(crate) fn from_cloud(db: &Connection, id: &str) -> Result<bool> {
    Ok(db
        .prepare_cached("SELECT 1 FROM cloud_files WHERE id=?1")?
        .exists([id])?)
}

/// The hash and size of what is here now, a sheet's from its words.
pub(crate) fn here(db: &Connection, id: &str, kind: &str) -> Result<Option<(String, u64)>> {
    let found = match kind {
        "attachment" => attachment(db, id),
        _ => current(db, id)
            .or_else(|_| body(db, id, None).map(|text| (hash(text.as_bytes()), text.len() as u64))),
    };
    match found {
        Ok(here) => Ok(Some(here)),
        Err(Error::NotFound) => Ok(None),
        Err(e) => Err(e),
    }
}

/// The cloud's version of what is here, or one it can never have when what is here was changed. `None`: not here
/// whole.
pub(crate) fn cloud_version(
    db: &Connection,
    blobs: &Blobs,
    id: &str,
    kind: &str,
) -> Result<Option<String>> {
    let Some((hash, size)) = here(db, id, kind)? else {
        return Ok(None);
    };
    let bytes = kind == "attachment" || current(db, id).is_ok();
    if bytes && !blobs.holds(&hash, size)? {
        return Ok(None);
    }
    let at: Option<(String, String)> = db
        .query_row("SELECT hash,etag FROM cloud_files WHERE id=?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?;
    Ok(Some(match at {
        Some((was, etag)) if was == hash && !etag.is_empty() => etag,
        _ => format!("mac-{hash}"),
    }))
}

#[cfg(test)]
mod tests;
