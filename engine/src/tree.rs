//! Workspace hierarchy. The caller holds a transaction across each operation.
//! Only parent links are stored. Moving a subtree touches a single node.
use crate::{Error, Node, Result, Role};
use rusqlite::{params, Connection, OptionalExtension, Row};

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS nodes (
             id TEXT PRIMARY KEY NOT NULL,
             parent TEXT REFERENCES nodes(id) ON DELETE RESTRICT,
             name TEXT NOT NULL,
             kind TEXT NOT NULL CHECK(kind IN ('note','folder')),
             version INTEGER NOT NULL CHECK(version > 0),
             private INTEGER NOT NULL CHECK(private IN (0,1)),
             CHECK(parent IS NOT id)
         );
         CREATE UNIQUE INDEX IF NOT EXISTS nodes_parent_name ON nodes(parent,name);
         CREATE UNIQUE INDEX IF NOT EXISTS nodes_root_name ON nodes(name) WHERE parent IS NULL;",
    )?;
    Ok(())
}

fn row_node(row: &Row<'_>) -> rusqlite::Result<Node> {
    Ok(Node {
        id: row.get(0)?,
        parent: row.get(1)?,
        name: row.get(2)?,
        kind: row.get(3)?,
        version: row.get(4)?,
        private: row.get(5)?,
        team: !row.get::<_, bool>(5)?,
        placed: None,
        path: String::new(),
    })
}

// UNION deduplicates IDs, so even corrupt cycles terminate. A valid chain
// must reach a root. Reject missing ancestry rather than expose an orphan.
fn ancestors(db: &Connection, id: &str, role: Role) -> Result<Vec<Node>> {
    let mut stmt = db.prepare_cached(
        "WITH RECURSIVE chain(id,parent) AS (
            SELECT id,parent FROM nodes WHERE id=?1
            UNION
            SELECT n.id,n.parent FROM nodes n JOIN chain c ON n.id=c.parent
         )
         SELECT n.id,n.parent,n.name,n.kind,n.version,n.private
         FROM chain c JOIN nodes n ON n.id=c.id",
    )?;
    let mut by_id = std::collections::HashMap::new();
    for item in stmt.query_map([id], row_node)? {
        let node = item?;
        if node.private && role == Role::Guest {
            return Err(Error::NotFound);
        }
        by_id.insert(node.id.clone(), node);
    }
    let mut chain = Vec::new();
    let mut next = Some(id.to_owned());
    while let Some(key) = next {
        let node = by_id.remove(&key).ok_or(Error::NotFound)?;
        next = node.parent.clone();
        chain.push(node);
    }
    chain.reverse();
    Ok(chain)
}

pub fn get(db: &Connection, id: &str, role: Role) -> Result<Node> {
    with_path(db, ancestors(db, id, role)?)
}

/// Says of one inside a place the team reads (`above`) or doesn't whether it is where it was let in
/// (`people::placed`), and so whether the team reads it: what its owner made or moved here is theirs alone, and one
/// shared by itself is open wherever it is.
fn who_reads(db: &Connection, node: &mut Node, above: bool) -> Result<()> {
    let kept: bool = db
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='placed')")?
        .query_row([], |r| r.get(0))?;
    let own: Option<bool> = if kept {
        db.prepare_cached(
            "SELECT p.own FROM placed p JOIN nodes n ON n.id=p.id AND n.parent IS p.parent
             WHERE p.id=?1",
        )?
        .query_row([&node.id], |r| r.get(0))
        .optional()?
    } else {
        None
    };
    node.placed = Some(own.is_some());
    node.team = !node.private && own.is_some_and(|own| above || own);
    Ok(())
}

fn with_path(db: &Connection, mut chain: Vec<Node>) -> Result<Node> {
    let path = chain
        .iter()
        .map(|n| n.name.as_str())
        .collect::<Vec<_>>()
        .join("/");
    let mut team = true;
    for node in &mut chain {
        who_reads(db, node, team)?;
        team = node.team;
    }
    let mut node = chain.pop().ok_or(Error::NotFound)?;
    node.path = path;
    Ok(node)
}

