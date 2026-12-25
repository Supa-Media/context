//! The queue of meetings that have not reached the person's workspace yet.
//!
//! The old app's file can be the only copy of a meeting. The new app may already
//! have a queue of its own by the time this runs (somebody opened it while the
//! old one was still open), so the two are joined, never chosen between.

use crate::files;
use serde_json::{Map, Value};
use std::fs;
use std::io;
use std::path::Path;

pub const FILE: &str = "outbox.json";

/// The shape `apps/desktop/src/core/sync/outbox.ts` writes.
const VERSION: u64 = 1;

/// Add the old queue to the new one. Entries keep their order, oldest app first;
/// where both have the same entry, the new app's is the later one and stays.
pub fn bring(from: &Path, to: &Path) -> Result<(), String> {
    let Some(old) = read(from)? else {
        return Ok(());
    };
    let Some(new) = read(to)? else {
        return files::copy_file(from, to)
            .map(drop)
            .map_err(|error| error.kind().to_string());
    };
    let (mut joined, newer) = (entries(old).ok_or("the old queue is not readable")?, new);
    let ours = entries(newer.clone()).ok_or("this app's queue is not readable")?;
    joined.retain(|entry| !ours.iter().any(|mine| mine.get("id") == entry.get("id")));
    if joined.is_empty() {
        return Ok(());
    }
    joined.extend(ours);
    let mut queue = newer;
    queue.insert("entries".into(), joined.into());
    let bytes = serde_json::to_vec_pretty(&queue).map_err(|error| error.to_string())?;
    files::write_private(to, &bytes).map_err(|error| error.kind().to_string())
}

/// `None` for a file that is not there. A file that is there and cannot be read
/// is an error, because it may hold a meeting.
fn read(path: &Path) -> Result<Option<Map<String, Value>>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| "it is damaged".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.kind().to_string()),
    }
}

fn entries(mut queue: Map<String, Value>) -> Option<Vec<Value>> {
    if queue.get("version")?.as_u64()? != VERSION {
        return None;
    }
    match queue.remove("entries")? {
        Value::Array(entries) => Some(entries),
        _ => None,
    }
}
