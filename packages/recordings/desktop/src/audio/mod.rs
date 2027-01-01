//! Holding the inputs open, and turning what they hear into pieces.
//!
//! One thread owns the devices for the life of a meeting. Device callbacks only
//! copy samples into a lock-free ring; this thread does everything else, and
//! nothing it does waits on the network.

pub mod chunk;
#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;
pub mod resample;
#[cfg(target_os = "macos")]
pub mod screen_capture;
#[cfg(windows)]
pub mod windows;

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use rtrb::Consumer;
use serde::Serialize;

pub use chunk::AudioFrame;
use chunk::Chunker;

use crate::protocol::Channel;

/// One open device. Dropping it closes the device.
pub struct OpenInput {
    pub rate: u32,
    /// Mono samples, written by the device's own thread.
    pub samples: Consumer<f32>,
    pub device: Box<dyn InputDevice>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Health {
    Good,
    /// The device went away or changed: close it and open the current one.
    Reopen,
    /// Trying again will not help.
    Refused(String),
}

pub trait InputDevice {
    /// Asked about once a second.
    fn health(&mut self) -> Health;

    /// Is another app playing sound right now? Only asked of system audio, to
    /// tell a call this app is not allowed to hear from a quiet room.
    fn others_playing(&mut self) -> bool {
        false
    }
}

/// The operating system's half. Called only from the recording thread.
pub trait AudioBackend: Send + Sync + 'static {
    fn open(&self, channel: Channel) -> Result<OpenInput, String>;

    /// Another way to the same sound, for when the usual one opens and then only
    /// says nothing. `None` when there is none, or using it would ask the person
    /// for something. It answers within a few seconds: the microphone waits.
    fn open_other(&self, _channel: Channel) -> Option<Result<OpenInput, String>> {
        None
    }
}

/// The backend for this machine.
pub fn system_backend() -> Arc<dyn AudioBackend> {
    #[cfg(target_os = "macos")]
    return Arc::new(macos::CoreAudio);
    #[cfg(target_os = "linux")]
    return Arc::new(linux::PulseAudio::default());
    #[cfg(windows)]
    return Arc::new(windows::Wasapi);
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        struct Unsupported;
        impl AudioBackend for Unsupported {
            fn open(&self, _: Channel) -> Result<OpenInput, String> {
                Err("recording is not built for this system yet".into())
            }
        }
        Arc::new(Unsupported)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Level {
    pub mic: f64,
    pub system_audio: f64,
}

#[derive(Debug)]
pub enum RecorderEvent {
    Frame(AudioFrame),
    Checkpoint(AudioFrame),
    Level(Level),
    /// This Mac stopped handing over its own sound. The microphone carries on.
    SystemLost,
    /// Other apps are playing and only exact silence arrives. A refused tap
    /// does this, with no error; so does a call where nobody speaks.
    SystemSilent,
    /// Sound arrived after `SystemSilent`.
    SystemHeard,
    /// The microphone is gone and did not come back.
    Died(String),
}

pub type RecorderSink = Arc<dyn Fn(RecorderEvent) + Send + Sync>;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Summary {
    pub recorded_ms: u64,
    pub frames: u64,
}

/// Timings, so a test does not wait out a real stall.
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    pub tick: Duration,
    pub level: Duration,
    pub level_heartbeat: Duration,
    pub health: Duration,
    /// An open device that delivers nothing for this long is opened again.
    pub stall: Duration,
    /// How long a channel may stay down before it is given up.
    pub give_up: Duration,
    /// Health checks of exact silence, while others play, before the tap is
    /// rebuilt. After twice as many the person is told.
    pub silent_checks: u32,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            tick: Duration::from_millis(40),
            level: Duration::from_millis(100),
            level_heartbeat: Duration::from_secs(1),
            health: Duration::from_secs(1),
            stall: Duration::from_secs(5),
            give_up: Duration::from_secs(20),
            silent_checks: 15,
        }
    }
}

enum Command {
    Pause(Sender<()>),
    Resume(Sender<()>),
    Stop(Sender<Summary>),
}

const CLOSED: u8 = 0;
const RECORDING: u8 = 1;
const PAUSED: u8 = 2;

/// The device half of a meeting. One at a time.
pub struct Recorder {
    backend: Arc<dyn AudioBackend>,
    timing: Timing,
    state: Arc<AtomicU8>,
    running: Mutex<Option<(Sender<Command>, JoinHandle<()>)>>,
}

impl Recorder {
    pub fn new(backend: Arc<dyn AudioBackend>, timing: Timing) -> Self {
        Self {
            backend,
            timing,
            state: Arc::new(AtomicU8::new(CLOSED)),
            running: Mutex::new(None),
        }
    }

