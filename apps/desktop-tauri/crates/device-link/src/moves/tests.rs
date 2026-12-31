use super::super::tests::SignedIn;
use super::files::PIECE;
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use context_engine::{files::hash, moves::ATTACHMENTS};
use std::sync::atomic::{AtomicBool, Ordering};

const YES: &str = "adadadadadadadadadadadadadadadadadadadadadadadadadadadadadadadad";

#[derive(Clone, Debug, Default, PartialEq)]
struct Kept {
    path: String,
    text: Option<String>,
    /// A file's bytes, and the version the bucket gave them. With neither this nor a text it is a folder.
    file: Option<(Vec<u8>, String)>,
    team: bool,
}
impl Kept {
    fn folder(&self) -> bool {
        self.text.is_none() && self.file.is_none()
    }
}
/// How a file is shown among the texts a test compares.
fn shown(bytes: &[u8]) -> String {
    format!("bytes {}", hash(bytes))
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
    /// The files inside notes, by name.
    attachments: HashMap<String, (Vec<u8>, String)>,
    /// Pieces of files on their way here, by hash.
    pieces: HashMap<String, Vec<u8>>,
    /// Every version the bucket gave, so no two are alike, even for the same bytes.
    versions: usize,
    /// What the cloud says a file takes, when it is not what it takes.
    claims: Option<u64>,
    /// Bends this many of the pieces it sends.
    bends: usize,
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
        self.notes.insert(
            id(n),
            Kept {
                path,
                text,
                team,
                ..Kept::default()
            },
        );
    }
    fn version(&mut self) -> String {
        self.versions += 1;
        format!("bucket-{}", self.versions)
    }
    fn file(&mut self, n: u32, path: &str, bytes: &[u8], team: bool) {
        self.put(n, path, "", team);
        let version = self.version();
        let kept = self.notes.get_mut(&id(n)).unwrap();
        (kept.text, kept.file) = (None, Some((bytes.to_vec(), version)));
    }
    fn attach(&mut self, name: &str, bytes: &[u8]) {
        let version = self.version();
        self.attachments
            .insert(name.into(), (bytes.to_vec(), version));
    }
    fn folder(&mut self, path: &str, team: bool) {
        if !self.notes.values().any(|k| k.path == path) {
            let path = path.to_owned();
            self.notes.insert(
                format!("folder-{path}"),
                Kept {
                    path,
                    team,
                    ..Kept::default()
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
                kind: match (&k.text, &k.file) {
                    (Some(_), _) => "note",
                    (_, Some(_)) => "file",
                    _ => "folder",
                }
                .into(),
                etag: match &k.file {
                    Some((_, version)) => Some(version.clone()),
                    None => k.text.as_deref().map(etag),
                },
                size: match &k.file {
                    Some((bytes, _)) => self.claims.unwrap_or(bytes.len() as u64),
                    None => k.text.as_ref().map_or(0, |t| t.len() as u64),
                },
                team: k.team,
            })
            .collect();
        items.extend(
            self.attachments
                .iter()
                .map(|(name, (bytes, version))| Item {
                    id: name.clone(),
                    path: format!("{ATTACHMENTS}{name}"),
                    kind: "attachment".into(),
                    etag: Some(version.clone()),
                    size: bytes.len() as u64,
                    team: false,
                }),
        );
        items.sort_by(|a, b| a.path.cmp(&b.path));
        items
    }
    fn texts(&self) -> Vec<(String, String, bool)> {
        let mut all: Vec<_> = self
            .notes
            .values()
            .filter_map(|k| {
                let file = k.file.as_ref().map(|(bytes, _)| shown(bytes));
                Some((k.path.clone(), k.text.clone().or(file)?, k.team))
            })
            .collect();
        for (name, (bytes, _)) in &self.attachments {
            all.push((format!("{ATTACHMENTS}{name}"), shown(bytes), false));
        }
        all.sort();
        all
    }
    fn apply(&mut self, op: &Value) -> Result<(), &'static str> {
        let text = |f: &str| op[f].as_str().unwrap_or_default().to_owned();
        let (id, path) = (text("id"), text("path"));
        let taken = |s: &State| s.notes.values().any(|k| k.path == path);
        let homeless = |s: &State| {
            path.rsplit_once('/')
                .is_some_and(|(up, _)| !s.notes.values().any(|k| k.path == up && k.folder()))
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
                self.notes.insert(
                    id,
                    Kept {
                        path,
                        text,
                        team,
                        ..Kept::default()
                    },
                );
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
    /// One piece of a file out of the cloud.
    fn piece(&mut self, body: &Value) -> Result<Value, No> {
        let found = match body["attachment"].as_str() {
            Some(name) => self.attachments.get(name),
            None => self
                .notes
                .get(body["id"].as_str().unwrap())
                .and_then(|k| k.file.as_ref()),
        };
        let Some((bytes, version)) = found else {
            return no("NOT_FOUND");
        };
        if body["etag"].as_str() != Some(version) {
            return no("CHANGED");
        }
        let at = body["at"].as_u64().unwrap() as usize;
        let mut piece = bytes[at..bytes.len().min(at + PIECE)].to_vec();
        let answer =
            json!({"ok":true,"etag":version,"size":bytes.len(),"hash":hash(bytes),"at":at});
        if self.bends > 0 && !piece.is_empty() {
            self.bends -= 1;
            piece[0] ^= 1;
        }
        let mut answer = answer;
        answer["data"] = json!(STANDARD.encode(piece));
        Ok(answer)
    }
    /// One piece of a file from the Mac, as `takeFile` in `apps/mcp/src/http/movingFiles.js` takes it.
    fn take(&mut self, body: &Value) -> Result<Value, No> {
        let size = body["size"].as_u64().unwrap() as usize;
        let at = body["at"].as_u64().unwrap() as usize;
        let sum = body["hash"].as_str().unwrap().to_owned();
        let piece = STANDARD.decode(body["data"].as_str().unwrap()).unwrap();
        assert!(piece.len() <= PIECE);
        let whole = if at == 0 && piece.len() == size {
            piece
        } else {
            let held = self.pieces.entry(sum.clone()).or_default();
            if held.len() == at {
                held.extend(&piece);
            }
            if held.len() < size {
                return Ok(json!({"ok":true,"have":held.len()}));
            }
            self.pieces.remove(&sum).unwrap()
        };
        if hash(&whole) != sum {
            return no("DAMAGED");
        }
        let version = self.version();
        if let Some(name) = body["attachment"].as_str() {
            self.attachments
                .insert(name.into(), (whole, version.clone()));
        } else {
            let (id, path) = (body["id"].as_str().unwrap(), body["path"].as_str().unwrap());
            if !self.notes.contains_key(id) {
                if self.notes.values().any(|k| k.path == path) {
                    return no("TAKEN");
                }
                let path = path.to_owned();
                self.notes.insert(
                    id.into(),
                    Kept {
                        path,
                        ..Kept::default()
                    },
                );
            }
            let kept = self.notes.get_mut(id).unwrap();
            assert!(kept.text.is_none(), "a note is never overwritten by bytes");
            kept.file = Some((whole, version.clone()));
        }
        Ok(json!({"ok":true,"have":size,"etag":version}))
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
                assert_eq!(body["files"], true);
                let items = self.items();
                let count = |of: fn(&Item) -> bool| items.iter().filter(|i| of(i)).count();
                let bytes: u64 = items.iter().map(|i| i.size).sum();
                Ok(
                    json!({"ok":true,"notes":count(|i| i.kind == "note"),"files":count(|i| i.kind == "file" || i.kind == "attachment"),"bytes":bytes,"people":2}),
                )
            }
            "file" => self.piece(body),
            "send" if self.on_mac != server => no("ANOTHER_MAC"),
            "send" if self.unborn.is_some() => no("NOT_READY"),
            "send" => self.take(body),
            "list" if self.on_mac.is_some() && self.on_mac != server => no("NO_STORAGE"),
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
                    .filter(|i| i.kind != "folder" && known.contains(i.id.as_str()));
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
            .filter(|i| i.kind != "folder")
            .map(|i| {
                let bytes = engine.outgoing(&i.id, &i.kind).unwrap();
                let text = match i.kind.as_str() {
                    "note" => String::from_utf8(bytes).unwrap(),
                    _ => shown(&bytes),
                };
                (i.path, text, i.team)
            })
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect()
    }
    /// A file kept here as the app keeps one: its pieces, then its place.
    fn keep(&self, bytes: &[u8], mut place: Value) -> Value {
        let (sum, size) = (hash(bytes), bytes.len());
        for (n, piece) in bytes.chunks(512 * 1024).enumerate() {
            self.run(json!({"op":"file_piece","hash":sum,"size":size,"at":n * 512 * 1024,"data":STANDARD.encode(piece)})).unwrap();
        }
        place["op"] = json!("file_keep");
        (place["hash"], place["size"]) = (json!(sum), json!(size));
        self.run(place).unwrap()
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

const PNG: [u8; 7] = [0x89, b'P', b'N', b'G', 0, 255, 10];

fn filled() -> Cloud {
    let mut state = State::default();
    state.put(1, "plans/a.md", "# A", true);
    state.put(2, "plans/b.md", "# B é", true);
    state.put(3, "hr/pay.md", "secret", false);
    state.notes.get_mut("folder-hr").unwrap().team = false;
    state.put(4, "readme.md", "---\nx: [\n---\nhi", true);
    state.put(5, "plans/deep/c.md", "", true);
    state.file(16, "plans/pic.png", &PNG, true);
    state.file(17, "hr/sums.csv", "a,b\né,2\n".as_bytes(), false);
    state.attach("paste-1.png", &PNG);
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
        json!({"from":"cloud","to":"mac","notes":5,"files":3,"bytes":53,"people":2})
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
            .filter(|i| i.kind != "folder")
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

mod carried;
mod interrupted;
mod real;
