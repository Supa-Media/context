//! The rules, with a clock the test turns by hand.

use context_connection::Owner;
use context_outbox::{backoff_ms, Entry, Event, Grant, Kind, Outcome, Queue, Shelf, State};
use serde_json::{json, Map, Value};
use std::cell::{Cell, RefCell};
use std::fs;
use std::sync::{Arc, Mutex};
use tempfile::{tempdir, TempDir};

const A: &str = "mtg_aaaaaaaaaaaaaaaaaaaa";
const B: &str = "mtg_bbbbbbbbbbbbbbbbbbbb";
const MINUTE: i64 = 60_000;

/// Somebody on one of their connections. An account of `None` is one the gateway has not named yet.
fn person(connection: &str, account: Option<&str>) -> Owner {
    Owner::new("https://gateway.example", connection, account)
}

fn ana() -> Owner {
    person("ana-1", Some("ana"))
}

fn object(value: Value) -> Map<String, Value> {
    value.as_object().unwrap().clone()
}

fn row(session: &str, n: i64) -> Value {
    json!({ "id": format!("{session}-mic-{n}"), "startMs": n, "text": format!("words {n}") })
}

fn rows(entries: &[Value]) -> Map<String, Value> {
    object(json!({ "segments": entries }))
}

fn sent() -> Outcome {
    Outcome::Sent { note_path: None }
}

fn refused(code: &str, by_gateway: bool) -> Outcome {
    Outcome::Refused {
        status: by_gateway.then_some(503),
        code: code.into(),
        message: "no".into(),
        by_gateway,
    }
}

fn offline() -> Outcome {
    refused("meeting_unavailable", false)
}

struct Test {
    dir: TempDir,
    shelf: Shelf,
    now: Cell<i64>,
    /// Who this computer is connected as.
    who: RefCell<Owner>,
    log: RefCell<Vec<String>>,
    events: Arc<Mutex<Vec<Event>>>,
}

fn open(dir: &TempDir) -> (Shelf, Arc<Mutex<Vec<Event>>>) {
    let events = Arc::new(Mutex::new(vec![]));
    let heard = events.clone();
    let shelf = Shelf::open(dir.path(), move |e| heard.lock().unwrap().push(e)).unwrap();
    (shelf, events)
}

impl Test {
    fn new() -> Self {
        Self::on(tempdir().unwrap())
    }

    fn on(dir: TempDir) -> Self {
        let (shelf, events) = open(&dir);
        Self {
            dir,
            shelf,
            events,
            now: Cell::new(1_000_000),
            who: RefCell::new(ana()),
            log: RefCell::default(),
        }
    }

    fn restart(&mut self) {
        (self.shelf, self.events) = open(&self.dir);
    }

    fn queue(&self, session: &str, kind: Kind, body: Value) {
        let now = self.now.get();
        self.shelf
            .queue(
                session,
                kind,
                object(body),
                None,
                Some(&self.who.borrow()),
                now,
            )
            .unwrap();
    }

    fn connect(&self, who: Owner) {
        *self.who.borrow_mut() = who;
    }

    fn held(&self) -> Vec<usize> {
        let events = self.events.lock().unwrap();
        let held = events.iter().filter_map(|event| match event {
            Event::Held { meetings } => Some(*meetings),
            _ => None,
        });
        held.collect()
    }

    /// One pass, and what was sent in it.
    fn pass(&self, answer: impl Fn(&Entry) -> Outcome) -> Vec<String> {
        let grant = || {
            Some(Grant {
                base_url: "https://gateway.example".into(),
                token: "fake-token".into(),
                scope: None,
                owner: self.who.borrow().clone(),
            })
        };
        let send = |_: &Grant, entry: &Entry| {
            self.log.borrow_mut().push(entry.id.clone());
            answer(entry)
        };
        self.shelf.pass(grant, send, || self.now.get());
        self.log.take()
    }

    /// Passes every 30 seconds for this long.
    fn wait(&self, ms: i64, answer: impl Fn(&Entry) -> Outcome + Copy) -> Vec<String> {
        let end = self.now.get() + ms;
        let mut all = vec![];
        while self.now.get() < end {
            self.now.set(self.now.get() + 30_000);
            all.extend(self.pass(answer));
        }
        all
    }

