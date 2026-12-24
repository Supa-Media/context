use context_offline_store::{QueueStore, Row};
use std::fs;
use tempfile::tempdir;

#[test]
fn a_write_is_there_after_the_process_dies_without_closing() {
    let dir = tempdir().unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    store.set("k", Some("typed"), 1).unwrap();
    // No destructor runs, as in a crash: what is read next is only what reached the files.
    std::mem::forget(store);
    let copy = tempdir().unwrap();
    for file in fs::read_dir(dir.path()).unwrap() {
        let file = file.unwrap();
        fs::copy(file.path(), copy.path().join(file.file_name())).unwrap();
    }
    let again = QueueStore::open(copy.path()).unwrap();
    assert_eq!(again.rows().unwrap()[0].value.as_deref(), Some("typed"));
}

#[test]
fn a_damaged_queue_is_moved_aside_and_never_deleted() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("queue.db");
    fs::write(
        &path,
        b"this was somebody's words, and is not a database at all",
    )
    .unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    let aside = store.damaged().expect("says where it went").to_owned();
    assert!(fs::read(aside)
        .unwrap()
        .starts_with(b"this was somebody's words"));
    store.set("k", Some("still works"), 1).unwrap();
}

#[test]
fn rows_that_still_read_are_carried_out_of_a_damaged_queue() {
    let dir = tempdir().unwrap();
    {
        let store = QueueStore::open(dir.path()).unwrap();
        for n in 0..400 {
            store
                .set(&format!("k{n:04}"), Some(&"words ".repeat(200)), n)
                .unwrap();
        }
    }
    let path = dir.path().join("queue.db");
    let mut bytes = fs::read(&path).unwrap();
    let from = bytes.len() * 3 / 4;
    let to = from + 8192;
    bytes[from..to].fill(0xAA);
    fs::write(&path, bytes).unwrap();

    let store = QueueStore::open(dir.path()).unwrap();
    assert!(store.damaged().is_some());
    assert!(
        store.rows().unwrap().len() > 100,
        "{}",
        store.rows().unwrap().len()
    );
}

#[test]
fn the_last_write_wins_and_a_removal_is_remembered_until_it_is_forgotten() {
    let dir = tempdir().unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    let row = |value: Option<&str>, at| Row {
        key: "k".into(),
        value: value.map(str::to_owned),
        at,
    };
    store.set("k", Some("before"), 100).unwrap();
    store.set("k", Some("after"), 50).unwrap();
    assert_eq!(store.rows().unwrap(), [row(Some("after"), 50)]);
    store.set("k", None, 60).unwrap();
    assert_eq!(store.rows().unwrap(), [row(None, 60)]);
    store.forget("k").unwrap();
    assert_eq!(store.rows().unwrap(), []);
}

#[test]
fn forgetting_everything_leaves_no_words_or_names_in_the_files() {
    let dir = tempdir().unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    store
        .set("a/SECRETNAME.md", Some("UNSENTWORDS"), 5)
        .unwrap();
    store.set("b", Some("UNSENTWORDS"), 5).unwrap();
    store.set("b", None, 6).unwrap();
    for row in store.rows().unwrap() {
        store.forget(&row.key).unwrap();
    }
    for file in fs::read_dir(dir.path()).unwrap() {
        let bytes = fs::read(file.unwrap().path()).unwrap();
        for words in [&b"UNSENTWORDS"[..], b"SECRETNAME"] {
            assert!(!bytes.windows(words.len()).any(|w| w == words));
        }
    }
}

#[cfg(unix)]
#[test]
fn the_files_are_this_accounts_alone() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempdir().unwrap();
    let dir = root.path().join("offline");
    let store = QueueStore::open(&dir).unwrap();
    store.set("k", Some("v"), 1).unwrap();
    assert_eq!(
        fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
        0o700
    );
    for file in fs::read_dir(&dir).unwrap() {
        assert_eq!(
            file.unwrap().metadata().unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}
