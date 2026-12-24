//! The link against a gateway on this machine that speaks the real frames
//! (`apps/mcp/src/workspaceStore/macSockets.js`). Invented values only.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Notify};
use tokio::task::JoinHandle;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{accept_hdr_async, WebSocketStream};

use crate::{AskError, Device, Grant, MacLink, Nudge, Ops, State};

const SOON: Duration = Duration::from_secs(5);
const TOKEN: &str = "cat_example_token";

/// A grant that never changes, and what the gateway said of it.
struct Fixed {
    gateway: Option<String>,
    refused: Arc<Mutex<Vec<String>>>,
}

impl Grant for Fixed {
    fn gateway(&self) -> Option<String> {
        self.gateway.clone()
    }

    async fn token(&self) -> Option<String> {
        Some(TOKEN.to_owned())
    }

    async fn refused(&self, token: &str) {
        self.refused.lock().unwrap().push(token.to_owned());
    }
}

struct Gateway {
    listener: TcpListener,
    url: String,
}

/// The gateway's end of one connection.
struct Line {
    socket: WebSocketStream<TcpStream>,
    path: String,
    bearer: String,
}

impl Gateway {
    async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        Self { listener, url }
    }

    /// The next connection, before its hello.
    async fn accept(&self) -> Line {
        let (stream, _) = timeout(SOON, self.listener.accept())
            .await
            .expect("the link dials")
            .unwrap();
        let mut asked = (String::new(), String::new());
        #[allow(clippy::result_large_err)] // the shape tungstenite asks for
        let read = |request: &Request, response: Response| {
            let header = request.headers().get("authorization");
            asked = (
                request.uri().to_string(),
                header.unwrap().to_str().unwrap().to_owned(),
            );
            Ok(response)
        };
        let socket = accept_hdr_async(stream, read).await.unwrap();
        let (path, bearer) = asked;
        Line {
            socket,
            path,
            bearer,
        }
    }

    /// The next connection, let in for `for_ms`; its hello is returned too.
    async fn welcome(&self, for_ms: u64) -> (Line, Value) {
        let mut line = self.accept().await;
        let hello = line.hear().await;
        line.say(json!({ "type": "welcome", "forMs": for_ms }))
            .await;
        (line, hello)
    }

    /// Answers the next upgrade with a status instead.
    async fn refuse(&self, status: u16) {
        let (stream, _) = timeout(SOON, self.listener.accept())
            .await
            .expect("the link dials")
            .unwrap();
        #[allow(clippy::result_large_err)]
        let no = |_: &Request, _: Response| {
            let mut answer = ErrorResponse::new(None);
            *answer.status_mut() = status.try_into().unwrap();
            Err(answer)
        };
        assert!(accept_hdr_async(stream, no).await.is_err());
    }

    async fn dialled_within(&self, wait: Duration) -> bool {
        timeout(wait, self.listener.accept()).await.is_ok()
    }
}

impl Line {
    async fn say(&mut self, frame: Value) {
        self.socket
            .send(Message::Text(frame.to_string()))
            .await
            .unwrap();
    }

    async fn ask(&mut self, id: &str, op: &str, args: Value) {
        self.say(json!({ "type": "ask", "id": id, "op": op, "args": args, "timeoutMs": 1000 }))
            .await;
    }

    async fn hear(&mut self) -> Value {
        loop {
            match timeout(SOON, self.socket.next())
                .await
                .expect("the link says something")
            {
                Some(Ok(Message::Text(text))) => return serde_json::from_str(&text).unwrap(),
                Some(Ok(_)) => {}
                other => panic!("the link ended: {other:?}"),
            }
        }
    }

    /// Whether the link closes this connection soon.
    async fn ends(&mut self) -> bool {
        let ended = async {
            loop {
                if let None | Some(Err(_) | Ok(Message::Close(_))) = self.socket.next().await {
                    return;
                }
            }
        };
        timeout(SOON, ended).await.is_ok()
    }

    async fn says_within(&mut self, wait: Duration) -> bool {
        timeout(wait, self.socket.next()).await.is_ok()
    }
}

struct Running {
    stop: watch::Sender<bool>,
    nudge: Nudge,
    states: Arc<Mutex<Vec<State>>>,
    refused: Arc<Mutex<Vec<String>>>,
    task: JoinHandle<()>,
}

