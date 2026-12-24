//! Edits the Electron app queued and never sent, carried into this app's queue once.
//!
//! That app kept them in Chromium's `localStorage`, a LevelDB folder under the
//! same user data directory. This app's web view cannot see it, so without this
//! a person who updated while offline would lose what they had typed.
//!
//! Only somebody's own words come across. Not the copies of notes (one sync
//! brings them back), and not the page's sign-in, which is a credential and
//! must not be written into a second file.

use crate::error::{Error, Result};
use crate::files;
use crate::queue::QueueStore;
use rusty_leveldb::{LdbIterator, Options, DB};
use std::fs;
use std::path::Path;

const DONE: &str = "electron-local-storage";

/// The console's window was `persist:console`, and this is where Chromium keeps that partition's `localStorage`.
const LEVELDB: [&str; 4] = ["Partitions", "console", "Local Storage", "leveldb"];

const SEP: char = '\u{1f}';

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Imported {
    /// The Electron app never ran here, or never stored anything.
    NothingThere,
    /// Done at an earlier launch.
    Already,
    /// How many edits, drafts and meetings were added.
    Added(usize),
}

/// Runs once per machine. An error leaves it to run again at the next launch, and the old folder untouched.
pub fn import_electron_queue(
    user_data: &Path,
    console_origin: &str,
    queue: &QueueStore,
) -> Result<Imported> {
    if queue.imported(DONE)? {
        return Ok(Imported::Already);
    }
    let from = LEVELDB
        .iter()
        .fold(user_data.to_path_buf(), |p, s| p.join(s));
    if !from.join("CURRENT").exists() {
        return Ok(Imported::NothingThere);
    }
    // Read from a copy: opening a LevelDB rewrites its log, and the original is the only copy there is.
    let copy = user_data.join(format!("queue-import-{}", std::process::id()));
    let items = copy_folder(&from, &copy).and_then(|()| own_words(&copy, console_origin));
    let _ = fs::remove_dir_all(&copy);
    Ok(Imported::Added(queue.import_once(DONE, &items?)?))
}

fn copy_folder(from: &Path, to: &Path) -> Result<()> {
    let _ = fs::remove_dir_all(to);
    files::private_dir(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        if entry.file_type()?.is_file() && entry.file_name() != "LOCK" {
            fs::copy(entry.path(), to.join(entry.file_name()))?;
        }
    }
    Ok(())
}

fn own_words(folder: &Path, origin: &str) -> Result<Vec<(String, String)>> {
    let options = Options {
        create_if_missing: false,
        paranoid_checks: true,
        ..Options::default()
    };
    let failed = |e: rusty_leveldb::Status| Error::Electron(format!("{:?}", e.code));
    let mut db = DB::open(folder, options).map_err(failed)?;
    let mut rows = db.new_iter().map_err(failed)?;
    let prefix = format!("_{origin}\0").into_bytes();
    let mut found = Vec::new();
    while let Some((key, value)) = rows.next() {
        let Some(key) = key
            .strip_prefix(prefix.as_slice())
            .and_then(chromium_string)
        else {
            continue;
        };
        if !is_own_words(&key) {
            continue;
        }
        let value = chromium_string(&value)
            .ok_or_else(|| Error::Electron("a queued edit is in an unknown format".into()))?;
        found.push((key, value));
    }
    Ok(found)
}

/// Chromium writes one byte for the encoding, then the text: 0 is UTF-16LE, 1 is Latin-1.
fn chromium_string(bytes: &[u8]) -> Option<String> {
    let (encoding, text) = bytes.split_first()?;
    match encoding {
        0 if text.len() % 2 == 0 => {
            let units: Vec<u16> = text
                .chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .collect();
            Some(String::from_utf16_lossy(&units))
        }
        1 => Some(text.iter().map(|&b| b as char).collect()),
        _ => None,
    }
}

/// The kinds `keys.ts` marks as own typing, meetings, unsent feedback, and which workspaces are kept online only.
fn is_own_words(key: &str) -> bool {
    if key == "context.feedback.queue.v1" {
        return true;
    }
    let mut parts = key.split(SEP);
    match (parts.next(), parts.next(), parts.next()) {
        (Some("context.lc.offline"), Some("v2"), Some(kind)) => {
            matches!(
                kind,
                "draft" | "outbox" | "mail" | "collaboration" | "download"
            )
        }
        (Some("context.lc.meetings"), Some("v1"), Some(_)) => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_persons_own_words_are_carried_over() {
        for key in [
            "context.lc.offline\u{1f}v2\u{1f}outbox\u{1f}ws\u{1f}",
            "context.lc.offline\u{1f}v2\u{1f}draft\u{1f}ws\u{1f}a.md",
            "context.lc.offline\u{1f}v2\u{1f}collaboration\u{1f}private\u{1f}ws\u{1f}a.md",
            "context.lc.meetings\u{1f}v1\u{1f}meeting\u{1f}ws\u{1f}m",
            "context.feedback.queue.v1",
        ] {
            assert!(is_own_words(key), "{key}");
        }
        for key in [
            "__convexAuthRefreshToken_example",
            "__convexAuthJWT_example",
            "context.guestPass",
            "context.lc.offline\u{1f}v2\u{1f}note\u{1f}private\u{1f}ws\u{1f}a.md",
            "context.lc.offline\u{1f}v1\u{1f}outbox\u{1f}ws\u{1f}",
        ] {
            assert!(!is_own_words(key), "{key}");
        }
    }

    #[test]
    fn both_of_chromiums_encodings_are_read() {
        assert_eq!(chromium_string(b"\x01caf\xe9").as_deref(), Some("café"));
        assert_eq!(
            chromium_string(&[0, 0x3d, 0xd8, 0x00, 0xde]).as_deref(),
            Some("😀")
        );
        assert_eq!(chromium_string(&[0, 1]), None);
        assert_eq!(chromium_string(&[7, 1]), None);
        assert_eq!(chromium_string(&[]), None);
    }
}
