use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use context_desktop_bridge::calendar::{safe_join_url, upcoming_from, Upcoming};
use context_desktop_bridge::services::*;
use context_desktop_bridge::tray::{presentation, TrayIcon};
use context_desktop_bridge::{channels, host::UnknownChannel, types::*, BridgeEvent, Host};
use serde_json::{json, Value};

const MEETING: &str = "mtg_abcdefghjkmnpqrstv23";

/// Records what reached it, so a refusal can be told from a silent success.
#[derive(Default)]
struct Spy {
    connected: bool,
    writes: Mutex<Vec<MeetingWrite>>,
    starts: Mutex<Vec<StartCaptureRequest>>,
    approvals: Mutex<Vec<ApprovalResult>>,
    folders: Vec<String>,
}

#[async_trait]
impl MeetingsService for Spy {
    fn outbox(&self) -> OutboxStatus {
        OutboxStatus {
            pending: 2,
            parked: 0,
            last_error: None,
        }
    }
    async fn write(&self, write: MeetingWrite) -> Answer<MeetingWriteAck> {
        let ack = MeetingWriteAck {
            session_id: write.session_id.clone(),
            queued: true,
            ..Default::default()
        };
        self.writes.lock().unwrap().push(write);
        Ok(ack)
    }
    fn drain(&self) {}
}

#[async_trait]
impl CaptureService for Spy {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            mic: true,
            ..Default::default()
        }
    }
    async fn start(&self, request: StartCaptureRequest) -> Answer<CaptureStarted> {
        self.starts.lock().unwrap().push(request);
        Err("The microphone is in use.".into())
    }
    async fn pause(&self) -> Answer<()> {
        Ok(())
    }
    async fn resume(&self) -> Answer<()> {
        Ok(())
    }
    async fn stop(&self) -> Answer<CaptureSummary> {
        Ok(CaptureSummary::default())
    }
    async fn record_from_tray(
        &self,
        _meeting: Option<context_desktop_bridge::calendar::Meeting>,
    ) -> Answer<()> {
        Ok(())
    }
    async fn end_from_tray(&self) -> Answer<()> {
        Ok(())
    }
    fn tray(&self) -> CaptureTray {
        CaptureTray::default()
    }
    fn detection(&self) -> Option<DetectionView> {
        None
    }
    async fn set_detection_enabled(&self, _enabled: bool) -> Answer<()> {
        Ok(())
    }
}

#[async_trait]
impl ConnectionService for Spy {
    fn view(&self) -> ConnectionView {
        ConnectionView {
            state: if self.connected {
                ConnectionState::Connected
            } else {
                ConnectionState::Disconnected
            },
            ..Default::default()
        }
    }
    fn connect(&self) {}
    fn disconnect(&self) {}
    fn pending_approval(&self) -> Option<PendingApproval> {
        None
    }
    fn resolve_approval(&self, result: ApprovalResult) {
        self.approvals.lock().unwrap().push(result);
    }
}

#[async_trait]
impl PlatformService for Spy {
    async fn check_spelling(&self, word: &str) -> SpellingCheck {
        SpellingCheck {
            misspelled: true,
            suggestions: vec![word.to_owned(); 9],
        }
    }
    async fn pick_folders(&self) -> Option<Vec<String>> {
        Some(self.folders.clone())
    }
    fn open_full_disk_access_settings(&self) {}
    fn set_upcoming(&self, _upcoming: Upcoming) {}
}

#[async_trait]
impl OfflineService for Spy {
    async fn call(&self, asked: Value) -> Answer<Value> {
        Ok(asked)
    }
}

fn host(spy: &Arc<Spy>) -> Host {
    let none = Arc::new(Unavailable);
    Host::new(Services {
        capture: spy.clone(),
        meetings: spy.clone(),
        imessage: none.clone(),
        machine: none.clone(),
        local_agent: none,
        offline: Some(spy.clone()),
        connection: spy.clone(),
        platform: spy.clone(),
    })
}

async fn ask(spy: &Arc<Spy>, channel: &str, payload: Value) -> Value {
    host(spy).handle(channel, payload).await.unwrap()
}