fn run(gateway: Option<&str>, ops: Ops) -> Running {
    let device = Device {
        id: "device-one".into(),
        name: "Test Mac".into(),
    };
    let refused = Arc::default();
    let grant = Fixed {
        gateway: gateway.map(str::to_owned),
        refused: Arc::clone(&refused),
    };
    let link = MacLink::new(device, grant, ops);
    let (stop, stopping) = watch::channel(false);
    let nudge = link.nudge();
    let states = Arc::new(Mutex::new(Vec::new()));
    let told = states.clone();
    let task = tokio::spawn(async move {
        link.run(stopping, move |state| told.lock().unwrap().push(state))
            .await;
    });
    Running {
        stop,
        nudge,
        states,
        refused,
        task,
    }
}

fn echo() -> Ops {
    Ops::new().on("texts.search", |args| async move { Ok(args) })
}

/// Counts its runs and waits to be let go.
fn held(runs: &Arc<AtomicUsize>, go: &Arc<Notify>) -> Ops {
    let (runs, go) = (runs.clone(), go.clone());
    echo().on("texts.send", move |_| {
        let (runs, go) = (runs.clone(), go.clone());
        async move {
            runs.fetch_add(1, Ordering::SeqCst);
            go.notified().await;
            runs.fetch_add(100, Ordering::SeqCst);
            Ok(json!("sent"))
        }
    })
}

