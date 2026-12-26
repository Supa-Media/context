//! A meeting belongs to whoever recorded it, and goes out on their connection.
//!
//! Over the real outbox, so what is checked is everything that would have left
//! the computer: the audio, the words, the row and the ending.

mod support;

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use context_connection::Owner;
use context_meetings::consent::MeetingSettings;
use context_meetings::gateway::{Gateway, MeetingQueue, QueueStatus, Standing, WriteKind};
use context_meetings::protocol::{iso, new_meeting_id, now_ms, Channel};
use context_meetings::service::Host;
use context_meetings::Service;
use context_outbox::{Entry, Grant, Kind, Outcome, Shelf};
use serde_json::{json, Value};
use support::bench::BOTH;
use support::{eventually, files, person, World};

/// The app's own queue, sent by hand.
struct Queue(Shelf);

impl MeetingQueue for Queue {
    fn queue(
        &self,
        id: &str,
        kind: WriteKind,
        body: Value,
        context: Option<&str>,
        owner: Option<&Owner>,
    ) -> Result<(), String> {
        let kind = match kind {
            WriteKind::Session => Kind::Session,
            WriteKind::Segments => Kind::Segments,
            WriteKind::Notes => Kind::Notes,
            WriteKind::Finalize => Kind::Finalize,
        };
        let Value::Object(body) = body else {
            return Err("not an object".into());
        };
        let queued = self.0.queue(id, kind, body, context, owner, 0);
        queued.map_err(|error| error.to_string())
    }
    fn belongs(&self, id: &str, owner: Option<&Owner>) -> Result<(), String> {
        let kept = self.0.belongs(id, owner);
        kept.map_err(|error| error.to_string())
    }
    fn would_know(&self, started_at_ms: i64) -> bool {
        self.0.would_know(started_at_ms)
    }
    fn request_drain(&self) {}
    fn drain(&self) {}
    fn standing(&self, id: &str) -> Standing {
        Standing {
            waiting: self.0.session(id).pending.into(),
            ..Standing::default()
        }
    }
    fn status(&self) -> QueueStatus {
        QueueStatus::default()
    }
}

/// Ana's first token, in every test where somebody else connects after her.
const ON_ITS_WAY: &str = "ana-1";

/// One run of the app over a folder.
struct Run {
    world: World,
    queue: Arc<Queue>,
    service: Arc<Service>,
}

fn run(folder: &Path, world: World) -> Run {
    let settings = || MeetingSettings {
        capture_enabled: true,
        transcription: "cloud".into(),
        ..MeetingSettings::default()
    };
    let host = Host {
        settings: Arc::new(settings),
        collectors: None,
        audio: (true, true),
    };
    let queue = Arc::new(Queue(Shelf::open(folder, |_| ()).unwrap()));
    let mut deps = world.deps(folder);
    deps.queue = queue.clone();
    let service = Service::new(host, deps);
    service.launch();
    Run {
        world,
        queue,
        service,
    }
}

/// Connected as somebody, with the network up.
fn online(owner: Owner, token: &str) -> World {
    let world = World::new();
    world.gateway.becomes(owner, token);
    world
}

impl Run {
    /// What the queue sends now, as (token, meeting, kind).
    fn send(&self) -> Vec<(String, String, Kind)> {
        let sent = Mutex::new(vec![]);
        let grant = || {
            let now = self.world.gateway.credential()?;
            Some(Grant {
                base_url: now.base_url,
                token: now.token,
                scope: Some(now.scope),
                owner: now.owner,
            })
        };
        let send = |grant: &Grant, entry: &Entry| {
            let mut sent = sent.lock().unwrap();
            sent.push((grant.token.clone(), entry.session_id.clone(), entry.kind));
            Outcome::Sent { note_path: None }
        };
        self.queue.0.pass(grant, send, || 1);
        sent.into_inner().unwrap()
    }

