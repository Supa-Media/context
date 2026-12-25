//! The meeting recorder and the queue its writes wait in, put together.

use std::sync::{Arc, Mutex, OnceLock, Weak};

use context_connection::{Owner, TokenSource};
use context_desktop_bridge::types::OutboxStatus;
use context_desktop_bridge::BridgeEvent;
use context_meetings::desktop::{Meetings, Parts};
use context_meetings::gateway::{MeetingQueue, QueueStatus, Standing, WriteKind};
use context_outbox::{Event, Grant, Kind, Outbox, Status};
use serde_json::Value;
use tokio::runtime::Handle;

use crate::services::Plumbing;

struct Queue(Arc<Outbox>);

impl MeetingQueue for Queue {
    fn queue(
        &self,
        session_id: &str,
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
            return Err("a meeting write is an object".into());
        };
        self.0
            .queue(session_id, kind, body, context, owner)
            .map_err(|error| error.to_string())
    }

    fn belongs(&self, session_id: &str, owner: Option<&Owner>) -> Result<(), String> {
        let kept = self.0.belongs(session_id, owner);
        kept.map_err(|error| error.to_string())
    }

    fn would_know(&self, started_at_ms: i64) -> bool {
        self.0.would_know(started_at_ms)
    }

    fn request_drain(&self) {
        self.0.request_drain();
    }

    fn drain(&self) {
        self.0.drain();
    }

    fn standing(&self, session_id: &str) -> Standing {
        let session = self.0.session(session_id);
        Standing {
            waiting: session.pending.into(),
            parked: session.parked.map(|parked| (parked.code, parked.message)),
            note_path: session.note_path,
        }
    }

    fn status(&self) -> QueueStatus {
        let Status {
            pending,
            parked,
            last_error,
        } = self.0.status();
        QueueStatus {
            pending,
            parked,
            last_error,
        }
    }
}

/// This computer's grant, read on the queue's own thread, where waiting for a
/// new token is fine.
struct Door {
    runtime: Handle,
    tokens: Arc<dyn TokenSource>,
    last: Mutex<Option<String>>,
}

impl Door {
    fn grant(&self) -> Option<Grant> {
        let credential = self.runtime.block_on(self.tokens.credential())?;
        *self.last.lock().unwrap() = Some(credential.token.clone());
        Some(Grant {
            base_url: credential.base_url,
            scope: Some(credential.scope),
            token: credential.token,
            owner: credential.owner,
        })
    }

    /// The gateway did not take the last token, so it is not handed out again.
    fn turned_away(&self) {
        let last = self.last.lock().unwrap().take();
        if let Some(token) = last {
            self.runtime.block_on(self.tokens.refused(&token));
        }
    }
}

/// Counts and codes only, never a word or a title.
fn note(event: &Event) {
    match event {
        Event::Changed => {}
        Event::Refused(refusal) => eprintln!(
            "[desktop] a meeting write was refused session={} kind={} status={:?} code={} parked={}",
            refusal.session_id,
            refusal.kind.name(),
            refusal.status,
            refusal.code,
            refusal.parked
        ),
        Event::Damaged(_) => {
            eprintln!("[desktop] the meeting queue was damaged; the file was kept beside the new one");
        }
        Event::Misaddressed { rows } => {
            eprintln!("[desktop] left {rows} rows out of a meeting they were not minted for");
        }
        Event::Held { meetings } => {
            eprintln!("[desktop] {meetings} meetings wait on this computer, not this connection's to send");
        }
        Event::NotSaved(why) => {
            eprintln!("[desktop] a sent meeting write could not be marked as sent: {why}");
        }
    }
}

/// Opens the queue in the app's folder and starts sending what is in it.
pub fn open(plumbing: &Plumbing) -> Result<Arc<Meetings>, String> {
    let runtime = tauri::async_runtime::handle().inner().clone();
    let door = Arc::new(Door {
        runtime: runtime.clone(),
        tokens: plumbing.tokens.clone(),
        last: Mutex::default(),
    });
    let held: Arc<OnceLock<Weak<Outbox>>> = Arc::default();
    let (asking, reading, events) = (door.clone(), held.clone(), plumbing.events.clone());
    let outbox = Outbox::open(
        &plumbing.data_dir,
        move || asking.grant(),
        move |event| {
            note(&event);
            if matches!(&event, Event::Refused(refusal) if refusal.status == Some(401)) {
                door.turned_away();
            }
            if let Some(outbox) = reading.get().and_then(Weak::upgrade) {
                events.emit(BridgeEvent::Outbox(counts(outbox.status())));
            }
        },
    )
    .map_err(|error| error.to_string())?;
    let outbox = Arc::new(outbox);
    let _ = held.set(Arc::downgrade(&outbox));
    Meetings::open(Parts {
        runtime,
        data_dir: plumbing.data_dir.clone(),
        settings: plumbing.settings.clone(),
        tokens: plumbing.tokens.clone(),
        events: plumbing.events.clone(),
        queue: Arc::new(Queue(outbox)),
        audio_key: plumbing.audio_key.clone(),
        computer: gethostname::gethostname().to_string_lossy().into_owned(),
        app_version: env!("CARGO_PKG_VERSION").into(),
    })
}

