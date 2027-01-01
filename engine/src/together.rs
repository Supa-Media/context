//! A note several people type in at once, as the computer that keeps the note keeps it.
//!
//! The words are the note's own Markdown (`revisions`), as ever. Beside them is one `record`: what the shared document
//! needs to put two people's typing together. It is made and read by `packages/collaboration/src/oneNote.js`, and
//! nothing here looks inside it. It is never the only copy of anything: without it, or with a note changed by
//! something that knows nothing of it, the next one is made from the Markdown.
use crate::{body, edit, note, tree, Error, Node, Result, Role};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};

/// Typing saves every few seconds. What is typed within this long of a kept version replaces it.
const ONE_VERSION: i64 = 5 * 60;

/// One change, made whole or not at all: only over the version and the record it was made from.
#[derive(Debug, Deserialize)]
pub struct Change {
    pub id: String,
    pub expected: i64,
    /// Which record it was made from, 0 for none.
    pub from: i64,
    /// The version everybody typing in it knows these words by.
    pub etag: String,
    pub document: String,
    pub record: String,
    /// The note's words, when they changed.
    pub markdown: Option<String>,
}

pub(crate) fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS together(
             id TEXT PRIMARY KEY NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
             rev INTEGER NOT NULL, document TEXT NOT NULL, etag TEXT NOT NULL, record TEXT NOT NULL,
             words INTEGER NOT NULL, since INTEGER NOT NULL) WITHOUT ROWID;
         CREATE UNIQUE INDEX IF NOT EXISTS together_document ON together(document);",
    )?;
    Ok(())
}

/// The note somebody means. The caller still settles whether they may read it.
pub(crate) fn which(
    db: &Connection,
    id: Option<String>,
    path: Option<String>,
    document: Option<String>,
) -> Result<String> {
    if let Some(document) = document {
        let found = db
            .prepare_cached("SELECT id FROM together WHERE document=?1")?
            .query_row([document], |r| r.get(0))
            .optional()?;
        if let Some(found) = found {
            return Ok(found);
        }
    }
    match (id, path) {
        (Some(id), _) => Ok(id),
        (None, Some(path)) => Ok(tree::find(db, &path, Role::Owner)?
            .ok_or(Error::NotFound)?
            .id),
        (None, None) => Err(Error::NotFound),
    }
}

/// Which version of the words is kept now. A move changes a note's version and not its words.
fn words(db: &Connection, id: &str) -> Result<i64> {
    Ok(db
        .prepare_cached("SELECT MAX(version) FROM revisions WHERE id=?1")?
        .query_row([id], |r| r.get(0))?)
}

/// What `read` says: the version people typing in it know these words by, or null where something else changed them
/// since. Always said, so an app can tell a computer that keeps these from one that doesn't.
pub(crate) fn etag(db: &Connection, id: &str) -> Result<Option<String>> {
    let kept: bool = db
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='together')")?
        .query_row([], |r| r.get(0))?;
    if !kept {
        return Ok(None);
    }
    Ok(db
        .prepare_cached("SELECT etag FROM together WHERE id=?1 AND words=?2")?
        .query_row(params![id, words(db, id)?], |r| r.get(0))
        .optional()?)
}

/// `brief` leaves out the words and the record: who may still see it, and which document it is.
pub(crate) fn read(db: &Connection, node: Value, id: &str, brief: bool) -> Result<Value> {
    if brief {
        let document: Option<String> = db
            .prepare_cached("SELECT document FROM together WHERE id=?1")?
            .query_row([id], |r| r.get(0))
            .optional()?;
        return Ok(json!({"node":node,"document":document}));
    }
    let held: Option<(i64, String)> = db
        .prepare_cached("SELECT rev,record FROM together WHERE id=?1")?
        .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    let (from, record) = held.map_or((0, None), |(rev, record)| (rev, Some(record)));
    Ok(json!({"node":node,"markdown":body(db, id, None)?,"from":from,"record":record}))
}

/// The caller has settled who may do this: anybody who reads the note without new words, and who edits it with them.
pub(crate) fn save(db: &Connection, change: Change) -> Result<Node> {
    let Change {
        id,
        expected,
        from,
        etag,
        document,
        record,
        markdown,
    } = change;
    let node = note(db, &id)?;
    let held: Option<(i64, i64, i64)> = db
        .prepare_cached("SELECT rev,words,since FROM together WHERE id=?1")?
        .query_row([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?;
    if node.version != expected || held.map_or(0, |(rev, ..)| rev) != from {
        return Err(Error::Conflict("stale version".into()));
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |at| at.as_secs() as i64);
    let before = words(db, &id)?;
    // The words before these were typing too, moments ago.
    let typing = held.is_some_and(|(_, words, _)| words == before);
    // Something else's words, taken into the document: the next typing never replaces them.
    let mut since = held.filter(|_| typing).map_or(0, |(.., since)| since);
    if let Some(markdown) = markdown {
        edit(db, &id, expected, || Ok(markdown))?;
        if typing && before > 1 && (0..ONE_VERSION).contains(&(now - since)) {
            db.execute(
                "DELETE FROM revisions WHERE id=?1 AND version=?2",
                params![id, before],
            )?;
        } else {
            since = now;
        }
    }
    db.execute(
        "INSERT INTO together(id,rev,document,etag,record,words,since) VALUES(?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(id) DO UPDATE SET rev=excluded.rev, document=excluded.document, etag=excluded.etag,
             record=excluded.record, words=excluded.words, since=excluded.since",
        params![id, from + 1, document, etag, record, words(db, &id)?, since],
    )?;
    tree::get(db, &id, Role::Owner)
}

/// The note arrived again from somewhere else: what was typed together here is not what it holds now.
pub(crate) fn forget(db: &Connection, id: &str) -> Result<()> {
    db.execute("DELETE FROM together WHERE id=?1", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests;
