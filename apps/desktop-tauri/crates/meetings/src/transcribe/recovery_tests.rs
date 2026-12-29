use super::*;
use crate::support::{files, World};

fn piece(id: &str, channel: Channel) -> Piece {
    Piece {
        session: id.into(),
        channel,
        index: 0,
        at_ms: 0,
        duration_ms: 3000,
    }
}

#[test]
fn intact_system_tail_survives_bad_mic_and_changes_of_owner() {
    let world = World::new();
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::new(root.path(), true, Arc::new(|| Some([1; 32])));
    let id = format!("rec_{}", "c".repeat(32));
    let about = About {
        local: true,
        page: true,
        ..Default::default()
    };
    let mic = piece(&id, Channel::Mic);
    let system = piece(&id, Channel::System);
    spool.checkpoint(&mic, b"mic", &about).unwrap();
    spool.checkpoint(&system, b"room", &about).unwrap();
    let (path, mut data) = files(root.path())
        .into_iter()
        .find(|(p, _)| p.ends_with("mic.tail"))
        .unwrap();
    data.pop();
    std::fs::write(path, data).unwrap();
    let courier = Courier::new(
        world.whisper.clone(),
        world.gateway.clone(),
        world.outbox.clone(),
        spool,
        Patience::default(),
        Arc::new(|_, _| {}),
    );
    assert!(courier.recording_queue(&id, "discard", "").is_err());
    *world.gateway.0.lock().unwrap() = false;
    assert!(courier
        .process_queue(&id, "next", "", |_| {
            *world.gateway.0.lock().unwrap() = true;
            Some("private".into())
        })
        .is_err());
    assert!(*world.gateway.0.lock().unwrap());
    *world.gateway.0.lock().unwrap() = false;
    assert!(courier
        .process_queue(&id, "next", "", |_| {
            assert!(courier.shared.endings.try_lock().is_ok());
            None
        })
        .is_err());
    let next = || {
        courier.process_queue(&id, "next", "", |bytes| {
            String::from_utf8(bytes.to_vec()).ok()
        })
    };
    assert_eq!(next().unwrap()["text"], "room");
    courier
        .recording_queue(&id, "confirm", &id_of(&system))
        .unwrap();
    assert!(next().is_err());
    assert_eq!(courier.shared.spool.waiting(&id), vec![mic]);
}

#[test]
fn unkept_local_words_report_a_failed_outbox_write() {
    let world = World::new();
    *world.outbox.no_room.lock().unwrap() = vec![WriteKind::Segments];
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::new(root.path(), true, Arc::new(|| None));
    let notices = Arc::new(Mutex::new(Vec::new()));
    let events = notices.clone();
    let courier = Courier::new(
        world.whisper.clone(),
        world.gateway.clone(),
        world.outbox.clone(),
        spool,
        Patience::default(),
        Arc::new(move |_, what| events.lock().unwrap().push(what)),
    );
    let id = crate::protocol::new_meeting_id();
    assert!(courier.open_with_engine(&id, false, world.gateway.owner(), true));
    let mic = piece(&id, Channel::Mic);
    let about = courier.shared.about(&id);
    assert!(courier.shared.spool.keep(&mic, b"sound", &about).is_err());
    assert!(matches!(
        courier
            .shared
            .send_local(&mic, &about, "words".into(), false, false),
        Sent::Failed
    ));
    assert!(notices
        .lock()
        .unwrap()
        .contains(&Heard::Notice(notices::CHUNK_FAILED)));
}

#[test]
fn a_failed_decoder_does_not_starve_the_rest_of_the_recording() {
    let world = World::new();
    *world.gateway.0.lock().unwrap() = false;
    let root = tempfile::tempdir().unwrap();
    let spool = Spool::new(root.path(), true, Arc::new(|| Some([1; 32])));
    let id = format!("rec_{}", "d".repeat(32));
    let about = About {
        local: true,
        page: true,
        ..Default::default()
    };
    let mic = piece(&id, Channel::Mic);
    let room = piece(&id, Channel::System);
    spool.keep(&mic, b"stuck", &about).unwrap();
    spool.keep(&room, b"clear", &about).unwrap();
    let courier = Courier::new(
        world.whisper.clone(),
        world.gateway.clone(),
        world.outbox.clone(),
        spool,
        Patience::default(),
        Arc::new(|_, _| {}),
    );
    let next = || {
        courier.process_queue(&id, "next", "", |bytes| {
            (bytes == b"clear").then(|| "room".to_owned())
        })
    };
    assert!(next().is_err());
    assert_eq!(next().unwrap()["text"], "room");
    assert_eq!(next().unwrap()["text"], "room");
    courier
        .recording_queue(&id, "confirm", &id_of(&room))
        .unwrap();
    assert!(next().is_err());
    assert_eq!(courier.shared.spool.waiting(&id), vec![mic.clone()]);
    assert_eq!(
        courier
            .process_queue(&id, "next", "", |_| Some("recovered".into()))
            .unwrap()["text"],
        "recovered"
    );
    courier
        .recording_queue(&id, "confirm", &id_of(&mic))
        .unwrap();
    assert_eq!(next().unwrap(), Value::Null);
}
