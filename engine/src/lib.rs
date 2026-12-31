//! Local, single-workspace Context engine. All transports use Command.
pub mod device;
pub mod files;
mod index;
pub mod keepsake;
mod looks;
pub mod moves;
pub mod people;
pub mod together;
mod tree;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid request: {0}")]
    Invalid(String),
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("not found")]
    NotFound,
    #[error("forbidden")]
    Forbidden,
    #[error("database operation failed")]
    Database(#[from] rusqlite::Error),
    #[error("workspace I/O failed")]
    Io(#[from] std::io::Error),
}
impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Invalid(_) => "invalid",
            Self::Conflict(_) => "conflict",
            Self::NotFound => "not_found",
            Self::Forbidden => "forbidden",
            _ => "internal",
        }
    }
}
pub type Result<T> = std::result::Result<T, Error>;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Owner,
    Guest,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Node {
    pub id: String,
    pub parent: Option<String>,
    pub name: String,
    pub kind: String,
    pub version: i64,
    pub private: bool,
    /// Whether everybody in the workspace reads it.
    #[serde(default)]
    pub team: bool,
    /// Said to the owner alone: whether it is where it was let in (`people`). What isn't is closed to everybody else,
    /// whoever the folder is shared with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placed: Option<bool>,
    pub path: String,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    Create {
        parent: Option<String>,
        name: String,
        kind: String,
        #[serde(default)]
        private: bool,
        markdown: Option<String>,
    },
    List {
        parent: Option<String>,
    },
    /// The row at a path, or null: one question however deep it is.
    Find {
        path: String,
    },
    Read {
        id: String,
    },
    Save {
        id: String,
        expected: i64,
        markdown: String,
    },
    Patch {
        id: String,
        expected: i64,
        properties: Value,
    },
    Move {
        id: String,
        expected: i64,
        parent: Option<String>,
        name: String,
    },
    Delete {
        id: String,
        expected: i64,
    },
    History {
        id: String,
    },
    /// The newest saves of a note, or the words of one of them.
    Versions {
        id: String,
        revision: Option<i64>,
    },
    Restore {
        id: String,
        expected: i64,
        revision: i64,
    },
    Query {
        text: Option<String>,
        #[serde(default)]
        properties: Value,
        folder: Option<String>,
    },
    Reindex,
    /// A note as somebody typing in it with others needs it, or `brief`: only which document it is. Named by its
    /// document, which stays the note's own wherever it is moved, else by its id or its path.
    TogetherRead {
        id: Option<String>,
        path: Option<String>,
        document: Option<String>,
        #[serde(default)]
        brief: bool,
    },
    TogetherSave {
        id: String,
        expected: i64,
        from: i64,
        etag: String,
        document: String,
        record: String,
        markdown: Option<String>,
    },
    /// How rows are drawn (`looks.rs`): one folder's rows in this order.
    Arrange {
        parent: Option<String>,
        ids: Vec<String>,
    },
    /// A folder's Sort setting, or with no id the workspace's. No `sort` clears it, `inside` clears those beneath.
    Sort {
        id: Option<String>,
        sort: Option<String>,
        #[serde(default)]
        inside: bool,
    },
    /// The icon of a folder or a note. None takes it away.
    Icon {
        id: String,
        icon: Option<String>,
    },
    /// Every icon by path, and the workspace's own Sort setting.
    Looks,
    /// One piece of a file in the tree, or of an attachment a note names, from `at` on.
    FileRead {
        id: Option<String>,
        attachment: Option<String>,
        #[serde(default)]
        at: u64,
    },
    /// One piece of a file on its way in, called by the hash of the whole. Answers how much of it is here.
    FilePiece {
        hash: String,
        size: u64,
        at: u64,
        data: String,
    },
    /// A whole file that arrived, put where it belongs: a new place, over the version it was opened at, or beside
    /// the notes as an attachment.
    FileKeep {
        hash: String,
        size: u64,
        parent: Option<String>,
        name: Option<String>,
        id: Option<String>,
        expected: Option<i64>,
        attachment: Option<String>,
    },
}
pub struct Engine {
    db: Connection,
    /// On its way back to the cloud: readable, and changed by nobody.
    still: bool,
    blobs: files::Blobs,
}
impl Engine {
    /// Export must never initialize an empty workspace on a mistyped path.
    pub fn open_read_only(path: impl AsRef<Path>) -> Result<Self> {
        let blobs = files::Blobs::of(path.as_ref());
        let db = Connection::open_with_flags(
            path.as_ref().join("workspace.sqlite"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        let schema: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if !matches!(schema, 1 | 2) {
            return Err(Error::Invalid("unsupported schema version".into()));
        }
        Ok(Self {
            db,
            still: false,
            blobs,
        })
    }

    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        std::fs::create_dir_all(path)?;
        let mut db = Connection::open(path.join("workspace.sqlite"))?;
        db.busy_timeout(std::time::Duration::from_secs(5))?;
        db.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;",
        )?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let schema: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if !matches!(schema, 0..=2) {
            return Err(Error::Invalid("unsupported schema version".into()));
        }
        tree::init(&tx)?;
        index::init(&tx)?;
        people::init(&tx)?;
        together::init(&tx)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS revisions (
 id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, markdown TEXT NOT NULL,
 PRIMARY KEY(id,version)) WITHOUT ROWID;",
        )?;
        if schema < 2 {
            files::init(&tx)?;
            tx.execute_batch("PRAGMA user_version=2;")?;
        }
        looks::init(&tx)?;
        versions::init(&tx)?;
        tx.commit()?;
        Ok(Self {
            db,
            still: false,
            blobs: files::Blobs::of(path),
        })
    }

    pub fn execute(&mut self, role: Role, command: Command) -> Result<Value> {
        use Command::*;
        let read = matches!(
            command,
            List { .. }
                | Find { .. }
                | Read { .. }
                | Query { .. }
                | FileRead { .. }
                | TogetherRead { .. }
                | Versions { .. }
                | Looks
        );
        // What a note once said may be from before it was opened to anybody else.
        if role == Role::Guest && (!read || matches!(command, Versions { .. })) {
            return Err(Error::Forbidden);
        }
        if self.still && !(read || matches!(command, History { .. })) {
            return Err(Error::Conflict("this workspace is moving".into()));
        }
        // The bytes are beside the database, so these are not one transaction with it: the row is written last.
        match command {
            FileRead { id, attachment, at } => {
                return self.file_read(role, id.as_deref(), attachment.as_deref(), at)
            }
            FilePiece {
                hash,
                size,
                at,
                data,
            } => return self.file_piece(&hash, size, at, &data),
            FileKeep {
                hash,
                size,
                parent,
                name,
                id,
                expected,
                attachment,
            } => {
                let into = match (name, id, expected, attachment) {
                    (Some(name), None, None, None) => files::Into::New { parent, name },
                    (None, Some(id), Some(expected), None) if parent.is_none() => {
                        files::Into::Over { id, expected }
                    }
                    (None, None, None, Some(name)) if parent.is_none() => {
                        files::Into::Attachment(name)
                    }
                    _ => return Err(Error::Invalid("say where one file goes".into())),
                };
                return self.file_keep(&hash, size, into);
            }
            _ => {}
        }
        let tx = self.db.transaction_with_behavior(if read {
            TransactionBehavior::Deferred
        } else {
            TransactionBehavior::Immediate
        })?;
        let result = Self::apply(&tx, role, command)?;
        tx.commit()?;
        Ok(result)
    }

    fn apply(db: &Connection, role: Role, command: Command) -> Result<Value> {
        use Command::*;
        let result = match command {
            Create {
                parent,
                name,
                kind,
                private,
                markdown,
            } => {
                if kind == "folder" && markdown.is_some() {
                    return Err(Error::Invalid("folders cannot hold Markdown".into()));
                }
                let n = tree::create(db, parent.as_deref(), &name, &kind, private)?;
                if kind == "note" {
                    record(db, &n, markdown.as_deref().unwrap_or_default())?;
                }
                json!(n)
            }
            List { parent } => {
                let mut listed = json!(tree::list(db, parent.as_deref(), role)?);
                looks::onto(db, parent.as_deref(), &mut listed, |_| true)?;
                listed
            }
            Find { path } => found(db, json!(tree::find(db, &path, role)?), |_| true)?,
            Arrange { parent, ids } => looks::arrange(db, parent.as_deref(), &ids, |_| true)?,
            Sort { id, sort, inside } => {
                let inside = if inside {
                    looks::sorted_inside(db, id.as_deref())?
                } else {
                    vec![]
                };
                looks::sort(db, id.as_deref(), sort.as_deref(), &inside)?
            }
            Icon { id, icon } => looks::icon(db, &id, icon.as_deref())?,
            Looks => looks::all(db, |id| match tree::get(db, id, role) {
                Ok(node) => Ok(Some(node.path)),
                Err(Error::NotFound) => Ok(None),
                Err(error) => Err(error),
            })?,
            Read { id } => {
                let n = tree::get(db, &id, role)?;
                if n.kind == "note" {
                    json!({"node":n,"markdown":body(db, &id, None)?,"together":together::etag(db, &id)?})
                } else {
                    json!({"node":n,"markdown":null})
                }
            }
            TogetherRead {
                id,
                path,
                document,
                brief,
            } => {
                let id = together::which(db, id, path, document)?;
                let n = tree::get(db, &id, role)?;
                note(db, &id)?;
                together::read(db, json!(n), &id, brief)?
            }
            TogetherSave {
                id,
                expected,
                from,
                etag,
                document,
                record,
                markdown,
            } => json!(together::save(
                db,
                together::Change {
                    id,
                    expected,
                    from,
                    etag,
                    document,
                    record,
                    markdown
                }
            )?),
            Save {
                id,
                expected,
                markdown,
            } => edit(db, &id, expected, || Ok(markdown))?,
            Patch {
                id,
                expected,
                properties,
            } => edit(db, &id, expected, || {
                index::patch(&body(db, &id, None)?, &properties)
            })?,
            Restore {
                id,
                expected,
                revision,
            } => edit(db, &id, expected, || body(db, &id, Some(revision)))?,
            Move {
                id,
                parent,
                name,
                expected,
            } => {
                let before = tree::get(db, &id, Role::Owner)?;
                let node = tree::relocate(db, &id, parent.as_deref(), &name, expected)?;
                // Where it lands never opens something its owner had closed.
                if node.team && !before.team {
                    tree::close(db, &id)?;
                }
                json!(tree::get(db, &id, Role::Owner)?)
            }
            Delete { id, expected } => {
                tree::remove(db, &id, expected)?;
                index::remove(db, &id)?;
                json!({"deleted":id})
            }
            History { id } => {
                note(db, &id)?;
                let mut stmt =
                    db.prepare("SELECT version FROM revisions WHERE id=? ORDER BY version DESC")?;
                let revisions = stmt
                    .query_map([id], |r| r.get::<_, i64>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                json!(revisions)
            }
            Versions { id, revision } => {
                note(db, &id)?;
                versions::read(db, &id, revision)?
            }
            Query {
                text,
                properties,
                folder,
            } => {
                let prefix = folder
                    .map(|id| {
                        let node = tree::get(db, &id, role)?;
                        if node.kind != "folder" {
                            return Err(Error::Invalid("expected a folder".into()));
                        }
                        Ok(format!("{}/", node.path))
                    })
                    .transpose()?;
                let mut nodes = Vec::new();
                for id in index::query(db, text.as_deref(), &properties)? {
                    match tree::get(db, &id, role) {
                        Ok(n) if prefix.as_ref().is_none_or(|p| n.path.starts_with(p)) => {
                            nodes.push(n)
                        }
                        Ok(_) | Err(Error::NotFound) => (),
                        Err(e) => return Err(e),
                    }
                }
                nodes.sort_by(|a, b| a.path.cmp(&b.path));
                json!(nodes)
            }
            Reindex => {
                db.execute_batch("DELETE FROM note_text; DELETE FROM indexed_notes;")?;
                let mut stmt = db.prepare("SELECT id FROM nodes WHERE kind='note'")?;
                let mut count = 0;
                for id in stmt.query_map([], |r| r.get::<_, String>(0))? {
                    let id = id?;
                    index::import(db, &id, &body(db, &id, None)?)?;
                    count += 1;
                }
                json!({"indexed":count})
            }
            // Answered before a transaction is open (`execute`), and through no other door.
            FileRead { .. } | FilePiece { .. } | FileKeep { .. } => return Err(Error::Forbidden),
        };
        Ok(result)
    }
}