    fn file(&self) -> Value {
        serde_json::from_slice(&fs::read(self.dir.path().join("outbox.json")).unwrap()).unwrap()
    }
}

fn whole_meeting(test: &Test, session: &str) {
    test.queue(
        session,
        Kind::Finalize,
        json!({ "endedAt": "2020-01-01T00:00:00Z" }),
    );
    test.queue(session, Kind::Notes, json!({ "notes": "n" }));
    test.queue(
        session,
        Kind::Segments,
        json!({ "segments": [row(session, 1)] }),
    );
    test.queue(session, Kind::Session, json!({ "id": session }));
}

#[test]
fn a_meeting_goes_in_the_order_the_gateway_needs() {
    let test = Test::new();
    whole_meeting(&test, A);
    let order = ["session", "segments", "notes", "finalize"].map(|kind| format!("{A}:{kind}"));
    assert_eq!(test.pass(|_| sent()), order);
    assert_eq!(test.file()["entries"], json!([]));
}

#[test]
fn a_meeting_that_cannot_go_does_not_hold_up_another() {
    let test = Test::new();
    whole_meeting(&test, A);
    test.now.set(test.now.get() + 1);
    whole_meeting(&test, B);
    let log = test.pass(|e| if e.session_id == A { offline() } else { sent() });
    assert_eq!(log.iter().filter(|id| id.starts_with(A)).count(), 1);
    assert_eq!(log.iter().filter(|id| id.starts_with(B)).count(), 4);
}

#[test]
fn a_new_session_overtakes_a_long_queue_of_words() {
    let test = Test::new();
    for n in 0..60 {
        let session = format!("mtg_{n:020}");
        test.queue(
            &session,
            Kind::Segments,
            json!({ "segments": [row(&session, 1)] }),
        );
    }
    test.now.set(test.now.get() + 5);
    test.queue(A, Kind::Session, json!({ "id": A }));
    let log = test.pass(|_| sent());
    assert_eq!(log[0], format!("{A}:session"));
    assert_eq!(log.len(), 25);
}

#[test]
fn transcript_rows_add_up_and_other_writes_replace() {
    let test = Test::new();
    test.queue(
        A,
        Kind::Segments,
        json!({ "segments": [row(A, 3), row(A, 1)] }),
    );
    let mut better = row(A, 1);
    better["text"] = "better words".into();
    test.queue(
        A,
        Kind::Segments,
        json!({ "segments": [row(A, 2), better] }),
    );
    test.queue(A, Kind::Notes, json!({ "notes": "old", "gone": 1 }));
    test.queue(A, Kind::Notes, json!({ "notes": "new" }));
    let file = test.file();
    let held = &file["entries"][0]["body"]["segments"];
    let texts: Vec<_> = held
        .as_array()
        .unwrap()
        .iter()
        .map(|r| &r["text"])
        .collect();
    assert_eq!(texts, ["better words", "words 2", "words 3"]);
    assert_eq!(file["entries"][1]["body"], json!({ "notes": "new" }));
}

#[test]
fn one_meetings_words_are_never_filed_under_another() {
    let test = Test::new();
    let unnamed = json!({ "id": "phone-1", "startMs": 0 });
    test.queue(
        A,
        Kind::Segments,
        json!({ "segments": [row(A, 1), row(B, 2), unnamed] }),
    );
    assert!(test
        .events
        .lock()
        .unwrap()
        .contains(&Event::Misaddressed { rows: 1 }));
    let held = test.file()["entries"][0]["body"]["segments"].clone();
    assert_eq!(held, json!([unnamed, row(A, 1)]));
}

#[test]
fn rows_an_older_build_misfiled_are_cleared_out_when_the_queue_is_read() {
    let dir = tempdir().unwrap();
    let entry = |session: &str, held: Value| {
        json!({ "id": format!("{session}:segments"), "sessionId": session, "kind": "segments",
                "state": "parked", "body": { "segments": held } })
    };
    let file = json!({ "version": 1, "entries": [
        entry(A, json!([row(B, 1)])),
        entry(B, json!([row(B, 1), row(A, 1)])),
    ]});
    fs::write(dir.path().join("outbox.json"), file.to_string()).unwrap();
    let test = Test::on(dir);
    assert!(!test.shelf.session(A).pending);
    assert!(test.shelf.session(B).pending);
    assert!(test
        .events
        .lock()
        .unwrap()
        .contains(&Event::Misaddressed { rows: 2 }));
}

