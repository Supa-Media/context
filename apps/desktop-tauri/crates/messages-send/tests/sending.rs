//! Sending, against a made-up Messages. Nothing here can reach a real person:
//! the double below is the only thing asked to send.
#![cfg(unix)] // Messages is only on a Mac, and Linux stands in for one.

use context_messages_send::*;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const ADA: &str = "+15550100100";

/// What Messages does with a text it is given.
#[derive(Clone, Copy, PartialEq)]
enum Fate {
    Delivers,
    SendsOnly,
    /// Accepts it, and writes a failed row: what a number not on iMessage does.
    Fails,
    /// Accepts it, and writes no row that matches.
    Loses,
    Refuses(ScriptError),
    /// Sends it, and then answers with an error.
    SendsThenErrs,
    /// Never answers.
    Hangs,
}

struct World {
    fate: Fate,
    given: Vec<(String, String, Service)>,
    rows: Vec<(String, String, SentRow)>,
    readable: bool,
    service: Option<&'static str>,
}

#[derive(Clone)]
struct Mac(Arc<Mutex<World>>);

impl Mac {
    fn new(fate: Fate) -> Self {
        Self(Arc::new(Mutex::new(World {
            fate,
            given: vec![],
            rows: vec![],
            readable: true,
            service: Some("iMessage"),
        })))
    }
    fn given(&self) -> usize {
        self.0.lock().unwrap().given.len()
    }
}

impl Texts for Mac {
    fn readable(&self) -> bool {
        self.0.lock().unwrap().readable
    }
    fn newest_row(&self) -> Option<i64> {
        Some(self.0.lock().unwrap().rows.len() as i64)
    }
    fn sent(&self, after: i64, address: &str, text: &str) -> Option<SentRow> {
        let world = self.0.lock().unwrap();
        world.rows[after as usize..]
            .iter()
            .find(|(to, words, _)| to == address && words == text)
            .map(|(_, _, row)| row.clone())
    }
    fn person(&self, address: &str) -> Person {
        Person {
            name: (address == ADA).then(|| "Ada Okafor".into()),
            service: self.0.lock().unwrap().service.map(Into::into),
        }
    }
}

impl Messages for Mac {
    async fn send(&self, to: &str, text: &str, service: Service) -> Result<(), ScriptError> {
        let fate = {
            let mut world = self.0.lock().unwrap();
            let fate = world.fate;
            if !matches!(fate, Fate::Refuses(_)) {
                world.given.push((to.into(), text.into(), service));
            }
            let row = |sent, delivered, failed| SentRow {
                sent,
                delivered,
                failed,
            };
            let wrote = match fate {
                Fate::Delivers | Fate::SendsThenErrs => Some(row(true, true, false)),
                Fate::SendsOnly => Some(row(true, false, false)),
                Fate::Fails => Some(row(false, false, true)),
                _ => None,
            };
            world
                .rows
                .extend(wrote.map(|row| (to.into(), text.into(), row)));
            fate
        };
        match fate {
            Fate::Refuses(error) => Err(error),
            Fate::SendsThenErrs => Err(ScriptError::Unknown),
            Fate::Hangs => std::future::pending().await,
            _ => Ok(()),
        }
    }
    async fn probe(&self) -> Result<(), ScriptError> {
        match self.0.lock().unwrap().fate {
            Fate::Refuses(error) => Err(error),
            _ => Ok(()),
        }
    }
}

