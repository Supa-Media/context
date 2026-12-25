//! The two stores as the page asks for them: one message in, one value out.
//!
//! The names are the methods of `OfflineStoreBridge` in
//! `packages/desktop-bridge/src/offlineStore.ts`, and `tests/call.rs` checks
//! that the two lists agree.

use crate::{NotesStore, QueueStore, Result, Scope, Slot};
use serde::Deserialize;
use serde_json::{json, value::to_raw_value, Value};
use std::path::Path;

pub struct Stores {
    queue: QueueStore,
    notes: NotesStore,
}

#[derive(Deserialize)]
#[serde(
    tag = "call",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Call {
    UnsentRows,
    SetUnsent {
        key: String,
        value: Option<String>,
        at: i64,
    },
    ForgetUnsent {
        key: String,
    },
    ReadIndex {
        scope: Scope,
        workspace_id: String,
    },
    WriteIndex {
        scope: Scope,
        workspace_id: String,
        json: String,
    },
    ApplyIndex {
        scope: Scope,
        workspace_id: String,
        put: Vec<Value>,
        remove: Vec<String>,
        meta: Option<String>,
    },
    ReadBody {
        scope: Scope,
        workspace_id: String,
        slot: Slot,
        path: String,
    },
    WriteBody {
        scope: Scope,
        workspace_id: String,
        slot: Slot,
        path: String,
        text: String,
    },
    RemoveBody {
        scope: Scope,
        workspace_id: String,
        slot: Slot,
        path: String,
    },
    ReadNote {
        scope: Scope,
        workspace_id: String,
        path: String,
    },
    Roots,
    ForgetWorkspace {
        workspace_id: String,
    },
    ClearAll,
}

impl Stores {
    /// Fails when either will not open. The app then offers the page neither, and the page keeps to the browser's own
    /// storage, rather than to one that answers half its questions.
    pub fn open(dir: &Path) -> Result<Self> {
        Ok(Self {
            queue: QueueStore::open(dir)?,
            notes: NotesStore::open(dir)?,
        })
    }

    pub fn queue(&self) -> &QueueStore {
        &self.queue
    }

    /// Waits for the disk, so not for a thread that draws.
    pub fn call(&self, asked: Value) -> Result<Value> {
        let (queue, notes) = (&self.queue, &self.notes);
        Ok(match serde_json::from_value(asked)? {
            Call::UnsentRows => json!(queue.rows()?),
            Call::SetUnsent { key, value, at } => json!(queue.set(&key, value.as_deref(), at)?),
            Call::ForgetUnsent { key } => json!(queue.forget(&key)?),
            Call::ReadIndex {
                scope,
                workspace_id,
            } => json!(notes.read_index(scope, &workspace_id)?),
            Call::WriteIndex {
                scope,
                workspace_id,
                json,
            } => json!(notes.write_index(scope, &workspace_id, &json)?),
            Call::ApplyIndex {
                scope,
                workspace_id,
                put,
                remove,
                meta,
            } => {
                let put = put
                    .iter()
                    .map(to_raw_value)
                    .collect::<std::result::Result<Vec<_>, _>>()?;
                json!(notes.apply(scope, &workspace_id, &put, &remove, meta.as_deref())?)
            }
            Call::ReadBody {
                scope,
                workspace_id,
                slot,
                path,
            } => json!(notes.read_body(scope, &workspace_id, slot, &path)?),
            Call::WriteBody {
                scope,
                workspace_id,
                slot,
                path,
                text,
            } => json!(notes.write_body(scope, &workspace_id, slot, &path, &text)?),
            Call::RemoveBody {
                scope,
                workspace_id,
                slot,
                path,
            } => json!(notes.remove_body(scope, &workspace_id, slot, &path)?),
            Call::ReadNote {
                scope,
                workspace_id,
                path,
            } => json!(notes.read_note(scope, &workspace_id, &path)?),
            Call::Roots => json!(notes.roots()?),
            Call::ForgetWorkspace { workspace_id } => json!(notes.forget_workspace(&workspace_id)?),
            Call::ClearAll => json!(notes.clear_all()?),
        })
    }
}
