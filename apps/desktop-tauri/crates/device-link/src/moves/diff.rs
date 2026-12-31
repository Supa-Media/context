//! What the cloud's copy still needs to be the same as this Mac's. Decided afresh from two lists each round, so a
//! round that was lost, or half done, is simply decided again.
use context_engine::moves::Item;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    Folder {
        path: String,
    },
    Move {
        id: String,
        path: String,
    },
    Trash {
        id: String,
    },
    Close {
        id: String,
    },
    Text {
        id: String,
        expected: String,
        size: u64,
    },
    Create {
        id: String,
        path: String,
        team: bool,
        size: u64,
    },
}

impl Op {
    pub fn id(&self) -> &str {
        match self {
            Op::Folder { path } => path,
            Op::Move { id, .. }
            | Op::Trash { id }
            | Op::Close { id }
            | Op::Text { id, .. }
            | Op::Create { id, .. } => id,
        }
    }
    pub fn size(&self) -> u64 {
        match self {
            Op::Text { size, .. } | Op::Create { size, .. } => *size,
            _ => 0,
        }
    }
    pub fn creates(&self) -> Option<&str> {
        matches!(self, Op::Create { .. }).then(|| self.id())
    }
    /// A folder's own move or removal: its notes can still be placed one by one.
    pub fn optional(&self, cloud: &[Item]) -> bool {
        matches!(self, Op::Move { .. } | Op::Trash { .. })
            && cloud
                .iter()
                .any(|i| i.kind == "folder" && i.id == self.id())
    }
    /// The name to show for one that would not go.
    pub fn path(&self, mac: &[Item], cloud: &[Item]) -> String {
        match self {
            Op::Folder { path } | Op::Move { path, .. } | Op::Create { path, .. } => path.clone(),
            _ => mac
                .iter()
                .chain(cloud)
                .find(|i| i.id == self.id())
                .map_or_else(String::new, |i| i.path.clone()),
        }
    }
    pub fn wire(&self, text: Option<String>) -> Value {
        match self {
            Op::Folder { path } => json!({"op":"folder","path":path}),
            Op::Move { id, path } => json!({"op":"move","id":id,"path":path}),
            Op::Trash { id } => json!({"op":"trash","id":id}),
            Op::Close { id } => json!({"op":"close","id":id}),
            Op::Text { id, expected, .. } => {
                json!({"op":"text","id":id,"expected":expected,"text":text})
            }
            Op::Create { id, path, team, .. } => {
                json!({"op":"create","id":id,"path":path,"team":team,"text":text})
            }
        }
    }
}

#[derive(Default)]
pub struct Next {
    /// One kind of change at a time, in an order that never has two notes in one place.
    pub ops: Vec<Op>,
    /// Texts the cloud does not have yet.
    pub texts: usize,
}

fn under(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder)
        .is_some_and(|rest| rest.starts_with('/'))
}

