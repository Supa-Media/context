use context_offline_store::Stores;
use serde_json::{json, Value};
use tempfile::tempdir;

#[test]
fn every_method_the_page_can_call_is_answered_and_nothing_else_is() {
    let dir = tempdir().unwrap();
    let stores = Stores::open(dir.path()).unwrap();
    let call = |asked: Value| stores.call(asked).map_err(|e| e.to_string());
    let at = json!({ "scope": "private", "workspaceId": "ws1", "slot": "current", "path": "a.md" });
    let with = |name: &str, more: Value| {
        let mut asked = at.clone();
        asked["call"] = name.into();
        let more = more.as_object().unwrap().clone();
        asked.as_object_mut().unwrap().extend(more);
        call(asked)
    };
    let row = json!({ "path": "a.md", "etag": "e1", "body": true });
    let index = json!({ "v": 1, "entries": [row] }).to_string();
    let record = r#"{"path":"a.md","etag":"e1","text":"words"}"#;
    assert_eq!(
        with("writeIndex", json!({ "json": index })),
        Ok(Value::Null)
    );
    assert_eq!(
        with("writeBody", json!({ "text": record })),
        Ok(Value::Null)
    );
    assert_eq!(with("readBody", json!({})), Ok(json!(record)));
    assert!(with("readIndex", json!({}))
        .unwrap()
        .as_str()
        .unwrap()
        .contains("a.md"));
    let more = json!({ "path": "b.md", "etag": "e2", "body": false });
    let change = json!({ "put": [more], "remove": ["a.md"], "meta": null });
    assert_eq!(with("applyIndex", change), Ok(json!(true)));
    let left = with("readIndex", json!({})).unwrap();
    assert!(left.as_str().unwrap().contains("b.md") && !left.as_str().unwrap().contains("a.md"));
    let back = json!({ "put": [row], "remove": ["b.md"], "meta": "{\"v\":1}" });
    assert_eq!(with("applyIndex", back), Ok(json!(true)));
    let note = with("readNote", json!({})).unwrap();
    assert_eq!((&note["text"], &note["entry"]), (&json!("words"), &row));
    assert_eq!(
        call(json!({ "call": "roots" })),
        Ok(json!([{ "scope": "private", "workspaceId": "ws1" }]))
    );
    with("removeBody", json!({})).unwrap();
    assert_eq!(with("readBody", json!({})), Ok(Value::Null));
    assert_eq!(with("forgetWorkspace", json!({})), Ok(Value::Null));
    assert_eq!(call(json!({ "call": "clearAll" })), Ok(Value::Null));

    let set =
        |value: Value| call(json!({ "call": "setUnsent", "key": "k", "value": value, "at": 5 }));
    set(json!("typed")).unwrap();
    assert_eq!(
        call(json!({ "call": "unsentRows" })),
        Ok(json!([{ "key": "k", "value": "typed", "at": 5 }]))
    );
    set(Value::Null).unwrap();
    assert_eq!(
        call(json!({ "call": "unsentRows" })),
        Ok(json!([{ "key": "k", "value": null, "at": 5 }]))
    );
    call(json!({ "call": "forgetUnsent", "key": "k" })).unwrap();
    assert_eq!(call(json!({ "call": "unsentRows" })), Ok(json!([])));

    for bad in [
        json!(null),
        json!({}),
        json!({ "call": "SECRET" }),
        json!({ "call": "readBody", "scope": "SECRET", "workspaceId": "w", "slot": "current", "path": "p" }),
        json!({ "call": "forgetUnsent" }),
    ] {
        assert_eq!(
            call(bad),
            Err("invalid request: not a call this store has".into())
        );
    }

    // The page's own list of names, each of which was called above.
    let page = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../packages/desktop-bridge/src/offlineStore.ts"
    );
    let page = std::fs::read_to_string(page).unwrap();
    let names = page
        .split("const METHODS = [")
        .nth(1)
        .unwrap()
        .split(']')
        .next()
        .unwrap();
    let here = include_str!("call.rs");
    for name in names.split('"').skip(1).step_by(2) {
        assert!(here.contains(&format!("\"{name}\"")), "{name}");
    }
}
