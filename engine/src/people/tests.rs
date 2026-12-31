use super::*;
use crate::{
    device::Device,
    moves::{etag, Item},
};

/// A workspace that came from the cloud: `team` open to everybody, `few` to a list, `mine` to nobody.
struct World {
    _dir: tempfile::TempDir,
    device: Device,
}

fn item(id: &str, path: &str, team: bool) -> Item {
    let note = path.ends_with(".md");
    Item {
        id: id.into(),
        path: path.into(),
        kind: if note { "note" } else { "folder" }.into(),
        etag: note.then(|| etag(id)),
        size: 0,
        team,
    }
}

fn world() -> World {
    let dir = tempfile::tempdir().unwrap();
    let mut device = Device::new(dir.path().into());
    device.account(Some("a")).unwrap();
    let server = device.reserve("ws").unwrap();
    let items = [
        item("team", "team", true),
        item("open", "team/open.md", true),
        item("held", "team/held.md", false),
        item("more", "more", true),
        item("few", "few", false),
        item("list", "few/list.md", false),
        item("mine", "mine", false),
        item("secret", "mine/secret.md", false),
        item("lone", "mine/lone.md", true),
    ];
    let mut copy = device.moving("ws").unwrap();
    let texts: Vec<_> = copy
        .place(&items)
        .unwrap()
        .into_iter()
        .map(|id| (id.clone(), id))
        .collect();
    copy.take(&texts).unwrap();
    drop(copy);
    device.publish("ws", &server, "Team", "team").unwrap();
    World { _dir: dir, device }
}

/// What the workspace object sends for somebody who may edit, on the list of `few` or not.
fn rules(level: u8, few: bool) -> Rules {
    let few = if few { level } else { 0 };
    serde_json::from_value(json!({"set":{
        "team":[level,"team"],"more":[level,"team"],"held":[0,"private"],
        "few":[few,"few"],"mine":[0,"private"],"lone":[level,"team"],
    }}))
    .unwrap()
}

impl World {
    fn ask(&mut self, rules: &Rules, command: Value) -> Result<Value> {
        self.device.execute_for("ws", rules, command)
    }
    fn own(&mut self, command: Value) -> Value {
        self.device.execute_hosted("ws", command).unwrap()
    }
    fn share(&mut self, shared: Value) {
        self.device
            .share("ws", &serde_json::from_value(shared).unwrap())
            .unwrap();
    }
    fn paths(&mut self, rules: &Rules, command: Value) -> Vec<String> {
        let found = self.ask(rules, command).unwrap();
        let nodes = found.as_array().unwrap().iter();
        nodes.map(|n| n["path"].as_str().unwrap().into()).collect()
    }
    fn reads(&mut self, rules: &Rules, id: &Value) -> bool {
        let found = self.ask(rules, json!({"op":"read","id":id}));
        assert!(found.is_ok() || found.is_err_and(|e| e.code() == "not_found"));
        self.ask(rules, json!({"op":"read","id":id})).is_ok()
    }
}

fn code(answer: Result<Value>) -> &'static str {
    answer.unwrap_err().code()
}

#[test]
fn a_member_sees_what_the_settings_open_and_no_sign_of_the_rest() {
    let mut w = world();
    let member = rules(1, false);
    assert_eq!(
        w.paths(&member, json!({"op":"list"})),
        ["mine", "more", "team"]
    );
    assert_eq!(
        w.paths(&member, json!({"op":"list","parent":"team"})),
        ["team/open.md"]
    );
    // The way to a note shared by itself, with nothing said of what is beside it.
    assert_eq!(
        w.paths(&member, json!({"op":"list","parent":"mine"})),
        ["mine/lone.md"]
    );
    assert_eq!(
        w.paths(&member, json!({"op":"query"})),
        ["mine/lone.md", "team/open.md"]
    );
    for word in ["secret", "held", "list"] {
        assert!(w
            .paths(&member, json!({"op":"query","text":word}))
            .is_empty());
    }
    // One closed, one guessed and one that never was are the same answer.
    for id in ["secret", "held", "list", "nothing"] {
        assert_eq!(
            code(w.ask(&member, json!({"op":"read","id":id}))),
            "not_found"
        );
        let save = json!({"op":"save","id":id,"expected":1,"markdown":"x"});
        assert_eq!(code(w.ask(&rules(2, false), save)), "not_found");
        let list = json!({"op":"list","parent":id});
        assert_eq!(code(w.ask(&member, list)), "not_found");
        let query = json!({"op":"query","folder":id});
        assert_eq!(code(w.ask(&member, query)), "not_found");
    }
    for path in ["mine/secret.md", "few", "few/list.md", "absent"] {
        let found = w.ask(&member, json!({"op":"find","path":path})).unwrap();
        assert_eq!(found, Value::Null, "{path}");
    }
    assert!(w.reads(&rules(1, true), &json!("list")));
    // No settings at all, as for somebody taken out of the workspace: nothing.
    let nobody = Rules::default();
    assert!(w.paths(&nobody, json!({"op":"list"})).is_empty());
    assert!(!w.reads(&nobody, &json!("open")));
}

