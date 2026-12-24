//! Where the Electron app kept its things, and whether it is still open.

use std::path::{Path, PathBuf};

/// What the old app called itself. Electron names both the data folder and the
/// keychain entry after `package.json`'s `name`, the scoped one, and not after
/// the product. Release v0.1.79 was run on a Mac and on Linux to check
/// (`packaging/old-release.sh`). The second is the name our notes used to give,
/// looked for only when the first is not there.
const NAMES: [&str; 2] = ["@context/desktop", "Context"];

/// `persist:console`, the console window's own profile.
const CONSOLE_PROFILE: [&str; 3] = ["Partitions", "console", "Local Storage"];

#[derive(Debug, Clone)]
pub struct OldApp {
    dir: PathBuf,
    name: &'static str,
}

impl OldApp {
    /// The old app's folder on this computer, or `None` when it was never here.
    pub fn find() -> Option<Self> {
        Self::find_in(&config_root()?)
    }

    /// The same, looking in a folder other than this person's own.
    pub fn find_in(root: &Path) -> Option<Self> {
        NAMES.into_iter().find_map(|name| {
            let dir = root.join(name);
            // `Context` is an ordinary word, so a folder has to look like ours.
            let used = [
                "settings.json",
                "outbox.json",
                "connection.enc",
                "Partitions/console",
            ];
            used.iter()
                .any(|file| dir.join(file).exists())
                .then_some(Self { dir, name })
        })
    }

    /// The name in front of `Safe Storage` in the keychain.
    pub fn name(&self) -> &'static str {
        self.name
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn local_storage(&self) -> PathBuf {
        let mut path = self.dir.clone();
        path.extend(CONSOLE_PROFILE);
        path.join("leveldb")
    }

    /// Whether the old app is open now.
    ///
    /// Two apps on one grant sign each other out, because a refresh token is
    /// spent by whichever uses it first. Chromium holds a lock on the profile's
    /// database for as long as the window's storage is in use.
    #[cfg(unix)]
    pub fn is_running(&self) -> bool {
        use std::os::fd::AsRawFd;
        let Ok(file) = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(self.local_storage().join("LOCK"))
        else {
            return false;
        };
        // SAFETY: `flock` is plain data, zero is a valid value for every field,
        // and the descriptor outlives the call.
        unsafe {
            let mut probe: libc::flock = std::mem::zeroed();
            probe.l_type = libc::F_WRLCK as _;
            probe.l_whence = libc::SEEK_SET as _;
            libc::fcntl(file.as_raw_fd(), libc::F_GETLK, &mut probe) == 0
                && probe.l_type != libc::F_UNLCK as libc::c_short
        }
    }

    #[cfg(not(unix))]
    pub fn is_running(&self) -> bool {
        false
    }
}

#[cfg(target_os = "macos")]
fn config_root() -> Option<PathBuf> {
    Some(home()?.join("Library").join("Application Support"))
}

#[cfg(not(target_os = "macos"))]
fn config_root() -> Option<PathBuf> {
    match std::env::var_os("XDG_CONFIG_HOME") {
        Some(path) if !path.is_empty() => Some(PathBuf::from(path)),
        _ => Some(home()?.join(".config")),
    }
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
}
