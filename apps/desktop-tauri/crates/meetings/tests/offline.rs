//! A meeting whose audio could not be sent when it was spoken.

mod support;

use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use context_meetings::consent::MeetingSettings;
use context_meetings::gateway::{Standing, WriteKind};
use context_meetings::protocol::{new_meeting_id, parse_iso, Channel};
use context_meetings::service::Host;
use context_meetings::{notices, Service};
use serde_json::{json, Value};
use support::bench::{bench, Bench, BOTH};
use support::{eventually, files, World};

/// Three pieces from the microphone, each cut at 10 seconds.
fn speak(world: &World) {
    for _ in 0..3 {
        world.machine.play(Channel::Mic, 10_000, 0.3);
    }
}

fn waiting(folder: &Path) -> usize {
    let ends = |end: &str| {
        let all = files(folder);
        all.iter()
            .filter(|(path, _)| path.to_string_lossy().ends_with(end))
            .count()
    };
    ends(".audio")
}

fn set_aside(folder: &Path) -> usize {
    files(folder)
        .iter()
        .filter(|(path, _)| path.to_string_lossy().ends_with(".refused"))
        .count()
}

fn words(world: &World) -> Vec<String> {
    let mut words: Vec<_> = world
        .outbox
        .of(WriteKind::Segments)
        .iter()
        .flat_map(|write| write["segments"].as_array().unwrap().clone())
        .map(|segment| segment["id"].as_str().unwrap().to_owned())
        .collect();
    words.sort();
    words.dedup();
    words
}

fn order(world: &World) -> Vec<WriteKind> {
    let writes = world.outbox.writes.lock().unwrap();
    writes.iter().map(|(_, kind, _)| *kind).collect()
}

/// The next run of the app over the same folder.
fn next_run(world: &World, folder: &Path) -> Arc<Service> {
    let host = Host {
        settings: Arc::new(MeetingSettings::default),
        collectors: None,
        audio: (true, true),
    };
    let service = Service::new(host, world.deps(folder));
    service.launch();
    service
}

#[test]
fn words_spoken_offline_reach_the_note_once_the_network_is_back() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let id = service.view().unwrap().id;
    let _room = world.machine.humming(&BOTH);
    world.whisper.offline(true);
    speak(&world);
    eventually("the kept audio", || waiting(folder.path()) >= 3);
    eventually("the notice", || {
        service.view().unwrap().notice == Some(notices::AUDIO_KEPT)
    });
    assert!(service.recording());
    let sealed = files(folder.path());
    assert!(!sealed.iter().any(
        |(_, bytes)| bytes.starts_with(b"RIFF") || bytes.windows(4).any(|four| four == b"WAVE")
    ));

    service.end_meeting().unwrap();
    std::thread::sleep(Duration::from_millis(150));
    assert!(
        world.outbox.of(WriteKind::Finalize).is_empty(),
        "the note would close without these words"
    );

    world.whisper.offline(false);
    eventually("the finalize", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    for index in 0..3 {
        assert!(words(&world).contains(&format!("{id}-mic-{index}-s000")));
    }
    assert_eq!(order(&world).last(), Some(&WriteKind::Finalize));
    assert_eq!(world.outbox.of(WriteKind::Finalize).len(), 1);
    eventually("nothing left behind", || {
        !files(folder.path())
            .iter()
            .any(|(path, _)| path.to_string_lossy().contains("mtg_"))
    });
}

#[test]
fn a_short_loss_catches_up_during_the_meeting_and_the_notice_goes() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    // Connected, with no token to hand: a renewal that did not get through.
    *world.gateway.1.lock().unwrap() = false;
    world.machine.play(Channel::Mic, 20_100, 0.3);
    eventually("the notice", || {
        service.view().unwrap().notice == Some(notices::AUDIO_KEPT)
    });
    *world.gateway.1.lock().unwrap() = true;
    eventually("the words, with nobody pressing anything", || {
        service.view().unwrap().segments >= 1
    });
    eventually("the notice to go", || {
        service.view().unwrap().notice.is_none()
    });
}

#[test]
fn a_slow_gateway_gets_three_pieces_at_once_and_the_rest_afterwards() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.whisper.hold(true);
    speak(&world);
    speak(&world);
    eventually("the notice", || {
        service.view().unwrap().notice == Some(notices::AUDIO_KEPT)
    });
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(world.whisper.count(), 3);
    world.whisper.hold(false);
    eventually("every word", || words(&world).len() >= 6);
}

