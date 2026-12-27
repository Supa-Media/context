//! Reading one origin's `localStorage` out of a Chromium profile.
//!
//! It is a LevelDB folder. Each row's key is `_<origin>\0<key>`, and both the
//! key and the value start with a byte naming their encoding. The folder is
//! read into memory and opened there: opening a LevelDB writes to it, the old
//! profile must stay as it was, and a copy on disk would be a second copy of a
//! sign-in.

use rusty_leveldb::{env::Env, LdbIterator, MemEnv, Options, DB};
use std::fs;
use std::io::{self, Write};
use std::path::Path;

/// Chromium caps an origin at about 10 MB; a folder far past that is not one.
const MAX_BYTES: u64 = 256 * 1024 * 1024;

/// Every key and value `origin` holds, in key order. An absent folder is empty.
pub fn read(folder: &Path, origin: &str) -> io::Result<Vec<(String, String)>> {
    let env = MemEnv::new();
    let root = Path::new("ls");
    let mut total = 0;
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        if !entry.file_type()?.is_file()
            || name == "LOCK"
            || name.to_string_lossy().starts_with("LOG")
        {
            continue;
        }
        total += entry.metadata()?.len();
        if total > MAX_BYTES {
            return Err(io::Error::other(
                "the old window's storage is too large to be real",
            ));
        }
        let mut file = env.open_writable_file(&root.join(&name)).map_err(other)?;
        file.write_all(&fs::read(entry.path())?)?;
        file.flush()?;
    }
    if total == 0 {
        return Ok(Vec::new());
    }

    let options = Options {
        env: std::rc::Rc::new(Box::new(env)),
        create_if_missing: false,
        ..Options::default()
    };
    let mut db = DB::open(root, options).map_err(other)?;

    let mut prefix = vec![b'_'];
    prefix.extend_from_slice(origin.as_bytes());
    prefix.push(0);

    let mut rows = Vec::new();
    let mut cursor = db.new_iter().map_err(other)?;
    cursor.seek(&prefix);
    while cursor.valid() {
        let Some((key, value)) = cursor.current() else {
            break;
        };
        let Some(key) = key.strip_prefix(prefix.as_slice()) else {
            break;
        };
        if let (Some(key), Some(value)) = (decode(key), decode(&value)) {
            rows.push((key, value));
        }
        if !cursor.advance() {
            break;
        }
    }
    Ok(rows)
}

/// `0` is UTF-16, little-endian; `1` is Latin-1.
fn decode(stored: &[u8]) -> Option<String> {
    match stored.split_first()? {
        (0, text) if text.len() % 2 == 0 => {
            let units: Vec<u16> = text
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&pair| u16::from_le_bytes(pair))
                .collect();
            String::from_utf16(&units).ok()
        }
        (1, text) => Some(text.iter().map(|&byte| char::from(byte)).collect()),
        _ => None,
    }
}

fn other(error: impl std::fmt::Display) -> io::Error {
    io::Error::other(error.to_string())
}
