//! Moving a workspace between Context Cloud and this Mac, one bounded step a call.
//!
//! The page says which way and, at the end, passes the owner's approval; it never sees a note, a path on disk or the
//! server id. Each step reads the cloud with this Mac's own credential and checks the signed-in account again under
//! the device lock. Nothing runs between two calls, so a page that goes away leaves the workspace where it was, and
//! the next call carries on from what is already here (`docs/decisions/storage-and-credentials/hosting-moves.md`).
use super::{credential, Owner, TokenSource};
use context_engine::{
    device::Device,
    moves::{cloud_id, digest, etag, Item},
    Error,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::Mutex,
    time::Duration,
};

mod diff;
use diff::{next, Op};

const READS: usize = 200;
const OPS: usize = 200;
const OPS_BYTES: u64 = 4 * 1024 * 1024;
/// An approval nobody gave: good only for hearing again what a switch that already happened answered.
const NONE_GIVEN: &str = "0000000000000000000000000000000000000000000000000000000000000000";

#[derive(Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
enum To {
    Mac,
    Cloud,
}
impl To {
    fn name(self) -> &'static str {
        match self {
            To::Mac => "mac",
            To::Cloud => "cloud",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    /// What would move, and why it cannot if it cannot.
    Plan,
    /// The next bounded piece. Asks for the approval when only the switch is left.
    Step,
    Cancel,
    /// Whether a switch was asked for and its answer never came. Touches no network.
    Status,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    workspace_id: String,
    action: Action,
    to: Option<To>,
    approval: Option<String>,
}

/// Why a step stopped. The workspace is where it was, unless `asked` is still set, when the next step settles it.
#[derive(Debug, Default, PartialEq)]
struct Stop {
    status: u16,
    message: Option<String>,
    items: Vec<String>,
}
fn stop(status: u16) -> Stop {
    Stop {
        status,
        ..Stop::default()
    }
}

#[derive(Debug)]
enum No {
    Refused {
        code: String,
        message: Option<String>,
    },
    /// Nobody knows what happened to it.
    Unheard(u16),
}
impl From<No> for Stop {
    fn from(no: No) -> Self {
        match no {
            No::Unheard(status) => stop(status),
            No::Refused { code, message } => Stop {
                status: if code == "FORBIDDEN" { 403 } else { 409 },
                message,
                items: vec![],
            },
        }
    }
}

/// The notes here under their cloud ids, each one's id on this Mac, and every id this Mac has ever had.
type Here = (Vec<Item>, HashMap<String, String>, HashSet<String>);

trait Door: Sync {
    fn ask(&self, body: Value) -> impl Future<Output = Result<Value, No>> + Send;
}

struct Gateway<'a> {
    tokens: &'a dyn TokenSource,
    owner: &'a Owner,
}
impl Door for Gateway<'_> {
    async fn ask(&self, body: Value) -> Result<Value, No> {
        let held = credential(self.tokens).await.map_err(No::Unheard)?;
        if &held.owner != self.owner {
            return Err(No::Unheard(403));
        }
        let response = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|_| No::Unheard(503))?
            .post(format!("{}/device-workspace/move", held.base_url))
            .bearer_auth(&held.token)
            .json(&body)
            .send()
            .await
            .map_err(|_| No::Unheard(503))?;
        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            self.tokens.refused(&held.token).await;
            return Err(No::Unheard(401));
        }
        heard(
            status.is_success(),
            response.json().await.map_err(|_| No::Unheard(503))?,
        )
    }
}

/// Only an answer that says yes or names a refusal is one. Anything else is not heard.
fn heard(success: bool, answer: Value) -> Result<Value, No> {
    match (success, answer["ok"].as_bool(), answer["code"].as_str()) {
        (true, Some(true), _) => Ok(answer),
        (false, Some(false), Some(code)) => Err(No::Refused {
            code: code.to_owned(),
            message: answer["message"].as_str().map(str::to_owned),
        }),
        _ => Err(No::Unheard(503)),
    }
}

/// What one move has done so far. Losing it costs a new list, never a note.
struct Session {
    owner: Owner,
    to: To,
    listed: HashMap<String, String>,
    missing: Option<Vec<String>>,
    total: usize,
    stuck: HashSet<String>,
    dry: u8,
}

