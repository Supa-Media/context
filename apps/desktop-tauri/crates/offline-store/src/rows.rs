//! One row of the list at a time, and the numbers that say what changed since. Every write here is inside a
//! transaction of `notes.rs`.

use crate::error::{Error, Result};
use crate::notes::Scope;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::value::RawValue;
use serde_json::{Map, Value};

/// A row's fields this store reads for itself. The rest of the row is the page's, kept as it was written.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Row {
    pub(crate) path: String,
    pub(crate) etag: String,
    #[serde(default)]
    pub(crate) body: bool,
    #[serde(default)]
    pub(crate) encrypted: bool,
}

pub(crate) fn raw(json: String) -> Result<Box<RawValue>> {
    RawValue::from_string(json).map_err(|_| Error::Invalid("a kept row is not JSON"))
}

pub(crate) fn row_of(entry: &RawValue) -> Result<Row> {
    serde_json::from_str(entry.get()).map_err(|_| Error::Invalid("not a note's row"))
}

/// Everything in the page's list except the rows, which have their own table.
pub(crate) fn meta_of(json: &str) -> Result<String> {
    let mut meta: Map<String, Value> =
        serde_json::from_str(json).map_err(|_| Error::Invalid("not a list of notes"))?;
    meta.remove("entries");
    if !meta.contains_key("v") {
        return Err(Error::Invalid("a list with no version"));
    }
    Ok(Value::Object(meta).to_string())
}

pub(crate) fn root_meta(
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

pub(crate) fn ensure_root(db: &Connection, scope: Scope, workspace: &str) -> Result<i64> {
    if workspace.is_empty() {
        return Err(Error::Invalid("no workspace"));
    }
    db.prepare_cached("INSERT OR IGNORE INTO root (scope, workspace) VALUES (?1, ?2)")?
        .execute(params![scope.name(), workspace])?;
    Ok(db
        .prepare_cached("SELECT id FROM root WHERE scope = ?1 AND workspace = ?2")?
        .query_row(params![scope.name(), workspace], |r| r.get(0))?)
}

pub(crate) fn next_seq(db: &Connection, root: i64) -> Result<i64> {
    Ok(db.query_row(
        "UPDATE root SET seq = seq + 1 WHERE id = ?1 RETURNING seq",
        [root],
        |r| r.get(0),
    )?)
}

/// `syncedAt` moves on every sync of an unchanged note, and that is not a change anybody has to redraw for.
pub(crate) fn same_but_for_sync_time(a: &str, b: &str) -> bool {
    let parse = |json: &str| {
        let mut row: Map<String, Value> = serde_json::from_str(json).ok()?;
        row.remove("syncedAt");
        Some(row)
    };
    matches!((parse(a), parse(b)), (Some(a), Some(b)) if a == b)
}

pub(crate) fn put_entry(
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

pub(crate) fn drop_entry(db: &Connection, root: i64, seq: i64, path: &str) -> Result<()> {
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
