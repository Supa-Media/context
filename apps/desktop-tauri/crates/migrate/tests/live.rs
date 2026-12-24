//! The same move against an Electron running on this machine.
//!
//! Skipped unless `CONTEXT_OLD_ELECTRON` names an Electron binary. CI runs it on
//! a Mac and on Linux with the Electron that `apps/desktop` ships. On a Mac it
//! also needs the keychain entry to exist and be readable by any program, which
//! the workflow makes on its throwaway runner first:
//!
//! ```sh
//! security add-generic-password -A -s "@context/desktop Safe Storage" -a "@context/desktop" -w <fake>
//! ```
//!
//! That Electron then finds and uses that entry is the check that the names in
//! `safe_storage.rs` are the names Electron uses.

use context_migrate::{import, Credential, CredentialSink, OldApp, Scope};
use std::cell::RefCell;
use std::io::{self, BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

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
    assert_eq!(old.dir(), dir);
    let sink = Sink::default();
    let go = || {
        import(
            Some(&old),
            &new,
            Scope::Everything,
            ORIGIN,
            context_migrate::safe_storage::OldKey::from_keychain,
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
