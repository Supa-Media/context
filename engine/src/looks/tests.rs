use crate::{device::Device, people::Rules, Error, Result};
use serde_json::{json, Value};

/// Through the console's own doors, which is where a command nobody let in is refused.
struct Hosted {
    _dir: tempfile::TempDir,
    device: Device,
}

impl Hosted {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let mut device = Device::new(dir.path().into());
        device.account(Some("a")).unwrap();
        let server = device.reserve("ws").unwrap();
        device.host("ws", &server, "Team", "team").unwrap();
        Self { _dir: dir, device }
    }
    fn run(&mut self, command: Value) -> Value {
        self.device.execute_hosted("ws", command).unwrap()
    }
    fn refused(&mut self, command: Value) -> &'static str {
        let said = self.device.execute_hosted("ws", command);
        said.unwrap_err().code()
    }
    fn person(&mut self, rules: &Value, command: Value) -> Result<Value> {
        let rules: Rules = serde_json::from_value(rules.clone()).unwrap();
        self.device.execute_for("ws", &rules, command)
    }
    fn folder(&mut self, name: &str, parent: &Value) -> Value {
        let made = json!({"op":"create","kind":"folder","name":name,"parent":parent});
        self.run(made)["id"].clone()
    }
    fn share(&mut self, id: &Value, team: bool) {
        let shared = json!({"id":id,"open":team,"team":team});
        self.device
            .share("ws", &serde_json::from_value(shared).unwrap())
            .unwrap();
    }
}

/// Names in the order the console draws them: by `order` where there is one.
fn drawn(listed: &Value) -> Vec<(&str, Option<i64>)> {
    let mut rows: Vec<_> = listed
        .as_array()
        .unwrap()
        .iter()
        .map(|n| (n["name"].as_str().unwrap(), n["order"].as_i64()))
        .collect();
    rows.sort_by_key(|(_, order)| order.unwrap_or(i64::MAX));
    rows
}

#[test]
fn an_owner_puts_folders_in_order_and_it_stays_with_them() {
    let mut w = Hosted::new();
    let top = json!(null);
    let [a, b, c] = ["a", "b", "c"].map(|name| w.folder(name, &top));
    let before = w.run(json!({"op":"list"}));
    assert_eq!(drawn(&before)[0], ("a", None));
    w.run(json!({"op":"arrange","ids":[c, a, b]}));
    let listed = w.run(json!({"op":"list"}));
    assert_eq!(
        drawn(&listed),
        [("c", Some(0)), ("a", Some(10)), ("b", Some(20))]
    );
    // It is not an edit: what somebody has open is still at the version they opened.
    assert_eq!(listed[0]["version"], 1);
    // Renamed, it is still first. Gone from the level, it is ordered in neither.
    w.run(json!({"op":"move","id":c,"expected":1,"name":"z","parent":null}));
    assert_eq!(drawn(&w.run(json!({"op":"list"})))[0].0, "z");
    w.run(json!({"op":"move","id":b,"expected":1,"name":"b","parent":a}));
    assert_eq!(
        w.run(json!({"op":"arrange","ids":[b, a, c]}))["arranged"],
        2
    );
    for ids in [json!([a, a]), json!(vec!["x"; 501])] {
        assert_eq!(w.refused(json!({"op":"arrange","ids":ids})), "invalid");
    }
}