    fn ben_connects_and_the_network_is_back(&self) {
        self.world.gateway.becomes(person("ben", 1), "ben-1");
        // Time for Ana's tries to find no network.
        std::thread::sleep(Duration::from_millis(400));
        self.world.whisper.offline(false);
    }

    /// Turns enough for everything that would go to have gone. A request that
    /// was on its way when Ben connected has Ana's token and piece both.
    fn nothing_goes(&self) {
        for _ in 0..6 {
            self.service.launch();
            std::thread::sleep(Duration::from_millis(50));
            assert_eq!(self.send(), []);
        }
        let posts = self.world.whisper.posts.lock().unwrap();
        assert!(posts.iter().all(|post| post.token == ON_ITS_WAY));
    }

    fn record_offline(&self) -> String {
        self.world.whisper.offline(true);
        self.service.record_now(None).unwrap();
        let id = self.service.view().unwrap().id;
        let _room = self.world.machine.humming(&BOTH);
        self.world.machine.play(Channel::Mic, 40_500, 0.3);
        id
    }

    /// Everything of this meeting, on this token and no other.
    fn all_goes(&self, id: &str, token: &str) {
        let mut sent = vec![];
        eventually("the ending", || {
            sent.extend(self.send());
            sent.last()
                .is_some_and(|(.., kind)| *kind == Kind::Finalize)
        });
        assert!(sent.iter().all(|(on, of, _)| on == token && of == id));
        assert!(sent.iter().any(|(.., kind)| *kind == Kind::Segments));
        assert!(!self.queue.0.session(id).pending);
        let posts = self.world.whisper.posts.lock().unwrap();
        assert!(!posts.is_empty());
        for post in posts.iter() {
            assert!(post.token == token || post.token == ON_ITS_WAY);
            assert!(post.url.contains(id));
        }
    }
}

fn audio(folder: &Path) -> usize {
    let kept = files(folder);
    let is_audio = |path: &Path| path.extension().is_some_and(|kind| kind == "audio");
    kept.iter().filter(|(path, _)| is_audio(path)).count()
}

#[test]
fn a_meeting_waits_for_the_person_who_recorded_it() {
    let folder = tempfile::tempdir().unwrap();
    let first = run(folder.path(), online(person("ana", 1), "ana-1"));
    let id = first.record_offline();
    first.service.end_meeting().unwrap();
    assert!(audio(folder.path()) >= 2);

    // Somebody else connects while the app is open, and after it starts again.
    first.ben_connects_and_the_network_is_back();
    first.nothing_goes();
    let kept = audio(folder.path());
    assert!(kept >= 1);
    drop(first);
    let second = run(folder.path(), online(person("ben", 1), "ben-1"));
    second.nothing_goes();
    assert_eq!(audio(folder.path()), kept);

    // Their own meeting is not held up by it.
    second.service.record_now(None).unwrap();
    let own = second.service.view().unwrap().id;
    let room = second.world.machine.humming(&BOTH);
    second.world.machine.play(Channel::Mic, 20_500, 0.3);
    second.service.end_meeting().unwrap();
    drop(room);
    second.all_goes(&own, "ben-1");
    assert_eq!(audio(folder.path()), kept);
    drop(second);

    // Back, on a new connection.
    let third = run(folder.path(), online(person("ana", 2), "ana-2"));
    third.all_goes(&id, "ana-2");
    eventually("nothing left behind", || audio(folder.path()) == 0);
}

#[test]
fn a_recording_stays_its_owners_when_somebody_else_connects_during_it() {
    let folder = tempfile::tempdir().unwrap();
    let app = run(folder.path(), online(person("ana", 1), "ana-1"));
    let id = app.record_offline();
    // The row got out before, so nothing in the queue says whose it is.
    let row = ("ana-1".to_owned(), id.clone(), Kind::Session);
    assert_eq!(app.send(), [row]);
    app.ben_connects_and_the_network_is_back();
    let room = app.world.machine.humming(&BOTH);
    app.world.machine.play(Channel::Mic, 20_500, 0.3);
    app.service.end_meeting().unwrap();
    drop(room);
    app.nothing_goes();
    app.world.gateway.becomes(person("ana", 2), "ana-2");
    app.service.launch();
    app.all_goes(&id, "ana-2");
}