#[test]
fn a_viewer_changes_nothing_and_an_editor_only_what_is_open_to_them() {
    let mut w = world();
    let (viewer, editor) = (rules(1, false), rules(2, false));
    let changes = [
        json!({"op":"save","id":"open","expected":1,"markdown":"x"}),
        json!({"op":"create","parent":"team","name":"n.md","kind":"note","markdown":"x"}),
        json!({"op":"move","id":"open","expected":1,"parent":"more","name":"open.md"}),
        json!({"op":"trash","id":"open","expected":1}),
    ];
    for change in &changes {
        assert_eq!(code(w.ask(&viewer, change.clone())), "forbidden");
    }
    for change in changes {
        // One at a time on a fresh workspace: each is allowed by itself.
        let mut w = world();
        w.ask(&editor, change).unwrap();
    }
    for refused in [
        json!({"op":"create","name":"top.md","kind":"note"}),
        json!({"op":"create","parent":"mine","name":"n.md","kind":"note"}),
        json!({"op":"move","id":"open","expected":1,"parent":null,"name":"open.md"}),
        // A folder that holds something they can't see is not theirs to take away.
        json!({"op":"trash","id":"team","expected":1}),
        json!({"op":"move","id":"team","expected":1,"parent":"more","name":"team"}),
    ] {
        assert_eq!(
            code(w.ask(&editor, refused.clone())),
            "forbidden",
            "{refused}"
        );
    }
    let closed = json!({"op":"move","id":"open","expected":1,"parent":"mine","name":"open.md"});
    assert_eq!(code(w.ask(&editor, closed)), "not_found");
    for unknown in [
        json!({"op":"history","id":"open"}),
        json!({"op":"delete","id":"open","expected":1}),
        json!({"op":"reindex"}),
        json!({"op":"list","role":"owner"}),
    ] {
        assert_eq!(code(w.ask(&editor, unknown)), "invalid");
    }
}

#[test]
fn moving_a_note_never_opens_it_to_more_people() {
    let mut w = world();
    let editor = rules(2, true);
    let into = |id: &str, parent: &str| json!({"op":"move","id":id,"expected":1,"parent":parent,"name":"moved.md"});
    // From a list to everybody, and from everybody to a list whose people may not have had it.
    assert_eq!(code(w.ask(&editor, into("list", "team"))), "forbidden");
    assert_eq!(code(w.ask(&editor, into("open", "few"))), "forbidden");
    // Between two places everybody reads it is the same people, before and after.
    assert_eq!(
        w.ask(&editor, into("open", "more")).unwrap()["path"],
        "more/moved.md"
    );
    assert!(w.reads(&rules(1, false), &json!("open")));
    // One with a setting of its own takes it along.
    w.ask(&editor, into("lone", "few")).unwrap();
    assert!(w.reads(&rules(1, false), &json!("lone")));
    // Moved to the trash it is the owner's alone, though the note was everybody's.
    let trash = json!({"op":"trash","id":"open","expected":2});
    assert_eq!(w.ask(&editor, trash).unwrap(), json!({"trashed":"open"}));
    assert!(!w.reads(&editor, &json!("open")));
    let kept = w.own(json!({"op":"read","id":"open"}));
    assert_eq!(kept["node"]["path"], "trash/moved.md");
}

