//! Derived indexes. All writes share the caller's transaction with the note.
use crate::{Error, Result};
use rusqlite::{params, params_from_iter, Connection};
use serde_json::{Map, Value};

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS indexed_notes (
            rid INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS note_text USING fts5(body);
        CREATE TABLE IF NOT EXISTS note_properties (
            rid INTEGER NOT NULL REFERENCES indexed_notes(rid) ON DELETE CASCADE,
            name TEXT NOT NULL, value TEXT NOT NULL,
            PRIMARY KEY (rid, name)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS by_property ON note_properties(name, value, rid);",
    )?;
    Ok(())
}

fn frontmatter(markdown: &str) -> Result<(Map<String, Value>, &str)> {
    let mut lines = markdown.split_inclusive('\n');
    if lines.next().map(str::trim_end) != Some("---") {
        return Ok((Map::new(), markdown));
    }
    let start = markdown.find('\n').map_or(markdown.len(), |n| n + 1);
    let mut end = start;
    for line in lines {
        if matches!(line.trim_end(), "---" | "...") {
            let header = &markdown[start..end];
            let props = if header.trim().is_empty() {
                Map::new()
            } else {
                serde_yaml::from_str(header)
                    .map_err(|e| Error::Invalid(format!("invalid YAML properties: {e}")))?
            };
            return Ok((props, &markdown[end + line.len()..]));
        }
        end += line.len();
    }
    Err(Error::Invalid(
        "missing closing frontmatter delimiter".into(),
    ))
}

