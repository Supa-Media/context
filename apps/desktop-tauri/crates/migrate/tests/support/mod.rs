//! A computer the old app was used on. Everything in it is made up.
#![allow(dead_code)]

use std::cell::RefCell;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

use context_migrate::safe_storage::{KeyError, OldKey};
use context_migrate::{import, Credential, CredentialSink, OldApp, Outcome, Scope};

pub const ORIGIN: &str = "https://console.example.test";
pub const PASSWORD: &str = "a fake keychain password";

/// `{"refreshToken":"fake-grant"}` and a fake machine grant, encrypted with
/// OpenSSL rather than with this crate, so the two sides are independent.
pub const CONNECTION: &str = r#"{"refreshToken":"fake-grant"}"#;
pub const MACHINE: &str = "wss://gateway.example.test/socket\nmachine-1\nfake-machine-grant";

pub const OLD_QUEUE: &str = r#"{"version":1,"entries":[{"id":"m1:notes","body":{"text":"old"}},{"id":"m2:finalize","body":{}}]}"#;

#[derive(Default)]
pub struct Sink {
    pub kept: RefCell<Vec<(Credential, String)>>,
    pub already: Vec<Credential>,
    pub broken: bool,
}

impl CredentialSink for Sink {
    fn holds(&self, which: Credential) -> bool {
        self.already.contains(&which) || self.kept.borrow().iter().any(|(kept, _)| *kept == which)
    }
    fn store(&self, which: Credential, record: &str) -> io::Result<()> {
        if self.broken {
            return Err(io::Error::other("no keyring"));
        }
        self.kept.borrow_mut().push((which, record.to_owned()));
        Ok(())
    }
}

pub struct Computer {
    pub root: tempfile::TempDir,
    pub old: PathBuf,
    pub new: PathBuf,
}

impl Computer {
    pub fn with_old_app() -> Self {
        let root = tempfile::tempdir().unwrap();
        let old = root.path().join("@context/desktop");
        let new = root.path().join("lc.context.desktop");
        let storage = old.join("Partitions/console/Local Storage/leveldb");
        fs::create_dir_all(&storage).unwrap();
        unpack_profile(&storage);
        fs::write(storage.join("LOCK"), "").unwrap();
        fs::write(
            old.join("settings.json"),
            r#"{"version":1,"blocklist":["signal"]}"#,
        )
        .unwrap();
        fs::write(old.join("outbox.json"), OLD_QUEUE).unwrap();
        fs::create_dir_all(old.join("machine/grant-abc")).unwrap();
        fs::write(old.join("machine/key.json"), "fake key").unwrap();
        fs::write(old.join("machine/grant-abc/grant"), "plain text").unwrap();
        fs::write(old.join("connection.enc"), encrypt(CONNECTION)).unwrap();
        fs::write(old.join("machine.enc"), encrypt(MACHINE)).unwrap();
        Self { root, old, new }
    }

    pub fn import(&self, scope: Scope, sink: &Sink) -> Outcome {
        self.import_with(scope, sink, |_| Ok(OldKey::from_password(PASSWORD)))
    }

    pub fn import_with(
        &self,
        scope: Scope,
        sink: &Sink,
        key: impl FnOnce(&OldApp) -> Result<OldKey, KeyError>,
    ) -> Outcome {
        import(
            OldApp::find_in(self.root.path()).as_ref(),
            &self.new,
            scope,
            ORIGIN,
            key,
            sink,
        )
    }

    pub fn new_file(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.new.join(name)).ok()
    }
}

pub fn unpack_profile(folder: &Path) {
    let done = Command::new("tar")
        .arg("-xzf")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/profile.tar.gz"))
        .arg("-C")
        .arg(folder)
        .status()
        .unwrap();
    assert!(done.success());
}

pub fn openssl(args: &[&str], input: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut child = Command::new("openssl")
        .args(args)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("these tests encrypt with openssl");
    child.stdin.take().unwrap().write_all(input).unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    output.stdout
}

/// What `safeStorage.encryptString` writes, made without this crate.
pub fn encrypt(text: &str) -> Vec<u8> {
    // PBKDF2-HMAC-SHA1(PASSWORD, "saltysalt", 1003), computed with Python's hashlib.
    const KEY_HEX: &str = "6774b25b12eb4f50dc34e5fd08ab90c4";
    let iv = "20".repeat(16);
    let mut stored = b"v10".to_vec();
    stored.extend(openssl(
        &["enc", "-aes-128-cbc", "-K", KEY_HEX, "-iv", &iv],
        text.as_bytes(),
    ));
    stored
}
