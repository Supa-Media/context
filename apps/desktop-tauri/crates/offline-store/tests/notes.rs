use context_offline_store::{Head, NotesStore, Scope, Slot};
use serde_json::{json, value::RawValue, Value};
use std::fs;
use tempfile::{tempdir, TempDir};

const WS: &str = "ws1";

fn entry(path: &str, etag: &str) -> Value {
    json!({"path": path, "etag": etag, "visibility": "private", "inherited": "private", "exception": false,
           "readOnly": false, "body": true, "syncedAt": 1})
}

fn index(entries: Vec<Value>) -> String {
    json!({"v": 1, "lastSyncedAt": 5, "folders": [["a", "team"]], "entries": entries}).to_string()
}

fn record(path: &str, etag: &str, text: &str) -> String {
    json!({"path": path, "etag": etag, "text": text}).to_string()
}

fn raw(value: Value) -> Box<RawValue> {
    RawValue::from_string(value.to_string()).unwrap()
}

fn open() -> (TempDir, NotesStore) {
    let dir = tempdir().unwrap();
    let store = NotesStore::open(dir.path()).unwrap();
    (dir, store)
}

fn paths(rows: &[Box<RawValue>]) -> Vec<String> {
    rows.iter()
        .map(|r| {
            serde_json::from_str::<Value>(r.get()).unwrap()["path"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect()
}

#[test]
fn the_whole_list_reads_back_as_it_was_written() {
    let (_dir, store) = open();
    assert_eq!(store.read_index(Scope::Private, WS).unwrap(), None);
    let written = index(vec![entry("a/one.md", "1"), entry("b.md", "2")]);
    store.write_index(Scope::Private, WS, &written).unwrap();
    let read: Value =
        serde_json::from_str(&store.read_index(Scope::Private, WS).unwrap().unwrap()).unwrap();
    assert_eq!(read, serde_json::from_str::<Value>(&written).unwrap());
    store
        .write_index(Scope::Private, WS, &index(vec![]))
        .unwrap();
    let read: Value =
        serde_json::from_str(&store.read_index(Scope::Private, WS).unwrap().unwrap()).unwrap();
    assert_eq!(read["entries"], json!([]));
}

#[test]
fn a_body_alone_is_not_a_list() {
    let (_dir, store) = open();
    store
        .write_body(
            Scope::Private,
            WS,
            Slot::Current,
            "a.md",
            &record("a.md", "1", "x"),
        )
        .unwrap();
    assert_eq!(store.read_index(Scope::Private, WS).unwrap(), None);
    assert!(store
        .read_note(Scope::Private, WS, "a.md")
        .unwrap()
        .is_none());
    assert!(!store
        .apply(Scope::Private, WS, &[raw(entry("a.md", "1"))], &[], None)
        .unwrap());
    // Still counted, so a sign-out clears it.
    assert_eq!(store.roots().unwrap().len(), 1);
}

#[test]
fn a_note_is_served_only_at_the_version_the_list_names() {
    let (_dir, store) = open();
    store
        .write_index(Scope::Private, WS, &index(vec![entry("a.md", "1")]))
        .unwrap();
    store
        .write_body(
            Scope::Private,
            WS,
            Slot::Current,
            "a.md",
            &record("a.md", "1", "one"),
        )
        .unwrap();
    assert_eq!(
        store
            .read_note(Scope::Private, WS, "a.md")
            .unwrap()
            .unwrap()
            .text,
        "one"
    );
    // A sync that died between the body and the list.
    store
        .write_body(
            Scope::Private,
            WS,
            Slot::Current,
            "a.md",
            &record("a.md", "2", "two"),
        )
        .unwrap();
    assert!(store
        .read_note(Scope::Private, WS, "a.md")
        .unwrap()
        .is_none());
    store
        .apply(Scope::Private, WS, &[raw(entry("a.md", "2"))], &[], None)
        .unwrap();
    assert_eq!(
        store
            .read_note(Scope::Private, WS, "a.md")
            .unwrap()
            .unwrap()
            .text,
        "two"
    );
}

#[test]
fn a_members_session_is_never_served_an_owners_copy() {
    let (_dir, store) = open();
    store
        .write_index(Scope::Private, WS, &index(vec![entry("pay.md", "1")]))
        .unwrap();
    store
        .write_body(
            Scope::Private,
            WS,
            Slot::Current,
            "pay.md",
            &record("pay.md", "1", "secret"),
        )
        .unwrap();
    assert!(store
        .read_note(Scope::Team, WS, "pay.md")
        .unwrap()
        .is_none());
    assert_eq!(store.read_index(Scope::Team, WS).unwrap(), None);
    assert!(store.list_folder(Scope::Team, WS, "").unwrap().is_none());
    assert!(store.read_heads(Scope::Team, WS, "").unwrap().is_empty());
    assert!(store
        .changes_since(Scope::Team, WS, None, 10)
        .unwrap()
        .is_none());
    // The other way is allowed: an owner may read what a member could.
    store
        .write_index(Scope::Team, WS, &index(vec![entry("plan.md", "1")]))
        .unwrap();
    store
        .write_body(
            Scope::Team,
            WS,
            Slot::Current,
            "plan.md",
            &record("plan.md", "1", "plan"),
        )
        .unwrap();
    assert_eq!(
        store
            .read_note(Scope::Private, WS, "plan.md")
            .unwrap()
            .unwrap()
            .scope,
        Scope::Team
    );
}

#[test]
fn one_workspace_never_answers_for_another() {
    let (_dir, store) = open();
    store
        .write_index(Scope::Private, WS, &index(vec![entry("a.md", "1")]))
        .unwrap();
    store
        .write_body(
            Scope::Private,
            WS,
            Slot::Current,
            "a.md",
            &record("a.md", "1", "mine"),
        )
        .unwrap();
    store
        .write_index(Scope::Private, "ws2", &index(vec![entry("a.md", "1")]))
        .unwrap();
    assert!(store
        .read_note(Scope::Private, "ws2", "a.md")
        .unwrap()
        .is_none());
    store.forget_workspace(WS).unwrap();
    assert_eq!(store.roots().unwrap().len(), 1);
    assert!(store.read_index(Scope::Private, "ws2").unwrap().is_some());
}

#[test]
fn a_folder_lists_what_is_directly_inside_it() {
    let (_dir, store) = open();
    let all = [
        "a.md",
        "a-b.md",
        "a/1.md",
        "a/2/x.md",
        "a/2/y/z.md",
        "a/2.md",
        "a/日本/x.md",
        "ab/x.md",
        "z.md",
    ];
    store
        .write_index(
            Scope::Private,
            WS,
            &index(all.iter().map(|p| entry(p, "1")).collect()),
        )
        .unwrap();
    let top = store.list_folder(Scope::Private, WS, "").unwrap().unwrap();
    assert_eq!(paths(&top.entries), ["a-b.md", "a.md", "z.md"]);
    assert_eq!(top.folders, ["a", "ab"]);
    let a = store.list_folder(Scope::Private, WS, "a").unwrap().unwrap();
    assert_eq!(paths(&a.entries), ["a/1.md", "a/2.md"]);
    assert_eq!(a.folders, ["2", "日本"]);
    let none = store
        .list_folder(Scope::Private, WS, "nope")
        .unwrap()
        .unwrap();
    assert!(none.entries.is_empty() && none.folders.is_empty());
}

#[test]
fn changes_since_a_cursor_are_what_changed_and_no_more() {
    let (_dir, store) = open();
    store
        .write_index(
            Scope::Private,
            WS,
            &index(vec![
                entry("a.md", "1"),
                entry("b.md", "1"),
                entry("c.md", "1"),
            ]),
        )
        .unwrap();
    let since = |cursor: Option<&str>, limit| {
        store
            .changes_since(Scope::Private, WS, cursor, limit)
            .unwrap()
            .unwrap()
    };
    let first = since(None, 100);
    assert!(first.reset);
    assert_eq!(first.changed.len(), 3);
    assert_eq!(since(Some(&first.cursor), 100).cursor, first.cursor);

    // Synced again and unchanged: only the time moved.
    let mut later = entry("a.md", "1");
    later["syncedAt"] = json!(99);
    store
        .write_index(Scope::Private, WS, &index(vec![later, entry("b.md", "2")]))
        .unwrap();
    let next = since(Some(&first.cursor), 100);
    assert!(!next.reset);
    assert_eq!(paths(&next.changed), ["b.md"]);
    assert_eq!(next.removed, ["c.md"]);
    assert!(store
        .read_index(Scope::Private, WS)
        .unwrap()
        .unwrap()
        .contains("99"));

    // A page at a time loses nothing, though all of it was one write.
    let (mut cursor, mut seen) = (None::<String>, Vec::new());
    loop {
        let page = since(cursor.as_deref(), 1);
        seen.extend(paths(&page.changed));
        cursor = Some(page.cursor);
        if !page.more {
            break;
        }
    }
    seen.sort();
    assert_eq!(seen, ["a.md", "b.md"]);

    // Signed out and in again: an old cursor must not be continued from.
    store.clear_all().unwrap();
    store
        .write_index(Scope::Private, WS, &index(vec![entry("new.md", "1")]))
        .unwrap();
    assert!(since(Some(&next.cursor), 100).reset);
    assert!(since(Some("nonsense"), 100).reset);
}

#[test]
fn a_kept_title_goes_when_its_note_does() {
    let (_dir, store) = open();
    let head = |path: &str, etag: &str| Head {
        path: path.into(),
        etag: etag.into(),
        head: raw(json!({"heading": "T"})),
    };
    let kept = || {
        store
            .read_heads(Scope::Private, WS, "")
            .unwrap()
            .into_iter()
            .map(|h| h.path)
            .collect::<Vec<_>>()
    };
    let all = ["a/1.md", "a/2.md", "ab.md", "removed.md", "sealed.md"];
    store
        .write_index(
            Scope::Private,
            WS,
            &index(all.iter().map(|p| entry(p, "1")).collect()),
        )
        .unwrap();
    store
        .write_heads(Scope::Private, WS, &all.map(|p| head(p, "1")))
        .unwrap();
    store
        .write_heads(
            Scope::Private,
            WS,
            &[head("a/1.md", "old"), head("unlisted.md", "1")],
        )
        .unwrap();
    assert_eq!(kept(), all);
    assert_eq!(store.read_heads(Scope::Private, WS, "a").unwrap().len(), 2);

    store
        .remove_body(Scope::Private, WS, Slot::Current, "removed.md")
        .unwrap();
    let mut sealed = entry("sealed.md", "1");
    sealed["encrypted"] = json!(true);
    store
        .apply(
            Scope::Private,
            WS,
            &[raw(sealed), raw(entry("a/2.md", "2"))],
            &["ab.md".into()],
            None,
        )
        .unwrap();
    assert_eq!(kept(), ["a/1.md"]);
    store
        .write_heads(Scope::Private, WS, &[head("sealed.md", "1")])
        .unwrap();
    assert_eq!(kept(), ["a/1.md"]);
}

#[test]
fn clearing_leaves_no_words_in_the_files() {
    let (dir, store) = open();
    store
        .write_index(Scope::Private, WS, &index(vec![entry("PATHNAME.md", "1")]))
        .unwrap();
    store
        .write_body(
            Scope::Private,
            WS,
            Slot::Current,
            "PATHNAME.md",
            &record("PATHNAME.md", "1", &"NOTEWORDS ".repeat(5000)),
        )
        .unwrap();
    store
        .read_note(Scope::Private, WS, "PATHNAME.md")
        .unwrap()
        .unwrap();
    store.clear_all().unwrap();
    assert!(store.roots().unwrap().is_empty());
    for file in fs::read_dir(dir.path()).unwrap() {
        let bytes = fs::read(file.unwrap().path()).unwrap();
        for words in [&b"NOTEWORDS"[..], b"PATHNAME"] {
            assert!(!bytes.windows(words.len()).any(|w| w == words));
        }
    }
}

#[test]
fn an_unreadable_or_newer_copy_is_started_again() {
    let dir = tempdir().unwrap();
    fs::write(
        dir.path().join("notes.db"),
        b"not a database, only a copy of notes the server has",
    )
    .unwrap();
    let store = NotesStore::open(dir.path()).unwrap();
    store
        .write_index(Scope::Private, WS, &index(vec![]))
        .unwrap();
    drop(store);
    let db = rusqlite::Connection::open(dir.path().join("notes.db")).unwrap();
    db.pragma_update(None, "user_version", 99).unwrap();
    drop(db);
    assert!(NotesStore::open(dir.path())
        .unwrap()
        .roots()
        .unwrap()
        .is_empty());
}

#[test]
fn what_is_not_a_note_is_kept_as_it_was_given() {
    let (_dir, store) = open();
    for (slot, text) in [
        (Slot::Lists, "{\"v\":1}"),
        (Slot::Pictures, "data:image/png;base64,AA=="),
        (Slot::Current, "not json"),
    ] {
        store
            .write_body(Scope::Private, WS, slot, "x", text)
            .unwrap();
        assert_eq!(
            store
                .read_body(Scope::Private, WS, slot, "x")
                .unwrap()
                .as_deref(),
            Some(text)
        );
    }
    for bad in [
        "",
        "[]",
        "{}",
        "{\"entries\":[]}",
        "{\"v\":1,\"entries\":[{}]}",
    ] {
        assert!(store.write_index(Scope::Private, WS, bad).is_err(), "{bad}");
    }
    assert_eq!(
        store.read_index(Scope::Private, WS).unwrap(),
        None,
        "a refused list left nothing"
    );
}
