//! How a workspace is drawn for everybody in it: the order somebody dragged a folder's rows into, a folder's Sort
//! setting, and the icon a folder or a note was given. None of it is in a note, so none of it changes a version.
//!
//! Here too is when a row was made and last written, which some sorts go by.
//!
//! Kept beside the tree by id, so it follows a row wherever it is moved. The top of the workspace has no row: its own
//! Sort setting is kept under an empty id.
use crate::{Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap, HashSet};

/// Rows one command may order, the cloud's own bound.
const MOST: usize = 500;
/// The step between two neighbours, as the cloud writes it.
const STEP: usize = 10;
const TOP: &str = "";
/// `packages/shared/src/listingSort.cjs`.
const SORTS: [&str; 7] = [
    "custom",
    "name-asc",
    "name-desc",
    "edited-desc",
    "edited-asc",
    "created-desc",
    "created-asc",
];

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS looks(
             id TEXT PRIMARY KEY NOT NULL, place INTEGER, sort TEXT, icon TEXT,
             made INTEGER, saved INTEGER) WITHOUT ROWID;
         CREATE TRIGGER IF NOT EXISTS looks_gone AFTER DELETE ON nodes
             BEGIN DELETE FROM looks WHERE id=OLD.id; END;
         CREATE TRIGGER IF NOT EXISTS looks_made AFTER INSERT ON nodes BEGIN
             INSERT INTO looks(id,made) VALUES(NEW.id,unixepoch()*1000)
             ON CONFLICT(id) DO UPDATE SET made=excluded.made; END;
         CREATE TRIGGER IF NOT EXISTS looks_note_saved AFTER INSERT ON revisions BEGIN
             INSERT INTO looks(id,saved) VALUES(NEW.id,unixepoch()*1000)
             ON CONFLICT(id) DO UPDATE SET saved=excluded.saved; END;
         CREATE TRIGGER IF NOT EXISTS looks_file_saved AFTER INSERT ON files BEGIN
             INSERT INTO looks(id,saved) VALUES(NEW.id,unixepoch()*1000)
             ON CONFLICT(id) DO UPDATE SET saved=excluded.saved; END;",
    )?;
    Ok(())
}

/// A workspace that arrived was not written today: nothing is said of when, until somebody writes here.
pub fn undated(db: &Connection) -> Result<()> {
    db.execute(
        "UPDATE looks SET made=NULL,saved=NULL WHERE made IS NOT NULL OR saved IS NOT NULL",
        [],
    )?;
    crate::versions::undated(db)
}

/// One opened only to be read may be from before any of this was kept.
fn kept(db: &Connection) -> Result<bool> {
    Ok(db
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='looks')")?
        .query_row([], |r| r.get(0))?)
}

/// Adds to each listed row what it is drawn with, where somebody set it. One that isn't `told` is listed as the way to
/// something else: it has its place in the order, and nothing more is said of it.
pub fn onto(
    db: &Connection,
    parent: Option<&str>,
    listed: &mut Value,
    told: impl Fn(&str) -> bool,
) -> Result<()> {
    type Look = (Option<i64>, Option<String>, Option<i64>, Option<i64>);
    if !kept(db)? {
        return Ok(());
    }
    let held: HashMap<String, Look> = db
        .prepare_cached(
            "SELECT n.id,l.place,l.sort,l.made,l.saved FROM nodes n JOIN looks l ON l.id=n.id WHERE n.parent IS ?1",
        )?
        .query_map([parent], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))))?
        .collect::<rusqlite::Result<_>>()?;
    // Numbered afresh among what is listed: a gap would say that something else is between two rows.
    let nodes = listed.as_array_mut().map_or(&mut [][..], |nodes| nodes);
    let ranks: BTreeSet<i64> = nodes
        .iter()
        .filter_map(|node| held.get(node["id"].as_str()?)?.0)
        .collect();
    let ranks: Vec<i64> = ranks.into_iter().collect();
    for node in nodes {
        let Some((place, sort, made, saved)) = node["id"].as_str().and_then(|id| held.get(id))
        else {
            continue;
        };
        if let Some(rank) = place.and_then(|place| ranks.binary_search(&place).ok()) {
            node["order"] = json!(rank * STEP);
        }
        if !node["id"].as_str().is_some_and(&told) {
            continue;
        }
        if let Some(sort) = sort {
            node["sort"] = json!(sort);
        }
        if let Some(made) = made {
            node["made"] = json!(made);
        }
        if let Some(saved) = saved {
            node["saved"] = json!(saved);
        }
    }
    Ok(())
}