#[test]
fn what_the_owner_makes_or_moves_here_is_theirs_until_it_is_shared() {
    let mut w = world();
    let member = rules(1, true);
    let made = w.own(
        json!({"op":"create","parent":"team","name":"new.md","kind":"note","markdown":"made here"}),
    );
    assert!(!w.reads(&member, &made["id"]));
    assert!(w
        .paths(&member, json!({"op":"query","text":"made"}))
        .is_empty());
    // A private note put in an open folder, and an open one put in a list's: the old rule and the new are both stale.
    for (id, parent) in [("secret", "team"), ("open", "few")] {
        w.own(json!({"op":"move","id":id,"expected":1,"parent":parent,"name":format!("{id}.md")}));
        assert!(!w.reads(&member, &json!(id)), "{id}");
    }
    // A rename stays where it was, and so does who reads it.
    w.own(json!({"op":"move","id":"list","expected":1,"parent":"few","name":"renamed.md"}));
    assert!(w.reads(&member, &json!("list")));
    // A whole folder moved in is closed with everything in it.
    w.own(json!({"op":"move","id":"more","expected":1,"parent":"few","name":"more"}));
    assert_eq!(
        code(w.ask(&member, json!({"op":"list","parent":"more"}))),
        "not_found"
    );

    // Sharing the folder shares what is in it, but not what the owner closed by itself.
    w.share(json!({"id":"team","open":true,"team":true,"kept":["held"]}));
    assert!(w.reads(&member, &made["id"]));
    assert!(w.reads(&member, &json!("secret")));
    assert!(!w.reads(&member, &json!("held")));
    let shown = w.own(json!({"op":"list","parent":"team"}));
    let team = |name: &str| {
        let found = shown.as_array().unwrap().iter();
        found.clone().find(|n| n["name"] == name).unwrap()["team"].clone()
    };
    assert_eq!(
        (team("new.md"), team("held.md")),
        (json!(true), json!(false))
    );
    // The next one is closed again until it is shared.
    let next = w.own(json!({"op":"create","parent":"team","name":"next.md","kind":"note"}));
    assert!(!w.reads(&member, &next["id"]));
}

#[test]
fn what_a_member_makes_is_as_open_as_its_folder_and_no_more() {
    let mut w = world();
    let listed = rules(2, true);
    let made = w
        .ask(&listed, json!({"op":"create","parent":"few","name":"ours.md","kind":"note","private":false,"markdown":"ours"}))
        .unwrap();
    assert_eq!(
        (&made["team"], &made["editable"]),
        (&json!(false), &json!(true))
    );
    assert!(w.reads(&listed, &made["id"]));
    assert!(!w.reads(&rules(2, false), &made["id"]));
    let open = w
        .ask(
            &listed,
            json!({"op":"create","parent":"team","name":"all.md","kind":"note"}),
        )
        .unwrap();
    assert!(w.reads(&rules(1, false), &open["id"]));
    assert_eq!(
        w.own(json!({"op":"read","id":open["id"]}))["node"]["team"],
        true
    );
}

#[test]
fn a_note_shared_by_itself_is_the_teams_until_its_owner_moves_it() {
    let mut w = world();
    let at = |w: &mut World| w.own(json!({"op":"read","id":"lone"}))["node"]["team"].clone();
    assert_eq!(at(&mut w), true);
    w.own(json!({"op":"move","id":"lone","expected":1,"parent":"few","name":"lone.md"}));
    assert_eq!(at(&mut w), false);
    assert!(!w.reads(&rules(1, false), &json!("lone")));
    w.share(json!({"id":"lone","open":true,"team":true}));
    assert_eq!(at(&mut w), true);
    assert!(w.reads(&rules(1, false), &json!("lone")));
}

#[test]
fn a_workspace_nobody_placed_is_closed_and_one_on_its_way_changes_for_nobody() {
    let mut w = world();
    // As one brought here by an app from before this could be said.
    let writer = w.device.hosted_writer("ws").unwrap();
    writer
        .lock()
        .unwrap()
        .db
        .execute("DELETE FROM placed", [])
        .unwrap();
    assert!(w.paths(&rules(1, true), json!({"op":"list"})).is_empty());
    let mut w = world();
    w.device.still("ws", true).unwrap();
    let save = json!({"op":"save","id":"open","expected":1,"markdown":"x"});
    assert_eq!(code(w.ask(&rules(2, false), save)), "conflict");
    assert!(w.reads(&rules(1, false), &json!("open")));
}
