//! A live selection of top-level entries. Only the root itself can be
//! explicitly shared. Descendants still honor private ancestors. Resolve
//! ancestry, visibility and content in the same SQLite snapshot.
use crate::{body, index, tree, Command, Engine, Error, Result, Role};
use serde_json::{json, Value};
use std::collections::HashSet;

impl Engine {
    pub fn read_shared(&mut self, roots: &HashSet<String>, command: Command) -> Result<Value> {
        let tx = self.db.transaction()?;
        let get = |id: &str| {
            let chain = tree::ancestors(&tx, id, Role::Owner)?;
            if !chain.first().is_some_and(|root| roots.contains(&root.id))
                || chain.iter().skip(1).any(|node| node.private)
            {
                return Err(Error::NotFound);
            }
            tree::with_path(chain)
        };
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