/// Re-serialize the YAML header only. A null patch value removes that key.
pub fn patch(markdown: &str, properties: &Value) -> Result<String> {
    let changes = properties
        .as_object()
        .ok_or_else(|| Error::Invalid("property patch must be an object".into()))?;
    let (mut props, body) = frontmatter(markdown)?;
    for (key, value) in changes {
        if value.is_null() {
            props.remove(key);
        } else {
            props.insert(key.clone(), value.clone());
        }
    }
    let yaml = serde_yaml::to_string(&props)
        .map_err(|e| Error::Invalid(format!("cannot encode properties: {e}")))?;
    let newline = if markdown.starts_with("---\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let header = format!("---\n{yaml}---\n").replace('\n', newline);
    Ok(header + body)
}

pub fn remove(db: &Connection, id: &str) -> Result<()> {
    db.execute(
        "DELETE FROM note_text WHERE rowid=(SELECT rid FROM indexed_notes WHERE id=?1)",
        [id],
    )?;
    db.execute(
        "DELETE FROM note_properties WHERE rid=(SELECT rid FROM indexed_notes WHERE id=?1)",
        [id],
    )?;
    db.execute("DELETE FROM indexed_notes WHERE id=?1", [id])?;
    Ok(())
}

pub fn update(db: &Connection, id: &str, markdown: &str) -> Result<()> {
    let parsed = match frontmatter(markdown) {
        Ok(parsed) => parsed,
        Err(err) => {
            // Legacy exports may already have invalid YAML. Keep those notes
            // editable as plain text, but reject damage to valid frontmatter.
            match super::body(db, id, None) {
                Ok(previous) if frontmatter(&previous).is_err() => (Map::new(), markdown),
                Ok(_) | Err(Error::NotFound) => return Err(err),
                Err(other) => return Err(other),
            }
        }
    };
    write_index(db, id, parsed)
}

// Imported Markdown predates the local editor. Preserve invalid YAML as full text
// without allowing malformed new edits to overwrite a valid indexed document.
pub fn import(db: &Connection, id: &str, markdown: &str) -> Result<()> {
    write_index(
        db,
        id,
        frontmatter(markdown).unwrap_or_else(|_| (Map::new(), markdown)),
    )
}

fn write_index(db: &Connection, id: &str, (props, body): (Map<String, Value>, &str)) -> Result<()> {
    remove(db, id)?;
    db.execute("INSERT INTO indexed_notes(id) VALUES (?1)", [id])?;
    let rid = db.last_insert_rowid();
    db.execute(
        "INSERT INTO note_text(rowid,body) VALUES (?1,?2)",
        params![rid, body],
    )?;
    let mut insert =
        db.prepare_cached("INSERT INTO note_properties(rid,name,value) VALUES (?1,?2,?3)")?;
    for (name, value) in props {
        insert.execute(params![rid, name, value.to_string()])?;
    }
    Ok(())
}

/// Literal FTS phrase plus exact, typed top-level properties (all must match).
pub fn query(db: &Connection, text: Option<&str>, properties: &Value) -> Result<Vec<String>> {
    let mut sql = String::from("SELECT id FROM indexed_notes WHERE 1");
    let mut args = Vec::new();
    if let Some(phrase) = text.map(str::trim).filter(|s| !s.is_empty()) {
        if phrase.contains('\0') {
            return Err(Error::Invalid("invalid search text".into()));
        }
        sql.push_str(" AND rid IN (SELECT rowid FROM note_text WHERE note_text MATCH ?)");
        args.push(format!("\"{}\"", phrase.replace('"', "\"\"")));
    }
    if !properties.is_null() {
        let filters = properties
            .as_object()
            .ok_or_else(|| Error::Invalid("property filters must be an object".into()))?;
        if filters.len() > 64 {
            return Err(Error::Invalid("at most 64 property filters".into()));
        }
        for (name, value) in filters {
            sql.push_str(" AND rid IN (SELECT rid FROM note_properties WHERE name=? AND value=?)");
            args.push(name.clone());
            args.push(value.to_string());
        }
    }
    sql.push_str(" ORDER BY id");
    let mut stmt = db.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(args), |row| row.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn typed_filters_fts_and_replacement() -> Result<()> {
        let db = Connection::open_in_memory()?;
        init(&db)?;
        update(&db, "a", "---\ncount: 2\ncolor: blue\n---\nAgenda items")?;
        update(&db, "b", "---\ncount: '2'\n---\nAgenda items")?;
        assert_eq!(
            query(&db, Some("agenda"), &json!({"count":2,"color":"blue"}))?,
            ["a"]
        );
        assert_eq!(query(&db, None, &json!({"count":"2"}))?, ["b"]);
        assert!(query(&db, Some("blue"), &Value::Null)?.is_empty());
        assert!(update(&db, "a", "---\nx: [\n---\n").is_err());
        assert_eq!(query(&db, Some("agenda"), &Value::Null)?, ["a", "b"]);
        update(&db, "a", "Rewritten")?;
        remove(&db, "b")?;
        assert!(query(&db, Some("agenda"), &Value::Null)?.is_empty());
        assert!(query(&db, None, &json!({"count":2}))?.is_empty());
        assert_eq!(query(&db, None, &Value::Null)?, ["a"]);
        Ok(())
    }

    #[test]
    fn patch_preserves_body_and_types() -> Result<()> {
        let before = "---\r\nold: 1\r\nkeep: false\r\n---\r\n# Note\r\n---\n";
        let after = patch(before, &json!({"old":null, "tags":["x","y"]}))?;
        let (props, body) = frontmatter(&after)?;
        assert_eq!(Value::Object(props), json!({"keep":false,"tags":["x","y"]}));
        assert_eq!(body, "# Note\r\n---\n");
        assert_eq!(frontmatter(&patch("hello", &json!({"new":1}))?)?.1, "hello");
        assert!(patch("hello", &json!(false)).is_err());
        Ok(())
    }
}

#[test]
fn preserve_unparsable_header_without_treating_it_as_properties() -> Result<()> {
    let db = Connection::open_in_memory()?;
    init(&db)?;
    let raw = "---\nnot: [closed\n---\nMeeting";
    import(&db, "id", raw)?;
    assert_eq!(query(&db, Some("meeting"), &Value::Null)?, vec!["id"]);
    assert!(query(&db, None, &serde_json::json!({"not":"closed"}))?.is_empty());
    assert!(patch(raw, &serde_json::json!({"key":true})).is_err());
    Ok(())
}
