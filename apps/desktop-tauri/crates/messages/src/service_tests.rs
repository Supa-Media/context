use super::*;
use crate::fixture::Mac;
use crate::test_support::{Gateway, KEPT};
use crate::text::digest_id;
use serde_json::{json, Value};
use tempfile::TempDir;

const ON: Settings = Settings {
    enabled: true,
    pictures: true,
    videos: false,
};
const OFF: Settings = Settings {
    enabled: false,
    ..ON
};

struct App {
    settings: Mutex<Settings>,
    gateway: Option<String>,
    said: Mutex<Vec<Value>>,
}

impl Tokens for Arc<App> {
    async fn token(&self) -> Option<String> {
        Some("cat_fake".to_owned())
    }
}

impl Host for Arc<App> {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn gateway(&self) -> Option<String> {
        self.gateway.clone()
    }
    fn machine(&self) -> Option<String> {
        Some("Sams-Mac.local".to_owned())
    }
    fn status_changed(&self, status: &Status) {
        self.said
            .lock()
            .unwrap()
            .push(serde_json::to_value(status).unwrap());
    }
}

struct Running {
    app: Arc<App>,
    data: TempDir,
    backup: Arc<MessagesBackup<Arc<App>>>,
}

fn start(library: Library, gateway: Option<&Gateway>, settings: Settings) -> Running {
    let app = Arc::new(App {
        settings: Mutex::new(settings),
        gateway: gateway.map(|gateway| gateway.endpoint.clone()),
        said: Mutex::default(),
    });
    let data = tempfile::tempdir().unwrap();
    let backup = MessagesBackup::new(Arc::clone(&app), library, data.path()).unwrap();
    Running { app, data, backup }
}

impl Running {
    fn switch(&self, settings: Settings) {
        *self.app.settings.lock().unwrap() = settings;
        self.backup.reconfigure();
    }
    fn phase(&self) -> Phase {
        self.backup.status().backup.phase
    }
    fn cursor(&self) -> Cursor {
        CursorFile::in_folder(self.data.path()).read()
    }
}

/// Every record posted, in order.
fn records(gateway: &Gateway) -> Vec<Value> {
    let batches = gateway
        .requests()
        .into_iter()
        .filter(|request| request.path.ends_with("/batch"));
    batches
        .flat_map(|request| request.json()["records"].as_array().unwrap().clone())
        .collect()
}

async fn until(what: &str, mut done: impl FnMut() -> bool) {
    for _ in 0..2000 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("never happened: {what}");
}

