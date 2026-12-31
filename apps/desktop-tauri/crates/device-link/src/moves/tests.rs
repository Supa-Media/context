use super::super::tests::SignedIn;
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

const YES: &str = "adadadadadadadadadadadadadadadadadadadadadadadadadadadadadadadad";

#[derive(Clone, Debug, PartialEq)]
struct Kept {
    path: String,
    /// `None` is a folder.
    text: Option<String>,
    team: bool,
}

/// How the line fails: the call never lands, or it lands and its answer is lost.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Lost {
    Before,
    After,
}

/// The gateway, the workspace object and the control plane, as far as a Mac can tell them apart: not at all.
/// `the_real_workspace_object_agrees` runs the same moves against the real ones.
#[derive(Default)]
struct State {
    notes: HashMap<String, Kept>,
    trash: Vec<(String, Kept)>,
    held: Option<String>,
    on_mac: Option<String>,
    returned: Option<String>,
    approved: Option<&'static str>,
    calls: Vec<String>,
    lose: Option<(usize, Lost)>,
    /// Runs before the nth call: somebody else editing meanwhile.
    meanwhile: HashMap<usize, fn(&mut State)>,
    refuse: Option<&'static str>,
    /// Born on the Mac: no storage here until it was asked for, and then not at once.
    unborn: Option<u8>,
    broken: bool,
    starts: Vec<bool>,
}
struct Cloud(Mutex<State>);

fn id(n: u32) -> String {
    format!("0190a000-0000-7000-8000-{n:012}")
}
fn no(code: &str) -> Result<Value, No> {
    Err(No::Refused {
        code: code.into(),
        message: None,
    })
}

