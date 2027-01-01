use super::super::Hosting;
use super::*;
use crate::conn::{Dial, Heard};
use crate::keeper::runs::tests::{assign, listens};
use crate::keeper::{keep, pass, UnixStream};
use crate::logins::Held;
use crate::state::State;
use serde_json::json;
use std::sync::{Arc, Mutex};

/// A gateway at the far end of a line: what it got, and what it never picks up.
#[derive(Clone, Default)]
struct Gateway {
    got: Arc<Mutex<Vec<String>>>,
    /// Frames it still takes before it stops reading.
    takes: Arc<Mutex<usize>>,
    takes_pings: bool,
    /// Reads again from here on.
    again: Arc<tokio::sync::Notify>,
}

impl Link for Gateway {
    const BEATS: bool = true;
    async fn hear(&mut self) -> Result<Heard> {
        std::future::pending().await
    }
    async fn say(&mut self, frame: String) -> Result<()> {
        let taken = {
            let mut takes = self.takes.lock().unwrap();
            let taken = *takes > 0;
            *takes = takes.saturating_sub(1);
            taken
        };
        if !taken {
            self.again.notified().await;
        }
        self.got.lock().unwrap().push(frame);
        Ok(())
    }
    async fn ping(&mut self) -> Result<()> {
        if !self.takes_pings {
            std::future::pending::<()>().await;
        }
        Ok(())
    }
    async fn close(&mut self) {}
}

fn table() -> (Runs, tempfile::TempDir) {
    let d = tempfile::tempdir().unwrap();
    let state = State::open(Some(d.path().to_path_buf())).unwrap();
    let dial = Dial {
        socket_url: String::new(),
        grant: "cmg_made-up".into(),
        machine_id: "m_1".into(),
    };
    let mut runs = Runs::new(&state, &dial, "https://mcp.example.com", false).unwrap();
    runs.context_said(&assign("run_1", json!({})));
    (runs, d)
}

fn pairs() -> (Pair, Pair) {
    let (a, b) = UnixStream::pair().unwrap();
    (Pair::new(a), Pair::new(b))
}

fn accept(run: &str) -> String {
    json!({ "type": "accept", "runId": run }).to_string()
}

const SOON: Duration = Duration::from_secs(1);

/// `pass` with this gateway, and run_1's forwarder open.
async fn passing(
    mut gateway: Gateway,
) -> (
    Pair,
    Held,
    tokio::task::JoinHandle<Result<crate::machine::Stop>>,
) {
    let (mut runs, d) = table();
    let (worker, mut keeper) = pairs();
    let ask = worker.asker();
    let passing = tokio::spawn(async move {
        let _d = d;
        pass(
            &mut gateway,
            &mut keeper,
            &mut runs,
            Out::default(),
            &mut Hosting::new(None),
        )
        .await
    });
    let held = tokio::time::timeout(SOON, ask("run_1".into()))
        .await
        .expect("answered while the gateway takes nothing")
        .unwrap();
    assert!(
        tokio::net::TcpStream::connect(("127.0.0.1", held.opened.port))
            .await
            .is_ok()
    );
    (worker, held, passing)
}

// Threat: "a gateway that stops reading keeps a finished run's forwarder open". `pass` starts with a ping, so without
// `takes_pings` it is the ping that never goes out.
#[tokio::test]
async fn a_run_let_go_while_a_frame_or_a_ping_is_stuck_closes_at_once() {
    for takes_pings in [true, false] {
        let gateway = Gateway {
            takes_pings,
            ..Gateway::default()
        };
        let (mut worker, held, passing) = passing(gateway).await;
        worker.gateway(&accept("run_2")).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        let port = held.opened.port;
        drop(held);
        assert!(!listens(port).await, "takes pings: {takes_pings}");
        passing.abort();
    }
}

// The same for a result, which is itself a frame that waits.
#[tokio::test]
async fn a_result_behind_a_stuck_frame_closes_its_forwarder_at_once() {
    let gateway = Gateway {
        takes_pings: true,
        ..Gateway::default()
    };
    let (mut worker, held, passing) = passing(gateway).await;
    worker.gateway(&accept("run_2")).await.unwrap();
    let result = json!({ "type": "result", "runId": "run_1", "outcome": "finished", "wallMs": 1 });
    worker.gateway(&result.to_string()).await.unwrap();
    assert!(!listens(held.opened.port).await);
    passing.abort();
}