#[test]
fn a_row_says_when_it_was_made_and_written_unless_it_arrived() {
    let mut w = Hosted::new();
    w.run(json!({"op":"create","kind":"note","name":"n.md","markdown":"one"}));
    let row = w.run(json!({"op":"list"}))[0].clone();
    assert!(row["made"].as_i64().unwrap() > 1_700_000_000_000);
    assert!(row["saved"].as_i64().unwrap() >= row["made"].as_i64().unwrap());

    let dir = tempfile::tempdir().unwrap();
    let mut copy = crate::Engine::open(dir.path()).unwrap();
    let item =
        json!({"id":"n","path":"n.md","kind":"note","etag":crate::moves::etag("x"),"team":true});
    let item = serde_json::from_value(item).unwrap();
    assert_eq!(copy.place(&[item]).unwrap(), ["n"]);
    copy.take(&[("n".into(), "x".into())]).unwrap();
    let list = |copy: &mut crate::Engine| {
        let command = serde_json::from_value(json!({"op":"list"})).unwrap();
        copy.execute(crate::Role::Owner, command).unwrap()[0].clone()
    };
    let row = list(&mut copy);
    assert_eq!((&row["made"], &row["saved"]), (&Value::Null, &Value::Null));
    let save =
        serde_json::from_value(json!({"op":"save","id":"n","expected":1,"markdown":"y"})).unwrap();
    copy.execute(crate::Role::Owner, save).unwrap();
    assert!(list(&mut copy)["saved"].is_i64());
}

#[test]
fn a_sort_passes_down_until_another_and_a_custom_order_never_does() {
    let mut w = Hosted::new();
    let top = w.folder("top", &json!(null));
    let mid = w.folder("mid", &top);
    let low = w.folder("low", &mid);
    let mut by = |command: Value| {
        w.run(command);
        ["top", "top/mid", "top/mid/low"].map(|path| {
            let found = w.run(json!({"op":"find","path":path}));
            found["sorted_by"].as_str().map(str::to_owned)
        })
    };
    let name = Some("name-desc".to_owned());
    let custom = Some("custom".to_owned());
    assert_eq!(
        by(json!({"op":"sort","id":top,"sort":"name-desc"})),
        [name.clone(), name.clone(), name.clone()]
    );
    assert_eq!(
        by(json!({"op":"sort","id":mid,"sort":"custom"})),
        [name.clone(), custom, name.clone()]
    );
    assert_eq!(
        by(json!({"op":"sort","id":top,"sort":"name-desc","inside":true})),
        [name.clone(), name.clone(), name]
    );
    assert_eq!(
        by(json!({"op":"sort","id":top,"sort":null})),
        [None, None, None]
    );
    w.run(json!({"op":"sort","sort":"edited-desc"}));
    assert_eq!(w.run(json!({"op":"looks"}))["sort"], "edited-desc");
    assert_eq!(
        w.refused(json!({"op":"sort","id":low,"sort":"sideways"})),
        "invalid"
    );
    assert_eq!(
        w.refused(json!({"op":"sort","id":"gone","sort":"custom"})),
        "not_found"
    );
}

#[test]
fn an_icon_follows_its_row_and_goes_with_it() {
    let mut w = Hosted::new();
    let a = w.folder("a", &json!(null));
    w.run(json!({"op":"icon","id":a,"icon":"🍳"}));
    w.run(json!({"op":"move","id":a,"expected":1,"name":"b","parent":null}));
    let looks = w.run(json!({"op":"looks"}));
    assert_eq!(looks["icons"], json!([{"path":"b","icon":"🍳"}]));
    for icon in ["", "a/b", "\n"] {
        assert_eq!(
            w.refused(json!({"op":"icon","id":a,"icon":icon})),
            "invalid"
        );
    }
    w.run(json!({"op":"icon","id":a,"icon":null}));
    assert_eq!(w.run(json!({"op":"looks"}))["icons"], json!([]));
    w.run(json!({"op":"icon","id":a,"icon":"🍳"}));
    let writer = w.device.hosted_writer("ws").unwrap();
    let gone = serde_json::from_value(json!({"op":"delete","id":a,"expected":2})).unwrap();
    writer
        .lock()
        .unwrap()
        .execute(crate::Role::Owner, gone)
        .unwrap();
    assert_eq!(w.run(json!({"op":"looks"}))["icons"], json!([]));
}