impl State {
    fn put(&mut self, n: u32, path: &str, text: &str, team: bool) {
        for (at, _) in path.match_indices('/') {
            self.folder(&path[..at], true);
        }
        let text = Some(text.to_owned());
        let path = path.to_owned();
        self.notes.insert(id(n), Kept { path, text, team });
    }
    fn folder(&mut self, path: &str, team: bool) {
        if !self.notes.values().any(|k| k.path == path) {
            let path = path.to_owned();
            self.notes.insert(
                format!("folder-{path}"),
                Kept {
                    path,
                    text: None,
                    team,
                },
            );
        }
    }
    fn items(&self) -> Vec<Item> {
        let mut items: Vec<Item> = self
            .notes
            .iter()
            .map(|(id, k)| Item {
                id: id.clone(),
                path: k.path.clone(),
                kind: if k.text.is_some() { "note" } else { "folder" }.into(),
                etag: k.text.as_deref().map(etag),
                size: k.text.as_ref().map_or(0, |t| t.len() as u64),
                team: k.team,
            })
            .collect();
        items.sort_by(|a, b| a.path.cmp(&b.path));
        items
    }
    fn texts(&self) -> Vec<(String, String, bool)> {
        let mut all: Vec<_> = self
            .notes
            .values()
            .filter_map(|k| Some((k.path.clone(), k.text.clone()?, k.team)))
            .collect();
        all.sort();
        all
    }
    fn apply(&mut self, op: &Value) -> Result<(), &'static str> {
        let text = |f: &str| op[f].as_str().unwrap_or_default().to_owned();
        let (id, path) = (text("id"), text("path"));
        let taken = |s: &State| s.notes.values().any(|k| k.path == path);
        let homeless = |s: &State| {
            path.rsplit_once('/')
                .is_some_and(|(up, _)| !s.notes.values().any(|k| k.path == up && k.text.is_none()))
        };
        match op["op"].as_str().unwrap() {
            "folder" if taken(self) => return Err("TAKEN"),
            "folder" => {
                for (at, _) in path.match_indices('/') {
                    self.folder(&path[..at], true);
                }
                self.folder(&path, true);
            }
            "create" if self.notes.contains_key(&id) => return Err("HELD"),
            "create" if taken(self) || homeless(self) => return Err("TAKEN"),
            "create" => {
                let (text, team) = (Some(text("text")), op["team"] == true);
                self.notes.insert(id, Kept { path, text, team });
            }
            _ if !self.notes.contains_key(&id) => return Err("NOT_FOUND"),
            "move" if taken(self) || homeless(self) => return Err("TAKEN"),
            "move" => {
                let from =
                    std::mem::replace(&mut self.notes.get_mut(&id).unwrap().path, path.clone());
                for k in self.notes.values_mut() {
                    if let Some(rest) = k.path.strip_prefix(&format!("{from}/")) {
                        k.path = format!("{path}/{rest}");
                    }
                }
            }
            "trash" => {
                let gone = self.notes.remove(&id).unwrap();
                assert!(!self
                    .notes
                    .values()
                    .any(|k| k.path.starts_with(&format!("{}/", gone.path))));
                self.trash.push((id, gone));
            }
            "close" => self.notes.get_mut(&id).unwrap().team = false,
            "text" => {
                let note = self.notes.get_mut(&id).unwrap();
                if note.text.as_deref().map(etag).as_deref() != op["expected"].as_str() {
                    return Err("CHANGED");
                }
                note.text = Some(text("text"));
            }
            _ => return Err("BAD_CALL"),
        }
        Ok(())
    }
    fn answer(&mut self, body: &Value) -> Result<Value, No> {
        assert_eq!(body["workspaceId"], "ws_one");
        let text = |f: &str| body[f].as_str().map(str::to_owned);
        let server = text("serverId");
        let approved = |s: &mut State, way| {
            let yes = text("approval").as_deref() == Some(YES) && s.approved == Some(way);
            if yes {
                s.approved = None;
            }
            yes
        };
        match body["action"].as_str().unwrap() {
            "survey" => {
                Ok(json!({"ok":true,"notes":self.texts().len(),"files":0,"bytes":9,"people":2}))
            }
            // Two a page, so paging is always walked.
            "list" => {
                let items = self.items();
                let after = text("after").unwrap_or_default();
                let left: Vec<_> = items.iter().filter(|i| i.path > after).collect();
                let page: Vec<Value> = left.iter().take(2).map(|i| json!({"id":i.id,"path":i.path,"kind":i.kind,"etag":i.etag,"size":i.size,"team":i.team})).collect();
                let more = (left.len() > 2).then(|| left[1].path.clone());
                Ok(json!({"ok":true,"items":page,"after":more}))
            }
            "read" => {
                // Three at most, as a full answer would be.
                let ids = body["ids"].as_array().unwrap().iter().take(3);
                let notes: Vec<Value> = ids
                    .map(|id| {
                        match self
                            .notes
                            .get(id.as_str().unwrap())
                            .and_then(|k| k.text.clone())
                        {
                            None => json!({"id":id,"gone":true}),
                            Some(t) if t == "\u{FFFD}" => json!({"id":id,"unreadable":true}),
                            Some(t) if t == "bent" => {
                                json!({"id":id,"etag":etag("other"),"text":t})
                            }
                            Some(t) => json!({"id":id,"etag":etag(&t),"text":t}),
                        }
                    })
                    .collect();
                Ok(json!({"ok":true,"notes":notes}))
            }
            "hold" if self.on_mac.is_some() => no("ALREADY_LOCAL"),
            "hold" if self.held.is_some() && self.held != text("token") => no("BUSY"),
            "hold" => {
                self.held = text("token");
                Ok(json!({"ok":true}))
            }
            "release" => {
                if self.held == text("token") {
                    self.held = None;
                }
                Ok(json!({"ok":true}))
            }
            "commit" if self.on_mac.is_some() => {
                if self.on_mac == server {
                    Ok(json!({"ok":true,"name":"Team","slug":"team"}))
                } else {
                    no("ANOTHER_MAC")
                }
            }
            "commit" if self.held.is_none() || self.held != text("token") => no("HOLD_LOST"),
            "commit" if text("digest") != Some(digest(self.items().iter(), true)) => no("CHANGED"),
            "commit" => {
                if let Some(code) = self.refuse {
                    return no(code);
                }
                if !approved(self, "mac") {
                    self.held = None;
                    return no("NOT_SWITCHED");
                }
                (self.on_mac, self.held, self.returned) = (server, None, None);
                Ok(json!({"ok":true,"name":"Team","slug":"team"}))
            }
            "room" if self.on_mac != server => no("NO_ROOM"),
            "room" if self.broken => {
                self.broken = false;
                no("NO_ROOM")
            }
            "room" => {
                let left = self.unborn.unwrap_or(0);
                self.unborn = left.checked_sub(1).filter(|n| *n > 0);
                Ok(json!({"ok":true,"ready":left == 0}))
            }
            "apply" | "return" if self.unborn.is_some() => no("NOT_READY"),
            "apply" if self.on_mac != server => no("ANOTHER_MAC"),
            "apply" => {
                let results: Vec<Value> = body["ops"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|op| {
                        self.apply(op).map_or_else(
                            |code| json!({"ok":false,"code":code}),
                            |()| json!({"ok":true}),
                        )
                    })
                    .collect();
                Ok(json!({"ok":true,"results":results}))
            }
            "return" if self.on_mac.is_none() => {
                if self.returned == server {
                    Ok(json!({"ok":true,"name":"Team","slug":"team"}))
                } else {
                    no("NOT_SWITCHED")
                }
            }
            "return" if self.on_mac != server => no("ANOTHER_MAC"),
            "return" => {
                let known: HashSet<&str> = body["known"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(Value::as_str)
                    .collect();
                let items = self.items();
                let ours = items
                    .iter()
                    .filter(|i| i.kind == "note" && known.contains(i.id.as_str()));
                if text("digest") != Some(digest(ours, false)) {
                    return no("CHANGED");
                }
                if let Some(code) = self.refuse {
                    return no(code);
                }
                if !approved(self, "cloud") {
                    return no("NOT_SWITCHED");
                }
                (self.returned, self.on_mac) = (server, None);
                Ok(json!({"ok":true,"name":"Team","slug":"team"}))
            }
            other => panic!("{other}"),
        }
    }
}
impl Door for Cloud {
    async fn ask(&self, body: Value) -> Result<Value, No> {
        let mut state = self.0.lock().unwrap();
        let n = state.calls.len();
        if body["action"] == "room" {
            state.starts.push(body["start"] == true);
        }
        state.calls.push(body["action"].as_str().unwrap().into());
        if let Some(edit) = state.meanwhile.remove(&n) {
            // Held or handed over, nobody else's write gets in.
            if state.held.is_none() && state.on_mac.is_none() {
                edit(&mut state);
            }
        }
        match state.lose {
            Some((at, Lost::Before)) if at == n => Err(No::Unheard(503)),
            Some((at, Lost::After)) if at == n => {
                let _ = state.answer(&body);
                Err(No::Unheard(503))
            }
            _ => state.answer(&body),
        }
    }
}