#[test]
fn what_is_said_while_a_request_is_out_is_not_lost_when_it_is_answered() {
    let test = Test::new();
    test.queue(A, Kind::Segments, rows(&[row(A, 1)]).into());
    let first = Cell::new(true);
    // The same millisecond on purpose: a clock cannot be what tells the two apart.
    test.pass(|_| {
        if first.take() {
            test.queue(A, Kind::Segments, rows(&[row(A, 2)]).into());
            test.queue(B, Kind::Notes, json!({ "notes": "b" }));
            return sent();
        }
        offline()
    });
    let file = test.file();
    assert_eq!(
        file["entries"][0]["body"]["segments"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(file["entries"][1]["body"]["notes"], "b");
}

#[test]
fn a_refusal_that_waiting_cannot_fix_is_kept_and_shown() {
    let test = Test::new();
    test.queue(A, Kind::Notes, json!({ "notes": "one" }));
    test.pass(|_| refused("meeting_forbidden", true));
    let parked = test.shelf.session(A).parked.unwrap();
    assert_eq!(parked.code, "meeting_forbidden");
    assert_eq!(
        (test.shelf.status().pending, test.shelf.status().parked),
        (0, 1)
    );
    // Typing more does not hammer a gateway that has said no, and is still kept.
    test.queue(A, Kind::Notes, json!({ "notes": "two" }));
    assert!(test.wait(60 * MINUTE, |_| sent()).is_empty());
    assert_eq!(test.file()["entries"][0]["body"]["notes"], "two");
}

#[test]
fn waits_get_longer_up_to_a_minute_and_new_words_start_over() {
    assert_eq!(
        [1, 2, 3, 6, 7, 500].map(backoff_ms),
        [1_000, 2_000, 4_000, 32_000, 60_000, 60_000]
    );
    let test = Test::new();
    test.queue(A, Kind::Notes, json!({}));
    assert_eq!(test.pass(|_| offline()).len(), 1);
    assert!(test.pass(|_| offline()).is_empty());
    test.queue(A, Kind::Notes, json!({}));
    assert_eq!(test.pass(|_| offline()).len(), 1);
    // A clock that was a year ahead when the wait was set does not hold a meeting for a year.
    test.now.set(1);
    assert_eq!(test.pass(|_| offline()).len(), 1);
}

#[test]
fn a_meeting_ended_with_no_network_is_never_given_up_on() {
    let mut test = Test::new();
    whole_meeting(&test, A);
    assert!(!test.wait(3 * 24 * 60 * MINUTE, |_| offline()).is_empty());
    test.restart();
    test.wait(60 * MINUTE, |_| offline());
    assert_eq!(test.file()["entries"].as_array().unwrap().len(), 4);
    let order = ["session", "segments", "notes", "finalize"].map(|kind| format!("{A}:{kind}"));
    assert_eq!(test.wait(MINUTE, |_| sent()), order);
}

#[test]
fn the_network_going_away_after_one_refusal_is_not_a_second_refusal() {
    let test = Test::new();
    test.queue(A, Kind::Finalize, json!({}));
    test.pass(|_| refused("meeting_unavailable", true));
    test.wait(24 * 60 * MINUTE, |_| offline());
    assert_eq!(test.file()["entries"][0]["kind"], "finalize");
}

#[test]
fn a_finalize_the_gateway_goes_on_refusing_is_tried_once_more_and_then_said_to_have_failed() {
    let test = Test::new();
    test.queue(A, Kind::Finalize, json!({}));
    let answer = |e: &Entry| match e.kind {
        Kind::Finalize => refused("meeting_invalid", true),
        _ => sent(),
    };
    assert_eq!(test.pass(answer), [format!("{A}:finalize")]);
    assert_eq!(test.wait(9 * MINUTE, answer), [""; 0]);
    assert_eq!(test.wait(2 * MINUTE, answer), [format!("{A}:finalize")]);
    assert_eq!(test.wait(11 * MINUTE, answer), [format!("{A}:session")]);
    assert_eq!(test.file()["entries"], json!([]));
}

#[test]
fn a_meeting_is_not_said_to_have_failed_while_its_words_are_still_here() {
    let mut queue = Queue::default();
    let who = ana();
    let me = Some(&who);
    queue.write(A, Kind::Finalize, Map::new(), None, me, 0);
    let entry = queue.next(&who, 0).unwrap().clone();
    queue.apply(&entry, &refused("meeting_invalid", true), 0);
    queue.recover_stale_finalize(&who, 10 * MINUTE);
    queue.apply(&entry, &refused("meeting_invalid", true), 11 * MINUTE);
    queue.write(A, Kind::Segments, rows(&[row(A, 1)]), None, me, 12 * MINUTE);
    queue.recover_stale_finalize(&who, 60 * MINUTE);
    assert_eq!(queue.entries().len(), 2);
    let words = queue.next(&who, 60 * MINUTE).unwrap().clone();
    assert_eq!(words.kind, Kind::Segments);
    queue.apply(&words, &sent(), 60 * MINUTE);
    queue.recover_stale_finalize(&who, 60 * MINUTE);
    let left = &queue.entries()[0];
    assert_eq!((left.kind, left.state), (Kind::Session, State::Pending));
    assert_eq!(left.body["events"][0]["type"], "fail");
    assert_eq!(left.body["events"][0]["at"], "1970-01-01T01:00:00.000Z");
}

#[test]
fn a_file_the_electron_app_wrote_is_read_and_kept() {
    let dir = tempdir().unwrap();
    let entry = json!({
        "id": format!("{A}:notes"), "sessionId": A, "kind": "notes", "context": null,
        "body": { "notes": "hello" }, "queuedAt": 5, "updatedAt": 6, "attempts": 2, "state": "pending",
        "nextAttemptAt": 7, "lastError": "the network is unreachable",
    });
    let file = json!({ "version": 1, "entries": [entry] });
    fs::write(dir.path().join("outbox.json"), file.to_string()).unwrap();
    let mut test = Test::on(dir);
    assert_eq!(
        test.shelf.session(A).last_error.unwrap(),
        "the network is unreachable"
    );
    // Nothing in it says whose it is, so it stays, whoever connects and whatever is added to it.
    for who in [ana(), person("ben-1", Some("ben"))] {
        test.connect(who);
        test.queue(A, Kind::Segments, rows(&[row(A, 1)]).into());
        assert!(test.wait(60 * MINUTE, |_| sent()).is_empty());
        assert_eq!(test.held(), [1]);
        test.restart();
    }
    let file = test.file();
    assert_eq!(file["entries"].as_array().unwrap().len(), 2);
    assert_eq!(file["entries"][0]["body"]["notes"], "hello");
}

#[test]
fn a_file_that_cannot_be_read_is_kept_beside_the_new_one() {
    let odd = json!({ "version": 1, "entries": [
        { "id": "x" },
        { "id": format!("{A}:notes"), "sessionId": A, "kind": "notes", "body": {}, "attempts": "many", "parked": 4 },
    ]});
    for (text, kept) in [
        ("{\"version\":1,\"entr".to_owned(), 0),
        ("[]".into(), 0),
        (odd.to_string(), 1),
    ] {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("outbox.json"), &text).unwrap();
        let test = Test::on(dir);
        assert_eq!(test.shelf.status().pending, kept);
        let events = test.events.lock().unwrap().clone();
        let Event::Damaged(aside) = &events[0] else {
            panic!("{events:?}")
        };
        test.queue(B, Kind::Notes, json!({}));
        assert_eq!(&fs::read_to_string(aside).unwrap(), &text);
    }
}

#[cfg(unix)]
#[test]
fn a_write_that_did_not_reach_the_disk_is_said_to_have_failed() {
    use std::os::unix::fs::PermissionsExt;
    let test = Test::new();
    test.queue(A, Kind::Notes, json!({ "notes": "kept" }));
    let mode = fs::metadata(test.dir.path().join("outbox.json"))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
    // A folder where the temporary file goes, because these tests may run as root, whom no permission stops.
    let blocker = test.dir.path().join("outbox.json.tauri.tmp");
    fs::create_dir(&blocker).unwrap();
    let body = object(json!({ "notes": "lost" }));
    assert!(test
        .shelf
        .queue(A, Kind::Notes, body, None, Some(&ana()), 1)
        .is_err());
    // What a person was told failed must not be sent as though it had not.
    let seen = RefCell::new(vec![]);
    test.pass(|e| {
        seen.borrow_mut().push(e.body["notes"].clone());
        offline()
    });
    assert_eq!(seen.take(), ["kept"]);
    let events = test.events.lock().unwrap().clone();
    assert!(events.iter().any(|e| matches!(e, Event::NotSaved(_))));
    // And a queue that is there and cannot be opened is not started over.
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join("outbox.json")).unwrap();
    assert!(Shelf::open(dir.path(), |_| ()).is_err());
}

