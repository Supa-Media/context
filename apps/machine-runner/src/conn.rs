//! The one outbound socket to the workspace object.
//!
//! The runner only dials out: nothing listens on the machine, and a laptop
//! behind any router works. Every connect proves the machine holds its key by
//! signing the gateway's fresh challenge, so a copied grant without the key is
//! useless. When the socket drops, running parts carry on and the runner dials
//! again with backoff.

use crate::machine::{Machine, Stop};
use crate::protocol::{GoodbyeReason, RunnerMsg, ServerMsg, PROTOCOL_VERSION};
use anyhow::{bail, Context, Result};
use futures_util::{SinkExt, StreamExt};
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

pub const SOCKET_PATH: &str = "/machines/socket";
const CHALLENGE_WAIT: Duration = Duration::from_secs(15);
pub const SILENCE_LIMIT: Duration = Duration::from_secs(90);
pub const PING_EVERY: Duration = Duration::from_secs(30);
const STATUS_EVERY: Duration = Duration::from_secs(60);

/// `https://host` becomes `wss://host/machines/socket`.
pub fn socket_url(endpoint: &str) -> Result<String> {
    let base = endpoint.trim_end_matches('/');
    let ws = if let Some(rest) = base.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = base
        .strip_prefix("http://")
        .filter(|r| r.starts_with("127.0.0.1:") || r.starts_with("localhost:"))
    {
        format!("ws://{rest}")
    } else {
        bail!("the endpoint must be https");
    };
    Ok(format!("{ws}{SOCKET_PATH}"))
}

/// Backoff after the nth failed connect: 1 s doubling to 60 s, with jitter.
pub fn backoff(attempt: u32) -> Duration {
    let base = 1u64 << attempt.min(6);
    let ms = base.min(60) * 1000;
    let jitter = rand::random::<u64>() % (ms / 4 + 1);
    Duration::from_millis(ms - ms / 8 + jitter)
}

/// Whether a failed dial means this machine is gone, not just offline: the gateway answered the upgrade with 401
/// (the grant is unknown or revoked) or 404 (the workspace object removed the machine, as it does a mail-only device
/// offline past its time). Dialling again would loop forever on the same answer, so the runner treats it as a
/// "revoked" goodbye: the grant is deleted and the next hook pairs the device again.
pub fn gone(err: &anyhow::Error) -> bool {
    use tokio_tungstenite::tungstenite::{http::StatusCode, Error};
    err.chain().any(|e| {
        matches!(
            e.downcast_ref::<Error>(),
            Some(Error::Http(r)) if r.status() == StatusCode::NOT_FOUND || r.status() == StatusCode::UNAUTHORIZED
        )
    })
}

/// How many dials in a row the gateway must answer with 401 or 404 before this device is treated as removed. At the
/// longest backoff that is about 25 minutes. One such answer does not wipe the grant, the boxes or the Codex sessions:
/// a gateway fault or a briefly wrong grant must not cost the machine its state.
pub const GONE_LIMIT: u32 = 30;

/// Counts the dials in a row the gateway answered "gone" (`gone`). Any other outcome starts the count again.
#[derive(Default)]
pub struct GoneStreak(u32);

impl GoneStreak {
    /// Notes a failed dial. True once `GONE_LIMIT` have come in a row: the device is revoked.
    pub fn note_failed(&mut self, err: &anyhow::Error) -> bool {
        if !gone(err) {
            self.0 = 0;
            return false;
        }
        self.0 += 1;
        eprintln!(
            "connection: {err:#}; the gateway says this device is gone ({} of {GONE_LIMIT})",
            self.0
        );
        self.0 >= GONE_LIMIT
    }

    /// A connection that got through, or a session that ended, starts the count again.
    pub fn reset(&mut self) {
        self.0 = 0;
    }
}

/// Where and as whom to dial.
#[derive(Clone)]
pub struct Dial {
    pub socket_url: String,
    pub grant: String,
    pub machine_id: String,
}

