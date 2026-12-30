//! The desktop owner and the runner act on a single Device in these tests.
use context_engine::{device::Device, Error};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Barrier},
    thread,
};
use workspace_host::{Host, Request};

fn call(host: &mut Host, grant: &str, command: Value) -> (u16, Value) {
    host.handle(Request {
        request_id: "request",
        actor: "editor",
        workspace: "team",
        machine: "mac",
        grant,
        command: &command.to_string(),
    })
}

#[test]
fn simultaneous_local_and_remote_saves_have_one_winner_and_one_revision() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = Device::new(dir.path().join("spaces"));
    let workspace = device.create("Studio", None).unwrap();
    let other = device.create("Other", None).unwrap();
    let welcome = device.execute(&workspace, json!({"op":"list"})).unwrap()[0].clone();
    let id = welcome["id"].as_str().unwrap();
    let engine = device.writer(&workspace).unwrap();
    let (mut host, control) =
        Host::editable(engine.clone(), "mac", "team", [id.to_owned()].into()).unwrap();
    let grant = control.approve("editor").unwrap();
    let original = Arc::downgrade(&engine);
    drop(engine);
    // Only the runner keeps the original writer alive while the owner switches spaces.
    let second = device.writer(&other).unwrap();
    assert!(!Arc::ptr_eq(&original.upgrade().unwrap(), &second));
    assert!(Arc::ptr_eq(
        &original.upgrade().unwrap(),
        &device.writer(&workspace).unwrap()
    ));

    let save = |markdown: &str| json!({"op":"save","id":id,"markdown":markdown,"expected":1});
    let barrier = Barrier::new(2);
    let winner = thread::scope(|threads| {
        let remote = threads.spawn(|| {
            barrier.wait();
            call(&mut host, &grant, save("remote"))
        });
        barrier.wait();
        let local = device.execute(&workspace, save("local"));
        let (status, body) = remote.join().unwrap();
        match local {
            Ok(node) => {
                assert_eq!(node["version"], 2);
                assert_eq!(status, 409);
                "local"
            }
            Err(Error::Conflict(_)) => {
                assert_eq!(status, 200);
                assert_eq!(body["result"]["version"], 2);
                "remote"
            }
            other => panic!("unexpected result: {other:?}"),
        }
    });
    assert_eq!(
        device
            .execute(&workspace, json!({"op":"history","id":id}))
            .unwrap(),
        json!([2, 1])
    );
    let read = json!({"op":"read","id":id});
    assert_eq!(
        call(&mut host, &grant, read.clone()).1["result"]["markdown"],
        winner
    );
    control.revoke();
    assert_eq!(
        call(
            &mut host,
            &grant,
            json!({"op":"save","id":id,"expected":2,"markdown":"late"})
        )
        .0,
        403
    );
    drop(host);
    drop(device);
    let mut reopened = Device::new(dir.path().join("spaces"));
    assert_eq!(
        reopened.execute(&workspace, read).unwrap()["markdown"],
        winner
    );
}