#[test]
fn deleting_a_meeting_is_the_only_thing_that_discards_it() {
    let test = Test::new();
    whole_meeting(&test, A);
    whole_meeting(&test, B);
    test.pass(|e| {
        if e.session_id == A {
            test.shelf.forget(A).unwrap();
        }
        offline()
    });
    assert!(!test.shelf.session(A).pending);
    assert!(test.shelf.session(B).pending);
}

#[test]
fn meetings_left_in_the_old_apps_folder_are_brought_in_once() {
    let old = Test::new();
    whole_meeting(&old, A);
    old.queue(B, Kind::Notes, json!({ "notes": "older" }));
    let test = Test::new();
    test.queue(A, Kind::Segments, json!({ "segments": [row(A, 2)] }));
    test.queue(B, Kind::Notes, json!({ "notes": "newer" }));
    test.shelf.adopt(old.dir.path()).unwrap();
    test.shelf.adopt(old.dir.path()).unwrap();
    // Its own folder is not another one.
    test.shelf.adopt(test.dir.path()).unwrap();
    test.shelf.adopt(&test.dir.path().join("nowhere")).unwrap();
    let words = RefCell::new(vec![]);
    let log = test.pass(|e| {
        words.borrow_mut().push(e.body.clone());
        sent()
    });
    assert_eq!(log.len(), 5);
    let words = Value::from(
        words
            .take()
            .into_iter()
            .map(Value::from)
            .collect::<Vec<_>>(),
    );
    assert!(words.to_string().contains("newer") && !words.to_string().contains("older"));
    let both = json!([row(A, 1), row(A, 2)]);
    assert!(words
        .as_array()
        .unwrap()
        .iter()
        .any(|body| body["segments"] == both));
    let left: Vec<_> = fs::read_dir(old.dir.path()).unwrap().flatten().collect();
    assert_eq!(left.len(), 1);
    assert!(left[0].file_name().to_string_lossy().contains(".moved-"));
}

