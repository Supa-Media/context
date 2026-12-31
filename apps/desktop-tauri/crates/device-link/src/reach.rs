//! The owner's own notes from their other devices and connected AI apps, while
//! this Mac is on.
//!
//! Each workspace hosted on this Mac keeps one outbound connection to the
//! gateway, dialled with this Mac's own grant. It answers one account: the one
//! that dialled it. The gateway checks who is asking on every request, and
//! this side runs each command through the same door as the main window
//! ([`super::local_notes`]), so it reaches a workspace hosted for the signed-in
//! account and nothing else on this Mac.
use super::{wire, TokenSource};
use context_connection::{Credential, Owner};
use context_engine::device::Device;
use context_mac_link::{Dialler, Failed, OwnRoute, Socket};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{sync::Notify, task::JoinHandle, time::Instant};
use uuid::Uuid;

/// Runs one `{workspaceId, command}` on this Mac: `local_notes`, bound by the app.
type Notes = Arc<dyn Fn(Value) -> Value + Send + Sync>;
/// The workspaces hosted on this Mac for the signed-in account: [`hosted`].
type Hosted = Arc<dyn Fn() -> Vec<String> + Send + Sync>;

/// How often the list is looked at again when nothing said it changed.
const LOOK: Duration = Duration::from_secs(60);
/// A connection the gateway ended is not dialled again before this.
const REST: Duration = Duration::from_secs(300);

/// Ids of the workspaces hosted here for whoever is signed in. A workspace that
/// exists only on this Mac has no address in the cloud and is not among them.
pub fn hosted(tokens: &dyn TokenSource, device: &Mutex<Device>) -> Vec<String> {
    let Ok(mut device) = device.lock() else {
        return vec![];
    };
    let Some(owner) = tokens.owner() else {
        return vec![];
    };
    if owner.local_partition().is_none() || device.account(owner.local_partition()).is_err() {
        return vec![];
    }
    let Ok(catalog) = device.catalog() else {
        return vec![];
    };
    let spaces = catalog["spaces"].as_array().cloned().unwrap_or_default();
    spaces
        .iter()
        .filter(|space| space["slug"].is_string())
        .filter_map(|space| Some(space["id"].as_str()?.to_owned()))
        .collect()
}

/// Keeps the connections in step with the account and its hosted workspaces.
/// Dropping it ends them all.
pub struct Reach {
    changed: Arc<Notify>,
    task: JoinHandle<()>,
}
impl Drop for Reach {
    fn drop(&mut self) {
        self.task.abort();
    }
}
impl Reach {
    /// Must be called inside a Tokio runtime.
    pub fn start(
        tokens: Arc<dyn TokenSource>,
        hosted: Hosted,
        notes: Notes,
        computer: &str,
    ) -> Self {
        let changed = Arc::new(Notify::new());
        let task = tokio::spawn(keep(
            tokens,
            hosted,
            notes,
            encoded(computer),
            changed.clone(),
        ));
        Self { changed, task }
    }
    /// The account changed, or a workspace was hosted here.
    pub fn changed(&self) {
        self.changed.notify_one();
    }
}

struct Running {
    owner: Owner,
    started: Instant,
    task: JoinHandle<()>,
}
impl Drop for Running {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn keep(
    tokens: Arc<dyn TokenSource>,
    hosted: Hosted,
    notes: Notes,
    computer: String,
    changed: Arc<Notify>,
) {
    let mut running: HashMap<String, Running> = HashMap::new();
    loop {
        let owner = tokens.owner();
        let look = hosted.clone();
        let ids = tokio::task::spawn_blocking(move || look())
            .await
            .unwrap_or_default();
        running.retain(|id, link| {
            Some(&link.owner) == owner.as_ref()
                && ids.contains(id)
                && !(link.task.is_finished() && link.started.elapsed() > REST)
        });
        if let Some(owner) = owner {
            for id in ids {
                running.entry(id.clone()).or_insert_with(|| {
                    let link = OwnLink {
                        owner: owner.clone(),
                        tokens: tokens.clone(),
                        workspace: id,
                        machine: Uuid::new_v4().to_string(),
                        share: Uuid::new_v4().to_string(),
                        computer: computer.clone(),
                        notes: notes.clone(),
                        status: Mutex::new("connecting"),
                    };
                    Running {
                        owner: owner.clone(),
                        started: Instant::now(),
                        task: tokio::spawn(async move { wire::run(&link).await }),
                    }
                });
            }
        }
        tokio::select! {
            _ = changed.notified() => {}
            _ = tokio::time::sleep(LOOK) => {}
        }
    }
}

/// A computer's name as a header can carry it, at most 60 characters of it.
fn encoded(name: &str) -> String {
    let shown: String = name
        .chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect::<String>()
        .trim_end_matches(".local")
        .to_owned();
    url::form_urlencoded::byte_serialize(shown.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}

pub(super) struct OwnLink {
    pub(super) owner: Owner,
    pub(super) tokens: Arc<dyn TokenSource>,
    pub(super) workspace: String,
    pub(super) machine: String,
    pub(super) share: String,
    pub(super) computer: String,
    pub(super) notes: Notes,
    pub(super) status: Mutex<&'static str>,
}

impl wire::Side for OwnLink {
    fn owner(&self) -> &Owner {
        &self.owner
    }
    fn tokens(&self) -> &dyn TokenSource {
        self.tokens.as_ref()
    }
    fn status(&self) -> &Mutex<&'static str> {
        &self.status
    }
    async fn dial(&self, dial: &Dialler, held: &Credential) -> Result<Socket, Failed> {
        let route = OwnRoute {
            workspace: &self.workspace,
            machine: &self.machine,
            share: &self.share,
            computer: &self.computer,
        };
        dial.own_workspace(&held.base_url, &held.token, route).await
    }
    fn agreed(&self, ready: &Value) -> bool {
        ready["own"] == true && ready["share"] == self.share
    }
    fn allowed(&self) -> bool {
        self.tokens.owner().as_ref() == Some(&self.owner)
    }
    async fn answer(&self, text: &str) -> Option<String> {
        let ask: wire::Operation = serde_json::from_str(text).ok()?;
        if ask.kind != "own"
            || ask.workspace != self.workspace
            || ask.machine != self.machine
            || ask.share != self.share
            || ask.id.len() > 128
            || !self.allowed()
        {
            return None;
        }
        let notes = self.notes.clone();
        let payload = json!({"workspaceId":self.workspace,"command":ask.command});
        // The engine blocks, and a large save must not hold up the heartbeat's thread.
        let mut answer = tokio::task::spawn_blocking(move || notes(payload))
            .await
            .ok()?;
        let reply = if answer["ok"] == true {
            let value = answer["value"].take();
            if value.to_string().len() > 4 * 1024 * 1024 {
                json!({"type":"result","id":ask.id,"status":413})
            } else {
                json!({"type":"result","id":ask.id,"status":200,"data":{"result":value}})
            }
        } else {
            json!({"type":"result","id":ask.id,"status":answer["status"]})
        };
        // Signed out while it ran: the answer goes nowhere.
        self.allowed().then(|| reply.to_string())
    }
}
