//! Row RPCs for replaying the gateway's workspaceStore/rows.js fixtures.
//! The wire format allows absent parents and non-unique paths, unlike the
//! native tree. Store it separately and retain its path-based move semantics.
use crate::{Error, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const DIGEST_FIELDS: [&str; 12] = [
    "id",
    "noteId",
    "path",
    "kind",
    "storageKey",
    "etag",
    "size",
    "collaborates",
    "uploaded",
    "role",
    "order",
    "archiveOf",
];

pub(super) fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS compat_rows (
            id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL,
            gone INTEGER NOT NULL DEFAULT 0,
            at NUMERIC GENERATED ALWAYS AS (json_extract(data,'$.at')),
            path TEXT GENERATED ALWAYS AS (json_extract(data,'$.path'))
        );
        CREATE INDEX IF NOT EXISTS compat_note_id ON compat_rows(json_extract(data, '$.noteId')) WHERE gone=0;
        CREATE INDEX IF NOT EXISTS compat_path ON compat_rows(path) WHERE gone=0;
        CREATE TABLE IF NOT EXISTS compat_stage (
            epoch TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(epoch,id)
        );",
    )?;
    Ok(())
}

fn text(v: &Value, max: usize) -> Option<&str> {
    v.as_str()
        .filter(|s| !s.is_empty() && !s.contains('\0') && s.encode_utf16().count() <= max)
}

fn normalize(row: &Value) -> Result<Value> {
    if text(&row["id"], 128).is_none()
        || text(&row["path"], 4096).is_none()
        || !matches!(row["kind"].as_str(), Some("file" | "folder"))
        || !row["at"].is_number()
        || row.get("objectAt").is_some_and(|v| !v.is_number())
        || !(row["created"].is_null() || row["created"].is_number())
    {
        return Err(Error::Invalid("invalid workspace row".into()));
    }
    for (field, max) in [
        ("noteId", 64),
        ("storageKey", 1024),
        ("role", 1024),
        ("archiveOf", 1024),
        ("sort", 32),
    ] {
        if !row[field].is_null() && text(&row[field], max).is_none() {
            return Err(Error::Invalid(format!("invalid row {field}")));
        }
    }
    let mut out = json!({});
    for key in DIGEST_FIELDS.into_iter().chain(["sort", "created", "at"]) {
        out[key] = match key {
            "collaborates" => Value::Bool(row[key] == true),
            "size" | "uploaded" | "order" if !row[key].is_number() => Value::Null,
            "etag" if row[key].is_number() => Value::String(row[key].to_string()),
            _ => row[key].clone(),
        };
    }
    Ok(out)
}

fn batch<'a>(q: &'a Value, key: &str) -> Result<&'a [Value]> {
    q[key]
        .as_array()
        .filter(|a| a.len() <= 2000)
        .map(Vec::as_slice)
        .ok_or_else(|| Error::Invalid(format!("expected up to 2000 {key}")))
}

fn put(db: &Connection, rows: &[Value]) -> Result<usize> {
    let mut kept = 0;
    for row in rows {
        let id = row["id"].as_str().unwrap();
        let at = row["at"].as_f64().unwrap();
        let held = db
            .query_row(
                "SELECT at,path,json_extract(data,'$.kind') FROM compat_rows WHERE id=?1",
                [id],
                |r| {
                    Ok((
                        r.get::<_, f64>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, Option<String>>(2)?,
                    ))
                },
            )
            .optional()?;
        if let Some((clock, path, kind)) = held {
            if clock > at {
                continue;
            }
            if let (Some(old), Some("folder")) = (path, kind.as_deref()) {
                let new = row["path"].as_str().unwrap();
                if old != new {
                    // Range excludes both case twins and sibling prefixes like "ab".
                    db.execute("UPDATE compat_rows SET data=json_set(data,
                        '$.path',?1||substr(path,length(?2)+1),'$.at',max(at,json_extract(?3,'$.at')))
                        WHERE gone=0 AND path>=?2||'/' AND path<?2||'0'",
                        params![new,old,row.to_string()])?;
                }
            }
        }
        db.execute("INSERT INTO compat_rows(id,data) VALUES(?1,?2)
            ON CONFLICT(id) DO UPDATE SET gone=0,data=json_set(excluded.data,'$.created',
                coalesce(json_extract(excluded.data,'$.created'),json_extract(compat_rows.data,'$.created')))",
            params![id,row.to_string()])?;
        kept += 1;
    }
    Ok(kept)
}