/// One move at a time: a second call waits for the step in hand.
#[derive(Default)]
pub struct Moves(tokio::sync::Mutex<HashMap<String, Session>>);

impl Moves {
    /// Always answers: `{ok:true,value}` or `{ok:false,status,message?,items?}`.
    pub async fn answer(
        &self,
        tokens: &dyn TokenSource,
        device: &Mutex<Device>,
        payload: Value,
    ) -> Value {
        let Some(owner) = tokens.owner() else {
            return json!({"ok":false,"status":401});
        };
        let door = Gateway {
            tokens,
            owner: &owner,
        };
        self.through(&door, tokens, &owner, device, payload).await
    }

    async fn through(
        &self,
        door: &impl Door,
        tokens: &dyn TokenSource,
        owner: &Owner,
        device: &Mutex<Device>,
        payload: Value,
    ) -> Value {
        let answered = async {
            let request: Request = serde_json::from_value(payload).map_err(|_| stop(400))?;
            let approval = request.approval.as_deref();
            if approval.is_some_and(|a| {
                a.len() != 64
                    || !a
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            }) {
                return Err(stop(400));
            }
            let run = Run {
                door,
                tokens,
                owner,
                device,
                id: &request.workspace_id,
            };
            let mut sessions = self.0.lock().await;
            sessions.retain(|_, s| &s.owner == owner);
            match (request.action, request.to) {
                (Action::Status, None) => Ok(json!({"pending": run.device(|d| d.asked(run.id))?})),
                (Action::Plan, Some(to)) => run.plan(to).await,
                (Action::Cancel, None) => {
                    run.cancel().await?;
                    sessions.remove(run.id);
                    Ok(Value::Null)
                }
                (Action::Step, Some(to)) => {
                    if sessions.get(run.id).is_some_and(|s| s.to != to) {
                        sessions.remove(run.id);
                    }
                    let session = sessions
                        .entry(run.id.to_owned())
                        .or_insert_with(|| Session {
                            owner: owner.clone(),
                            to,
                            listed: HashMap::new(),
                            missing: None,
                            total: 0,
                            stuck: HashSet::new(),
                            dry: 0,
                        });
                    let done = run.step(session, approval).await;
                    // A finished move is forgotten; a stopped one starts from a fresh list, keeping what it copied.
                    if !matches!(&done, Ok(at) if at["step"] != "done") {
                        sessions.remove(run.id);
                    }
                    done
                }
                _ => Err(stop(400)),
            }
        };
        match answered.await {
            Ok(value) => json!({"ok":true,"value":value}),
            Err(Stop {
                status,
                message,
                items,
            }) => {
                let mut said = json!({"ok":false,"status":status});
                if let Some(message) = message {
                    said["message"] = json!(message);
                }
                if !items.is_empty() {
                    said["items"] = json!(items);
                }
                said
            }
        }
    }
}

fn at(step: &str, done: usize, total: usize) -> Value {
    json!({"step":step,"done":done,"total":total})
}

struct Run<'a, D> {
    door: &'a D,
    tokens: &'a dyn TokenSource,
    owner: &'a Owner,
    device: &'a Mutex<Device>,
    id: &'a str,
}

