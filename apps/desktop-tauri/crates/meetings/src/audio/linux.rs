//! Linux capture through PulseAudio's own recorder, which PipeWire also ships.
//!
//! `parec` hands over 16 kHz mono directly, for the microphone and for the
//! monitor of whatever is playing, so there is no library to link against and
//! nothing extra to install on a desktop that has sound.

use std::io::Read;
use std::process::{Child, Command, Stdio};

use rtrb::RingBuffer;

use super::{AudioBackend, Health, InputDevice, OpenInput};
use crate::audio::resample::TARGET_RATE;
use crate::protocol::Channel;

pub struct PulseAudio {
    pub mic: String,
    pub system: String,
}

impl Default for PulseAudio {
    fn default() -> Self {
        Self {
            mic: "@DEFAULT_SOURCE@".into(),
            system: "@DEFAULT_MONITOR@".into(),
        }
    }
}

struct Parec(Child);

impl InputDevice for Parec {
    fn health(&mut self) -> Health {
        match self.0.try_wait() {
            Ok(None) => Health::Good,
            _ => Health::Reopen,
        }
    }
}

impl Drop for Parec {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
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
        let device = Parec(child);
        let (mut producer, samples) = RingBuffer::new(TARGET_RATE as usize * 4);
        std::thread::Builder::new()
            .name("meeting-parec".into())
            .spawn(move || {
                let mut bytes = [0u8; 4096];
                let mut held = 0;
                // Ends when `Parec` is dropped: the pipe closes with the child.
                while let Ok(read @ 1..) = stdout.read(&mut bytes[held..]) {
                    let filled = held + read;
                    for pair in bytes[..filled].chunks_exact(2) {
                        let _ = producer
                            .push(f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32_768.0);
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
