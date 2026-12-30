//! A snapshot is complete only once manifest.json has been written.
use super::*;
use std::fs;
#[derive(Serialize, Deserialize)]
struct Snapshot {
    format: u32,
    entries: Vec<Entry>,
}
#[derive(Serialize, Deserialize)]
struct Entry {
    node: Node,
    revisions: Vec<i64>,
}

impl Engine {
    pub fn export_to(&mut self, dest: &Path) -> Result<Value> {
        let tx = self.db.transaction()?;
        fs::create_dir(dest)?;
        let mut entries = Vec::new();
        let mut pending = tree::list(&tx, None, Role::Owner)?;
        while let Some(node) = pending.pop() {
            let mut revisions = Vec::new();
            if node.kind == "folder" {
                pending.extend(tree::list(&tx, Some(&node.id), Role::Owner)?);
            } else {
                let dir = dest.join(&node.id);
                fs::create_dir(&dir)?;
                let mut stmt = tx.prepare(
                    "SELECT version,markdown FROM revisions WHERE id=? ORDER BY version",
                )?;
                let mut rows = stmt.query([&node.id])?;
                while let Some(row) = rows.next()? {
                    let v: i64 = row.get(0)?;
                    fs::write(dir.join(format!("{v}.md")), row.get::<_, String>(1)?)?;
                    revisions.push(v);
                }
            }
            entries.push(Entry { node, revisions });
        }
        tx.commit()?;
        let count = entries.len();
        fs::write(
            dest.join("manifest.json"),
            serde_json::to_vec_pretty(&Snapshot { format: 1, entries })
                .map_err(|_| Error::Invalid("cannot serialize snapshot".into()))?,
        )?;
        Ok(json!({"exported":count}))
    }

    pub fn import_from(&mut self, src: &Path) -> Result<Value> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if tx.query_row("SELECT EXISTS(SELECT 1 FROM nodes)", [], |r| {
            r.get::<_, bool>(0)
        })? {
            return Err(Error::Conflict("import requires an empty workspace".into()));
        }
        let invalid = || Error::Invalid("invalid workspace snapshot".into());
        let snapshot: Snapshot =
            serde_json::from_slice(&fs::read(src.join("manifest.json"))?).map_err(|_| invalid())?;
        if snapshot.format != 1 {
            return Err(invalid());
        }
        let count = snapshot.entries.len();
        for Entry { node: n, revisions } in snapshot.entries {
            if uuid::Uuid::parse_str(&n.id)
                .map_err(|_| invalid())?
                .to_string()
                != n.id
                || n.version < 1
                || n.version == i64::MAX
                || (n.kind == "folder") != revisions.is_empty()
                || (!revisions.is_empty() && revisions[0] != 1)
            {
                return Err(invalid());
            }
            let created = tree::create(&tx, n.parent.as_deref(), &n.name, &n.kind, n.private)?;
            if created.path != n.path {
                return Err(invalid());
            }
            tx.execute(
                "UPDATE nodes SET id=?,version=? WHERE id=?",
                params![n.id, n.version, created.id],
            )?;
            let mut prev = 0;
            for v in revisions {
                if v <= prev || v > n.version {
                    return Err(invalid());
                }
                let dir = src.join(&n.id);
                let file = dir.join(format!("{v}.md"));
                if !dir.symlink_metadata()?.is_dir() || !file.symlink_metadata()?.is_file() {
                    return Err(invalid());
                }
                let md = fs::read_to_string(file)?;
                tx.execute(
                    "INSERT INTO revisions(id,version,markdown) VALUES(?,?,?)",
                    params![n.id, v, md],
                )?;
                prev = v;
            }
            if n.kind == "note" {
                index::update(&tx, &n.id, &body(&tx, &n.id, None)?)?;
            }
        }
        tx.commit()?;
        Ok(json!({"imported":count}))
    }
}
