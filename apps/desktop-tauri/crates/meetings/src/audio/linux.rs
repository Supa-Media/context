//! Linux capture through PulseAudio's own recorder, which PipeWire also ships.
//!
//! `parec` hands over 16 kHz mono directly, for the microphone and for the
//! monitor of whatever is playing, so there is no library to link against and
//! nothing extra to install on a desktop that has sound.

use std::io::Read;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use rtrb::RingBuffer;

use super::{AudioBackend, Health, InputDevice, OpenInput};
use crate::audio::resample::TARGET_RATE;
use crate::protocol::Channel;

const DEFAULT_SOURCE: &str = "@DEFAULT_SOURCE@";
const DEFAULT_MONITOR: &str = "@DEFAULT_MONITOR@";

pub struct PulseAudio {
    pub mic: String,
    pub system: String,
}

impl Default for PulseAudio {
    fn default() -> Self {
        Self {
            mic: DEFAULT_SOURCE.into(),
            system: DEFAULT_MONITOR.into(),
        }
    }
}

struct Parec {
    child: Child,
    /// The person moved to another device. `parec` stays with the old one.
    moved: Arc<AtomicBool>,
}

/// Watch one of the two defaults until it changes or nobody holds `moved` any
/// more. On its own thread, because a sound server that hangs hangs `pactl` too.
fn follow(question: &'static str, moved: &Arc<AtomicBool>) {
    let moved = Arc::downgrade(moved);
    let watching = std::thread::Builder::new()
        .name("meeting-default".into())
        .spawn(move || {
            let was = current(question);
            while was.is_some() {
                std::thread::sleep(Duration::from_secs(2));
                let Some(moved) = moved.upgrade() else { return };
                if current(question).is_some_and(|now| Some(now) != was) {
                    return moved.store(true, Ordering::Relaxed);
                }
            }
        });
    if let Err(error) = watching {
        log::warn!("[capture] a change of device will not be noticed: {error}");
    }
}

/// What a `pactl` question about a default answers now. `None` when there is no
/// `pactl`, or it is too old to be asked.
fn current(question: &str) -> Option<String> {
    let answer = Command::new("pactl")
        .arg(question)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|answer| answer.status.success())?;
    let name = String::from_utf8(answer.stdout).ok()?.trim().to_owned();
    (!name.is_empty()).then_some(name)
}

impl InputDevice for Parec {
    fn health(&mut self) -> Health {
        match self.child.try_wait() {
            Ok(None) if !self.moved.load(Ordering::Relaxed) => Health::Good,
            _ => Health::Reopen,
        }
    }
}

impl Drop for Parec {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl AudioBackend for PulseAudio {
    fn open(&self, channel: Channel) -> Result<OpenInput, String> {
        let device = match channel {
            Channel::Mic => &self.mic,
            Channel::System => &self.system,
        };
        let mut child = Command::new("parec")
            .args([
                "--raw",
                "--format=s16le",
                "--channels=1",
                "--latency-msec=50",
                "--client-name=Context",
            ])
            .arg(format!("--rate={TARGET_RATE}"))
            .arg(format!("--device={device}"))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("parec could not start: {error}"))?;
        let mut stdout = child.stdout.take().ok_or("parec gave no output")?;
        let device_moved = Arc::default();
        match device.as_str() {
            DEFAULT_SOURCE => follow("get-default-source", &device_moved),
            DEFAULT_MONITOR => follow("get-default-sink", &device_moved),
            _ => {}
        }
        let device = Parec {
            child,
            moved: device_moved,
        };
        let (mut producer, samples) = RingBuffer::new(TARGET_RATE as usize * 4);
        std::thread::Builder::new()
            .name("meeting-parec".into())
            .spawn(move || {
                let mut bytes = [0u8; 4096];
                let mut held = 0;
                // Ends when `Parec` is dropped: the pipe closes with the child.
                while let Ok(read @ 1..) = stdout.read(&mut bytes[held..]) {
                    let filled = held + read;
                    for pair in bytes[..filled].as_chunks::<2>().0 {
                        let _ = producer.push(f32::from(i16::from_le_bytes(*pair)) / 32_768.0);
                    }
                    held = filled % 2;
                    bytes[0] = bytes[filled - 1];
                }
            })
            .map_err(|error| error.to_string())?;
        Ok(OpenInput {
            rate: TARGET_RATE,
            samples,
            device: Box::new(device),
        })
    }
}

/// Is there a `parec` on the path?
pub fn installed() -> bool {
    std::env::var_os("PATH").is_some_and(|path| {
        std::env::split_paths(&path).any(|directory| directory.join("parec").is_file())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pactl(arguments: &[&str]) -> String {
        let answer = Command::new("pactl").args(arguments).output().unwrap();
        assert!(answer.status.success(), "{arguments:?}");
        String::from_utf8(answer.stdout).unwrap().trim().to_owned()
    }

    #[test]
    #[ignore = "changes this computer's default speakers for a moment"]
    fn a_headset_plugged_in_mid_meeting_is_followed() {
        let was = pactl(&["get-default-sink"]);
        let headset = pactl(&["load-module", "module-null-sink", "sink_name=headset"]);
        let mut input = PulseAudio::default().open(Channel::System).unwrap();
        std::thread::sleep(Duration::from_secs(1));
        let before = input.device.health();
        pactl(&["set-default-sink", "headset"]);
        std::thread::sleep(Duration::from_millis(4_500));
        let after = input.device.health();
        pactl(&["set-default-sink", &was]);
        pactl(&["unload-module", &headset]);
        assert_eq!((before, after), (Health::Good, Health::Reopen));
    }
}