fn counts(status: Status) -> OutboxStatus {
    OutboxStatus {
        pending: status.pending as u32,
        parked: status.parked as u32,
        last_error: status.last_error,
    }
}

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    use async_trait::async_trait;
    use context_connection::Credential;
    use context_desktop_bridge::services::{CapturePhase, CaptureService};
    use context_settings::{SettingsStore, Transcription};
    use serde_json::json;

    use super::*;
    use crate::flags::Flags;

    struct Connected(String);

    #[async_trait]
    impl TokenSource for Connected {
        fn base_url(&self) -> Option<String> {
            Some(self.0.clone())
        }
        fn scope(&self) -> Option<String> {
            Some(context_connection::SCOPE.into())
        }
        async fn token(&self) -> Option<String> {
            Some("fake-token".into())
        }
        async fn credential(&self) -> Option<Credential> {
            Some(Credential {
                base_url: self.0.clone(),
                token: "fake-token".into(),
                scope: context_connection::SCOPE.into(),
                owner: self.owner()?,
            })
        }
        fn owner(&self) -> Option<Owner> {
            Some(Owner::new(&self.0, "one", None))
        }
        async fn refused(&self, _token: &str) {}
    }

    #[derive(Default)]
    struct Page(Mutex<Vec<(&'static str, Value)>>);

    impl context_desktop_bridge::EventSink for Page {
        fn emit(&self, event: BridgeEvent) {
            self.0.lock().unwrap().push(event.wire());
        }
    }

    type Asked = Arc<Mutex<Vec<(String, Value)>>>;

    /// A keychain, as far as the recorder can tell.
    #[derive(Default)]
    struct Keychain(context_connection::MemoryStore);

    impl context_connection::SecretStore for Keychain {
        fn encrypted(&self) -> bool {
            true
        }
        fn load(&self) -> Result<Option<String>, String> {
            self.0.load()
        }
        fn write(&self, value: &str) -> Result<(), String> {
            self.0.write(value)
        }
        fn clear(&self) {
            self.0.clear();
        }
    }

    /// Enough of the gateway to take one meeting. It knows no meeting until its
    /// row arrives, as the real one does. While `away` it hangs up on everyone.
    fn gateway(away: Arc<AtomicBool>) -> (String, Asked) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let asked: Asked = Arc::default();
        let kept = asked.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                if away.load(Ordering::SeqCst) {
                    continue;
                }
                let kept = kept.clone();
                std::thread::spawn(move || {
                    let mut stream = stream.unwrap();
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    let (mut head, mut length) = (String::new(), 0);
                    loop {
                        let mut line = String::new();
                        reader.read_line(&mut line).unwrap();
                        let lower = line.to_lowercase();
                        if let Some(value) = lower.strip_prefix("content-length:") {
                            length = value.trim().parse().unwrap();
                        }
                        if line.trim().is_empty() {
                            break;
                        }
                        head.push_str(&line);
                    }
                    let mut body = vec![0; length];
                    reader.read_exact(&mut body).unwrap();
                    let body: Value = serde_json::from_slice(&body).unwrap_or_default();
                    let path = head.split(' ').nth(1).unwrap_or_default().to_owned();
                    let known = {
                        let mut kept = kept.lock().unwrap();
                        let known = kept.iter().any(|(path, _)| path == "/meetings/sessions");
                        kept.push((path.clone(), body.clone()));
                        known
                    };
                    let allowed = head
                        .to_lowercase()
                        .contains("authorization: bearer fake-token");
                    let (status, answer) = if !allowed {
                        ("401 Unauthorized", json!({}))
                    } else if path.ends_with("/transcribe") && known {
                        let at = body["offsetMs"].clone();
                        (
                            "200 OK",
                            json!({ "segments": [{ "text": "hello", "startMs": at, "endMs": 900 }] }),
                        )
                    } else if path.ends_with("/finalize") {
                        ("200 OK", json!({ "notePath": "inbox/meetings/a.md" }))
                    } else if known || path == "/meetings/sessions" {
                        ("200 OK", json!({}))
                    } else {
                        ("404 Not Found", json!({ "error": "meeting_not_found" }))
                    };
                    let answer = answer.to_string();
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}",
                        answer.len()
                    );
                });
            }
        });
        (address, asked)
    }

    fn assert_both_sides_then_the_note(asked: &[(String, Value)]) {
        let mut sides: Vec<_> = asked
            .iter()
            .filter(|(path, _)| path.ends_with("/segments"))
            .flat_map(|(_, body)| body["segments"].as_array().unwrap())
            .map(|segment| segment["channel"].as_str().unwrap())
            .collect();
        sides.sort_unstable();
        sides.dedup();
        assert_eq!(sides, ["mic", "system"]);
        let paths: Vec<_> = asked.iter().map(|(path, _)| path).collect();
        let notes = paths.iter().filter(|path| path.ends_with("/finalize"));
        assert_eq!(notes.count(), 1, "{paths:?}");
        assert!(paths.last().unwrap().ends_with("/finalize"), "{paths:?}");
    }

    /// The whole path on real devices: menu bar to note. Needs a microphone and
    /// something playing, so it is run by hand or by a job that has both.
    #[test]
    #[ignore = "records from this computer's real devices"]
    fn a_meeting_goes_from_the_menu_bar_to_a_note() {
        let folder = tempfile::tempdir().unwrap();
        let away = Arc::new(AtomicBool::new(false));
        let (address, asked) = gateway(away.clone());
        let settings = Arc::new(SettingsStore::open(folder.path()));
        settings
            .update(|settings| {
                settings.capture_enabled = true;
                settings.transcription = Transcription::Cloud;
            })
            .unwrap();
        let page = Arc::new(Page::default());
        let meetings = open(&Plumbing {
            flags: Flags::read(
                ["--fake-signals".to_owned()].into_iter(),
                |_| None,
                "lc.context.desktop",
            )
            .unwrap(),
            data_dir: folder.path().into(),
            settings,
            tokens: Arc::new(Connected(address)),
            machine_grant: Arc::<context_connection::MemoryStore>::default(),
            audio_key: Arc::<Keychain>::default(),
            events: page.clone(),
        })
        .unwrap();

        tauri::async_runtime::block_on(meetings.record_from_tray(None)).unwrap();
        std::thread::sleep(Duration::from_secs(4));
        assert_eq!(meetings.tray().phase, CapturePhase::Recording);
        tauri::async_runtime::block_on(meetings.end_from_tray()).unwrap();
        assert_eq!(meetings.tray().phase, CapturePhase::Idle);

        let began = Instant::now();
        let queue = |count| {
            context_desktop_bridge::services::MeetingsService::outbox(&*meetings).pending == count
        };
        while !queue(0) {
            assert!(began.elapsed() < Duration::from_secs(20), "never sent");
            std::thread::sleep(Duration::from_millis(50));
        }
        {
            let asked = asked.lock().unwrap();
            assert_eq!(
                asked[0].0, "/meetings/sessions",
                "the row goes before the sound"
            );
            assert_both_sides_then_the_note(&asked);
            assert_eq!(asked.last().unwrap().1["segmentCount"], 2);
        }

        // The same again, with nobody answering until after the meeting.
        asked.lock().unwrap().clear();
        away.store(true, Ordering::SeqCst);
        tauri::async_runtime::block_on(meetings.record_from_tray(None)).unwrap();
        std::thread::sleep(Duration::from_secs(4));
        tauri::async_runtime::block_on(meetings.end_from_tray()).unwrap();
        std::thread::sleep(Duration::from_secs(1));
        assert!(asked.lock().unwrap().is_empty());
        away.store(false, Ordering::SeqCst);
        let began = Instant::now();
        let filed = || {
            let asked = asked.lock().unwrap();
            asked.iter().any(|(path, _)| path.ends_with("/finalize"))
        };
        while !filed() {
            assert!(began.elapsed() < Duration::from_secs(90), "never filed");
            context_desktop_bridge::services::MeetingsService::drain(&*meetings);
            std::thread::sleep(Duration::from_millis(500));
        }
        assert_both_sides_then_the_note(&asked.lock().unwrap());
        let left = std::fs::read_dir(folder.path().join("meeting-audio"));
        assert_eq!(left.unwrap().count(), 0, "sent audio stays on the computer");

        let told = page.0.lock().unwrap();
        for channel in [
            "context:on-level",
            "context:on-segment",
            "context:on-capture-state",
            "context:on-outbox",
        ] {
            assert!(told.iter().any(|(name, _)| *name == channel), "{channel}");
        }
    }
}