fn app(folder: &Path, mac: &Mac) -> MessagesSend<Mac, Mac> {
    let quick = Timing {
        look: Duration::from_millis(2),
        sent: Duration::from_millis(40),
        delivered: Duration::from_millis(20),
    };
    MessagesSend::new(folder, mac.clone(), mac.clone(), quick)
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

fn ask(id: &str) -> Value {
    json!({ "id": id, "to": ADA, "text": "Running late, start without me", "until": now() + 60_000 })
}

/// An app with sending turned on, whose Messages then does `fate`.
async fn on(folder: &Path, fate: Fate) -> (MessagesSend<Mac, Mac>, Mac) {
    let mac = Mac::new(Fate::Delivers);
    let app = app(folder, &mac);
    app.set_enabled(true).await.unwrap();
    mac.0.lock().unwrap().fate = fate;
    (app, mac)
}

#[tokio::test]
async fn off_until_turned_on_and_off_when_its_file_is_broken() {
    let folder = tempfile::tempdir().unwrap();
    let mac = Mac::new(Fate::Delivers);
    assert_eq!(
        app(folder.path(), &mac).send(ask("request-1")).await,
        Err(Refused::Off)
    );
    app(folder.path(), &mac).set_enabled(true).await.unwrap();
    assert!(app(folder.path(), &mac).state().enabled);
    std::fs::write(folder.path().join("messages-send.json"), "{\"enabled\":tr").unwrap();
    assert_eq!(
        app(folder.path(), &mac).send(ask("request-1")).await,
        Err(Refused::Off)
    );
    assert_eq!(mac.given(), 0);
}

#[tokio::test]
async fn stays_off_when_macos_says_no() {
    let folder = tempfile::tempdir().unwrap();
    let app = app(
        folder.path(),
        &Mac::new(Fate::Refuses(ScriptError::NotAllowed)),
    );
    assert_eq!(app.set_enabled(true).await, Err(Refused::NeedsAutomation));
    let state = app.state();
    assert_eq!(
        (state.enabled, state.automation),
        (false, Automation::Denied)
    );
}

#[tokio::test]
async fn says_what_became_of_it() {
    for (fate, answer) in [
        (Fate::Delivers, Ok(Answer::Delivered)),
        (Fate::SendsOnly, Ok(Answer::Sent)),
        (Fate::Fails, Err(Refused::NotDelivered)),
        (Fate::Loses, Ok(Answer::Unconfirmed)),
        (Fate::SendsThenErrs, Ok(Answer::Delivered)),
        (Fate::Refuses(ScriptError::Unknown), Ok(Answer::Unconfirmed)),
        (
            Fate::Refuses(ScriptError::NotAllowed),
            Err(Refused::NeedsAutomation),
        ),
        (
            Fate::Refuses(ScriptError::NoAccount),
            Err(Refused::NoAccount),
        ),
    ] {
        let folder = tempfile::tempdir().unwrap();
        let (app, _) = on(folder.path(), fate).await;
        assert_eq!(app.send(ask("request-1")).await, answer);
    }
}

#[tokio::test]
async fn one_id_is_sent_once_whatever_happened_to_it() {
    for fate in [
        Fate::Delivers,
        Fate::SendsOnly,
        Fate::Fails,
        Fate::Loses,
        Fate::SendsThenErrs,
    ] {
        let folder = tempfile::tempdir().unwrap();
        let (first, mac) = on(folder.path(), fate).await;
        let (a, b) = tokio::join!(first.send(ask("request-1")), first.send(ask("request-1")));
        assert_eq!(a, b);
        // And by the next launch.
        assert_eq!(app(folder.path(), &mac).send(ask("request-1")).await, a);
        assert_eq!(mac.given(), 1);
    }
}

#[tokio::test]
async fn a_crash_while_sending_never_sends_twice() {
    let folder = tempfile::tempdir().unwrap();
    let (first, mac) = on(folder.path(), Fate::Hangs).await;
    let hung = tokio::spawn(async move { first.send(ask("request-1")).await });
    while mac.given() == 0 {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    hung.abort();
    mac.0.lock().unwrap().fate = Fate::Delivers;
    let relaunched = app(folder.path(), &mac);
    assert_eq!(
        relaunched.send(ask("request-1")).await,
        Ok(Answer::Unconfirmed)
    );
    assert_eq!(mac.given(), 1);
}

#[tokio::test]
async fn sends_nothing_it_could_not_record() {
    let folder = tempfile::tempdir().unwrap();
    let data = folder.path().join("data");
    let (app, mac) = on(&data, Fate::Delivers).await;
    std::fs::remove_dir_all(&data).unwrap();
    std::fs::write(&data, "not a folder").unwrap();
    assert_eq!(app.send(ask("request-1")).await, Err(Refused::Unavailable));
    assert_eq!(mac.given(), 0);
}

#[tokio::test]
async fn sends_nothing_late_or_unreadable() {
    let folder = tempfile::tempdir().unwrap();
    let (app, mac) = on(folder.path(), Fate::Delivers).await;
    let mut late = ask("request-1");
    late["until"] = json!(now() - 1);
    assert_eq!(app.send(late).await, Err(Refused::Expired));
    mac.0.lock().unwrap().readable = false;
    assert_eq!(
        app.send(ask("request-2")).await,
        Err(Refused::NeedsFullDiskAccess)
    );
    assert_eq!(mac.given(), 0);
}

#[tokio::test]
async fn stops_at_the_hours_limit() {
    let folder = tempfile::tempdir().unwrap();
    let (app, mac) = on(folder.path(), Fate::Delivers).await;
    for n in 0..20 {
        assert_eq!(
            app.send(ask(&format!("request-{n}"))).await,
            Ok(Answer::Delivered)
        );
    }
    assert_eq!(app.send(ask("request-20")).await, Err(Refused::Limit));
    assert_eq!(app.check(json!({ "to": ADA })).await, Err(Refused::Limit));
    assert_eq!(mac.given(), 20);
}

#[tokio::test]
async fn names_the_person_and_keeps_to_their_service() {
    let folder = tempfile::tempdir().unwrap();
    let (app, mac) = on(folder.path(), Fate::Delivers).await;
    let checked = app.check(json!({ "to": ADA })).await.unwrap();
    assert_eq!(
        serde_json::to_value(checked).unwrap(),
        json!({ "name": "Ada Okafor", "service": "iMessage" })
    );
    mac.0.lock().unwrap().service = Some("SMS");
    app.send(ask("request-1")).await.unwrap();
    assert_eq!(mac.0.lock().unwrap().given[0].2, Service::Sms);
    // An email address has no SMS to fall to, and a stranger starts as iMessage.
    let email = app.check(json!({ "to": "ada@example.com" })).await.unwrap();
    assert_eq!((email.name, email.service), (None, Service::IMessage));
    assert_eq!(
        app.check(json!({ "to": "Ada" })).await,
        Err(Refused::Invalid)
    );
}

#[tokio::test]
async fn keeps_no_address_and_no_words() {
    let folder = tempfile::tempdir().unwrap();
    let (app, _) = on(folder.path(), Fate::Delivers).await;
    app.send(ask("request-1")).await.unwrap();
    let kept = std::fs::read_to_string(folder.path().join("messages-send.json")).unwrap();
    assert!(kept.contains("request-1"));
    assert!(!kept.contains("5550100100") && !kept.contains("late"));
}

#[tokio::test]
async fn asks_macos_again_before_the_person_once_it_has_said_no() {
    let folder = tempfile::tempdir().unwrap();
    let (app, mac) = on(folder.path(), Fate::Refuses(ScriptError::NotAllowed)).await;
    assert_eq!(
        app.send(ask("request-1")).await,
        Err(Refused::NeedsAutomation)
    );
    assert_eq!(
        app.check(json!({ "to": ADA })).await,
        Err(Refused::NeedsAutomation)
    );
    assert!(app.state().enabled, "their switch is not touched");

    mac.0.lock().unwrap().fate = Fate::Delivers;
    assert!(app.check(json!({ "to": ADA })).await.is_ok());
    assert_eq!(app.state().automation, Automation::Granted);
}
