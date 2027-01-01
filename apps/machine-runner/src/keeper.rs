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
//! account. The same for a login a run may use: the worker asks for a run's forwarder by the run's id alone, and
//! everything else about it is what the keeper saw Context say (`keeper/runs.rs`).

use crate::conn::{self, Asked, Dial, Heard, Link};
use crate::host::Host;
use crate::machine::Stop;
use crate::protocol::{hello_signing_text, GoodbyeReason, RunnerMsg, ServerMsg};
use crate::state::State;
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;

mod asks;
mod out;
mod runs;

use out::Out;
pub use runs::Runs;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};
use tokio::net::UnixStream;
use tokio::sync::{mpsc, Mutex};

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
    /// The worker's: open this run's forwarder. `ask` comes back with the answer.
    OpenLogins { ask: u64, run: String },
    /// The worker's: the run is done with it.
    CloseLogins { run: String },
    /// The keeper's answer. `opened` is None for a refusal, which says no more: the worker has nothing to do about it.
    Logins {
        ask: u64,
        opened: Option<runs::Said>,
    },
}

#[derive(Debug)]
enum Line {
    Gateway(String),
    Local(Local),
}

/// Whole lines only: the asks for forwarders are written beside the frames.
type Writer = Arc<Mutex<OwnedWriteHalf>>;

/// One end of the pair.
pub struct Pair {
    lines: mpsc::Receiver<String>,
    writer: Writer,
    asks: asks::Asks,
}

impl Pair {
    pub fn new(stream: UnixStream) -> Pair {
        let (reader, writer) = stream.into_split();
        let (tx, lines) = mpsc::channel(64);
        let asks = asks::Asks::default();
        tokio::spawn(read_lines(reader, tx, asks.clone()));
        Pair {
            lines,
            writer: Arc::new(Mutex::new(writer)),
            asks,
        }
    }

    /// The worker's way to a run's forwarder (`logins::source`).
    pub fn asker(&self) -> crate::logins::Source {
        asks::asker(self.asks.clone(), self.writer.clone())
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
        write_line(&self.writer, mark, frame).await
    }

    async fn gateway(&mut self, frame: &str) -> Result<()> {
        self.write('g', frame).await
    }

    async fn local(&mut self, word: &Local) -> Result<()> {
        self.write('l', &serde_json::to_string(word)?).await
    }
}

async fn write_line(writer: &Writer, mark: char, frame: &str) -> Result<()> {
    // JSON holds no bare line break, so a frame that has one between its fields loses nothing.
    let line = format!("{mark}{}\n", frame.replace(['\n', '\r'], " "));
    writer
        .lock()
        .await
        .write_all(line.as_bytes())
        .await
        .context("the other half of the runner is gone")
}

async fn read_lines(mut from: OwnedReadHalf, to: mpsc::Sender<String>, asks: asks::Asks) {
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
                // An answer goes straight to who asked, whatever the connection is doing.
                if asks.answered(&line) {
                    continue;
                }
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
            // Not the keeper's to say.
            Some(Line::Local(_)) => Ok(Heard::Beat),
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
/// or the worker is gone, and every run's forwarder with it: `runs` is this loop's own.
pub async fn keep(
    state: &State,
    dial: Dial,
    mut worker: Pair,
    mut runs: Runs,
    host: Option<Host>,
) -> Result<GoodbyeReason> {
    // Answers outlive the connection that asked, and one nobody waits for any more is dropped by the gateway.
    let mut hosting = Hosting::new(host);
    let mut attempt = 0u32;
    loop {
        match connection(state, &dial, &mut worker, &mut runs, &mut hosting).await {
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
                line = worker.next() => {
                    let line = line.context(WORKER_GONE)?;
                    from_worker(&line, &mut worker, &mut runs).await?;
                }
            }
        }
    }
}

async fn connection(
    state: &State,
    dial: &Dial,
    worker: &mut Pair,
    runs: &mut Runs,
    hosting: &mut Hosting,
) -> Result<Stop> {
    let Some(mut socket) = meanwhile(conn::dial_gateway(dial), worker, runs).await?? else {
        return Ok(Stop::Goodbye(GoodbyeReason::Revoked));
    };
    let asked = conn::challenge(&mut socket, conn::CHALLENGED_WITHIN);
    let c = match meanwhile(asked, worker, runs).await?? {
        Asked::Challenge(c) => c,
        Asked::Goodbye(reason) => return Ok(Stop::Goodbye(reason)),
    };
    let nonce = c.nonce.clone();
    worker
        .gateway(&serde_json::to_string(&ServerMsg::Challenge(c))?)
        .await?;
    let hello = tokio::time::timeout(HELLO_WITHIN, worker_hello(worker, runs))
        .await
        .context("the part that starts runs did not answer")??;
    let mut out = Out::default();
    let hello = signed(state, dial, &nonce, hello, hosting.host.is_some())?;
    out.during(socket.say(hello), worker, runs).await?;
    pass(&mut socket, worker, runs, out, hosting).await
}

