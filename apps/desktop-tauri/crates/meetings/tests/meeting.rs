//! One meeting from yes to a note, with the devices and the network worked by
//! hand.

mod support;

use std::time::Duration;

use context_desktop_bridge::calendar::upcoming_from;
use context_meetings::controller::{Begin, BeginError, Controller};
use context_meetings::gateway::{Standing, WriteKind};
use context_meetings::protocol::{new_meeting_id, Channel, MeetingSource, MeetingState};
use context_meetings::{notices, Event};
use context_recordings::permissions::PermissionStatus;
use serde_json::json;
use support::bench::{bench, bench_with, Bench, BOTH};
use support::{eventually, files, World, TOKEN};

#[test]
fn a_meeting_becomes_segments_and_exactly_one_finalize() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    let id = service.view().unwrap().id;
    // The row goes in before any audio could.
    assert_eq!(world.outbox.writes.lock().unwrap()[0].1, WriteKind::Session);

    world.machine.play(Channel::Mic, 20_500, 0.3);
    world.machine.play(Channel::System, 20_500, 0.3);
    eventually("two pieces of words", || {
        service.view().unwrap().segments >= 2
    });
    let finished = service.end_meeting().unwrap();

    assert_eq!(finished.state, MeetingState::Complete);
    assert!(service.view().is_none() && !service.recording());
    assert!(!world.machine.with(Channel::Mic, |mic| mic.open_now));
    let finalize = world.outbox.of(WriteKind::Finalize);
    assert_eq!(finalize.len(), 1);
    assert_eq!(finalize[0]["sessionId"], json!(id));
    assert_eq!(
        finalize[0]["segmentCount"],
        json!(world.outbox.of(WriteKind::Segments).len())
    );
    // An empty one would erase what the person typed on the page.
    assert!(finalize[0].get("notes").is_none());
    let last = world.outbox.of(WriteKind::Session).pop().unwrap();
    assert_eq!(
        (&last["state"], &last["transcription"]),
        (&json!("finalizing"), &json!("cloud"))
    );
    assert!(!folder.path().join("open-meeting.json").exists());
}

#[test]
fn each_side_keeps_its_name_and_its_own_ids() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    let id = service.view().unwrap().id;
    world.machine.play(Channel::Mic, 20_500, 0.3);
    world.machine.play(Channel::System, 20_500, 0.3);
    eventually("two pieces of words", || {
        service.view().unwrap().segments >= 2
    });

    for post in world.whisper.posts.lock().unwrap().iter() {
        assert_eq!(post.token, TOKEN);
        assert!(!post.url.contains(TOKEN) && !post.body.to_string().contains(TOKEN));
        assert_eq!(
            post.url,
            format!("https://gateway.example/meetings/sessions/{id}/transcribe")
        );
        assert_eq!(post.body["mimeType"], "audio/wav");
    }
    for write in world.outbox.of(WriteKind::Segments) {
        let segment = &write["segments"][0];
        let channel = segment["channel"].as_str().unwrap();
        assert!(
            segment["id"]
                .as_str()
                .unwrap()
                .starts_with(&format!("{id}-{channel}")),
            "{segment}"
        );
        assert!(segment["text"].as_str().unwrap().contains(channel));
    }
}

#[test]
fn a_transcribed_piece_leaves_nothing_on_this_computer() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.machine.play(Channel::Mic, 20_500, 0.3);
    eventually("words", || service.view().unwrap().segments >= 1);
    eventually("the audio to go", || {
        files(folder.path()).iter().all(|(path, bytes)| {
            let text = String::from_utf8_lossy(bytes);
            (bytes.len() < 4096 || path.extension().is_some_and(|ext| ext == "tail"))
                && !text.contains("RIFF")
                && !text.contains("words from")
                && !text.contains(TOKEN)
        })
    });
    service.end_meeting();
    eventually("the folder to go", || {
        !files(folder.path())
            .iter()
            .any(|(path, _)| path.to_string_lossy().contains("mtg_"))
    });
}

#[test]
fn nothing_records_without_a_yes() {
    let world = World::new();
    let folder = tempfile::tempdir().unwrap();
    let controller = Controller::new(world.deps(folder.path()));
    let refused = controller.begin(Begin {
        local: false,
        id: None,
        title: "Uninvited".into(),
        source: MeetingSource::of("zoom"),
        attendees: vec![],
        episode: None,
        channels: BOTH.to_vec(),
        notice: None,
        queue_writes: true,
    });
    assert_eq!(refused, Err(BeginError::NotConsented));
    assert_eq!(world.machine.with(Channel::Mic, |mic| mic.opens), 0);
}

