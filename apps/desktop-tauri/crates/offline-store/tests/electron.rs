//! Against a `localStorage` folder Chromium itself wrote (`fixtures/chromium-local-storage`, invented words).

use context_offline_store::{import_electron_queue, Imported, QueueStore};
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::{tempdir, TempDir};

const ORIGIN: &str = "https://context.lc";

fn electron_profile() -> (TempDir, PathBuf) {
    let user_data = tempdir().unwrap();
    let leveldb = user_data
        .path()
        .join("Partitions/console/Local Storage/leveldb");
    fs::create_dir_all(&leveldb).unwrap();
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/chromium-local-storage");
    for file in fs::read_dir(fixture).unwrap() {
        let file = file.unwrap();
        fs::copy(file.path(), leveldb.join(file.file_name())).unwrap();
    }
    (user_data, leveldb)
}

fn key(parts: &[&str]) -> String {
    format!("context.lc.offline\u{1f}v2\u{1f}{}", parts.join("\u{1f}"))
}

#[test]
fn unsent_edits_come_across_once_and_nothing_else_does() {
    let (user_data, leveldb) = electron_profile();
    let before = listing(&leveldb);
    let queue = QueueStore::open(&user_data.path().join("offline")).unwrap();

    let imported = import_electron_queue(user_data.path(), ORIGIN, &queue).unwrap();
    assert_eq!(imported, Imported::Added(6));
    let draft = |name: &str| queue.get(&key(&["draft", "ws1", name])).unwrap();
    assert_eq!(draft("日本.md").as_deref(), Some("下書き 😀"));
    assert_eq!(draft("café.md").as_deref(), Some("café crème"));
    assert_eq!(draft("long.md").unwrap(), "line of typing\n".repeat(20_000));
    assert_eq!(draft("sent.md"), None, "a deleted draft stays deleted");
    let outbox = queue.get(&key(&["outbox", "ws1", ""])).unwrap().unwrap();
    assert!(
        outbox.contains("typed offline") && outbox.contains(ORIGIN),
        "{outbox}"
    );
    assert!(queue
        .get(&key(&["collaboration", "private", "ws1", "a.md"]))
        .unwrap()
        .is_some());
    for held in queue.keys().unwrap() {
        assert!(!held.contains("convexAuth"), "a sign-in was copied");
        assert!(
            !held.contains("\u{1f}note\u{1f}"),
            "a copy was carried over"
        );
    }

    assert_eq!(before, listing(&leveldb), "the original was changed");
    assert!(!fs::read_dir(user_data.path()).unwrap().any(|f| f
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with("queue-import")));

    // Sent since: a second launch must not bring it back.
    queue.remove(&key(&["draft", "ws1", "café.md"])).unwrap();
    assert_eq!(
        import_electron_queue(user_data.path(), ORIGIN, &queue).unwrap(),
        Imported::Already
    );
    assert_eq!(draft("café.md"), None);
}

#[test]
fn what_was_typed_here_is_not_overwritten() {
    let (user_data, _) = electron_profile();
    let queue = QueueStore::open(&user_data.path().join("offline")).unwrap();
    let edited = key(&["draft", "ws1", "café.md"]);
    queue.set(&edited, "typed in the new app", 1).unwrap();
    import_electron_queue(user_data.path(), ORIGIN, &queue).unwrap();
    assert_eq!(
        queue.get(&edited).unwrap().as_deref(),
        Some("typed in the new app")
    );
}

#[test]
fn a_folder_that_will_not_read_is_tried_again() {
    let (user_data, leveldb) = electron_profile();
    let current = fs::read(leveldb.join("CURRENT")).unwrap();
    fs::write(leveldb.join("CURRENT"), b"MANIFEST-999999\n").unwrap();
    let queue = QueueStore::open(&user_data.path().join("offline")).unwrap();
    assert!(import_electron_queue(user_data.path(), ORIGIN, &queue).is_err());
    fs::write(leveldb.join("CURRENT"), current).unwrap();
    assert_eq!(
        import_electron_queue(user_data.path(), ORIGIN, &queue).unwrap(),
        Imported::Added(6)
    );
}

#[test]
fn a_machine_that_never_ran_electron_has_nothing_to_bring() {
    let user_data = tempdir().unwrap();
    let queue = QueueStore::open(&user_data.path().join("offline")).unwrap();
    assert_eq!(
        import_electron_queue(user_data.path(), ORIGIN, &queue).unwrap(),
        Imported::NothingThere
    );
}

fn listing(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut files: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|f| f.unwrap())
        .map(|f| {
            (
                f.file_name().to_string_lossy().into_owned(),
                fs::read(f.path()).unwrap(),
            )
        })
        .collect();
    files.sort();
    files
}
