//! Workspaces kept on this computer with no screen (docs/decisions/app-and-console/server-hosting.md).
//!
//! What the desktop app does for its owner's Mac, done for a server: the same store, the same move and the same outbound
//! connection (`context_device_link`), asked for from the app through this computer's own socket instead of a window.
//!
//! The grant this computer was paired with opens no notes and never will. Each workspace moved here has a grant of its
//! own, which its owner approves in the app and which reaches that workspace alone (`SCOPE`). With the system service
//! all of it, grants and notes, is in the keeper's account, where no bot's run can open it.

use crate::protocol::{Host as Ask, HostOp, Hosted, RunnerMsg};
use crate::state::{check_private, make_private_dir, write_private, State};
use anyhow::Result;
use context_connection::{
    ConnectionRecord, Connector, GatewayConnection, Pending, SecretStore, TokenSource,
};
use context_device_link::{Moves, Notes, Reach};
use context_engine::{
    device::Device,
    moves::{places, Place},
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex as Lock};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Mutex};

/// The desktop's own two scopes, and the one that keeps the grant to the workspace it was made at.
const HOST_SCOPE: &str = "context:host";
const SCOPE: &str = "context:write context:private context:host";
/// How long the owner's yes may take. The app gives it at once.
const SIGN_IN_WAIT: Duration = Duration::from_secs(10 * 60);
/// A grant nothing came of is given back after this.
const UNUSED: Duration = Duration::from_secs(24 * 60 * 60);
const LOOK: Duration = Duration::from_secs(6 * 60 * 60);
/// What an answer may carry (`machineProtocol.schema.json`).
const LONGEST: usize = 60_000;

/// One workspace's grant, in a file only this account reads.
struct GrantFile(PathBuf);

