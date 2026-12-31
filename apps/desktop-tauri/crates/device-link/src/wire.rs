use super::{credential, Link, TokenSource};
use context_connection::{Credential, Owner};
use context_mac_link::{Dialler, Failed, Socket};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{future::Future, sync::Mutex, time::Duration};
use tokio::time::{timeout, Instant};
use tokio_tungstenite::tungstenite::Message;
use workspace_host::Request;

pub(super) enum End {
    Stop,
    Lost,
    Renew,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Operation {
    #[serde(rename = "type")]
    pub(super) kind: String,
    pub(super) id: String,
    pub(super) actor: String,
    pub(super) machine: String,
    pub(super) workspace: String,
    pub(super) share: String,
    pub(super) command: Value,
}
/// One side of a live connection: a share with a reader, or the owner's own
/// (`reach.rs`). What may be asked and who is still allowed is each side's own.
pub(super) trait Side: Sync {
    fn owner(&self) -> &Owner;
    fn tokens(&self) -> &dyn TokenSource;
    fn status(&self) -> &Mutex<&'static str>;
    fn dial(
        &self,
        dial: &Dialler,
        held: &Credential,
    ) -> impl Future<Output = Result<Socket, Failed>> + Send;
    /// The gateway opened the connection this side asked for.
    fn agreed(&self, ready: &Value) -> bool;
    fn allowed(&self) -> bool;
    fn answer(&self, text: &str) -> impl Future<Output = Option<String>> + Send;
}

/// Stays connected until this side is no longer allowed.
pub(super) async fn run(side: &impl Side) {
    let set = |now: &'static str| *side.status().lock().unwrap() = now;
    let dial = Dialler::default();
    let mut delay = 1;
    while side.allowed() {
        let held = match credential(side.tokens()).await {
            Ok(held) => held,
            // A token refresh can fail during an outage. Never reuse an
            // expired token or reconnect as a different account.
            Err(401) if side.allowed() => {
                set("offline");
                tokio::time::sleep(Duration::from_secs(delay)).await;
                delay = (delay * 2).min(30);
                continue;
            }
            Err(_) => break,
        };
        if &held.owner != side.owner() || !side.allowed() {
            break;
        }
        match side.dial(&dial, &held).await {
            Ok(socket) => match serve(side, socket).await {
                End::Stop => break,
                End::Renew => {
                    delay = 1;
                    set("connecting");
                    continue;
                }
                End::Lost => {}
            },
            Err(Failed::SignedOut) => {
                side.tokens().refused(&held.token).await;
                break;
            }
            Err(Failed::NotAllowed) => break,
            Err(Failed::Unreachable) => {}
        }
        set("offline");
        tokio::time::sleep(Duration::from_secs(delay)).await;
        delay = (delay * 2).min(30);
    }
}

impl Link {
    pub(super) async fn reply(&self, text: &str) -> Option<String> {
        let ask: Operation = serde_json::from_str(text).ok()?;
        // Both the envelope and command must agree. A read cannot carry a mutation.
        let permitted = match ask.command.get("op")?.as_str()? {
            "read" | "query" | "list" => ask.kind == "read",
            "save" | "create" | "move" | "delete" => self.editable && ask.kind == "write",
            _ => false,
        };
        if !permitted || ask.share != self.share || ask.id.len() > 128 || !self.allowed() {
            return None;
        }
        let host = self.host.clone();
        let grant = self.grant.clone();
        let id = ask.id;
        let ((code, body), request_id) = tokio::task::spawn_blocking(move || {
            let mut host = host.lock().ok()?;
            let command = ask.command.to_string();
            let reply = host.handle(Request {
                request_id: &id,
                actor: &ask.actor,
                machine: &ask.machine,
                workspace: &ask.workspace,
                grant: &grant,
                command: &command,
            });
            Some((reply, id))
        })
        .await
        .ok()??;
        let mut reply = json!({"type":"result","id":request_id,"status":code,"data":body});
        if reply["data"].to_string().len() > 4 * 1024 * 1024 {
            reply["status"] = json!(413);
            reply["data"] = Value::Null;
        }
        self.allowed().then(|| reply.to_string())
    }
}

pub(super) async fn serve(side: &impl Side, mut ws: Socket) -> End {
    let Ok(Some(Ok(Message::Text(text)))) = timeout(Duration::from_secs(15), ws.next()).await
    else {
        return End::Lost;
    };
    let Ok(ready) = serde_json::from_str::<Value>(&text) else {
        return End::Stop;
    };
    if ready["type"] != "ready" || !side.agreed(&ready) || !side.allowed() {
        return End::Stop;
    }
    *side.status().lock().unwrap() = "online";
    let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut last = Instant::now();
    loop {
        let msg = tokio::select! {
            _=heartbeat.tick()=>{
                if last.elapsed()>Duration::from_secs(60){return End::Lost}
                Message::Text("device:ping".into())
            }
            msg=ws.next()=>match msg{
                Some(Ok(Message::Text(line))) if line=="device:pong"=>{last=Instant::now();continue}
                Some(Ok(Message::Text(line)))=>{
                    let Some(response)=side.answer(&line).await else{return End::Stop};
                    Message::Text(response)
                }
                Some(Ok(Message::Ping(p)))=>Message::Pong(p),
                Some(Ok(Message::Pong(_)))=>continue,
                Some(Ok(Message::Close(Some(frame)))) if u16::from(frame.code)==4410=>return End::Renew,
                Some(Ok(Message::Close(_)))=>return End::Stop,
                _=>return End::Lost,
            }
        };
        if !side.allowed() {
            return End::Stop;
        }
        if !matches!(
            timeout(Duration::from_secs(8), ws.send(msg)).await,
            Ok(Ok(()))
        ) {
            return End::Lost;
        }
    }
}
