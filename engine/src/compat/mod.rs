//! Test-only gateway protocol. Keep trusted fixture fields off the public API.
//! A fixture owns a separate SQLite database. Its replicated path rows and
//! access versions are distinct from the local editor's parent-linked tree.
mod access;
mod rows;
use crate::{insert_revision, tree, Engine, Error, Result, Role};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

fn invalid() -> Error {
    Error::Invalid("invalid workspace call".into())
}

impl Engine {
    pub fn fixture_request(&mut self, input: Value) -> Result<Value> {
        let op = input["op"].as_str().ok_or_else(invalid)?;
        let q = &input["query"];
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS compat_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);",
        )?;
        rows::init(&tx)?;
        access::init(&tx)?;
        let answer = if matches!(op, "put" | "get") {
            let key = q["key"].as_str().ok_or_else(invalid)?;
            if op == "put" {
                put(&tx, key, q)?;
            }
            body(&tx, key)?.unwrap_or(Value::Null)
        } else {
            let id = q["workspaceId"]
                .as_str()
                .filter(|id| !id.is_empty())
                .ok_or_else(invalid)?;
            match meta(&tx, "workspace")? {
                None => set(&tx, "workspace", id)?,
                Some(held) if held != id => return Err(Error::Forbidden),
                _ => (),
            }
            request(&tx, op, q, &input["options"])?
        };
        tx.commit()?;
        Ok(answer)
    }
}

fn meta(db: &Connection, key: &str) -> Result<Option<String>> {
    Ok(db
        .query_row("SELECT value FROM compat_meta WHERE key=?", [key], |r| {
            r.get(0)
        })
        .optional()?)
}
fn set(db: &Connection, key: &str, value: &str) -> Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO compat_meta VALUES(?,?)",
        params![key, value],
    )?;
    Ok(())
}
fn home(db: &Connection) -> Result<String> {
    Ok(meta(db, "home")?.unwrap_or_else(|| "bucket".into()))
}

fn note_name(key: &str) -> Result<&str> {
    let name = key.strip_prefix("notes/").ok_or_else(invalid)?;
    uuid::Uuid::parse_str(name.strip_suffix(".md").ok_or_else(invalid)?).map_err(|_| invalid())?;
    Ok(name)
}
fn node_id(db: &Connection, key: &str) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT id FROM nodes WHERE name=? AND parent IS NULL",
            [note_name(key)?],
            |r| r.get(0),
        )
        .optional()?)
}
fn put(db: &Connection, key: &str, q: &Value) -> Result<()> {
    let text = q["text"].as_str().ok_or_else(invalid)?;
    let n = if let Some(id) = node_id(db, key)? {
        db.execute("UPDATE nodes SET version=version+1 WHERE id=?", [&id])?;
        tree::get(db, &id, Role::Owner)?
    } else {
        tree::create(db, None, note_name(key)?, "note", true)?
    };
    insert_revision(db, &n, text)?;
    crate::index::import(db, &n.id, text)?;
    let content = q["options"]["httpMetadata"]["contentType"]
        .as_str()
        .unwrap_or("text/markdown; charset=utf-8");
    set(db, key, content)
}
fn body(db: &Connection, key: &str) -> Result<Option<Value>> {
    let Some(id) = node_id(db, key)? else {
        return Ok(None);
    };
    let text = crate::body(db, &id, None)?;
    let hash = format!("{:x}", Sha256::digest(text.as_bytes()));
    Ok(Some(
        json!({"text":text,"size":text.len(),"etag":&hash[..32],"contentType":meta(db,key)?}),
    ))
}

fn request(db: &Connection, op: &str, q: &Value, options: &Value) -> Result<Value> {
    match op {
        "ws.read" | "ws.visible" | "ws.rules.get" | "ws.rules.put" | "ws.rows.resolve"
        | "ws.rows.lookup" => access::dispatch(db, op, q, options),
        "ws.apply" => {
            let mut answer = json!({"kept":0,"removed":0,"rules":{}});
            if q["rows"].as_array().is_some_and(|v| !v.is_empty()) {
                answer["kept"] = rows::dispatch(db, "ws.rows.put", q)?["kept"].clone();
            }
            if q["removed"].as_array().is_some_and(|v| !v.is_empty()) {
                answer["removed"] = rows::dispatch(
                    db,
                    "ws.rows.remove",
                    &json!({"ids":q["removed"],"at":q["at"]}),
                )?["removed"]
                    .clone();
            }
            for (audience, rules) in q["rules"].as_object().ok_or_else(invalid)? {
                answer["rules"][audience] = access::dispatch(
                    db,
                    "ws.rules.put",
                    &json!({"audience":audience,"rules":rules}),
                    options,
                )?;
            }
            Ok(answer)
        }
        "ws.state" => {
            let rules =
                access::dispatch(db, "ws.rules.get", &json!({"audience":"member"}), options)?;
            Ok(json!({"home":home(db)?,"encryption":meta(db,"encryption")?,
 "backfilledAt":meta(db,"backfilled")?.and_then(|v|v.parse::<i64>().ok()),
 "rows":rows::all(db)?.len(),"accessVersion":rules["rules"]["accessVersion"],
 "members":{"home":"convex","members":0,"invites":0,"reachPending":0}}))
        }
        "ws.home" => {
            if let Some(expected) = q.get("expectedHome") {
                if expected != &home(db)? {
                    return Err(Error::Conflict("home changed".into()));
                }
            }
            let value = q["home"]
                .as_str()
                .filter(|v| matches!(*v, "bucket" | "dual" | "object"))
                .ok_or_else(invalid)?;
            set(db, "home", value)?;
            Ok(json!({"home":value}))
        }
        "ws.encryption" => {
            let state = q["state"]
                .as_str()
                .filter(|v| matches!(*v, "keyed" | "none"))
                .ok_or_else(invalid)?;
            if meta(db, "encryption")?.as_deref() != Some("keyed") {
                set(db, "encryption", state)?
            }
            Ok(json!({"encryption":meta(db,"encryption")?}))
        }
        "ws.backfilled" => {
            let at = q["at"].as_u64().ok_or_else(invalid)?;
            set(db, "backfilled", &at.to_string())?;
            Ok(json!({"backfilledAt":at}))
        }
        _ if op.starts_with("ws.rows.") => rows::dispatch(db, op, q),
        _ => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_rule_update_rolls_back_the_entire_batch() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut engine = Engine::open(dir.path())?;
        let batch = json!({"op":"ws.apply","query":{"workspaceId":"one",
          "rows":[{"id":"file","kind":"file","path":"private.md","at":10}],
          "rules":{"member":{"folders":[],"notes":[],"accessVersion":1},"unknown":{}}}});
        assert!(matches!(
            engine.fixture_request(batch),
            Err(Error::Invalid(_))
        ));
        let list =
            engine.fixture_request(json!({"op":"ws.rows.list","query":{"workspaceId":"one"}}))?;
        assert_eq!(list["rows"], json!([]));
        let rules =
            engine.fixture_request(json!({"op":"ws.rules.get","query":{"workspaceId":"one"}}))?;
        assert_eq!(rules, json!({"rules":null}));
        Ok(())
    }
}