#[tokio::test]
async fn every_channel_in_the_contract_is_answered_and_no_other() {
    let spy = Arc::new(Spy::default());
    for channel in channels::ASKED {
        let reply = ask(&spy, channel, Value::Null).await;
        assert!(reply["ok"].is_boolean(), "{channel}");
    }
    for channel in [
        "context:capture-start",
        "context:on-segment",
        "context:console-origin",
        "plugin:shell|open",
        "",
    ] {
        assert_eq!(
            host(&spy).handle(channel, Value::Null).await,
            Err(UnknownChannel),
            "{channel}"
        );
    }
}

#[tokio::test]
async fn a_write_that_picks_its_own_address_never_reaches_the_queue() {
    let spy = Arc::new(Spy::default());
    for payload in [
        json!({ "sessionId": "a/../../../mcp#", "kind": "session", "context": null, "body": {} }),
        json!({ "sessionId": MEETING, "kind": "mcp", "context": null, "body": {} }),
        json!({ "sessionId": MEETING, "kind": "session", "context": null, "body": [] }),
        json!({ "sessionId": MEETING, "kind": "session", "context": null }),
        Value::Null,
    ] {
        assert_eq!(
            ask(&spy, channels::MEETINGS_WRITE, payload).await["ok"],
            false
        );
    }
    assert!(spy.writes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_unreadable_workspace_name_is_not_read_as_my_own() {
    let spy = Arc::new(Spy::default());
    for context in [json!(""), Value::Null] {
        let write = json!({ "sessionId": MEETING, "kind": "notes", "context": context, "body": { "a": 1 } });
        assert_eq!(
            ask(&spy, channels::MEETINGS_WRITE, write).await["value"]["queued"],
            true
        );
    }
    let writes = spy.writes.lock().unwrap();
    assert_eq!(writes[0].context.as_deref(), Some(""));
    assert_eq!(writes[1].context, None);
}

#[tokio::test]
async fn a_refusal_carries_the_services_sentence() {
    let spy = Arc::new(Spy::default());
    let request = json!({ "sessionId": MEETING, "mic": "yes", "systemAudio": true, "extra": 1 });
    let reply = ask(&spy, channels::START_CAPTURE, request).await;
    assert_eq!(
        reply,
        json!({ "ok": false, "message": "The microphone is in use." })
    );
    // Only `true` is true.
    let start = spy.starts.lock().unwrap()[0].clone();
    assert!(!start.mic && start.system_audio);
}

#[tokio::test]
async fn a_queue_that_is_not_there_does_not_claim_a_meeting() {
    let none = Arc::new(Unavailable);
    let spy = Arc::new(Spy::default());
    let mut services = host(&spy).services().clone();
    services.meetings = none;
    let write = json!({ "sessionId": MEETING, "kind": "session", "context": null, "body": {} });
    let reply = Host::new(services)
        .handle(channels::MEETINGS_WRITE, write)
        .await
        .unwrap();
    assert_eq!(reply["ok"], false);
}

#[tokio::test]
async fn answers_have_the_contracts_shape() {
    let spy = Arc::new(Spy {
        folders: vec!["/a".into(), "relative".into(), "/a".into(), "/b".into()],
        ..Default::default()
    });
    assert_eq!(
        ask(&spy, channels::CAPABILITIES, Value::Null).await["value"],
        json!({ "systemAudio": false, "mic": true, "detection": false, "tray": true, "outbox": false, "connection": false })
    );
    // The contract's word for "this machine holds its own grant".
    let connected = Arc::new(Spy {
        connected: true,
        ..Default::default()
    });
    assert_eq!(
        ask(&connected, channels::CAPABILITIES, Value::Null).await["value"]["connection"],
        true
    );
    assert_eq!(
        ask(&spy, channels::IMESSAGE_STATUS, Value::Null).await["value"],
        json!({ "enabled": false, "permission": "unknown", "lastSyncedAt": null, "lastError": null })
    );
    assert_eq!(
        ask(&spy, channels::IMESSAGE_DOWNLOAD, Value::Null).await["value"],
        json!({ "ok": false, "problem": "not_available" })
    );
    assert_eq!(
        ask(&spy, channels::MACHINE_PICK_FOLDERS, Value::Null).await["value"],
        json!(["/a", "/b"])
    );
    let checked = ask(&spy, channels::SPELLING_CHECK, json!({ "word": "teh" })).await;
    assert_eq!(checked["value"]["suggestions"].as_array().unwrap().len(), 5);
    let phrase = ask(
        &spy,
        channels::SPELLING_CHECK,
        json!({ "word": "two words" }),
    )
    .await;
    assert_eq!(phrase["value"]["misspelled"], false);
}

#[test]
fn events_go_out_as_electron_sent_them() {
    let (channel, payload) = BridgeEvent::Level(AudioLevel {
        mic: 4.0,
        system_audio: f32::NAN,
    })
    .wire();
    assert_eq!(
        (channel, payload),
        (channels::LEVEL, json!({ "mic": 1.0, "systemAudio": 0.0 }))
    );
    assert_eq!(
        BridgeEvent::PendingApproval(None).wire().1,
        json!({ "pending": null })
    );
    assert_eq!(
        BridgeEvent::TrayCommand(TrayCommand::End).wire().1,
        json!("end")
    );
}

#[test]
fn the_menu_bar_names_the_next_meeting_and_opens_only_call_hosts() {
    let upcoming = upcoming_from(&json!({
        "askBeforeMs": 60000,
        "meetings": [
            { "id": "a", "title": "A rather long planning meeting", "startsAt": "2026-01-01T10:10:00.000Z",
              "endsAt": "2026-01-01T11:00:00+00:00", "conferenceUrl": "https://us02web.zoom.us/j/1",
              "attendees": [{ "name": "B", "email": "b@example.com" }, { "name": "no address" }] },
            { "id": "backwards", "startsAt": "2026-01-01T12:00:00Z", "endsAt": "2026-01-01T11:00:00Z" },
        ],
    }));
    assert_eq!(upcoming.meetings.len(), 1);
    assert_eq!(upcoming.meetings_off, None, "an older page says nothing");
    for (said, heard) in [
        (json!(true), Some(true)),
        (json!(false), Some(false)),
        (json!("yes"), None),
    ] {
        assert_eq!(
            upcoming_from(&json!({ "meetingsOff": said })).meetings_off,
            heard
        );
    }
    let start = upcoming.meetings[0].starts_at_ms;
    let next = upcoming.next(start - 10 * 60_000).unwrap();
    assert_eq!(
        next.menu_bar_title(start - 10 * 60_000),
        "A rather long plannin… · 10 min"
    );
    assert_eq!(next.nudge_words(start).1, "Zoom · 2 people");
    assert!(upcoming.next(start - 16 * 60_000).is_none());
    assert!(upcoming
        .nudge_due(start - 60_000, &Default::default())
        .is_some());
    assert!(upcoming
        .nudge_due(start - 60_000, &["a".to_owned()].into())
        .is_none());

    for bad in [
        "http://zoom.us/j/1",
        "https://zoom.us.attacker.invalid/",
        "https://evilzoom.us/",
        &format!("https://user{}zoom.us/", char::from(64)),
        "https://zoom.us:444/",
        "file:///etc/passwd",
    ] {
        assert!(safe_join_url(bad).is_none(), "{bad}");
    }
}

#[test]
fn the_menu_bar_says_what_is_happening() {
    let mut capture = CaptureTray {
        phase: CapturePhase::Recording,
        title: Some("Standup".into()),
        elapsed_ms: 3_723_000,
        ..Default::default()
    };
    let shown = presentation(&capture, 1, Some("Next · 5 min"));
    assert_eq!(shown.icon, TrayIcon::Recording);
    assert_eq!(shown.title, "1:02:03");
    assert_eq!(shown.tooltip, "Recording Standup · 1 waiting to save");
    capture.phase = CapturePhase::Idle;
    assert_eq!(
        presentation(&capture, 0, Some("Next · 5 min")).title,
        "Next · 5 min"
    );
}

#[tokio::test]
async fn the_offline_store_is_asked_only_when_there_is_one() {
    let spy = Arc::new(Spy::default());
    let asked = json!({ "call": "roots" });
    let reply = ask(&spy, channels::OFFLINE_STORE, asked.clone()).await;
    assert_eq!(reply, json!({ "ok": true, "value": asked }));
}