fn remove(db: &Connection, q: &Value) -> Result<Value> {
    let at = q["at"]
        .as_f64()
        .ok_or_else(|| Error::Invalid("missing removal clock".into()))?;
    let mut removed = 0;
    for id in batch(q, "ids")?.iter().filter_map(|v| text(v, 128)) {
        // Keep created for a later resurrection. Tombstones have no path or kind.
        removed += db.execute(
            "INSERT INTO compat_rows(id,data,gone) VALUES(?1,?2,1)
            ON CONFLICT(id) DO UPDATE SET gone=1,data=json_set(excluded.data,
                '$.created',json_extract(compat_rows.data,'$.created')) WHERE compat_rows.at<=?3",
            params![id, json!({"at":q["at"]}).to_string(), at],
        )?;
    }
    Ok(json!({"removed":removed}))
}

fn decode(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    serde_json::from_str(&r.get::<_, String>(0)?).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(err))
    })
}

fn page(db: &Connection, after: &str, limit: i64) -> Result<Vec<Value>> {
    let mut stmt =
        db.prepare("SELECT data FROM compat_rows WHERE gone=0 AND id>?1 ORDER BY id LIMIT ?2")?;
    let items = stmt.query_map(params![after, limit], decode)?;
    Ok(items.collect::<rusqlite::Result<_>>()?)
}

