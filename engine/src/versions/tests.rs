use crate::{Engine, Error, Role};
use serde_json::{json, Value};

fn run(engine: &mut Engine, role: Role, command: Value) -> crate::Result<Value> {
    engine.execute(role, serde_json::from_value(command).unwrap())
}

#[test]
fn a_notes_saves_are_listed_newest_first_and_one_is_read_whole() {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    let made = run(
        &mut e,
        Role::Owner,
        json!({"op":"create","kind":"note","name":"a.md","markdown":"one\n\ntwo"}),
    )
    .unwrap();
    let id = made["id"].as_str().unwrap().to_owned();
    run(
        &mut e,
        Role::Owner,
        json!({"op":"save","id":id,"expected":1,"markdown":"gone"}),
    )
    .unwrap();
    let list = json!({"op":"versions","id":id});
    let saves = run(&mut e, Role::Owner, list.clone()).unwrap();
    assert_eq!(saves.as_array().unwrap().len(), 2);
    assert_eq!(saves[0]["version"], 2);
    assert_eq!(
        (&saves[1]["lines"], &saves[1]["characters"]),
        (&json!(2), &json!(8))
    );
    assert!(saves[1]["at"].as_i64().unwrap() > 1_700_000_000_000);
    let one = json!({"op":"versions","id":id,"revision":1});
    assert_eq!(
        run(&mut e, Role::Owner, one.clone()).unwrap()["markdown"],
        "one\n\ntwo"
    );
    let none = json!({"op":"versions","id":id,"revision":9});
    assert!(matches!(
        run(&mut e, Role::Owner, none),
        Err(Error::NotFound)
    ));
    for command in [list.clone(), one] {
        assert!(matches!(
            run(&mut e, Role::Guest, command),
            Err(Error::Forbidden)
        ));
    }
    // What arrives from somewhere else says nothing of when.
    super::undated(&e.db).unwrap();
    assert_eq!(
        run(&mut e, Role::Owner, list).unwrap()[0]["at"],
        Value::Null
    );
}