struct Mac {
    dir: tempfile::TempDir,
    tokens: SignedIn,
    moves: Moves,
    device: Mutex<Device>,
}
impl Mac {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let device = Mutex::new(Device::new(dir.path().into()));
        let tokens = SignedIn(AtomicBool::new(true));
        Mac {
            dir,
            tokens,
            moves: Moves::default(),
            device,
        }
    }
    /// The app quits and opens again: only what is on disk is left.
    fn restart(&mut self) {
        self.moves = Moves::default();
        self.device = Mutex::new(Device::new(self.dir.path().into()));
    }
    async fn say(&self, cloud: &impl Door, payload: Value) -> Value {
        let mut payload = payload;
        payload["workspaceId"] = json!("ws_one");
        let owner = Owner::new("test", "client", Some("one"));
        self.moves
            .through(cloud, &self.tokens, &owner, &self.device, payload)
            .await
    }
    /// What the page does: step, and approve when only the switch is left.
    async fn go(&self, cloud: &Cloud, to: &'static str) -> Value {
        let mut approval = None;
        for _ in 0..200 {
            let mut call = json!({"action":"step","to":to});
            if let Some(yes) = approval.take() {
                call["approval"] = json!(yes);
            }
            let said = self.say(cloud, call).await;
            if said["ok"] != true || said["value"]["step"] == "done" {
                return said;
            }
            if said["value"]["step"] == "switching" {
                cloud.0.lock().unwrap().approved = Some(to);
                approval = Some(YES);
            }
        }
        panic!("never finished");
    }
    /// Up to the switch, and no further.
    async fn ready(&self, cloud: &Cloud, to: &str) {
        self.ready_through(cloud, to).await;
    }
    async fn ready_through(&self, cloud: &impl Door, to: &str) {
        for _ in 0..200 {
            let said = self.say(cloud, json!({"action":"step","to":to})).await;
            assert_eq!(said["ok"], true, "{said}");
            if said["value"]["step"] == "switching" {
                return;
            }
        }
        panic!("never ready");
    }
    /// A workspace made here, with notes of its own, that the cloud knows by name only.
    fn hosts(&self) -> String {
        let mut device = self.device.lock().unwrap();
        device
            .account(self.tokens.owner().unwrap().local_partition())
            .unwrap();
        let server = device.reserve("ws_one").unwrap();
        device.host("ws_one", &server, "Team", "team").unwrap();
        drop(device);
        let plans = self
            .run(json!({"op":"create","kind":"folder","name":"projects"}))
            .unwrap();
        for (name, private) in [("a.md", false), ("mine.md", true)] {
            self.run(json!({"op":"create","kind":"note","name":name,"parent":plans["id"],"private":private,"markdown":"# é\n"})).unwrap();
        }
        self.run(json!({"op":"create","kind":"note","name":"top.md","markdown":""}))
            .unwrap();
        server
    }
    fn born(&self, cloud: &Cloud) {
        cloud.0.lock().unwrap().on_mac = Some(self.hosts());
    }
    fn run(&self, command: Value) -> Result<Value, String> {
        let mut device = self.device.lock().unwrap();
        device
            .account(self.tokens.owner().unwrap().local_partition())
            .unwrap();
        device
            .execute_hosted("ws_one", command)
            .map_err(|e| e.code().into())
    }
    fn texts(&self) -> Vec<(String, String, bool)> {
        let mut device = self.device.lock().unwrap();
        device
            .account(self.tokens.owner().unwrap().local_partition())
            .unwrap();
        let writer = device.hosted_writer("ws_one").unwrap();
        let engine = writer.lock().unwrap();
        let items = engine.inventory(true).unwrap();
        items
            .into_iter()
            .filter(|i| i.kind == "note")
            .map(|i| (i.path, engine.text(&i.id).unwrap(), i.team))
            .collect()
    }
    fn id_at(&self, path: &str) -> (String, i64) {
        let found = self.run(json!({"op":"query"})).unwrap();
        let note = found
            .as_array()
            .unwrap()
            .iter()
            .find(|n| n["path"] == path)
            .unwrap_or_else(|| panic!("{path}"));
        (
            note["id"].as_str().unwrap().into(),
            note["version"].as_i64().unwrap(),
        )
    }
    fn folder_at(&self, path: &str) -> (String, i64) {
        let (mut parent, mut found) = (Value::Null, (String::new(), 0));
        for name in path.split('/') {
            let rows = self.run(json!({"op":"list","parent":parent})).unwrap();
            let row = rows
                .as_array()
                .unwrap()
                .iter()
                .find(|n| n["name"] == name)
                .unwrap()
                .clone();
            found = (
                row["id"].as_str().unwrap().into(),
                row["version"].as_i64().unwrap(),
            );
            parent = row["id"].clone();
        }
        found
    }
}

