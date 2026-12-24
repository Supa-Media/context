//! How far the backup has read, kept between launches.
//!
//! `newest`: every `message` row up to it has been sent; new texts are read
//! forward from there. `oldest`: every row from it up has been sent; history is
//! read backward from there, `None` before the first look and 1 or less when
//! all of it has gone. `changes_after_ns`: edits and unsends up to then have
//! been sent. The digests are of the chats and names last sent. Pictures and
//! videos have positions of their own, over `attachment` rows.
//!
//! `chat.db` is the queue. A position moves only once the gateway has kept what
//! was read, so a crash or a refusal means reading the same rows again, and the
//! gateway folds a repeat into one.
//!
//! The file is the Electron app's, name and shape: a Mac that moves to this app
//! carries on where it was. It is repaired, never trusted.

use serde::Serialize;
use serde_json::{Map, Value};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::contract::MAX_SAFE_INTEGER;

pub const CURSOR_FILE: &str = "messages-backup-cursor.json";
const VERSION: u8 = 1;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cursor {
    pub version: u8,
    pub newest: i64,
    pub oldest: Option<i64>,
    /// Digits in a string, as JavaScript cannot hold the number.
    #[serde(serialize_with = "as_text")]
    pub changes_after_ns: i64,
    pub chats_digest: Option<String>,
    pub people_digest: Option<String>,
    pub files_newest: i64,
    pub files_oldest: Option<i64>,
    pub videos_newest: i64,
    pub videos_oldest: Option<i64>,
    pub files_bytes: i64,
}

fn as_text<S: serde::Serializer>(value: &i64, to: S) -> Result<S::Ok, S::Error> {
    to.collect_str(value)
}

impl Default for Cursor {
    fn default() -> Self {
        Self {
            version: VERSION,
            newest: 0,
            oldest: None,
            changes_after_ns: 0,
            chats_digest: None,
            people_digest: None,
            files_newest: 0,
            files_oldest: None,
            videos_newest: 0,
            videos_oldest: None,
            files_bytes: 0,
        }
    }
}

impl Cursor {
    /// Whether the whole history has been sent.
    pub fn history_done(&self) -> bool {
        self.oldest.is_some_and(|oldest| oldest <= 1)
    }

    /// Anything that is not a cursor of this version is a fresh one: one more
    /// full copy, folded to the same records, and nothing lost.
    pub fn repair(raw: &Value) -> Self {
        raw.as_object().and_then(Self::read).unwrap_or_default()
    }

    fn read(raw: &Map<String, Value>) -> Option<Self> {
        if raw.get("version")?.as_f64()? != f64::from(VERSION) {
            return None;
        }
        let newest = row_id(raw.get("newest"))?;
        let oldest = match raw.get("oldest")? {
            Value::Null => None,
            value => Some(row_id(Some(value))?),
        };
        // A history position above the forward one is a file nobody wrote.
        if oldest.is_some_and(|oldest| oldest > newest + 1) {
            return None;
        }
        let (files_newest, files_oldest) = walk(raw.get("filesNewest"), raw.get("filesOldest"));
        let (videos_newest, videos_oldest) = walk(raw.get("videosNewest"), raw.get("videosOldest"));
        Some(Self {
            version: VERSION,
            newest,
            oldest,
            changes_after_ns: instant(raw.get("changesAfterNs")?.as_str()?)?,
            chats_digest: digest(raw.get("chatsDigest")),
            people_digest: digest(raw.get("peopleDigest")),
            files_newest,
            files_oldest,
            videos_newest,
            videos_oldest,
            files_bytes: row_id(raw.get("filesBytes")).unwrap_or(0),
        })
    }
}

fn row_id(value: Option<&Value>) -> Option<i64> {
    value?
        .as_i64()
        .filter(|id| (0..=MAX_SAFE_INTEGER).contains(id))
}

/// 1 to 20 digits. One past what SQLite can hold is after every date there is.
fn instant(value: &str) -> Option<i64> {
    let digits = (1..=20).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit());
    digits.then(|| value.parse().unwrap_or(i64::MAX))
}

fn digest(value: Option<&Value>) -> Option<String> {
    let text = value?.as_str()?;
    let hex = text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    hex.then(|| text.to_owned())
}

