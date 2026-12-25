//! Handing the console's old `localStorage` to the new window.
//!
//! The new window has its own empty storage, so without this a person who was
//! signed in is signed out, and an edit made offline and not yet sent is gone.
//! The app adds [`ConsoleImport::script`] to the window before the page's own
//! scripts, reads [`MARK`] back once the page has loaded, and gives what it
//! read to [`crate::console_answered`].

use crate::local_storage;
use serde_json::{Map, Value};
use std::io;
use std::path::Path;

/// Kept in the new window's storage: a JSON list of the keys not taken yet.
///
/// It is written before anything else, with every key in it, and again at the
/// end with whatever did not fit. A later launch takes only what is still
/// listed. That is what makes this happen once: the page moves its unsent work
/// out of `localStorage`, so a missing row can mean "already sent", and putting
/// it back would send it twice.
pub const MARK: &str = "context.desktop.imported.v1";

/// What [`MARK`] says when nothing is left to take.
pub const FINISHED: &str = "[]";

/// An expression for the app to evaluate after the page loads.
pub const MARK_EXPRESSION: &str = "window.localStorage.getItem(\"context.desktop.imported.v1\")";

/// `@convex-dev/auth`'s own keys: a short-lived token and the one that renews
/// it. They only work as a pair from the same sign-in.
const SIGN_IN: &str = "__convexAuth";

/// Copies of what the server has (`apps/mobile/features/offline/keys.ts`). They
/// are most of the bytes and come back by themselves.
const CACHES: [&str; 2] = [
    "context.lc.offline\u{1f}v2\u{1f}note\u{1f}",
    "context.lc.offline\u{1f}v2\u{1f}listing\u{1f}",
];

/// Where the old app showed its saved console when there was no network. That
/// page is a different origin with its own storage.
const OFFLINE_ORIGIN: &str = "app://console";

/// One record for a whole workspace, so two of them have to be joined.
const QUEUE: &str = "context.lc.offline\u{1f}v2\u{1f}outbox\u{1f}";

/// The rows worth taking from there: a person's own unsent work, and nothing
/// that says who is signed in or where they were.
const UNSENT: [&str; 5] = [
    QUEUE,
    "context.lc.offline\u{1f}v2\u{1f}draft\u{1f}",
    "context.lc.offline\u{1f}v2\u{1f}mail\u{1f}",
    "context.lc.offline\u{1f}v2\u{1f}collaboration\u{1f}",
    "context.lc.meetings",
];

/// What the old window held. No `Debug`: it carries a sign-in.
pub struct ConsoleImport {
    origin: String,
    rows: Vec<(String, String)>,
    clashes: usize,
}

impl ConsoleImport {
    pub fn read(folder: &Path, origin: &str) -> io::Result<Self> {
        let mut rows = local_storage::read(folder, origin)?;
        rows.retain(|(key, _)| !CACHES.iter().any(|cache| key.starts_with(cache)));
        let mut clashes = 0;
        for (key, offline) in local_storage::read(folder, OFFLINE_ORIGIN)? {
            if !UNSENT.iter().any(|kind| key.starts_with(kind)) {
                continue;
            }
            match rows.iter_mut().find(|(taken, _)| *taken == key) {
                None => rows.push((key, offline)),
                Some((_, live)) if *live == offline => {}
                Some((_, live)) if key.starts_with(QUEUE) => clashes += join_queues(live, &offline),
                Some(_) => clashes += 1,
            }
        }
        // First, so a full storage can never be the reason somebody is signed out.
        rows.sort_by_key(|(key, _)| !key.starts_with(SIGN_IN));
        Ok(Self {
            origin: origin.to_owned(),
            rows,
            clashes,
        })
    }

    /// Unsent changes to the same note on the live page and the offline one,
    /// where only the live page's could be taken.
    pub fn clashes(&self) -> usize {
        self.clashes
    }

    pub fn is_empty(&self) -> bool {
        self.rows.is_empty()
    }

    pub fn len(&self) -> usize {
        self.rows.len()
    }

    /// Runs before the page's scripts, and does nothing in a frame or on another
    /// origin. What the new window already has is kept, and a window somebody
    /// has already signed in to keeps that sign-in whole.
    pub fn script(&self) -> String {
        format!(
            r#"(() => {{
  if (window.top !== window || window.location.origin !== {origin}) return;
  const store = window.localStorage;
  const rows = {rows};
  const names = Array.from({{ length: store.length }}, (_, i) => store.key(i));
  const signedIn = names.some((name) => name.startsWith({sign_in}));
  let left;
  try {{
    const mark = store.getItem({mark});
    left = new Set(mark === null ? rows.map(([key]) => key) : JSON.parse(mark));
    store.setItem({mark}, JSON.stringify([...left]));
  }} catch {{ return; }}
  for (const [key, value] of rows) {{
    if (!left.has(key)) continue;
    const keep = store.getItem(key) !== null || (signedIn && key.startsWith({sign_in}));
    try {{
      if (!keep) store.setItem(key, value);
      left.delete(key);
    }} catch {{}}
  }}
  store.setItem({mark}, JSON.stringify([...left]));
}})();"#,
            origin = js(&self.origin),
            mark = js(MARK),
            sign_in = js(SIGN_IN),
            rows = js(&self.rows),
        )
    }
}

/// Add the offline page's queue (`apps/mobile/features/offline/outbox.ts`) to the
/// live page's, and answer how many changes could not go in: a note can wait in
/// a queue once, so a second change to it has no place there.
fn join_queues(live: &mut String, offline: &str) -> usize {
    let parse = |text: &str| serde_json::from_str::<Map<String, Value>>(text).ok();
    let (Some(mut queue), Some(mut other)) = (parse(live), parse(offline)) else {
        return 1;
    };
    if queue.get("version") != other.get("version") {
        return 1;
    }
    let mut clashes = 0;
    for list in ["writes", "ops"] {
        let Some(Value::Array(extra)) = other.remove(list) else {
            continue;
        };
        let Value::Array(waiting) = queue
            .entry(list)
            .or_insert_with(|| Value::Array(Vec::new()))
        else {
            return 1;
        };
        for change in extra {
            let same_note =
                |mine: &&Value| list == "writes" && mine.get("path") == change.get("path");
            match waiting.iter().find(same_note) {
                _ if waiting.contains(&change) => {}
                Some(mine) if mine.get("text") == change.get("text") => {}
                Some(_) => clashes += 1,
                None => waiting.push(change),
            }
        }
    }
    *live = js(&queue);
    clashes
}

/// JSON is also a JavaScript literal, so nothing in a value can end the string
/// it is in.
fn js<T: serde::Serialize + ?Sized>(value: &T) -> String {
    serde_json::to_string(value).expect("strings always serialize")
}