/// A folder that was found, with what its rows are sorted by.
fn found(db: &Connection, mut node: Value, told: impl Fn(&str) -> bool) -> Result<Value> {
    if node["kind"] == "folder" {
        if let Some(sort) = looks::sorted_by(db, node["id"].as_str().unwrap_or_default(), told)? {
            node["sorted_by"] = json!(sort);
        }
    }
    Ok(node)
}
fn note(db: &Connection, id: &str) -> Result<Node> {
    let n = tree::get(db, id, Role::Owner)?;
    if n.kind != "note" {
        return Err(Error::Invalid("expected a note".into()));
    }
    Ok(n)
}
fn body(db: &Connection, id: &str, version: Option<i64>) -> Result<String> {
    db.query_row("SELECT markdown FROM revisions WHERE id=?1 AND (?2 IS NULL OR version=?2) ORDER BY version DESC LIMIT 1",params![id,version],|r|r.get(0)).optional()?.ok_or(Error::NotFound)
}
fn record(db: &Connection, n: &Node, markdown: &str) -> Result<()> {
    index::update(db, &n.id, markdown)?;
    insert_revision(db, n, markdown)
}
fn insert_revision(db: &Connection, n: &Node, markdown: &str) -> Result<()> {
    db.execute(
        "INSERT INTO revisions(id,version,markdown) VALUES(?,?,?)",
        params![n.id, n.version, markdown],
    )?;
    Ok(())
}
fn edit(
    db: &Connection,
    id: &str,
    expected: i64,
    content: impl FnOnce() -> Result<String>,
) -> Result<Value> {
    let mut n = note(db, id)?;
    if expected != n.version {
        return Err(Error::Conflict("stale version".into()));
    }
    let markdown = content()?;
    db.execute("UPDATE nodes SET version=version+1 WHERE id=?", [id])?;
    n.version += 1;
    record(db, &n, &markdown)?;
    Ok(json!(n))
}
mod snapshot;
mod versions;

#[cfg(feature = "parity")]
pub mod compat;
