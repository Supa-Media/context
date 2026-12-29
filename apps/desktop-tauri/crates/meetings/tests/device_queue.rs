//! Device-only capture identity and recovery.
mod support;
use context_meetings::controller::{Begin, BeginError, Controller};
use context_meetings::protocol::{new_meeting_id, Channel, MeetingSource};
use support::World;

#[test]
fn live_recording_without_a_directory_is_not_an_empty_queue() {
    let world = World::new();
    let folder = tempfile::tempdir().unwrap();
    let controller = Controller::new(world.deps(folder.path()));
    let id = format!("rec_{}", "a".repeat(32));
    let start = || {
        controller.begin(Begin {
            local: true,
            id: Some(id.clone()),
            title: "First slice".into(),
            source: MeetingSource::of("zoom"),
            attendees: vec![],
            episode: Some("accepted".into()),
            channels: vec![Channel::Mic],
            notice: None,
            queue_writes: false,
        })
    };
    let key = world.key.lock().unwrap().take();
    assert!(start().is_err());
    *world.key.lock().unwrap() = key;
    world
        .machine
        .with(Channel::Mic, |mic| mic.refuses_to_open = true);
    assert!(start().is_err());
    world
        .machine
        .with(Channel::Mic, |mic| mic.refuses_to_open = false);
    start().unwrap();
    assert_eq!(
        controller.recording_queue(&id, "next", ""),
        Err("Recording still active.".into())
    );
    let other = format!("rec_{}", "b".repeat(32));
    controller.recording_queue(&other, "discard", "").unwrap();
    assert!(controller.recording());
    controller.recording_queue(&id, "discard", "").unwrap();
    assert!(!controller.recording());
}

#[test]
fn ownerless_local_tray_meeting_cannot_start() {
    let world = World::new();
    *world.gateway.0.lock().unwrap() = false;
    let folder = tempfile::tempdir().unwrap();
    let controller = Controller::new(world.deps(folder.path()));
    let result = controller.begin(Begin {
        local: true,
        id: None,
        title: "Disconnected".into(),
        source: MeetingSource::of("zoom"),
        attendees: vec![],
        episode: Some("accepted".into()),
        channels: vec![Channel::Mic],
        notice: None,
        queue_writes: true,
    });
    assert_eq!(result, Err(BeginError::NotConnected));
    assert_eq!(world.machine.with(Channel::Mic, |mic| mic.opens), 0);
}

#[test]
fn legacy_cloud_drains_cannot_enumerate_device_audio() {
    use context_meetings::spool::{About, Piece, Spool};
    let folder = tempfile::tempdir().unwrap();
    let session = new_meeting_id();
    let piece = Piece {
        session: session.clone(),
        channel: Channel::Mic,
        index: 0,
        at_ms: 0,
        duration_ms: 3000,
    };
    let open = || Spool::new(folder.path(), true, std::sync::Arc::new(|| Some([1; 32])));
    open()
        .keep(
            &piece,
            b"device",
            &About {
                local: true,
                ..Default::default()
            },
        )
        .unwrap();
    assert!(!folder.path().join(&session).exists());
    let reopened = open();
    assert_eq!(reopened.recordings()[0].0, session);
    assert_eq!(reopened.read(&piece).unwrap(), b"device");
}

#[test]
fn pending_device_audio_cannot_be_reopened_as_cloud_or_overwritten() {
    use context_meetings::spool::{About, Piece, Spool};
    let world = World::new();
    let folder = tempfile::tempdir().unwrap();
    let id = new_meeting_id();
    let spool = Spool::new(
        &folder.path().join("meeting-audio"),
        true,
        std::sync::Arc::new(|| Some([1; 32])),
    );
    let piece = Piece {
        session: id.clone(),
        channel: Channel::Mic,
        index: 0,
        at_ms: 0,
        duration_ms: 3000,
    };
    spool
        .keep(
            &piece,
            b"original",
            &About {
                local: true,
                page: true,
                ..Default::default()
            },
        )
        .unwrap();
    let controller = Controller::new(world.deps(folder.path()));
    for local in [true, false] {
        assert!(controller
            .begin(Begin {
                local,
                id: Some(id.clone()),
                title: "Retry".into(),
                source: MeetingSource::of("zoom"),
                attendees: vec![],
                episode: Some("accepted".into()),
                channels: vec![Channel::Mic],
                notice: None,
                queue_writes: false,
            })
            .is_err());
    }
    assert_eq!(spool.read(&piece).unwrap(), b"original");
    assert_eq!(world.machine.with(Channel::Mic, |mic| mic.opens), 0);
}