#[test]
fn killed_before_first_rotation_recovers_microphone_and_call() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let id = service.view().unwrap().id;
    let _room = world.machine.humming(&BOTH);
    world.machine.play(Channel::Mic, 700, 0.3);
    world.machine.play(Channel::System, 700, 0.2);
    eventually("both open slices on disk", || {
        files(folder.path())
            .iter()
            .filter(|(p, _)| p.extension().is_some_and(|s| s == "tail"))
            .count()
            == 2
    });
    assert_eq!(waiting(folder.path()), 0);
    let snapshot = tempfile::tempdir().unwrap();
    copy(folder.path(), snapshot.path());
    let next = World::new();
    let _run = next_run(&next, snapshot.path());
    eventually("recover both before filing", || words(&next).len() == 2);
    assert_eq!(
        words(&next),
        vec![format!("{id}-mic-0-s000"), format!("{id}-system-0-s000")]
    );
    eventually("remove acknowledged audio", || {
        waiting(snapshot.path()) == 0
    });
}

#[test]
fn an_app_killed_offline_sends_the_audio_at_its_next_launch() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let id = service.view().unwrap().id;
    let room = world.machine.humming(&BOTH);
    world.whisper.offline(true);
    speak(&world);
    eventually("the kept audio", || waiting(folder.path()) >= 3);
    // No End: the process is simply gone. The folder is what it leaves.
    let left = tempfile::tempdir().unwrap();
    copy(folder.path(), left.path());
    drop(room);

    let next = World::new();
    next.whisper.offline(true);
    let run = next_run(&next, left.path());
    std::thread::sleep(Duration::from_millis(150));
    assert!(next.outbox.of(WriteKind::Finalize).is_empty());
    drop(run);

    // Still offline at that launch. The one after it is not.
    let last = World::new();
    let mut run = None;
    eventually("the lock to be free", || {
        run = Some(next_run(&last, left.path()));
        std::thread::sleep(Duration::from_millis(100));
        !words(&last).is_empty()
    });
    eventually("the finalize", || {
        !last.outbox.of(WriteKind::Finalize).is_empty()
    });
    assert!(words(&last).contains(&format!("{id}-mic-2-s000")));
    assert_eq!(order(&last).last(), Some(&WriteKind::Finalize));
}

fn copy(from: &Path, to: &Path) {
    for (path, bytes) in files(from) {
        let place = to.join(path.strip_prefix(from).unwrap());
        std::fs::create_dir_all(place.parent().unwrap()).unwrap();
        std::fs::write(place, bytes).unwrap();
    }
}

#[test]
fn the_pages_note_waits_too_and_its_late_words_go_to_its_workspace() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    let id = new_meeting_id();
    service.start_from_console(&id, true, false).unwrap();
    let team = Some("a-team");
    service
        .write_from_console(&id, WriteKind::Session, json!({}), team)
        .unwrap();
    let _room = world.machine.humming(&[Channel::Mic]);
    world.whisper.offline(true);
    speak(&world);
    eventually("the kept audio", || waiting(folder.path()) >= 3);
    let summary = service.stop_from_console();
    assert_eq!(summary.segments, 0);
    assert!(summary.audio_waiting >= 3, "or the page calls it empty");

    let finalize = json!({ "folder": "3-notes" });
    for _ in 0..2 {
        // The page asks again until it hears where the note is.
        let ack = service
            .write_from_console(&id, WriteKind::Finalize, finalize.clone(), team)
            .unwrap();
        assert!(ack.queued && ack.note_path.is_none() && ack.rejected.is_none());
        assert!(ack.audio_waiting >= 3, "or the page files the note itself");
    }
    assert!(world.outbox.of(WriteKind::Finalize).is_empty());

    world.whisper.offline(false);
    eventually("the finalize", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    assert_eq!(
        world.outbox.of(WriteKind::Finalize),
        std::slice::from_ref(&finalize)
    );
    assert!(words(&world).len() >= 3);
    assert_eq!(order(&world).last(), Some(&WriteKind::Finalize));
    let contexts = world.outbox.contexts.lock().unwrap().clone();
    assert!(contexts.iter().all(|context| context.as_deref() == team));
    for post in world.whisper.posts.lock().unwrap().iter() {
        assert!(post.url.contains("/@a-team/meetings/"), "{}", post.url);
    }
    // With nothing left to wait for, the page's next try goes through.
    let ack = service
        .write_from_console(&id, WriteKind::Finalize, finalize, team)
        .unwrap();
    assert_eq!(ack.audio_waiting, 0);
    assert_eq!(world.outbox.of(WriteKind::Finalize).len(), 2);
}

#[test]
fn words_that_could_not_be_written_down_keep_their_audio() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    *world.outbox.no_room.lock().unwrap() = vec![WriteKind::Segments];
    world.machine.play(Channel::Mic, 10_100, 0.3);
    eventually("the first try", || world.whisper.count() >= 1);
    std::thread::sleep(Duration::from_millis(50));
    assert_eq!(waiting(folder.path()), 1);
    world.outbox.no_room.lock().unwrap().clear();
    eventually("the words", || !words(&world).is_empty());
}