    /// True exactly while sound is being kept. Drives the visible indicator.
    pub fn capturing(&self) -> bool {
        self.state.load(Ordering::SeqCst) == RECORDING
    }

    /// Open the inputs. Answers which channels really opened.
    ///
    /// System audio that will not open costs that channel; a microphone that
    /// will not open costs the meeting.
    pub fn start(&self, channels: &[Channel], sink: RecorderSink) -> Result<Vec<Channel>, String> {
        self.start_with_engine(channels, sink, false)
    }

    pub fn start_with_engine(
        &self,
        channels: &[Channel],
        sink: RecorderSink,
        local: bool,
    ) -> Result<Vec<Channel>, String> {
        let mut running = self.running.lock().unwrap();
        if running.is_some() {
            return Err("recorder already started".into());
        }
        let (commands, inbox) = mpsc::channel();
        let (ready, opened) = mpsc::channel();
        let (backend, timing, state) = (self.backend.clone(), self.timing, self.state.clone());
        let wanted = channels.to_vec();
        let thread = std::thread::Builder::new()
            .name("meeting-audio".into())
            .spawn(move || {
                run(
                    &*backend, &wanted, local, timing, &state, &sink, &inbox, &ready,
                )
            })
            .map_err(|error| error.to_string())?;
        let answer = opened
            .recv()
            .unwrap_or_else(|_| Err("the recorder stopped while opening".into()));
        match answer {
            Ok(channels) => {
                *running = Some((commands, thread));
                Ok(channels)
            }
            Err(error) => {
                let _ = thread.join();
                Err(error)
            }
        }
    }

    fn ask<T>(&self, command: impl FnOnce(Sender<T>) -> Command) -> Option<T> {
        let running = self.running.lock().unwrap();
        let (reply, answer) = mpsc::channel();
        running.as_ref()?.0.send(command(reply)).ok()?;
        answer.recv().ok()
    }

    pub fn pause(&self) {
        self.ask(Command::Pause);
    }

    pub fn resume(&self) {
        self.ask(Command::Resume);
    }

    /// Close the inputs, then hand over the last piece. Safe to call twice.
    pub fn stop(&self) -> Summary {
        let summary = self.ask(Command::Stop).unwrap_or_default();
        if let Some((_, thread)) = self.running.lock().unwrap().take() {
            let _ = thread.join();
        }
        summary
    }
}

// Dropping a `Recorder` drops its commands, which ends the thread. Nothing here
// waits for it: the last owner can be a callback on that very thread.

/// Which way a channel is opened.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Route {
    Usual,
    /// The usual way went silent while others played. Kept for the rest of the
    /// meeting, because a quiet call would otherwise go back to a refused tap.
    Other,
    /// The other way never opened, and is not asked again.
    OnlyUsual,
}

struct Line {
    channel: Channel,
    route: Route,
    /// The other way has opened in this meeting, so a failure of it is a hiccup.
    other_worked: bool,
    input: Option<OpenInput>,
    chunker: Chunker,
    last_heard: Instant,
    last_try: Instant,
    /// Anything but exact zero since the last health check.
    sound: bool,
    silent_checks: u32,
    said_silent: bool,
}

impl Line {
    fn new(channel: Channel, input: OpenInput) -> Self {
        let now = Instant::now();
        let chunker = Chunker::new(channel, input.rate);
        Self {
            channel,
            route: Route::Usual,
            other_worked: false,
            input: Some(input),
            chunker,
            last_heard: now,
            last_try: now,
            sound: false,
            silent_checks: 0,
            said_silent: false,
        }
    }

    /// Move everything the device has delivered. `keep` is false while paused.
    fn drain(&mut self, keep: bool, frames: &mut Vec<AudioFrame>) {
        let Some(input) = &mut self.input else { return };
        let waiting = input.samples.slots();
        let Ok(chunk) = input.samples.read_chunk(waiting) else {
            return;
        };
        if waiting > 0 {
            self.last_heard = Instant::now();
            let (first, second) = chunk.as_slices();
            self.sound |= first.iter().chain(second).any(|sample| *sample != 0.0);
            if keep {
                self.chunker.push(first, frames);
                self.chunker.push(second, frames);
            }
        }
        chunk.commit_all();
    }

