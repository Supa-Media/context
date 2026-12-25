//! The part of the runner that holds this computer's identity.
//!
//! A run started for the person has the person's own reach. On a computer with
//! the system service (`guard.rs`) the key, the grant and the socket are in a
//! process of their own outside it, under a system account nobody logs in to:
//! the keeper. The part that starts runs
//! (the worker, `context-machine work`) stays in the person's account and has
//! neither.
//!
//! ```text
//! guard (root) ─┬─ keeper  (context-machine)   key, grant, socket to Context
//!               └─ worker  (the person)        rules, runs, Claude Code, Codex
//! ```
//!
//! The two share one unnamed socket pair, made before either starts. There is no
//! name or port to connect to, so no other program can take the worker's place.
//! One line is one frame. The first character says whose it is: `g`, a gateway
//! frame as it is on the wire, or `l`, a word between the two (`Local`).
//!
//! **The keeper never signs what it is asked to.** It signs one text of its own
//! making, the hello for a challenge that came in on its own socket. A "sign
//! this" would be the key in all but name for whatever runs in the person's
//! account.

use crate::conn::{self, Asked, Dial, Heard, Link, Socket};
use crate::machine::Stop;
use crate::protocol::{hello_signing_text, GoodbyeReason, RunnerMsg, ServerMsg};
use crate::state::State;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};
use tokio::net::UnixStream;
use tokio::sync::mpsc;

/// More than any frame of the protocol. A line past it ends the pair.
const LONGEST_LINE: usize = 16 * 1024 * 1024;
/// How long the worker may take to answer a challenge.
const HELLO_WITHIN: Duration = Duration::from_secs(60);

/// What the keeper and the worker say to each other, beside the gateway's frames.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "say", rename_all = "camelCase")]
enum Local {
    /// The socket is down; a new challenge follows when it is back.
    Offline,
}

#[derive(Debug)]
enum Line {
    Gateway(String),
    Local(Local),
}

/// One end of the pair.
pub struct Pair {
    lines: mpsc::Receiver<String>,
    writer: OwnedWriteHalf,
}

impl Pair {
    pub fn new(stream: UnixStream) -> Pair {
        let (reader, writer) = stream.into_split();
        let (tx, lines) = mpsc::channel(64);
        tokio::spawn(read_lines(reader, tx));
        Pair { lines, writer }
    }

    /// This process's end, handed to it as its standard input. What it starts later gets an empty one instead.
    #[cfg(unix)]
    pub fn inherited() -> Result<Pair> {
        use std::os::fd::{FromRawFd, OwnedFd};
        // SAFETY: descriptor 0 is open (checked by the dup's result) and becomes ours alone: the original is replaced.
        let own = unsafe {
            let own = libc::fcntl(0, libc::F_DUPFD_CLOEXEC, 3);
            let null = libc::open(c"/dev/null".as_ptr(), libc::O_RDONLY | libc::O_CLOEXEC);
            if own < 0 || null < 0 || libc::dup2(null, 0) < 0 {
                bail!("this command is started by the system service, not by hand");
            }
            libc::close(null);
            OwnedFd::from_raw_fd(own)
        };
        let stream = std::os::unix::net::UnixStream::from(own);
        stream
            .peer_addr()
            .context("this command is started by the system service, not by hand")?;
        stream.set_nonblocking(true)?;
        Ok(Pair::new(UnixStream::from_std(stream)?))
    }

    /// The other end's next line, None once it is gone. Safe in a `select!`.
    async fn next(&mut self) -> Option<Line> {
        loop {
            let line = self.lines.recv().await?;
            let mut chars = line.chars();
            match chars.next() {
                Some('g') => return Some(Line::Gateway(chars.as_str().to_string())),
                Some('l') => match serde_json::from_str(chars.as_str()) {
                    Ok(local) => return Some(Line::Local(local)),
                    Err(_) => continue,
                },
                _ => continue,
            }
        }
    }