/// Waits for the gateway without leaving the worker unheard: a run may end, or ask, while nothing answers out there.
async fn meanwhile<T>(
    waiting: impl std::future::Future<Output = T>,
    worker: &mut Pair,
    runs: &mut Runs,
) -> Result<T> {
    tokio::pin!(waiting);
    loop {
        tokio::select! {
            done = &mut waiting => return Ok(done),
            line = worker.next() => {
                let line = line.context(WORKER_GONE)?;
                from_worker(&line, worker, runs).await?;
            }
        }
    }
}

/// The workspaces kept here, and the way their answers come back to the connection.
struct Hosting {
    host: Option<Host>,
    out: mpsc::Sender<RunnerMsg>,
    answers: mpsc::Receiver<RunnerMsg>,
}

impl Hosting {
    fn new(host: Option<Host>) -> Hosting {
        let (out, answers) = mpsc::channel(16);
        Hosting { host, out, answers }
    }

    fn ask(&self, ask: crate::protocol::Host) {
        if let Some(host) = &self.host {
            host.answer(ask, self.out.clone());
        }
    }
}

const WORKER_GONE: &str = "the part that starts runs is gone";

/// What every line of the worker's does to the runs' forwarders, connected or not. Returns a gateway frame, read.
async fn from_worker(line: &Line, worker: &mut Pair, runs: &mut Runs) -> Result<Option<RunnerMsg>> {
    match line {
        Line::Gateway(frame) => {
            let said = serde_json::from_str::<RunnerMsg>(frame).ok();
            if let Some(said) = &said {
                runs.worker_said(said);
            }
            return Ok(said);
        }
        Line::Local(Local::OpenLogins { ask, run }) => {
            let answer = Local::Logins {
                ask: *ask,
                opened: runs.open(run).await,
            };
            worker.local(&answer).await?;
        }
        Line::Local(Local::CloseLogins { run }) => runs.over(run),
        Line::Local(Local::Offline | Local::Logins { .. }) => {}
    }
    Ok(None)
}

/// The worker's next hello; anything before it belongs to a connection that has ended.
async fn worker_hello(worker: &mut Pair, runs: &mut Runs) -> Result<Box<crate::protocol::Hello>> {
    loop {
        let line = worker.next().await.context(WORKER_GONE)?;
        if let Some(RunnerMsg::Hello(h)) = from_worker(&line, worker, runs).await? {
            return Ok(h);
        }
    }
}

/// The hello as it goes out: the machine and the signature are the keeper's, whatever the worker wrote there.
fn signed(
    state: &State,
    dial: &Dial,
    nonce: &str,
    mut hello: Box<crate::protocol::Hello>,
    hosts: bool,
) -> Result<String> {
    hello.facts.hosts = Some(hosts).filter(|h| *h);
    hello.machine_id = dial.machine_id.clone();
    hello.signature = state.sign(&hello_signing_text(&dial.machine_id, nonce))?;
    Ok(serde_json::to_string(&RunnerMsg::Hello(hello))?)
}