/// `known` are the ids this Mac has ever had: only those can have been deleted here. Anything else in the cloud was
/// put there by someone else since, and is left alone. `stuck` are folders the cloud would not move or remove.
pub fn next(
    mac: &[Item],
    cloud: &[Item],
    known: &HashSet<String>,
    stuck: &HashSet<String>,
) -> Next {
    let here: HashMap<&str, &Item> = mac.iter().map(|i| (i.id.as_str(), i)).collect();
    let there: HashMap<&str, &Item> = cloud.iter().map(|i| (i.id.as_str(), i)).collect();
    let at: HashMap<&str, &Item> = cloud.iter().map(|i| (i.path.as_str(), i)).collect();
    let notes = |items| <[Item]>::iter(items).filter(|i: &&Item| i.kind == "note");
    let texts = notes(mac)
        .filter(|n| there.get(n.id.as_str()).is_none_or(|c| c.etag != n.etag))
        .count();
    let with = |ops: Vec<Op>| Next { ops, texts };

    let gone: Vec<Op> = notes(cloud)
        .filter(|n| known.contains(&n.id) && !here.contains_key(n.id.as_str()))
        .map(|n| Op::Trash { id: n.id.clone() })
        .collect();
    if !gone.is_empty() {
        return with(gone);
    }

    // A place still held by one of our own notes is waited for; that note has somewhere else to be.
    let ours = |path: &str| {
        at.get(path)
            .filter(|c| c.kind == "note" && here.contains_key(c.id.as_str()))
            .copied()
    };
    let mut waiting: Vec<&Item> = vec![];
    let mut folders: Vec<&Item> = mac.iter().filter(|i| i.kind == "folder").collect();
    folders.sort_by(|a, b| a.path.cmp(&b.path));
    let mut made = vec![];
    let mut blocked = vec![];
    for folder in &folders {
        if at
            .get(folder.path.as_str())
            .is_some_and(|c| c.kind == "folder")
            || waiting.iter().any(|w| under(&folder.path, &w.path))
        {
            continue;
        }
        if let Some(note) = ours(&folder.path) {
            waiting.push(folder);
            blocked.push(note);
            continue;
        }
        let elsewhere = there
            .get(folder.id.as_str())
            .filter(|c| c.kind == "folder" && !stuck.contains(&c.id));
        if let Some(from) = elsewhere {
            // One folder at a time: everything beneath it changes place with it.
            if made.is_empty() && !under(&folder.path, &from.path) {
                return with(vec![Op::Move {
                    id: folder.id.clone(),
                    path: folder.path.clone(),
                }]);
            }
            if !made.is_empty() {
                break;
            }
        }
        made.push(Op::Folder {
            path: folder.path.clone(),
        });
    }
    if !made.is_empty() {
        return with(made);
    }

    let mut moves = vec![];
    for note in notes(mac) {
        let Some(from) = there.get(note.id.as_str()) else {
            continue;
        };
        if from.path == note.path {
            continue;
        }
        if ours(&note.path).is_some() || waiting.iter().any(|w| under(&note.path, &w.path)) {
            blocked.push(from);
        } else {
            moves.push(Op::Move {
                id: note.id.clone(),
                path: note.path.clone(),
            });
        }
    }
    if !moves.is_empty() {
        return with(moves);
    }
    if let Some(note) = blocked.first() {
        // Two notes that traded names: one steps aside first.
        let aside = format!("Moving {}.md", note.id);
        let path = match note.path.rsplit_once('/') {
            Some((above, _)) => format!("{above}/{aside}"),
            None => aside,
        };
        return with(vec![Op::Move {
            id: note.id.clone(),
            path,
        }]);
    }

    let mut writes = vec![];
    for note in notes(mac) {
        let etag = note.etag.clone().unwrap_or_default();
        match there.get(note.id.as_str()) {
            None => writes.push(Op::Create {
                id: note.id.clone(),
                path: note.path.clone(),
                team: note.team,
                size: note.size,
            }),
            Some(c) if c.etag.as_deref() != Some(&etag) => writes.push(Op::Text {
                id: note.id.clone(),
                expected: c.etag.clone().unwrap_or_default(),
                size: note.size,
            }),
            Some(c) if c.team && !note.team => writes.push(Op::Close {
                id: note.id.clone(),
            }),
            Some(_) => {}
        }
    }
    if !writes.is_empty() {
        return with(writes);
    }

    let kept: HashSet<&str> = folders.iter().map(|f| f.path.as_str()).collect();
    with(
        cloud
            .iter()
            .filter(|f| {
                f.kind == "folder"
                    && known.contains(&f.id)
                    && !stuck.contains(&f.id)
                    && !kept.contains(f.path.as_str())
                    && !cloud.iter().any(|i| under(&i.path, &f.path))
            })
            .map(|f| Op::Trash { id: f.id.clone() })
            .collect(),
    )
}