fn filled() -> Cloud {
    let mut state = State::default();
    state.put(1, "plans/a.md", "# A", true);
    state.put(2, "plans/b.md", "# B é", true);
    state.put(3, "hr/pay.md", "secret", false);
    state.notes.get_mut("folder-hr").unwrap().team = false;
    state.put(4, "readme.md", "---\nx: [\n---\nhi", true);
    state.put(5, "plans/deep/c.md", "", true);
    Cloud(Mutex::new(state))
}

/// Storage that is made only once a move asks for it, and is ready on the fourth look.
fn unborn() -> Cloud {
    Cloud(Mutex::new(State {
        unborn: Some(3),
        ..State::default()
    }))
}

#[tokio::test]
async fn one_born_here_waits_for_its_storage_then_moves_whole() {
    let (mac, cloud) = (Mac::new(), unborn());
    mac.born(&cloud);
    let here = mac.texts();
    let plan = mac.say(&cloud, json!({"action":"plan","to":"cloud"})).await;
    assert_eq!(
        (&plan["value"]["notes"], &plan["value"]["bytes"]),
        (&json!(3), &json!(10))
    );
    // Storage that could not be made: said, and it is all still here to change.
    cloud.0.lock().unwrap().broken = true;
    let step = json!({"action":"step","to":"cloud"});
    assert_eq!(mac.say(&cloud, step.clone()).await["status"], 409);
    mac.run(json!({"op":"create","kind":"note","name":"new.md","markdown":""}))
        .unwrap();
    for _ in 0..3 {
        assert_eq!(
            mac.say(&cloud, step.clone()).await["value"],
            json!({"step":"copying","done":0,"total":4,"preparing":true})
        );
    }
    assert!(cloud.0.lock().unwrap().texts().is_empty());
    assert_eq!(mac.go(&cloud, "cloud").await["value"]["step"], "done");
    let there = cloud.0.lock().unwrap().texts();
    assert_eq!(there.len(), here.len() + 1);
    assert!(here.iter().all(|note| there.contains(note)));
    // The first look of a try may begin again after a failure. The rest only look.
    let started: Vec<bool> = cloud.0.lock().unwrap().starts.clone();
    assert_eq!(started, [true, true, false, false, false]);
}

