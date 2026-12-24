//! The plain files: copied whole, never over one that is already there.

use std::fs;
use std::io::{self, Write};
use std::path::Path;

/// Settings, and nothing that belongs to an account.
pub const SETTINGS: &[&str] = &["settings.json"];

/// Work and positions that belong to whoever is signed in.
///
/// `outbox.json` can hold a meeting that has not reached the person's workspace
/// yet. The two cursors say how far the Messages import got; without them it
/// would start from the beginning.
pub const ACCOUNT: &[&str] = &[
    "outbox.json",
    "imessage-cursor.json",
    "messages-backup-cursor.json",
];

/// The machine runner's folder: this computer's own key and its registration.
pub const MACHINE: &str = "machine";

/// Copy one file, readable by its owner only. `Ok(false)` when there was
/// nothing to copy or the new app already has its own.
pub fn copy_file(from: &Path, to: &Path) -> io::Result<bool> {
    if to.symlink_metadata().is_ok() || !is_plain_file(from) {
        return Ok(false);
    }
    let bytes = fs::read(from)?;
    if let Some(parent) = to.parent() {
        create_private_dir(parent)?;
    }
    write_private(to, &bytes)?;
    Ok(true)
}

/// Copy a folder's plain files, one level at a time. Links are not followed,
/// and neither are the runner's `grant-…` folders: each holds a grant in plain
/// text for one run, and is meant to be gone when that run ends.
pub fn copy_dir(from: &Path, to: &Path) -> io::Result<usize> {
    let entries = match fs::read_dir(from) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error),
    };
    let mut copied = 0;
    for entry in entries {
        let entry = entry?;
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() && entry.file_name().to_string_lossy().starts_with("grant-") {
            continue;
        }
        if kind.is_dir() {
            copied += copy_dir(&entry.path(), &target)?;
        } else if kind.is_file() && copy_file(&entry.path(), &target)? {
            copied += 1;
        }
    }
    Ok(copied)
}

/// Write through a temporary file, so a power cut leaves the old file or the
/// new one and never half of either.
pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(format!(".{}.tmp", std::process::id()));
    let temporary = path.with_file_name(name);
    let _ = fs::remove_file(&temporary);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let result = options
        .open(&temporary)
        .and_then(|mut file| file.write_all(bytes).and_then(|()| file.sync_all()))
        .and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

pub fn create_private_dir(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(path)
}

fn is_plain_file(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|meta| meta.is_file())
}