fn folder(node: &Node) -> Result<()> {
    if node.kind != "folder" {
        return Err(Error::Invalid("parent must be a folder".into()));
    }
    Ok(())
}

/// Walks names from the top. A row the role may not see is no row at all.
pub fn find(db: &Connection, path: &str, role: Role) -> Result<Option<Node>> {
    let mut stmt = db.prepare_cached("SELECT id FROM nodes WHERE parent IS ?1 AND name=?2")?;
    let mut id: Option<String> = None;
    for name in path.split('/') {
        id = stmt.query_row(params![id, name], |r| r.get(0)).optional()?;
        if id.is_none() {
            return Ok(None);
        }
    }
    match get(db, &id.ok_or(Error::NotFound)?, role) {
        Ok(node) => Ok(Some(node)),
        Err(Error::NotFound) => Ok(None),
        Err(error) => Err(error),
    }
}

pub fn list(db: &Connection, parent: Option<&str>, role: Role) -> Result<Vec<Node>> {
    let (prefix, team) = if let Some(id) = parent {
        let p = get(db, id, role)?;
        folder(&p)?;
        (format!("{}/", p.path), p.team)
    } else {
        (String::new(), true)
    };
    let mut stmt = db.prepare_cached(
        "SELECT id,parent,name,kind,version,private FROM nodes
         WHERE parent IS ?1 AND (private=0 OR ?2) ORDER BY name",
    )?;
    let mut entries = Vec::new();
    for item in stmt.query_map(params![parent, role == Role::Owner], row_node)? {
        let mut node = item?;
        node.path = format!("{}{}", prefix, node.name);
        who_reads(db, &mut node, team)?;
        entries.push(node);
    }
    Ok(entries)
}

pub(super) fn plain_name(name: &str) -> bool {
    !matches!(name, "" | "." | "..")
        && name.trim() == name
        && !name
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\')
}

fn check_destination(
    db: &Connection,
    parent: Option<&str>,
    name: &str,
    moving: Option<&str>,
) -> Result<()> {
    if !plain_name(name) {
        return Err(Error::Invalid("invalid node name".into()));
    }
    if let Some(id) = parent {
        let chain = ancestors(db, id, Role::Owner)?;
        folder(chain.last().ok_or(Error::NotFound)?)?;
        if chain.iter().any(|n| Some(n.id.as_str()) == moving) {
            return Err(Error::Invalid(
                "cannot move a folder into itself or a descendant".into(),
            ));
        }
    }
    let exists: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM nodes WHERE parent IS ?1 AND name=?2 AND id IS NOT ?3)",
        params![parent, name, moving],
        |r| r.get(0),
    )?;
    if exists {
        return Err(Error::Conflict("sibling name already exists".into()));
    }
    Ok(())
}

pub fn create(
    db: &Connection,
    parent: Option<&str>,
    name: &str,
    kind: &str,
    private: bool,
) -> Result<Node> {
    if !matches!(kind, "folder" | "note") {
        return Err(Error::Invalid("kind must be note or folder".into()));
    }
    insert(db, parent, name, kind, private)
}

pub(super) fn insert(
    db: &Connection,
    parent: Option<&str>,
    name: &str,
    kind: &str,
    private: bool,
) -> Result<Node> {
    check_destination(db, parent, name, None)?;
    let id = uuid::Uuid::new_v4().to_string();
    db.execute(
        "INSERT INTO nodes(id,parent,name,kind,version,private) VALUES(?1,?2,?3,?4,1,?5)",
        params![id, parent, name, kind, private],
    )?;
    get(db, &id, Role::Owner)
}

fn check_version(db: &Connection, id: &str, expected: i64) -> Result<()> {
    if get(db, id, Role::Owner)?.version != expected {
        return Err(Error::Conflict("stale version".into()));
    }
    Ok(())
}