#[test]
fn nothing_opens_without_the_microphone_permission() {
    let Bench { world, service, .. } = bench();
    *world.permissions.0.lock().unwrap() = PermissionStatus::Denied;
    let refused = service.record_now(None);
    assert_eq!(refused, Err(notices::MICROPHONE_PERMISSION));
    assert_eq!(
        *world.permissions.1.lock().unwrap(),
        0,
        "a refusal is never asked again"
    );
    assert_eq!(world.machine.with(Channel::Mic, |mic| mic.opens), 0);
    assert!(world.outbox.writes.lock().unwrap().is_empty());
}

#[test]
fn a_refused_microphone_shows_our_words_and_not_the_drivers() {
    let Bench { world, service, .. } = bench();
    world
        .machine
        .with(Channel::Mic, |mic| mic.refuses_to_open = true);
    let why = service
        .start_from_console(&new_meeting_id(), true, true)
        .unwrap_err();
    assert_eq!(why, notices::CAPTURE_FAILED);
    assert_eq!(service.capture_state().state, "stopped");
    assert!(!service.recording());
    // And the next press works.
    world
        .machine
        .with(Channel::Mic, |mic| mic.refuses_to_open = false);
    assert!(service
        .start_from_console(&new_meeting_id(), true, true)
        .is_ok());
}

#[test]
fn a_call_this_machine_may_not_hear_is_recorded_from_the_microphone_and_says_so() {
    let Bench { world, service, .. } = bench();
    world
        .machine
        .with(Channel::System, |system| system.refuses_to_open = true);
    let started = service
        .start_from_console(&new_meeting_id(), true, true)
        .unwrap();
    assert!(started.mic && !started.system_audio);
    assert_eq!(started.notice, Some(notices::MIC_ONLY));
    service.stop_from_console();
    // Never remembered: allowed since, the next one has both.
    world
        .machine
        .with(Channel::System, |system| system.refuses_to_open = false);
    let started = service
        .start_from_console(&new_meeting_id(), true, true)
        .unwrap();
    assert!(started.system_audio && started.notice.is_none());
}

#[test]
fn a_silent_tap_is_rebuilt_then_named_then_forgotten_when_sound_comes() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&[Channel::Mic]);
    world
        .machine
        .with(Channel::System, |system| system.others_playing = true);
    let zeros = world.machine.clone();
    let (stop, stopped) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        while stopped.recv_timeout(Duration::from_millis(5))
            == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        {
            if zeros.with(Channel::System, |system| system.open_now) {
                zeros.play(Channel::System, 5, 0.0);
            }
        }
    });
    eventually("the notice", || {
        service.view().unwrap().notice == Some(notices::SYSTEM_SILENT)
    });
    assert!(world.machine.with(Channel::System, |system| system.opens) >= 2);
    assert!(service.recording());
    drop(stop);
    world
        .machine
        .with(Channel::System, |system| system.others_playing = false);
    world.machine.play(Channel::System, 50, 0.2);
    eventually("the notice to go", || {
        service.view().unwrap().notice.is_none()
    });
}

/// Exact silence from system audio while another app plays, until dropped.
fn refused_tap(world: &World, other_way: bool) -> std::sync::mpsc::Sender<()> {
    world.machine.with(Channel::System, |system| {
        system.others_playing = true;
        system.other_way = Some(other_way);
    });
    let zeros = world.machine.clone();
    let (stop, stopped) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        while stopped.recv_timeout(Duration::from_millis(5))
            == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        {
            if zeros.with(Channel::System, |system| {
                system.open_now && !system.by_other
            }) {
                zeros.play(Channel::System, 5, 0.0);
            }
        }
    });
    stop
}

#[test]
fn a_silent_tap_is_left_for_the_other_way_and_the_meeting_stays_there() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&[Channel::Mic]);
    let _tap = refused_tap(&world, true);
    eventually("the other way", || {
        world
            .machine
            .with(Channel::System, |system| system.by_other)
    });
    world.machine.play(Channel::System, 20_500, 0.3);
    eventually("the call's words", || {
        world
            .outbox
            .of(WriteKind::Segments)
            .iter()
            .any(|write| write["segments"][0]["channel"] == "system")
    });

    // A device that changes is opened again the way that worked.
    let opens = world.machine.with(Channel::System, |system| {
        system.gone = true;
        system.opens
    });
    eventually("another open", || {
        world.machine.with(Channel::System, |system| {
            system.gone = system.opens == opens;
            !system.gone && system.open_now
        })
    });
    assert!(world
        .machine
        .with(Channel::System, |system| system.by_other));

    // One failure after it has worked does not leave the call to the tap.
    world.machine.with(Channel::System, |system| {
        system.other_way = Some(false);
        system.gone = true;
    });
    eventually("the tap again", || {
        world.machine.with(Channel::System, |system| {
            system.gone = system.by_other;
            system.open_now && !system.by_other
        })
    });
    world
        .machine
        .with(Channel::System, |system| system.other_way = Some(true));
    eventually("back on the other way", || {
        world
            .machine
            .with(Channel::System, |system| system.by_other)
    });
}