#[tokio::test]
async fn a_whole_backup_end_to_end() {
    let mac = Mac::new();
    let gateway = Gateway::start(|_| KEPT).await;
    let running = start(mac.library(), Some(&gateway), ON);
    running.backup.pass().await;

    let sent = records(&gateway);
    let of = |kind: &str, field: &str| -> Vec<String> {
        sent.iter()
            .filter(|r| r["kind"] == kind)
            .map(|r| r[field].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(
        of("chat", "id"),
        ["iMessage;+;chat-family", "iMessage;-;+15550100100"]
    );
    // Only people in the chats, never the rest of the address book.
    assert_eq!(of("person", "name"), ["Ada Okafor", "Tomi"]);
    assert_eq!(of("reaction", "target"), ["G2"]);
    assert_eq!(of("message", "id"), ["G1", "G2", "G4", "G5", "G6"]);

    // One file: not the video, the unsent message's, or the path that climbs out.
    let files: Vec<_> = gateway
        .requests()
        .into_iter()
        .filter(|request| request.path.contains("/file/"))
        .collect();
    assert_eq!(files.len(), 1);
    assert_eq!(
        files[0].path,
        format!(
            "/messages/imessage/file/{}/{}",
            digest_id("G6"),
            digest_id("AT-1")
        )
    );
    assert_eq!(files[0].body, b"picture bytes");

    let mut status = serde_json::to_value(running.backup.status()).unwrap();
    assert!(status["lastSyncedAt"].take().is_i64());
    assert_eq!(
        status,
        json!({
            "enabled": true, "permission": "granted", "lastSyncedAt": null, "lastError": null,
            "backup": {
                "phase": "up_to_date", "copiedRows": 6, "totalRows": 6, "reachedBack": 1_792_602_720_000_i64,
                "problem": null, "account": "+1 ••• 4410", "machine": "Sams Mac",
                "files": {"pictures": true, "videos": false, "bytes": 13}
            }
        })
    );

    // Nothing new: a second pass, and a second launch, send nothing.
    let before = gateway.requests().len();
    running.backup.pass().await;
    MessagesBackup::new(Arc::clone(&running.app), mac.library(), running.data.path())
        .unwrap()
        .pass()
        .await;
    assert_eq!(gateway.requests().len(), before);
}

#[tokio::test]
async fn no_status_ever_says_a_text_a_number_or_a_path() {
    let mac = Mac::new();
    let gateway = Gateway::start(|_| KEPT).await;
    let running = start(mac.library(), Some(&gateway), ON);
    running.backup.pass().await;
    let said = Value::from(running.app.said.lock().unwrap().clone()).to_string();
    for private in ["Dinner", "0100100", "0104410", "Ada", "Library", "cat_fake"] {
        assert!(!said.contains(private), "{private}");
    }
}

#[tokio::test]
async fn off_reads_and_sends_nothing() {
    let mac = Mac::new();
    let gateway = Gateway::start(|_| KEPT).await;
    let running = start(mac.library(), Some(&gateway), OFF);
    running.backup.pass().await;
    assert_eq!((running.phase(), gateway.requests().len()), (Phase::Off, 0));
    assert_eq!(running.backup.status().permission, Permission::Unknown);
}

#[tokio::test]
async fn it_says_what_it_is_waiting_for() {
    let mac = Mac::new();
    let unconnected = start(mac.library(), None, ON);
    unconnected.backup.pass().await;
    assert_eq!(unconnected.phase(), Phase::NotConnected);

    let gateway = Gateway::start(|_| KEPT).await;
    let nobody = start(Library::at(&mac.home().join("nobody")), Some(&gateway), ON);
    nobody.backup.pass().await;
    assert_eq!(
        (nobody.phase(), gateway.requests().len()),
        (Phase::NoMessages, 0)
    );
}

#[tokio::test]
async fn a_refusal_stops_it_and_says_why() {
    let mac = Mac::new();
    for (status, problem, again) in [(401, "reconnect", false), (500, "unavailable", true)] {
        let gateway = Gateway::start(move |_| (status, "")).await;
        let running = start(mac.library(), Some(&gateway), ON);
        running.backup.pass().await;
        let backup = serde_json::to_value(running.backup.status()).unwrap()["backup"].clone();
        assert_eq!(
            (&backup["phase"], &backup["problem"]),
            (&json!("stopped"), &json!(problem))
        );
        assert_eq!(running.backup.state().timer.is_some(), again);
        assert_eq!(running.cursor().chats_digest, None);
    }
}

#[tokio::test]
async fn a_database_it_cannot_read_stops_it() {
    let mac = Mac::new();
    mac.chat_db()
        .execute_batch("DROP TABLE chat_handle_join")
        .unwrap();
    let gateway = Gateway::start(|_| KEPT).await;
    let running = start(mac.library(), Some(&gateway), ON);
    running.backup.pass().await;
    assert_eq!(
        running.backup.status().backup.problem,
        Some(Problem::Unreadable)
    );
    assert_eq!(gateway.requests().len(), 0);
}

#[tokio::test]
async fn running_it_copies_at_launch_and_hears_a_new_text() {
    let mac = Mac::new();
    let gateway = Gateway::start(|_| KEPT).await;
    let running = start(mac.library(), Some(&gateway), ON);
    tokio::spawn(Arc::clone(&running.backup).run());
    running.backup.reconfigure();
    until("the first copy", || running.phase() == Phase::UpToDate).await;

    mac.add_text(&mac.chat_db(), 7, "one more", 1, 0);
    until("the new text", || {
        records(&gateway).iter().any(|record| record["id"] == "G7")
    })
    .await;

    // Its own reads touch the folder; they are not news, or it would never rest.
    until("rest", || running.phase() == Phase::UpToDate).await;
    tokio::time::sleep(SETTLE + Duration::from_millis(500)).await;
    assert_eq!(running.backup.state().settled, None);
}

#[tokio::test]
async fn switching_off_ends_a_pass_at_once_and_on_again_carries_on() {
    let mac = Mac::new();
    let slow = Arc::new(AtomicBool::new(true));
    let answers = Arc::clone(&slow);
    let gateway = Gateway::start(move |_| {
        if answers.load(Ordering::Relaxed) {
            (0, "")
        } else {
            KEPT
        }
    })
    .await;
    let running = start(mac.library(), Some(&gateway), ON);
    tokio::spawn(Arc::clone(&running.backup).run());
    running.backup.reconfigure();
    until("a request under way", || !gateway.requests().is_empty()).await;

    running.switch(OFF);
    until("the pass to end", || {
        running.backup.passing.try_lock().is_ok()
    })
    .await;
    assert_eq!((running.phase(), gateway.requests().len()), (Phase::Off, 1));

    slow.store(false, Ordering::Relaxed);
    running.switch(ON);
    until("the copy", || running.phase() == Phase::UpToDate).await;
    assert!(records(&gateway).iter().any(|record| record["id"] == "G1"));
}

#[tokio::test]
async fn forgetting_starts_over() {
    let mac = Mac::new();
    let gateway = Gateway::start(|_| KEPT).await;
    let running = start(mac.library(), Some(&gateway), ON);
    running.backup.pass().await;
    let first = records(&gateway).len();
    running.switch(OFF);
    running.backup.forget().await.unwrap();
    assert_eq!(running.cursor(), Cursor::default());
    assert_eq!(running.backup.status().backup.copied_rows, 0);
    running.switch(ON);
    running.backup.pass().await;
    assert_eq!(records(&gateway).len(), first * 2);
}

#[tokio::test]
async fn one_download_at_a_time_and_only_when_connected() {
    let mac = Mac::new();
    let to = tempfile::tempdir().unwrap();
    let unconnected = start(mac.library(), None, ON);
    assert_eq!(
        unconnected.backup.download(to.path()).await,
        Err(Problem::NotConnected)
    );

    let gateway = Gateway::start(|_| (0, "")).await;
    let running = start(mac.library(), Some(&gateway), OFF);
    let first = tokio::spawn({
        let (backup, to) = (Arc::clone(&running.backup), to.path().to_owned());
        async move { backup.download(&to).await }
    });
    until("the first download", || !gateway.requests().is_empty()).await;
    assert_eq!(running.backup.download(to.path()).await, Err(Problem::Busy));
    first.abort();
    let _ = first.await;
    assert!(!running.backup.downloading.load(Ordering::Relaxed));
}
