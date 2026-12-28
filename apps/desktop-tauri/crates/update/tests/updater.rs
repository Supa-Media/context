//! The rules, offline: a fake release server and a fake installer.

use base64::Engine;
use context_update::feed::{self, Arch};
use context_update::fetch::{Curl, Fetch};
use context_update::policy::{self, Event, State};
use context_update::updater::Config;
use context_update::{Found, Installer, Updater};
use semver::Version;
use sha2::{Digest, Sha512};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

const SITE: &str = "https://releases.example.test";
const ZIP: &[u8] = b"a zip";

/// The file v0.1.79 was released with, digests and all.
const PUBLISHED: &str = include_str!("latest-mac-0.1.79.yml");

#[derive(Clone, Default)]
struct Server {
    files: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    asked: Arc<Mutex<Vec<String>>>,
}

impl Server {
    fn with_release(version: &str) -> Self {
        let server = Self::default();
        server.put(
            "latest/download/latest-mac.yml",
            feed_for(version, ZIP).into_bytes(),
        );
        server.put(
            &format!("download/v{version}/Context-{version}-arm64-mac.zip"),
            ZIP.to_vec(),
        );
        server
    }
    fn put(&self, path: &str, bytes: Vec<u8>) {
        self.files
            .lock()
            .unwrap()
            .insert(format!("{SITE}/{path}"), bytes);
    }
    fn count(&self) -> usize {
        self.asked.lock().unwrap().len()
    }
}

impl Fetch for Server {
    fn fetch(&self, url: &str, into: &Path, limit: u64) -> io::Result<()> {
        self.asked.lock().unwrap().push(url.to_owned());
        match self.files.lock().unwrap().get(url) {
            Some(bytes) if bytes.len() as u64 <= limit => fs::write(into, bytes),
            _ => Err(io::Error::other("no")),
        }
    }
}

#[derive(Clone, Default)]
struct FakeMac {
    installed: Arc<Mutex<Vec<String>>>,
    not_ours: Arc<AtomicBool>,
    checks: Arc<AtomicUsize>,
}

impl Installer for FakeMac {
    fn prepare(&self, zip: &Path, folder: &Path, _: &Version) -> io::Result<PathBuf> {
        self.checks.fetch_add(1, SeqCst);
        if self.not_ours.load(SeqCst) {
            return Err(io::Error::other("codesign refused it"));
        }
        assert_eq!(fs::read(zip)?, ZIP);
        Ok(folder.join("Context.app"))
    }
    fn replace(&self, _: &Path, version: &Version) -> io::Result<()> {
        self.installed.lock().unwrap().push(version.to_string());
        Ok(())
    }
}

struct Rig {
    updater: Updater,
    server: Server,
    mac: FakeMac,
    recording: Arc<AtomicBool>,
    start: SystemTime,
    _folder: tempfile::TempDir,
}

fn rig(server: Server) -> Rig {
    let folder = tempfile::tempdir().unwrap();
    let mac = FakeMac::default();
    let recording = Arc::new(AtomicBool::new(false));
    let start = SystemTime::now();
    let live = recording.clone();
    let updater = Updater::new(
        Config {
            current: Version::new(0, 2, 5),
            system: Version::new(24, 0, 0),
            arch: Arch::Arm64,
            releases: SITE.into(),
            folder: folder.path().join("update"),
        },
        Box::new(server.clone()),
        Some(Box::new(mac.clone())),
        Box::new(move || live.load(SeqCst)),
        start,
    );
    Rig {
        updater,
        server,
        mac,
        recording,
        start,
        _folder: folder,
    }
}

fn digest(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(Sha512::digest(bytes))
}

fn feed_for(version: &str, zip: &[u8]) -> String {
    format!(
        "version: {version}\nfiles:\n  - url: Context-{version}-mac.zip\n    sha512: {other}\n    size: 9\n  - url: Context-{version}-arm64-mac.zip\n    sha512: {sum}\n    size: {size}\npath: Context-{version}-mac.zip\nsha512: {other}\nminimumSystemVersion: 21.0.0\n",
        other = digest(b"the other one"),
        sum = digest(zip),
        size = zip.len(),
    )
}

