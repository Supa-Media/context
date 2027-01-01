//! A machine with no sound card, a gateway with no network, and a disk that is
//! real.
#![allow(dead_code)]

pub mod bench;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use context_connection::{Credential, Owner};
use context_meetings::controller::Deps;
use context_meetings::gateway::{
    Gateway, Http, HttpReply, MeetingQueue, QueueStatus, Standing, WriteKind,
};
use context_meetings::protocol::{Channel, MeetingDevice};
use context_meetings::transcribe::Patience;
use context_meetings::Event;
use context_recordings::audio::{AudioBackend, Health, InputDevice, OpenInput, Timing};
use context_recordings::permissions::{PermissionStatus, Permissions};
use rtrb::{Producer, RingBuffer};
use serde_json::{json, Value};

pub const RATE: u32 = 16_000;
pub const TOKEN: &str = "fake-token-for-tests";

pub fn quick() -> Timing {
    Timing {
        tick: Duration::from_millis(2),
        level: Duration::from_millis(10),
        level_heartbeat: Duration::from_millis(50),
        health: Duration::from_millis(10),
        // Long enough that a busy test machine is not taken for a dead device.
        stall: Duration::from_secs(1),
        give_up: Duration::from_secs(2),
        silent_checks: 5,
    }
}

pub fn eventually(what: &str, mut ready: impl FnMut() -> bool) {
    let began = Instant::now();
    while !ready() {
        assert!(
            began.elapsed() < Duration::from_secs(10),
            "never happened: {what}"
        );
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[derive(Default)]
pub struct Sound {
    producer: Option<Producer<f32>>,
    pub opens: usize,
    pub open_now: bool,
    pub refuses_to_open: bool,
    pub gone: bool,
    pub others_playing: bool,
    /// Another way to this sound: none, or whether it opens.
    pub other_way: Option<bool>,
    pub other_tries: usize,
    /// The open device came by the other way.
    pub by_other: bool,
}

/// Each channel's device, worked by hand.
#[derive(Clone, Default)]
pub struct Machine(Arc<Mutex<HashMap<Channel, Sound>>>);

impl Machine {
    pub fn with<T>(&self, channel: Channel, edit: impl FnOnce(&mut Sound) -> T) -> T {
        edit(self.0.lock().unwrap().entry(channel).or_default())
    }

    /// Deliver this much audio at once.
    pub fn play(&self, channel: Channel, ms: usize, loudness: f32) {
        let mut left = ms * RATE as usize / 1000;
        let mut heard = Instant::now();
        while left > 0 {
            assert!(
                heard.elapsed() < Duration::from_secs(10),
                "nobody is listening"
            );
            let sent = self.with(channel, |sound| {
                let Some(producer) = sound.producer.as_mut() else {
                    return 0;
                };
                let count = producer.slots().min(left);
                for at in 0..count {
                    let _ = producer.push(if at % 40 < 20 { loudness } else { -loudness });
                }
                count
            });
            left -= sent;
            if sent > 0 {
                heard = Instant::now();
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    /// Keep delivering near silence, as a room does, until dropped.
    pub fn humming(&self, channels: &[Channel]) -> Humming {
        let (machine, channels) = (self.clone(), channels.to_vec());
        let (stop, stopped) = std::sync::mpsc::channel::<()>();
        std::thread::spawn(move || {
            while stopped.recv_timeout(Duration::from_millis(5))
                == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
            {
                for channel in &channels {
                    machine.with(*channel, |sound| {
                        if let Some(producer) = sound.producer.as_mut() {
                            (0..80).for_each(|_| _ = producer.push(0.000_1));
                        }
                    });
                }
            }
        });
        Humming(stop)
    }
}

pub struct Humming(std::sync::mpsc::Sender<()>);

struct Device(Machine, Channel);

impl InputDevice for Device {
    fn health(&mut self) -> Health {
        self.0.with(self.1, |sound| {
            if sound.gone {
                Health::Reopen
            } else {
                Health::Good
            }
        })
    }

    fn others_playing(&mut self) -> bool {
        self.0.with(self.1, |sound| sound.others_playing)
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        self.0.with(self.1, |sound| {
            sound.open_now = false;
            sound.producer = None;
        });
    }
}

impl AudioBackend for Machine {
    fn open(&self, channel: Channel) -> Result<OpenInput, String> {
        self.with(channel, |sound| {
            sound.opens += 1;
            if sound.refuses_to_open {
                return Err("driver says no: kAudioHardwareNotRunningError".into());
            }
            let (producer, samples) = RingBuffer::new(RATE as usize * 4);
            sound.producer = Some(producer);
            sound.open_now = true;
            sound.by_other = false;
            Ok(OpenInput {
                rate: RATE,
                samples,
                device: Box::new(Device(self.clone(), channel)),
            })
        })
    }

    fn open_other(&self, channel: Channel) -> Option<Result<OpenInput, String>> {
        let opens = self.with(channel, |sound| {
            sound.other_tries += usize::from(sound.other_way.is_some());
            sound.other_way
        })?;
        Some(if opens {
            self.open(channel).inspect(|_| {
                self.with(channel, |sound| sound.by_other = true);
            })
        } else {
            Err("not that way either".into())
        })
    }
}

pub struct Allowed(pub Mutex<PermissionStatus>, pub Mutex<usize>);

impl Permissions for Allowed {
    fn microphone(&self) -> PermissionStatus {
        *self.0.lock().unwrap()
    }
    fn request_microphone(&self) -> PermissionStatus {
        *self.1.lock().unwrap() += 1;
        PermissionStatus::Granted
    }
}

/// Somebody's connection. The same name twice is the same person, and another
/// number is another time they connected.
pub fn person(name: &str, connection: u8) -> Owner {
    let client = format!("{name}-{connection}");
    Owner::new("https://gateway.example", &client, Some(name))
}

/// Whether this machine is connected, whether a token can be had now, and whose
/// connection it is, with their token.
pub struct Connected(pub Mutex<bool>, pub Mutex<bool>, pub Mutex<(Owner, String)>);

impl Connected {
    pub fn becomes(&self, owner: Owner, token: &str) {
        *self.2.lock().unwrap() = (owner, token.into());
    }
}

impl Gateway for Connected {
    fn connected(&self) -> bool {
        *self.0.lock().unwrap()
    }
    fn owner(&self) -> Option<Owner> {
        self.connected().then(|| self.2.lock().unwrap().0.clone())
    }
    fn credential(&self) -> Option<Credential> {
        let good = self.connected() && *self.1.lock().unwrap();
        let (owner, token) = self.2.lock().unwrap().clone();
        good.then(|| Credential {
            base_url: "https://gateway.example".into(),
            token,
            scope: context_connection::SCOPE.into(),
            owner,
        })
    }
    fn refused(&self, _: &str) {}
}

pub struct Post {
    pub url: String,
    pub token: String,
    pub body: Value,
}

type Answer = Box<dyn Fn(&Value) -> (u16, Value) + Send + Sync>;

/// Answers every piece with one segment unless told otherwise.
pub struct Whisper {
    pub posts: Mutex<Vec<Post>>,
    pub answer: Mutex<Answer>,
    held: Mutex<bool>,
    offline: Mutex<bool>,
    /// Tries that got no answer.
    pub missed: AtomicUsize,
    freed: Condvar,
}

impl Default for Whisper {
    fn default() -> Self {
        Self {
            posts: Mutex::default(),
            answer: Mutex::new(Box::new(|body| {
                let words = format!("words from {}", body["chunkId"].as_str().unwrap());
                (
                    200,
                    json!({ "segments": [{ "id": "theirs", "text": words, "startMs": body["offsetMs"], "endMs": 5 }] }),
                )
            })),
            held: Mutex::new(false),
            offline: Mutex::new(false),
            missed: AtomicUsize::new(0),
            freed: Condvar::new(),
        }
    }
}

impl Whisper {
    pub fn answers(&self, answer: impl Fn(&Value) -> (u16, Value) + Send + Sync + 'static) {
        *self.answer.lock().unwrap() = Box::new(answer);
    }
    /// Hold every answer back, as a slow network would.
    pub fn hold(&self, held: bool) {
        *self.held.lock().unwrap() = held;
        self.freed.notify_all();
    }
    /// No answer at all, as with no network.
    pub fn offline(&self, offline: bool) {
        *self.offline.lock().unwrap() = offline;
    }
    pub fn count(&self) -> usize {
        self.posts.lock().unwrap().len()
    }
}

impl Http for Whisper {
    fn post_json(
        &self,
        url: &str,
        token: &str,
        body: &[u8],
        _: Duration,
    ) -> Result<HttpReply, String> {
        if *self.offline.lock().unwrap() {
            self.missed.fetch_add(1, Ordering::SeqCst);
            return Err("the network is unreachable".into());
        }
        let body: Value = serde_json::from_slice(body).unwrap();
        self.posts.lock().unwrap().push(Post {
            url: url.into(),
            token: token.into(),
            body: body.clone(),
        });
        drop(
            self.freed
                .wait_while(self.held.lock().unwrap(), |held| *held)
                .unwrap(),
        );
        let (status, answer) = self.answer.lock().unwrap()(&body);
        Ok(HttpReply {
            status,
            body: answer.to_string().into_bytes(),
        })
    }
}

#[derive(Default)]
pub struct Outbox {
    pub writes: Mutex<Vec<(String, WriteKind, Value)>>,
    /// The workspace each write was for.
    pub contexts: Mutex<Vec<Option<String>>>,
    /// Whose each write was said to be.
    pub owners: Mutex<Vec<Option<Owner>>>,
    pub drains: Mutex<usize>,
    /// Kinds of write the disk has no room for.
    pub no_room: Mutex<Vec<WriteKind>>,
    pub standing: Mutex<Standing>,
}

impl Outbox {
    pub fn of(&self, kind: WriteKind) -> Vec<Value> {
        let writes = self.writes.lock().unwrap();
        writes
            .iter()
            .filter(|(_, wrote, _)| *wrote == kind)
            .map(|(.., body)| body.clone())
            .collect()
    }
}

impl MeetingQueue for Outbox {
    fn queue(
        &self,
        id: &str,
        kind: WriteKind,
        body: Value,
        context: Option<&str>,
        owner: Option<&Owner>,
    ) -> Result<(), String> {
        if self.no_room.lock().unwrap().contains(&kind) {
            return Err("no space left on device".into());
        }
        self.contexts.lock().unwrap().push(context.map(Into::into));
        self.owners.lock().unwrap().push(owner.cloned());
        self.writes.lock().unwrap().push((id.into(), kind, body));
        Ok(())
    }
    fn belongs(&self, _: &str, _: Option<&Owner>) -> Result<(), String> {
        Ok(())
    }
    fn would_know(&self, _: i64) -> bool {
        true
    }
    fn request_drain(&self) {
        *self.drains.lock().unwrap() += 1;
    }
    fn drain(&self) {
        *self.drains.lock().unwrap() += 1;
    }
    fn standing(&self, _: &str) -> Standing {
        self.standing.lock().unwrap().clone()
    }
    fn status(&self) -> QueueStatus {
        QueueStatus::default()
    }
}

/// Everything one meeting needs, with a handle on each part.
#[derive(Clone)]
pub struct World {
    pub machine: Machine,
    pub permissions: Arc<Allowed>,
    pub gateway: Arc<Connected>,
    pub whisper: Arc<Whisper>,
    pub outbox: Arc<Outbox>,
    pub events: Arc<Mutex<Vec<Event>>>,
    /// What the keychain holds.
    pub key: Arc<Mutex<Option<[u8; 32]>>>,
}

impl World {
    pub fn new() -> Self {
        Self {
            machine: Machine::default(),
            permissions: Arc::new(Allowed(
                Mutex::new(PermissionStatus::Granted),
                Mutex::default(),
            )),
            gateway: Arc::new(Connected(
                Mutex::new(true),
                Mutex::new(true),
                Mutex::new((person("ana", 1), TOKEN.into())),
            )),
            whisper: Arc::default(),
            outbox: Arc::default(),
            events: Arc::default(),
            key: Arc::new(Mutex::new(Some([7; 32]))),
        }
    }

    pub fn deps(&self, data_dir: &Path) -> Deps {
        let (events, key) = (self.events.clone(), self.key.clone());
        Deps {
            backend: Arc::new(self.machine.clone()),
            permissions: self.permissions.clone(),
            gateway: self.gateway.clone(),
            http: self.whisper.clone(),
            queue: self.outbox.clone(),
            device: MeetingDevice {
                platform: "linux".into(),
                name: "test".into(),
                app_version: "0.0.0".into(),
            },
            audio_key: Arc::new(move || *key.lock().unwrap()),
            data_dir: data_dir.into(),
            events: Arc::new(move |event| events.lock().unwrap().push(event)),
            timing: quick(),
            patience: Patience {
                not_yet: Duration::from_millis(100),
                refused: Duration::from_millis(1_500),
            },
        }
    }

    pub fn explained(&self) -> Vec<&'static str> {
        let events = self.events.lock().unwrap();
        events
            .iter()
            .filter_map(|event| {
                if let Event::Explain(why) = event {
                    Some(*why)
                } else {
                    None
                }
            })
            .collect()
    }
}

/// Every file under a folder, with what is in it.
pub fn files(folder: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut found = vec![];
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            found.extend(files(&path));
        } else if let Ok(bytes) = fs::read(&path) {
            found.push((path, bytes));
        }
    }
    found
}
