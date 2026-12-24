//! One copy of the app per data folder.
//!
//! Two would write the same outbox. A second launch hands its link to the first
//! and ends. The door is a socket inside the data folder, which only this
//! account can open.

use std::fs::{File, OpenOptions, TryLockError};
use std::io::{Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use url::Url;

use crate::flags::Flags;
use crate::shell::Shell;
use crate::window;

const MAX_MESSAGE: u64 = 8 * 1024;

/// Holding this is being the one copy.
pub struct Only {
    _lock: Option<File>,
    door: Option<UnixListener>,
}

/// `None` when another copy has this folder. It has been told to come forward.
pub fn claim(flags: &Flags) -> Option<Only> {
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(flags.data_dir.join("instance.lock"))
        .ok();
    if let Some(file) = &lock {
        if matches!(file.try_lock(), Err(TryLockError::WouldBlock)) {
            knock(flags);
            return None;
        }
    }
    let path = door(flags);
    // Left by a copy that did not end cleanly. The lock says it is gone.
    let _ = std::fs::remove_file(&path);
    let door = UnixListener::bind(&path).ok();
    if door.is_some() {
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Some(Only { _lock: lock, door })
}

fn door(flags: &Flags) -> PathBuf {
    flags.data_dir.join("instance.sock")
}

fn knock(flags: &Flags) {
    if let Ok(mut stream) = UnixStream::connect(door(flags)) {
        let link = flags.link.as_ref().map_or("", Url::as_str);
        let _ = stream.write_all(link.as_bytes());
    }
}

impl Only {
    pub fn listen(self, shell: Arc<Shell>) {
        std::thread::spawn(move || {
            let Only { _lock, door } = self;
            for mut stream in door.iter().flat_map(UnixListener::incoming).flatten() {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut said = String::new();
                if (&mut stream)
                    .take(MAX_MESSAGE)
                    .read_to_string(&mut said)
                    .is_err()
                {
                    continue;
                }
                let held = shell.clone();
                let _ = shell
                    .app
                    .run_on_main_thread(move || match Url::parse(&said) {
                        Ok(link) => window::open_link(&held, &link),
                        Err(_) => window::show(&held),
                    });
            }
            // No door, but the lock is still this copy's to hold.
            loop {
                std::thread::park();
            }
        });
    }
}
