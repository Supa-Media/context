use crate::{Engine, Error, Role};
use serde_json::{json, Value};

fn run(engine: &mut Engine, command: Value) -> crate::Result<Value> {
    engine.execute(Role::Owner, serde_json::from_value(command).unwrap())
}
fn world() -> (tempfile::TempDir, Engine, String) {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    let made = run(
        &mut e,
        json!({"op":"create","kind":"note","name":"a.md","markdown":"one"}),
    )
    .unwrap();
    let id = made["id"].as_str().unwrap().to_owned();
    (dir, e, id)
}
fn typed(id: &str, expected: i64, from: i64, words: Option<&str>) -> Value {
    json!({"op":"together_save","id":id,"expected":expected,"from":from,"etag":format!("c2.doc.r{from}"),
        "document":"doc","record":format!("record {from}"),"markdown":words})
}
fn count(e: &Engine) -> i64 {
    e.db.query_row("SELECT COUNT(*) FROM revisions", [], |r| r.get(0))
        .unwrap()
}

#[test]
fn words_and_record_land_together_and_only_over_what_they_were_made_from() {
    let (_dir, mut e, id) = world();
    let read = |e: &mut Engine| run(e, json!({"op":"together_read","id":id})).unwrap();
    let first = read(&mut e);
    assert_eq!(
        (&first["markdown"], &first["from"], &first["record"]),
        (&json!("one"), &json!(0), &Value::Null)
    );
    assert_eq!(
        run(&mut e, json!({"op":"read","id":id})).unwrap()["together"],
        Value::Null
    );
    run(&mut e, typed(&id, 1, 0, None)).unwrap();
    assert_eq!(
        run(&mut e, json!({"op":"read","id":id})).unwrap()["together"],
        "c2.doc.r0"
    );
    let node = run(&mut e, typed(&id, 1, 1, Some("two"))).unwrap();
    assert_eq!(node["version"], 2);
    // Another record since, or other words since: neither half lands.
    for stale in [typed(&id, 2, 1, Some("x")), typed(&id, 1, 2, Some("x"))] {
        assert!(matches!(run(&mut e, stale), Err(Error::Conflict(_))));
    }
    let now = read(&mut e);
    assert_eq!(
        (&now["markdown"], &now["from"], &now["record"]),
        (&json!("two"), &json!(2), &json!("record 1"))
    );
}

#[test]
fn a_move_keeps_the_version_people_type_on_and_other_words_end_it() {
    let (_dir, mut e, id) = world();
    run(&mut e, typed(&id, 1, 0, None)).unwrap();
    run(
        &mut e,
        json!({"op":"move","id":id,"expected":1,"parent":null,"name":"b.md"}),
    )
    .unwrap();
    let brief = json!({"op":"together_read","id":id,"brief":true});
    let seen = run(&mut e, brief.clone()).unwrap();
    assert_eq!(seen["document"], "doc");
    assert!(seen.get("markdown").is_none() && seen.get("record").is_none());
    // Moved, and found by its document; any other name is asked by itself.
    let by = |ask: Value, e: &mut Engine| {
        let mut ask = ask;
        ask["op"] = json!("together_read");
        run(e, ask).map(|found| found["node"]["id"].clone())
    };
    for ask in [
        json!({"path":"a.md","document":"doc"}),
        json!({"path":"b.md","document":"gone"}),
        json!({"path":"b.md"}),
    ] {
        assert_eq!(by(ask, &mut e).unwrap(), json!(id));
    }
    assert!(matches!(
        by(json!({"path":"a.md"}), &mut e),
        Err(Error::NotFound)
    ));
    run(
        &mut e,
        json!({"op":"save","id":id,"expected":2,"markdown":"other"}),
    )
    .unwrap();
    assert_eq!(
        run(&mut e, json!({"op":"read","id":id})).unwrap()["together"],
        Value::Null
    );
    // The record is still there to put the other words into.
    assert_eq!(
        run(&mut e, json!({"op":"together_read","id":id})).unwrap()["from"],
        1
    );
}

