//! Cutting one channel into whole twenty-second files, and how loud it is.

use crate::audio::resample::{Resampler, TARGET_RATE};
use crate::protocol::{Channel, SEGMENT_MS};

const PER_MS: u64 = TARGET_RATE as u64 / 1000;
const CHUNK_SAMPLES: usize = (SEGMENT_MS * PER_MS) as usize;
/// How far a device may fall behind the clock before the gap becomes silence.
const LAG_SAMPLES: u64 = 300 * PER_MS;

/// One self-contained piece of audio. Never a fragment of a longer stream.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioFrame {
    pub channel: Channel,
    /// Session time at which this piece starts.
    pub at_ms: u64,
    pub duration_ms: u64,
    pub mime_type: &'static str,
    pub data: Vec<u8>,
}

/// 16-bit mono PCM with a WAV header.
pub fn wav(samples: &[i16]) -> Vec<u8> {
    let bytes = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + samples.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + bytes).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&TARGET_RATE.to_le_bytes());
    out.extend_from_slice(&(TARGET_RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&bytes.to_le_bytes());
    for sample in samples {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

/// Accumulates one channel on session time.
///
/// Session time moves whatever the device does. A device that stalls leaves
/// silence behind it, so everything said afterwards keeps its real time and the
/// two channels stay in step. A piece the device put nothing into is not sent.
pub struct Chunker {
    slice: usize,
    local: bool,
    channel: Channel,
    resampler: Resampler,
    scratch: Vec<f32>,
    open: Vec<i16>,
    /// Samples in `open` that came from the device rather than from a gap.
    heard: usize,
    /// Session samples before `open`.
    closed: u64,
    level: LevelMeter,
}

impl Chunker {
    pub fn new(channel: Channel, rate: u32) -> Self {
        Self {
            slice: CHUNK_SAMPLES,
            local: false,
            channel,
            resampler: Resampler::new(rate),
            scratch: Vec::new(),
            open: Vec::new(),
            heard: 0,
            closed: 0,
            level: LevelMeter::default(),
        }
    }

    pub fn use_short_slices(&mut self) {
        self.local = true;
        self.slice = if crate::local::streaming() {
            CHUNK_SAMPLES
        } else {
            (3000 * PER_MS) as usize
        };
    }

    /// The device came back at another rate. The timeline carries on.
    pub fn set_rate(&mut self, rate: u32) {
        self.resampler = Resampler::new(rate);
    }

    pub fn push(&mut self, input: &[f32], out: &mut Vec<AudioFrame>) {
        self.scratch.clear();
        self.resampler.push(input, &mut self.scratch);
        self.take(out);
    }

    fn take(&mut self, out: &mut Vec<AudioFrame>) {
        let scratch = std::mem::take(&mut self.scratch);
        self.level.push(&scratch);
        for sample in &scratch {
            self.open.push((sample.clamp(-1.0, 1.0) * 32_767.0) as i16);
            self.heard += 1;
            if self.open.len() == self.slice || self.speech_break() {
                self.close(out);
            }
        }
        self.scratch = scratch;
    }

    /// Fill the gap between this channel and `elapsed_ms` of session time.
    pub fn catch_up(&mut self, elapsed_ms: u64, out: &mut Vec<AudioFrame>) {
        let expected = elapsed_ms * PER_MS;
        if self.position() + LAG_SAMPLES >= expected {
            return;
        }
        while self.position() < expected {
            let room = (self.slice - self.open.len()) as u64;
            let fill = room.min(expected - self.position()) as usize;
            self.open.resize(self.open.len() + fill, 0);
            if self.open.len() == self.slice {
                self.close(out);
            }
        }
    }

    fn position(&self) -> u64 {
        self.closed + self.open.len() as u64
    }

    // Finalize near a natural break once at least two seconds are available.
    // During speech the live draft grows over the same samples up to the cap.
    fn speech_break(&self) -> bool {
        let ms = PER_MS as usize;
        self.local
            && self.open.len() >= 2000 * ms
            && self.open.len().is_multiple_of(100 * ms)
            && self
                .open
                .iter()
                .rev()
                .take(300 * ms)
                .all(|v| v.unsigned_abs() < 180)
    }

    fn close(&mut self, out: &mut Vec<AudioFrame>) {
        let samples = std::mem::take(&mut self.open);
        let at = self.closed;
        self.closed += samples.len() as u64;
        if self.local {
            self.use_short_slices();
        }
        let duration_ms = samples.len() as u64 / PER_MS;
        if std::mem::take(&mut self.heard) > 0 && duration_ms > 0 {
            out.push(AudioFrame {
                channel: self.channel,
                at_ms: at / PER_MS,
                duration_ms,
                mime_type: "audio/wav",
                data: wav(&samples),
            });
        }
    }

    /// Snapshot without advancing the resampler or changing the live slice.
    pub fn checkpoint(&self) -> Option<AudioFrame> {
        let duration_ms = self.open.len() as u64 / PER_MS;
        (self.heard > 0 && duration_ms > 0).then(|| AudioFrame {
            channel: self.channel,
            at_ms: self.closed / PER_MS,
            duration_ms,
            mime_type: "audio/wav",
            data: wav(&self.open),
        })
    }

    /// Hand over the partial piece, at a pause or the end.
    pub fn flush(&mut self, out: &mut Vec<AudioFrame>) {
        self.scratch.clear();
        self.resampler.finish(&mut self.scratch);
        self.take(out);
        self.close(out);
        self.level = LevelMeter::default();
    }

    /// Loudness since the last call, 0 to 1.
    pub fn take_level(&mut self) -> f64 {
        std::mem::take(&mut self.level).value()
    }
}

/// RMS on a decibel scale, because that is what an ear and every meter use.
#[derive(Default)]
struct LevelMeter {
    sum: f64,
    count: u32,
}

const LEVEL_FLOOR_DB: f64 = -60.0;

impl LevelMeter {
    fn push(&mut self, samples: &[f32]) {
        self.sum += samples
            .iter()
            .map(|s| f64::from(*s) * f64::from(*s))
            .sum::<f64>();
        self.count += samples.len() as u32;
    }

    fn value(&self) -> f64 {
        if self.count == 0 || self.sum <= 0.0 {
            return 0.0;
        }
        let db = 10.0 * (self.sum / f64::from(self.count)).log10();
        (1.0 - db / LEVEL_FLOOR_DB).clamp(0.0, 1.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunker() -> Chunker {
        Chunker::new(Channel::Mic, TARGET_RATE)
    }

    #[test]
    fn local_speech_finalizes_at_a_pause_without_losing_audio() {
        let (mut c, mut out) = (chunker(), Vec::new());
        c.use_short_slices();
        c.push(&vec![0.2; 32000], &mut out);
        c.push(&vec![0.0; 8000], &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].duration_ms, 2300);
        c.flush(&mut out);
        assert_eq!((out[1].at_ms, out[1].duration_ms), (2300, 200));
    }

    #[test]
    fn device_slices_arrive_before_stop_and_preserve_the_tail() {
        let (mut chunker, mut out) = (chunker(), Vec::new());
        chunker.use_short_slices();
        for _ in 0..35 {
            chunker.push(&vec![0.25; 1_600], &mut out);
        }
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].duration_ms, 3000);
        let tail = chunker.checkpoint().unwrap();
        assert_eq!(tail.at_ms, 3000);
        assert_eq!(tail.duration_ms, 500);
        assert_eq!(chunker.checkpoint(), Some(tail));
        chunker.flush(&mut out);
        assert_eq!((out[1].at_ms, out[1].duration_ms), (3000, 500));
    }

    #[test]
    fn each_piece_is_a_whole_file_and_offsets_are_contiguous() {
        let (mut chunker, mut out) = (chunker(), Vec::new());
        for _ in 0..450 {
            chunker.push(&vec![0.25; 1_600], &mut out); // 45 seconds
        }
        chunker.flush(&mut out);
        let times: Vec<_> = out.iter().map(|f| (f.at_ms, f.duration_ms)).collect();
        assert_eq!(
            times,
            [
                (0, 10_000),
                (10_000, 10_000),
                (20_000, 10_000),
                (30_000, 10_000),
                (40_000, 5_000)
            ]
        );
        for frame in &out {
            assert_eq!(&frame.data[..4], b"RIFF");
            assert_eq!(&frame.data[8..12], b"WAVE");
            assert_eq!(frame.data.len() as u64, 44 + frame.duration_ms * PER_MS * 2);
        }
    }

    #[test]
    fn a_full_piece_fits_what_the_gateway_takes() {
        // LIMITS.transcribeAudioChars in apps/mcp/src/meetings/state.js.
        assert!((44 + CHUNK_SAMPLES * 2).div_ceil(3) * 4 < 1_400_000);
    }

    #[test]
    fn a_stalled_device_leaves_silence_and_later_words_keep_their_time() {
        let (mut chunker, mut out) = (chunker(), Vec::new());
        chunker.push(&[0.5; 16_000], &mut out);
        chunker.catch_up(65_000, &mut out);
        chunker.push(&[0.5; 16_000], &mut out);
        chunker.flush(&mut out);
        // 10-60 held nothing, so nobody pays to transcribe them.
        assert_eq!(out.iter().map(|f| f.at_ms).collect::<Vec<_>>(), [0, 60_000]);
        assert_eq!(out[1].duration_ms, 6_000);
    }

    #[test]
    fn ordinary_jitter_is_not_a_gap() {
        let (mut chunker, mut out) = (chunker(), Vec::new());
        chunker.push(&[0.5; 16_000], &mut out);
        chunker.catch_up(1_250, &mut out);
        chunker.flush(&mut out);
        assert_eq!(out[0].duration_ms, 1_000);
    }

    #[test]
    fn the_meter_reads_nothing_quiet_and_loud_apart() {
        let (mut chunker, mut out) = (chunker(), Vec::new());
        assert_eq!(chunker.take_level(), 0.0);
        chunker.push(&[0.0; 1_600], &mut out);
        assert_eq!(chunker.take_level(), 0.0);
        chunker.push(&[0.1; 1_600], &mut out);
        assert!((chunker.take_level() - 2.0 / 3.0).abs() < 0.01);
        chunker.push(&[1.0; 1_600], &mut out);
        assert_eq!(chunker.take_level(), 1.0);
        assert_eq!(chunker.take_level(), 0.0, "a reading is spent once");
    }
}