/// A closed folder with something open in it is shown as the way there: its name and its place, and no more.
#[test]
fn the_way_to_something_open_says_nothing_of_itself() {
    let mut w = Hosted::new();
    let mine = w.folder("mine", &json!(null));
    let open = w.folder("open", &mine);
    w.share(&open, true);
    w.run(json!({"op":"arrange","ids":[mine]}));
    w.run(json!({"op":"sort","id":mine,"sort":"name-desc"}));
    w.run(json!({"op":"icon","id":mine,"icon":"🔒"}));
    let id = |v: &Value| v.as_str().unwrap().to_owned();
    let viewer = json!({"who":"m","set":{id(&mine):[0,"private"],id(&open):[1,"team"]}});
    let listed = w.person(&viewer, json!({"op":"list"})).unwrap();
    assert_eq!(
        (&listed[0]["name"], &listed[0]["order"]),
        (&json!("mine"), &json!(0))
    );
    for told in ["sort", "made", "saved"] {
        assert_eq!(listed[0][told], Value::Null, "{told}");
    }
    for path in ["mine", "mine/open"] {
        let found = w.person(&viewer, json!({"op":"find","path":path})).unwrap();
        assert_eq!(
            (&found["name"].is_string(), &found["sorted_by"]),
            (&true, &Value::Null)
        );
    }
    let looks = w.person(&viewer, json!({"op":"looks"})).unwrap();
    assert_eq!(looks["icons"], json!([]));
}

#[test]
fn a_member_arranges_only_what_they_may_edit_and_learns_nothing_of_the_rest() {
    let mut w = Hosted::new();
    let team = w.folder("team", &json!(null));
    let [a, held, c] = ["a", "held", "c"].map(|name| w.folder(name, &team));
    let mine = w.folder("mine", &json!(null));
    for id in [&team, &a, &c] {
        w.share(id, true);
    }
    w.run(json!({"op":"arrange","parent":team,"ids":[c, held, a]}));
    for id in [&held, &mine, &a] {
        w.run(json!({"op":"icon","id":id,"icon":"🔒"}));
    }
    let settings = |level: u8| {
        let id = |v: &Value| v.as_str().unwrap().to_owned();
        json!({"who":"m","set":{id(&team):[level,"team"],id(&held):[0,"private"],id(&mine):[0,"private"]}})
    };
    let (viewer, editor) = (settings(1), settings(2));
    let list = json!({"op":"list","parent":team});
    // No gap where the closed one is.
    let listed = w.person(&viewer, list.clone()).unwrap();
    assert_eq!(drawn(&listed), [("c", Some(0)), ("a", Some(10))]);
    let looks = w.person(&viewer, json!({"op":"looks"})).unwrap();
    assert_eq!(looks["icons"], json!([{"path":"team/a","icon":"🔒"}]));

    let order = json!({"op":"arrange","parent":team,"ids":[a, held, c]});
    let sort = json!({"op":"sort","id":team,"sort":"custom"});
    let icon = |id: &Value| json!({"op":"icon","id":id,"icon":"🍳"});
    for command in [order.clone(), sort.clone(), icon(&a)] {
        let said = w.person(&viewer, command);
        assert!(matches!(said, Err(Error::Forbidden)));
    }
    for command in [
        icon(&held),
        icon(&mine),
        json!({"op":"sort","id":mine,"sort":"custom"}),
        json!({"op":"arrange","parent":mine,"ids":[]}),
    ] {
        assert!(matches!(w.person(&editor, command), Err(Error::NotFound)));
    }
    // The top of the workspace is its owners'.
    for command in [
        json!({"op":"arrange","ids":[team]}),
        json!({"op":"sort","sort":"custom","inside":true}),
    ] {
        assert!(matches!(w.person(&editor, command), Err(Error::Forbidden)));
    }
    let before = w.run(list.clone());
    w.person(&editor, order).unwrap();
    w.person(&editor, sort).unwrap();
    w.person(&editor, icon(&a)).unwrap();
    let listed = w.person(&editor, list.clone()).unwrap();
    assert_eq!(drawn(&listed), [("a", Some(0)), ("c", Some(10))]);
    // The one they can't see was named by a guess, and kept the place it had.
    let at = |listed: &Value| drawn(listed).iter().find(|r| r.0 == "held").unwrap().1;
    assert_eq!(at(&before), Some(10));
    let kept: Value = w.run(list);
    assert_eq!(at(&kept), Some(10));
}
