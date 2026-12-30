//! What the next launch files when a meeting did not end properly.

mod support;

use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use context_meetings::consent::MeetingSettings;
use context_meetings::gateway::WriteKind;
use context_meetings::protocol::Channel;
use context_meetings::service::Host;
use context_meetings::Service;
use serde_json::Value;
use support::bench::{bench, Bench, BOTH};
use support::{eventually, files, World};

/// The words as the next launch files them.
fn relaunch(folder: &Path) -> (World, Option<String>) {
    let world = World::new();
    let host = Host {
        settings: Arc::new(MeetingSettings::default),
        collectors: None,
        audio: (true, true),
    };
    let recovered = Service::new(host, world.deps(folder)).launch();
    (world, recovered)
}

#[test]
fn a_full_disk_keeps_the_meeting_for_the_next_launch() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let id = service.view().unwrap().id;
    *world.outbox.no_room.lock().unwrap() = vec![WriteKind::Finalize];
    service.end_meeting();
    let journal = folder.path().join("open-meeting.json");
    let pending = fs::read(&journal).unwrap();
    assert_eq!(
        service.record_now(None),
        Err(context_meetings::notices::JOURNAL_UNAVAILABLE)
    );
    assert_eq!(fs::read(&journal).unwrap(), pending);
    drop(service);
    eventually("the next launch", || {
        let (next, recovered) = relaunch(folder.path());
        recovered.as_deref() == Some(&*id) && next.outbox.of(WriteKind::Finalize).len() == 1
    });
}

#[test]
fn a_quit_that_cannot_wait_leaves_the_ending_for_the_next_launch() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.whisper.hold(true);
    world.machine.play(Channel::Mic, 20_100, 0.3);
    eventually("a piece in flight", || world.whisper.count() >= 1);
    let ending = std::thread::spawn(move || service.end_meeting());
    eventually("the microphone to close", || {
        !world.machine.with(Channel::Mic, |mic| mic.open_now)
    });
    assert!(folder.path().join("open-meeting.json").exists());
    world.whisper.hold(false);
    ending.join().unwrap();
    assert!(!folder.path().join("open-meeting.json").exists());
}

#[test]
fn a_second_copy_of_the_app_leaves_an_open_meeting_alone() {
    let Bench {
        service, folder, ..
    } = bench();
    service.record_now(None).unwrap();
    let (other, recovered) = relaunch(folder.path());
    assert_eq!(recovered, None);
    assert!(other.outbox.writes.lock().unwrap().is_empty());
}

#[test]
fn a_damaged_file_is_set_aside_and_does_not_stop_a_launch() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("open-meeting.json"), b"{\"id\": \"mtg_").unwrap();
    assert_eq!(relaunch(folder.path()).1, None);
    assert!(folder.path().join("open-meeting.unreadable.json").exists());
}

const VICTIM: &str = "CONTEXT_MEETINGS_VICTIM";

/// Not a test of its own: the process the next one kills.
#[test]
fn victim() {
    let Some(folder) = std::env::var_os(VICTIM) else {
        return;
    };
    let world = World::new();
    let settings = || MeetingSettings {
        capture_enabled: true,
        transcription: "cloud".into(),
        ..Default::default()
    };
    let host = Host {
        settings: Arc::new(settings),
        collectors: None,
        audio: (true, true),
    };
    let service = Service::new(host, world.deps(Path::new(&folder)));
    service.record_now(None).unwrap();
    // Exactly one complete cloud slice, or a crash before the first one.
    let ms = if std::env::var_os("CONTEXT_TEST_PARTIAL").is_some() {
        750
    } else {
        10_000
    };
    world.machine.play(Channel::Mic, ms, 0.3);
    std::thread::sleep(Duration::from_secs(60));
}

#[test]
fn a_meeting_cut_off_by_a_kill_is_filed_at_the_next_launch() {
    let folder = tempfile::tempdir().unwrap();
    let mut child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "victim", "--nocapture"])
        .env(VICTIM, folder.path())
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let read = || -> Option<Value> {
        serde_json::from_slice(&fs::read(folder.path().join("open-meeting.json")).ok()?).ok()
    };
    // Killed before a piece is let go, it would be sent again first.
    let waiting = || {
        let kept = files(folder.path());
        kept.iter()
            .any(|(path, _)| path.extension().is_some_and(|kind| kind == "audio"))
    };
    eventually("a recording with words in it", || {
        read().is_some_and(|open| open["segmentCount"] == 1) && !waiting()
    });
    child.kill().unwrap(); // Nothing of its own runs after this.
    child.wait().unwrap();
    let open = read().unwrap();

    let (world, recovered) = relaunch(folder.path());
    assert_eq!(recovered.as_deref(), open["id"].as_str());
    let finalize = world.outbox.of(WriteKind::Finalize);
    assert_eq!(finalize.len(), 1);
    assert_eq!(finalize[0]["segmentCount"], 1);
    assert_eq!(finalize[0]["endedAt"], open["lastSeenAt"]);
    assert_eq!(
        world.outbox.of(WriteKind::Session)[0]["state"],
        "finalizing"
    );
    assert_eq!(relaunch(folder.path()).1, None, "once");
}

#[test]
fn killing_the_recorder_mid_slice_preserves_the_last_words() {
    let folder = tempfile::tempdir().unwrap();
    let mut child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "victim", "--nocapture"])
        .env(VICTIM, folder.path())
        .env("CONTEXT_TEST_PARTIAL", "1")
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    eventually("a checkpoint before rotation", || {
        files(folder.path()).iter().any(|(path, bytes)| {
            path.ends_with("mic.tail") && bytes.starts_with(b"000000_mic_0_750\n")
        })
    });
    child.kill().unwrap();
    child.wait().unwrap();
    let tail = files(folder.path())
        .into_iter()
        .find(|(path, _)| path.ends_with("mic.tail"))
        .unwrap()
        .0;
    let blocked = tail.with_file_name("000000_mic_0_750.part");
    fs::create_dir(&blocked).unwrap();
    let world = World::new();
    let service = Service::new(
        Host {
            settings: Arc::new(MeetingSettings::default),
            collectors: None,
            audio: (true, true),
        },
        world.deps(folder.path()),
    );
    let id = service.launch().unwrap();
    assert!(world.outbox.of(WriteKind::Finalize).is_empty());
    assert!(tail.exists());
    fs::remove_dir(blocked).unwrap();
    service.catch_up();
    eventually("the recovered ending", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    let writes = world.outbox.of(WriteKind::Segments);
    assert_eq!(writes.len(), 1);
    assert_eq!(writes[0]["segments"][0]["id"], format!("{id}-mic-0-s000"));
}

#[test]
fn an_unreadable_journal_is_not_an_empty_slot() {
    let Bench {
        service, folder, ..
    } = bench();
    let path = folder.path().join("open-meeting.json");
    fs::create_dir(&path).unwrap();
    assert_eq!(
        service.record_now(None),
        Err(context_meetings::notices::JOURNAL_UNAVAILABLE)
    );
    assert!(!service.recording());
    assert!(path.is_dir());
    fs::remove_dir(&path).unwrap();
    service.record_now(None).unwrap();
    service.end_meeting();
}
