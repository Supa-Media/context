//! Any device rate down to the 16 kHz a transcriber hears.
//!
//! A polyphase windowed-sinc filter over the exact ratio of the two rates. The
//! low-pass is the point: taking every third sample of a 48 kHz stream folds
//! everything above 8 kHz back into the voice.

use std::f64::consts::PI;

pub const TARGET_RATE: u32 = 16_000;
/// Zero crossings each side of the centre.
const LOBES: f64 = 16.0;

pub struct Resampler {
    up: u64,
    down: u64,
    half: usize,
    /// `up` rows of `2 * half` taps.
    taps: Vec<f32>,
    /// Input not yet out of the filter's reach.
    history: Vec<f32>,
    /// Input index of `history[0]`, counting `half` samples of leading silence.
    base: u64,
    produced: u64,
}

fn gcd(a: u32, b: u32) -> u32 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}

impl Resampler {
    pub fn new(rate: u32) -> Self {
        let rate = rate.max(1);
        let common = gcd(rate, TARGET_RATE);
        let (up, down) = (u64::from(TARGET_RATE / common), u64::from(rate / common));
        let mut resampler = Self {
            up,
            down,
            half: 0,
            taps: Vec::new(),
            history: Vec::new(),
            base: 0,
            produced: 0,
        };
        if up == down {
            return resampler;
        }
        let cutoff = (up as f64 / down as f64).min(1.0) * 0.94;
        let half = (LOBES / cutoff).ceil() as usize;
        for phase in 0..up {
            let fraction = phase as f64 / up as f64;
            let row: Vec<f64> = (0..2 * half)
                .map(|tap| {
                    let t = tap as f64 - (half as f64 - 1.0) - fraction;
                    let x = PI * t * cutoff;
                    let sinc = if x.abs() < 1e-9 { 1.0 } else { x.sin() / x };
                    let w = PI * t / half as f64;
                    let window = if t.abs() >= half as f64 {
                        0.0
                    } else {
                        0.42 + 0.5 * w.cos() + 0.08 * (2.0 * w).cos()
                    };
                    sinc * window
                })
                .collect();
            let gain: f64 = row.iter().sum();
            resampler
                .taps
                .extend(row.iter().map(|tap| (tap / gain) as f32));
        }
        resampler.half = half;
        resampler.history = vec![0.0; half - 1];
        resampler
    }

    /// Feed `input`, append what is ready to `out`.
    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.half == 0 {
            out.extend_from_slice(input);
            return;
        }
        self.history.extend_from_slice(input);
        loop {
            let at = self.produced * self.down;
            let start = (at / self.up - self.base) as usize;
            let Some(window) = self.history.get(start..start + 2 * self.half) else {
                break;
            };
            let row = (at % self.up) as usize * 2 * self.half;
            let taps = &self.taps[row..row + 2 * self.half];
            out.push(
                window
                    .iter()
                    .zip(taps)
                    .map(|(sample, tap)| sample * tap)
                    .sum(),
            );
            self.produced += 1;
        }
        let next = (self.produced * self.down / self.up - self.base) as usize;
        let spent = next.min(self.history.len());
        self.history.drain(..spent);
        self.base += spent as u64;
    }

    /// Push the last samples through with silence behind them.
    pub fn finish(&mut self, out: &mut Vec<f32>) {
        self.push(&vec![0.0; self.half], out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, hz: f64, seconds: f64) -> Vec<f32> {
        (0..(f64::from(rate) * seconds) as usize)
            .map(|n| (2.0 * PI * hz * n as f64 / f64::from(rate)).sin() as f32)
            .collect()
    }

    fn rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }

    #[test]
    fn a_voice_survives_every_ordinary_rate() {
        for rate in [
            8_000, 16_000, 22_050, 24_000, 32_000, 44_100, 48_000, 96_000,
        ] {
            let mut out = Vec::new();
            let mut resampler = Resampler::new(rate);
            // Uneven blocks, the way a device delivers them.
            for block in tone(rate, 440.0, 1.0).chunks(377) {
                resampler.push(block, &mut out);
            }
            resampler.finish(&mut out);
            assert!(
                (out.len() as i64 - 16_000).abs() <= 2,
                "{rate}: {} samples",
                out.len()
            );
            let expected = tone(TARGET_RATE, 440.0, 1.0);
            let worst = (500..15_500)
                .map(|n| (out[n] - expected[n]).abs())
                .fold(0.0, f32::max);
            assert!(worst < 0.01, "{rate}: off by {worst}");
        }
    }

    #[test]
    fn what_16khz_cannot_hold_is_removed_rather_than_folded_into_the_voice() {
        let mut out = Vec::new();
        Resampler::new(48_000).push(&tone(48_000, 11_000.0, 1.0), &mut out);
        assert!(
            rms(&out[500..15_000]) < 0.001,
            "an 11 kHz tone aliased at {}",
            rms(&out[500..15_000])
        );
    }
}