/// One walk's two positions, or a fresh walk's when they make no sense.
fn walk(newest: Option<&Value>, oldest: Option<&Value>) -> (i64, Option<i64>) {
    let Some(newest) = row_id(newest) else {
        return (0, None);
    };
    match oldest {
        None | Some(Value::Null) => (newest, None),
        value => match row_id(value) {
            Some(oldest) if oldest <= newest + 1 => (newest, Some(oldest)),
            _ => (0, None),
        },
    }
}

/// The cursor file in the app's data folder.
pub struct CursorFile {
    path: PathBuf,
}

impl CursorFile {
    pub fn in_folder(data_folder: &Path) -> Self {
        Self {
            path: data_folder.join(CURSOR_FILE),
        }
    }

    pub fn read(&self) -> Cursor {
        let raw = std::fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
        raw.as_ref().map(Cursor::repair).unwrap_or_default()
    }

    /// Whole or not at all: written beside the old one, then moved over it.
    pub fn write(&self, cursor: &Cursor) -> io::Result<()> {
        static WRITES: AtomicU64 = AtomicU64::new(0);
        if let Some(folder) = self.path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let nth = WRITES.fetch_add(1, Ordering::Relaxed);
        let temporary = self
            .path
            .with_extension(format!("json.{}.{nth}.tmp", std::process::id()));
        let written = private_file(&temporary)
            .and_then(|mut file| file.write_all(&serde_json::to_vec_pretty(cursor)?))
            .and_then(|()| std::fs::rename(&temporary, &self.path));
        if written.is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
        written
    }
}

/// A new file only this person can read.
fn private_file(path: &Path) -> io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rubbish_reads_as_fresh() {
        for raw in [
            json!("x"),
            json!(null),
            json!({}),
            json!({"version": 2, "newest": 5, "oldest": 2, "changesAfterNs": "0"}),
            json!({"version": 1, "newest": 5, "oldest": 50, "changesAfterNs": "0"}),
            json!({"version": 1, "newest": -5, "oldest": null, "changesAfterNs": "0"}),
            json!({"version": 1, "newest": 5, "oldest": null, "changesAfterNs": 0}),
            json!({"version": 1, "newest": 5, "oldest": null, "changesAfterNs": "1 OR 1"}),
        ] {
            assert_eq!(Cursor::repair(&raw), Cursor::default(), "{raw}");
        }
    }

    #[test]
    fn a_cursor_from_before_files_keeps_its_texts() {
        let cursor = Cursor::repair(&json!({
            "version": 1, "newest": 900, "oldest": 400, "changesAfterNs": "123",
            "chatsDigest": "a".repeat(64), "peopleDigest": "zz"
        }));
        assert_eq!(
            (cursor.newest, cursor.oldest, cursor.changes_after_ns),
            (900, Some(400), 123)
        );
        assert_eq!(
            (cursor.chats_digest, cursor.people_digest),
            (Some("a".repeat(64)), None)
        );
        assert_eq!((cursor.files_newest, cursor.files_oldest), (0, None));
    }

    #[test]
    fn a_bad_walk_restarts_alone() {
        let cursor = Cursor::repair(&json!({
            "version": 1, "newest": 9, "oldest": 1, "changesAfterNs": "0",
            "filesNewest": 4, "filesOldest": 40, "videosNewest": 7, "videosOldest": 3, "filesBytes": 11
        }));
        assert_eq!((cursor.files_newest, cursor.files_oldest), (0, None));
        assert_eq!(
            (
                cursor.videos_newest,
                cursor.videos_oldest,
                cursor.files_bytes
            ),
            (7, Some(3), 11)
        );
        assert!(cursor.history_done());
    }

    #[test]
    fn survives_the_disk_and_is_private() {
        let folder = tempfile::tempdir().unwrap();
        let file = CursorFile::in_folder(&folder.path().join("new"));
        assert_eq!(file.read(), Cursor::default());
        let cursor = Cursor {
            newest: 7,
            oldest: Some(3),
            changes_after_ns: i64::MAX,
            ..Cursor::default()
        };
        file.write(&cursor).unwrap();
        assert_eq!(file.read(), cursor);
        assert_eq!(
            std::fs::read_dir(folder.path().join("new"))
                .unwrap()
                .count(),
            1
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&file.path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        std::fs::write(&file.path, "{ half a fi").unwrap();
        assert_eq!(file.read(), Cursor::default());
    }
}