    /// Watch for a tap that only ever says nothing.
    fn listen_for_silence(&mut self, timing: &Timing, sink: &RecorderSink) {
        if std::mem::take(&mut self.sound) {
            self.silent_checks = 0;
            if std::mem::take(&mut self.said_silent) {
                sink(RecorderEvent::SystemHeard);
            }
            return;
        }
        if !self
            .input
            .as_mut()
            .is_some_and(|input| input.device.others_playing())
        {
            return;
        }
        self.silent_checks += 1;
        // A tap can go quiet for good in the middle of a call, or be refused
        // without a word. `tend` opens it again, the other way if there is one.
        if self.silent_checks.is_multiple_of(timing.silent_checks) {
            self.input = None;
            if self.route == Route::Usual {
                self.route = Route::Other;
            }
        }
        if self.silent_checks >= 2 * timing.silent_checks && !self.said_silent {
            self.said_silent = true;
            sink(RecorderEvent::SystemSilent);
        }
    }

    fn open(&mut self, backend: &dyn AudioBackend) -> Result<OpenInput, String> {
        if self.route == Route::Other {
            match backend.open_other(self.channel) {
                Some(Ok(input)) => {
                    self.other_worked = true;
                    log::info!(
                        "[capture] system audio was silent, so it is recorded the other way"
                    );
                    return Ok(input);
                }
                Some(Err(why)) => {
                    log::warn!("[capture] the other way to system audio failed: {why}");
                    // After it has worked, the next silence tries it again.
                    if !self.other_worked {
                        self.route = Route::OnlyUsual;
                    }
                }
                None => self.route = Route::Usual,
            }
        }
        backend.open(self.channel)
    }

    /// Look after the device. `Err` when the channel is to be given up.
    fn tend(&mut self, backend: &dyn AudioBackend, timing: &Timing) -> Result<(), String> {
        let silent = self.last_heard.elapsed();
        if let Some(input) = &mut self.input {
            match input.device.health() {
                Health::Refused(why) => {
                    self.input = None;
                    return Err(why);
                }
                Health::Good if silent < timing.stall => return Ok(()),
                Health::Good if self.last_try.elapsed() < timing.stall => {}
                _ => self.input = None,
            }
        }
        if silent >= timing.give_up {
            self.input = None;
            return Err("the input stopped delivering sound and did not come back".into());
        }
        if self.input.is_none() {
            self.last_try = Instant::now();
            if let Ok(input) = self.open(backend) {
                self.chunker.set_rate(input.rate);
                self.input = Some(input);
            }
        }
        Ok(())
    }
}

fn open_all(backend: &dyn AudioBackend, wanted: &[Channel]) -> Result<Vec<Line>, String> {
    let mut lines = Vec::new();
    for channel in wanted {
        match backend.open(*channel) {
            Ok(input) => lines.push(Line::new(*channel, input)),
            Err(why) if *channel == Channel::System => {
                log::warn!("[capture] no system audio: {why}")
            }
            Err(why) => return Err(why),
        }
    }
    if lines.is_empty() {
        return Err("no audio could be opened".into());
    }
    Ok(lines)
}

/// Session time: what was recorded, without pauses or a sleeping machine.
struct Clock {
    banked: Duration,
    since: Option<Instant>,
}

impl Clock {
    fn elapsed(&self) -> Duration {
        self.banked + self.since.map_or(Duration::ZERO, |since| since.elapsed())
    }

    fn stop(&mut self) {
        self.banked = self.elapsed();
        self.since = None;
    }
}

fn millis(duration: Duration) -> u64 {
    duration.as_millis() as u64
}

/// Sends a reading when it says something new, or once a heartbeat.
struct LevelPost {
    sent: Option<(i64, i64)>,
    at: Instant,
}

impl LevelPost {
    fn post(&mut self, lines: &mut [Line], heartbeat: Duration, sink: &RecorderSink) {
        let mut level = Level::default();
        for line in lines {
            let value = line.chunker.take_level();
            match line.channel {
                Channel::Mic => level.mic = value,
                Channel::System => level.system_audio = value,
            }
        }
        let stamp = (
            (level.mic * 100.0).round() as i64,
            (level.system_audio * 100.0).round() as i64,
        );
        if self.sent != Some(stamp) || self.at.elapsed() >= heartbeat {
            *self = Self {
                sent: Some(stamp),
                at: Instant::now(),
            };
            sink(RecorderEvent::Level(level));
        }
    }

    fn silence(&mut self, sink: &RecorderSink) {
        self.sent = Some((0, 0));
        sink(RecorderEvent::Level(Level::default()));
    }
}

