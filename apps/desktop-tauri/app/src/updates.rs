//! Updating the app, from the menu, the menu bar and at quit.
//!
//! `context-update` finds, checks and swaps. This gives it a clock and a
//! recording to wait for, and turns its answers into dialogs.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use context_update::feed::{Arch, RELEASES};
use context_update::fetch::Curl;
use context_update::updater::Config;
use context_update::{Found, Installer, State, Updater};
use semver::Version;
use tauri::AppHandle;

use crate::dialogs::{self, Words};
use crate::flags::Flags;
use crate::shell::Shell;
use crate::tray;

const TICK: Duration = Duration::from_secs(60);

const RESTART: Words = Words {
    title: "Update ready",
    detail: "Restart Context to install it. Any meeting in progress is never interrupted.",
};
const RECORDING: Words = Words {
    title: "Context is recording a meeting",
    detail:
        "The update is downloaded and will install when the recording has ended and you restart.",
};

pub trait UpdateService: Send + Sync + 'static {
    /// Begin looking in the background.
    fn start(&self, shell: &Arc<Shell>);
    /// "Check for Updates…". The service says what it found.
    fn check(&self, shell: &Arc<Shell>);
    /// A new version is downloaded, so the menu bar offers a restart.
    fn ready(&self) -> bool;
    /// "Restart to update".
    fn install(&self, shell: &Arc<Shell>);
    /// The process is ending and the recording is closed.
    fn leaving(&self);
}

pub struct Updates {
    updater: Arc<Updater>,
    reopen: AtomicBool,
}

impl Updates {
    pub fn new(app: &AppHandle, flags: &Flags) -> Self {
        let held = app.clone();
        let current = app.package_info().version.clone();
        Self {
            updater: Arc::new(Updater::new(
                Config {
                    current,
                    system: system(),
                    arch: Arch::current(),
                    releases: RELEASES.to_owned(),
                    folder: folder(flags),
                },
                Box::new(Curl),
                installer(flags),
                Box::new(move || Shell::of(&held).is_some_and(|shell| shell.recording())),
                SystemTime::now(),
            )),
            reopen: AtomicBool::new(false),
        }
    }
}

fn folder(flags: &Flags) -> PathBuf {
    flags.data_dir.join("update")
}

/// `None` for every copy that must not replace itself: a test run, a preview,
/// one nobody signed, and Linux.
#[cfg(target_os = "macos")]
fn installer(flags: &Flags) -> Option<Box<dyn Installer>> {
    if flags.preview() || flags.fake || flags.custom_data_dir {
        return None;
    }
    let mac = context_update::updater::Mac::running()?;
    Some(Box::new(mac))
}

#[cfg(not(target_os = "macos"))]
fn installer(_flags: &Flags) -> Option<Box<dyn Installer>> {
    None
}

/// An unreadable version is the oldest, which no release with a floor is for.
fn system() -> Version {
    #[cfg(target_os = "macos")]
    if let Some(version) = context_update::bundle::system_version() {
        return version;
    }
    Version::new(0, 0, 0)
}

impl UpdateService for Updates {
    fn start(&self, shell: &Arc<Shell>) {
        let updater = self.updater.clone();
        let shell = shell.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(TICK);
            if !shell.recording() {
                updater.meeting_ended();
            }
            if let Some(Found::Failed(why)) = updater.tick(SystemTime::now()) {
                eprintln!("[desktop] update: {why}");
            }
            // Does nothing unless "Restart to update" has to appear.
            tray::refresh(&shell);
        });
    }

    fn check(&self, shell: &Arc<Shell>) {
        let updater = self.updater.clone();
        let shell = shell.clone();
        tauri::async_runtime::spawn(async move {
            let looking = updater.clone();
            let found = tokio::task::spawn_blocking(move || looking.check(SystemTime::now())).await;
            tray::refresh(&shell);
            let Ok(found) = found else { return };
            match words(&found) {
                Some(words) => dialogs::tell(&shell, words),
                None => {
                    if dialogs::ask(&shell, RESTART, "Restart Now", "Later").await {
                        shell.updates.install(&shell);
                    }
                }
            }
        });
    }

    fn ready(&self) -> bool {
        self.updater.state() == State::Ready
    }

    /// The swap itself happens in [`Self::leaving`], once nothing is running.
    fn install(&self, shell: &Arc<Shell>) {
        if shell.recording() || !self.ready() {
            dialogs::tell(shell, RECORDING);
            return;
        }
        self.reopen.store(true, Ordering::SeqCst);
        shell.quit();
    }

    fn leaving(&self) {
        match self.updater.install() {
            Ok(_) => {}
            Err(why) => eprintln!("[desktop] update: not installed: {}", why.kind()),
        }
        // Even when the swap failed: the person asked for a restart.
        #[cfg(target_os = "macos")]
        if self.reopen.load(Ordering::SeqCst) {
            if let Some(mac) = context_update::updater::Mac::running() {
                let _ = mac.reopen_after_exit();
            }
        }
    }
}

/// `None` when there is something to install, which is a question.
fn words(found: &Found) -> Option<Words> {
    Some(match found {
        Found::Downloaded {
            waiting_for_meeting: false,
            ..
        } => return None,
        Found::Downloaded { .. } => RECORDING,
        Found::NotSigned => Words {
            title: "This copy of Context does not update itself",
            detail: "Download the newest version from context.lc.",
        },
        Found::AlreadyChecking => Words {
            title: "Context is already checking for updates",
            detail: "The current check will finish in the background.",
        },
        Found::UpToDate => Words {
            title: "Context is up to date",
            detail: "No newer version is available right now.",
        },
        Found::Failed(_) => Words {
            title: "Context could not check for updates",
            detail: "Try again in a bit.",
        },
    })
}