#[test]
fn reads_the_file_a_real_release_was_made_with() {
    let arm = feed::parse(PUBLISHED, Arch::Arm64).unwrap();
    assert_eq!(
        (
            arm.version.to_string().as_str(),
            arm.file.as_str(),
            arm.size
        ),
        ("0.1.79", "Context-0.1.79-arm64-mac.zip", 131_949_142)
    );
    assert_eq!(arm.minimum_system, Some(Version::new(21, 0, 0)));
    assert_eq!(arm.url(feed::RELEASES), "https://github.com/Supa-Media/context/releases/download/v0.1.79/Context-0.1.79-arm64-mac.zip");
    assert_eq!(
        feed::parse(PUBLISHED, Arch::X64).unwrap().file,
        "Context-0.1.79-mac.zip"
    );
}

#[test]
fn a_feed_cannot_name_a_file_somewhere_else() {
    for name in [
        "../arm64.zip",
        "a/arm64.zip",
        "https://evil.example/arm64.zip",
        ".arm64.zip",
        "arm64%2f.zip",
        "arm64 .zip",
    ] {
        let text = feed_for("9.0.0", ZIP).replace("Context-9.0.0-arm64-mac.zip", name);
        assert!(feed::parse(&text, Arch::Arm64).is_err(), "{name}");
    }
}

#[test]
fn a_malformed_feed_is_refused() {
    let good = feed_for("9.0.0", ZIP);
    for (from, to) in [
        ("version: 9.0.0", "version: newest"),
        ("size: 5", "size: 0"),
        ("size: 5", "size: 99999999999999"),
        (&digest(ZIP) as &str, "c2hvcnQ="),
        ("21.0.0", "monterey"),
        ("files:", "other:"),
    ] {
        assert!(good.contains(from));
        assert!(
            feed::parse(&good.replace(from, to), Arch::Arm64).is_err(),
            "{to}"
        );
    }
    assert!(feed::parse("", Arch::Arm64).is_err());
    assert!(feed::parse("<html>sign in to the hotel wifi</html>", Arch::Arm64).is_err());
}

#[test]
fn a_newer_release_is_downloaded_then_installed_when_asked() {
    let rig = rig(Server::with_release("0.2.6"));
    assert_eq!(
        rig.updater.check(rig.start),
        Found::Downloaded {
            version: Version::new(0, 2, 6),
            waiting_for_meeting: false
        }
    );
    assert!(
        rig.mac.installed.lock().unwrap().is_empty(),
        "downloading is not installing"
    );
    assert!(rig.updater.install().unwrap());
    assert_eq!(*rig.mac.installed.lock().unwrap(), ["0.2.6"]);
    assert!(!rig.updater.install().unwrap(), "once");
}

#[test]
fn the_same_or_an_older_release_is_not_an_update() {
    for version in ["0.2.5", "0.2.4", "0.1.79", "0.2.6-beta.1"] {
        let rig = rig(Server::with_release(version));
        let expected = if version == "0.2.6-beta.1" {
            State::Ready
        } else {
            State::Idle
        };
        let _ = rig.updater.check(rig.start);
        assert_eq!(rig.updater.state(), expected, "{version}");
    }
}

#[test]
fn a_mac_too_old_for_the_release_is_left_alone() {
    let server = Server::with_release("0.2.6");
    server.put(
        "latest/download/latest-mac.yml",
        feed_for("0.2.6", ZIP)
            .replace("21.0.0", "25.0.0")
            .into_bytes(),
    );
    let rig = rig(server);
    assert_eq!(rig.updater.check(rig.start), Found::UpToDate);
}

#[test]
fn a_swapped_download_is_refused_before_it_is_opened() {
    for bytes in [
        b"a zap".to_vec(),
        b"a z".to_vec(),
        b"a zip and more".to_vec(),
    ] {
        let server = Server::with_release("0.2.6");
        server.put("download/v0.2.6/Context-0.2.6-arm64-mac.zip", bytes);
        let rig = rig(server);
        assert!(matches!(rig.updater.check(rig.start), Found::Failed(_)));
        assert_eq!(rig.mac.checks.load(SeqCst), 0);
        assert!(!rig.updater.install().unwrap());
    }
}

