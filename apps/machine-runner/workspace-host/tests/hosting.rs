use context_engine::{Engine, Role};
use serde_json::{json, Value};
use workspace_host::{Host, Request};

fn request<'a>(grant: &'a str, command: &'a str) -> Request<'a> {
    Request {
        request_id: "req-1",
        actor: "reader",
        workspace: "notes",
        machine: "laptop",
        grant,
        command,
    }
}

fn create(engine: &mut Engine, fields: Value) -> String {
    engine
        .execute(Role::Owner, serde_json::from_value(fields).unwrap())
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .into()
}

#[test]
fn local_consent_binds_actor_machine_and_workspace_until_revoked_or_disconnected() {
    let dir = tempfile::tempdir().unwrap();
    assert!(Host::open(dir.path(), "laptop", "notes").is_err());
    assert!(!dir.path().join("workspace.sqlite").exists());
    Engine::open(dir.path()).unwrap();
    let (mut host, consent) = Host::open(dir.path(), "laptop", "notes").unwrap();
    let list = r#"{"op":"list"}"#;
    assert!(consent.approve("").is_none());
    assert_eq!(host.handle(request("job-grant", list)), (403, Value::Null));
    let grant = consent.approve("reader").unwrap();
    let good = request(&grant, list);
    for wrong in [
        Request {
            actor: "owner",
            ..good
        },
        Request {
            machine: "desktop",
            ..good
        },
        Request {
            workspace: "other",
            ..good
        },
        Request {
            grant: "job-grant",
            ..good
        },
    ] {
        assert_eq!(host.handle(wrong), (403, Value::Null));
    }
    assert_eq!(
        host.handle(Request {
            request_id: "",
            ..good
        })
        .0,
        400
    );
    assert_eq!(host.handle(good).0, 200);
    consent.clone().revoke();
    assert!(!consent.allowed("reader", &grant));
    assert_eq!(host.handle(good), (403, Value::Null));
    let fresh = consent.approve("reader").unwrap();
    assert_ne!(fresh, grant);
    assert_eq!(host.handle(good), (403, Value::Null));
    assert_eq!(host.handle(request(&fresh, list)).0, 200);
    drop(host);
    assert!(!consent.allowed("reader", &fresh));
    assert!(consent.approve("reader").is_none());
    let (mut next, _) = Host::open(dir.path(), "laptop", "notes").unwrap();
    assert_eq!(next.handle(request(&fresh, list)), (403, Value::Null));
}

#[test]
fn guest_visibility_is_live_and_never_includes_private_descendants() {
    let dir = tempfile::tempdir().unwrap();
    let mut owner = Engine::open(dir.path()).unwrap();
    let (mut host, consent) = Host::open(dir.path(), "laptop", "notes").unwrap();
    let grant = consent.approve("reader").unwrap();
    let folder = create(
        &mut owner,
        json!({"op":"create","kind":"folder","name":"hidden","private":true}),
    );
    let child = create(
        &mut owner,
        json!({"op":"create","kind":"note","name":"child.md","parent":folder,"markdown":"sample hidden"}),
    );
    let note = create(
        &mut owner,
        json!({"op":"create","kind":"note","name":"visible.md","markdown":"sample visible"}),
    );
    let mut run = |cmd: Value| host.handle(request(&grant, &cmd.to_string()));
    for cmd in [json!({"op":"list"}), json!({"op":"query","text":"sample"})] {
        let (status, data) = run(cmd);
        assert_eq!(status, 200);
        assert_eq!(data["result"].as_array().unwrap().len(), 1);
        assert_eq!(data["result"][0]["id"], note);
    }
    let read = json!({"op":"read","id":note});
    assert_eq!(run(read.clone()).1["result"]["markdown"], "sample visible");
    owner
        .execute(
            Role::Owner,
            serde_json::from_value(
                json!({"op":"move","id":note,"expected":1,"parent":folder,"name":"moved.md"}),
            )
            .unwrap(),
        )
        .unwrap();
    for cmd in [
        read,
        json!({"op":"read","id":child}),
        json!({"op":"read","id":"missing"}),
        json!({"op":"list","parent":folder}),
        json!({"op":"query","text":"sample","folder":folder}),
    ] {
        assert_eq!(run(cmd), (404, Value::Null));
    }
    assert_eq!(
        run(json!({"op":"query","text":"sample"})),
        (200, json!({"result":[]}))
    );
}

