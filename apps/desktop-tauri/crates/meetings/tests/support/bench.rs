//! A whole service on a pretend machine.

use std::sync::{Arc, Mutex};

use context_meetings::collect::{Collectors, Refused, Windows};
use context_meetings::consent::MeetingSettings;
use context_meetings::detect::{CalendarEvent, WindowSignal};
use context_meetings::protocol::Channel;
use context_meetings::service::Host;
use context_meetings::Service;

use super::World;

/// What the machine shows the detector.
#[derive(Default)]
pub struct Desk(Mutex<Vec<WindowSignal>>);

impl Desk {
    pub fn call(&self, open: bool) {
        *self.0.lock().unwrap() = if open {
            vec![WindowSignal {
                app: "Arc".into(),
                title: "Weekly".into(),
                url: Some("https://meet.google.com/abc-defg-hij".into()),
                focused: true,
            }]
        } else {
            vec![]
        };
    }
}

impl Collectors for Desk {
    fn processes(&self) -> Result<Vec<String>, Refused> {
        Ok(vec![])
    }
    fn windows(&self) -> Result<Windows, Refused> {
        Ok(Windows {
            windows: self.0.lock().unwrap().clone(),
            tab_url_refusals: 0,
        })
    }
    fn microphone_in_use(&self) -> Result<bool, Refused> {
        Ok(false)
    }
    fn calendar(&self, _: i64) -> Result<Vec<CalendarEvent>, Refused> {
        Ok(vec![])
    }
}

pub struct Bench {
    pub world: World,
    pub settings: Arc<Mutex<MeetingSettings>>,
    pub desk: Arc<Desk>,
    pub service: Arc<Service>,
    pub folder: tempfile::TempDir,
}

pub fn bench() -> Bench {
    bench_with((true, true))
}

pub fn bench_with(audio: (bool, bool)) -> Bench {
    let world = World::new();
    let folder = tempfile::tempdir().unwrap();
    let settings = Arc::new(Mutex::new(MeetingSettings {
        capture_enabled: true,
        transcription: "cloud".into(),
        ..MeetingSettings::default()
    }));
    let desk = Arc::new(Desk::default());
    let read = settings.clone();
    let host = Host {
        settings: Arc::new(move || read.lock().unwrap().clone()),
        collectors: Some(desk.clone()),
        audio,
    };
    let service = Service::new(host, world.deps(folder.path()));
    Bench {
        world,
        settings,
        desk,
        service,
        folder,
    }
}

pub const BOTH: [Channel; 2] = [Channel::Mic, Channel::System];