impl<D: Door> Run<'_, D> {
    /// Asked under the lock, so an account switch cannot land between the check and the notes.
    fn device<T>(
        &self,
        work: impl FnOnce(&mut Device) -> context_engine::Result<T>,
    ) -> Result<T, Stop> {
        let mut device = self.device.lock().map_err(|_| stop(503))?;
        if self.tokens.owner().as_ref() != Some(self.owner) {
            return Err(stop(403));
        }
        device
            .account(Some(self.owner.local_partition().ok_or(stop(401))?))
            .map_err(|_| stop(403))?;
        work(&mut device).map_err(|error| match error {
            Error::Invalid(path) => Stop {
                items: vec![path],
                ..stop(400)
            },
            Error::Conflict(_) => stop(409),
            Error::Forbidden => stop(403),
            Error::NotFound => stop(404),
            Error::Database(_) | Error::Io(_) => stop(503),
        })
    }

    async fn ask(&self, action: &str, mut fields: Value) -> Result<Value, No> {
        fields["workspaceId"] = json!(self.id);
        fields["action"] = json!(action);
        self.door.ask(fields).await
    }

    fn server(&self) -> Result<String, Stop> {
        self.device(|d| d.reserve(self.id))
    }

    /// The same for this Mac and workspace every time, so a restart renews its own hold rather than waiting it out.
    fn token(server: &str) -> String {
        etag(&format!("hold {server}"))
    }

    async fn plan(&self, to: To) -> Result<Value, Stop> {
        let mut plan = self.ask("survey", json!({"to":to.name()})).await?;
        if to == To::Cloud {
            // The cloud's counts are its backup's. What would move is what is here.
            let here = self.leaving(|e| e.inventory(false))?;
            let notes: Vec<&Item> = here.iter().filter(|i| i.kind == "note").collect();
            plan["notes"] = json!(notes.len());
            plan["bytes"] = json!(notes.iter().map(|i| i.size).sum::<u64>());
            plan["files"] = json!(0);
        }
        let mut told = json!({"from": if to == To::Mac {"cloud"} else {"mac"}, "to": to.name()});
        for field in ["notes", "files", "bytes", "people"] {
            told[field] = json!(plan[field].as_u64().unwrap_or(0));
        }
        if let Some(why) = plan["blocked"].as_str() {
            told["blocked"] = json!(why);
        }
        Ok(told)
    }

    async fn cancel(&self) -> Result<(), Stop> {
        if self.device(|d| d.asked(self.id))?.is_some() {
            return Err(stop(409));
        }
        let server = self.server()?;
        self.device(|d| d.discard(self.id))?;
        // A hold ends by itself in a minute or so; letting go now is a kindness.
        let _ = self
            .ask("release", json!({"token":Self::token(&server)}))
            .await;
        Ok(())
    }

    async fn step(&self, s: &mut Session, approval: Option<&str>) -> Result<Value, Stop> {
        if let Some(way) = self.device(|d| d.asked(self.id))? {
            let settled = match way {
                "mac" => self.commit(NONE_GIVEN, false).await,
                _ => self.give_back(NONE_GIVEN, false).await,
            };
            // Heard now that it never happened: the move is where it was before it asked.
            return match settled {
                Err(why) if self.device(|d| d.asked(self.id))?.is_some() => Err(why),
                Err(_) => Ok(at("copying", 0, 0)),
                done => done,
            };
        }
        match s.to {
            To::Mac => self.arrive(s, approval).await,
            To::Cloud => self.leave(s, approval).await,
        }
    }

    async fn list(&self) -> Result<Vec<Item>, Stop> {
        let mut items: Vec<Item> = vec![];
        let mut after = Value::Null;
        loop {
            let page = self.ask("list", json!({"after":after})).await?;
            let found: Vec<Item> =
                serde_json::from_value(page["items"].clone()).map_err(|_| stop(503))?;
            let more = page["after"].clone();
            if more.is_null() {
                items.extend(found);
                return Ok(items);
            }
            if found.is_empty() || more == after {
                return Err(stop(503));
            }
            items.extend(found);
            after = more;
        }
    }

    // --- To this Mac ---

    /// Lists the cloud again and makes the copy's folders and names the same.
    async fn relist(&self, s: &mut Session) -> Result<(), Stop> {
        let items = self.list().await?;
        let missing = self.device(|d| d.moving(self.id)?.place(&items))?;
        s.listed = items
            .iter()
            .map(|i| (i.id.clone(), i.path.clone()))
            .collect();
        s.total = items.iter().filter(|i| i.kind == "note").count();
        s.missing = Some(missing);
        Ok(())
    }

    /// One batch of texts. One edited since the list is taken as it is now: the next list decides.
    async fn fetch(&self, missing: &mut Vec<String>, s: &Session) -> Result<(), Stop> {
        let ids: Vec<&String> = missing.iter().take(READS).collect();
        let answer = self.ask("read", json!({"ids":ids})).await?;
        let notes = answer["notes"].as_array().ok_or(stop(503))?;
        let mut texts = vec![];
        let mut seen = HashSet::new();
        for note in notes {
            let id = note["id"].as_str().ok_or(stop(503))?;
            if !ids.iter().any(|wanted| *wanted == id) {
                return Err(stop(503));
            }
            seen.insert(id.to_owned());
            if note["gone"] == true {
                continue;
            }
            let text = note["text"].as_str().ok_or_else(|| Stop {
                items: s.listed.get(id).cloned().into_iter().collect(),
                ..stop(422)
            })?;
            if note["etag"].as_str() != Some(&etag(text)) {
                return Err(stop(503));
            }
            texts.push((id.to_owned(), text.to_owned()));
        }
        if seen.is_empty() {
            return Err(stop(503));
        }
        self.device(|d| d.moving(self.id)?.take(&texts))?;
        missing.retain(|id| !seen.contains(id));
        Ok(())
    }

    async fn arrive(&self, s: &mut Session, approval: Option<&str>) -> Result<Value, Stop> {
        let copying = |s: &Session| {
            let left = s.missing.as_ref().map_or(0, Vec::len);
            let step = if left == 0 { "checking" } else { "copying" };
            at(step, s.total - left.min(s.total), s.total)
        };
        let Some(mut missing) = s.missing.take() else {
            self.server()?;
            self.relist(s).await?;
            return Ok(copying(s));
        };
        if !missing.is_empty() {
            self.fetch(&mut missing, s).await?;
            s.missing = Some(missing);
            return Ok(copying(s));
        }
        let Some(approval) = approval else {
            // Edits made while it copied show here. What is stored is read back and compared, text by text.
            self.relist(s).await?;
            return Ok(match copying(s) {
                here if here["step"] == "copying" => here,
                _ => at("switching", s.total, s.total),
            });
        };
        let token = Self::token(&self.server()?);
        match self.hold_same(s, &token).await {
            Ok(()) => self.commit(approval, true).await,
            Err(why) => {
                let _ = self.ask("release", json!({"token":token})).await;
                Err(why)
            }
        }
    }

    /// Nothing changes in the cloud from the first hold until the switch or the release, so this ends.
    async fn hold_same(&self, s: &mut Session, token: &str) -> Result<(), Stop> {
        for _ in 0..3 {
            self.ask("hold", json!({"token":token})).await?;
            self.relist(s).await?;
            let mut missing = s.missing.take().unwrap_or_default();
            if missing.is_empty() {
                self.ask("hold", json!({"token":token})).await?;
                return Ok(());
            }
            while !missing.is_empty() {
                self.fetch(&mut missing, s).await?;
                self.ask("hold", json!({"token":token})).await?;
            }
        }
        Err(stop(409))
    }

    /// `first`: a no means it never happened. Asked again after a lost answer, being refused at the door says nothing
    /// about what happened, so the question stays open.
    async fn commit(&self, approval: &str, first: bool) -> Result<Value, Stop> {
        let server = self.server()?;
        let whole = self.device(|d| {
            d.ask_arriving(self.id, true)?;
            Ok(digest(d.moving(self.id)?.inventory(false)?.iter(), true))
        })?;
        let answer = self
            .ask(
                "commit",
                json!({"token":Self::token(&server),"digest":whole,"serverId":server,"approval":approval}),
            )
            .await;
        match answer {
            Ok(named) => {
                let (name, slug) = titles(&named)?;
                self.device(|d| d.publish(self.id, &server, name, slug))?;
                Ok(json!({"step":"done"}))
            }
            Err(no) => {
                if settled(&no, first) {
                    self.device(|d| d.ask_arriving(self.id, false))?;
                    let _ = self
                        .ask("release", json!({"token":Self::token(&server)}))
                        .await;
                }
                Err(no.into())
            }
        }
    }

    // --- Back to the cloud ---

    fn leaving<T>(
        &self,
        read: impl FnOnce(&mut context_engine::Engine) -> context_engine::Result<T>,
    ) -> Result<T, Stop> {
        self.device(|d| {
            let writer = d.hosted_writer(self.id)?;
            let mut engine = writer.lock().map_err(|_| Error::Forbidden)?;
            read(&mut engine)
        })
    }

    /// What is here, under the names the cloud uses, and which of the cloud's notes this Mac has ever had.
    fn here(&self) -> Result<Here, Stop> {
        let (mut items, mut known) = self.leaving(|e| Ok((e.inventory(true)?, e.known()?)))?;
        let mut local = HashMap::new();
        for item in items.iter_mut().filter(|i| i.kind == "note") {
            let id = cloud_id(&item.id);
            local.insert(id.clone(), std::mem::replace(&mut item.id, id.clone()));
            known.insert(id);
        }
        Ok((items, local, known))
    }

    /// One round: the next changes the cloud needs, made there. `None` when it has everything.
    async fn send(&self, s: &mut Session) -> Result<Option<Value>, Stop> {
        let server = self.server()?;
        let cloud = self.list().await?;
        // Remembered before they are sent: one that arrives although its answer is lost must count as ours.
        let (mac, local, known) = self.here()?;
        let found = next(&mac, &cloud, &known, &s.stuck);
        let total = mac.iter().filter(|i| i.kind == "note").count();
        s.total = total;
        if found.ops.is_empty() {
            return Ok(None);
        }
        let mut ops = vec![];
        let mut sent = vec![];
        let mut bytes = 0;
        for op in found.ops {
            if ops.len() == OPS || (bytes > 0 && bytes + op.size() > OPS_BYTES) {
                break;
            }
            bytes += op.size();
            let text = match &op {
                Op::Text { id, .. } | Op::Create { id, .. } => {
                    let id = local.get(id).ok_or(stop(503))?;
                    Some(self.leaving(|e| e.text(id))?)
                }
                _ => None,
            };
            ops.push(op.wire(text));
            sent.push(op);
        }
        let new: Vec<&str> = sent.iter().filter_map(Op::creates).collect();
        if !new.is_empty() {
            self.leaving(|e| e.remember(new.iter().copied()))?;
        }
        let answer = self
            .ask("apply", json!({"serverId":server,"ops":ops}))
            .await?;
        let results = answer["results"]
            .as_array()
            .filter(|r| r.len() == sent.len())
            .ok_or(stop(503))?;
        let mut failed = vec![];
        let mut landed = 0;
        for (op, result) in sent.iter().zip(results) {
            if result["ok"] == true {
                landed += 1;
            } else if op.optional(&cloud) {
                // A folder that will not move or go is worked around note by note, or left empty.
                s.stuck.insert(op.id().to_owned());
                landed += 1;
            } else if result["code"] != "CHANGED" {
                failed.push(op.path(&mac, &cloud));
            }
        }
        if !failed.is_empty() {
            return Err(Stop {
                items: failed,
                ..stop(422)
            });
        }
        s.dry = if landed == 0 { s.dry + 1 } else { 0 };
        if s.dry > 3 {
            return Err(stop(409));
        }
        Ok(Some(at("copying", total - found.texts.min(total), total)))
    }

    async fn leave(&self, s: &mut Session, approval: Option<&str>) -> Result<Value, Stop> {
        let Some(approval) = approval else {
            let progress = self.send(s).await?;
            return Ok(progress.unwrap_or_else(|| at("switching", s.total, s.total)));
        };
        // From here nobody changes a note on this Mac until the cloud has answered.
        self.device(|d| d.still(self.id, true))?;
        let same = async {
            for _ in 0..50 {
                if self.send(s).await?.is_none() {
                    return Ok(());
                }
            }
            Err(stop(409))
        };
        if let Err(why) = same.await {
            self.device(|d| d.still(self.id, false))?;
            return Err(why);
        }
        self.give_back(approval, true).await
    }

    async fn give_back(&self, approval: &str, first: bool) -> Result<Value, Stop> {
        let server = self.server()?;
        let (mac, _, known) = self.here()?;
        let whole = digest(mac.iter().filter(|i| i.kind == "note"), false);
        let answer = self
            .ask(
                "return",
                json!({"serverId":server,"approval":approval,"digest":whole,"known":known}),
            )
            .await;
        match answer {
            Ok(_) => {
                self.device(|d| d.retire(self.id))?;
                Ok(json!({"step":"done"}))
            }
            Err(no) => {
                if settled(&no, first) {
                    self.device(|d| d.still(self.id, false))?;
                }
                Err(no.into())
            }
        }
    }
}

fn settled(no: &No, first: bool) -> bool {
    matches!(no, No::Refused { code, .. } if first || code != "FORBIDDEN")
}

fn titles(named: &Value) -> Result<(&str, &str), Stop> {
    Ok((
        named["name"].as_str().ok_or(stop(503))?,
        named["slug"].as_str().ok_or(stop(503))?,
    ))
}

#[cfg(test)]
mod tests;
