//! Over a real socket: what a request carries, and which answers count.

use context_connection::Owner;
use context_outbox::{Event, Grant, Kind, Outbox, Report, TIER_REFUSAL};
use serde_json::{json, Map, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use tempfile::tempdir;

const A: &str = "mtg_aaaaaaaaaaaaaaaaaaaa";
const OK: (u16, &str) = (200, "{}");

struct Request {
    head: String,
    body: Value,
}

/// Answers each request in turn, and everything after the last of them with `{}`.
fn gateway(answers: Vec<(u16, &'static str)>) -> (String, Receiver<Request>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (tell, heard) = channel();
    std::thread::spawn(move || {
        let mut answers = answers.into_iter();
        for socket in listener.incoming() {
            let mut socket = socket.unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            let mut head = String::new();
            while !head.ends_with("\r\n\r\n") {
                if reader.read_line(&mut head).unwrap() == 0 {
                    break;
                }
            }
            let length = head.lines().find_map(|line| {
                let line = line.to_lowercase();
                line.strip_prefix("content-length: ")?.parse().ok()
            });
            let mut body = vec![0; length.unwrap_or(0)];
            reader.read_exact(&mut body).unwrap();
            let body = serde_json::from_slice(&body).unwrap_or_default();
            let _ = tell.send(Request { head, body });
            let (status, text) = answers.next().unwrap_or(OK);
            let answer = format!(
                "HTTP/1.1 {status} X\r\nlocation: /elsewhere\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
                text.len()
            );
            socket.write_all(answer.as_bytes()).unwrap();
        }
    });
    (url, heard)
}

fn grant(url: &str) -> Grant {
    Grant {
        base_url: url.into(),
        token: "fake-token".into(),
        scope: Some("context:write context:private".into()),
        owner: me(),
    }
}

fn me() -> Owner {
    Owner::new("https://gateway.example", "one", Some("me"))
}

fn body(value: Value) -> Map<String, Value> {
    value.as_object().unwrap().clone()
}

fn open(dir: &Path, grant: impl Fn() -> Option<Grant> + Send + 'static) -> Outbox {
    Outbox::open(dir, grant, |_| ()).unwrap()
}

/// One notes write against one answer.
fn answered(answer: (u16, &'static str)) -> (Report, Outbox) {
    let dir = tempdir().unwrap();
    let (url, _heard) = gateway(vec![answer]);
    let outbox = open(dir.path(), move || Some(grant(&url)));
    // Opening asks for a pass of its own. Left to start late, it would take the answer this one is to report.
    outbox.drain();
    outbox
        .queue(
            A,
            Kind::Notes,
            body(json!({ "notes": "secret words" })),
            None,
            Some(&me()),
        )
        .unwrap();
    let report = outbox.drain();
    (report, outbox)
}

#[test]
fn a_finalize_says_where_the_note_is_and_the_token_is_only_in_a_header() {
    let dir = tempdir().unwrap();
    let (url, heard) = gateway(vec![(200, r#"{"notePath":"meetings/a.md"}"#)]);
    let outbox = open(dir.path(), move || Some(grant(&url)));
    outbox
        .queue(
            A,
            Kind::Finalize,
            body(json!({ "endedAt": "x" })),
            Some("a-team"),
            Some(&me()),
        )
        .unwrap();
    outbox.drain();
    assert_eq!(outbox.session(A).note_path.unwrap(), "meetings/a.md");
    assert!(!outbox.session(A).pending);
    let request = heard.recv().unwrap();
    let mut lines = request.head.lines();
    let first = format!("POST /@a-team/meetings/sessions/{A}/finalize HTTP/1.1");
    assert_eq!(lines.next().unwrap(), first);
    assert_eq!(request.body, json!({ "endedAt": "x" }));
    let carrying: Vec<_> = lines.filter(|line| line.contains("fake-token")).collect();
    assert_eq!(carrying, ["authorization: Bearer fake-token"]);
}

#[test]
fn only_a_gateway_can_acknowledge_or_park_a_meeting() {
    for (answer, says) in [
        (
            (200, "<html>Sign in to the wifi</html>"),
            "the reply was not from a gateway",
        ),
        ((403, "<html>Forbidden</html>"), "gateway answered 403"),
        ((302, ""), "gateway answered 302"),
        (
            (401, r#"{"error":"invalid_token"}"#),
            "gateway answered 401",
        ),
        (
            (
                503,
                r#"{"error":"meeting_unavailable","error_description":"storage is down"}"#,
            ),
            "503: storage is down",
        ),
    ] {
        let (report, outbox) = answered(answer);
        assert_eq!(report.refusals[0].message, says);
        let session = outbox.session(A);
        assert!(session.pending && session.parked.is_none(), "{answer:?}");
    }
    let refusal =
        r#"{"error":"meeting_invalid","error_description":"no such\nmeeting","message":"other"}"#;
    let (report, outbox) = answered((400, refusal));
    assert!(report.refusals[0].parked);
    assert_eq!(
        outbox.session(A).parked.unwrap().message,
        "400: no suchmeeting"
    );
}

#[test]
fn nothing_is_sent_on_a_grant_that_would_publish_it_or_to_a_workspace_with_no_such_name() {
    let dir = tempdir().unwrap();
    let (url, heard) = gateway(vec![]);
    let held = Arc::new(Mutex::new(Grant {
        scope: Some("context:write".into()),
        ..grant(&url)
    }));
    let read = held.clone();
    let outbox = open(dir.path(), move || Some(read.lock().unwrap().clone()));
    outbox
        .queue(A, Kind::Notes, body(json!({})), None, Some(&me()))
        .unwrap();
    outbox.drain();
    let status = outbox.session(A);
    assert_eq!(status.last_error.unwrap(), TIER_REFUSAL);
    assert!(status.parked.is_none());
    for name in ["", "../x", "Team", "a/b", "@team"] {
        outbox
            .queue(
                "other",
                Kind::Notes,
                body(json!({})),
                Some(name),
                Some(&me()),
            )
            .unwrap();
        outbox.drain();
        assert_eq!(
            outbox.session("other").parked.unwrap().code,
            "meeting_invalid",
            "{name}"
        );
        outbox.forget("other").unwrap();
    }
    assert!(heard.try_recv().is_err());
    // Connecting again is all it takes.
    *held.lock().unwrap() = grant(&url);
    outbox
        .queue(A, Kind::Notes, body(json!({})), None, Some(&me()))
        .unwrap();
    outbox.drain();
    assert!(!outbox.session(A).pending);
}

#[test]
fn a_computer_that_is_not_connected_keeps_the_meeting_and_counts_nothing() {
    let dir = tempdir().unwrap();
    let outbox = open(dir.path(), || None);
    outbox
        .queue(A, Kind::Session, body(json!({})), None, Some(&me()))
        .unwrap();
    assert_eq!(outbox.drain(), Report::default());
    let status = outbox.session(A);
    assert!(status.pending && status.last_error.is_none());
    drop(outbox);
    // The next start sends it without being asked.
    let (url, heard) = gateway(vec![]);
    let _outbox = open(dir.path(), move || Some(grant(&url)));
    assert!(heard
        .recv()
        .unwrap()
        .head
        .starts_with("POST /meetings/sessions HTTP"));
}

#[test]
fn what_is_reported_has_no_address_token_or_words_in_it() {
    let dir = tempdir().unwrap();
    let events = Arc::new(Mutex::new(vec![]));
    let heard = events.clone();
    let nobody = Some(grant("http://127.0.0.1:1"));
    let outbox = Outbox::open(
        dir.path(),
        move || nobody.clone(),
        move |e| heard.lock().unwrap().push(e),
    )
    .unwrap();
    outbox
        .queue(
            A,
            Kind::Notes,
            body(json!({ "notes": "secret words" })),
            None,
            Some(&me()),
        )
        .unwrap();
    outbox.drain();
    let events = events.lock().unwrap();
    assert!(events
        .iter()
        .any(|e| matches!(e, Event::Refused(r) if r.message == "the network is unreachable")));
    let said = format!("{events:?}");
    assert!(
        !said.contains("127.0.0.1") && !said.contains("fake-token") && !said.contains("secret"),
        "{said}"
    );
}