#[test]
fn a_meeting_a_crash_left_open_is_still_its_owners() {
    let folder = tempfile::tempdir().unwrap();
    let app = run(folder.path(), online(person("ana", 1), "ana-1"));
    let id = app.record_offline();
    eventually("the kept audio", || audio(folder.path()) >= 2);
    let left = tempfile::tempdir().unwrap();
    for (path, bytes) in files(folder.path()) {
        let place = left.path().join(path.strip_prefix(folder.path()).unwrap());
        std::fs::create_dir_all(place.parent().unwrap()).unwrap();
        std::fs::write(place, bytes).unwrap();
    }
    let next = run(left.path(), online(person("ben", 1), "ben-1"));
    assert!(!left.path().join("open-meeting.json").exists(), "recovered");
    next.nothing_goes();
    drop(next);
    let last = run(left.path(), online(person("ana", 2), "ana-2"));
    last.all_goes(&id, "ana-2");
}

#[test]
fn what_the_page_writes_later_is_still_the_owners() {
    let folder = tempfile::tempdir().unwrap();
    let app = run(folder.path(), online(person("ana", 1), "ana-1"));
    let id = new_meeting_id();
    let write = |kind, body| {
        let written = app.service.write_from_console(&id, kind, body, None);
        written.unwrap()
    };
    app.world.whisper.offline(true);
    app.service.start_from_console(&id, true, false).unwrap();
    write(WriteKind::Session, json!({ "id": id }));
    assert_eq!(app.send().len(), 1);
    let room = app.world.machine.humming(&BOTH);
    app.world.machine.play(Channel::Mic, 20_500, 0.3);
    app.service.stop_from_console();
    drop(room);
    app.ben_connects_and_the_network_is_back();
    write(WriteKind::Notes, json!({ "notes": "typed" }));
    write(WriteKind::Finalize, json!({}));
    app.nothing_goes();
    app.world.gateway.becomes(person("ana", 1), "ana-1");
    app.service.launch();
    app.all_goes(&id, "ana-1");
}

#[test]
fn a_meeting_with_no_owner_written_down_is_kept_and_not_sent() {
    let folder = tempfile::tempdir().unwrap();
    let app = run(folder.path(), online(person("ana", 1), "ana-1"));
    app.record_offline();
    app.service.end_meeting().unwrap();
    drop(app);
    // As an app that did not write it down would have left it.
    let mut stripped = 0;
    for (path, bytes) in files(folder.path()) {
        if path.extension().is_none_or(|kind| kind != "json") {
            continue;
        }
        let mut value: Value = serde_json::from_slice(&bytes).unwrap();
        stripped += usize::from(value.as_object_mut().unwrap().remove("owner").is_some());
        value.as_object_mut().unwrap().remove("owners");
        if let Some(entries) = value["entries"].as_array_mut() {
            for entry in entries {
                stripped += usize::from(entry.as_object_mut().unwrap().remove("owner").is_some());
            }
        }
        std::fs::write(path, value.to_string()).unwrap();
    }
    assert_eq!(stripped, 2, "the audio's and the row's");
    let kept = audio(folder.path());
    for who in ["ana", "ben"] {
        let next = run(folder.path(), online(person(who, 1), who));
        next.nothing_goes();
        assert_eq!(audio(folder.path()), kept);
        assert_eq!(next.queue.0.status().pending, 1);
    }
}

/// The page types more and asks for the note, as it does when it starts again.
fn the_page_writes_the_rest(app: &Run, id: &str) {
    for (kind, body) in [
        (WriteKind::Notes, json!({ "notes": "typed" })),
        (WriteKind::Finalize, json!({})),
    ] {
        let written = app.service.write_from_console(id, kind, body, None);
        assert!(written.unwrap().queued);
    }
}

