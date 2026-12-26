//! One copy of the app per data folder.
//!
//! Two would write the same outbox. A second launch hands its link to the first
//! and ends. The door is a socket inside the data folder, which only this
//! account can open. On Windows it is a named pipe, which only this account can
//! write to.

use std::fs::{File, OpenOptions, TryLockError};
use std::sync::Arc;
use std::time::Duration;

use url::Url;

use crate::flags::Flags;
use crate::shell::Shell;
use crate::window;

const MAX_MESSAGE: u64 = 8 * 1024;
const PATIENCE: Duration = Duration::from_secs(2);

/// Holding this is being the one copy.
pub struct Only {
    _lock: Option<File>,
    door: Option<door::Door>,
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
    Some(Only {
        _lock: lock,
        door: door::open(&flags.data_dir),
    })
}

fn knock(flags: &Flags) {
    let link = flags.link.as_ref().map_or("", Url::as_str);
    door::knock(&flags.data_dir, link);
}

impl Only {
    pub fn listen(self, shell: Arc<Shell>) {
        std::thread::spawn(move || {
            let Only { _lock, door } = self;
            if let Some(door) = door {
                door.each(|said| {
                    let held = shell.clone();
                    let _ = shell
                        .app
                        .run_on_main_thread(move || match Url::parse(&said) {
                            Ok(link) => window::open_link(&held, &link),
                            Err(_) => window::show(&held),
                        });
                });
            }
            // No door, but the lock is still this copy's to hold.
            loop {
                std::thread::park();
            }
        });
    }
}

#[cfg(unix)]
mod door {
    use std::io::{Read, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::Path;

    use super::{MAX_MESSAGE, PATIENCE};

    const NAME: &str = "instance.sock";

    pub struct Door(UnixListener);

    pub fn open(data_dir: &Path) -> Option<Door> {
        let path = data_dir.join(NAME);
        // Left by a copy that did not end cleanly. The lock says it is gone.
        let _ = std::fs::remove_file(&path);
        let door = UnixListener::bind(&path).ok()?;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        Some(Door(door))
    }

    pub fn knock(data_dir: &Path, link: &str) {
        if let Ok(mut stream) = UnixStream::connect(data_dir.join(NAME)) {
            let _ = stream.write_all(link.as_bytes());
        }
    }

    impl Door {
        pub fn each(self, mut heard: impl FnMut(String)) {
            for mut stream in self.0.incoming().flatten() {
                let _ = stream.set_read_timeout(Some(PATIENCE));
                let mut said = String::new();
                if (&mut stream)
                    .take(MAX_MESSAGE)
                    .read_to_string(&mut said)
                    .is_ok()
                {
                    heard(said);
                }
            }
        }
    }
}

#[cfg(windows)]
mod door {
    use std::io::Write;
    use std::path::Path;

    use sha2::{Digest, Sha256};
    use tokio::io::AsyncReadExt;
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use tokio::runtime::{Builder, Runtime};

    use super::{MAX_MESSAGE, PATIENCE};

    pub struct Door {
        runtime: Runtime,
        name: String,
        first: NamedPipeServer,
    }

    /// Pipes share one namespace, so the name says which data folder it is for.
    fn name(data_dir: &Path) -> String {
        let folder = Sha256::digest(data_dir.to_string_lossy().as_bytes());
        let folder: String = folder[..8].iter().map(|b| format!("{b:02x}")).collect();
        format!(r"\\.\pipe\context-desktop-{folder}")
    }

    /// Windows lets only this account, administrators and the system write to a
    /// pipe made with no security of its own, and `tokio` refuses other computers.
    fn server(name: &str, first: bool) -> std::io::Result<NamedPipeServer> {
        ServerOptions::new()
            .access_outbound(false)
            .first_pipe_instance(first)
            .create(name)
    }

    pub fn open(data_dir: &Path) -> Option<Door> {
        let runtime = Builder::new_current_thread().enable_all().build().ok()?;
        let name = name(data_dir);
        // Refused when somebody else already made a pipe by this name.
        let first = {
            let _inside = runtime.enter();
            server(&name, true).ok()?
        };
        Some(Door {
            runtime,
            name,
            first,
        })
    }

    pub fn knock(data_dir: &Path, link: &str) {
        let door = std::fs::OpenOptions::new().write(true).open(name(data_dir));
        if let Ok(mut door) = door {
            let _ = door.write_all(link.as_bytes());
        }
    }

    impl Door {
        pub fn each(self, mut heard: impl FnMut(String)) {
            let Door {
                runtime,
                name,
                first,
            } = self;
            runtime.block_on(async {
                let mut pipe = first;
                while pipe.connect().await.is_ok() {
                    // The next caller needs a pipe waiting before this one is read.
                    let Ok(next) = server(&name, false) else {
                        return;
                    };
                    let mut caller = std::mem::replace(&mut pipe, next).take(MAX_MESSAGE);
                    let mut said = Vec::new();
                    // A caller that hangs up ends the read with an error, after its words.
                    let read = tokio::time::timeout(PATIENCE, caller.read_to_end(&mut said)).await;
                    if read.is_ok() {
                        if let Ok(said) = String::from_utf8(said) {
                            heard(said);
                        }
                    }
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_copy_is_heard_and_so_is_a_third() {
        let folder = tempfile::tempdir().unwrap();
        let door = door::open(folder.path()).unwrap();
        let (tell, told) = std::sync::mpsc::channel();
        std::thread::spawn(move || door.each(|said| tell.send(said).unwrap()));
        for link in ["context://open/a", ""] {
            door::knock(folder.path(), link);
            assert_eq!(told.recv_timeout(Duration::from_secs(5)).unwrap(), link);
        }
    }
}