    async fn write(&mut self, mark: char, frame: &str) -> Result<()> {
        // JSON holds no bare line break, so a frame that has one between its fields loses nothing.
        let line = format!("{mark}{}\n", frame.replace(['\n', '\r'], " "));
        self.writer
            .write_all(line.as_bytes())
            .await
            .context("the other half of the runner is gone")
    }

    async fn gateway(&mut self, frame: &str) -> Result<()> {
        self.write('g', frame).await
    }

    async fn local(&mut self, word: &Local) -> Result<()> {
        self.write('l', &serde_json::to_string(word)?).await
    }
}

async fn read_lines(mut from: OwnedReadHalf, to: mpsc::Sender<String>) {
    let mut held: Vec<u8> = vec![];
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = match from.read(&mut buf).await {
            Ok(0) | Err(_) => return,
            Ok(n) => n,
        };
        for piece in buf[..n].split_inclusive(|b| *b == b'\n') {
            held.extend_from_slice(piece);
            if held.len() > LONGEST_LINE {
                return;
            }
            if held.last() == Some(&b'\n') {
                held.pop();
                let line = String::from_utf8_lossy(&held).into_owned();
                held.clear();
                if to.send(line).await.is_err() {
                    return;
                }
            }
        }
    }
}

/// The worker's side: the keeper stands where the gateway's socket would.
impl Link for Pair {
    const BEATS: bool = false;

    async fn hear(&mut self) -> Result<Heard> {
        match self.next().await {
            Some(Line::Gateway(frame)) => Ok(Heard::Text(frame)),
            Some(Line::Local(Local::Offline)) => Ok(Heard::Closed),
            None => Err(anyhow::Error::new(KeeperGone)),
        }
    }

    async fn say(&mut self, frame: String) -> Result<()> {
        self.gateway(&frame).await
    }

    async fn ping(&mut self) -> Result<()> {
        Ok(())
    }

    async fn close(&mut self) {}
}

#[derive(Debug)]
struct KeeperGone;

impl std::fmt::Display for KeeperGone {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the part of the runner that holds the connection is gone")
    }
}

impl std::error::Error for KeeperGone {}

/// The worker's loop: one session for each time the keeper is online. Ends with a goodbye, or an error when the keeper
/// is gone; the service starts both again.
pub async fn work(
    machine: crate::machine::Machine,
    mut pair: Pair,
    mut out_rx: mpsc::Receiver<RunnerMsg>,
    on_state: impl Fn(&str),
) -> Result<GoodbyeReason> {
    let machine_id = machine.state.machine().machine_id;
    loop {
        let ended = conn::session(&machine, &mut pair, &machine_id, &mut out_rx, &on_state).await;
        on_state("offline");
        match ended {
            Ok(Stop::Goodbye(reason)) => return Ok(reason),
            Ok(Stop::No) => {}
            Err(e) if e.is::<KeeperGone>() => return Err(e),
            // "closed before the challenge": the keeper dialled and lost it again.
            Err(e) => eprintln!("connection: {e:#}"),
        }
    }
}

/// The keeper's loop: holds the socket and passes frames between it and the worker. Ends when the gateway says goodbye
/// or the worker is gone.
pub async fn keep(state: &State, dial: Dial, mut worker: Pair) -> Result<GoodbyeReason> {
    let mut attempt = 0u32;
    loop {
        match connection(state, &dial, &mut worker).await {
            Ok(Stop::Goodbye(reason)) => return Ok(reason),
            Ok(Stop::No) => attempt = 0,
            Err(e) => eprintln!("connection: {e:#}"),
        }
        worker.local(&Local::Offline).await?;
        let wait = tokio::time::sleep(conn::backoff(attempt));
        attempt = attempt.saturating_add(1);
        tokio::pin!(wait);
        loop {
            tokio::select! {
                _ = &mut wait => break,
                // Written before the worker knew: a result is kept on disk and asked for again.
                line = worker.next() => if line.is_none() { bail!("the part that starts runs is gone") },
            }
        }
    }
}

