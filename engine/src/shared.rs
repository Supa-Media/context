//! A live selection of top-level entries. Only the root itself can be
//! explicitly shared. Descendants still honor private ancestors. Resolve
//! ancestry, visibility and content in the same SQLite snapshot.
use crate::{body, index, tree, Command, Engine, Error, Node, Result, Role};
use rusqlite::{Connection, TransactionBehavior};
use serde_json::{json, Value};
use std::collections::HashSet;

fn visible(db: &Connection, roots: &HashSet<String>, id: &str) -> Result<Node> {
    let chain = tree::ancestors(db, id, Role::Owner)?;
    if !chain.first().is_some_and(|root| roots.contains(&root.id))
        || chain.iter().skip(1).any(|node| node.private)
    {
        return Err(Error::NotFound);
    }
    tree::with_path(chain)
}

impl Engine {
    /// Check both ends of a move in the same transaction as the mutation.
    /// The caller supplies a live consent guard, acquired after SQLite work
    /// and held through commit. Losing access rolls back the entire mutation.
    pub fn write_shared<G>(
        &mut self,
        roots: &HashSet<String>,
        command: Command,
        consent: impl FnOnce() -> Result<G>,
    ) -> Result<Value> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let get = |id: &str| visible(&tx, roots, id);
        let descendant_note = |id: &str| -> Result<()> {
            let node = get(id)?;
            if node.kind != "note" || node.parent.is_none() || roots.contains(id) {
                return Err(Error::Forbidden);
            }
            Ok(())
        };
        match &command {
            Command::Create {
                parent: Some(parent),
                private: false,
                ..
            } => {
                get(parent)?;
            }
            Command::Save { id, .. } => {
                get(id)?;
            }
            Command::Move {
                id,
                parent: Some(parent),
                ..
            } => {
                descendant_note(id)?;
                get(parent)?;
            }
            Command::Delete { id, .. } => descendant_note(id)?,
            _ => return Err(Error::Forbidden),
        }
        let result = Self::apply(&tx, Role::Owner, command)?;
        let _guard = consent()?;
        tx.commit()?;
        Ok(result)
    }

    pub fn read_shared(&mut self, roots: &HashSet<String>, command: Command) -> Result<Value> {
        let tx = self.db.transaction()?;
        let get = |id: &str| visible(&tx, roots, id);
        match command {
            Command::List { parent: None } => {
                let mut items = tree::list(&tx, None, Role::Owner)?;
                items.retain(|node| roots.contains(&node.id));
                Ok(json!(items))
            }
            Command::List {
                parent: Some(parent),
            } => {
                get(&parent)?;
                let mut items = tree::list(&tx, Some(&parent), Role::Owner)?;
                items.retain(|node| !node.private);
                Ok(json!(items))
            }
            Command::Read { id } => {
                let node = get(&id)?;
                let markdown = if node.kind == "note" {
                    Some(body(&tx, &id, None)?)
                } else {
                    None
                };
                Ok(json!({"node":node,"markdown":markdown}))
            }
            Command::Query {
                text: Some(text),
                properties,
                folder,
            } if !text.trim().is_empty() => {
                let prefix = folder
                    .map(|id| get(&id).map(|node| format!("{}/", node.path)))
                    .transpose()?;
                let mut items = vec![];
                for id in index::query(&tx, Some(&text), &properties)? {
                    match get(&id) {
                        Ok(node) if prefix.as_ref().is_none_or(|p| node.path.starts_with(p)) => {
                            items.push(node)
                        }
                        Ok(_) | Err(Error::NotFound) => (),
                        Err(e) => return Err(e),
                    }
                }
                items.sort_by(|a, b| a.path.cmp(&b.path));
                Ok(json!(items))
            }
            _ => Err(Error::Forbidden),
        }
    }
}
