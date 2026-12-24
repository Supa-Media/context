//! The move, driven against storage a real Electron wrote.
//!
//! `tests/profile.tar.gz` holds the `Local Storage/leveldb` folder that
//! `tests/electron/main.cjs` left behind under Electron 44.10.0 on Linux. Every
//! value in it is made up. `tests/live.rs` does the same against an Electron on
//! this machine, including the keychain half and a profile big enough to have
//! been compacted.

use context_migrate::safe_storage::{KeyError, OldKey};
use context_migrate::{
    console, console_answered, import, local_storage, Credential, CredentialSink, OldApp, Outcome,
    Scope,
};
use std::cell::RefCell;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

const ORIGIN: &str = "https://console.example.test";
const PASSWORD: &str = "a fake keychain password";

/// `{"refreshToken":"fake-grant"}` and a fake machine grant, encrypted with
/// OpenSSL rather than with this crate, so the two sides are independent.
const CONNECTION: &str = r#"{"refreshToken":"fake-grant"}"#;
const MACHINE: &str = "wss://gateway.example.test/socket\nmachine-1\nfake-machine-grant";

const OLD_QUEUE: &str = r#"{"version":1,"entries":[{"id":"m1:notes","body":{"text":"old"}},{"id":"m2:finalize","body":{}}]}"#;

