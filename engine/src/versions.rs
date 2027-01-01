//! A note's earlier saves, as somebody chooses among them: which there are, how long each was, and when it was saved.
//!
//! The words are `revisions`, as ever. When each was saved is beside them, for what was saved here since this was kept:
//! one from before, or one that arrived from somewhere else, has no time.
use crate::{Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

/// Saves listed at once, the newest.
const MOST: i64 = 50;

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS revised(
             id TEXT NOT NULL, version INTEGER NOT NULL, at INTEGER NOT NULL,
             PRIMARY KEY(id,version)) WITHOUT ROWID;
         CREATE TRIGGER IF NOT EXISTS revised_saved AFTER INSERT ON revisions BEGIN
             INSERT OR REPLACE INTO revised VALUES(NEW.id,NEW.version,unixepoch()*1000); END;
         CREATE TRIGGER IF NOT EXISTS revised_gone AFTER DELETE ON revisions
             BEGIN DELETE FROM revised WHERE id=OLD.id AND version=OLD.version; END;",
    )?;
    Ok(())
}

/// What arrived was not written today.
pub fn undated(db: &Connection) -> Result<()> {
    db.execute("DELETE FROM revised", [])?;
    Ok(())
}

/// With no `revision` the newest saves, newest first; with one, its words.
pub fn read(db: &Connection, id: &str, revision: Option<i64>) -> Result<Value> {
    // One opened only to be read may be from before the times were kept.
    let timed: bool = db
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='revised')")?
        .query_row([], |r| r.get(0))?;
    let at = if timed {
        "(SELECT at FROM revised t WHERE t.id=r.id AND t.version=r.version)"
    } else {
        "NULL"
    };
    if let Some(revision) = revision {
        return db
            .prepare_cached(&format!(
                "SELECT version,{at},markdown FROM revisions r WHERE id=?1 AND version=?2"
            ))?
            .query_row(params![id, revision], |r| {
                Ok(
                    json!({"version":r.get::<_, i64>(0)?,"at":r.get::<_, Option<i64>>(1)?,
                    "markdown":r.get::<_, String>(2)?}),
                )
            })
            .optional()?
            .ok_or(Error::NotFound);
    }
    let saves = db
        .prepare_cached(&format!(
            "SELECT version,{at},markdown FROM revisions r WHERE id=?1 ORDER BY version DESC LIMIT ?2"
        ))?
        .query_map(params![id, MOST], |r| {
            let markdown: String = r.get(2)?;
            Ok(json!({"version":r.get::<_, i64>(0)?,"at":r.get::<_, Option<i64>>(1)?,
                "lines":markdown.lines().filter(|line| !line.trim().is_empty()).count(),
                "characters":markdown.encode_utf16().count()}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!(saves))
}

#[cfg(test)]
mod tests;