fn the_rest_goes(app: &Run, id: &str) {
    let rest = [Kind::Notes, Kind::Finalize];
    let rest = rest.map(|kind| ("ana-2".to_owned(), id.to_owned(), kind));
    assert_eq!(app.send(), rest);
}

#[test]
fn a_meeting_that_has_all_gone_is_still_its_owners_after_a_restart() {
    for recorded in [true, false] {
        let folder = tempfile::tempdir().unwrap();
        let id = new_meeting_id();
        let first = run(folder.path(), online(person("ana", 1), "ana-1"));
        if recorded {
            first.service.start_from_console(&id, true, false).unwrap();
            first.service.stop_from_console();
        }
        let row = json!({ "id": id, "startedAt": iso(now_ms()) });
        let written = first
            .service
            .write_from_console(&id, WriteKind::Session, row, None);
        written.unwrap();
        assert_eq!(first.send().len(), 1);
        assert_eq!(first.queue.0.status().pending, 0, "all of it has gone");
        drop(first);

        let second = run(folder.path(), online(person("ben", 1), "ben-1"));
        the_page_writes_the_rest(&second, &id);
        second.nothing_goes();
        drop(second);
        let third = run(folder.path(), online(person("ana", 2), "ana-2"));
        the_rest_goes(&third, &id);
    }
}

#[test]
fn a_recording_the_page_wrote_nothing_of_yet_is_its_owners_after_a_restart() {
    let folder = tempfile::tempdir().unwrap();
    let id = new_meeting_id();
    let first = run(folder.path(), online(person("ana", 1), "ana-1"));
    first.service.start_from_console(&id, true, false).unwrap();
    first.service.stop_from_console();
    drop(first);
    let second = run(folder.path(), online(person("ben", 1), "ben-1"));
    let row = json!({ "id": id, "startedAt": iso(now_ms()) });
    let written = second
        .service
        .write_from_console(&id, WriteKind::Session, row, None);
    assert!(written.unwrap().queued);
    second.nothing_goes();
}

#[test]
fn the_rest_of_a_meeting_from_before_owners_were_kept_is_kept_and_not_sent() {
    let before = iso(now_ms() - 1_000);
    // The page sends the row again when a meeting ends, and may not say when it began.
    let rows = [
        None,
        Some(json!({ "startedAt": before, "state": "finalizing" })),
        Some(json!({ "state": "finalizing" })),
        Some(json!({ "startedAt": "yesterday" })),
    ];
    for row in rows {
        let folder = tempfile::tempdir().unwrap();
        let id = new_meeting_id();
        let waiting = if row.is_some() { 3 } else { 2 };
        // The first run after the update, and a later one.
        let first = run(folder.path(), online(person("ben", 1), "ben-1"));
        first.service.end_meeting();
        first.queue.0.belongs("another", None).unwrap();
        drop(first);
        let app = run(folder.path(), online(person("ben", 1), "ben-1"));
        if let Some(row) = row {
            let written = app
                .service
                .write_from_console(&id, WriteKind::Session, row, None);
            assert!(written.unwrap().queued);
        }
        the_page_writes_the_rest(&app, &id);
        app.nothing_goes();
        let kinds = ["session", "notes", "finalize"];
        let file = std::fs::read_to_string(folder.path().join("outbox.json")).unwrap();
        let kept = kinds
            .iter()
            .filter(|kind| file.contains(&format!("{id}:{kind}")));
        assert_eq!(kept.count(), waiting);
    }
}

#[test]
fn a_typed_meeting_goes_on_the_connection_it_began_on() {
    let folder = tempfile::tempdir().unwrap();
    let app = run(folder.path(), online(person("ana", 2), "ana-2"));
    let id = new_meeting_id();
    let row = json!({ "id": id, "startedAt": iso(now_ms()) });
    let written = app
        .service
        .write_from_console(&id, WriteKind::Session, row, None);
    written.unwrap();
    assert_eq!(app.send().len(), 1);
    the_page_writes_the_rest(&app, &id);
    the_rest_goes(&app, &id);
}