#[tokio::test]
async fn frames_heard_while_one_is_stuck_go_out_after_it_in_order() {
    let gateway = Gateway {
        takes: Arc::new(Mutex::new(1)),
        takes_pings: true,
        ..Gateway::default()
    };
    let (mut worker, _held, passing) = passing(gateway.clone()).await;
    let sent: Vec<String> = (0..5).map(|n| accept(&format!("run_{n}"))).collect();
    for frame in &sent {
        worker.gateway(frame).await.unwrap();
    }
    worker.gateway("{\"type\":\"sign\"}").await.unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(gateway.got.lock().unwrap().as_slice(), &sent[..1]);
    *gateway.takes.lock().unwrap() = 100;
    gateway.again.notify_one();
    tokio::time::timeout(SOON, async {
        while gateway.got.lock().unwrap().len() < sent.len() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("everything goes out");
    assert_eq!(*gateway.got.lock().unwrap(), sent);
    passing.abort();
}

// Neither a frame nor a ping waits for ever, and what waits behind it has an end too.
#[tokio::test(start_paused = true)]
async fn a_gateway_that_takes_nothing_loses_the_connection() {
    for takes_pings in [true, false] {
        let (mut runs, _d) = table();
        let (mut worker, mut keeper) = pairs();
        worker.gateway(&accept("run_2")).await.unwrap();
        let mut gateway = Gateway {
            takes_pings,
            ..Gateway::default()
        };
        let started = tokio::time::Instant::now();
        let ended = pass(
            &mut gateway,
            &mut keeper,
            &mut runs,
            Out::default(),
            &mut Hosting::new(None),
        )
        .await;
        let Err(why) = ended else {
            panic!("still connected");
        };
        let why = why.to_string();
        assert!(why.contains("stopped reading"), "{why}");
        assert!(started.elapsed() < 2 * TAKEN_WITHIN);
    }
}

#[tokio::test]
async fn the_frames_kept_waiting_have_a_limit() {
    let (mut runs, _d) = table();
    let (_worker, mut keeper) = pairs();
    let mut out = Out::default();
    let long = json!({ "type": "accept", "runId": "r".repeat(LONGEST_LINE - 100) }).to_string();
    for _ in 0..2 {
        let line = Line::Gateway(long.clone());
        out.take(line, &mut keeper, &mut runs).await.unwrap();
    }
    let line = Line::Gateway(long);
    assert!(out.take(line, &mut keeper, &mut runs).await.is_err());
}

// Threat: "the worker is killed, and its run's forwarder outlives it". It says nothing here: its end just closes. With
// the gateway stuck on a frame, stuck on a ping, silent, and nowhere to be found.
#[tokio::test]
async fn a_worker_that_dies_takes_its_forwarders_with_it() {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
    let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let silent = (silent.local_addr().unwrap(), silent);
    for gateway in ["reads", "takes no ping", "silent", "gone"] {
        let (mut runs, d) = table();
        let (a, b) = UnixStream::pair().unwrap();
        let mut keeper = Pair::new(b);
        let at = match gateway {
            "silent" => format!("ws://{}/machines/socket", silent.0),
            _ => "ws://127.0.0.1:1/machines/socket".into(),
        };
        // The table is the loop's own, and goes when the loop ends.
        let keeping = tokio::spawn(async move {
            if matches!(gateway, "silent" | "gone") {
                let state = State::open(Some(d.path().to_path_buf())).unwrap();
                let dial = Dial {
                    socket_url: at,
                    grant: "cmg_made-up".into(),
                    machine_id: "m_1".into(),
                };
                return keep(&state, dial, keeper, runs, None).await.is_err();
            }
            let mut link = Gateway {
                takes_pings: gateway == "reads",
                ..Gateway::default()
            };
            pass(
                &mut link,
                &mut keeper,
                &mut runs,
                Out::default(),
                &mut Hosting::new(None),
            )
            .await
            .is_err()
        });
        let (reader, mut writer) = a.into_split();
        let ask = json!({ "say": "openLogins", "ask": 1, "run": "run_1" });
        writer
            .write_all(format!("l{ask}\n").as_bytes())
            .await
            .unwrap();
        let mut lines = tokio::io::BufReader::new(reader).lines();
        let answer: serde_json::Value = loop {
            let line = lines.next_line().await.unwrap().unwrap();
            let word: serde_json::Value = serde_json::from_str(&line[1..]).unwrap();
            if word["say"] == "logins" {
                break word;
            }
        };
        let port = answer["opened"]["port"].as_u64().unwrap() as u16;
        assert!(tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .is_ok());
        drop((lines, writer));
        assert!(!listens(port).await, "{gateway}");
        assert!(tokio::time::timeout(SOON, keeping).await.unwrap().unwrap());
    }
}
