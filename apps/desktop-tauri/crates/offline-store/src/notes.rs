//! The offline copy of notes: one row per file, so nothing has to read or rewrite the whole list.
//!
//! The page's rules still decide what goes in (`mirror.ts`): the index is the
//! commit point, and a body is served only when the index names its version.
//! What moved here is where it is kept and how it is asked for.

use crate::error::{Error, Result};
use crate::files;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

/// The clearance a copy was taken at. Part of every address, so a member's session cannot name an owner's copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Private,
    Team,
}

impl Scope {
    fn name(self) -> &'static str {
        match self {
            Scope::Private => "private",
            Scope::Team => "team",
        }
    }

    /// The clearances this one may be served from, best first. Never `private` for `team`.
    fn readable(self) -> &'static [Scope] {
        match self {
            Scope::Private => &[Scope::Private, Scope::Team],
            Scope::Team => &[Scope::Team],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Slot {
    Current,
    Base,
    Pictures,
    Lists,
}

impl Slot {
    fn name(self) -> &'static str {
        match self {
            Slot::Current => "current",
            Slot::Base => "base",
            Slot::Pictures => "pictures",
            Slot::Lists => "lists",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Root {
    pub scope: Scope,
    pub workspace_id: String,
}

/// One note, whole: its row and the text at the version the row names.
#[derive(Debug, Clone, Serialize)]
pub struct NoteRead {
    pub scope: Scope,
    pub entry: Box<RawValue>,
    pub text: String,
}

/// What is directly inside one folder.
#[derive(Debug, Clone, Default, Serialize)]
pub struct FolderPage {
    /// Files directly here, by path.
    pub entries: Vec<Box<RawValue>>,
    /// Names of the folders directly here.
    pub folders: Vec<String>,
}

/// What the page read out of a note once (its title, first lines, properties), kept at the version it was read from.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Head {
    pub path: String,
    pub etag: String,
    pub head: Box<RawValue>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Changes {
    /// The cursor was not one this copy can continue from: drop what is held and read again.
    pub reset: bool,
    pub changed: Vec<Box<RawValue>>,
    pub removed: Vec<String>,
    /// Pass it back next time.
    pub cursor: String,
    /// More than `limit` was waiting; ask again with `cursor`.
    pub more: bool,
}

pub struct NotesStore {
    writer: Mutex<Connection>,
    /// Its own connection, so opening a note does not wait behind a sync's write.
    reader: Mutex<Connection>,
}

const FORMAT: i64 = 1;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS root (
  id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, workspace TEXT NOT NULL,
  meta TEXT, seq INTEGER NOT NULL DEFAULT 0, UNIQUE (scope, workspace));
CREATE TABLE IF NOT EXISTS entry (
  root INTEGER NOT NULL, path TEXT NOT NULL, seq INTEGER NOT NULL, etag TEXT NOT NULL,
  body INTEGER NOT NULL, encrypted INTEGER NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY (root, path)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS entry_seq ON entry (root, seq);
CREATE TABLE IF NOT EXISTS gone (
  root INTEGER NOT NULL, path TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (root, path)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS gone_seq ON gone (root, seq);
CREATE TABLE IF NOT EXISTS body (
  id INTEGER PRIMARY KEY, root INTEGER NOT NULL, slot TEXT NOT NULL, path TEXT NOT NULL,
  etag TEXT, text TEXT NOT NULL, UNIQUE (root, slot, path));
CREATE TABLE IF NOT EXISTS head (
  root INTEGER NOT NULL, path TEXT NOT NULL, etag TEXT NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY (root, path)) WITHOUT ROWID;
";

/// A row's fields this store reads for itself. The rest of the row is the page's, kept as it was written.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    path: String,
    etag: String,
    #[serde(default)]
    body: bool,
    #[serde(default)]
    encrypted: bool,
}

#[derive(Deserialize, Serialize)]
struct BodyRecord {
    path: String,
    etag: String,
    text: String,
}

impl NotesStore {
    /// Opens (or makes) the copy under `dir`. One that cannot be read is deleted: a sync makes it again.
    pub fn open(dir: &Path) -> Result<Self> {
        files::private_dir(dir)?;
        let path = dir.join("notes.db");
        Self::connect(&path).or_else(|_| {
            files::delete(&path);
            Self::connect(&path)
        })
    }

    fn connect(path: &Path) -> Result<Self> {
        let writer = files::connect(path)?;
        writer.execute_batch("PRAGMA synchronous=NORMAL;")?;
        let format: i64 = writer.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if format != 0 && format != FORMAT {
            return Err(Error::Invalid("another version's copy"));
        }
        writer.execute_batch(SCHEMA)?;
        writer.pragma_update(None, "user_version", FORMAT)?;
        let reader = files::connect(path)?;
        reader.execute_batch("PRAGMA query_only=ON;")?;
        Ok(Self {
            writer: Mutex::new(writer),
            reader: Mutex::new(reader),
        })
    }

    fn write<T>(&self, work: impl FnOnce(&Transaction) -> Result<T>) -> Result<T> {
        let mut db = lock(&self.writer);
        let tx = db.transaction()?;
        let answer = work(&tx)?;
        tx.commit()?;
        Ok(answer)
    }

    /// Several statements that must agree with each other read one snapshot.
    fn read<T>(&self, work: impl FnOnce(&Transaction) -> Result<T>) -> Result<T> {
        let mut db = lock(&self.reader);
        let tx = db.transaction()?;
        work(&tx)
    }

    // --- the page's existing whole-list calls ---

    /// The whole list as the page serialises it. Costs a read of every row: prefer the calls below.
    pub fn read_index(&self, scope: Scope, workspace: &str) -> Result<Option<String>> {
        self.read(|db| {
            let Some((root, Some(meta))) = root_meta(db, scope, workspace)? else {
                return Ok(None);
            };
            let mut out = meta;
            // `meta` is this store's own serialisation of an object, always `{…}` and never empty: it holds `v`.
            out.pop();
            out.push_str(",\"entries\":[");
            let mut statement =
                db.prepare_cached("SELECT json FROM entry WHERE root = ?1 ORDER BY path")?;
            let mut rows = statement.query([root])?;
            let mut first = true;
            while let Some(row) = rows.next()? {
                if !std::mem::take(&mut first) {
                    out.push(',');
                }
                out.push_str(row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?);
            }
            out.push_str("]}");
            Ok(Some(out))
        })
    }

    /// Replaces the whole list, writing only the rows that differ.
    pub fn write_index(&self, scope: Scope, workspace: &str, json: &str) -> Result<()> {
        #[derive(Deserialize)]
        struct Whole<'a> {
            #[serde(borrow)]
            entries: Vec<&'a RawValue>,
        }
        let whole: Whole =
            serde_json::from_str(json).map_err(|_| Error::Invalid("not a list of notes"))?;
        let meta = meta_of(json)?;
        self.write(|db| {
            let root = ensure_root(db, scope, workspace)?;
            db.execute(
                "UPDATE root SET meta = ?2 WHERE id = ?1",
                params![root, meta],
            )?;
            let mut held: HashMap<String, String> = db
                .prepare_cached("SELECT path, json FROM entry WHERE root = ?1")?
                .query_map([root], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            let seq = next_seq(db, root)?;
            for entry in whole.entries {
                let row = row_of(entry)?;
                let before = held.remove(&row.path);
                put_entry(db, root, seq, &row, entry.get(), before.as_deref())?;
            }
            for path in held.keys() {
                drop_entry(db, root, seq, path)?;
            }
            Ok(())
        })
    }

    pub fn read_body(
        &self,
        scope: Scope,
        workspace: &str,
        slot: Slot,
        path: &str,
    ) -> Result<Option<String>> {
        self.read(|db| {
            let held: Option<(Option<String>, String)> = db
                .prepare_cached(
                    "SELECT b.etag, b.text FROM root r JOIN body b ON b.root = r.id
                     WHERE r.scope = ?1 AND r.workspace = ?2 AND b.slot = ?3 AND b.path = ?4",
                )?
                .query_row(params![scope.name(), workspace, slot.name(), path], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?;
            Ok(held.map(|(etag, text)| match etag {
                None => text,
                Some(etag) => {
                    let path = path.to_owned();
                    serde_json::to_string(&BodyRecord { path, etag, text })
                        .expect("three strings are always JSON")
                }
            }))
        })
    }

    /// `record` is the page's own string. A note's `{path, etag, text}` is taken apart so it can be read by version.
    pub fn write_body(
        &self,
        scope: Scope,
        workspace: &str,
        slot: Slot,
        path: &str,
        record: &str,
    ) -> Result<()> {
        let note = match slot {
            Slot::Current | Slot::Base => serde_json::from_str::<BodyRecord>(record)
                .ok()
                .filter(|note| note.path == path),
            Slot::Pictures | Slot::Lists => None,
        };
        let (etag, text) = match &note {
            Some(note) => (Some(note.etag.as_str()), note.text.as_str()),
            None => (None, record),
        };
        self.write(|db| {
            let root = ensure_root(db, scope, workspace)?;
            db.prepare_cached(
                "INSERT INTO body (root, slot, path, etag, text) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (root, slot, path) DO UPDATE SET etag = excluded.etag, text = excluded.text",
            )?
            .execute(params![root, slot.name(), path, etag, text])?;
            Ok(())
        })
    }

    /// Takes what was read out of the note with it: a sealed or deleted note must not leave its title behind.
    pub fn remove_body(&self, scope: Scope, workspace: &str, slot: Slot, path: &str) -> Result<()> {
        self.write(|db| {
            let Some((root, _)) = root_meta(db, scope, workspace)? else {
                return Ok(());
            };
            db.execute(
                "DELETE FROM body WHERE root = ?1 AND slot = ?2 AND path = ?3",
                params![root, slot.name(), path],
            )?;
            if slot == Slot::Current {
                db.execute(
                    "DELETE FROM head WHERE root = ?1 AND path = ?2",
                    params![root, path],
                )?;
            }
            Ok(())
        })
    }

    pub fn roots(&self) -> Result<Vec<Root>> {
        self.read(|db| {
            let mut statement = db.prepare_cached(
                "SELECT scope, workspace FROM root r WHERE meta IS NOT NULL
                 OR EXISTS (SELECT 1 FROM body WHERE root = r.id) ORDER BY id",
            )?;
            let roots = statement
                .query_map([], |r| {
                    Ok(Root {
                        scope: if r.get_ref(0)?.as_str()? == "private" {
                            Scope::Private
                        } else {
                            Scope::Team
                        },
                        workspace_id: r.get(1)?,
                    })
                })?
                .collect::<rusqlite::Result<_>>()?;
            Ok(roots)
        })
    }

    pub fn forget_workspace(&self, workspace: &str) -> Result<()> {
        self.write(|db| {
            for table in ["entry", "gone", "body", "head"] {
                db.execute(
                    &format!(
                        "DELETE FROM {table} WHERE root IN (SELECT id FROM root WHERE workspace = ?1)"
                    ),
                    [workspace],
                )?;
            }
            db.execute("DELETE FROM root WHERE workspace = ?1", [workspace])?;
            Ok(())
        })?;
        self.settle_file()
    }

    pub fn clear_all(&self) -> Result<()> {
        self.write(|db| {
            for table in ["entry", "gone", "body", "head", "root"] {
                db.execute(&format!("DELETE FROM {table}"), [])?;
            }
            Ok(())
        })?;
        self.settle_file()
    }

    /// The log still holds the deleted text until it is folded in and cut to nothing.
    fn settle_file(&self) -> Result<()> {
        // The reader is held too: an open read would stop the log being cut.
        let _reader = lock(&self.reader);
        let db = lock(&self.writer);
        let busy: i64 = db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
        if busy != 0 {
            return Err(Error::Invalid("the copy is still being read"));
        }
        Ok(())
    }

    // --- calls that never touch the whole list ---

    /// One note and its text, from the best copy this clearance may read. `None` is "not on this device".
    pub fn read_note(&self, scope: Scope, workspace: &str, path: &str) -> Result<Option<NoteRead>> {
        self.read(|db| {
            let mut statement = db.prepare_cached(
                "SELECT e.json, b.text FROM root r
                 JOIN entry e ON e.root = r.id AND e.path = ?3 AND e.body = 1
                 JOIN body b ON b.root = r.id AND b.slot = 'current' AND b.path = ?3 AND b.etag = e.etag
                 WHERE r.scope = ?1 AND r.workspace = ?2 AND r.meta IS NOT NULL",
            )?;
            for &at in scope.readable() {
                let found: Option<(String, String)> = statement
                    .query_row(params![at.name(), workspace, path], |r| {
                        Ok((r.get(0)?, r.get(1)?))
                    })
                    .optional()?;
                if let Some((entry, text)) = found {
                    return Ok(Some(NoteRead {
                        scope: at,
                        entry: raw(entry)?,
                        text,
                    }));
                }
            }
            Ok(None)
        })
    }

    /// The list without its rows: when it was synced, whether it is complete, and each folder's default. `None` when
    /// this workspace is not on this device at this clearance.
    pub fn read_meta(&self, scope: Scope, workspace: &str) -> Result<Option<Box<RawValue>>> {
        self.read(|db| match root_meta(db, scope, workspace)? {
            Some((_, Some(meta))) => Ok(Some(raw(meta)?)),
            _ => Ok(None),
        })
    }

    /// What is directly inside `folder` (`""` for the top), at exactly this clearance.
    pub fn list_folder(
        &self,
        scope: Scope,
        workspace: &str,
        folder: &str,
    ) -> Result<Option<FolderPage>> {
        self.read(|db| {
            let Some((root, Some(_))) = root_meta(db, scope, workspace)? else {
                return Ok(None);
            };
            let prefix = if folder.is_empty() {
                String::new()
            } else {
                format!("{folder}/")
            };
            let mut page = FolderPage::default();
            // Steps over each subfolder in one seek, so the cost is what is drawn and not what is underneath it.
            let mut next = db.prepare_cached(
                "SELECT path, json FROM entry WHERE root = ?1 AND path >= ?2 ORDER BY path LIMIT 1",
            )?;
            let mut from = prefix.clone();
            loop {
                let found: Option<(String, String)> = next
                    .query_row(params![root, from], |r| Ok((r.get(0)?, r.get(1)?)))
                    .optional()?;
                let Some((path, json)) = found else { break };
                let Some(rest) = path.strip_prefix(&prefix) else {
                    break;
                };
                match rest.split_once('/') {
                    Some((name, _)) => {
                        page.folders.push(name.to_owned());
                        // '0' is the character after '/', so this is just past everything in that folder.
                        from = format!("{prefix}{name}0");
                    }
                    None => {
                        page.entries.push(raw(json)?);
                        from = path + "\0";
                    }
                }
            }
            Ok(Some(page))
        })
    }

    /// Adds, changes and removes rows without sending the list. `meta`, when given, replaces everything but the rows.
    /// Refused where there is no list yet and no `meta` to start one: a row alone does not say a workspace is here.
    pub fn apply(
        &self,
        scope: Scope,
        workspace: &str,
        put: &[Box<RawValue>],
        remove: &[String],
        meta: Option<&str>,
    ) -> Result<bool> {
        let rows = put
            .iter()
            .map(|entry| Ok((row_of(entry)?, entry.get())))
            .collect::<Result<Vec<_>>>()?;
        let meta = meta.map(meta_of).transpose()?;
        self.write(|db| {
            let listed = matches!(root_meta(db, scope, workspace)?, Some((_, Some(_))));
            if !listed && meta.is_none() {
                return Ok(false);
            }
            let root = ensure_root(db, scope, workspace)?;
            if let Some(meta) = &meta {
                db.execute(
                    "UPDATE root SET meta = ?2 WHERE id = ?1",
                    params![root, meta],
                )?;
            }
            let seq = next_seq(db, root)?;
            let mut held =
                db.prepare_cached("SELECT json FROM entry WHERE root = ?1 AND path = ?2")?;
            for (row, json) in &rows {
                let before: Option<String> = held
                    .query_row(params![root, row.path], |r| r.get(0))
                    .optional()?;
                put_entry(db, root, seq, row, json, before.as_deref())?;
            }
            for path in remove {
                drop_entry(db, root, seq, path)?;
            }
            Ok(true)
        })
    }

    /// Rows that changed since `cursor`, oldest first. `None` for the cursor starts from nothing.
    pub fn changes_since(
        &self,
        scope: Scope,
        workspace: &str,
        cursor: Option<&str>,
        limit: usize,
    ) -> Result<Option<Changes>> {
        self.read(|db| {
            let Some((root, Some(_))) = root_meta(db, scope, workspace)? else {
                return Ok(None);
            };
            // `<root>:<seq>:<path>`. The root's number is never used twice, so a cursor from before a sign-out is refused.
            let position = cursor.and_then(|c| {
                let mut parts = c.splitn(3, ':');
                let of: i64 = parts.next()?.parse().ok()?;
                let seq: i64 = parts.next()?.parse().ok()?;
                (of == root).then(|| (seq, parts.next().unwrap_or("").to_owned()))
            });
            let reset = position.is_none();
            let (mut seq, mut path) = position.unwrap_or_default();
            let mut statement = db.prepare_cached(
                "SELECT seq, path, json FROM entry WHERE root = ?1 AND (seq, path) > (?2, ?3)
                 UNION ALL SELECT seq, path, NULL FROM gone WHERE root = ?1 AND (seq, path) > (?2, ?3)
                 ORDER BY 1, 2 LIMIT ?4",
            )?;
            let limit = limit.clamp(1, 10_000);
            let mut rows = statement.query(params![root, seq, path, limit as i64 + 1])?;
            let mut out = Changes {
                reset,
                ..Changes::default()
            };
            while let Some(row) = rows.next()? {
                if out.changed.len() + out.removed.len() == limit {
                    out.more = true;
                    break;
                }
                seq = row.get(0)?;
                path = row.get(1)?;
                match row.get::<_, Option<String>>(2)? {
                    Some(json) => out.changed.push(raw(json)?),
                    // Starting from nothing, there is nothing to take away.
                    None if reset => {}
                    None => out.removed.push(path.clone()),
                }
            }
            out.cursor = format!("{root}:{seq}:{path}");
            Ok(Some(out))
        })
    }

    /// Keeps what the page read out of notes. One whose version is not the listed one is ignored.
    pub fn write_heads(&self, scope: Scope, workspace: &str, heads: &[Head]) -> Result<()> {
        self.write(|db| {
            let Some((root, _)) = root_meta(db, scope, workspace)? else {
                return Ok(());
            };
            let mut put = db.prepare_cached(
                "INSERT INTO head (root, path, etag, json)
                 SELECT root, path, etag, ?4 FROM entry
                 WHERE root = ?1 AND path = ?2 AND etag = ?3 AND body = 1 AND encrypted = 0
                 ON CONFLICT (root, path) DO UPDATE SET etag = excluded.etag, json = excluded.json",
            )?;
            for head in heads {
                put.execute(params![root, head.path, head.etag, head.head.get()])?;
            }
            Ok(())
        })
    }

    /// Kept heads for everything under `folder` (`""` for all), current versions only.
    pub fn read_heads(&self, scope: Scope, workspace: &str, folder: &str) -> Result<Vec<Head>> {
        self.read(|db| {
            let Some((root, _)) = root_meta(db, scope, workspace)? else {
                return Ok(Vec::new());
            };
            let (from, to) = if folder.is_empty() {
                (String::new(), "\u{10ffff}".to_owned())
            } else {
                (format!("{folder}/"), format!("{folder}0"))
            };
            let mut statement = db.prepare_cached(
                "SELECT h.path, h.etag, h.json FROM head h
                 JOIN entry e ON e.root = h.root AND e.path = h.path AND e.etag = h.etag
                 WHERE h.root = ?1 AND h.path >= ?2 AND h.path < ?3 AND e.body = 1 AND e.encrypted = 0
                 ORDER BY h.path",
            )?;
            let mut rows = statement.query(params![root, from, to])?;
            let mut heads = Vec::new();
            while let Some(row) = rows.next()? {
                heads.push(Head {
                    path: row.get(0)?,
                    etag: row.get(1)?,
                    head: raw(row.get(2)?)?,
                });
            }
            Ok(heads)
        })
    }
}

fn lock(db: &Mutex<Connection>) -> MutexGuard<'_, Connection> {
    db.lock().unwrap_or_else(|e| e.into_inner())
}

fn raw(json: String) -> Result<Box<RawValue>> {
    RawValue::from_string(json).map_err(|_| Error::Invalid("a kept row is not JSON"))
}

fn row_of(entry: &RawValue) -> Result<Row> {
    serde_json::from_str(entry.get()).map_err(|_| Error::Invalid("not a note's row"))
}

/// Everything in the page's list except the rows, which have their own table.
fn meta_of(json: &str) -> Result<String> {
    let mut meta: Map<String, Value> =
        serde_json::from_str(json).map_err(|_| Error::Invalid("not a list of notes"))?;
    meta.remove("entries");
    if !meta.contains_key("v") {
        return Err(Error::Invalid("a list with no version"));
    }
    Ok(Value::Object(meta).to_string())
}

fn root_meta(
    db: &Connection,
    scope: Scope,
    workspace: &str,
) -> Result<Option<(i64, Option<String>)>> {
    Ok(db
        .prepare_cached("SELECT id, meta FROM root WHERE scope = ?1 AND workspace = ?2")?
        .query_row(params![scope.name(), workspace], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?)
}

fn ensure_root(db: &Connection, scope: Scope, workspace: &str) -> Result<i64> {
    if workspace.is_empty() {
        return Err(Error::Invalid("no workspace"));
    }
    db.prepare_cached("INSERT OR IGNORE INTO root (scope, workspace) VALUES (?1, ?2)")?
        .execute(params![scope.name(), workspace])?;
    Ok(db
        .prepare_cached("SELECT id FROM root WHERE scope = ?1 AND workspace = ?2")?
        .query_row(params![scope.name(), workspace], |r| r.get(0))?)
}

fn next_seq(db: &Connection, root: i64) -> Result<i64> {
    Ok(db.query_row(
        "UPDATE root SET seq = seq + 1 WHERE id = ?1 RETURNING seq",
        [root],
        |r| r.get(0),
    )?)
}

/// `syncedAt` moves on every sync of an unchanged note, and that is not a change anybody has to redraw for.
fn same_but_for_sync_time(a: &str, b: &str) -> bool {
    let parse = |json: &str| {
        let mut row: Map<String, Value> = serde_json::from_str(json).ok()?;
        row.remove("syncedAt");
        Some(row)
    };
    matches!((parse(a), parse(b)), (Some(a), Some(b)) if a == b)
}

fn put_entry(
    db: &Connection,
    root: i64,
    seq: i64,
    row: &Row,
    json: &str,
    before: Option<&str>,
) -> Result<()> {
    if before == Some(json) {
        return Ok(());
    }
    if before.is_some_and(|before| same_but_for_sync_time(before, json)) {
        db.prepare_cached("UPDATE entry SET json = ?3 WHERE root = ?1 AND path = ?2")?
            .execute(params![root, row.path, json])?;
        return Ok(());
    }
    db.prepare_cached(
        "INSERT INTO entry (root, path, seq, etag, body, encrypted, json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (root, path) DO UPDATE SET seq = excluded.seq, etag = excluded.etag,
           body = excluded.body, encrypted = excluded.encrypted, json = excluded.json",
    )?
    .execute(params![root, row.path, seq, row.etag, row.body, row.encrypted, json])?;
    db.prepare_cached("DELETE FROM gone WHERE root = ?1 AND path = ?2")?
        .execute(params![root, row.path])?;
    if row.encrypted || !row.body {
        db.prepare_cached("DELETE FROM head WHERE root = ?1 AND path = ?2")?
            .execute(params![root, row.path])?;
    }
    Ok(())
}

fn drop_entry(db: &Connection, root: i64, seq: i64, path: &str) -> Result<()> {
    let dropped = db
        .prepare_cached("DELETE FROM entry WHERE root = ?1 AND path = ?2")?
        .execute(params![root, path])?;
    if dropped == 0 {
        return Ok(());
    }
    db.prepare_cached("DELETE FROM head WHERE root = ?1 AND path = ?2")?
        .execute(params![root, path])?;
    db.prepare_cached("INSERT OR REPLACE INTO gone (root, path, seq) VALUES (?1, ?2, ?3)")?
        .execute(params![root, path, seq])?;
    Ok(())
}
