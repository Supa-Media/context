use super::{credential, reach::OwnLink};
use context_mac_link::{Dialler, Failed, Socket};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;
use tokio::time::{timeout, Instant};
use tokio_tungstenite::tungstenite::Message;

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
    /// Whose connection this is, not who asks. The gateway checked both.
    #[serde(rename = "actor")]
    pub(super) _actor: String,
    pub(super) machine: String,
    pub(super) workspace: String,
    pub(super) share: String,
    pub(super) command: Value,
    /// What somebody other than the owner may do, by id (`context_engine::people`).
    #[serde(default)]
    pub(super) rules: Option<Value>,
}
/// Stays connected until this side is no longer allowed.
pub(super) async fn run(side: &OwnLink) {
    let set = |now: &'static str| *side.status.lock().unwrap() = now;
    let dial = Dialler::default();
    let mut delay = 1;
    while side.allowed() {
        let held = match credential(side.tokens.as_ref()).await {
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
        if held.owner != side.owner || !side.allowed() {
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
                side.tokens.refused(&held.token).await;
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

pub(super) async fn serve(side: &OwnLink, mut ws: Socket) -> End {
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
    *side.status.lock().unwrap() = "online";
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
