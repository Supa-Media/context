//! One update, from "is there one" to "it is in place".
//!
//! The app calls [`Updater::tick`] about once a minute on a background thread,
//! [`Updater::meeting_ended`] when a recording is finished and written, and
//! [`Updater::install`] both when the person asks for it and when the app is
//! quitting. Everything here blocks, so none of it belongs on the main thread
//! except `install` at quit, which only renames folders.

use crate::feed::{self, Arch, Release};
use crate::fetch::Fetch;
use crate::policy::{self, Event, State};
use semver::Version;
use sha2::{Digest, Sha512};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

/// What a check found, for the "Check for Updates…" dialog.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Found {
    /// This build is not signed, so it cannot tell a real update from another.
    NotSigned,
    AlreadyChecking,
    UpToDate,
    Downloaded {
        version: Version,
        waiting_for_meeting: bool,
    },
    /// In words safe to log: no address and no server text.
    Failed(String),
}

/// Unpacking, verifying and swapping. [`Mac`] is the real one.
pub trait Installer: Send + Sync {
    /// Unpack `zip` inside `folder` and return the app, having checked that it
    /// is ours and is `version`.
    fn prepare(&self, zip: &Path, folder: &Path, version: &Version) -> io::Result<PathBuf>;
    /// Check the prepared app again and put it in place of the running one.
    fn replace(&self, prepared: &Path, version: &Version) -> io::Result<()>;
}

pub struct Config {
    pub current: Version,
    pub system: Version,
    pub arch: Arch,
    /// [`feed::RELEASES`], except in a test.
    pub releases: String,
    /// The app's own folder for downloads. Emptied at every start.
    pub folder: PathBuf,
}

struct Ready {
    app: PathBuf,
    version: Version,
}

#[derive(Default)]
struct Inner {
    state: State,
    last_check: Option<SystemTime>,
    ready: Option<Ready>,
}

pub struct Updater {
    config: Config,
    fetch: Box<dyn Fetch>,
    /// `None` on a build that cannot verify an update, which never looks.
    installer: Option<Box<dyn Installer>>,
    recording: Box<dyn Fn() -> bool + Send + Sync>,
    launched: SystemTime,
    inner: Mutex<Inner>,
}

impl Updater {
    pub fn new(
        config: Config,
        fetch: Box<dyn Fetch>,
        installer: Option<Box<dyn Installer>>,
        recording: Box<dyn Fn() -> bool + Send + Sync>,
        now: SystemTime,
    ) -> Self {
        Self {
            config,
            fetch,
            installer,
            recording,
            launched: now,
            inner: Mutex::default(),
        }
    }

    pub fn state(&self) -> State {
        self.lock().state
    }

    /// Check if it is time to. `None` when it is not.
    pub fn tick(&self, now: SystemTime) -> Option<Found> {
        self.installer.as_ref()?;
        let due = {
            let inner = self.lock();
            inner.state == State::Idle
                && policy::should_check(
                    since(self.launched, now),
                    inner.last_check.map(|last| since(last, now)),
                )
        };
        due.then(|| self.check(now))
    }

    /// Check now, whatever the schedule says.
    pub fn check(&self, now: SystemTime) -> Found {
        let Some(installer) = &self.installer else {
            return Found::NotSigned;
        };
        {
            let mut inner = self.lock();
            match inner.state {
                State::Idle => {}
                State::Checking | State::Downloading => return Found::AlreadyChecking,
                State::WaitingForMeeting | State::Ready => {
                    if let Some(ready) = &inner.ready {
                        return Found::Downloaded {
                            version: ready.version.clone(),
                            waiting_for_meeting: (self.recording)(),
                        };
                    }
                }
            }
            inner.last_check = Some(now);
            inner.state = policy::next(inner.state, Event::CheckStarted);
        }
        match self.look(installer.as_ref()) {
            Ok(None) => {
                self.step(Event::NothingNew);
                Found::UpToDate
            }
            Ok(Some(ready)) => {
                let version = ready.version.clone();
                let mut inner = self.lock();
                let recording = (self.recording)();
                inner.ready = Some(ready);
                inner.state = policy::next(inner.state, Event::Downloaded { recording });
                Found::Downloaded {
                    version,
                    waiting_for_meeting: recording,
                }
            }
            Err(reason) => {
                self.step(Event::Failed);
                Found::Failed(reason)
            }
        }
    }

