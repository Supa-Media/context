//! The copy on disk: one folder, replaced whole or not at all.
//!
//! A new copy is written beside the old one with its manifest last, then the
//! two swap names. A crash at any point leaves one whole copy or none.

use crate::rules::{
    is_html, origin_of_url, path_and_query, Pages, MAX_AGE_MS, MAX_FUTURE_MS, MIRROR_ORIGIN,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use url::Url;

/// Part of the folder's name: a change starts a new one. 1 was the Electron app's.
const FORMAT: u32 = 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// Path and query at the live origin.
    pub path: String,
    pub content_type: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    app_version: String,
    origin: String,
    saved_at_ms: i64,
    /// The key of the console's own document.
    pub index: String,
    pub entries: BTreeMap<String, Entry>,
}

/// A hash, so nothing from an address is ever part of a path on this disk.
pub fn key_of(path: &str) -> String {
    let digest = Sha256::digest(path.as_bytes());
    digest[..16].iter().map(|b| format!("{b:02x}")).collect()
}

impl Manifest {
    pub fn saved_at_ms(&self) -> i64 {
        self.saved_at_ms
    }

    fn usable(&self, app_version: &str, origin: &str, now_ms: i64) -> bool {
        let age = now_ms - self.saved_at_ms;
        self.app_version == app_version
            && self.origin == origin
            && (-MAX_FUTURE_MS..=MAX_AGE_MS).contains(&age)
            // The document itself, not whichever file came first: once that was a script, shown as text.
            && self.entries.get(&self.index).is_some_and(|e| is_html(&e.content_type))
            && self.entries.iter().all(|(key, entry)| *key == key_of(&entry.path))
    }

    /// The file a request names; or, for a page inside the app and never for a missing asset, the document.
    pub fn entry_for(&self, url: &Url, accept: &str) -> Option<&Entry> {
        if origin_of_url(url) != MIRROR_ORIGIN {
            return None;
        }
        if let Some(entry) = self.entries.get(&key_of(&path_and_query(url))) {
            return Some(entry);
        }
        let last = url.path().rsplit('/').next().unwrap_or("");
        let looks_like_a_file = last.rsplit_once('.').is_some_and(|(_, ext)| {
            (1..=8).contains(&ext.len()) && ext.bytes().all(|b| b.is_ascii_alphanumeric())
        });
        if looks_like_a_file || !accept.contains("text/html") {
            return None;
        }
        self.entries.get(&self.index)
    }
}

pub struct Store {
    root: PathBuf,
}

impl Store {
    pub fn new(user_data: &Path) -> Self {
        Self {
            root: user_data.join("mirror").join(format!("v{FORMAT}")),
        }
    }

    fn current(&self) -> PathBuf {
        self.root.join("current")
    }

    /// The kept copy if it may be shown. Any other is deleted: one good load makes it again.
    pub fn load(&self, app_version: &str, origin: &str, now_ms: i64) -> Option<Manifest> {
        // Stopped between the two renames of a swap: the older copy is whole.
        if !self.current().exists() {
            let _ = fs::rename(self.root.join("previous"), self.current());
        }
        let manifest = read_regular(&self.current().join("manifest.json"))
            .and_then(|bytes| serde_json::from_slice::<Manifest>(&bytes).ok())
            .filter(|manifest| manifest.usable(app_version, origin, now_ms));
        if manifest.is_none() {
            self.clear();
        }
        manifest
    }

    /// One file, or `None` if it is gone, a link, or not the size it was written at.
    pub fn read(&self, entry: &Entry) -> Option<Vec<u8>> {
        let path = self.current().join("files").join(key_of(&entry.path));
        read_regular(&path).filter(|bytes| bytes.len() as u64 == entry.bytes)
    }

    /// Whether the file is there at the size it was written at, without reading it.
    pub fn has(&self, entry: &Entry) -> bool {
        fs::symlink_metadata(self.current().join("files").join(key_of(&entry.path)))
            .is_ok_and(|file| file.is_file() && file.len() == entry.bytes)
    }

    /// Writes a new copy beside the current one. Nothing is shown from it until [`swap_in`](Self::swap_in).
    pub fn prepare(
        &self,
        app_version: &str,
        origin: &str,
        now_ms: i64,
        document: &str,
        pages: &Pages,
    ) -> io::Result<Manifest> {
        let pending = self.root.join("pending");
        remove(&pending)?;
        private_dir(&pending.join("files"))?;
        let mut entries = BTreeMap::new();
        for (path, (content_type, body)) in pages {
            let key = key_of(path);
            write_new(&pending.join("files").join(&key), body)?;
            entries.insert(
                key,
                Entry {
                    path: path.clone(),
                    content_type: content_type.clone(),
                    bytes: body.len() as u64,
                },
            );
        }
        let manifest = Manifest {
            app_version: app_version.to_owned(),
            origin: origin.to_owned(),
            saved_at_ms: now_ms,
            index: key_of(document),
            entries,
        };
        write_new(
            &pending.join("manifest.json"),
            &serde_json::to_vec(&manifest)?,
        )?;
        Ok(manifest)
    }

    /// Writes the same copy down as seen now. Its files are not touched.
    pub fn touch(&self, manifest: &Manifest, now_ms: i64) -> io::Result<Manifest> {
        let manifest = Manifest {
            saved_at_ms: now_ms,
            ..manifest.clone()
        };
        let pending = self.root.join("manifest.pending");
        let _ = fs::remove_file(&pending);
        write_new(&pending, &serde_json::to_vec(&manifest)?)?;
        fs::rename(pending, self.current().join("manifest.json"))?;
        Ok(manifest)
    }

    pub fn swap_in(&self) -> io::Result<()> {
        let previous = self.root.join("previous");
        remove(&previous)?;
        if self.current().exists() {
            fs::rename(self.current(), &previous)?;
        }
        fs::rename(self.root.join("pending"), self.current())?;
        remove(&previous)
    }

    pub fn clear(&self) {
        let _ = remove(&self.root);
    }
}

fn remove(dir: &Path) -> io::Result<()> {
    match fs::remove_dir_all(dir) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn private_dir(dir: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(bytes)
}

/// Refuses a link. Nothing here writes one, and following it would serve the page any file the app can open.
fn read_regular(path: &Path) -> Option<Vec<u8>> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let mut file: File = options.open(path).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    Some(bytes)
}