/// A challenge nonce as the schema allows it: 32 to 128 base64url characters.
pub fn valid_nonce(nonce: &str) -> bool {
    (32..=128).contains(&nonce.len())
        && nonce
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Runs until the gateway says goodbye; dials again after every other end.
/// `on_state` hears "online" and "offline".
pub async fn run_forever(
    machine: Machine,
    dial: Dial,
    mut out_rx: mpsc::Receiver<RunnerMsg>,
    on_state: impl Fn(&str),
) -> GoodbyeReason {
    let mut attempt = 0u32;
    let mut streak = GoneStreak::default();
    loop {
        match connect_once(&machine, &dial, &mut out_rx, &on_state).await {
            Ok(Stop::Goodbye(reason)) => {
                on_state("offline");
                return reason;
            }
            Ok(Stop::No) => {
                attempt = 0;
                streak.reset();
            }
            Err(e) => {
                if streak.note_failed(&e) {
                    on_state("offline");
                    return GoodbyeReason::Revoked;
                }
                if !gone(&e) {
                    eprintln!("connection: {e:#}");
                }
            }
        }
        on_state("offline");
        let wait = backoff(attempt);
        attempt = attempt.saturating_add(1);
        tokio::time::sleep(wait).await;
    }
}

async fn connect_once(
    machine: &Machine,
    dial: &Dial,
    out_rx: &mut mpsc::Receiver<RunnerMsg>,
    on_state: &impl Fn(&str),
) -> Result<Stop> {
    let mut socket = dial_gateway(dial).await?;
    session(machine, &mut socket, &dial.machine_id, out_rx, on_state).await
}

/// The socket to the workspace object.
pub type Socket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Dials with the machine's grant. A 401 or 404 comes back as an error `gone` recognises; the caller decides when
/// that is a revocation (`GoneStreak`).
pub async fn dial_gateway(dial: &Dial) -> Result<Socket> {
    let mut req = dial.socket_url.as_str().into_client_request()?;
    req.headers_mut().insert(
        "authorization",
        format!("Bearer {}", dial.grant)
            .parse()
            .context("grant has characters a header cannot carry")?,
    );
    req.headers_mut().insert(
        "user-agent",
        format!("context-machine/{}", env!("CARGO_PKG_VERSION")).parse()?,
    );
    let dialled = tokio::time::timeout(
        Duration::from_secs(20),
        tokio_tungstenite::connect_async(req),
    )
    .await
    .context("connect timed out")?;
    match dialled {
        Ok((ws, _)) => Ok(ws),
        Err(e) => Err(anyhow::Error::from(e)),
    }
}

/// What came in on a link.
pub enum Heard {
    Text(String),
    /// Something that only says the other end is there.
    Beat,
    Closed,
}

/// Where the gateway's frames come from: its socket, or the keeper that holds the socket (`keeper.rs`).
pub trait Link {
    /// Whether this link needs its own pings, and is dead when it goes quiet.
    const BEATS: bool;
    /// Safe to drop half way (it is one arm of a `select!`).
    async fn hear(&mut self) -> Result<Heard>;
    async fn say(&mut self, frame: String) -> Result<()>;
    async fn ping(&mut self) -> Result<()>;
    async fn close(&mut self);
}

impl Link for Socket {
    const BEATS: bool = true;

    async fn hear(&mut self) -> Result<Heard> {
        Ok(match self.next().await {
            Some(Ok(Message::Text(t))) => Heard::Text(t),
            Some(Ok(Message::Close(_))) | None => Heard::Closed,
            // The library answers a ping by itself, with the next read.
            Some(Ok(_)) => Heard::Beat,
            Some(Err(e)) => return Err(e.into()),
        })
    }

    async fn say(&mut self, frame: String) -> Result<()> {
        Ok(self.send(Message::Text(frame)).await?)
    }

    async fn ping(&mut self) -> Result<()> {
        Ok(self.send(Message::Ping(Vec::new())).await?)
    }

    async fn close(&mut self) {
        let _ = self.send(Message::Close(None)).await;
    }
}

/// The gateway's challenge, checked, or the goodbye it said instead.
pub async fn challenge(link: &mut impl Link, wait: Option<Duration>) -> Result<Asked> {
    let c = loop {
        let heard = match wait {
            Some(wait) => tokio::time::timeout(wait, link.hear())
                .await
                .context("no challenge from the gateway")??,
            None => link.hear().await?,
        };
        match heard {
            Heard::Text(t) => match serde_json::from_str::<ServerMsg>(&t) {
                Ok(ServerMsg::Challenge(c)) => break c,
                Ok(ServerMsg::Goodbye(g)) => return Ok(Asked::Goodbye(g.reason)),
                _ => continue,
            },
            Heard::Beat => continue,
            Heard::Closed => bail!("closed before the challenge"),
        }
    };
    if c.protocol != PROTOCOL_VERSION {
        bail!(
            "the gateway speaks protocol {}, this runner {PROTOCOL_VERSION}; update the runner",
            c.protocol
        );
    }
    if !valid_nonce(&c.nonce) {
        bail!("the gateway's challenge is not a nonce");
    }
    Ok(Asked::Challenge(c))
}

pub enum Asked {
    Challenge(crate::protocol::Challenge),
    Goodbye(GoodbyeReason),
}

pub const CHALLENGED_WITHIN: Option<Duration> = Some(CHALLENGE_WAIT);

/// One connection, from the challenge to its end.
pub async fn session<L: Link>(
    machine: &Machine,
    link: &mut L,
    machine_id: &str,
    out_rx: &mut mpsc::Receiver<RunnerMsg>,
    on_state: &impl Fn(&str),
) -> Result<Stop> {
    // Permission to emit healthV1 belongs to this connection only: a new connection starts legacy until a welcome
    // advertises `healthStatusV1`, and a dropped connection leaves nothing behind.
    machine.set_health_grant(false);
    machine.reset_health_sampling().await;
    let outcome = session_inner(machine, link, machine_id, out_rx, on_state).await;
    machine.set_health_grant(false);
    machine.reset_health_sampling().await;
    outcome
}

async fn session_inner<L: Link>(
    machine: &Machine,
    link: &mut L,
    machine_id: &str,
    out_rx: &mut mpsc::Receiver<RunnerMsg>,
    on_state: &impl Fn(&str),
) -> Result<Stop> {
    // The keeper passes a challenge on when it has one, however long it was offline.
    let wait = if L::BEATS { CHALLENGED_WITHIN } else { None };
    let nonce = match challenge(link, wait).await? {
        Asked::Challenge(c) => c.nonce,
        Asked::Goodbye(reason) => return Ok(Stop::Goodbye(reason)),
    };
    send(link, &machine.hello(machine_id, &nonce).await?).await?;
    // The gateway may close right after a welcome (for example a reconnect with keepRuns []). A failed initial
    // status must not return before the welcome already queued on the link is read and applied; the loop below
    // reads it and then ends on the closed link.
    if let Err(e) = send(link, &RunnerMsg::Status(machine.status().await)).await {
        eprintln!("initial status not sent: {e:#}");
    }
    on_state("online");
    eprintln!("connected");

    let mut ping = tokio::time::interval(PING_EVERY);
    let mut status = tokio::time::interval(STATUS_EVERY);
    let mut health = tokio::time::interval(Duration::from_millis(
        crate::health::HEALTH_SAMPLE_INTERVAL_MS,
    ));
    // Like health, tick the first-use intervals before the loop: an immediate status or ping write on a link the
    // gateway already closed after its welcome would otherwise fail and end the session before the queued welcome
    // is applied (the keepRuns [] reconnect in e2e). The initial status was sent just above.
    ping.tick().await;
    status.tick().await;
    health.tick().await;
    let mut last_heard = tokio::time::Instant::now();
    loop {
        tokio::select! {
            incoming = link.hear() => {
                last_heard = tokio::time::Instant::now();
                match incoming? {
                    Heard::Text(t) => match serde_json::from_str::<ServerMsg>(&t) {
                        Ok(msg) => {
                            if let Stop::Goodbye(r) = machine.handle(msg).await {
                                link.close().await;
                                return Ok(Stop::Goodbye(r));
                            }
                        }
                        // Unknown or malformed frames are ignored, never run:
                        // nothing in the protocol is a command.
                        Err(e) => eprintln!("ignored a message the runner does not know ({e})"),
                    },
                    Heard::Beat => {}
                    Heard::Closed => return Ok(Stop::No),
                }
            }
            msg = out_rx.recv() => {
                let Some(msg) = msg else { return Ok(Stop::No) };
                if let RunnerMsg::Usage(u) = &msg {
                    machine.on_usage(machine.tool_of(&u.run_id), u).await;
                }
                send(link, &msg).await?;
            }
            _ = ping.tick(), if L::BEATS => {
                if last_heard.elapsed() > SILENCE_LIMIT { bail!("the gateway went quiet"); }
                link.ping().await?;
            }
            _ = health.tick() => machine.tick_health().await,
            _ = status.tick() => send(link, &RunnerMsg::Status(machine.status().await)).await?,
        }
    }
}

async fn send(link: &mut impl Link, msg: &RunnerMsg) -> Result<()> {
    link.say(serde_json::to_string(msg)?).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn socket_urls() {
        assert_eq!(
            socket_url("https://context.lc/").unwrap(),
            "wss://context.lc/machines/socket"
        );
        assert_eq!(
            socket_url("http://127.0.0.1:8787").unwrap(),
            "ws://127.0.0.1:8787/machines/socket"
        );
        assert!(socket_url("http://example.com").is_err());
        assert!(socket_url("http://localhost.evil.com").is_err());
    }

    #[test]
    fn nonces_follow_the_schema() {
        assert!(valid_nonce(&"a".repeat(32)));
        assert!(!valid_nonce(&"a".repeat(31)));
        assert!(!valid_nonce(&"a".repeat(129)));
        assert!(!valid_nonce(&format!("{}:x", "a".repeat(40))));
    }

    /// A one-shot HTTP server that answers every upgrade with `status`.
    async fn answering(status: &'static str) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let _ = s.read(&mut buf).await;
                let _ = s
                    .write_all(format!("HTTP/1.1 {status}\r\ncontent-length: 0\r\n\r\n").as_bytes())
                    .await;
            }
        });
        format!("ws://{addr}{SOCKET_PATH}")
    }

    async fn dial_error(status: &'static str) -> anyhow::Error {
        let url = answering(status).await;
        let err = tokio_tungstenite::connect_async(url).await.unwrap_err();
        anyhow::Error::from(err)
    }

    #[tokio::test]
    async fn one_gone_answer_is_not_a_revocation_a_streak_of_them_is() {
        let gone_err = dial_error("404 Not Found").await;
        let mut streak = GoneStreak::default();
        for _ in 1..GONE_LIMIT {
            assert!(!streak.note_failed(&gone_err));
        }
        assert!(streak.note_failed(&gone_err));

        // Any other answer, or a connection that got through, starts the count again.
        let mut streak = GoneStreak::default();
        for _ in 1..GONE_LIMIT {
            assert!(!streak.note_failed(&gone_err));
        }
        assert!(!streak.note_failed(&dial_error("503 Service Unavailable").await));
        for _ in 1..GONE_LIMIT {
            assert!(!streak.note_failed(&gone_err));
        }
        streak.reset();
        assert!(!streak.note_failed(&gone_err));
    }

    #[tokio::test]
    async fn a_machine_the_gateway_no_longer_knows_is_gone_not_offline() {
        // 404: the workspace object removed it (a mail-only device past its time).
        assert!(gone(&dial_error("404 Not Found").await));
        // 401: the grant is unknown or revoked.
        assert!(gone(&dial_error("401 Unauthorized").await));
        // Anything else is a bad moment, and the runner dials again.
        assert!(!gone(&dial_error("503 Service Unavailable").await));
        assert!(!gone(
            &dial_error("407 Proxy Authentication Required").await
        ));
        assert!(!gone(&anyhow::anyhow!("connect timed out")));
    }

    #[test]
    fn backoff_grows_and_caps() {
        assert!(backoff(0) <= Duration::from_millis(1200));
        assert!(backoff(20) <= Duration::from_secs(70));
        assert!(backoff(20) >= Duration::from_secs(50));
    }
}