#[test]
fn a_meeting_goes_out_only_on_its_owners_connection() {
    let mut test = Test::new();
    whole_meeting(&test, A);
    test.connect(person("ben-1", Some("ben")));
    whole_meeting(&test, B);
    // Somebody else adding to a meeting does not make it theirs.
    test.queue(A, Kind::Notes, json!({ "notes": "more" }));
    let log = test.wait(60 * MINUTE, |_| sent());
    assert_eq!(log.len(), 4);
    assert!(log.iter().all(|id| id.starts_with(B)), "{log:?}");
    assert_eq!(test.held(), [1]);
    assert_eq!(test.shelf.status().pending, 4);
    test.restart();
    assert!(test.wait(60 * MINUTE, |_| sent()).is_empty());

    // The same person on a new connection.
    test.connect(person("ana-2", Some("ana")));
    assert_eq!(test.pass(|_| sent()).len(), 4);
    assert_eq!(test.file()["entries"], json!([]));
}

#[test]
fn an_account_learned_late_still_brings_the_meeting_back_to_its_owner() {
    let mut test = Test::new();
    test.connect(person("ana-1", None));
    whole_meeting(&test, A);
    test.pass(|_| offline());
    // The gateway names the account the next time a token is renewed.
    test.connect(ana());
    test.pass(|_| offline());
    test.restart();
    test.connect(person("ben-1", Some("ben")));
    assert!(test.wait(MINUTE, |_| sent()).is_empty());
    test.connect(person("ana-2", Some("ana")));
    assert_eq!(test.wait(MINUTE, |_| sent()).len(), 4);
}

#[test]
fn a_connection_that_changes_in_the_middle_of_a_pass_ends_that_meetings_turn() {
    let test = Test::new();
    whole_meeting(&test, A);
    let log = test.pass(|_| {
        test.connect(person("ben-1", Some("ben")));
        sent()
    });
    assert_eq!(log, [format!("{A}:session")]);
    assert_eq!(test.shelf.status().pending, 3);
}

