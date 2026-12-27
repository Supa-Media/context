//! The database files themselves: private to this account, and what happens to a damaged one.

use crate::error::Result;
use rusqlite::Connection;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Made 0700, so the database and its `-wal` file are out of other accounts' reach whatever their own modes are.
pub fn private_dir(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Opened after creating the file 0600: SQLite gives `-wal` and `-shm` the database's own mode.
pub fn connect(path: &Path) -> Result<Connection> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        fs::OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    // Deleted text is overwritten, not left in free pages: signing out means the notes are gone.
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;")?;
    Ok(db)
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path.as_os_str());
    name.push(suffix);
    PathBuf::from(name)
}

const PARTS: [&str; 3] = ["", "-wal", "-shm"];

pub fn delete(path: &Path) {
    for part in PARTS {
        let _ = fs::remove_file(with_suffix(path, part));
    }
}

/// Renames a database and its log, so whatever it held is still on the disk. Answers where it went.
pub fn set_aside(path: &Path) -> Result<PathBuf> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let aside = with_suffix(path, &format!(".damaged-{stamp}"));
    for part in PARTS {
        let from = with_suffix(path, part);
        if from.exists() {
            fs::rename(from, with_suffix(&aside, part))?;
        }
    }
    Ok(aside)
}
