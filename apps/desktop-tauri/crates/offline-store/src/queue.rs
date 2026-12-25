//! Unsent edits and drafts, as the page's own key and value strings.

use crate::error::Result;
use crate::files;
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

pub struct QueueStore {
    db: Mutex<Connection>,
    damaged: Option<PathBuf>,
}

/// One key as this store last heard of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Row {
    pub key: String,
    /// `None` when the page removed it. Kept until the page says it is sure, so a removal its own storage lost can be
    /// told from a value it never had.
    pub value: Option<String>,
    /// The page's clock in milliseconds.
    pub at: i64,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS item (key TEXT PRIMARY KEY, value TEXT, at INTEGER NOT NULL) WITHOUT ROWID;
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

    /// Answers only once it is on the disk. The last call wins, whatever its clock says.
    pub fn set(&self, key: &str, value: Option<&str>, at: i64) -> Result<()> {
        self.db()
            .prepare_cached(
                "INSERT INTO item (key, value, at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at",
            )?
            .execute(params![key, value, at])?;
        Ok(())
    }

    /// Takes the key itself, which can name a note. The file's old pages are cleared too when nothing is left.
    pub fn forget(&self, key: &str) -> Result<()> {
        let db = self.db();
        db.execute("DELETE FROM item WHERE key = ?1", [key])?;
        let left: bool = db.query_row("SELECT EXISTS (SELECT 1 FROM item)", [], |r| r.get(0))?;
        if !left {
            db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
        }
        Ok(())
    }

    pub fn rows(&self) -> Result<Vec<Row>> {
        let db = self.db();
        let mut statement = db.prepare_cached("SELECT key, value, at FROM item ORDER BY key")?;
        let rows = statement
            .query_map([], read_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }
}

fn read_row(row: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        key: row.get(0)?,
        value: row.get(1)?,
        at: row.get(2)?,
    })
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
    let Ok(mut statement) = old.prepare("SELECT key, value, at FROM item") else {
        return;
    };
    let Ok(rows) = statement.query_map([], read_row) else {
        return;
    };
    // Stops at the first row that does not read: past damage, the rest cannot be trusted.
    for row in rows.map_while(|r| r.ok()) {
        let _ = db.execute(
            "INSERT OR IGNORE INTO item (key, value, at) VALUES (?1, ?2, ?3)",
            params![row.key, row.value, row.at],
        );
    }
}
