//! Unsent edits and drafts, as the page's own key and value strings.

use crate::error::Result;
use crate::files;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

pub struct QueueStore {
    db: Mutex<Connection>,
    damaged: Option<PathBuf>,
}

/// What became of a write the page kept in its own journal because it never heard this store answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Replayed {
    /// It was newer than what is held, or nothing was held: it is the value now.
    Applied,
    /// It is what is held already.
    Same,
    /// Something newer is held. The journalled value is kept beside it, see [`QueueStore::displaced`].
    Displaced,
}

/// An older value that lost to a newer one without the page having merged them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Displaced {
    pub key: String,
    pub value: String,
    pub at: i64,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS item (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS displaced (key TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (key, value)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS done (name TEXT PRIMARY KEY) WITHOUT ROWID;
";

impl QueueStore {
    /// Opens (or makes) the queue under `dir`.
    ///
    /// A file SQLite cannot read is renamed and a new one started, with as much
    /// as can be read copied over. It is never deleted: it may be the only copy
    /// of somebody's words.
    pub fn open(dir: &Path) -> Result<Self> {
        files::private_dir(dir)?;
        let path = dir.join("queue.db");
        match Self::connect(&path) {
            Ok(db) => Ok(Self::from(db, None)),
            Err(e) if is_damage(&e) => {
                let aside = files::set_aside(&path)?;
                let mut db = Self::connect(&path)?;
                salvage(&aside, &mut db);
                Ok(Self::from(db, Some(aside)))
            }
            Err(e) => Err(e),
        }
    }

    fn from(db: Connection, damaged: Option<PathBuf>) -> Self {
        Self {
            db: Mutex::new(db),
            damaged,
        }
    }

    fn connect(path: &Path) -> Result<Connection> {
        let db = files::connect(path)?;
        // On the disk, not in the drive's cache, before a write is answered. `fullfsync` is macOS's.
        db.execute_batch("PRAGMA synchronous=FULL; PRAGMA fullfsync=ON;")?;
        db.execute_batch(SCHEMA)?;
        let verdict: String = db.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
        if verdict != "ok" {
            return Err(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
                None,
            )
            .into());
        }
        Ok(db)
    }

    /// Where a damaged queue was moved to at this launch, for the app to say so.
    pub fn damaged(&self) -> Option<&Path> {
        self.damaged.as_deref()
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        // A panic elsewhere left no half-written transaction: SQLite rolled it back.
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn get(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .db()
            .prepare_cached("SELECT value FROM item WHERE key = ?1")?
            .query_row([key], |r| r.get(0))
            .optional()?)
    }

    /// Answers only once the value is on the disk. `at` is the page's clock in milliseconds.
    pub fn set(&self, key: &str, value: &str, at: i64) -> Result<()> {
        self.db()
            .prepare_cached(
                "INSERT INTO item (key, value, at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at",
            )?
            .execute(params![key, value, at])?;
        Ok(())
    }

    /// A write the page journalled and never saw answered, sent again at the next load.
    ///
    /// Unlike [`set`](Self::set) it may be old: the page can have run from the
    /// other origin since. So the newer of the two is the value, and the other
    /// is kept rather than dropped.
    pub fn replay(&self, key: &str, value: &str, at: i64) -> Result<Replayed> {
        let mut db = self.db();
        let tx = db.transaction()?;
        let held: Option<(String, i64)> = tx
            .query_row("SELECT value, at FROM item WHERE key = ?1", [key], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let outcome = match held {
            Some((held, _)) if held == value => Replayed::Same,
            Some((_, held_at)) if held_at >= at => {
                keep_aside(&tx, key, value, at)?;
                Replayed::Displaced
            }
            _ => {
                tx.execute(
                    "INSERT INTO item (key, value, at) VALUES (?1, ?2, ?3)
                     ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at",
                    params![key, value, at],
                )?;
                Replayed::Applied
            }
        };
        tx.commit()?;
        Ok(outcome)
    }

    /// Takes the key and anything displaced under it.
    pub fn remove(&self, key: &str) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        tx.execute("DELETE FROM item WHERE key = ?1", [key])?;
        tx.execute("DELETE FROM displaced WHERE key = ?1", [key])?;
        tx.commit()?;
        Ok(())
    }

    /// Folds the log in and cuts it, so nothing removed is still readable in the files. For the end of a sign-out.
    pub fn settle(&self) -> Result<()> {
        self.db()
            .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
        Ok(())
    }

    /// Every key holding anything, displaced values included, so a sign-out that lists and removes misses none.
    pub fn keys(&self) -> Result<Vec<String>> {
        let db = self.db();
        let mut statement =
            db.prepare_cached("SELECT key FROM item UNION SELECT key FROM displaced ORDER BY key")?;
        let keys = statement
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(keys)
    }

    pub fn displaced(&self) -> Result<Vec<Displaced>> {
        let db = self.db();
        let mut statement =
            db.prepare_cached("SELECT key, value, at FROM displaced ORDER BY key, at")?;
        let found = statement
            .query_map([], |r| {
                Ok(Displaced {
                    key: r.get(0)?,
                    value: r.get(1)?,
                    at: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(found)
    }

    /// Whether [`import_once`](Self::import_once) has already finished under `name`.
    pub(crate) fn imported(&self, name: &str) -> Result<bool> {
        Ok(self
            .db()
            .query_row("SELECT 1 FROM done WHERE name = ?1", [name], |_| Ok(()))
            .optional()?
            .is_some())
    }

    /// Adds what is not here yet and marks `name` done, in one step. Never overwrites: what is here is newer.
    pub(crate) fn import_once(&self, name: &str, items: &[(String, String)]) -> Result<usize> {
        let mut db = self.db();
        let tx = db.transaction()?;
        let mut added = 0;
        for (key, value) in items {
            added += tx.execute(
                "INSERT OR IGNORE INTO item (key, value, at) VALUES (?1, ?2, 0)",
                params![key, value],
            )?;
        }
        tx.execute("INSERT OR IGNORE INTO done (name) VALUES (?1)", [name])?;
        tx.commit()?;
        Ok(added)
    }
}

fn keep_aside(db: &Connection, key: &str, value: &str, at: i64) -> Result<()> {
    db.execute(
        "INSERT OR IGNORE INTO displaced (key, value, at) VALUES (?1, ?2, ?3)",
        params![key, value, at],
    )?;
    Ok(())
}

fn is_damage(e: &crate::Error) -> bool {
    use rusqlite::ErrorCode::{DatabaseCorrupt, NotADatabase};
    matches!(e, crate::Error::Sqlite(e) if matches!(e.sqlite_error_code(), Some(DatabaseCorrupt | NotADatabase)))
}

/// Copies whatever rows still read. Best effort: the damaged file itself is kept either way.
fn salvage(aside: &Path, db: &mut Connection) {
    let Ok(old) = Connection::open_with_flags(aside, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return;
    };
    for table in ["item", "displaced"] {
        let Ok(mut rows) = old.prepare(&format!("SELECT key, value, at FROM {table}")) else {
            continue;
        };
        let Ok(rows) = rows.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        }) else {
            continue;
        };
        // Stops at the first row that does not read: past damage, the rest cannot be trusted.
        for (key, value, at) in rows.map_while(|r| r.ok()) {
            let _ = db.execute(
                &format!("INSERT OR IGNORE INTO {table} (key, value, at) VALUES (?1, ?2, ?3)"),
                params![key, value, at],
            );
        }
    }
    // An import that ran must not run again over words that were sent or deleted since.
    if let Ok(name) = old.query_row("SELECT name FROM done", [], |r| r.get::<_, String>(0)) {
        let _ = db.execute("INSERT OR IGNORE INTO done (name) VALUES (?1)", [name]);
    }
}