#[test]
fn edits_stay_inside_live_selection_and_cannot_manage_access() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = Device::new(dir.path().join("spaces"));
    let ws = device.create("Studio", None).unwrap();
    let mut add = |cmd| {
        device.execute(&ws, cmd).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let root = add(json!({"op":"create","kind":"folder","name":"Team","private":true}));
    let single = add(json!({"op":"create","kind":"note","name":"Single","private":true}));
    let hidden =
        add(json!({"op":"create","kind":"folder","parent":root,"name":"Private","private":true}));
    let secret = add(json!({"op":"create","kind":"note","parent":hidden,"name":"Secret"}));
    let outside = add(json!({"op":"create","kind":"folder","name":"Other"}));
    let sibling = add(json!({"op":"create","kind":"note","parent":outside,"name":"Sibling"}));

    let roots = [root.clone(), single.clone()];
    let engine = device.writer(&ws).unwrap();
    let (mut read_only, read_ctl) =
        Host::selected_writer(engine.clone(), "mac", "team", roots.clone().into()).unwrap();
    let reader = read_ctl.approve("editor").unwrap();
    let (mut host, ctl) = Host::editable(engine, "mac", "team", roots.into()).unwrap();
    let grant = ctl.approve("editor").unwrap();
    let mut run = |cmd: Value| call(&mut host, &grant, cmd);
    let create =
        json!({"op":"create","kind":"note","parent":root,"name":"Demo.md","markdown":"first"});
    assert_eq!(call(&mut read_only, &reader, create.clone()).0, 403);
    let (status, data) = run(create.clone());
    assert_eq!(status, 200);
    let note = &data["result"]["id"];
    assert_eq!(run(create).0, 409);
    let folder = run(json!({"op":"create","kind":"folder","parent":root,"name":"Tasks"})).1
        ["result"]["id"]
        .clone();
    assert!(folder.is_string());
    for cmd in [
        json!({"op":"create","kind":"note","name":"No parent"}),
        json!({"op":"create","kind":"note","parent":root,"name":"No","private":true}),
        json!({"op":"create","kind":"note","parent":outside,"name":"No"}),
        json!({"op":"delete","id":root,"expected":1}),
        json!({"op":"delete","id":single,"expected":1}),
        json!({"op":"move","id":single,"expected":1,"parent":root,"name":"No"}),
        json!({"op":"move","id":folder,"expected":1,"parent":root,"name":"No"}),
        json!({"op":"move","id":note,"expected":1,"parent":hidden,"name":"No"}),
        json!({"op":"move","id":note,"expected":1,"parent":outside,"name":"No"}),
        json!({"op":"move","id":note,"expected":1,"name":"No"}),
        json!({"op":"move","id":sibling,"expected":1,"parent":root,"name":"No"}),
        json!({"op":"save","id":secret,"expected":1,"markdown":"No"}),
        json!({"op":"delete","id":secret,"expected":1}),
    ] {
        assert_eq!(run(cmd), (404, Value::Null));
    }
    for command in [
        json!({"op":"save","id":note,"markdown":"Missing version"}),
        json!({"op":"delete","id":note}),
        json!({"op":"move","id":note,"parent":folder,"name":"No"}),
        json!({"op":"save","id":note,"expected":1,"private":false,"markdown":"No"}),
    ] {
        assert_eq!(run(command), (400, Value::Null));
    }
    for command in [
        json!({"op":"history","id":note}),
        json!({"op":"restore","id":note,"expected":1,"revision":1}),
        json!({"op":"patch","id":note,"expected":1,"properties":{}}),
        json!({"op":"reindex"}),
    ] {
        assert_eq!(run(command), (403, Value::Null));
    }
    let edit = json!({"op":"save","id":note,"expected":1,"markdown":"needle"});
    assert_eq!(call(&mut read_only, &reader, edit.clone()).0, 403);
    assert_eq!(run(edit.clone()).1["result"]["version"], 2);
    assert_eq!(run(edit).0, 409);
    assert_eq!(
        run(json!({"op":"query","text":"needle"})).1["result"][0]["id"],
        *note
    );
    let mut mv = json!({"op":"move","id":note,"parent":folder,"expected":1,"name":"Next.md"});
    assert_eq!(run(mv.clone()).0, 409);
    mv["expected"] = json!(2);
    assert_eq!(run(mv).1["result"]["path"], "Team/Tasks/Next.md");
    assert_eq!(run(json!({"op":"delete","id":note,"expected":2})).0, 409);
    assert_eq!(
        run(json!({"op":"delete","id":note,"expected":3})).1["result"],
        json!({"deleted":note})
    );
    assert_eq!(
        run(json!({"op":"query","text":"needle"})).1["result"],
        json!([])
    );
    assert_eq!(
        run(json!({"op":"save","id":single,"expected":1,"markdown":"fresh"})).0,
        200
    );
    device
        .execute(
            &ws,
            json!({"op":"move","id":single,"parent":outside,"expected":2,"name":"Single"}),
        )
        .unwrap();
    assert_eq!(
        run(json!({"op":"save","id":single,"expected":3,"markdown":"No"})).0,
        404
    );
    assert_eq!(
        device
            .execute(&ws, json!({"op":"read","id":single}))
            .unwrap()["markdown"],
        "fresh"
    );
}

#[test]
fn losing_consent_before_commit_rolls_back_body_version_and_search() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = Device::new(dir.path().join("spaces"));
    let ws = device.create("Studio", None).unwrap();
    let id = device.execute(&ws, json!({"op":"list"})).unwrap()[0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let writer = device.writer(&ws).unwrap();
    let mut db = writer.lock().unwrap();
    let roots = [id.clone()].into();
    let save = json!({"op":"save","id":id,"expected":1,"markdown":"rejected"});
    let result = db.write_shared(&roots, serde_json::from_value(save).unwrap(), || {
        Err::<(), _>(Error::Forbidden)
    });
    assert!(matches!(result, Err(Error::Forbidden)));
    drop(db);
    assert_eq!(
        device
            .execute(&ws, json!({"op":"history","id":id}))
            .unwrap(),
        json!([1])
    );
    assert_eq!(
        device
            .execute(&ws, json!({"op":"query","text":"rejected"}))
            .unwrap(),
        json!([])
    );
    assert_eq!(
        device.execute(&ws, json!({"op":"read","id":id})).unwrap()["node"]["version"],
        1
    );
}