#[test]
fn a_stuck_finalize_is_given_up_on_only_by_its_owner_and_stays_theirs() {
    let test = Test::new();
    test.queue(A, Kind::Finalize, json!({}));
    let answer = |_: &Entry| refused("meeting_invalid", true);
    test.wait(12 * MINUTE, answer);
    let before = test.file();
    test.connect(person("ben-1", Some("ben")));
    assert!(test.wait(60 * MINUTE, answer).is_empty());
    assert_eq!(test.file(), before);
    test.connect(ana());
    test.wait(MINUTE, |_| offline());
    let after = test.file();
    assert_eq!(after["entries"][0]["kind"], "session");
    assert_eq!(after["entries"][0]["owner"], before["entries"][0]["owner"]);
}

#[test]
fn an_owner_that_cannot_be_read_holds_the_meeting_and_keeps_it() {
    let test = Test::new();
    test.queue(A, Kind::Notes, json!({ "notes": "kept" }));
    let path = test.dir.path().join("outbox.json");
    let mut file = test.file();
    file["entries"][0]["owner"] = json!({ "connection": 4 });
    fs::write(&path, file.to_string()).unwrap();
    let test = Test::on(test.dir);
    assert!(test.pass(|_| sent()).is_empty());
    assert_eq!(test.shelf.status().pending, 1);
}

#[test]
fn a_meeting_keeps_its_owner_after_everything_has_gone() {
    let mut test = Test::new();
    // Whoever it is, before the gateway has named the account.
    test.connect(person("ana-1", None));
    whole_meeting(&test, A);
    assert_eq!(test.pass(|_| sent()).len(), 4);
    test.connect(ana());
    test.pass(|_| sent());
    assert_eq!(test.file()["entries"], json!([]));
    test.restart();
    test.connect(person("ben-1", Some("ben")));
    test.queue(A, Kind::Notes, json!({ "notes": "more" }));
    test.queue(B, Kind::Notes, json!({ "notes": "his own" }));
    assert_eq!(test.wait(MINUTE, |_| sent()), [format!("{B}:notes")]);
    test.connect(person("ana-2", Some("ana")));
    assert_eq!(test.pass(|_| sent()), [format!("{A}:notes")]);

    // Deleting it takes what is waiting and not whose it was.
    test.shelf.forget(A).unwrap();
    test.connect(person("ben-1", Some("ben")));
    test.queue(A, Kind::Finalize, json!({}));
    assert!(test.pass(|_| sent()).is_empty());
}

#[test]
fn whose_a_recording_is_can_be_said_before_it_has_written_anything() {
    let mut test = Test::new();
    let ben = person("ben-1", Some("ben"));
    test.shelf.belongs(A, Some(&ana())).unwrap();
    test.shelf.belongs(A, Some(&ben)).unwrap();
    // Nobody was connected.
    test.shelf.belongs(B, None).unwrap();
    test.restart();
    test.connect(ben);
    whole_meeting(&test, A);
    whole_meeting(&test, B);
    assert!(test.pass(|_| sent()).is_empty());
    test.connect(ana());
    let log = test.pass(|_| sent());
    assert_eq!(log.len(), 4);
    assert!(log.iter().all(|id| id.starts_with(A)));
}

#[test]
fn owners_come_with_the_queue_from_the_old_apps_folder() {
    let old = Test::new();
    whole_meeting(&old, A);
    old.pass(|_| sent());
    let test = Test::new();
    test.shelf.adopt(old.dir.path()).unwrap();
    test.connect(person("ben-1", Some("ben")));
    test.queue(A, Kind::Notes, json!({ "notes": "more" }));
    assert!(test.pass(|_| sent()).is_empty());
}

#[test]
fn owners_that_cannot_be_read_do_not_cost_a_meeting() {
    let test = Test::new();
    test.queue(A, Kind::Notes, json!({ "notes": "kept" }));
    let path = test.dir.path().join("outbox.json");
    let mut file = test.file();
    file["owners"] = json!("damaged");
    fs::write(&path, file.to_string()).unwrap();
    let test = Test::on(test.dir);
    assert!(matches!(
        test.events.lock().unwrap()[..],
        [Event::Damaged(_)]
    ));
    assert_eq!(test.pass(|_| sent()), [format!("{A}:notes")]);
}