fn run(
    backend: &dyn AudioBackend,
    wanted: &[Channel],
    local: bool,
    timing: Timing,
    state: &AtomicU8,
    sink: &RecorderSink,
    inbox: &Receiver<Command>,
    ready: &Sender<Result<Vec<Channel>, String>>,
) {
    let mut lines = match open_all(backend, wanted) {
        Ok(lines) => lines,
        Err(error) => {
            let _ = ready.send(Err(error));
            return;
        }
    };
    if local {
        for line in &mut lines {
            line.chunker.use_short_slices();
        }
    }
    let mut clock = Clock {
        banked: Duration::ZERO,
        since: Some(Instant::now()),
    };
    let mut last_checkpoint = Instant::now();
    let mut sent_frames = 0u64;
    let mut frames = Vec::new();
    let mut levels = LevelPost {
        sent: None,
        at: Instant::now(),
    };
    let (mut last_level, mut last_health) = (Instant::now(), Instant::now());
    state.store(RECORDING, Ordering::SeqCst);
    let _ = ready.send(Ok(lines.iter().map(|line| line.channel).collect()));

    let reply = loop {
        let command = match inbox.recv_timeout(timing.tick) {
            Ok(command) => Some(command),
            Err(RecvTimeoutError::Timeout) => None,
            // Whoever was recording is gone, so the microphone goes too.
            Err(RecvTimeoutError::Disconnected) => break None,
        };
        let recording = clock.since.is_some();
        for line in &mut lines {
            line.drain(recording, &mut frames);
            if recording {
                line.chunker.catch_up(millis(clock.elapsed()), &mut frames);
            }
        }
        match command {
            Some(Command::Pause(done)) => {
                if recording {
                    clock.stop();
                    state.store(PAUSED, Ordering::SeqCst);
                    levels.silence(sink);
                    lines
                        .iter_mut()
                        .for_each(|line| line.chunker.flush(&mut frames));
                }
                let _ = done.send(());
            }
            Some(Command::Resume(done)) => {
                if !recording {
                    clock.since = Some(Instant::now());
                    state.store(RECORDING, Ordering::SeqCst);
                }
                let _ = done.send(());
            }
            Some(Command::Stop(done)) => break Some(done),
            None => {}
        }
        for frame in frames.drain(..) {
            sent_frames += 1;
            sink(RecorderEvent::Frame(frame));
        }
        if clock.since.is_some() && last_checkpoint.elapsed() >= Duration::from_millis(100) {
            last_checkpoint = Instant::now();
            for line in &lines {
                if let Some(frame) = line.chunker.checkpoint() {
                    sink(RecorderEvent::Checkpoint(frame));
                }
            }
        }
        if clock.since.is_some() && last_level.elapsed() >= timing.level {
            last_level = Instant::now();
            levels.post(&mut lines, timing.level_heartbeat, sink);
        }
        if last_health.elapsed() >= timing.health {
            last_health = Instant::now();
            for line in lines
                .iter_mut()
                .filter(|line| line.channel == Channel::System)
            {
                line.listen_for_silence(&timing, sink);
            }
            let mut died = None;
            lines.retain_mut(|line| match line.tend(backend, &timing) {
                Ok(()) => true,
                Err(why) if line.channel == Channel::Mic => {
                    died = Some(why);
                    true
                }
                Err(why) => {
                    log::warn!("[capture] system audio stopped: {why}");
                    line.chunker.flush(&mut frames);
                    sink(RecorderEvent::SystemLost);
                    false
                }
            });
            if let Some(why) = died {
                // Every input closes now. The thread stays to answer `stop()`,
                // which is what collects the summary and the last piece.
                lines.iter_mut().for_each(|line| line.input = None);
                clock.stop();
                state.store(CLOSED, Ordering::SeqCst);
                levels.silence(sink);
                sink(RecorderEvent::Died(why));
                break wait_for_stop(inbox);
            }
        }
    };

    clock.stop();
    state.store(CLOSED, Ordering::SeqCst);
    // The devices close before anything else: no microphone waits on a send.
    lines.iter_mut().for_each(|line| line.input = None);
    levels.silence(sink);
    lines
        .iter_mut()
        .for_each(|line| line.chunker.flush(&mut frames));
    for frame in frames.drain(..) {
        sent_frames += 1;
        sink(RecorderEvent::Frame(frame));
    }
    if let Some(reply) = reply {
        let _ = reply.send(Summary {
            recorded_ms: millis(clock.elapsed()),
            frames: sent_frames,
        });
    }
}

fn wait_for_stop(inbox: &Receiver<Command>) -> Option<Sender<Summary>> {
    loop {
        match inbox.recv() {
            Ok(Command::Stop(done)) => return Some(done),
            Ok(Command::Pause(done) | Command::Resume(done)) => drop(done.send(())),
            Err(_) => return None,
        }
    }
}

/// Whether this machine can record at all, and its own sound.
pub fn supported() -> (bool, bool) {
    #[cfg(target_os = "macos")]
    return (true, macos::has_system_audio());
    #[cfg(target_os = "linux")]
    return (linux::installed(), linux::installed());
    #[cfg(windows)]
    return (true, true);
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    (false, false)
}