#[test]
fn another_way_that_will_not_open_is_tried_once_and_the_person_is_told() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&[Channel::Mic]);
    let _tap = refused_tap(&world, false);
    eventually("the notice", || {
        service.view().unwrap().notice == Some(notices::SYSTEM_SILENT)
    });
    eventually("more rebuilds", || {
        world.machine.with(Channel::System, |system| system.opens) >= 4
    });
    assert_eq!(
        world
            .machine
            .with(Channel::System, |system| system.other_tries),
        1
    );
    assert!(service.recording());
}

#[test]
fn a_changed_microphone_is_followed() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world.machine.with(Channel::Mic, |mic| mic.gone = true);
    eventually("a second open", || {
        world.machine.with(Channel::Mic, |mic| {
            mic.gone = mic.opens < 2;
            mic.opens >= 2 && mic.open_now
        })
    });
    assert!(service.recording() && service.view().unwrap().capturing);
}

#[test]
fn a_lost_microphone_files_what_was_heard() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    service.record_now(None).unwrap();
    let room = world.machine.humming(&BOTH);
    world.machine.play(Channel::Mic, 20_500, 0.3);
    eventually("words", || service.view().unwrap().segments >= 1);
    drop(room);
    world.machine.with(Channel::Mic, |mic| {
        mic.gone = true;
        mic.refuses_to_open = true;
    });
    eventually("the finalize", || {
        !world.outbox.of(WriteKind::Finalize).is_empty()
    });
    let state = service.capture_state();
    assert_eq!((state.state, state.capturing), ("stopped", false));
    assert_eq!(state.fault.unwrap().message, notices::MICROPHONE_LOST);
    assert!(service.stop_from_console().segments >= 1);
    assert_eq!(world.outbox.of(WriteKind::Finalize).len(), 1);
    assert!(!folder.path().join("open-meeting.json").exists());
}

#[test]
fn a_pause_records_nothing_and_does_not_count() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    service.pause();
    let paused_at = service.view().unwrap();
    assert!(!paused_at.capturing && paused_at.state == MeetingState::Paused);
    world.machine.play(Channel::Mic, 25_000, 0.3);
    std::thread::sleep(Duration::from_millis(60));
    let still = service.view().unwrap();
    assert_eq!(
        (still.recorded_ms, still.frames),
        (paused_at.recorded_ms, paused_at.frames)
    );
    service.resume();
    assert!(service.view().unwrap().capturing);
}

#[test]
fn a_meeting_the_gateway_does_not_know_yet_gets_time_and_then_says_so_once() {
    let Bench { world, service, .. } = bench();
    service.record_now(None).unwrap();
    let _room = world.machine.humming(&BOTH);
    world
        .whisper
        .answers(|_| (404, json!({ "error": "meeting_not_found" })));
    world.machine.play(Channel::Mic, 20_100, 0.3);
    eventually("the first refusal", || {
        service.view().unwrap().notice == Some(notices::AUDIO_KEPT)
    });
    std::thread::sleep(Duration::from_millis(120));
    world.machine.play(Channel::Mic, 20_100, 0.3);
    eventually("giving up", || {
        service.view().unwrap().notice == Some(notices::TRANSCRIPTION_REFUSED)
    });
    // One that was already on its way still arrives.
    std::thread::sleep(Duration::from_millis(50));
    let posts = world.whisper.count();
    world.machine.play(Channel::Mic, 20_100, 0.3);
    std::thread::sleep(Duration::from_millis(50));
    assert_eq!(world.whisper.count(), posts, "it stops sending");
    assert!(service.recording());
}

