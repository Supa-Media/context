//! Who the owner let into a place: the settings a move or a share leaves on it.
use crate::{tree, Engine, Error, Result, Role};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::Deserialize;
use std::collections::HashSet;

/// The owner's own word on a place, passed on by the workspace object once it is kept there.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Shared {
    pub id: String,
    /// Open to somebody besides the owner.
    pub open: bool,
    /// Open to everybody in the workspace.
    pub team: bool,
    /// Places with a setting of their own, which this one does not reach.
    #[serde(default)]
    pub kept: HashSet<String>,
}

/// `own`: open to the team by its own setting, whatever folder it is in.
pub(crate) fn init(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS placed(
             id TEXT PRIMARY KEY NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
             parent TEXT, own INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;",
    )?;
    Ok(())
}

pub(super) fn place(db: &Connection, id: &str, own: bool) -> Result<()> {
    db.execute(
        "INSERT INTO placed(id,parent,own) SELECT id,parent,?2 FROM nodes WHERE id=?1
         ON CONFLICT(id) DO UPDATE SET parent=excluded.parent, own=excluded.own",
        params![id, own],
    )?;
    Ok(())
}

impl Engine {
    /// The owner shared a place or closed it. What is in it follows, but for what has a setting of its own.
    pub fn share(&mut self, shared: &Shared) -> Result<()> {
        if self.still {
            return Err(Error::Conflict("this workspace is moving".into()));
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        tree::get(&tx, &shared.id, Role::Owner)?;
        let mut pending = vec![shared.id.clone()];
        while let Some(id) = pending.pop() {
            tx.execute(
                "UPDATE nodes SET private=?2 WHERE id=?1",
                params![id, !shared.team],
            )?;
            if shared.open {
                place(&tx, &id, shared.team && id == shared.id)?;
            }
            let inside: Vec<String> = tx
                .prepare_cached("SELECT id FROM nodes WHERE parent=?1")?
                .query_map([&id], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            pending.extend(inside.into_iter().filter(|id| !shared.kept.contains(id)));
        }
        tx.commit()?;
        Ok(())
    }

    /// Everything that came from the cloud is where the cloud's own rules know it.
    pub(crate) fn place_all(&mut self) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO placed(id,parent,own)
             SELECT n.id, n.parent, n.private=0 AND COALESCE(p.private,1)=1
             FROM nodes n LEFT JOIN nodes p ON p.id=n.parent",
            [],
        )?;
        Ok(())
    }

    /// The notes here that whoever is let into their folder may read. The rest are the owner's alone.
    pub fn placed(&self) -> Result<HashSet<String>> {
        Ok(self
            .db
            .prepare(
                "SELECT n.id FROM nodes n JOIN placed p ON p.id=n.id AND p.parent IS n.parent",
            )?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?)
    }
}
