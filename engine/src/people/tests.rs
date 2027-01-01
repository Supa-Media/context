use super::*;
use crate::files;
use crate::{
    device::Device,
    moves::{etag, Item},
};
use base64::{engine::general_purpose::STANDARD, Engine as _};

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
    let who = if few { "listed" } else { "other" };
    let few = if few { level } else { 0 };
    serde_json::from_value(json!({"who":who,"set":{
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
        json!({"op":"versions","id":"open"}),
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

/// As another device sends one: every piece, then where it goes.
fn sends(w: &mut World, rules: &Rules, bytes: &[u8], place: Value) -> Result<Value> {
    let sum = files::hash(bytes);
    let data = STANDARD.encode(bytes);
    w.ask(
        rules,
        json!({"op":"file_piece","hash":sum,"size":bytes.len(),"at":0,"data":data}),
    )?;
    let mut keep = place;
    keep["op"] = json!("file_keep");
    keep["hash"] = json!(sum);
    keep["size"] = json!(bytes.len());
    w.ask(rules, keep)
}

fn own_file(w: &mut World, bytes: &[u8], place: Value) -> Value {
    let sum = files::hash(bytes);
    let data = STANDARD.encode(bytes);
    w.own(json!({"op":"file_piece","hash":sum,"size":bytes.len(),"at":0,"data":data}));
    let mut keep = place;
    keep["op"] = json!("file_keep");
    keep["hash"] = json!(sum);
    keep["size"] = json!(bytes.len());
    w.own(keep)
}

#[test]
fn a_file_opens_where_its_folder_or_a_note_naming_it_does() {
    let mut w = world();
    let (member, listed) = (rules(1, false), rules(1, true));
    let shut = own_file(&mut w, b"shut", json!({"parent":"team","name":"shut.pdf"}));
    let read = |id: &Value| json!({"op":"file_read","id":id});
    // Its owner put it in an open folder and has not shared it.
    assert_eq!(code(w.ask(&member, read(&shut["id"]))), "not_found");
    w.share(json!({"id":shut["id"],"open":true,"team":true}));
    let got = w.ask(&member, read(&shut["id"])).unwrap();
    assert_eq!(got["data"], STANDARD.encode("shut"));
    let few = own_file(&mut w, b"few", json!({"parent":"few","name":"few.pdf"}));
    w.share(json!({"id":few["id"],"open":true,"team":false}));
    assert_eq!(code(w.ask(&member, read(&few["id"]))), "not_found");
    assert!(w.ask(&listed, read(&few["id"])).is_ok());

    let picture = |name: &str| json!({"op":"file_read","attachment":name});
    own_file(
        &mut w,
        b"pasted",
        json!({"attachment":"paste-aabbccdd.png"}),
    );
    assert_eq!(
        code(w.ask(&member, picture("paste-aabbccdd.png"))),
        "not_found"
    );
    let secret = w.own(json!({"op":"read","id":"secret"}));
    w.own(json!({"op":"save","id":"secret","expected":secret["node"]["version"],"markdown":"![[paste-aabbccdd.png]]"}));
    // Named only in a note that is closed to them: the same answer as one that isn't there.
    assert_eq!(
        code(w.ask(&member, picture("paste-aabbccdd.png"))),
        "not_found"
    );
    assert_eq!(code(w.ask(&member, picture("paste-gone.png"))), "not_found");
    let open = w.own(json!({"op":"read","id":"open"}));
    let saved = w.own(json!({"op":"save","id":"open","expected":open["node"]["version"],"markdown":"![[paste-aabbccdd.png.bak]] x-paste-aabbccdd.png"}));
    // Part of a longer name names something else.
    assert_eq!(
        code(w.ask(&member, picture("paste-aabbccdd.png"))),
        "not_found"
    );
    w.own(json!({"op":"save","id":"open","expected":saved["version"],"markdown":"![[paste-aabbccdd.png|480]]"}));
    assert!(w.ask(&member, picture("paste-aabbccdd.png")).is_ok());
}

#[test]
fn an_editor_keeps_files_where_they_may_edit_and_learns_nothing_of_others() {
    let mut w = world();
    let (viewer, editor) = (rules(1, false), rules(2, false));
    assert_eq!(
        code(sends(
            &mut w,
            &viewer,
            b"x",
            json!({"parent":"team","name":"x.pdf"})
        )),
        "forbidden"
    );
    let made = sends(
        &mut w,
        &editor,
        b"one",
        json!({"parent":"team","name":"one.pdf"}),
    )
    .unwrap();
    assert_eq!(
        (&made["team"], &made["editable"]),
        (&json!(true), &json!(true))
    );
    assert!(w
        .ask(&viewer, json!({"op":"file_read","id":made["id"]}))
        .is_ok());
    let over = json!({"id":made["id"],"expected":1});
    assert_eq!(
        sends(&mut w, &editor, b"two", over.clone()).unwrap()["version"],
        2
    );
    assert_eq!(code(sends(&mut w, &editor, b"three", over)), "conflict");
    for (place, why) in [
        (json!({"name":"top.pdf"}), "forbidden"),
        (json!({"parent":"mine","name":"a.pdf"}), "forbidden"),
        (json!({"parent":"few","name":"a.pdf"}), "not_found"),
        (json!({"id":"secret","expected":1}), "not_found"),
        (json!({"id":"open","expected":1}), "invalid"),
    ] {
        assert_eq!(code(sends(&mut w, &editor, b"four", place)), why);
    }

    // Bytes only its owner has: neither said to be here, nor handed over to somebody who knows their hash.
    let hidden = own_file(&mut w, b"hidden", json!({"parent":"mine","name":"h.pdf"}));
    let sum = files::hash(b"hidden");
    let probe = json!({"op":"file_piece","hash":sum,"size":6,"at":0,"data":STANDARD.encode("h")});
    assert_eq!(w.ask(&editor, probe).unwrap()["have"], 1);
    let steal = json!({"op":"file_keep","hash":sum,"size":6,"parent":"team","name":"stolen.pdf"});
    assert_eq!(code(w.ask(&editor, steal)), "not_found");
    assert_eq!(
        code(w.ask(&editor, json!({"op":"file_read","id":hidden["id"]}))),
        "not_found"
    );

    // Nor what another editor is still sending.
    let listed = rules(2, true);
    let sum = files::hash(b"theirs");
    let piece = |bytes: &[u8]| json!({"op":"file_piece","hash":sum,"size":6,"at":0,"data":STANDARD.encode(bytes)});
    assert_eq!(w.ask(&listed, piece(b"theirs")).unwrap()["have"], 6);
    assert_eq!(w.ask(&editor, piece(b"")).unwrap()["have"], 0);
    let take = json!({"op":"file_keep","hash":sum,"size":6,"parent":"team","name":"taken.pdf"});
    assert_eq!(code(w.ask(&editor, take)), "not_found");

    // Other bytes never go under a name a note already uses.
    let pasted = json!({"attachment":"paste-aabbccdd.png"});
    sends(&mut w, &editor, b"pasted", pasted.clone()).unwrap();
    sends(&mut w, &editor, b"pasted", pasted.clone()).unwrap();
    assert_eq!(code(sends(&mut w, &editor, b"other", pasted)), "conflict");
}

const FORM: &str = "# Ask\n\n```form\nid: ask\nresponses: mine/answers.md\nlayout: table\n```\n";
const KEPT: &str = "<!-- context:form responses id=ask layout=table -->\n\n| id |\n| --- |\n";

/// A form the team reads, whose answers only the owner opens.
fn asking() -> (World, String) {
    let mut w = world();
    let open = w.own(json!({"op":"read","id":"open"}))["node"]["version"].clone();
    w.own(json!({"op":"save","id":"open","expected":open,"markdown":FORM}));
    let made = w.own(json!({"op":"create","parent":"mine","name":"answers.md","kind":"note","private":true,"markdown":KEPT}));
    let id = made["id"].as_str().unwrap().to_owned();
    (w, id)
}

#[test]
fn somebody_who_reads_a_form_answers_it_and_still_cannot_open_the_answers() {
    let (mut w, id) = asking();
    let reader = rules(1, false);
    let read = w
        .ask(
            &reader,
            json!({"op":"answers_read","form":"open","path":"mine/answers.md"}),
        )
        .unwrap();
    assert_eq!(read["markdown"], KEPT);
    let more = format!("{KEPT}| r-1 |\n");
    let save = json!({"op":"answers_save","form":"open","path":"mine/answers.md","expected":read["version"],"markdown":more});
    assert_eq!(w.ask(&reader, save.clone()).unwrap()["version"], 2);
    assert!(matches!(w.ask(&reader, save), Err(Error::Conflict(_))));
    assert_eq!(w.own(json!({"op":"read","id":id}))["markdown"], more);
    assert!(matches!(
        w.ask(&reader, json!({"op":"read","id":id})),
        Err(Error::NotFound)
    ));
}

#[test]
fn a_form_reaches_its_own_answers_and_nothing_else() {
    let (mut w, _) = asking();
    let reader = rules(1, false);
    let read = |form: &str, path: &str| json!({"op":"answers_read","form":form,"path":path});
    let refused = |w: &mut World, form: &str, path: &str| {
        assert!(
            matches!(w.ask(&reader, read(form, path)), Err(Error::NotFound)),
            "{form} {path}"
        );
    };
    // A note it doesn't name, one that isn't there, the form itself, and by a form they can't read.
    refused(&mut w, "open", "mine/secret.md");
    refused(&mut w, "open", "mine/none.md");
    refused(&mut w, "open", "team/open.md");
    refused(&mut w, "held", "mine/answers.md");
    refused(&mut w, "team", "mine/answers.md");
    // Named, and somebody's own note or another form's answers.
    for path in ["mine/secret.md", "mine/other.md"] {
        let version = w.own(json!({"op":"read","id":"open"}))["node"]["version"].clone();
        let aimed = FORM.replace("mine/answers.md", path);
        w.own(json!({"op":"save","id":"open","expected":version,"markdown":aimed}));
        if path.ends_with("other.md") {
            let other = KEPT.replace("id=ask", "id=other");
            w.own(json!({"op":"create","parent":"mine","name":"other.md","kind":"note","private":true,"markdown":other}));
        }
        refused(&mut w, "open", path);
    }
}

#[test]
fn answers_stay_answers_and_a_quoted_form_is_no_form() {
    let (mut w, _) = asking();
    let reader = rules(1, false);
    let save = json!({"op":"answers_save","form":"open","path":"mine/answers.md","expected":1,"markdown":"mine now"});
    assert!(matches!(w.ask(&reader, save), Err(Error::Forbidden)));
    let version = w.own(json!({"op":"read","id":"open"}))["node"]["version"].clone();
    w.own(json!({"op":"save","id":"open","expected":version,"markdown":format!("````md\n{FORM}````\n")}));
    let read = json!({"op":"answers_read","form":"open","path":"mine/answers.md"});
    assert!(matches!(w.ask(&reader, read), Err(Error::NotFound)));
}

#[test]
fn a_form_is_told_from_the_words_around_it_as_the_gateway_tells_it() {
    let (mut w, _) = asking();
    let reader = rules(1, false);
    let around = [
        format!("```npm run x```\n\n{FORM}"),
        format!("```md\n    ```\nstill quoted\n```\n{FORM}"),
        FORM.replace("mine/answers.md", "/mine//answers.md"),
        FORM.replace("```form", "~~~ Form")
            .replace("\n```\n", "\n~~~~\n"),
    ];
    for text in around {
        let version = w.own(json!({"op":"read","id":"open"}))["node"]["version"].clone();
        w.own(json!({"op":"save","id":"open","expected":version,"markdown":text}));
        let read = json!({"op":"answers_read","form":"open","path":"mine/answers.md"});
        assert!(w.ask(&reader, read).is_ok(), "{text}");
    }
}

#[test]
fn a_sheet_of_answers_is_answered_by_the_form_that_names_it_and_stays_one() {
    let mut w = world();
    let reader = rules(1, false);
    let version = w.own(json!({"op":"read","id":"open"}))["node"]["version"].clone();
    w.own(json!({"op":"save","id":"open","expected":version,"markdown":FORM.replace("answers.md", "answers.csv")}));
    let kept = "Id,By,At:date:w90,what\n";
    let mut make = |name: &str, text: &str| {
        w.own(json!({"op":"create","parent":"mine","name":name,"kind":"note","private":true,"markdown":text}))["id"].clone()
    };
    let id = make("answers.csv", kept);
    make("other.csv", kept);
    let at = |path: &str| json!({"op":"answers_read","form":"open","path":path});
    assert_eq!(
        w.ask(&reader, at("mine/answers.csv")).unwrap()["markdown"],
        kept
    );
    assert!(matches!(
        w.ask(&reader, at("mine/other.csv")),
        Err(Error::NotFound)
    ));
    let save = |text: &str| json!({"op":"answers_save","form":"open","path":"mine/answers.csv","expected":1,"markdown":text});
    assert!(matches!(
        w.ask(&reader, save("name,sum\n")),
        Err(Error::Forbidden)
    ));
    let more = format!("{kept}r-1,@a,2027-01-01,soup\n");
    assert_eq!(w.ask(&reader, save(&more)).unwrap()["version"], 2);
    assert_eq!(w.own(json!({"op":"read","id":id}))["markdown"], more);
    assert!(matches!(
        w.ask(&reader, json!({"op":"read","id":id})),
        Err(Error::NotFound)
    ));
    // A blank line above the columns is nothing to the gateway, nor here.
    let more = format!("\n{more}");
    w.own(json!({"op":"save","id":id,"expected":2,"markdown":more}));
    assert!(w.ask(&reader, at("mine/answers.csv")).is_ok());
    // Somebody's own sheet is no form's answers.
    w.own(json!({"op":"save","id":id,"expected":3,"markdown":"name,sum\nrent,9\n"}));
    assert!(matches!(
        w.ask(&reader, at("mine/answers.csv")),
        Err(Error::NotFound)
    ));
}
