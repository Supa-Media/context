use std::sync::{Arc, Mutex};

use context_settings::*;
use serde_json::{json, Value};

#[test]
fn an_electron_file_is_read_and_written_back_in_its_own_shape() {
    let dir = tempfile::tempdir().unwrap();
    let electron = json!({
        "version": 1, "detectionEnabled": true, "captureEnabled": true, "askBeforeEveryMeeting": false,
        "blocklist": ["com.example.bank"], "imessageEnabled": false, "messagesBackup": false,
        "messagesBackupPictures": false, "messagesBackupVideos": true, "machineEnabled": true, "stayAwake": true,
        "transcription": "cloud", "gatewayEndpoint": "https://gateway.example/mcp",
        "gatewayBaseUrl": "https://gateway.example", "deviceName": "Studio",
    });
    let path = dir.path().join("settings.json");
    std::fs::write(&path, electron.to_string()).unwrap();
    let store = SettingsStore::open(dir.path());
    store.update(|_| {}).unwrap();
    let back: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(back, electron);

    store.update(|s| s.meetings_off = true).unwrap();
    assert!(SettingsStore::open(dir.path()).get().meetings_off);
    store.update(|s| s.meetings_off = false).unwrap();
    assert!(!SettingsStore::open(dir.path()).get().meetings_off);
}

#[test]
fn a_bad_file_records_nothing_and_still_asks() {
    for raw in [
        Value::Null,
        json!([]),
        json!({ "version": 1, "askBeforeEveryMeeting": "no", "captureEnabled": "yes" }),
    ] {
        let settings = Settings::normalize(&raw);
        assert!(settings.ask_before_every_meeting && !settings.capture_enabled);
        assert_eq!(settings.transcription, Transcription::OnDevice);
    }
    let newer = Settings::normalize(
        &json!({ "version": 9, "blocklist": ["a", "a", " "], "captureEnabled": true }),
    );
    assert_eq!(newer.blocklist, ["a"]);
    assert!(!newer.capture_enabled);
}

#[test]
fn an_authorization_code_is_never_sent_in_the_clear() {
    for bad in [
        "http://mcp.context.lc/mcp",
        "https://user:pw@example.com/mcp",
        "http://127.0.0.1.attacker.invalid",
    ] {
        let settings = Settings::normalize(&json!({ "version": 1, "gatewayEndpoint": bad }));
        assert_eq!(settings.gateway_endpoint, DEFAULT_GATEWAY_ENDPOINT);
    }
}

#[test]
fn changes_are_written_privately_and_announced() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::open(&dir.path().join("new"));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();
    store.on_change(move |s| sink.lock().unwrap().push(s.machine_enabled));
    store.update(|s| s.machine_enabled = true).unwrap();
    assert_eq!(*seen.lock().unwrap(), [true]);
    #[cfg_attr(not(unix), allow(unused_variables))]
    let path = dir.path().join("new/settings.json");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    assert!(
        SettingsStore::open(&dir.path().join("new"))
            .get()
            .machine_enabled
    );
}

#[test]
fn new_mac_watches_for_calls_without_enabling_capture_or_automation() {
    let dir = tempfile::tempdir().unwrap();
    let store = SettingsStore::open(dir.path());
    assert!(store.get().watch_calls());
    assert!(!store.get().capture_enabled && !store.get().detection_enabled);
    store.update(|s| s.set_watch_calls(false)).unwrap();
    assert!(!SettingsStore::open(dir.path()).get().watch_calls());
    assert!(!Settings::normalize(&json!({"version":1,"detectionEnabled":false})).watch_calls());
}