/// Select all matches, including duplicates. Path misses also consult
/// ancestor folders when deciding whether the gateway must resolve them.
pub(super) fn matching(db: &Connection, by: &str, asked: &[Value]) -> Result<Vec<Value>> {
    let mut keys = std::collections::BTreeSet::new();
    for item in asked {
        let key = item
            .as_str()
            .ok_or_else(|| Error::Invalid("invalid lookup key".into()))?;
        keys.insert(key);
        if by == "path" {
            for (i, _) in key.match_indices('/') {
                keys.insert(&key[..i]);
            }
        }
    }
    let sql = match by {
        "path" => "SELECT data FROM compat_rows WHERE gone=0 AND path IN (SELECT value FROM json_each(?1))",
        "noteId" => "SELECT data FROM compat_rows WHERE gone=0 AND json_extract(data,'$.noteId') IN (SELECT value FROM json_each(?1))",
        _ => return Err(Error::Invalid("unknown lookup".into())),
    };
    let mut stmt = db.prepare_cached(sql)?;
    let rows = stmt.query_map([json!(keys).to_string()], decode)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub(super) fn all(db: &Connection) -> Result<Vec<Value>> {
    page(db, "", -1)
}

fn snapshot(db: &Connection, q: &Value, rows: &[Value]) -> Result<Value> {
    if let Some(expected) = q.get("expectedHome") {
        if expected.as_str() != Some(super::home(db)?.as_str()) {
            return Err(Error::Conflict("snapshot home changed".into()));
        }
    }
    if q["mode"] == "merge" {
        return Ok(json!({"swapped":false,"kept":put(db,rows)?}));
    }
    if q.get("mode").is_some_and(|v| v != "replace") {
        return Err(Error::Invalid("invalid snapshot mode".into()));
    }
    let epoch =
        text(&q["epoch"], 64).ok_or_else(|| Error::Invalid("missing snapshot epoch".into()))?;
    for row in rows {
        db.execute(
            "INSERT OR REPLACE INTO compat_stage(epoch,id,data) VALUES(?1,?2,?3)",
            params![epoch, row["id"].as_str(), row.to_string()],
        )?;
    }
    if q["last"] != true {
        return Ok(json!({"staged":rows.len(),"swapped":false}));
    }
    db.execute("DELETE FROM compat_rows", [])?;
    let count = db.execute(
        "INSERT INTO compat_rows(id,data) SELECT id,data FROM compat_stage WHERE epoch=?1",
        [epoch],
    )?;
    db.execute("DELETE FROM compat_stage", [])?;
    Ok(json!({"staged":rows.len(),"swapped":true,"rows":count}))
}

fn digest(db: &Connection) -> Result<Value> {
    let mut hash = Sha256::new();
    let mut count = 0;
    let mut stmt = db.prepare("SELECT data FROM compat_rows WHERE gone=0 ORDER BY id")?;
    for row in stmt.query_map([], decode)? {
        let row = row?;
        if count > 0 {
            hash.update(b"\n");
        }
        let mut fields: Vec<_> = DIGEST_FIELDS.iter().map(|k| row[*k].clone()).collect();
        if row["sort"].is_string() {
            fields.push(row["sort"].clone());
        }
        // JS JSON.stringify writes 1.0 as 1.
        for value in &mut fields {
            if let Some(n) = value
                .as_f64()
                .filter(|n| n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0)
            {
                *value = json!(n as i64);
            }
        }
        hash.update(Value::Array(fields).to_string());
        count += 1;
    }
    Ok(json!({"rows":count,"sha256":format!("{:x}",hash.finalize())}))
}

pub(super) fn dispatch(db: &Connection, op: &str, q: &Value) -> Result<Value> {
    match op {
        "ws.rows.put" | "ws.rows.snapshot" => {
            let rows = batch(q, "rows")?
                .iter()
                .map(normalize)
                .collect::<Result<Vec<_>>>()?;
            if op == "ws.rows.put" {
                Ok(json!({"kept":put(db,&rows)?}))
            } else {
                snapshot(db, q, &rows)
            }
        }
        "ws.rows.remove" => remove(db, q),
        "ws.rows.get" => {
            let mut stmt = db.prepare("SELECT data FROM compat_rows WHERE gone=0 AND id=?1")?;
            let mut rows = Vec::new();
            for id in q["ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if let Some(row) = stmt.query_row([id], decode).optional()? {
                    rows.push(row);
                }
            }
            Ok(json!({"rows":rows}))
        }
        "ws.rows.list" => {
            let size = q["limit"]
                .as_i64()
                .filter(|v| *v != 0)
                .unwrap_or(1000)
                .clamp(1, 1000);
            let mut rows = page(db, q["after"].as_str().unwrap_or(""), size + 1)?;
            if rows.len() > size as usize {
                rows.pop();
                Ok(json!({"rows":rows,"after":rows[size as usize-1]["id"]}))
            } else {
                Ok(json!({"rows":rows}))
            }
        }
        "ws.rows.digest" => digest(db),
        _ => Err(Error::Invalid("unsupported row operation".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_updates_descendant_clocks_and_only_exact_prefixes() -> Result<()> {
        let db = Connection::open_in_memory()?;
        init(&db)?;
        let call = |op: &str, q: Value| dispatch(&db, op, &q);
        let note = json!({"id":"x","kind":"file","path":"a/n.md","at":10});
        call(
            "ws.rows.put",
            json!({"rows":[
                {"id":"f","kind":"folder","path":"a","at":1},note,
                {"id":"y","kind":"file","path":"ab/foo","at":1}
            ]}),
        )?;
        call(
            "ws.rows.put",
            json!({"rows":[{"id":"f","kind":"folder","path":"a/b","at":20}]}),
        )?;
        assert_eq!(
            call("ws.rows.put", json!({"rows":[note]}))?,
            json!({"kept":0})
        );
        let page = call("ws.rows.list", json!({"after":"f","limit":1}))?;
        assert_eq!(page["after"], "x");
        assert_eq!(page["rows"][0]["path"], "a/b/n.md");
        assert_eq!(page["rows"][0]["at"], 20);
        assert_eq!(all(&db)?[2]["path"], "ab/foo");
        assert_eq!(
            call("ws.rows.remove", json!({"ids":["x","y"],"at":19}))?,
            json!({"removed":1})
        );
        call("ws.rows.remove", json!({"ids":["x"],"at":20}))?;
        call("ws.rows.put", json!({"rows":[note]}))?;
        assert_eq!(
            call("ws.rows.get", json!({"ids":["x","y"]}))?,
            json!({"rows":[]})
        );
        Ok(())
    }

    #[test]
    fn replace_only_swaps_on_last_page_and_matches_js_digest() -> Result<()> {
        let db = Connection::open_in_memory()?;
        init(&db)?;
        dispatch(
            &db,
            "ws.rows.snapshot",
            &json!({"epoch":"sync","rows":[
                {"id":"a","path":"n.md","kind":"file","sort":"name","at":4,"created":2}
            ]}),
        )?;
        assert!(all(&db)?.is_empty());
        dispatch(
            &db,
            "ws.rows.snapshot",
            &json!({"epoch":"sync","rows":[],"last":true}),
        )?;
        assert_eq!(
            dispatch(&db, "ws.rows.digest", &json!({}))?,
            json!({
                "rows":1, "sha256":"a6a8f0b6f2f8a41dcdd25f5bded05e8bac6a12d922a1b0bcd11405309873b5c7"
            })
        );
        Ok(())
    }
}