#[test]
fn one_bad_piece_does_not_hold_the_note_for_ever() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.whisper.answers(|body| {
        if body["chunkId"].as_str().unwrap().ends_with("-mic-1") {
            return (503, json!({ "error": "meeting_unavailable" }));
        }
        (200, json!({ "segments": [{ "text": "hello" }] }))
    });
    for _ in 0..3 {
        speak(&world);
        std::thread::sleep(Duration::from_millis(120));
    }
    service.end_meeting();
    // Nothing else is left to get through, so another meeting has to show that
    // the fault is the piece's.
    for _ in 0..4 {
        if !world.outbox.of(WriteKind::Finalize).is_empty() {
            break;
        }
        service.record_now(None).unwrap();
        speak(&world);
        std::thread::sleep(Duration::from_millis(150));
        service.end_meeting();
    }
    eventually("the note", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    eventually("the piece set aside", || set_aside(folder.path()) >= 1);
}

#[test]
fn an_outage_is_not_the_audios_fault() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world
        .whisper
        .answers(|_| (503, json!({ "error": "meeting_unavailable" })));
    speak(&world);
    service.end_meeting();
    eventually("many tries", || world.whisper.count() > 15);
    assert_eq!(set_aside(folder.path()), 0);
    assert!(waiting(folder.path()) >= 3);
    assert!(world.outbox.of(WriteKind::Finalize).is_empty());
}

#[test]
fn a_refused_piece_is_kept_and_lets_the_note_go() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world
        .whisper
        .answers(|_| (400, json!({ "error": "meeting_invalid" })));
    speak(&world);
    service.end_meeting();
    eventually("the note", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    assert!(set_aside(folder.path()) >= 3);
    let tries = world.whisper.count();
    std::thread::sleep(Duration::from_millis(150));
    assert_eq!(world.whisper.count(), tries, "it is not sent again");
}

#[test]
fn audio_goes_when_transcription_is_turned_off() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.whisper.offline(true);
    speak(&world);
    eventually("the kept audio", || waiting(folder.path()) >= 3);
    world
        .whisper
        .answers(|_| (403, json!({ "error": "meeting_forbidden" })));
    world.whisper.offline(false);
    eventually("the person is told", || {
        service.view().unwrap().notice == Some(notices::TRANSCRIPTION_REFUSED)
    });
    assert!(waiting(folder.path()) >= 3, "one no is not enough");
    eventually("the audio to go", || waiting(folder.path()) == 0);
    speak(&world);
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!((waiting(folder.path()), set_aside(folder.path())), (0, 0));
    let notice = service.view().unwrap().notice;
    assert_eq!(notice, Some(notices::TRANSCRIPTION_REFUSED));
    service.end_meeting();
    assert_eq!(world.outbox.of(WriteKind::Finalize).len(), 1);
}

#[test]
fn a_no_that_does_not_last_costs_nothing() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let id = service.view().unwrap().id;
    let _room = world.machine.humming(&BOTH);
    let no = |_: &Value| (403, json!({ "error": "meeting_forbidden" }));
    world.whisper.answers(no);
    speak(&world);
    // Twice the time a no has to last, and never that long without a break.
    for _ in 0..6 {
        std::thread::sleep(Duration::from_millis(500));
        let missed = || world.whisper.missed.load(Ordering::SeqCst);
        let before = missed();
        world.whisper.offline(true);
        eventually("a try with no network", || missed() > before);
        world.whisper.offline(false);
    }
    assert!(waiting(folder.path()) >= 3);
    // A sign-in page or a proxy, for as long as it likes.
    for status in [403, 501, 404] {
        world.whisper.answers(move |_| (status, json!({})));
        std::thread::sleep(Duration::from_millis(1_800));
        assert!(waiting(folder.path()) >= 3, "{status}");
    }
    world
        .whisper
        .answers(|_| (200, json!({ "segments": [{ "text": "hello" }] })));
    eventually("every word", || {
        (0..3).all(|index| words(&world).contains(&format!("{id}-mic-{index}-s000")))
    });
}

#[test]
fn a_meeting_whose_row_is_still_queued_is_not_given_up() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    *world.outbox.standing.lock().unwrap() = Standing {
        waiting: 1,
        ..Standing::default()
    };
    world
        .whisper
        .answers(|_| (404, json!({ "error": "meeting_forbidden" })));
    speak(&world);
    eventually("every piece on the disk", || waiting(folder.path()) >= 3);
    // Three times the grace it would get once its row had gone.
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(set_aside(folder.path()), 0);
    assert!(waiting(folder.path()) >= 3);
    world.whisper.answers(|body| {
        let at: &Value = &body["offsetMs"];
        (
            200,
            json!({ "segments": [{ "text": "hello", "startMs": at }] }),
        )
    });
    eventually("the words", || words(&world).len() >= 3);
}