impl SecretStore for GrantFile {
    fn encrypted(&self) -> bool {
        false
    }
    fn load(&self) -> Result<Option<String>, String> {
        if !self.0.exists() {
            return Ok(None);
        }
        check_private(&self.0)
            .and_then(|_| Ok(std::fs::read_to_string(&self.0)?))
            .map(Some)
            .map_err(|e| format!("{e:#}"))
    }
    fn write(&self, value: &str) -> Result<(), String> {
        write_private(&self.0, value.as_bytes()).map_err(|e| format!("{e:#}"))
    }
    fn clear(&self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// A workspace this computer has a grant for.
struct Space {
    connection: Arc<GatewayConnection>,
    moves: Moves,
    reach: Reach,
}

struct Inner {
    folder: PathBuf,
    /// The gateway's origin.
    gateway: String,
    /// What the app calls this computer.
    name: String,
    device: Arc<Lock<Device>>,
    spaces: Mutex<HashMap<String, Arc<Space>>>,
    asked: Mutex<HashMap<String, (Instant, Pending)>>,
    /// One thing at a time for each workspace: letting go of a grant never meets a step, or a newer grant.
    turns: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

#[derive(Clone)]
pub struct Host(Arc<Inner>);

fn folder(state: &State) -> PathBuf {
    state.dir.join("hosting")
}

fn notes(state: &State) -> PathBuf {
    folder(state).join("notes")
}

/// Why this computer's pairing can't be deleted yet, if it can't: a workspace is here, or may be.
pub fn still_here(state: &State) -> Option<String> {
    let n = match places(&notes(state)) {
        Ok(all) => all.iter().filter(|p| p.kept()).count(),
        Err(e) => {
            return Some(format!(
                "The workspaces kept on this computer can't be read ({}), so nothing was deleted.",
                e.code()
            ))
        }
    };
    (n > 0).then(|| {
        format!(
            "{n} workspace{} kept on this computer, and deleting its pairing would delete the notes. Move {} to Context Cloud first: in the Context app, open the workspace, then Settings, Hosting.",
            if n == 1 { " is" } else { "s are" },
            if n == 1 { "it" } else { "them" },
        )
    })
}

/// Gives back every access this computer still has, before its pairing goes. Only once nothing is kept here.
pub async fn give_all_back(state: &State) {
    let grants = std::fs::read_dir(folder(state).join("grants"));
    for grant in grants.into_iter().flatten().flatten() {
        let store = Arc::new(GrantFile(grant.path()));
        let connection = GatewayConnection::new(store, Connector::new(), || {});
        connection.load().await;
        connection.give_back().await;
    }
}

fn refuse(status: u16, message: &str) -> (u16, Value) {
    (status, json!({ "message": message }))
}

/// An id is a file's name here.
fn valid(id: &str) -> bool {
    crate::protocol::valid_id(id) && !id.starts_with('.')
}

/// The id of the request the app can approve, from where the gateway sends a browser that opens it.
fn request_id(location: &url::Url) -> Option<String> {
    let (_, id) = location
        .query_pairs()
        .find(|(key, _)| key == "request_id")?;
    let fits = (16..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    (location.path() == "/authorize" && fits).then(|| id.into_owned())
}

impl Host {
    /// Opens what is kept here and reaches out for it. None where workspaces can't be hosted: a gateway of somebody's
    /// own, or a folder that can't be written.
    pub async fn open(state: &State, endpoint: &str, name: &str) -> Option<Host> {
        if !context_device_link::hosts_through(endpoint) {
            return None;
        }
        let folder = folder(state);
        for dir in [folder.clone(), folder.join("grants"), folder.join("notes")] {
            if let Err(e) = make_private_dir(&dir) {
                eprintln!("hosting: {e:#}");
                return None;
            }
        }
        let host = Host(Arc::new(Inner {
            gateway: context_connection::gateway_base(endpoint)?,
            name: name.to_string(),
            device: Arc::new(Lock::new(Device::new(folder.join("notes")))),
            folder,
            spaces: Mutex::default(),
            asked: Mutex::default(),
            turns: Mutex::default(),
        }));
        for entry in std::fs::read_dir(host.0.folder.join("grants"))
            .ok()?
            .flatten()
        {
            let id = entry.file_name().to_string_lossy().into_owned();
            if valid(&id) && !id.contains('.') {
                host.space(&id, None).await;
            }
        }
        // Ends with the last of the others: it holds nothing that keeps them.
        let looking = Arc::downgrade(&host.0);
        tokio::spawn(async move {
            while let Some(inner) = looking.upgrade() {
                Host(inner).tidy().await;
                tokio::time::sleep(LOOK).await;
            }
        });
        Some(host)
    }

    /// One ask of the owner's, answered on `out` whenever it is done. The connection never waits for it.
    pub fn answer(&self, ask: Ask, out: mpsc::Sender<RunnerMsg>) {
        let host = self.clone();
        // On a thread that may block: a step reads and hashes files, and a small server has one thread for its socket.
        let here = tokio::runtime::Handle::current();
        let work = async move {
            let (op, ask_id) = (ask.op, ask.ask_id.clone());
            let (status, body) = host.run(ask).await;
            if status != 200 {
                eprintln!("hosting: {op:?} answered {status}");
            }
            let body = Some(fitted(body)).filter(|b| b != "null");
            let _ = out
                .send(RunnerMsg::Hosted(Hosted {
                    ask_id,
                    status,
                    body,
                }))
                .await;
        };
        tokio::task::spawn_blocking(move || here.block_on(work));
    }

    async fn turn(&self, id: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let one = self
            .0
            .turns
            .lock()
            .await
            .entry(id.to_string())
            .or_default()
            .clone();
        one.lock_owned().await
    }

    async fn run(&self, ask: Ask) -> (u16, Value) {
        if !valid(&ask.workspace_id) {
            return refuse(400, "That is not a workspace.");
        }
        let _one = self.turn(&ask.workspace_id).await;
        match ask.op {
            HostOp::Begin => self.begin(&ask.workspace_id, ask.slug.as_deref()).await,
            HostOp::Finish => self.finish(&ask.workspace_id, ask.answer.as_deref()).await,
            HostOp::Move => self.step(ask).await,
            HostOp::Leave => {
                if self.busy_with(&ask.workspace_id).await {
                    return refuse(409, "Its notes are on this computer. Move them first.");
                }
                self.leave(&ask.workspace_id).await;
                (200, Value::Null)
            }
        }
    }

    async fn held(&self, id: &str) -> Option<Arc<Space>> {
        self.0.spaces.lock().await.get(id).cloned()
    }

    async fn begin(&self, id: &str, slug: Option<&str>) -> (u16, Value) {
        if let Some(space) = self.held(id).await {
            if space.connection.token().await.is_some() {
                return (200, json!({ "connected": true }));
            }
            // Offline, not refused: asking for another grant would not get through either.
            if space.connection.base_url().is_some() {
                return refuse(503, "This computer can't reach Context right now.");
            }
        }
        let Some(slug) = slug else {
            return refuse(400, "Which workspace?");
        };
        let endpoint = format!("{}/@{slug}/mcp", self.0.gateway);
        let connector = Connector::new();
        let pending = match connector.begin_with(&endpoint, &self.0.name, SCOPE).await {
            Ok(pending) => pending,
            Err(e) => return refuse(503, &e.to_string()),
        };
        let request = match connector.redirect_of(&pending.authorize).await {
            Some((302 | 303 | 307, location)) => request_id(&location),
            _ => None,
        };
        let Some(request) = request else {
            return refuse(503, "Context did not take this computer's request.");
        };
        let mut asked = self.0.asked.lock().await;
        asked.retain(|_, (at, _)| at.elapsed() < SIGN_IN_WAIT);
        asked.insert(id.to_string(), (Instant::now(), pending));
        (200, json!({ "request": request }))
    }

    async fn finish(&self, id: &str, answer: Option<&str>) -> (u16, Value) {
        let pending = self.0.asked.lock().await.remove(id);
        let (Some(answer), Some((at, pending))) = (answer, pending) else {
            return refuse(
                409,
                "This computer isn't waiting for an approval. Try again.",
            );
        };
        if at.elapsed() >= SIGN_IN_WAIT {
            return refuse(409, "The approval took too long. Try again.");
        }
        let connector = Connector::new();
        let record = match connector.finish_at(pending, answer).await {
            Ok(record) => record,
            Err(e) => return refuse(409, &e.to_string()),
        };
        // A wider grant is one this computer was never meant to have.
        if !record.scope.split_whitespace().any(|s| s == HOST_SCOPE) {
            connector.revoke(&record).await;
            return refuse(
                409,
                "Context gave this computer the wrong kind of access, so it was given back.",
            );
        }
        if !self.space(id, Some(record)).await {
            return refuse(503, "This computer could not save its access.");
        }
        (200, json!({ "connected": true }))
    }

    async fn step(&self, ask: Ask) -> (u16, Value) {
        let id = ask.workspace_id.clone();
        let action = ask.action.as_deref().unwrap_or("");
        let Some(place) = self.place(&id).await else {
            return refuse(503, "This computer can't read what it keeps.");
        };
        // From what is on the disk, so it is as true with no access and no internet.
        if action == "status" {
            return (
                200,
                said(json!({ "pending": place.asked, "here": place.here })),
            );
        }
        // Asked again after an answer that got lost.
        if place.asked.is_none() {
            match (action, ask.to.as_deref()) {
                ("step", Some("mac")) if place.here => {
                    return (200, said(json!({ "step": "done" })))
                }
                ("step", Some("cloud")) if place.returned => {
                    self.leave(&id).await;
                    return (200, said(json!({ "step": "done" })));
                }
                ("step", Some("cloud")) if !place.here => {
                    return refuse(409, "Its notes aren't on this computer any more.")
                }
                _ => {}
            }
        }
        let Some(space) = self.held(&id).await else {
            // Whatever was copied is only a copy.
            return match action {
                "cancel" if !place.kept() => (200, said(Value::Null)),
                _ => refuse(401, "Connect this computer to the workspace first."),
            };
        };
        let mut payload = json!({ "workspaceId": id, "action": action });
        for (field, value) in [("to", &ask.to), ("approval", &ask.approval)] {
            if let Some(value) = value {
                payload[field] = json!(value);
            }
        }
        let answer = space
            .moves
            .answer(space.connection.as_ref(), &self.0.device, payload)
            .await;
        if answer["ok"] == true {
            let done = answer["value"]["step"] == "done";
            if done {
                space.reach.changed();
            }
            if (done || action == "cancel") && !self.busy_with(&id).await {
                self.leave(&id).await;
            }
        }
        // Said the same way as having none, so the app connects it again.
        if answer["ok"] == false && space.connection.base_url().is_none() {
            return refuse(401, "Connect this computer to the workspace first.");
        }
        (200, answer)
    }

    /// Where a workspace is, or None where this computer can't tell.
    async fn place(&self, id: &str) -> Option<Place> {
        let notes = self.0.folder.join("notes");
        let all = tokio::task::spawn_blocking(move || places(&notes))
            .await
            .ok()?
            .ok()?;
        // More than one only if it was here under two accounts: the one that holds something is the one that counts.
        let mut its: Vec<Place> = all.into_iter().filter(|p| p.id == id).collect();
        its.sort_by_key(|p| (!p.kept(), !p.returned));
        Some(its.into_iter().next().unwrap_or(Place {
            id: id.into(),
            here: false,
            asked: None,
            returned: false,
        }))
    }

    /// Whether letting go of the grant would leave notes, or a switch, that nobody can reach. Not known is not "no".
    async fn busy_with(&self, id: &str) -> bool {
        self.place(id).await.is_none_or(|p| p.kept())
    }

    async fn leave(&self, id: &str) {
        let gone = self.0.spaces.lock().await.remove(id);
        if let Some(space) = gone {
            space.connection.give_back().await;
        }
    }

    /// Grants nothing came of: the owner looked at the review and went away.
    async fn tidy(&self) {
        let ids: Vec<String> = self.0.spaces.lock().await.keys().cloned().collect();
        for id in ids {
            let old = std::fs::metadata(self.grant(&id))
                .and_then(|m| m.modified())
                .is_ok_and(|at| at.elapsed().is_ok_and(|e| e > UNUSED));
            let _one = self.turn(&id).await;
            if old && !self.busy_with(&id).await {
                self.leave(&id).await;
            }
        }
    }

    fn grant(&self, id: &str) -> PathBuf {
        self.0.folder.join("grants").join(id)
    }

    /// Connects a workspace, with a new grant or the one saved here. False when there is none to be had.
    async fn space(&self, id: &str, record: Option<ConnectionRecord>) -> bool {
        let store = Arc::new(GrantFile(self.grant(id)));
        let connection = Arc::new(GatewayConnection::new(store, Connector::new(), || {
            eprintln!("hosting: a workspace's access was taken away; its notes stay here");
        }));
        match record {
            Some(record) => {
                if let Err(e) = connection.connect(record).await {
                    eprintln!("hosting: {e}");
                    return false;
                }
            }
            None => connection.load().await,
        }
        if connection.base_url().is_none() {
            return false;
        }
        let reach = self.reach(id, connection.clone());
        let space = Arc::new(Space {
            connection,
            moves: Moves::default(),
            reach,
        });
        self.0.spaces.lock().await.insert(id.to_string(), space);
        true
    }

    /// The owner's devices and the people it is shared with, through this workspace's own connection and no other's.
    fn reach(&self, id: &str, tokens: Arc<GatewayConnection>) -> Reach {
        let (device, with, only) = (self.0.device.clone(), tokens.clone(), id.to_string());
        let hosted = Arc::new(move || {
            let mut all = context_device_link::hosted(with.as_ref(), &device);
            all.retain(|(id, _)| *id == only);
            all
        });
        let (device, with) = (self.0.device.clone(), tokens.clone());
        let own = Arc::new(move |payload| {
            context_device_link::local_notes(with.as_ref(), &device, payload)
        });
        let (device, with) = (self.0.device.clone(), tokens.clone());
        let people = Arc::new(move |payload| {
            context_device_link::people_notes(with.as_ref(), &device, payload)
        });
        Reach::start(tokens, hosted, Notes { own, people }, &self.0.name)
    }
}

fn said(value: Value) -> Value {
    json!({ "ok": true, "value": value })
}

/// As JSON that fits in a frame. Only the names of what could not move can be long, and the first ones say enough.
fn fitted(mut body: Value) -> String {
    let mut text = body.to_string();
    while text.len() > LONGEST {
        let Some(items) = body["items"].as_array_mut().filter(|i| i.len() > 1) else {
            return json!({ "ok": false, "status": 413 }).to_string();
        };
        items.truncate(items.len() / 2);
        text = body.to_string();
    }
    text
}

#[cfg(test)]
mod tests;
