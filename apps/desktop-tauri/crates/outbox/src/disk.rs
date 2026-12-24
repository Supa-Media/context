//! `outbox.json`: replaced whole, so a crash leaves the old one or the new one.

use crate::queue::Queue;
use serde_json::Value;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub struct Read {
    pub queue: Queue,
    /// Where the file as it was is kept, when not all of it could be understood.
    pub damaged: Option<PathBuf>,
}

pub fn read(path: &Path) -> io::Result<Read> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Read {
                queue: Queue::default(),
                damaged: None,
            })
        }
        Err(e) => return Err(e),
    };
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let (queue, lost) = Queue::from_disk(&value);
    // The next write replaces this file, and what could not be read may be the only copy of what somebody said.
    let damaged = if lost {
        let aside = beside(path, &format!(".damaged-{}", crate::now_ms()));
        create(&aside)?.write_all(&bytes)?;
        Some(aside)
    } else {
        None
    };
    Ok(Read { queue, damaged })
}

pub fn write(path: &Path, queue: &Queue) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let temporary = beside(path, ".tauri.tmp");
    let _ = fs::remove_file(&temporary);
    let mut file = create(&temporary)?;
    file.write_all(&serde_json::to_vec_pretty(&queue.to_disk())?)?;
    // On the disk itself, and not in a cache a power cut empties, before the rename makes it the only copy.
    file.sync_all()?;
    drop(file);
    fs::rename(&temporary, path)?;
    #[cfg(unix)]
    if let Some(dir) = path.parent() {
        File::open(dir)?.sync_all()?;
    }
    Ok(())
}

/// Out of the way of being read again, and still there.
pub fn retire(path: &Path) -> io::Result<()> {
    fs::rename(path, beside(path, &format!(".moved-{}", crate::now_ms())))
}

fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path);
    name.push(suffix);
    name.into()
}

fn create(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}