#[tokio::test]
async fn there_and_back_loses_nothing_and_lands_every_change() {
    let (mac, cloud) = (Mac::new(), filled());
    let before = cloud.0.lock().unwrap().texts();
    let plan = mac.say(&cloud, json!({"action":"plan","to":"mac"})).await;
    assert_eq!(
        plan["value"],
        json!({"from":"cloud","to":"mac","notes":5,"files":0,"bytes":9,"people":2})
    );
    assert_eq!(
        mac.go(&cloud, "mac").await,
        json!({"ok":true,"value":{"step":"done"}})
    );
    assert_eq!(mac.texts(), before);
    assert_eq!(cloud.0.lock().unwrap().texts(), before);
    // Already here: moving again says so and changes nothing.
    assert_eq!(mac.go(&cloud, "mac").await["status"], 409);

    // On the Mac: an edit, two notes that trade names, a folder renamed, a note out of a private folder, new ones.
    let (a, v) = mac.id_at("plans/a.md");
    mac.run(json!({"op":"save","id":a,"expected":v,"markdown":"# A two"}))
        .unwrap();
    let (b, bv) = mac.id_at("plans/b.md");
    let plans = mac.folder_at("plans").0;
    mac.run(json!({"op":"move","id":a,"expected":v + 1,"parent":plans,"name":"t.md"}))
        .unwrap();
    mac.run(json!({"op":"move","id":b,"expected":bv,"parent":plans,"name":"a.md"}))
        .unwrap();
    mac.run(json!({"op":"move","id":a,"expected":v + 2,"parent":plans,"name":"b.md"}))
        .unwrap();
    let (deep, dv) = mac.folder_at("plans/deep");
    mac.run(json!({"op":"move","id":deep,"expected":dv,"parent":null,"name":"deeper"}))
        .unwrap();
    let (pay, pv) = mac.id_at("hr/pay.md");
    mac.run(json!({"op":"move","id":pay,"expected":pv,"parent":plans,"name":"pay.md"}))
        .unwrap();
    let new = mac
        .run(json!({"op":"create","kind":"folder","name":"new","private":false}))
        .unwrap();
    for (name, private) in [("n.md", false), ("mine.md", true)] {
        mac.run(json!({"op":"create","kind":"note","name":name,"parent":new["id"],"private":private,"markdown":name})).unwrap();
    }
    {
        // The Mac app has no way to delete yet; the engine does.
        let mut device = mac.device.lock().unwrap();
        let writer = device.hosted_writer("ws_one").unwrap();
        let gone = context_engine::Command::Delete {
            id: id(4),
            expected: 1,
        };
        writer
            .lock()
            .unwrap()
            .execute(context_engine::Role::Owner, gone)
            .unwrap();
        // Filed in the cloud's copy meanwhile by its control plane: nobody here ever had it.
        cloud.0.lock().unwrap().put(9, "hr/filed.md", "kept", false);
    }
    let here = mac.texts();
    assert_eq!(
        mac.say(&cloud, json!({"action":"plan","to":"cloud"})).await["value"]["notes"],
        6
    );
    assert_eq!(
        mac.go(&cloud, "cloud").await,
        json!({"ok":true,"value":{"step":"done"}})
    );
    {
        let state = cloud.0.lock().unwrap();
        let mut there = state.texts();
        let filed = there.iter().position(|n| n.0 == "hr/filed.md").unwrap();
        assert_eq!(there.remove(filed).1, "kept");
        assert_eq!(there, here);
        assert!(
            there.iter().any(|n| n.0 == "plans/pay.md" && !n.2),
            "private there because it was private here"
        );
        assert_eq!(
            state
                .trash
                .iter()
                .map(|t| t.1.path.as_str())
                .collect::<Vec<_>>(),
            ["readme.md"]
        );
        assert!(
            state.notes.values().any(|k| k.path == "hr"),
            "a folder that still holds something stays"
        );
        assert_eq!(state.notes[&id(1)].path, "plans/b.md");
    }
    // The copy here is a backup: listed and opened by nobody, and still on disk.
    assert!(mac.run(json!({"op":"list"})).is_err());
    let host = std::fs::read_dir(mac.dir.path())
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let kept = std::fs::read_dir(host)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path()
        .join("backup-1");
    let kept = context_engine::Engine::open_read_only(kept).unwrap();
    assert_eq!(
        kept.inventory(true)
            .unwrap()
            .iter()
            .filter(|i| i.kind == "note")
            .count(),
        here.len()
    );
    // And again, from what the cloud has now.
    assert_eq!(mac.go(&cloud, "mac").await["ok"], true);
    assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts());
}

#[test]
fn only_a_named_refusal_counts_as_one() {
    assert!(heard(true, json!({"ok":true})).is_ok());
    assert!(matches!(
        heard(false, json!({"ok":false,"code":"CHANGED"})),
        Err(No::Refused { .. })
    ));
    for (success, answer) in [
        (false, json!({"error":"offline"})),
        (true, json!({})),
        (false, json!({"ok":true})),
        (true, json!({"ok":false,"code":"X"})),
    ] {
        assert!(matches!(heard(success, answer), Err(No::Unheard(503))));
    }
}

mod interrupted;
mod real;