async fn until(done: impl Fn() -> bool) {
    let waiting = async {
        while !done() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    timeout(SOON, waiting).await.expect("it happens soon");
}

#[tokio::test]
async fn it_says_who_it_is_and_answers_what_it_is_asked() {
    let gateway = Gateway::start().await;
    let running = run(Some(&gateway.url), echo());
    let (mut line, hello) = gateway.welcome(900_000).await;
    assert_eq!(line.path, "/messages/mac/socket");
    assert_eq!(line.bearer, format!("Bearer {TOKEN}"));
    assert_eq!(
        hello,
        json!({ "type": "hello", "device": "device-one", "name": "Test Mac", "ops": ["texts.search"] })
    );
    line.say(json!({ "type": "knock", "id": "ask-1" })).await;
    assert_eq!(line.hear().await, json!({ "type": "here", "id": "ask-1" }));
    line.ask("ask-1", "texts.search", json!({ "query": "flight" }))
        .await;
    assert_eq!(
        line.hear().await,
        json!({ "type": "answer", "id": "ask-1", "ok": true, "value": { "query": "flight" } })
    );

    running.stop.send(true).unwrap();
    assert!(line.ends().await);
    running.task.await.unwrap();
    assert_eq!(
        *running.states.lock().unwrap(),
        [State::Online, State::Offline]
    );
}

#[tokio::test]
async fn a_slow_ask_holds_up_nothing() {
    let gateway = Gateway::start().await;
    let (runs, go) = Default::default();
    let _running = run(Some(&gateway.url), held(&runs, &go));
    let (mut line, _) = gateway.welcome(900_000).await;
    line.ask("slow", "texts.send", json!({})).await;
    line.ask("quick", "texts.search", json!(1)).await;
    assert_eq!(line.hear().await["id"], "quick");
    go.notify_one();
    assert_eq!(line.hear().await["value"], "sent");
}

#[tokio::test]
async fn an_id_runs_once_on_one_connection_and_on_the_next() {
    let gateway = Gateway::start().await;
    let (runs, go) = Default::default();
    let _running = run(Some(&gateway.url), held(&runs, &go));
    let (mut line, _) = gateway.welcome(900_000).await;
    line.ask("ask-1", "texts.send", json!({})).await;
    line.ask("ask-1", "texts.send", json!({})).await;
    until(|| runs.load(Ordering::SeqCst) > 0).await;
    drop(line);

    let (mut line, _) = gateway.welcome(900_000).await;
    line.ask("ask-1", "texts.send", json!({})).await;
    // Another ask is answered after it, so the repeat was read, and dropped.
    line.ask("ask-2", "texts.search", json!({})).await;
    assert_eq!(line.hear().await["id"], "ask-2");
    assert_eq!(runs.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_lost_connection_neither_stops_nor_answers_what_was_running() {
    let gateway = Gateway::start().await;
    let (runs, go) = Default::default();
    let _running = run(Some(&gateway.url), held(&runs, &go));
    let (mut line, _) = gateway.welcome(900_000).await;
    line.ask("ask-1", "texts.send", json!({})).await;
    until(|| runs.load(Ordering::SeqCst) == 1).await;
    drop(line);
    let (mut line, _) = gateway.welcome(900_000).await;
    go.notify_one();
    until(|| runs.load(Ordering::SeqCst) == 101).await;
    assert!(!line.says_within(Duration::from_millis(200)).await);
}

#[tokio::test]
async fn refusals_carry_a_code_and_a_panic_says_nothing_of_why() {
    let gateway = Gateway::start().await;
    let ops = echo()
        .on("texts.read", |_| async {
            Err(AskError::saying("no_permission", "Full Disk Access is off"))
        })
        .on("texts.list", |_| async { panic!("words of a text") })
        .on("texts.long", |_| async { Ok(json!("x".repeat(1_000_001))) });
    let _running = run(Some(&gateway.url), ops);
    let (mut line, _) = gateway.welcome(900_000).await;
    for (op, answer) in [
        (
            "texts.read",
            json!({ "code": "no_permission", "message": "Full Disk Access is off" }),
        ),
        ("texts.list", json!({ "code": "failed" })),
        ("texts.long", json!({ "code": "too_large" })),
        ("texts.send", json!({ "code": "not_supported" })),
        ("texts.search ", json!({ "code": "not_supported" })),
    ] {
        line.ask(op, op, json!({})).await;
        let mut expected = json!({ "type": "answer", "id": op, "ok": false });
        expected
            .as_object_mut()
            .unwrap()
            .extend(answer.as_object().unwrap().clone());
        assert_eq!(line.hear().await, expected);
    }
}

#[tokio::test]
async fn frames_it_cannot_read_run_nothing_and_an_oversized_one_ends_the_connection() {
    let gateway = Gateway::start().await;
    let _running = run(Some(&gateway.url), echo());
    let (mut line, _) = gateway.welcome(900_000).await;
    for frame in [
        "",
        "null",
        "[]",
        "not json",
        r#"{"type":"ask"}"#,
        r#"{"type":"ask","id":7,"op":"texts.search"}"#,
        r#"{"type":"run","id":"a","op":"texts.search"}"#,
        r#"{"op":"texts.search","id":"a"}"#,
        r#"{"type":"welcome","forMs":-1}"#,
    ] {
        line.socket.send(Message::Text(frame.into())).await.unwrap();
    }
    line.socket
        .send(Message::Binary(vec![0xff; 32]))
        .await
        .unwrap();
    line.ask("ask-1", "texts.search", json!("still here")).await;
    assert_eq!(line.hear().await["value"], "still here");

    let _ = line
        .socket
        .send(Message::Text("x".repeat(2 * 1024 * 1024)))
        .await;
    assert!(line.ends().await);
    gateway.welcome(900_000).await;
}

#[tokio::test]
async fn a_new_connection_opens_before_the_old_one_is_due_and_the_old_one_finishes() {
    let gateway = Gateway::start().await;
    let (runs, go) = Default::default();
    let running = run(Some(&gateway.url), held(&runs, &go));
    let (mut old, _) = gateway.welcome(2_000).await;
    old.ask("ask-1", "texts.send", json!({})).await;
    let (mut new, _) = gateway.welcome(900_000).await;
    old.say(json!({ "type": "replaced" })).await;
    // One that was already on its way to the old connection is still answered.
    old.ask("ask-3", "texts.search", json!(3)).await;
    assert_eq!(old.hear().await["value"], 3);
    new.ask("ask-2", "texts.search", json!(2)).await;
    assert_eq!(new.hear().await["value"], 2);
    go.notify_one();
    assert_eq!(old.hear().await["value"], "sent");
    assert!(old.ends().await);
    // The person never saw it go.
    assert_eq!(*running.states.lock().unwrap(), [State::Online]);
}

#[tokio::test]
async fn a_nudge_dials_again_at_once() {
    let gateway = Gateway::start().await;
    let running = run(Some(&gateway.url), echo());
    let _line = gateway.welcome(900_000).await;
    running.nudge.now();
    gateway.welcome(900_000).await;
}

#[tokio::test]
async fn a_refused_mac_says_why_and_does_not_keep_asking() {
    for (status, state) in [(401, State::SignedOut), (403, State::NotAllowed)] {
        let gateway = Gateway::start().await;
        let running = run(Some(&gateway.url), echo());
        gateway.refuse(status).await;
        until(|| !running.states.lock().unwrap().is_empty()).await;
        assert_eq!(*running.states.lock().unwrap(), [state]);
        let refused = running.refused.lock().unwrap().len();
        assert_eq!(refused, usize::from(status == 401));
        assert!(!gateway.dialled_within(Duration::from_millis(1500)).await);
    }
}

#[tokio::test]
async fn an_unavailable_gateway_is_tried_again() {
    let gateway = Gateway::start().await;
    let _running = run(Some(&gateway.url), echo());
    gateway.refuse(503).await;
    gateway.welcome(900_000).await;
}

#[tokio::test]
async fn signed_out_dials_nobody() {
    let gateway = Gateway::start().await;
    let running = run(None, echo());
    assert!(!gateway.dialled_within(Duration::from_millis(200)).await);
    assert_eq!(*running.states.lock().unwrap(), [State::SignedOut]);
}
