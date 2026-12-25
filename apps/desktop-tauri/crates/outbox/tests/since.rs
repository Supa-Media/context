//! Since when a queue has kept whose its meetings are.

use context_outbox::Shelf;
use serde_json::{json, Value};
use std::fs;
use std::time::{Duration, UNIX_EPOCH};

fn now() -> i64 {
    i64::try_from(UNIX_EPOCH.elapsed().unwrap().as_millis()).unwrap()
}

#[test]
fn a_queue_knows_since_when_it_has_kept_owners() {
    let dir = tempfile::tempdir().unwrap();
    let open = || Shelf::open(dir.path(), |_| ()).unwrap();
    let before = now() - 1;
    let shelf = open();
    let first = now();
    assert!(!shelf.would_know(before) && shelf.would_know(first));
    shelf.belongs("mtg_a", None).unwrap();
    std::thread::sleep(Duration::from_millis(5));
    assert!(open().would_know(first), "the first time counts");

    // From before, with no owners to go by, or with a clock that was wrong.
    let path = dir.path().join("outbox.json");
    let whole: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    for (part, value) in [
        ("owners", Value::Null),
        ("owners", json!("damaged")),
        ("ownersSince", json!(now() + 3_600_000)),
    ] {
        // What could not be read is set aside under the time it was found.
        std::thread::sleep(Duration::from_millis(2));
        let mut file = whole.clone();
        file[part] = value;
        fs::write(&path, file.to_string()).unwrap();
        let shelf = open();
        assert!(!shelf.would_know(first), "{part}");
        assert!(shelf.would_know(now()), "{part}");
    }
}