#[test]
fn typing_is_one_version_for_a_while_and_never_replaces_anybody_elses() {
    let (_dir, mut e, id) = world();
    run(&mut e, typed(&id, 1, 0, Some("two"))).unwrap();
    run(&mut e, typed(&id, 2, 1, Some("three"))).unwrap();
    run(&mut e, typed(&id, 3, 2, Some("four"))).unwrap();
    assert_eq!(count(&e), 2);
    // Saved plainly: a version of its own, before and after.
    run(
        &mut e,
        json!({"op":"save","id":id,"expected":4,"markdown":"five"}),
    )
    .unwrap();
    run(&mut e, typed(&id, 5, 3, Some("six"))).unwrap();
    assert_eq!(count(&e), 4);
    e.db.execute("UPDATE together SET since=since-301", [])
        .unwrap();
    run(&mut e, typed(&id, 6, 4, Some("seven"))).unwrap();
    assert_eq!(count(&e), 5);
    assert_eq!(
        run(&mut e, json!({"op":"history","id":id})).unwrap(),
        json!([7, 6, 5, 4, 1])
    );
    // Taken into the document by whoever looks first, and then typed on: still theirs.
    run(
        &mut e,
        json!({"op":"save","id":id,"expected":7,"markdown":"an app's"}),
    )
    .unwrap();
    run(&mut e, typed(&id, 8, 5, None)).unwrap();
    run(&mut e, typed(&id, 8, 6, Some("typed on"))).unwrap();
    assert_eq!(
        run(&mut e, json!({"op":"history","id":id})).unwrap(),
        json!([9, 8, 7, 6, 5, 4, 1])
    );
}

#[test]
fn a_reader_starts_a_document_and_only_an_editor_changes_words() {
    let (_dir, mut e, id) = world();
    crate::people::init(&e.db).unwrap();
    e.db.execute("INSERT INTO placed(id,parent,own) VALUES(?1,NULL,1)", [&id])
        .unwrap();
    let rules = |level: u8| {
        serde_json::from_value(json!({"who":"p","set":{id.as_str():[level,"team"]}})).unwrap()
    };
    let nobody = serde_json::from_value(json!({"who":"q","set":{}})).unwrap();
    for op in ["together_read", "together_save"] {
        let mut ask = typed(&id, 1, 0, None);
        if op == "together_read" {
            ask = json!({"op":op,"path":"a.md"});
        }
        assert!(matches!(e.execute_for(&nobody, ask), Err(Error::NotFound)));
    }
    assert!(matches!(
        e.execute_for(&rules(1), typed(&id, 1, 0, Some("no"))),
        Err(Error::Forbidden)
    ));
    let made = e.execute_for(&rules(1), typed(&id, 1, 0, None)).unwrap();
    assert_eq!(made["editable"], false);
    let made = e
        .execute_for(&rules(2), typed(&id, 1, 1, Some("yes")))
        .unwrap();
    assert_eq!(made["version"], 2);
    let read = e
        .execute_for(&rules(1), json!({"op":"together_read","id":id}))
        .unwrap();
    assert_eq!(read["markdown"], "yes");
    e.still = true;
    assert!(matches!(
        e.execute_for(&rules(2), typed(&id, 2, 2, Some("late"))),
        Err(Error::Conflict(_))
    ));
}

#[test]
fn a_note_that_arrives_again_and_one_that_goes_take_the_record_with_them() {
    let (_dir, mut e, id) = world();
    run(&mut e, typed(&id, 1, 0, None)).unwrap();
    e.take(&[(id.clone(), "from the cloud".into())]).unwrap();
    assert_eq!(
        run(&mut e, json!({"op":"together_read","id":id})).unwrap()["record"],
        Value::Null
    );
    run(&mut e, typed(&id, 1, 0, None)).unwrap();
    run(&mut e, json!({"op":"delete","id":id,"expected":1})).unwrap();
    let left: i64 =
        e.db.query_row("SELECT COUNT(*) FROM together", [], |r| r.get(0))
            .unwrap();
    assert_eq!(left, 0);
}