#[test]
fn the_page_files_its_own_meeting() {
    let Bench {
        world,
        service,
        folder,
        ..
    } = bench();
    let id = new_meeting_id();
    // The page may sync its session before microphone permission returns.
    service
        .write_from_console(&id, WriteKind::Session, json!({}), Some("team"))
        .unwrap();
    let started = service.start_from_console(&id, true, true).unwrap();
    assert_eq!(started.session_id, id);
    let _room = world.machine.humming(&BOTH);
    world.machine.play(Channel::Mic, 20_500, 0.3);
    eventually("the segment event", || {
        world
            .events
            .lock()
            .unwrap()
            .iter()
            .any(|event| matches!(event, Event::Segment(_)))
    });
    assert_eq!(
        service.start_from_console(&new_meeting_id(), true, true),
        Err(notices::ALREADY_RECORDING)
    );
    let summary = service.stop_from_console();
    assert_eq!(summary.session_id, id);
    assert!(summary.segments >= 1);
    assert!(
        !world.outbox.of(WriteKind::Segments).is_empty(),
        "live words need a durable copy"
    );
    assert_eq!(
        service.stop_from_console(),
        summary,
        "a second Stop answers the same"
    );
    assert!(
        world.outbox.of(WriteKind::Finalize).is_empty(),
        "only the page finalizes"
    );
    assert!(!folder.path().join("open-meeting.json").exists());
}

#[test]
fn a_microphone_only_request_never_opens_the_call() {
    let Bench { world, service, .. } = bench();
    let started = service
        .start_from_console(&new_meeting_id(), true, false)
        .unwrap();
    assert!(started.mic && !started.system_audio && started.notice.is_none());
    assert_eq!(
        world.machine.with(Channel::System, |system| system.opens),
        0
    );
}

#[test]
fn every_reason_not_to_record_is_said_in_words() {
    let bench = bench();
    let id = new_meeting_id();
    let start = || {
        bench
            .service
            .start_from_console(&id, true, true)
            .unwrap_err()
    };
    bench.settings.lock().unwrap().transcription = "on-device".into();
    assert_eq!(start(), notices::ON_DEVICE_UNAVAILABLE);
    *bench.world.gateway.0.lock().unwrap() = false;
    assert_eq!(start(), notices::NOT_CONNECTED);
    bench.settings.lock().unwrap().capture_enabled = false;
    assert_eq!(start(), notices::CAPTURE_DISABLED);
    assert_eq!(bench.world.machine.with(Channel::Mic, |mic| mic.opens), 0);
    assert_eq!(
        bench.service.start_from_console("../../etc", true, true),
        Err(notices::NOT_TAKEN)
    );
}

#[test]
fn an_old_mac_records_the_microphone_and_says_so() {
    let Bench { service, .. } = bench_with((true, false));
    assert!(!service.capabilities().system_audio);
    let started = service
        .start_from_console(&new_meeting_id(), true, true)
        .unwrap();
    assert_eq!(
        (started.system_audio, started.notice),
        (false, Some(notices::MIC_ONLY))
    );
}

fn asks(world: &World) -> Vec<String> {
    let events = world.events.lock().unwrap();
    events
        .iter()
        .filter_map(|event| {
            if let Event::Ask { episode, .. } = event {
                Some(episode.clone())
            } else {
                None
            }
        })
        .collect()
}

#[test]
fn a_noticed_meeting_asks_once_and_records_only_on_yes() {
    let Bench {
        world,
        service,
        settings,
        desk,
        ..
    } = bench();
    desk.call(true);
    service.look();
    service.look();
    assert!(
        asks(&world).is_empty() && service.latest_detection().is_none(),
        "off means off"
    );

    settings.lock().unwrap().detection_enabled = true;
    (0..4).for_each(|_| service.look());
    let asked = asks(&world);
    assert_eq!(asked.len(), 1);
    assert!(!service.recording());

    service.accept("meet::some other time");
    assert!(
        !service.recording(),
        "a yes covers the meeting it was given for"
    );
    service.accept(&asked[0]);
    assert!(service.recording());
    service.end_meeting();
    (0..4).for_each(|_| service.look());
    assert_eq!(
        asks(&world).len(),
        1,
        "ending it is an answer for the rest of the call"
    );

    desk.call(false);
    (0..4).for_each(|_| service.look());
    desk.call(true);
    (0..2).for_each(|_| service.look());
    assert_eq!(asks(&world).len(), 2, "the next call is a new question");
}

#[test]
fn a_blocked_app_is_never_noticed_and_cannot_be_recorded() {
    let Bench {
        world,
        service,
        settings,
        desk,
        ..
    } = bench();
    {
        let mut settings = settings.lock().unwrap();
        settings.detection_enabled = true;
        settings.blocklist = vec!["arc".into()];
    }
    desk.call(true);
    (0..4).for_each(|_| service.look());
    assert!(asks(&world).is_empty());
    let seen = service.latest_detection().unwrap().result;
    assert!(!seen.detected, "not even as evidence: {seen:?}");
    // Noticed first, blocked after.
    settings.lock().unwrap().blocklist.clear();
    (0..2).for_each(|_| service.look());
    let asked = asks(&world);
    settings
        .lock()
        .unwrap()
        .blocklist
        .push("meet.google.com".into());
    service.accept(&asked[0]);
    assert_eq!(service.record_now(None), Err(notices::BLOCKED));
    assert!(!service.recording());
}