async fn connection(state: &State, dial: &Dial, worker: &mut Pair) -> Result<Stop> {
    let Some(mut socket) = conn::dial_gateway(dial).await? else {
        return Ok(Stop::Goodbye(GoodbyeReason::Revoked));
    };
    let c = match conn::challenge(&mut socket, conn::CHALLENGED_WITHIN).await? {
        Asked::Challenge(c) => c,
        Asked::Goodbye(reason) => return Ok(Stop::Goodbye(reason)),
    };
    let nonce = c.nonce.clone();
    worker
        .gateway(&serde_json::to_string(&ServerMsg::Challenge(c))?)
        .await?;
    let hello = tokio::time::timeout(HELLO_WITHIN, worker_hello(worker))
        .await
        .context("the part that starts runs did not answer")??;
    socket.say(signed(state, dial, &nonce, hello)?).await?;
    pass(&mut socket, worker).await
}

/// The worker's next hello; anything before it belongs to a connection that has ended.
async fn worker_hello(worker: &mut Pair) -> Result<Box<crate::protocol::Hello>> {
    loop {
        match worker.next().await {
            Some(Line::Gateway(frame)) => {
                if let Ok(RunnerMsg::Hello(h)) = serde_json::from_str(&frame) {
                    return Ok(h);
                }
            }
            Some(Line::Local(_)) => {}
            None => bail!("the part that starts runs is gone"),
        }
    }
}

/// The hello as it goes out: the machine and the signature are the keeper's, whatever the worker wrote there.
fn signed(
    state: &State,
    dial: &Dial,
    nonce: &str,
    mut hello: Box<crate::protocol::Hello>,
) -> Result<String> {
    hello.machine_id = dial.machine_id.clone();
    hello.signature = state.sign(&hello_signing_text(&dial.machine_id, nonce))?;
    Ok(serde_json::to_string(&RunnerMsg::Hello(hello))?)
}

