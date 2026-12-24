use context_offline_store::{QueueStore, Replayed};
use std::fs;
use tempfile::tempdir;

#[test]
fn a_write_is_there_after_the_process_dies_without_closing() {
    let dir = tempdir().unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    store.set("k", "typed", 1).unwrap();
    // No destructor runs, as in a crash: what is read next is only what reached the files.
    std::mem::forget(store);
    let copy = tempdir().unwrap();
    for file in fs::read_dir(dir.path()).unwrap() {
        let file = file.unwrap();
        fs::copy(file.path(), copy.path().join(file.file_name())).unwrap();
    }
    let again = QueueStore::open(copy.path()).unwrap();
    assert_eq!(again.get("k").unwrap().as_deref(), Some("typed"));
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
    store.set("k", "still works", 1).unwrap();
}

#[test]
fn rows_that_still_read_are_carried_out_of_a_damaged_queue() {
    let dir = tempdir().unwrap();
    {
        let store = QueueStore::open(dir.path()).unwrap();
        for n in 0..400 {
            store
                .set(&format!("k{n:04}"), &"words ".repeat(200), n)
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
        store.keys().unwrap().len() > 100,
        "{}",
        store.keys().unwrap().len()
    );
}

#[test]
fn a_replayed_write_never_replaces_a_newer_one_and_is_never_dropped() {
    let dir = tempdir().unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    assert_eq!(store.replay("k", "first", 10).unwrap(), Replayed::Applied);
    assert_eq!(store.replay("k", "first", 10).unwrap(), Replayed::Same);
    store.set("k", "newer", 20).unwrap();
    assert_eq!(store.replay("k", "older", 15).unwrap(), Replayed::Displaced);
    assert_eq!(store.get("k").unwrap().as_deref(), Some("newer"));
    assert_eq!(store.displaced().unwrap()[0].value, "older");
    assert_eq!(store.replay("k", "newest", 30).unwrap(), Replayed::Applied);
    assert_eq!(store.get("k").unwrap().as_deref(), Some("newest"));
}

#[test]
fn an_ordinary_write_lands_even_when_the_clock_went_backwards() {
    let dir = tempdir().unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    store.set("k", "before", 100).unwrap();
    store.set("k", "after", 50).unwrap();
    assert_eq!(store.get("k").unwrap().as_deref(), Some("after"));
}

#[test]
fn listing_and_removing_leaves_no_words_in_the_files() {
    let dir = tempdir().unwrap();
    let store = QueueStore::open(dir.path()).unwrap();
    store.set("a", "UNSENTWORDS", 5).unwrap();
    store.replay("a", "DISPLACEDWORDS", 1).unwrap();
    store.replay("only-displaced", "x", 1).unwrap();
    for key in store.keys().unwrap() {
        store.remove(&key).unwrap();
    }
    assert!(store.keys().unwrap().is_empty());
    assert!(store.displaced().unwrap().is_empty());
    store.settle().unwrap();
    for file in fs::read_dir(dir.path()).unwrap() {
        let bytes = fs::read(file.unwrap().path()).unwrap();
        for words in [&b"UNSENTWORDS"[..], b"DISPLACEDWORDS"] {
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
    store.set("k", "v", 1).unwrap();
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
