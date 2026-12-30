//! Trusted local replay only. Object-managed membership, sealed grants and
//! special reader modes require the hosted judge and are refused here.
use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS compat_rules(audience TEXT PRIMARY KEY,data TEXT NOT NULL)",
    )?;
    Ok(())
}

fn invalid() -> Error {
    Error::Invalid("unsupported workspace read or rules".into())
}

fn group(s: &str) -> bool {
    let Some(name) = s.strip_prefix('@') else {
        return false;
    };
    (2..=65).contains(&name.len())
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn check_rules(r: &Value) -> Result<i64> {
    let version = r["accessVersion"].as_i64().ok_or_else(invalid)?;
    for (list, key) in [("folders", "prefix"), ("notes", "path")] {
        for rule in r[list].as_array().ok_or_else(invalid)? {
            let path = rule[key].as_str().ok_or_else(invalid)?;
            let vis = rule["visibility"].as_str().ok_or_else(invalid)?;
            if path.is_empty()
                || !path.is_ascii()
                || !(matches!(vis, "team" | "private") || group(vis))
            {
                return Err(invalid());
            }
        }
    }
    Ok(version)
}
fn covers(path: &str, prefix: &str) -> bool {
    path == prefix
        || path
            .strip_prefix(prefix)
            .is_some_and(|s| s.starts_with('/'))
}

fn sees(path: &str, r: &Value, q: &Value) -> bool {
    if r.is_null()
        // Team rules support only ASCII folding. Private member reads do
        // not depend on those rules, but still check reserved paths below.
        || (!path.is_ascii() && q["scope"] != "private")
        || path.split('/').any(|p| p.is_empty() || p.starts_with('.'))
    {
        return false;
    }
    let folded = path.to_lowercase();
    if folded == "scopes.yml"
        || ["tex/person:", "tex/chat:", "tex/bot:"]
            .iter()
            .any(|s| folded.starts_with(s))
    {
        return false;
    }
    if let Some(("notes" | "files", name)) = folded.split_once('/') {
        if uuid::Uuid::parse_str(name.split('.').next().unwrap_or_default()).is_ok() {
            return false;
        }
    }
    if q["scope"] == "private" {
        return true;
    }
    if folded == "privacy.md" {
        return false;
    }
    let mut best = 0;
    let mut visibility = "private";
    for rule in r["folders"].as_array().into_iter().flatten() {
        let prefix = rule["prefix"].as_str().unwrap_or_default();
        if prefix.len() > best && covers(path, prefix) {
            best = prefix.len();
            visibility = rule["visibility"].as_str().unwrap_or("private");
        }
    }
    for rule in r["notes"].as_array().into_iter().flatten() {
        let name = rule["path"].as_str().unwrap_or_default();
        if name.eq_ignore_ascii_case(path) && rule["visibility"] == "private" {
            return false;
        }
        if path == name {
            visibility = rule["visibility"].as_str().unwrap_or("private")
        }
    }
    visibility == "team"
        || (group(visibility)
            && q["groups"]
                .as_array()
                .is_some_and(|g| g.iter().any(|n| n == visibility)))
}

fn lookup_miss(path: &str, rows: &[Value], q: &Value, opts: &Value) -> Value {
    let miss = json!({"path":path,"found":false});
    let absent = json!({"path":path,"found":false,"absent":true});
    let Some((root, _)) = path.split_once('/') else {
        return absent;
    };
    let role = root
        .split_once('-')
        .filter(|(n, _)| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        .map_or(root, |(_, r)| r);
    if matches!(
        role.to_ascii_lowercase().as_str(),
        "inbox"
            | "projects"
            | "areas"
            | "resources"
            | "archive"
            | "clients"
            | "teams"
            | "products"
            | "tex"
            | "bots"
            | "data"
            | "website"
    ) && !rows
        .iter()
        .any(|r| r["path"] == root && r["kind"] == "folder")
    {
        return miss;
    }
    if let Some(rest) = path.strip_prefix("tex/groups/") {
        if opts["sealsChats"] != false {
            if opts["sealsChats"] == true && opts["chatHomes"].is_object() {
                let Some((words, _)) = rest.split_once('/') else {
                    return absent;
                };
                if let Some(key) = opts["chatHomes"].get(words) {
                    if let Some(k) = key.as_str().filter(|k| {
                        k.len() == 64
                            && k.bytes()
                                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                    }) {
                        return json!({"path":path,"found":false,"absent":true,"texHome":format!("chat:{k}")});
                    }
                    return miss;
                }
                return absent;
            }
            return miss;
        }
    }
    if q["workspaceKind"] != "shared"
        && rows.iter().any(|r| {
            r["kind"] == "folder"
                && (r["role"] == "tex" || r["path"] == "tex")
                && r["path"].as_str().is_some_and(|p| covers(path, p))
        })
    {
        if q["workspaceKind"] == "personal" {
            if let Some(ws) = q["workspaceId"].as_str() {
                return json!({"path":path,"found":false,"absent":true,"texHome":format!("person:{ws}")});
            }
        }
        return miss;
    }
    absent
}

pub(super) fn dispatch(db: &Connection, op: &str, q: &Value, options: &Value) -> Result<Value> {
    let audience = match q.get("audience") {
        None => "member",
        Some(a) => a.as_str().ok_or_else(invalid)?,
    };
    if !matches!(audience, "member" | "guest") {
        return Err(invalid());
    }
    let data: Option<String> = db
        .query_row(
            "SELECT data FROM compat_rules WHERE audience=?",
            [audience],
            |r| r.get(0),
        )
        .optional()?;
    let held: Value = match data {
        Some(s) => serde_json::from_str(&s).map_err(|_| invalid())?,
        None => Value::Null,
    };
    let version = &held["accessVersion"];
    if op == "ws.rules.get" {
        return Ok(json!({"rules":held}));
    }
    if op == "ws.rules.put" {
        let next = check_rules(&q["rules"])?;
        if version.as_i64().is_some_and(|v| v > next) {
            return Ok(json!({"kept":false,"accessVersion":version}));
        }
        db.execute(
            "INSERT OR REPLACE INTO compat_rules(audience,data) VALUES(?,?)",
            [audience, &q["rules"].to_string()],
        )?;
        return Ok(json!({"kept":true,"accessVersion":next}));
    }
    if !matches!(q["scope"].as_str(), Some("private" | "team"))
        || (audience == "guest" && q["scope"] == "private")
        || [
            "userId",
            "chatHome",
            "chatNames",
            "setupRead",
            "seatRun",
            "withSheets",
            "withBody",
            "metrics",
        ]
        .iter()
        .any(|k| !q[*k].is_null())
        || (!q["groups"].is_null()
            && !q["groups"]
                .as_array()
                .is_some_and(|g| g.iter().all(|v| v.as_str().is_some_and(group))))
    {
        return Err(invalid());
    }
    let (arg, by) = match op {
        "ws.rows.lookup" => ("paths", "path"),
        "ws.rows.resolve" => ("noteIds", "noteId"),
        "ws.visible" | "ws.read" => ("ids", "noteId"),
        _ => return Err(invalid()),
    };
    let asked = q[arg]
        .as_array()
        .filter(|v| (1..=500).contains(&v.len()))
        .ok_or_else(invalid)?;
    let rows = super::rows::matching(db, by, asked)?;
    let mut matches = std::collections::HashMap::new();
    for row in &rows {
        if let Some(key) = row[by].as_str() {
            // A duplicate is a refusal, never a choice between paths.
            matches
                .entry(key)
                .and_modify(|v| *v = None)
                .or_insert(Some(row));
        }
    }
    let mut answers = Vec::with_capacity(asked.len());
    for value in asked {
        let s = value
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(invalid)?;
        let matched = matches.get(s);
        let ambiguous = matches!(matched, Some(None));
        let row = matched.copied().flatten();
        let visible = !ambiguous
            && row
                .and_then(|r| r["path"].as_str())
                .is_some_and(|p| sees(p, &held, q));
        let row = row.unwrap_or(&Value::Null);
        let key = row["storageKey"]
            .as_str()
            .map(String::from)
            .or_else(|| row["noteId"].as_str().map(|id| format!("notes/{id}.md")));
        if arg != "ids" {
            let answer = if ambiguous && by == "noteId" {
                json!({"noteId":s,"ambiguous":true,"found":false})
            } else if by == "path" && matched.is_none() {
                lookup_miss(s, &rows, q, options)
            } else if !visible {
                json!({(by):s,"found":false})
            } else {
                json!({
                    "found":true, "kind":row["kind"], "path":row["path"], "key":key,
                    "etag":row["etag"], "noteId":row["noteId"], "collaborates":row["collaborates"]
                })
            };
            answers.push(answer);
            continue;
        }
        let local = format!("notes/{s}.md");
        let body = super::body(db, &local)?;
        let mut answer = json!({"id":s,"found":false});
        if visible {
            if let Some(other) = key.filter(|k| k.starts_with("tex/")) {
                answer["elsewhere"] = json!(other);
            } else if let Some(b) =
                body.filter(|_| row["storageKey"].is_null() || row["storageKey"] == local)
            {
                answer = json!({"id":s,"found":true,"path":row["path"],"text":b["text"],"etag":b["etag"],"contentType":b["contentType"]});
            }
        }
        answers.push(if op == "ws.visible" {
            json!(answer["found"] == true || answer["elsewhere"].is_string())
        } else {
            answer
        });
    }
    Ok(match op {
        "ws.visible" => json!({"visible":answers}),
        "ws.read" => json!({"notes":answers,"accessVersion":version}),
        _ => json!({"rows":answers,"accessVersion":version}),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn member_rules_are_versioned_and_never_used_for_guests() -> Result<()> {
        let db = Connection::open_in_memory()?;
        init(&db)?;
        let put = |v| {
            dispatch(
                &db,
                "ws.rules.put",
                &json!({"rules":{"accessVersion":v,"folders":[],"notes":[]}}),
                &Value::Null,
            )
        };
        assert_eq!(put(5)?["kept"], true);
        assert_eq!(put(3)?, json!({"kept":false,"accessVersion":5}));
        assert!(dispatch(
            &db,
            "ws.rules.get",
            &json!({"audience":"guest"}),
            &Value::Null
        )?["rules"]
            .is_null());
        assert!(dispatch(
            &db,
            "ws.read",
            &json!({"ids":["a"],"scope":"team","groups":["@#sealed-chats"]}),
            &Value::Null
        )
        .is_err());
        Ok(())
    }
    #[test]
    fn private_member_unicode_paths_keep_reserved_names_hidden() {
        let rules = json!({"folders":[{"prefix":"a","visibility":"team"}],"notes":[]});
        let member = json!({"scope":"private"});
        assert!(sees("a/résumé — review.md", &rules, &member));
        assert!(!sees("a/résumé.md", &rules, &json!({"scope":"team"})));
        assert!(!sees("a/.hidden/café.md", &rules, &member));
        assert!(!sees("tex/person:é/note.md", &rules, &member));
    }
    #[test]
    fn restrictive_paths_override_shared_folder() {
        let r = json!({"folders":[{"prefix":"a","visibility":"team"},{"prefix":"a/b","visibility":"private"}],"notes":[{"path":"a/z.md","visibility":"private"}]});
        let q = json!({"scope":"team"});
        assert!(sees("a/x.md", &r, &q));
        for path in ["ab/x.md", "a/b/x.md", "a/Z.md", "a/.hidden/x.md"] {
            assert!(!sees(path, &r, &q))
        }
        assert!(!sees("a/x.md", &Value::Null, &json!({"scope":"private"})));
    }
}
