//! Explicit, session-only sharing. The console never receives a database handle,
//! the native credential, or the local reader grant.
use context_connection::{gateway_base, Credential, Owner, TokenSource};
use context_engine::Engine;
use context_mac_link::{Dialler, Failed, WorkspaceRoute};
use context_settings::DEFAULT_GATEWAY_ENDPOINT;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::task::JoinHandle;
use uuid::Uuid;
use workspace_host::{Consent, Host};
mod hosting;
pub use hosting::host_workspace;
mod moves;
pub use moves::Moves;
mod notes;
pub use notes::local_notes;
mod wire;

#[derive(Deserialize, Serialize)]
struct Reader {
    #[serde(rename = "readerAt")]
    reader_at: u64,
    #[serde(default)]
    editable: bool,
    id: String,
    name: String,
}
#[derive(Deserialize, Serialize)]
struct Team {
    #[serde(rename = "ownerAt")]
    owner_at: u64,
    id: String,
    name: String,
    readers: Vec<Reader>,
}
#[derive(Deserialize, Serialize)]
struct Audience {
    workspaces: Vec<Team>,
}

async fn credential(tokens: &dyn TokenSource) -> Result<Credential, u16> {
    let held = tokens.credential().await.ok_or(401u16)?;
    if Some(&held.base_url) != gateway_base(DEFAULT_GATEWAY_ENDPOINT).as_ref()
        || tokens.owner().as_ref() != Some(&held.owner)
    {
        return Err(403);
    }
    Ok(held)
}

async fn choices(tokens: &dyn TokenSource) -> Result<(Owner, Audience), u16> {
    let held = credential(tokens).await?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| 503u16)?;
    let response = client
        .get(format!("{}/device-workspace/audience", held.base_url))
        .bearer_auth(&held.token)
        .send()
        .await
        .map_err(|_| 503u16)?;
    if !response.status().is_success() {
        return Err(response.status().as_u16());
    }
    let choices: Audience = response.json().await.map_err(|_| 503u16)?;
    if tokens.owner().as_ref() != Some(&held.owner) {
        return Err(403);
    }
    Ok((held.owner, choices))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub id: String,
    pub workspace: String,
    reader: String,
    roots: HashSet<String>,
    #[serde(default)]
    editable: bool,
    #[serde(default)]
    mcp: bool,
}

struct Active {
    owner: Owner,
    consent: Consent,
    status: Arc<Mutex<&'static str>>,
    task: JoinHandle<()>,
    choice: Value,
}
impl Drop for Active {
    fn drop(&mut self) {
        self.consent.revoke();
        self.task.abort();
    }
}