async fn pass(
    socket: &mut impl Link,
    worker: &mut Pair,
    runs: &mut Runs,
    mut out: Out,
    hosting: &mut Hosting,
) -> Result<Stop> {
    let mut ping = tokio::time::interval(conn::PING_EVERY);
    let mut last_heard = tokio::time::Instant::now();
    loop {
        tokio::select! {
            heard = socket.hear() => {
                last_heard = tokio::time::Instant::now();
                match heard? {
                    Heard::Text(frame) => {
                        let said = serde_json::from_str::<ServerMsg>(&frame).ok();
                        if let Some(said) = &said {
                            runs.context_said(said);
                        }
                        // Never the worker's to see: it carries the owner's answer to a sign-in, or their approval.
                        if let Some(ServerMsg::Host(ask)) = said {
                            hosting.ask(ask);
                            continue;
                        }
                        let goodbye = match said {
                            Some(ServerMsg::Goodbye(g)) => Some(g.reason),
                            _ => None,
                        };
                        worker.gateway(&frame).await?;
                        if let Some(reason) = goodbye {
                            let closing = async {
                                socket.close().await;
                                Ok(())
                            };
                            let _ = out.during(closing, worker, runs).await;
                            return Ok(Stop::Goodbye(reason));
                        }
                    }
                    Heard::Beat => {}
                    Heard::Closed => return Ok(Stop::No),
                }
            }
            Some(answer) = hosting.answers.recv(), if out.idle() => {
                out.own(serde_json::to_string(&answer)?);
            }
            line = worker.next(), if out.idle() => {
                out.take(line.context(WORKER_GONE)?, worker, runs).await?;
            }
            _ = std::future::ready(()), if !out.idle() => out.next(socket, worker, runs).await?,
            _ = ping.tick() => {
                if last_heard.elapsed() > conn::SILENCE_LIMIT { bail!("the gateway went quiet"); }
                out.during(socket.ping(), worker, runs).await?;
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
        let out = signed(&state, &dial, "nonce", hello("sign this instead"), false).unwrap();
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

    // The whole way between the two halves: asked, answered, closed when the run lets go, given up half way.
    #[tokio::test]
    async fn the_worker_asks_by_the_runs_id_and_letting_go_closes_it() {
        let d = tempfile::tempdir().unwrap();
        let state = State::open(Some(d.path().to_path_buf())).unwrap();
        let dial = Dial {
            socket_url: String::new(),
            grant: "cmg_made-up".into(),
            machine_id: "m_1".into(),
        };
        let mut runs = Runs::new(&state, &dial, "https://mcp.example.com", false).unwrap();
        for run in ["run_1", "run_2"] {
            runs.context_said(&runs::tests::assign(run, serde_json::json!({})));
        }
        let (worker, mut keeper) = pairs();
        let ask = worker.asker();
        let keeping = tokio::spawn(async move {
            while let Some(line) = keeper.next().await {
                from_worker(&line, &mut keeper, &mut runs).await.unwrap();
            }
        });
        let held = ask("run_1".into()).await.unwrap();
        let port = held.opened.port;
        assert!(runs::tests::listens(port).await);
        drop(held);
        assert!(!runs::tests::listens(port).await);
        assert!(ask("run_1".into()).await.is_err(), "once only");
        assert!(ask("run_unknown".into()).await.is_err());
        // Given up before the answer: it is closed all the same, so asking again gets none.
        {
            let opening = ask("run_2".into());
            tokio::pin!(opening);
            let _ = tokio::time::timeout(Duration::from_millis(0), &mut opening).await;
        }
        assert!(ask("run_2".into()).await.is_err());
        drop((worker, ask));
        let _ = tokio::time::timeout(Duration::from_secs(5), keeping).await;
    }

    // Threat: "a gateway that never answers keeps a finished run's forwarder open". Once where it takes the connection
    // and says nothing, once where it opens the socket and never sends the challenge.
    #[tokio::test]
    async fn a_run_let_go_while_the_gateway_is_silent_closes_at_once() {
        for opens in [false, true] {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let at = l.local_addr().unwrap();
            let (taken, was_taken) = tokio::sync::oneshot::channel();
            let gateway = tokio::spawn(async move {
                let (tcp, _) = l.accept().await.unwrap();
                if opens {
                    let ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
                    let _ = taken.send(());
                    std::future::pending::<()>().await;
                    drop(ws);
                } else {
                    let _ = taken.send(());
                    std::future::pending::<()>().await;
                    drop(tcp);
                }
            });
            let d = tempfile::tempdir().unwrap();
            let state = State::open(Some(d.path().to_path_buf())).unwrap();
            let dial = Dial {
                socket_url: format!("ws://{at}/machines/socket"),
                grant: "cmg_made-up".into(),
                machine_id: "m_1".into(),
            };
            let mut runs = Runs::new(&state, &dial, "https://mcp.example.com", false).unwrap();
            runs.context_said(&runs::tests::assign("run_1", serde_json::json!({})));
            let (worker, keeper) = pairs();
            let ask = worker.asker();
            let keeping = tokio::spawn(async move { keep(&state, dial, keeper, runs, None).await });
            was_taken.await.unwrap();
            let second = Duration::from_secs(1);
            let held = tokio::time::timeout(second, ask("run_1".into()))
                .await
                .expect("answered while the gateway is silent")
                .unwrap();
            let port = held.opened.port;
            assert!(tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .is_ok());
            drop(held);
            assert!(!runs::tests::listens(port).await, "opens: {opens}");
            keeping.abort();
            gateway.abort();
        }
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
        let runs = Runs::new(&state, &dial, "https://mcp.example.com", false).unwrap();
        let keeping = tokio::spawn(async move { keep(&state, dial, keeper, runs, None).await });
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
