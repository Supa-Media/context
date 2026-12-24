//! This Mac's one line to its person's workspace, open while the app runs.
//!
//! The gateway cannot reach a laptop, so the laptop dials out and keeps one
//! WebSocket (`GET /messages/mac/socket`). The gateway asks an op over it and
//! this answers with whatever the handler registered for that op returns. The
//! other end is `apps/mcp/src/workspaceStore/macSockets.js`; the reasoning is in
//! `docs/decisions/communications/messages-live.md`. The limits that matter:
//!
//! - **An ask runs at most once.** One of them sends a text. An id seen before
//!   is dropped, whichever connection it came on, and reconnecting asks for
//!   nothing again: what was lost stays lost, and the gateway says so.
//! - **Only registered ops run**, each by the exact name the app gave it.
//! - The token goes in one header, to an `https` gateway and nowhere else.
//! - Nothing asked or answered is logged, and no error here carries any of it.

mod asks;
mod connection;
mod dial;
#[cfg(test)]
mod tests;

pub use asks::{AskError, Ops};
pub use dial::BadGateway;

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{watch, Notify};
use tokio::task::{Id, JoinSet};
use tokio::time::Instant;

use connection::Connection;
use dial::{Failed, Gateway};

/// Gives an access token for each connection, fresh when one is due.
pub trait Tokens: Send + Sync + 'static {
    /// `None` when this Mac is signed out.
    fn token(&self) -> impl Future<Output = Option<String>> + Send;
}

/// What the app can say about the line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Online,
    /// Dialling again by itself.
    Offline,
    /// The person has to connect the app again.
    SignedOut,
    /// Signed in as someone who may not: not the owner, or not on private access.
    NotAllowed,
}

/// Who this Mac says it is. `device` is made once per install and kept, so a
/// reconnect is known as the same Mac; `name` is what the person calls it.
#[derive(Clone, Debug)]
pub struct Device {
    pub id: String,
    pub name: String,
}

/// After this long on one connection a later failure starts the waits over.
const SETTLED: Duration = Duration::from_secs(60);
const LONGEST_WAIT: Duration = Duration::from_secs(60);
/// A refusal only the person can change is tried again slowly.
const REFUSED_WAIT: Duration = Duration::from_secs(10 * 60);

pub struct MacLink<T> {
    gateway: Gateway,
    device: Device,
    tokens: T,
    ops: Arc<Ops>,
    nudge: Arc<Notify>,
}

/// Dials again at once: the Mac woke, the network came back, or the person signed in.
#[derive(Clone)]
pub struct Nudge(Arc<Notify>);

impl Nudge {
    pub fn now(&self) {
        self.0.notify_one();
    }
}

impl<T: Tokens> MacLink<T> {
    /// `gateway` is an origin, such as `https://mcp.example.test`.
    pub fn new(gateway: &str, device: Device, tokens: T, ops: Ops) -> Result<Self, BadGateway> {
        Ok(Self {
            gateway: Gateway::new(gateway)?,
            device,
            tokens,
            ops: Arc::new(ops),
            nudge: Arc::new(Notify::new()),
        })
    }

    pub fn nudge(&self) -> Nudge {
        Nudge(self.nudge.clone())
    }

    /// Keeps the line open until `stop` turns true or its sender is dropped.
    /// `on_state` hears each change.
    pub async fn run(&self, mut stop: watch::Receiver<bool>, on_state: impl Fn(State) + Send) {
        // The newest connection, and older ones finishing what they were asked. Dropping the set closes them all; an op
        // already running finishes on its own, and its answer is lost.
        let mut open: JoinSet<()> = JoinSet::new();
        let mut attempt = 0;
        let mut told = State::Offline;
        let mut tell = |state| {
            if std::mem::replace(&mut told, state) != state {
                on_state(state);
            }
        };
        loop {
            let connected = tokio::select! {
                biased;
                () = stopped(&mut stop) => break,
                connected = self.connect() => connected,
            };
            let (wait, state) = match connected {
                Ok(connection) => {
                    tell(State::Online);
                    let since = Instant::now();
                    let renew = connection.renew_after();
                    let current = open.spawn(connection.serve()).id();
                    let renewing = tokio::select! {
                        biased;
                        () = stopped(&mut stop) => break,
                        () = ended(&mut open, current) => false,
                        () = tokio::time::sleep(renew) => true,
                        () = self.nudge.notified() => true,
                    };
                    if since.elapsed() >= SETTLED {
                        attempt = 0;
                    }
                    if renewing {
                        continue;
                    }
                    (backoff(&mut attempt), State::Offline)
                }
                Err(Failed::Unreachable) => (backoff(&mut attempt), State::Offline),
                Err(Failed::SignedOut) => (LONGEST_WAIT, State::SignedOut),
                Err(Failed::NotAllowed) => (REFUSED_WAIT, State::NotAllowed),
            };
            while open.try_join_next().is_some() {}
            // A failed renewal leaves the older connection answering until its time is up.
            if open.is_empty() {
                tell(state);
            }
            tokio::select! {
                biased;
                () = stopped(&mut stop) => break,
                () = tokio::time::sleep(wait) => {}
                () = self.nudge.notified() => {}
            }
        }
        drop(open);
        tell(State::Offline);
    }

    async fn connect(&self) -> Result<Connection, Failed> {
        let token = self.tokens.token().await.ok_or(Failed::SignedOut)?;
        let socket = self.gateway.dial(&token).await?;
        Connection::open(socket, &self.device, self.ops.clone()).await
    }
}

/// Waits for `stop` to turn true, or for whoever holds its other end to go.
async fn stopped(stop: &mut watch::Receiver<bool>) {
    let _ = stop.wait_for(|stop| *stop).await;
}

/// Waits for one connection to end, letting older ones end meanwhile.
async fn ended(open: &mut JoinSet<()>, current: Id) {
    while let Some(ended) = open.join_next_with_id().await {
        let id = ended.map_or_else(|error| error.id(), |(id, ())| id);
        if id == current {
            return;
        }
    }
}

/// 1 second doubling to a minute, spread by a quarter so a gateway restart is not met by every Mac at once.
fn backoff(attempt: &mut u32) -> Duration {
    let base = Duration::from_secs(1 << (*attempt).min(6)).min(LONGEST_WAIT);
    *attempt = attempt.saturating_add(1);
    base.mul_f64(0.875 + 0.25 * fastrand::f64())
}
