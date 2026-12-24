//! One connection: the hello, then asks until it ends.

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use futures_util::stream::{FuturesUnordered, StreamExt};
use futures_util::SinkExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::task::JoinHandle;
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::Message;

use crate::asks::{AskError, Ops};
use crate::dial::{Failed, Socket};
use crate::Device;

const WELCOME_WAIT: Duration = Duration::from_secs(15);
const PING: &str = "mac:ping";
const PING_EVERY: Duration = Duration::from_secs(30);
/// Two pings unanswered and a little more: the network is gone, whatever the socket says.
const SILENCE: Duration = Duration::from_secs(75);
/// The gateway closes the socket at its deadline; the next one is opened this long before.
const RENEW_BEFORE: Duration = Duration::from_secs(60);
/// An ask may already be on its way when this connection is replaced. Hanging
/// up on it would leave its asker not knowing whether it was done.
const LINGER: Duration = Duration::from_secs(3);
/// The gateway reads no longer frame than this.
const MAX_ANSWER: usize = 1_000_000;

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Say<'a> {
    Hello {
        device: &'a str,
        name: &'a str,
        ops: Vec<&'a str>,
    },
    /// Awake: the ask may be sent.
    Here { id: &'a str },
    Answer {
        id: &'a str,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<&'a Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<&'a str>,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<&'a str>,
    },
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Hear {
    Welcome {
        #[serde(rename = "forMs")]
        for_ms: u64,
    },
    /// This Mac opened a newer connection: finish what was asked here, then go.
    Replaced,
    Knock {
        id: String,
    },
    Ask {
        id: String,
        op: String,
        #[serde(default)]
        args: Value,
    },
}

struct Answer {
    id: String,
    result: Result<Value, AskError>,
}

pub struct Connection {
    socket: Socket,
    ops: Arc<Ops>,
    lasts: Duration,
}

impl Connection {
    /// Says who this Mac is and waits to be let in.
    pub async fn open(mut socket: Socket, device: &Device, ops: Arc<Ops>) -> Result<Self, Failed> {
        let hello = Say::Hello {
            device: &device.id,
            name: &device.name,
            ops: ops.names(),
        };
        say(&mut socket, &hello).await?;
        let welcome = async {
            while let Some(Ok(message)) = socket.next().await {
                if let Some(Hear::Welcome { for_ms }) = hear(&message) {
                    return Some(Duration::from_millis(for_ms));
                }
            }
            None
        };
        let lasts = tokio::time::timeout(WELCOME_WAIT, welcome)
            .await
            .ok()
            .flatten()
            .ok_or(Failed::Unreachable)?;
        Ok(Self { socket, ops, lasts })
    }

    /// When to open the next one, so that there is never a moment without.
    pub fn renew_after(&self) -> Duration {
        self.lasts
            .checked_sub(RENEW_BEFORE)
            .unwrap_or_default()
            .max(self.lasts / 2)
            .max(Duration::from_secs(1))
    }

    /// Answers until the connection ends, or until it was replaced and has nothing left to answer.
    pub async fn serve(mut self) {
        let mut running: FuturesUnordered<Running> = FuturesUnordered::new();
        let mut leave: Option<Instant> = None;
        let mut heard = Instant::now();
        let mut ticked = SystemTime::now();
        let mut ping = tokio::time::interval(PING_EVERY);
        ping.tick().await;
        loop {
            let sent = tokio::select! {
                message = self.socket.next() => {
                    let Some(Ok(message)) = message else { return };
                    heard = Instant::now();
                    match hear(&message) {
                        Some(Hear::Replaced) => { leave = Some(Instant::now() + LINGER); Ok(()) }
                        Some(Hear::Knock { id }) => say(&mut self.socket, &Say::Here { id: &id }).await,
                        Some(Hear::Ask { id, op, args }) => {
                            // A repeat is dropped without a word: its first run is the one that answers.
                            if self.ops.first(&id) {
                                running.push(self.start(id, &op, args));
                            }
                            Ok(())
                        }
                        // A pong, or something newer than this app: nothing to do, and never something to run.
                        Some(Hear::Welcome { .. }) | None => Ok(()),
                    }
                }
                Some(answer) = running.next() => self.answer(answer).await,
                () = until(leave), if running.is_empty() => {
                    let _ = self.socket.close(None).await;
                    return;
                }
                _ = ping.tick() => {
                    // The clock on the wall runs while the Mac sleeps and this timer does not: after a sleep the
                    // connection may look open and lead nowhere.
                    let slept = ticked.elapsed().is_ok_and(|passed| passed > PING_EVERY * 2);
                    ticked = SystemTime::now();
                    if slept || heard.elapsed() > SILENCE {
                        return;
                    }
                    self.socket.send(Message::Text(PING.into())).await.map_err(|_| Failed::Unreachable)
                }
            };
            if sent.is_err() {
                return;
            }
        }
    }

    /// Runs one ask in a task of its own: a connection lost half way does not stop a text half way.
    fn start(&self, id: String, op: &str, args: Value) -> Running {
        let handler = self.ops.handler(op);
        let task = tokio::spawn(async move {
            match handler {
                Some(handler) => handler(args).await,
                None => Err(AskError::new("not_supported")),
            }
        });
        Box::pin(finish(id, task))
    }

    async fn answer(&mut self, Answer { id, result }: Answer) -> Result<(), Failed> {
        let (ok, value, code, message) = match &result {
            Ok(value) => (true, Some(value), None, None),
            Err(error) => (false, None, Some(error.code), error.message.as_deref()),
        };
        let answer = Say::Answer {
            id: &id,
            ok,
            value,
            code,
            message,
        };
        let text = serde_json::to_string(&answer).map_err(|_| Failed::Unreachable)?;
        if text.len() <= MAX_ANSWER {
            return send(&mut self.socket, text).await;
        }
        let too_large = Say::Answer {
            id: &id,
            ok: false,
            value: None,
            code: Some("too_large"),
            message: None,
        };
        say(&mut self.socket, &too_large).await
    }
}

/// Waits for the time to leave; for ever while there is none.
async fn until(leave: Option<Instant>) {
    match leave {
        Some(leave) => tokio::time::sleep_until(leave).await,
        None => std::future::pending().await,
    }
}

type Running = std::pin::Pin<Box<dyn std::future::Future<Output = Answer> + Send>>;

/// A handler that panicked is `failed`, and nothing it said about why leaves
/// this Mac. (The released app is built to end on a panic, and never gets here.)
async fn finish(id: String, task: JoinHandle<Result<Value, AskError>>) -> Answer {
    let result = task.await.unwrap_or_else(|_| Err(AskError::new("failed")));
    Answer { id, result }
}

fn hear(message: &Message) -> Option<Hear> {
    match message {
        Message::Text(text) => serde_json::from_str(text).ok(),
        _ => None,
    }
}

async fn say(socket: &mut Socket, frame: &Say<'_>) -> Result<(), Failed> {
    let text = serde_json::to_string(frame).map_err(|_| Failed::Unreachable)?;
    send(socket, text).await
}

async fn send(socket: &mut Socket, text: String) -> Result<(), Failed> {
    socket
        .send(Message::Text(text))
        .await
        .map_err(|_| Failed::Unreachable)
}
