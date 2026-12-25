//! Windows capture through WASAPI, which every Windows since Vista has.
//!
//! The other people come from process loopback: everything this computer plays
//! except this app and what it started, on whichever device it plays. Windows
//! promises that from build 20348. Before it, the loopback of the default
//! speakers is recorded instead.
//!
//! Neither stream names a device, so Windows moves both when the person plugs
//! in a headset.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use rtrb::{Producer, RingBuffer};
use wasapi::{
    initialize_mta, AudioCaptureClient, AudioClient, Direction, Handle, SampleType, StreamMode,
    WasapiError, WaveFormat,
};

use super::{AudioBackend, Health, InputDevice, OpenInput};
use crate::protocol::Channel;

const RATE: u32 = 48_000;
const SIDES: usize = 2;
/// One frame: two 32-bit floats.
const FRAME: usize = SIDES * size_of::<f32>();
const BUFFER_100NS: i64 = 2_000_000;
const ACCESS_DENIED: i32 = 0x8007_0005_u32 as i32;

pub struct Wasapi;

struct Stream {
    client: AudioClient,
    capture: AudioCaptureClient,
    ready: Handle,
}

fn start(mut client: AudioClient) -> Result<Stream, WasapiError> {
    // Windows converts from whatever the device speaks.
    let format = WaveFormat::new(32, 32, SampleType::Float, RATE as usize, SIDES, None);
    let mode = StreamMode::EventsShared {
        autoconvert: true,
        buffer_duration_hns: BUFFER_100NS,
    };
    client.initialize_client(&format, Direction::Capture, mode, None)?;
    let ready = client.set_get_eventhandle()?;
    let capture = client.get_audiocaptureclient()?;
    client.start_stream()?;
    Ok(Stream {
        client,
        capture,
        ready,
    })
}

/// COM has to be up on the thread that calls this.
fn open(channel: Channel) -> Result<Stream, WasapiError> {
    match channel {
        Channel::Mic => start(AudioClient::new_default_device_client(Direction::Capture)?),
        Channel::System => AudioClient::new_application_loopback_client(std::process::id(), false)
            .and_then(start)
            .or_else(|error| {
                log::warn!("[capture] recording the default speakers instead: {error}");
                start(AudioClient::new_default_device_client(Direction::Render)?)
            }),
    }
}

struct Input {
    gone: Arc<AtomicBool>,
    /// Dropped to stop the thread that reads.
    _stop: mpsc::Sender<()>,
}

impl InputDevice for Input {
    fn health(&mut self) -> Health {
        if self.gone.load(Ordering::Relaxed) {
            Health::Reopen
        } else {
            Health::Good
        }
    }
}

impl AudioBackend for Wasapi {
    fn open(&self, channel: Channel) -> Result<OpenInput, String> {
        let (mut producer, samples) = RingBuffer::new(RATE as usize * 4);
        let (stop, stopped) = mpsc::channel();
        let (ready, opened) = mpsc::channel();
        let gone = Arc::new(AtomicBool::new(false));
        let lost = gone.clone();
        // WASAPI's objects stay on the thread that made them.
        std::thread::Builder::new()
            .name("meeting-wasapi".into())
            .spawn(move || {
                let _ = initialize_mta();
                let stream = match open(channel) {
                    Ok(stream) => stream,
                    Err(error) => {
                        let _ = ready.send(Err(error.to_string()));
                        return;
                    }
                };
                let _ = ready.send(Ok(()));
                if let Err(error) = read(&stream, channel, &mut producer, &stopped) {
                    log::warn!("[capture] {} stopped: {error}", channel.as_str());
                    lost.store(true, Ordering::Relaxed);
                }
                let _ = stream.client.stop_stream();
            })
            .map_err(|error| error.to_string())?;
        opened
            .recv()
            .unwrap_or_else(|_| Err("the input could not be opened".into()))?;
        Ok(OpenInput {
            rate: RATE,
            samples,
            device: Box::new(Input { gone, _stop: stop }),
        })
    }
}

fn read(
    stream: &Stream,
    channel: Channel,
    producer: &mut Producer<f32>,
    stopped: &mpsc::Receiver<()>,
) -> Result<(), WasapiError> {
    let mut bytes = VecDeque::new();
    let mut clock = Clock::default();
    let began = Instant::now();
    while stopped.try_recv() == Err(mpsc::TryRecvError::Empty) {
        // Nothing arrives while nothing plays, so running out of time is not
        // a fault.
        let _ = stream.ready.wait_for_event(100);
        while stream.capture.get_next_packet_size()?.unwrap_or(0) > 0 {
            stream.capture.read_from_device_to_deque(&mut bytes)?;
        }
        let frames = bytes.len() / FRAME;
        let (frames_bytes, _) = bytes.make_contiguous().as_chunks::<FRAME>();
        for frame in frames_bytes {
            let _ = producer.push(mono(frame));
        }
        bytes.drain(..frames * FRAME);
        clock.heard(frames as u64);
        if channel == Channel::System {
            for _ in 0..clock.quiet(began.elapsed()) {
                let _ = producer.push(0.0);
            }
        }
    }
    Ok(())
}

fn mono(frame: &[u8; FRAME]) -> f32 {
    let (sides, _) = frame.as_chunks::<4>();
    sides
        .iter()
        .map(|side| f32::from_le_bytes(*side))
        .sum::<f32>()
        / SIDES as f32
}

/// Loopback says nothing while nothing plays. The recorder reads that as a dead
/// device, and everything after it would be heard too early in the meeting.
#[derive(Default)]
struct Clock {
    frames: u64,
}

impl Clock {
    fn heard(&mut self, frames: u64) {
        self.frames += frames;
    }

    /// How much silence to put in so that sound keeps up with time. A little
    /// behind is left alone: it is on its way.
    fn quiet(&mut self, elapsed: Duration) -> u64 {
        let due = elapsed.as_millis() as u64 * u64::from(RATE) / 1_000;
        let behind = due.saturating_sub(self.frames);
        if behind < u64::from(RATE) / 2 {
            return 0;
        }
        let quiet = behind - u64::from(RATE) / 4;
        self.frames += quiet;
        quiet
    }
}

/// Whether Windows lets this app use a microphone. There is no question to ask
/// the person: a desktop app is let in or turned away by one switch.
pub fn microphone_allowed() -> bool {
    let asked = std::thread::spawn(|| {
        let _ = initialize_mta();
        match open(Channel::Mic) {
            Err(WasapiError::Windows(error)) => error.code().0 != ACCESS_DENIED,
            // No microphone at all is said when the recording starts.
            _ => true,
        }
    });
    asked.join().unwrap_or(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silence_fills_the_time_nothing_plays_and_no_more() {
        let mut clock = Clock::default();
        assert_eq!(clock.quiet(Duration::from_millis(400)), 0);
        assert_eq!(clock.quiet(Duration::from_secs(1)), 36_000);
        clock.heard(12_000);
        assert_eq!(clock.quiet(Duration::from_secs(1)), 0);
        // Sound that arrives as it should needs nothing added.
        for tenth in 11..200 {
            clock.heard(4_800);
            assert_eq!(clock.quiet(Duration::from_millis(tenth * 100)), 0);
        }
    }

    #[test]
    fn both_sides_of_a_headset_become_one() {
        let mut frame = [0; FRAME];
        frame[..4].copy_from_slice(&0.5_f32.to_le_bytes());
        frame[4..].copy_from_slice(&0.1_f32.to_le_bytes());
        assert!((mono(&frame) - 0.3).abs() < 1e-6);
    }
}