#[test]
fn an_app_somebody_else_signed_is_never_installed() {
    let rig = rig(Server::with_release("0.2.6"));
    rig.mac.not_ours.store(true, SeqCst);
    assert!(matches!(rig.updater.check(rig.start), Found::Failed(_)));
    assert!(!rig.updater.install().unwrap());
    assert!(rig.mac.installed.lock().unwrap().is_empty());
}

#[test]
fn a_meeting_is_never_interrupted() {
    let rig = rig(Server::with_release("0.2.6"));
    rig.recording.store(true, SeqCst);
    assert_eq!(
        rig.updater.check(rig.start),
        Found::Downloaded {
            version: Version::new(0, 2, 6),
            waiting_for_meeting: true
        }
    );
    assert!(!rig.updater.install().unwrap());
    rig.recording.store(false, SeqCst);
    assert!(
        !rig.updater.install().unwrap(),
        "not until the meeting is written up"
    );
    rig.updater.meeting_ended();
    // A second meeting starts between "ready" and the click.
    rig.recording.store(true, SeqCst);
    assert!(!rig.updater.install().unwrap());
    rig.recording.store(false, SeqCst);
    assert!(rig.updater.install().unwrap());
}

#[test]
fn an_unsigned_build_never_goes_to_the_network() {
    let server = Server::with_release("0.2.6");
    let folder = tempfile::tempdir().unwrap();
    let start = SystemTime::now();
    let updater = Updater::new(
        Config {
            current: Version::new(0, 2, 5),
            system: Version::new(24, 0, 0),
            arch: Arch::Arm64,
            releases: SITE.into(),
            folder: folder.path().join("update"),
        },
        Box::new(server.clone()),
        None,
        Box::new(|| false),
        start,
    );
    assert_eq!(updater.check(start), Found::NotSigned);
    assert_eq!(updater.tick(start + Duration::from_secs(9_999_999)), None);
    assert_eq!(server.count(), 0);
}

#[test]
fn checks_a_minute_after_launch_and_every_six_hours() {
    let rig = rig(Server::with_release("0.2.5"));
    let at = |seconds| rig.start + Duration::from_secs(seconds);
    assert_eq!(rig.updater.tick(at(59)), None);
    assert_eq!(rig.updater.tick(at(60)), Some(Found::UpToDate));
    assert_eq!(rig.updater.tick(at(60 + 6 * 3600 - 1)), None);
    assert_eq!(rig.updater.tick(at(60 + 6 * 3600)), Some(Found::UpToDate));
    assert_eq!(
        rig.updater.tick(at(0)),
        None,
        "a clock set back does not start a storm"
    );
}

#[test]
fn a_failed_check_waits_its_turn_and_then_works() {
    let rig = rig(Server::default());
    assert!(matches!(rig.updater.check(rig.start), Found::Failed(_)));
    assert_eq!(rig.updater.state(), State::Idle);
    rig.server.put(
        "latest/download/latest-mac.yml",
        feed_for("0.2.5", ZIP).into_bytes(),
    );
    assert_eq!(rig.updater.check(rig.start), Found::UpToDate);
}

#[test]
fn failures_do_not_repeat_addresses() {
    let rig = rig(Server::default());
    let Found::Failed(reason) = rig.updater.check(rig.start) else {
        panic!()
    };
    assert!(!reason.contains("http"), "{reason}");
}

#[test]
fn events_out_of_order_change_nothing() {
    assert_eq!(
        policy::next(State::Idle, Event::Downloaded { recording: false }),
        State::Idle
    );
    assert_eq!(policy::next(State::Idle, Event::MeetingEnded), State::Idle);
    assert_eq!(
        policy::next(State::WaitingForMeeting, Event::Failed),
        State::WaitingForMeeting
    );
    assert!(!policy::may_install(State::WaitingForMeeting, false));
}

#[test]
fn only_https_is_fetched() {
    let folder = tempfile::tempdir().unwrap();
    for url in ["http://example.test/a", "file:///etc/hosts", "-o/tmp/x"] {
        assert!(
            Curl.fetch(url, &folder.path().join("x"), 10).is_err(),
            "{url}"
        );
    }
}