#[derive(Default)]
struct Sink {
    kept: RefCell<Vec<(Credential, String)>>,
    already: Vec<Credential>,
    broken: bool,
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

struct Computer {
    root: tempfile::TempDir,
    old: PathBuf,
    new: PathBuf,
}

impl Computer {
    fn with_old_app() -> Self {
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

    fn import(&self, scope: Scope, sink: &Sink) -> Outcome {
        self.import_with(scope, sink, |_| Ok(OldKey::from_password(PASSWORD)))
    }

    fn import_with(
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

    fn new_file(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.new.join(name)).ok()
    }
}

fn unpack_profile(folder: &Path) {
    let done = Command::new("tar")
        .arg("-xzf")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/profile.tar.gz"))
        .arg("-C")
        .arg(folder)
        .status()
        .unwrap();
    assert!(done.success());
}

/// The storage on its own, for a test that needs no more of a computer.
fn profile() -> tempfile::TempDir {
    let folder = tempfile::tempdir().unwrap();
    unpack_profile(folder.path());
    folder
}

fn openssl(args: &[&str], input: &[u8]) -> Vec<u8> {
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
fn encrypt(text: &str) -> Vec<u8> {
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

/// Every file under a folder with its bytes, to show nothing was touched.
fn snapshot(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut found = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            found.extend(snapshot(&path));
        } else {
            found.push((path.clone(), fs::read(&path).unwrap()));
        }
    }
    found.sort();
    found
}

/// Run the handover script in a real JavaScript engine against a stand-in
/// `localStorage`, and answer what the storage holds afterwards.
fn run_script(
    script: &str,
    origin: &str,
    top: bool,
    before: &str,
    room_for: usize,
) -> serde_json::Value {
    let program = format!(
        r#"
        const data = new Map(Object.entries({before}));
        const localStorage = {{
          get length() {{ return data.size; }},
          key: (i) => [...data.keys()][i] ?? null,
          getItem: (k) => data.has(k) ? data.get(k) : null,
          setItem: (k, v) => {{ if (data.size >= {room_for} && !data.has(k) && !k.startsWith("context.desktop")) throw new Error("full"); data.set(k, v); }},
        }};
        const window = {{ localStorage, location: {{ origin: {origin:?} }} }};
        window.top = {top} ? window : {{}};
        {script}
        require("fs").writeSync(1, JSON.stringify(Object.fromEntries(data)));"#
    );
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("run.cjs");
    fs::write(&file, program).unwrap();
    let output = Command::new("node")
        .arg(&file)
        .output()
        .expect("these tests run the script with node");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

const REFRESH: &str = "__convexAuthRefreshToken_ns";

#[test]
fn reads_what_a_real_electron_stored() {
    let rows = local_storage::read(profile().path(), ORIGIN).unwrap();
    let value = |wanted: &str| {
        rows.iter()
            .find(|(key, _)| key == wanted)
            .map(|(_, value)| value.as_str())
    };
    assert_eq!(value(REFRESH), Some("fake-refresh"));
    assert_eq!(
        value("context.lc.offline\u{1f}v2\u{1f}draft\u{1f}ws1\u{1f}b.md"),
        Some("héllo ✓ 日本")
    );
    assert_eq!(
        value("context.lc.place"),
        Some("new"),
        "the last write wins"
    );
    assert_eq!(value("removed"), None, "a removed key stays removed");
}

#[test]
fn another_origin_gets_nothing() {
    for origin in [
        "https://console.example.tes",
        "https://console.example.test:8443",
        "https://evil.example",
        "",
    ] {
        assert!(
            local_storage::read(profile().path(), origin)
                .unwrap()
                .is_empty(),
            "{origin}"
        );
    }
}

#[test]
fn a_first_launch_brings_everything_and_leaves_the_old_folder_alone() {
    let computer = Computer::with_old_app();
    let before = snapshot(&computer.old);
    let sink = Sink::default();
    let outcome = computer.import(Scope::Everything, &sink);

    assert_eq!(
        outcome.problems.len(),
        1,
        "only the clashes the fixture has: {:?}",
        outcome.problems
    );
    assert!(!outcome.old_app_open);
    assert_eq!(
        computer.new_file("settings.json").unwrap(),
        r#"{"version":1,"blocklist":["signal"]}"#
    );
    assert_eq!(computer.new_file("outbox.json").unwrap(), OLD_QUEUE);
    assert_eq!(computer.new_file("machine/key.json").unwrap(), "fake key");
    assert_eq!(
        computer.new_file("machine/grant-abc/grant"),
        None,
        "a one-run plain text grant is not copied"
    );
    assert_eq!(
        *sink.kept.borrow(),
        [
            (Credential::Connection, CONNECTION.to_owned()),
            (Credential::Machine, MACHINE.to_owned())
        ]
    );
    assert!(outcome.console.is_some());
    assert_eq!(snapshot(&computer.old), before);
}

#[test]
fn no_credential_is_written_to_the_new_folder() {
    let computer = Computer::with_old_app();
    let _ = computer.import(Scope::Everything, &Sink::default());
    for (path, bytes) in snapshot(&computer.new) {
        let text = String::from_utf8_lossy(&bytes).into_owned();
        for secret in [
            "fake-grant",
            "fake-machine-grant",
            "fake-jwt",
            "fake-refresh",
        ] {
            assert!(!text.contains(secret), "{secret} is in {}", path.display());
        }
    }
}

#[cfg(unix)]
#[test]
fn copies_are_readable_by_their_owner_only() {
    use std::os::unix::fs::PermissionsExt;
    let computer = Computer::with_old_app();
    let _ = computer.import(Scope::Everything, &Sink::default());
    for (path, _) in snapshot(&computer.new) {
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600,
            "{}",
            path.display()
        );
    }
}

#[test]
fn what_the_new_app_already_has_is_kept() {
    let computer = Computer::with_old_app();
    fs::create_dir_all(&computer.new).unwrap();
    fs::write(computer.new.join("settings.json"), "newer").unwrap();
    let sink = Sink {
        already: vec![Credential::Connection],
        ..Sink::default()
    };
    let _ = computer.import(Scope::Everything, &sink);
    assert_eq!(computer.new_file("settings.json").unwrap(), "newer");
    assert_eq!(
        *sink.kept.borrow(),
        [(Credential::Machine, MACHINE.to_owned())]
    );
}

#[test]
fn a_test_build_never_touches_the_account() {
    let computer = Computer::with_old_app();
    let sink = Sink::default();
    let outcome = computer.import_with(Scope::SettingsOnly, &sink, |_| {
        panic!("the keychain must not be asked")
    });
    assert!(computer.new_file("settings.json").is_some());
    assert_eq!(computer.new_file("outbox.json"), None);
    assert!(sink.kept.borrow().is_empty());
    assert!(outcome.console.is_none());
}

#[test]
fn a_finished_import_does_not_run_again() {
    let computer = Computer::with_old_app();
    let sink = Sink::default();
    let _ = computer.import(Scope::Everything, &sink);
    console_answered(&computer.new, Some(console::FINISHED)).unwrap();
    // The person signs out and clears their queue; the next launch must not undo that.
    sink.kept.borrow_mut().clear();
    fs::remove_file(computer.new.join("outbox.json")).unwrap();
    let again = computer.import_with(Scope::Everything, &sink, |_| panic!("already finished"));
    assert!(again.console.is_none());
    assert!(sink.kept.borrow().is_empty());
    assert_eq!(computer.new_file("outbox.json"), None);
}

#[test]
fn storage_that_was_not_taken_is_offered_again() {
    let computer = Computer::with_old_app();
    let sink = Sink::default();
    let _ = computer.import(Scope::Everything, &sink);
    for unfinished in [None, Some("[\"context.lc.place\"]")] {
        console_answered(&computer.new, unfinished).unwrap();
        assert!(computer.import(Scope::Everything, &sink).console.is_some());
    }
}

#[test]
fn a_refused_keychain_is_asked_again_and_then_left_alone() {
    let computer = Computer::with_old_app();
    let sink = Sink::default();
    for _ in 0..3 {
        let outcome = computer.import_with(Scope::Everything, &sink, |_| Err(KeyError::Refused));
        assert!(!outcome.problems.is_empty());
        assert!(
            computer.new_file("settings.json").is_some(),
            "the rest still came over"
        );
    }
    let _ = computer.import_with(Scope::Everything, &sink, |_| {
        panic!("three times is enough")
    });

    let other = Computer::with_old_app();
    let _ = other.import_with(Scope::Everything, &sink, |_| Err(KeyError::Refused));
    let _ = other.import(Scope::Everything, &sink);
    assert_eq!(
        sink.kept.borrow().len(),
        2,
        "saying yes the second time works"
    );
}

#[test]
fn a_credential_that_could_not_be_kept_is_tried_again() {
    let computer = Computer::with_old_app();
    let _ = computer.import(
        Scope::Everything,
        &Sink {
            broken: true,
            ..Sink::default()
        },
    );
    let sink = Sink::default();
    let _ = computer.import(Scope::Everything, &sink);
    assert_eq!(sink.kept.borrow().len(), 2);
}

#[test]
fn the_wrong_key_stores_nothing_and_says_nothing_secret() {
    let computer = Computer::with_old_app();
    let sink = Sink::default();
    let outcome = computer.import_with(Scope::Everything, &sink, |_| {
        Ok(OldKey::from_password("wrong"))
    });
    assert!(sink.kept.borrow().is_empty());
    let unread = outcome
        .problems
        .iter()
        .filter(|line| line.contains(".enc could not be read"));
    assert_eq!(unread.count(), 2);
    assert!(outcome
        .problems
        .iter()
        .all(|line| !line.contains("wrong") && !line.contains("fake")));
}

#[test]
fn damaged_files_do_not_stop_a_launch() {
    let computer = Computer::with_old_app();
    let storage = computer
        .old
        .join("Partitions/console/Local Storage/leveldb");
    for entry in fs::read_dir(&storage).unwrap() {
        fs::write(entry.unwrap().path(), b"\xff\x00garbage").unwrap();
    }
    fs::write(computer.old.join("connection.enc"), "v10x").unwrap();
    fs::write(computer.old.join("machine.enc"), "").unwrap();
    let outcome = computer.import(Scope::Everything, &Sink::default());
    assert!(outcome.console.is_none());
    assert!(!outcome.problems.is_empty());
    assert!(computer.new_file("settings.json").is_some());
}

#[test]
fn a_computer_without_the_old_app_has_nothing_to_do() {
    let empty = tempfile::tempdir().unwrap();
    fs::create_dir_all(empty.path().join("Context/unrelated")).unwrap();
    assert!(OldApp::find_in(empty.path()).is_none());
    let outcome = import(
        None,
        empty.path(),
        Scope::Everything,
        ORIGIN,
        |_| panic!("nothing to read"),
        &Sink::default(),
    );
    assert!(outcome.console.is_none() && outcome.problems.is_empty());
    assert!(!empty.path().join("new").exists());
}

fn handover() -> String {
    console::ConsoleImport::read(profile().path(), ORIGIN)
        .unwrap()
        .script()
}

#[test]
fn the_new_window_gets_the_sign_in_and_the_unsent_edits_but_not_the_caches() {
    let after = run_script(&handover(), ORIGIN, true, "{}", 99);
    assert_eq!(after[REFRESH], "fake-refresh");
    assert_eq!(
        after["context.lc.offline\u{1f}v2\u{1f}draft\u{1f}ws1\u{1f}b.md"],
        "héllo ✓ 日本"
    );
    let outbox = after["context.lc.offline\u{1f}v2\u{1f}outbox\u{1f}ws1\u{1f}"]
        .as_str()
        .unwrap();
    assert!(outbox.contains("unsent </script> \u{2028}"));
    assert_eq!(after[console::MARK], console::FINISHED);
    assert!(after
        .as_object()
        .unwrap()
        .keys()
        .all(|key| !key.contains("\u{1f}note\u{1f}")));
}

#[test]
fn no_other_page_or_frame_gets_anything() {
    for (origin, top) in [
        ("https://evil.example", true),
        ("null", true),
        (ORIGIN, false),
    ] {
        assert_eq!(
            run_script(&handover(), origin, top, "{}", 99),
            serde_json::json!({})
        );
    }
}

#[test]
fn a_sign_in_already_in_the_new_window_wins_whole() {
    let after = run_script(
        &handover(),
        ORIGIN,
        true,
        r#"{"__convexAuthJWT_ns":"mine"}"#,
        99,
    );
    assert_eq!(after["__convexAuthJWT_ns"], "mine");
    assert_eq!(
        after[REFRESH],
        serde_json::Value::Null,
        "half of an old pair is not added to a new one"
    );
    assert_eq!(after["context.lc.place"], "new");
}

#[test]
fn edits_made_on_the_offline_page_come_too() {
    let after = run_script(&handover(), ORIGIN, true, "{}", 99);
    assert_eq!(
        after["context.lc.offline\u{1f}v2\u{1f}draft\u{1f}ws1\u{1f}offline.md"],
        "typed with no network"
    );
    // The live page's own row wins, and nothing but unsent work is taken.
    assert_eq!(
        after["context.lc.offline\u{1f}v2\u{1f}draft\u{1f}ws1\u{1f}b.md"],
        "héllo ✓ 日本"
    );
    assert_eq!(after["context.lc.place"], "new");
    assert_eq!(after["context.offline-page-only"], serde_json::Value::Null);
}

/// Run it again over what an earlier run left, after the page changed something.
fn again(after: &serde_json::Value, forget: &[&str]) -> serde_json::Value {
    let mut kept = after.as_object().unwrap().clone();
    kept.retain(|key, _| !forget.contains(&key.as_str()));
    run_script(
        &handover(),
        ORIGIN,
        true,
        &serde_json::Value::Object(kept).to_string(),
        99,
    )
}

#[test]
fn work_the_page_has_since_sent_is_not_put_back() {
    let outbox = "context.lc.offline\u{1f}v2\u{1f}outbox\u{1f}ws1\u{1f}";
    let first = run_script(&handover(), ORIGIN, true, "{}", 99);
    assert_ne!(first[outbox], serde_json::Value::Null);
    assert_eq!(again(&first, &[outbox])[outbox], serde_json::Value::Null);
}

#[test]
fn a_full_window_keeps_the_sign_in_first_and_a_retry_takes_only_the_rest() {
    let full = run_script(&handover(), ORIGIN, true, "{}", 3);
    assert_eq!(full[REFRESH], "fake-refresh");
    let left: Vec<String> = serde_json::from_str(full[console::MARK].as_str().unwrap()).unwrap();
    assert!(!left.is_empty() && left.iter().all(|key| full[key.as_str()].is_null()));

    let retried = again(&full, &[REFRESH, "__convexAuthJWT_ns"]);
    assert_eq!(
        retried[REFRESH],
        serde_json::Value::Null,
        "a sign-out is not undone"
    );
    assert!(left.iter().all(|key| !retried[key.as_str()].is_null()));
    assert_eq!(retried[console::MARK], console::FINISHED);
}

#[test]
fn a_window_that_cannot_keep_the_mark_is_left_untouched() {
    let script = handover().replace(console::MARK, "too-big");
    assert_eq!(
        run_script(&script, ORIGIN, true, "{}", 0),
        serde_json::json!({})
    );
}

#[test]
fn the_folder_the_app_really_used_comes_first() {
    let root = tempfile::tempdir().unwrap();
    for name in ["Context", "@context/desktop"] {
        fs::create_dir_all(root.path().join(name)).unwrap();
        fs::write(root.path().join(name).join("outbox.json"), "{}").unwrap();
        assert_eq!(OldApp::find_in(root.path()).unwrap().name(), name);
    }
}

#[test]
fn unsent_meetings_join_a_queue_that_is_already_there() {
    let computer = Computer::with_old_app();
    fs::create_dir_all(&computer.new).unwrap();
    let mine = r#"{"version":1,"entries":[{"id":"m1:notes","body":{"text":"newer"}},{"id":"m3:notes","body":{}}]}"#;
    for (already, wanted) in [
        (
            r#"{"version":1,"entries":[]}"#,
            vec!["m1:notes", "m2:finalize"],
        ),
        (mine, vec!["m2:finalize", "m1:notes", "m3:notes"]),
    ] {
        fs::write(computer.new.join("outbox.json"), already).unwrap();
        let _ = fs::remove_file(computer.new.join("import.json"));
        let _ = computer.import(Scope::Everything, &Sink::default());
        let queue: serde_json::Value =
            serde_json::from_str(&computer.new_file("outbox.json").unwrap()).unwrap();
        let ids: Vec<_> = queue["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, wanted);
        assert!(!queue.to_string().contains("\"old\"") || wanted.len() == 2);
    }
}

#[test]
fn a_queue_that_cannot_be_read_is_reported_and_tried_again() {
    let computer = Computer::with_old_app();
    fs::create_dir_all(&computer.new).unwrap();
    fs::write(computer.new.join("outbox.json"), "{half").unwrap();
    let outcome = computer.import(Scope::Everything, &Sink::default());
    assert!(outcome
        .problems
        .iter()
        .any(|line| line.contains("meetings")));
    assert_eq!(computer.new_file("outbox.json").unwrap(), "{half");
    fs::remove_file(computer.new.join("outbox.json")).unwrap();
    let _ = computer.import(Scope::Everything, &Sink::default());
    assert_eq!(computer.new_file("outbox.json").unwrap(), OLD_QUEUE);
}

#[test]
fn launches_with_no_network_do_not_use_up_the_tries() {
    let computer = Computer::with_old_app();
    let sink = Sink::default();
    for _ in 0..20 {
        assert!(computer.import(Scope::Everything, &sink).console.is_some());
        console_answered(&computer.new, None).unwrap();
    }
    // A window that really cannot take it is not asked for ever.
    for _ in 0..5 {
        console_answered(&computer.new, Some("[\"x\"]")).unwrap();
    }
    assert!(computer.import(Scope::Everything, &sink).console.is_none());
}

#[test]
fn the_offline_pages_queue_joins_the_live_one_and_a_clash_is_said() {
    let import = console::ConsoleImport::read(profile().path(), ORIGIN).unwrap();
    // The same note in both queues, and the same draft in both places.
    assert_eq!(import.clashes(), 2);
    let after = run_script(&import.script(), ORIGIN, true, "{}", 99);
    let queue = after["context.lc.offline\u{1f}v2\u{1f}outbox\u{1f}ws1\u{1f}"]
        .as_str()
        .unwrap();
    assert!(
        queue.contains("unsent </script>")
            && queue.contains("queued offline")
            && !queue.contains("clashes")
    );

    let outcome = Computer::with_old_app().import(Scope::Everything, &Sink::default());
    assert!(outcome
        .problems
        .iter()
        .any(|line| line.contains("2 unsent changes")));
}