/// What a folder's rows are sorted by: its own setting, or the nearest above it. A custom order is one folder's own,
/// and the setting of a folder that isn't `told` is not said, nor passed down.
pub fn sorted_by(
    db: &Connection,
    folder: &str,
    told: impl Fn(&str) -> bool,
) -> Result<Option<String>> {
    if !kept(db)? {
        return Ok(None);
    }
    let mut at = Some(folder.to_owned());
    let mut seen = HashSet::new();
    while let Some(id) = at {
        if let Some(sort) = sort_of(db, &id)? {
            if told(&id) && (id == folder || sort != "custom") {
                return Ok(Some(sort));
            }
        }
        at = db
            .prepare_cached("SELECT parent FROM nodes WHERE id=?1")?
            .query_row([&id], |r| r.get(0))
            .optional()?
            .flatten();
        if !seen.insert(id) {
            break;
        }
    }
    Ok(None)
}

fn sort_of(db: &Connection, id: &str) -> Result<Option<String>> {
    Ok(db
        .prepare_cached("SELECT sort FROM looks WHERE id=?1")?
        .query_row([id], |r| r.get(0))
        .optional()?
        .flatten())
}

/// The workspace's own Sort setting, and every icon by where its row is now. `path` leaves out what isn't theirs to see.
pub fn all(db: &Connection, mut path: impl FnMut(&str) -> Result<Option<String>>) -> Result<Value> {
    if !kept(db)? {
        return Ok(json!({"sort":null,"icons":[]}));
    }
    let held = db
        .prepare_cached("SELECT id,icon FROM looks WHERE icon IS NOT NULL")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<(String, String)>>>()?;
    let mut icons = vec![];
    for (id, icon) in held {
        if let Some(path) = path(&id)? {
            icons.push(json!({"path":path,"icon":icon}));
        }
    }
    Ok(json!({"sort":sort_of(db, TOP)?,"icons":icons}))
}

/// Draws these rows of one folder in this order. One that has left the folder, or that `sees` says no to, keeps the
/// place it had.
pub fn arrange(
    db: &Connection,
    parent: Option<&str>,
    ids: &[String],
    sees: impl Fn(&str) -> bool,
) -> Result<Value> {
    if ids.len() > MOST || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err(Error::Invalid("name each row once, 500 at the most".into()));
    }
    let mut placed = 0;
    for (at, id) in ids.iter().enumerate().filter(|(_, id)| sees(id)) {
        placed += db
            .prepare_cached(
                "INSERT INTO looks(id,place) SELECT id,?2 FROM nodes WHERE id=?1 AND parent IS ?3
                 ON CONFLICT(id) DO UPDATE SET place=excluded.place",
            )?
            .execute(params![id, (at * STEP) as i64, parent])?;
    }
    Ok(json!({"arranged":placed}))
}

/// A folder's Sort setting, or the workspace's. `inside`: folders whose own setting goes, so they draw by this one.
pub fn sort(
    db: &Connection,
    id: Option<&str>,
    sort: Option<&str>,
    inside: &[String],
) -> Result<Value> {
    if sort.is_some_and(|sort| !SORTS.contains(&sort)) {
        return Err(Error::Invalid("not a way to sort".into()));
    }
    if let Some(id) = id {
        let kind: Option<String> = db
            .query_row("SELECT kind FROM nodes WHERE id=?1", [id], |r| r.get(0))
            .optional()?;
        match kind.as_deref() {
            Some("folder") => {}
            Some(_) => return Err(Error::Invalid("expected a folder".into())),
            None => return Err(Error::NotFound),
        }
    }
    set(db, id.unwrap_or(TOP), "sort", sort)?;
    for id in inside {
        db.prepare_cached("UPDATE looks SET sort=NULL WHERE id=?1")?
            .execute([id])?;
    }
    Ok(json!({"sorted":true}))
}

/// Every folder under this one with a setting of its own, or every one there is.
pub fn sorted_inside(db: &Connection, id: Option<&str>) -> Result<Vec<String>> {
    Ok(db
        .prepare_cached(
            "WITH RECURSIVE inside(id) AS (
                SELECT id FROM nodes WHERE parent IS ?1
                UNION SELECT n.id FROM nodes n JOIN inside i ON n.parent=i.id)
             SELECT l.id FROM looks l JOIN inside i ON i.id=l.id WHERE l.sort IS NOT NULL",
        )?
        .query_map([id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}

/// One emoji, or one of the workspace's own by its `:name:`. Which it is, the app has checked.
pub fn icon(db: &Connection, id: &str, icon: Option<&str>) -> Result<Value> {
    if icon.is_some_and(|icon| {
        icon.is_empty() || icon.len() > 128 || icon.chars().any(|c| c.is_control() || c == '/')
    }) {
        return Err(Error::Invalid("not an icon".into()));
    }
    let here: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM nodes WHERE id=?1)",
        [id],
        |r| r.get(0),
    )?;
    if !here {
        return Err(Error::NotFound);
    }
    set(db, id, "icon", icon)?;
    Ok(json!({"icon":icon}))
}

/// `column` is one of this file's own names, never anything sent.
fn set(db: &Connection, id: &str, column: &'static str, value: Option<&str>) -> Result<()> {
    db.execute(
        &format!(
            "INSERT INTO looks(id,{column}) VALUES(?1,?2)
             ON CONFLICT(id) DO UPDATE SET {column}=excluded.{column}"
        ),
        params![id, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests;