#[derive(Default)]
pub struct Shares(
    Mutex<HashMap<String, Active>>,
    Mutex<Option<(Owner, Arc<Audience>)>>,
    std::sync::atomic::AtomicU64,
);
impl Shares {
    pub async fn audience(&self, tokens: &dyn TokenSource) -> Result<Value, u16> {
        let window = self.2.load(std::sync::atomic::Ordering::Acquire);
        let (owner, teams) = choices(tokens).await?;
        let result = json!(teams);
        let mut cache = self.1.lock().unwrap();
        if self.2.load(std::sync::atomic::Ordering::Acquire) != window {
            return Err(403);
        }
        *cache = Some((owner, Arc::new(teams)));
        Ok(result)
    }
    pub fn stop(&self, id: &str) {
        let mut active = self.0.lock().unwrap();
        self.1.lock().unwrap().take();
        active.remove(id);
    }
    pub fn clear(&self) {
        let mut active = self.0.lock().unwrap();
        self.2.fetch_add(1, std::sync::atomic::Ordering::Release);
        active.clear();
        self.1.lock().unwrap().take();
    }
    pub fn retain_owner(&self, current: Option<Owner>) {
        self.0
            .lock()
            .unwrap()
            .retain(|_, s| Some(&s.owner) == current.as_ref());
    }
    pub fn status(&self, id: &str) -> Value {
        let mut all = self.0.lock().unwrap();
        let Some(link) = all.get(id) else {
            return json!({"state":"off"});
        };
        if link.task.is_finished() {
            all.remove(id);
            return json!({"state":"stopped"});
        }
        let mut result = link.choice.clone();
        result["state"] = json!(*link.status.lock().unwrap());
        result
    }
    pub fn start(
        &self,
        tokens: Arc<dyn TokenSource>,
        engine: Arc<Mutex<Engine>>,
        selection: Selection,
    ) -> Result<Value, u16> {
        let owner = tokens.owner().ok_or(401u16)?;
        let Selection {
            id,
            workspace,
            reader,
            roots,
            editable,
            mcp,
        } = selection;
        let (name, owner_at, reader_at, approval) = {
            let cache = self.1.lock().unwrap();
            let (_, teams) = cache
                .as_ref()
                .filter(|(who, _)| who == &owner)
                .ok_or(403u16)?;
            let team = teams
                .workspaces
                .iter()
                .find(|w| w.id == workspace)
                .ok_or(403u16)?;
            let person = team.readers.iter().find(|r| r.id == reader).ok_or(403u16)?;
            if editable && !person.editable {
                return Err(403);
            }
            (
                format!("{} in {}", person.name, team.name),
                team.owner_at,
                person.reader_at,
                teams.clone(),
            )
        };
        let choice = json!({"workspace":workspace,"reader":reader,"roots":roots,"name":name,"editable":editable,"mcp":mcp});
        let machine = Uuid::new_v4().to_string();
        let share = Uuid::new_v4().to_string();
        let (host, consent) = if editable {
            Host::editable(engine, &machine, &workspace, roots)
        } else {
            Host::selected_writer(engine, &machine, &workspace, roots)
        }
        .map_err(|_| 400u16)?;
        let grant = consent.approve(&reader).ok_or(400u16)?;
        let status = Arc::new(Mutex::new("connecting"));
        let mut active = self.0.lock().unwrap();
        // Opening the engine can block behind a local save. Check the original
        // audience again under the registration lock that clear/stop also hold.
        if !self
            .1
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|(_, current)| Arc::ptr_eq(current, &approval))
            || tokens.owner().as_ref() != Some(&owner)
        {
            return Err(403);
        }
        if active.get(&id).is_some_and(|s| !s.task.is_finished()) {
            return Err(409);
        }
        let link = Link {
            owner: owner.clone(),
            tokens,
            machine,
            workspace,
            reader,
            share,
            owner_at,
            reader_at,
            editable,
            mcp,
            grant,
            host: Arc::new(Mutex::new(host)),
            status: status.clone(),
            consent: consent.clone(),
        };
        let task = tokio::spawn(link.run());
        active.insert(
            id.clone(),
            Active {
                owner,
                consent,
                status,
                task,
                choice,
            },
        );
        drop(active);
        Ok(self.status(&id))
    }
}

struct Link {
    owner: Owner,
    tokens: Arc<dyn TokenSource>,
    machine: String,
    workspace: String,
    reader: String,
    share: String,
    owner_at: u64,
    reader_at: u64,
    editable: bool,
    mcp: bool,
    grant: String,
    host: Arc<Mutex<Host>>,
    consent: Consent,
    status: Arc<Mutex<&'static str>>,
}
impl Link {
    fn route(&self) -> WorkspaceRoute<'_> {
        WorkspaceRoute {
            workspace: &self.workspace,
            reader: &self.reader,
            machine: &self.machine,
            share: &self.share,
            owner_at: self.owner_at,
            reader_at: self.reader_at,
            editable: self.editable,
            mcp: self.mcp,
        }
    }
    fn allowed(&self) -> bool {
        self.tokens.owner().as_ref() == Some(&self.owner)
            && self.consent.allowed(&self.reader, &self.grant)
    }
    async fn run(self) {
        let dial = Dialler::default();
        let mut delay = 1;
        while self.allowed() {
            let held = match credential(self.tokens.as_ref()).await {
                Ok(held) => held,
                // A token refresh can fail during an outage. Never reuse an
                // expired token or reconnect as a different account.
                Err(401) if self.allowed() => {
                    *self.status.lock().unwrap() = "offline";
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                    delay = (delay * 2).min(30);
                    continue;
                }
                Err(_) => break,
            };
            if held.owner != self.owner || !self.allowed() {
                break;
            }
            match dial
                .workspace(&held.base_url, &held.token, self.route())
                .await
            {
                Ok(socket) => match self.serve(socket).await {
                    wire::End::Stop => break,
                    wire::End::Renew => {
                        delay = 1;
                        *self.status.lock().unwrap() = "connecting";
                        continue;
                    }
                    wire::End::Lost => {}
                },
                Err(Failed::SignedOut) => {
                    self.tokens.refused(&held.token).await;
                    break;
                }
                Err(Failed::NotAllowed) => break,
                Err(Failed::Unreachable) => {}
            }
            *self.status.lock().unwrap() = "offline";
            tokio::time::sleep(Duration::from_secs(delay)).await;
            delay = (delay * 2).min(30);
        }
        self.consent.revoke();
    }
}

#[cfg(test)]
mod tests;
