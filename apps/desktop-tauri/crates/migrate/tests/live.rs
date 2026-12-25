//! The same move against an Electron running on this machine.
//!
//! Skipped unless `CONTEXT_OLD_ELECTRON` names an Electron binary. CI runs it on
//! a Mac with the Electron that `apps/desktop` ships.
//!
//! macOS asks the person before one program reads a keychain entry another made,
//! unless one Apple team signed both, which no test build can be. So the two
//! halves are checked apart: Electron encrypts with its test password
//! (`--use-mock-keychain`) and this crate decrypts that; and this crate reads an
//! entry it made itself under the name `packaging/old-release.sh` saw v0.1.79 use.

use context_migrate::safe_storage::OldKey;
use context_migrate::{import, Credential, CredentialSink, OldApp, Scope};
use std::cell::RefCell;
use std::io::{self, BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

/// What Chromium's `MockAppleKeychain` answers.
const MOCK_PASSWORD: &str = "mock_password";
const ORIGIN: &str = "https://console.example.test";

#[derive(Default)]
struct Sink(RefCell<Vec<String>>);

impl CredentialSink for Sink {
    fn holds(&self, _: Credential) -> bool {
        false
    }
    fn store(&self, _: Credential, record: &str) -> io::Result<()> {
        self.0.borrow_mut().push(record.to_owned());
        Ok(())
    }
}

struct OldElectron {
    child: Child,
    dir: PathBuf,
    encrypted: bool,
}

/// Start it, and wait until it has written everything. It stays open until
/// [`OldElectron::quit`].
fn start(electron: &str, home: &Path) -> OldElectron {
    let app = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/electron");
    let mut command = Command::new(electron);
    if cfg!(target_os = "linux") {
        command.arg("--no-sandbox");
    }
    let mut child = command
        .arg(app)
        .arg("--use-mock-keychain")
        .arg(format!(
            "--user-data-dir={}",
            home.join("@context/desktop").display()
        ))
        .env("CONTEXT_FIXTURE_HOLD", "1")
        .env("CONTEXT_FIXTURE_COMPACT", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("CONTEXT_OLD_ELECTRON starts");
    let answer = BufReader::new(child.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok)
        .find(|line| line.starts_with('{'))
        .expect("the old app said where it wrote");
    let answer: serde_json::Value = serde_json::from_str(&answer).unwrap();
    OldElectron {
        child,
        dir: PathBuf::from(answer["dir"].as_str().unwrap()),
        encrypted: answer["encrypted"].as_bool().unwrap(),
    }
}

impl OldElectron {
    fn quit(mut self) {
        drop(self.child.stdin.take());
        assert!(self.child.wait().unwrap().success());
    }
}

#[test]
fn a_real_old_app_is_waited_for_and_then_brought_over() {
    let Ok(electron) = std::env::var("CONTEXT_OLD_ELECTRON") else {
        eprintln!("skipped: CONTEXT_OLD_ELECTRON is not set");
        return;
    };
    let home = tempfile::tempdir().unwrap();
    let new = home.path().join("new");
    let running = start(&electron, home.path());
    let (dir, encrypted) = (running.dir.clone(), running.encrypted);
    let old = OldApp::find_in(home.path()).expect("the old app left a folder");
    // A Mac's temporary folder is behind a link, and Electron answers the real path.
    assert_eq!(
        old.dir().canonicalize().unwrap(),
        dir.canonicalize().unwrap()
    );
    let sink = Sink::default();
    let go = || {
        import(
            Some(&old),
            &new,
            Scope::Everything,
            ORIGIN,
            |_: &OldApp| Ok(OldKey::from_password(MOCK_PASSWORD)),
            &sink,
        )
    };

    let early = go();
    assert!(early.old_app_open, "an open old app is noticed");
    assert!(early.console.is_none() && sink.0.borrow().is_empty());

    running.quit();
    let after = go();
    assert!(!after.old_app_open);
    let script = after
        .console
        .expect("the old window's storage came over")
        .script();
    assert!(script.contains("fake-refresh") && script.contains("héllo ✓ 日本"));

    if cfg!(target_os = "macos") {
        assert!(encrypted, "safeStorage works on a Mac");
        assert_eq!(
            *sink.0.borrow(),
            [r#"{"refreshToken":"fake-grant"}"#],
            "{:?}",
            after.problems
        );
    }
}

#[cfg(target_os = "macos")]
#[test]
fn the_key_is_read_from_the_entry_the_old_app_made() {
    use context_migrate::safe_storage::KeyError;
    use security_framework::passwords::{delete_generic_password, set_generic_password};
    if std::env::var_os("CONTEXT_TEST_KEYCHAIN").is_none() {
        eprintln!("skipped: CONTEXT_TEST_KEYCHAIN is not set");
        return;
    }
    let (service, account) = ("@context/desktop Safe Storage", "@context/desktop Key");
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(root.path().join("@context/desktop/Partitions/console")).unwrap();
    let old = OldApp::find_in(root.path()).unwrap();

    // Another program's entry, from running the old release, would ask first.
    let _ = delete_generic_password(service, account);
    assert_eq!(OldKey::from_keychain(&old).err(), Some(KeyError::Missing));
    set_generic_password(service, account, b"peanuts").unwrap();
    // `v10` and "it opens", made with that password by OpenSSL.
    let stored = [
        118, 49, 48, 123, 22, 86, 138, 35, 22, 203, 143, 29, 82, 117, 100, 26, 142, 47, 148,
    ];
    let text = OldKey::from_keychain(&old)
        .ok()
        .and_then(|key| key.decrypt(&stored));
    delete_generic_password(service, account).unwrap();
    assert_eq!(text.as_deref(), Some("it opens"));
}