async fn pass(socket: &mut Socket, worker: &mut Pair) -> Result<Stop> {
    let mut ping = tokio::time::interval(conn::PING_EVERY);
    let mut last_heard = tokio::time::Instant::now();
    loop {
        tokio::select! {
            heard = socket.hear() => {
                last_heard = tokio::time::Instant::now();
                match heard? {
                    Heard::Text(frame) => {
                        let goodbye = match serde_json::from_str::<ServerMsg>(&frame) {
                            Ok(ServerMsg::Goodbye(g)) => Some(g.reason),
                            _ => None,
                        };
                        worker.gateway(&frame).await?;
                        if let Some(reason) = goodbye {
                            Link::close(socket).await;
                            return Ok(Stop::Goodbye(reason));
                        }
                    }
                    Heard::Beat => {}
                    Heard::Closed => return Ok(Stop::No),
                }
            }
            line = worker.next() => match line {
                // Only what a runner may say, and one hello for each connection: the keeper's.
                Some(Line::Gateway(frame)) => match serde_json::from_str::<RunnerMsg>(&frame) {
                    Ok(RunnerMsg::Hello(_)) | Err(_) => eprintln!("dropped a frame no runner sends"),
                    Ok(_) => socket.say(frame).await?,
                },
                Some(Line::Local(_)) => {}
                None => bail!("the part that starts runs is gone"),
            },
            _ = ping.tick() => {
                if last_heard.elapsed() > conn::SILENCE_LIMIT { bail!("the gateway went quiet"); }
                socket.ping().await?;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs() -> (Pair, Pair) {
        let (a, b) = UnixStream::pair().unwrap();
        (Pair::new(a), Pair::new(b))
    }

    fn hello(signature: &str) -> Box<crate::protocol::Hello> {
        Box::new(
            serde_json::from_value(serde_json::json!({
                "protocol": 1, "machineId": "m_other", "signature": signature, "runner": "0.3.0",
                "facts": { "os": "linux", "arch": "x86_64", "memoryMb": 1, "cores": 1, "tools": [] },
                "slots": { "recommended": 1, "most": 1 }, "runs": []
            }))
            .unwrap(),
        )
    }

    // Threat: "a program in the person's account asks the keeper to sign something else". The machine, the nonce and
    // so the whole signed text are the keeper's.
    #[test]
    fn the_keeper_signs_its_own_words_and_never_the_workers() {
        let d = tempfile::tempdir().unwrap();
        let state = State::open(Some(d.path().to_path_buf())).unwrap();
        let dial = Dial {
            socket_url: String::new(),
            grant: String::new(),
            machine_id: "m_mine".into(),
        };
        let out = signed(&state, &dial, "nonce", hello("sign this instead")).unwrap();
        let out: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(out["machineId"], "m_mine");
        assert_eq!(
            out["signature"],
            state
                .sign(&hello_signing_text("m_mine", "nonce"))
                .unwrap()
                .as_str()
        );
    }

    #[tokio::test]
    async fn a_frame_crosses_whole_and_an_unknown_line_is_skipped() {
        let (mut a, mut b) = pairs();
        let long = format!("{{\"x\":\"{}\"}}", "é".repeat(200_000));
        let sent = long.clone();
        let writing = tokio::spawn(async move {
            a.write('?', "who knows").await.unwrap();
            a.write('l', "{\"say\":\"signThis\"}").await.unwrap();
            a.gateway(&sent).await.unwrap();
            a.gateway("{\n\"y\": 1}").await.unwrap();
            a.local(&Local::Offline).await.unwrap();
        });
        assert!(matches!(b.next().await, Some(Line::Gateway(f)) if f == long));
        assert!(matches!(b.next().await, Some(Line::Gateway(f)) if f == "{ \"y\": 1}"));
        assert!(matches!(b.next().await, Some(Line::Local(Local::Offline))));
        writing.await.unwrap();
        assert!(b.next().await.is_none(), "the other end is gone");
    }

    // Threat: "the worker says who this computer is after the keeper has". One hello for each connection, the keeper's.
    #[tokio::test]
    async fn a_second_hello_and_a_frame_no_runner_sends_never_reach_the_gateway() {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::Message;
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let d = tempfile::tempdir().unwrap();
        let state = State::open(Some(d.path().to_path_buf())).unwrap();
        let dial = Dial {
            socket_url: format!("ws://{}/machines/socket", l.local_addr().unwrap()),
            grant: "cmg_made-up".into(),
            machine_id: "m_mine".into(),
        };
        let (mut worker, keeper) = pairs();
        let keeping = tokio::spawn(async move { keep(&state, dial, keeper).await });
        let (tcp, _) = l.accept().await.unwrap();
        let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
        let challenge = serde_json::json!({ "type": "challenge", "protocol": 1, "nonce": "nonce_0123456789abcdef0123456789abcdef" });
        ws.send(Message::Text(challenge.to_string())).await.unwrap();
        assert!(matches!(worker.next().await, Some(Line::Gateway(_))));
        let again = serde_json::to_string(&RunnerMsg::Hello(hello("mine"))).unwrap();
        worker.gateway(&again).await.unwrap();
        worker.gateway(&again).await.unwrap();
        worker.gateway("{\"type\":\"sign\"}").await.unwrap();
        let accept = "{\"type\":\"accept\",\"runId\":\"run_1\"}";
        worker.gateway(accept).await.unwrap();
        let mut heard = vec![];
        while heard.len() < 2 {
            let frame = tokio::time::timeout(Duration::from_secs(5), ws.next())
                .await
                .unwrap()
                .unwrap()
                .unwrap();
            if let Message::Text(t) = frame {
                heard.push(serde_json::from_str::<serde_json::Value>(&t).unwrap());
            }
        }
        assert_eq!(heard[0]["type"], "hello");
        assert_eq!(heard[0]["machineId"], "m_mine");
        assert_eq!(heard[1]["type"], "accept", "{heard:?}");
        keeping.abort();
    }
}