/// Sabotage: drop the refusal in `record_now`, or ask it in `allowed` → fails.
#[test]
fn turned_off_the_menu_bar_records_nothing_and_what_runs_goes_on() {
    let Bench {
        world,
        service,
        settings,
        ..
    } = bench();
    settings.lock().unwrap().meetings_off = true;
    assert_eq!(service.record_now(None), Err(notices::MEETINGS_OFF));
    assert!(!service.recording() && world.outbox.of(WriteKind::Session).is_empty());

    settings.lock().unwrap().meetings_off = false;
    service.record_now(None).unwrap();
    settings.lock().unwrap().meetings_off = true;
    service.settings_changed();
    assert!(service.recording(), "turned off in the middle of one");
    assert!(service.end_meeting().is_some());
    assert!(
        !world.outbox.of(WriteKind::Finalize).is_empty(),
        "and it is filed"
    );

    // The page knows its switch first, so its own Record is not refused here.
    service
        .start_from_console(&new_meeting_id(), true, false)
        .unwrap();
    assert!(service.recording());
}

#[test]
fn a_start_that_fails_is_not_tried_again_every_few_seconds() {
    let Bench {
        world,
        service,
        settings,
        desk,
        ..
    } = bench();
    {
        let mut settings = settings.lock().unwrap();
        settings.detection_enabled = true;
        settings.ask_before_every_meeting = false;
    }
    *world.permissions.0.lock().unwrap() = PermissionStatus::Denied;
    desk.call(true);
    (0..6).for_each(|_| service.look());
    assert_eq!(world.explained(), [notices::MICROPHONE_PERMISSION]);
}

#[test]
fn a_calendar_meeting_brings_its_name_and_its_people() {
    let Bench { world, service, .. } = bench();
    let upcoming = upcoming_from(&json!({ "meetings": [{
        "id": "a:1", "title": "Planning", "startsAt": "2026-12-24T15:00:00Z", "endsAt": "2026-12-24T15:30:00Z",
        "conferenceUrl": "https://zoom.us/j/1", "attendees": [{ "name": "Ada", "email": "ada@example.com" }],
    }]}));
    service.record_now(upcoming.meetings.first()).unwrap();
    let row = &world.outbox.of(WriteKind::Session)[0];
    assert_eq!(row["title"], "Planning");
    assert_eq!(
        row["source"],
        json!({ "kind": "zoom", "url": "https://zoom.us/j/1", "calendarEventId": "a:1" })
    );
    assert_eq!(
        row["attendees"],
        json!([{ "name": "Ada", "email": "ada@example.com", "via": "calendar" }])
    );
}

#[test]
fn the_pages_writes_are_answered_from_the_outbox() {
    let id = new_meeting_id();
    let Bench { world, service, .. } = bench();
    let write = |kind| service.write_from_console(&id, kind, json!({ "sessionId": id }), None);
    *world.outbox.standing.lock().unwrap() = Standing {
        waiting: 1,
        ..Standing::default()
    };
    assert!(write(WriteKind::Segments).unwrap().queued);
    assert_eq!(*world.outbox.drains.lock().unwrap(), 0);
    *world.outbox.standing.lock().unwrap() = Standing {
        note_path: Some("inbox/meetings/a.md".into()),
        ..Standing::default()
    };
    let landed = write(WriteKind::Finalize).unwrap();
    assert_eq!(
        (landed.queued, landed.note_path.as_deref()),
        (false, Some("inbox/meetings/a.md"))
    );
    assert_eq!(*world.outbox.drains.lock().unwrap(), 1);
    *world.outbox.standing.lock().unwrap() = Standing {
        waiting: 1,
        parked: Some(("meeting_forbidden".into(), String::new())),
        note_path: None,
    };
    let refused = write(WriteKind::Session).unwrap();
    assert!(!refused.queued);
    assert_eq!(refused.rejected.unwrap().message, notices::NOT_TAKEN);
    *world.outbox.no_room.lock().unwrap() = vec![WriteKind::Notes];
    assert!(
        write(WriteKind::Notes).is_err(),
        "a write that is not on disk is not acknowledged"
    );
}
