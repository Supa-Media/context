use super::Link;
use context_mac_link::Socket;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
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
struct Operation {
    #[serde(rename = "type")]
    kind: String,
    id: String,
    actor: String,
    machine: String,
    workspace: String,
    share: String,
    command: Value,
}
impl Link {
    async fn answer(&self, text: &str) -> Option<String> {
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

    pub(super) async fn serve(&self, mut ws: Socket) -> End {
        let Ok(Some(Ok(Message::Text(text)))) = timeout(Duration::from_secs(15), ws.next()).await
        else {
            return End::Lost;
        };
        let Ok(ready) = serde_json::from_str::<Value>(&text) else {
            return End::Stop;
        };
        if ready["type"] != "ready"
            || ready["editable"].as_bool().unwrap_or(false) != self.editable
            || ready["mcp"].as_bool().unwrap_or(false) != self.mcp
            || ready["share"] != self.share
            || !self.allowed()
        {
            return End::Stop;
        }
        *self.status.lock().unwrap() = "online";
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
                        let Some(response)=self.answer(&line).await else{return End::Stop};
                        Message::Text(response)
                    }
                    Some(Ok(Message::Ping(p)))=>Message::Pong(p),
                    Some(Ok(Message::Pong(_)))=>continue,
                    Some(Ok(Message::Close(Some(frame)))) if u16::from(frame.code)==4410=>return End::Renew,
                    Some(Ok(Message::Close(_)))=>return End::Stop,
                    _=>return End::Lost,
                }
            };
            if !self.allowed() {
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
}