pub fn relocate(
    db: &Connection,
    id: &str,
    parent: Option<&str>,
    name: &str,
    expected: i64,
) -> Result<Node> {
    check_version(db, id, expected)?;
    check_destination(db, parent, name, Some(id))?;
    if db.execute(
        "UPDATE nodes SET parent=?1,name=?2,version=version+1 WHERE id=?3 AND version=?4",
        params![parent, name, id, expected],
    )? != 1
    {
        return Err(Error::Conflict("stale version".into()));
    }
    get(db, id, Role::Owner)
}

/// Private from now on, wherever it is put.
pub(super) fn close(db: &Connection, id: &str) -> Result<()> {
    db.execute("UPDATE nodes SET private=1 WHERE id=?1", [id])?;
    Ok(())
}

pub fn remove(db: &Connection, id: &str, expected: i64) -> Result<()> {
    check_version(db, id, expected)?;
    let children: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM nodes WHERE parent=?1)",
        [id],
        |r| r.get(0),
    )?;
    if children {
        return Err(Error::Conflict("folder is not empty".into()));
    }
    if db.execute(
        "DELETE FROM nodes WHERE id=?1 AND version=?2",
        params![id, expected],
    )? != 1
    {
        return Err(Error::Conflict("stale version".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moving_folder_changes_visibility_and_paths_without_changing_children() -> Result<()> {
        let db = &Connection::open_in_memory()?;
        init(db)?;
        let vault = create(db, None, "vault", "folder", true)?;
        let team = create(db, None, "team", "folder", false)?;
        let note = create(db, Some(&team.id), "demo.md", "note", false)?;
        assert_eq!(get(db, &note.id, Role::Guest)?.path, "team/demo.md");
        assert_eq!(find(db, "team/demo.md", Role::Guest)?.unwrap().id, note.id);
        relocate(db, &team.id, Some(&vault.id), "plans", 1)?;
        assert!(matches!(
            get(db, &note.id, Role::Guest),
            Err(Error::NotFound)
        ));
        assert!(matches!(
            list(db, Some(&team.id), Role::Guest),
            Err(Error::NotFound)
        ));
        assert_eq!(find(db, "team/demo.md", Role::Guest)?, None);
        assert_eq!(find(db, "team/absent.md", Role::Owner)?, None);
        assert_eq!(find(db, "", Role::Owner)?, None);
        assert!(list(db, None, Role::Guest)?.is_empty());
        let child = get(db, &note.id, Role::Owner)?;
        assert_eq!(child.path, "vault/plans/demo.md");
        assert_eq!(child.version, 1);
        assert!(matches!(
            relocate(db, &team.id, None, "old", 1),
            Err(Error::Conflict(_))
        ));
        relocate(db, &team.id, None, "new", 2)?;
        assert_eq!(
            list(db, Some(&team.id), Role::Guest)?[0].path,
            "new/demo.md"
        );
        Ok(())
    }

    #[test]
    fn hierarchy_invariants() -> Result<()> {
        let db = &Connection::open_in_memory()?;
        init(db)?;
        let a = create(db, None, "a", "folder", false)?;
        let b = create(db, Some(&a.id), "b", "folder", false)?;
        let note = create(db, None, "readme", "note", false)?;
        for name in ["", ".", "..", "a/b", "a\\b", " a", "a\0b"] {
            assert!(matches!(
                create(db, None, name, "note", false),
                Err(Error::Invalid(_))
            ));
        }
        assert!(matches!(
            create(db, None, "a", "note", false),
            Err(Error::Conflict(_))
        ));
        assert!(matches!(
            relocate(db, &note.id, Some(&a.id), "b", 1),
            Err(Error::Conflict(_))
        ));
        for parent in [&a.id, &b.id, &note.id] {
            assert!(matches!(
                relocate(db, &a.id, Some(parent), "a", 1),
                Err(Error::Invalid(_))
            ));
        }
        assert!(matches!(remove(db, &a.id, 1), Err(Error::Conflict(_))));
        assert!(matches!(remove(db, &b.id, 2), Err(Error::Conflict(_))));
        remove(db, &b.id, 1)?;
        remove(db, &a.id, 1)?;
        assert!(matches!(get(db, &a.id, Role::Owner), Err(Error::NotFound)));
        Ok(())
    }
}