    pub fn meeting_ended(&self) {
        self.step(Event::MeetingEnded);
    }

    /// Put a downloaded update in place. `Ok(false)` when there is none, or a
    /// meeting is recording. The running copy carries on until it quits.
    pub fn install(&self) -> io::Result<bool> {
        let Some(installer) = &self.installer else {
            return Ok(false);
        };
        let mut inner = self.lock();
        if !policy::may_install(inner.state, (self.recording)()) {
            return Ok(false);
        }
        let Some(ready) = inner.ready.take() else {
            return Ok(false);
        };
        // Whatever happens, this copy is used up; a failure is looked for again.
        inner.state = State::Idle;
        installer.replace(&ready.app, &ready.version)?;
        Ok(true)
    }

    fn look(&self, installer: &dyn Installer) -> Result<Option<Ready>, String> {
        let folder = &self.config.folder;
        let _ = fs::remove_dir_all(folder);
        fs::create_dir_all(folder)
            .map_err(|error| format!("no room to download: {}", error.kind()))?;

        let feed_file = folder.join(feed::FEED_NAME);
        let feed_url = format!(
            "{}/latest/download/{}",
            self.config.releases,
            feed::FEED_NAME
        );
        self.fetch
            .fetch(&feed_url, &feed_file, feed::MAX_FEED_BYTES)
            .map_err(|error| format!("the release list did not arrive: {error}"))?;
        let text = fs::read_to_string(&feed_file).map_err(|_| "the release list is not text")?;
        let release = feed::parse(&text, self.config.arch)
            .map_err(|reason| format!("the release list: {reason}"))?;
        if !release.is_for(&self.config.current, &self.config.system) {
            return Ok(None);
        }
        self.step(Event::Available);

        let zip = folder.join("update.zip");
        self.fetch
            .fetch(&release.url(&self.config.releases), &zip, release.size)
            .map_err(|error| format!("the download failed: {error}"))?;
        check_bytes(&zip, &release)?;
        let app = installer
            .prepare(&zip, folder, &release.version)
            .map_err(|error| format!("the download was refused: {error}"))?;
        let _ = fs::remove_file(&zip);
        Ok(Some(Ready {
            app,
            version: release.version,
        }))
    }

    fn step(&self, event: Event) {
        let mut inner = self.lock();
        inner.state = policy::next(inner.state, event);
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn check_bytes(zip: &Path, release: &Release) -> Result<(), String> {
    let mut hash = Sha512::new();
    let read = File::open(zip)
        .and_then(|mut file| io::copy(&mut file, &mut hash))
        .map_err(|error| format!("the download could not be read: {}", error.kind()))?;
    if read == release.size && hash.finalize()[..] == release.sha512 {
        Ok(())
    } else {
        Err("the download is not the file the release named".into())
    }
}

/// A clock set backwards counts as no time passed.
fn since(then: SystemTime, now: SystemTime) -> Duration {
    now.duration_since(then).unwrap_or_default()
}

/// The running app on a Mac.
#[cfg(target_os = "macos")]
pub struct Mac {
    app: PathBuf,
    requirement: String,
}

#[cfg(target_os = "macos")]
impl Mac {
    /// `None` unless this is an installed app signed by our Apple team.
    pub fn running() -> Option<Self> {
        let app = crate::bundle::containing(&std::env::current_exe().ok()?)?;
        let requirement = crate::bundle::own_requirement(&app)?;
        Some(Self { app, requirement })
    }

    /// For tests, which cannot sign with an Apple certificate.
    pub fn at(app: PathBuf, requirement: String) -> Self {
        Self { app, requirement }
    }

    pub fn reopen_after_exit(&self) -> io::Result<()> {
        crate::bundle::reopen_after_exit(&self.app)
    }
}

#[cfg(target_os = "macos")]
impl Installer for Mac {
    fn prepare(&self, zip: &Path, folder: &Path, version: &Version) -> io::Result<PathBuf> {
        let app = crate::bundle::unpack(zip, &folder.join("unpacked"))?;
        crate::bundle::verify(&app, &self.requirement, &version.to_string())?;
        Ok(app)
    }

    fn replace(&self, prepared: &Path, version: &Version) -> io::Result<()> {
        crate::bundle::verify(prepared, &self.requirement, &version.to_string())?;
        crate::bundle::swap(prepared, &self.app)
    }
}