#[test]
fn only_closed_guest_commands_are_accepted() {
    let dir = tempfile::tempdir().unwrap();
    Engine::open(dir.path()).unwrap();
    let (mut host, consent) = Host::open(dir.path(), "laptop", "notes").unwrap();
    let grant = consent.approve("reader").unwrap();
    for command in [
        json!({"op":"create","kind":"note","name":"added.md"}),
        json!({"op":"history","id":"x"}),
        json!({"op":"reindex"}),
        json!({"op":"query","text":"  "}),
        json!({"op":"query"}),
    ] {
        assert_eq!(
            host.handle(request(&grant, &command.to_string())),
            (403, Value::Null)
        );
    }
    for cmd in [
        r#"{"op":"list","role":"owner"}"#,
        r#"{"op":"assign"}"#,
        r#"{"op":"list","path":"/"}"#,
    ] {
        assert_eq!(host.handle(request(&grant, cmd)), (400, Value::Null));
    }
    assert_eq!(
        host.handle(request(&grant, &" ".repeat(65537))),
        (413, Value::Null)
    );
    assert_eq!(
        host.handle(request(&grant, r#"{"op":"list"}"#)),
        (200, json!({"result":[]}))
    );
}

#[test]
fn replacing_a_reader_invalidates_the_previous_grant_even_on_the_same_device() {
    let dir = tempfile::tempdir().unwrap();
    Engine::open(dir.path()).unwrap();
    assert!(Host::open(dir.path(), "", "notes").is_err());
    assert!(Host::open(dir.path(), "laptop", " ").is_err());
    let (mut host, consent) = Host::open(dir.path(), "laptop", "notes").unwrap();
    let (mut another, other) = Host::open(dir.path(), "laptop", "other").unwrap();
    let first = consent.approve("reader").unwrap();
    other.approve("reader").unwrap();
    let req = request(&first, r#"{"op":"list"}"#);
    assert_eq!(
        another.handle(Request {
            workspace: "other",
            ..req
        }),
        (403, Value::Null)
    );
    let replacement = consent.approve("second").unwrap();
    assert_eq!(host.handle(req), (403, Value::Null));
    assert_eq!(
        host.handle(Request {
            grant: &replacement,
            ..req
        }),
        (403, Value::Null)
    );
    assert_eq!(
        host.handle(Request {
            actor: "second",
            grant: &replacement,
            ..req
        })
        .0,
        200
    );
}

#[test]
fn sharing_one_explicit_root_never_opens_its_siblings_or_private_descendants() {
    let dir = tempfile::tempdir().unwrap();
    let mut db = Engine::open(dir.path()).unwrap();
    let root = create(
        &mut db,
        json!({"op":"create","kind":"folder","name":"Selected","private":true}),
    );
    let secret = create(
        &mut db,
        json!({"op":"create","kind":"folder","name":"Hidden","private":true,"parent":root}),
    );
    let outside = create(
        &mut db,
        json!({"op":"create","kind":"folder","name":"Outside"}),
    );
    let mut add = |parent: &str| {
        create(
            &mut db,
            json!({"op":"create","kind":"note","name":"Note.md","parent":parent,"markdown":"sample"}),
        )
    };
    let visible = add(&root);
    let hidden = add(&secret);
    let sibling = add(&outside);
    let (mut host, control) = Host::selected(
        Engine::open_read_only(dir.path()).unwrap(),
        "laptop",
        "notes",
        [root.clone()].into(),
    )
    .unwrap();
    let grant = control.approve("reader").unwrap();
    let mut call = |cmd: Value| host.handle(request(&grant, &cmd.to_string()));
    let list = call(json!({"op":"list"})).1;
    assert_eq!(list["result"].as_array().unwrap().len(), 1);
    assert_eq!(list["result"][0]["id"], root);
    assert_eq!(
        call(json!({"op":"list","parent":root})).1["result"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    for id in [hidden, secret, sibling, outside.clone()] {
        assert_eq!(call(json!({"op":"read","id":id})).0, 404);
        assert_eq!(call(json!({"op":"list","parent":id})).0, 404);
    }
    let matches = call(json!({"op":"query","text":"sample"})).1;
    assert_eq!(matches["result"].as_array().unwrap().len(), 1);
    assert_eq!(matches["result"][0]["id"], visible);
    assert_eq!(call(json!({"op":"read","id":visible})).0, 200);
    db.execute(
        Role::Owner,
        serde_json::from_value(
            json!({"op":"move","id":visible,"name":"Moved.md","parent":outside,"expected":1}),
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(call(json!({"op":"read","id":visible})).0, 404);
    control.revoke();
    assert_eq!(call(json!({"op":"list"})).0, 403);
}