#[test]
fn with_no_keychain_nothing_is_kept_and_the_person_is_told() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    *world.key.lock().unwrap() = None;
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.whisper.offline(true);
    world.machine.play(Channel::Mic, 20_100, 0.3);
    eventually("the notice", || {
        service.view().unwrap().notice == Some(notices::CHUNK_FAILED)
    });
    assert_eq!(waiting(folder.path()), 0);
    service.end_meeting();
    assert_eq!(world.outbox.of(WriteKind::Finalize).len(), 1);
}

#[test]
fn a_meeting_ends_when_it_was_ended_and_not_when_the_last_words_came_back() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.whisper.hold(true);
    world.machine.play(Channel::Mic, 20_100, 0.3);
    eventually("a piece in flight", || world.whisper.count() >= 1);
    let whisper = world.whisper.clone();
    let slow = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(600));
        whisper.hold(false);
    });
    let pressed = context_meetings::protocol::now_ms();
    let summary = service.stop_from_console();
    slow.join().unwrap();
    // Two full clips plus the microphone and system tails can exceed the
    // three concurrent uploads. The fourth must land before the ending.
    eventually("the deferred ending", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    assert_eq!(world.outbox.of(WriteKind::Finalize).len(), 1);
    assert_eq!(order(&world).last(), Some(&WriteKind::Finalize));
    let finalize = &world.outbox.of(WriteKind::Finalize)[0];
    let ended = parse_iso(finalize["endedAt"].as_str().unwrap()).unwrap();
    assert!((ended - pressed).abs() < 300, "{} ms late", ended - pressed);
    assert_eq!(summary.ended_at_ms, ended);
}

#[test]
fn page_clip_waits_for_its_workspace_and_a_durable_whole_write() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    let id = new_meeting_id();
    world
        .whisper
        .answers(|_| (200, json!({"segments":[{"text":"first"},{"text":"last"}]})));
    service.start_from_console(&id, true, false).unwrap();
    let _room = world.machine.humming(&[Channel::Mic]);
    world.machine.play(Channel::Mic, 10_100, 0.3);
    eventually("audio on disk", || waiting(folder.path()) == 1);
    *world.outbox.no_room.lock().unwrap() = vec![WriteKind::Segments];
    service
        .write_from_console(&id, WriteKind::Session, json!({}), Some("a-team"))
        .unwrap();
    eventually("transcribed", || world.whisper.count() > 0);
    assert!(world
        .whisper
        .posts
        .lock()
        .unwrap()
        .iter()
        .all(|p| p.url.contains("/@a-team/meetings/")));
    let kept = service.stop_from_console().audio_waiting;
    assert!(kept > 0);
    assert!(words(&world).is_empty());
    world.outbox.no_room.lock().unwrap().clear();
    eventually("whole clip saved", || {
        waiting(folder.path()) == 0 && words(&world).len() == 2 * kept
    });
    let writes = world.outbox.of(WriteKind::Segments);
    assert_eq!(writes[0]["segments"][1]["text"], "last");
}

#[test]
fn malformed_segments_never_acknowledge_silence_or_partial_text() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    world
        .whisper
        .answers(|_| (200, json!({"segments":[{"text":"first"}, {"text":null}]})));
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.machine.play(Channel::Mic, 10_100, 0.3);
    eventually("retry invalid response", || world.whisper.count() >= 2);
    assert!(words(&world).is_empty());
    assert!(waiting(folder.path()) > 0);
    world.whisper.answers(|_| (200, json!({"segments":[]})));
    eventually("explicit silence", || waiting(folder.path()) == 0);
}

#[test]
fn delayed_words_after_microphone_loss_do_not_reopen_the_journal() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    world.whisper.offline(true);
    service.record_now(None).unwrap();
    let room = world.machine.humming(&BOTH);
    world.machine.play(Channel::Mic, 20_500, 0.3);
    eventually("offline audio", || waiting(folder.path()) > 0);
    let journal = folder.path().join("open-meeting.json");
    assert!(journal.exists());
    drop(room);
    world.machine.with(Channel::Mic, |mic| {
        mic.gone = true;
        mic.refuses_to_open = true;
    });
    eventually("handoff to offline delivery", || {
        !service.recording() && !journal.exists()
    });
    world.whisper.offline(false);
    service.catch_up();
    eventually("delayed words filed", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    assert!(!words(&world).is_empty());
    assert!(!journal.exists());
    world.machine.with(Channel::Mic, |mic| {
        mic.gone = false;
        mic.refuses_to_open = false;
    });
    service.record_now(None).unwrap();
    service.end_meeting();
}
