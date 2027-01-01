//! Try the real devices: record a little, then say what each side heard.
//!
//!     cargo run --example recording_test -- --seconds 15 --save ~/Desktop
//!
//! Opened as an app, with no arguments, it asks its questions in dialogs. This
//! tool writes sound to disk because the person running it asked it to. The
//! crate itself never does.

use std::fmt::Write as _;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use context_meetings::protocol::Channel;
use context_recordings::audio::{
    supported, system_backend, AudioBackend, AudioFrame, OpenInput, Recorder, RecorderEvent, Timing,
};
use context_recordings::permissions::{ensure_microphone, SystemPermissions};

struct Options {
    seconds: u64,
    save: Option<PathBuf>,
    /// Fail unless each side heard a tone at this pitch.
    expect_hz: Option<f64>,
    /// Use the route macOS 13 needs, on any Mac.
    screen_capture: bool,
    dialogs: bool,
}

fn options() -> Result<Options, String> {
    let mut options = Options {
        seconds: 15,
        save: None,
        expect_hz: None,
        screen_capture: false,
        dialogs: std::env::args().len() == 1,
    };
    let mut words = std::env::args().skip(1);
    while let Some(word) = words.next() {
        let mut value = || words.next().ok_or(format!("{word} needs a value"));
        match word.as_str() {
            "--seconds" => {
                options.seconds = value()?.parse().map_err(|_| "--seconds takes a number")?
            }
            "--save" => options.save = Some(value()?.into()),
            "--expect-hz" => {
                options.expect_hz =
                    Some(value()?.parse().map_err(|_| "--expect-hz takes a number")?)
            }
            "--screen-capture" => options.screen_capture = true,
            _ => return Err(format!("unknown option {word}")),
        }
    }
    Ok(options)
}

/// The machine's own microphone, with the older route for its sound.
struct OlderMac(Arc<dyn AudioBackend>);

impl AudioBackend for OlderMac {
    fn open(&self, channel: Channel) -> Result<OpenInput, String> {
        #[cfg(target_os = "macos")]
        if channel == Channel::System {
            return context_recordings::audio::screen_capture::open();
        }
        self.0.open(channel)
    }
}

struct Heard {
    seconds: f64,
    peak: f64,
    pitch: f64,
}

/// How strong one pitch is, by Goertzel's method.
fn strength(samples: &[f64], hz: f64) -> f64 {
    let turn = 2.0 * (std::f64::consts::TAU * hz / 16_000.0).cos();
    let (mut before, mut last) = (0.0, 0.0);
    for sample in samples {
        (before, last) = (last, sample + turn * last - before);
    }
    before * before + last * last - turn * before * last
}

fn listen(frames: &[AudioFrame], channel: Channel) -> Heard {
    let samples: Vec<f64> = frames
        .iter()
        .filter(|frame| frame.channel == channel)
        .flat_map(|frame| frame.data[44..].as_chunks::<2>().0)
        .map(|pair| f64::from(i16::from_le_bytes(*pair)) / 32_768.0)
        .collect();
    let peak = samples
        .iter()
        .fold(0.0f64, |peak, sample| peak.max(sample.abs()));
    // A tenth of a second at a time, so a sweep of pitches cannot fall between.
    let pitch = (4..160)
        .map(|step| f64::from(step) * 25.0)
        .map(|hz| {
            (
                hz,
                samples
                    .chunks(1600)
                    .map(|part| strength(part, hz))
                    .sum::<f64>(),
            )
        })
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map_or(0.0, |(hz, _)| if peak > 0.0 { hz } else { 0.0 });
    Heard {
        seconds: samples.len() as f64 / 16_000.0,
        peak,
        pitch,
    }
}

struct Outcome {
    report: String,
    good: bool,
}

fn record(options: &Options) -> Result<Outcome, String> {
    if !ensure_microphone(&SystemPermissions) {
        return Err("The microphone was not allowed. Turn it on in System Settings, Privacy & Security, Microphone.".into());
    }
    let mut backend = system_backend();
    if options.screen_capture {
        backend = Arc::new(OlderMac(backend));
    }
    let frames = Arc::new(Mutex::new(Vec::new()));
    let notes = Arc::new(Mutex::new(String::new()));
    let (keep, say) = (frames.clone(), notes.clone());
    let recorder = Recorder::new(backend, Timing::default());
    let opened = recorder.start(
        &[Channel::Mic, Channel::System],
        Arc::new(move |event| match event {
            RecorderEvent::Frame(frame) => keep.lock().unwrap().push(frame),
            RecorderEvent::Level(_) | RecorderEvent::Checkpoint(_) => {}
            other => _ = writeln!(say.lock().unwrap(), "event: {other:?}"),
        }),
    )?;
    std::thread::sleep(Duration::from_secs(options.seconds));
    let summary = recorder.stop();

    let frames = frames.lock().unwrap();
    let mut report = format!(
        "Context recording test {}\nsupported (microphone, system audio): {:?}\nopened: {opened:?}\nrecorded: {} ms in {} pieces\n{}",
        env!("CARGO_PKG_VERSION"),
        supported(),
        summary.recorded_ms,
        summary.frames,
        notes.lock().unwrap(),
    );
    let mut good = true;
    for (channel, name) in [
        (Channel::Mic, "Your microphone"),
        (Channel::System, "This computer's own sound"),
    ] {
        let heard = listen(&frames, channel);
        // Quieter than any voice, louder than a silent device.
        let loud = heard.peak > 0.002;
        let on_pitch = options
            .expect_hz
            .is_none_or(|hz| (heard.pitch - hz).abs() <= 25.0);
        good &= loud && on_pitch;
        let _ = writeln!(
            report,
            "{name}: {} ({:.1} s, peak {:.4}, strongest pitch {:.0} Hz)",
            if loud && on_pitch {
                "HEARD"
            } else {
                "NOT HEARD"
            },
            heard.seconds,
            heard.peak,
            heard.pitch
        );
    }
    if let Some(folder) = &options.save {
        std::fs::create_dir_all(folder).map_err(|error| error.to_string())?;
        for (index, frame) in frames.iter().enumerate() {
            let name = format!("{}-{index}.wav", frame.channel.as_str());
            std::fs::write(folder.join(name), &frame.data).map_err(|error| error.to_string())?;
        }
        std::fs::write(folder.join("report.txt"), &report).map_err(|error| error.to_string())?;
    }
    Ok(Outcome { report, good })
}

/// Show a sentence and wait for the button.
fn dialog(text: &str, button: &str) {
    let quoted = |text: &str| format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""));
    let script = format!(
        "display dialog {} with title \"Context recording test\" buttons {{{}}} default button 1",
        quoted(text),
        quoted(button)
    );
    let _ = std::process::Command::new("/usr/bin/osascript")
        .args(["-e", &script])
        .output();
}

fn main() -> ExitCode {
    let mut options = match options() {
        Ok(options) => options,
        Err(why) => {
            eprintln!("{why}");
            return ExitCode::FAILURE;
        }
    };
    if options.dialogs {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_default();
        options.save = Some(home.join("Downloads/Context recording test"));
        dialog(
            "Start a video or a call so this computer is playing someone's voice, then press Record and talk for 20 seconds. macOS will ask to allow the microphone and system audio.\n\nThe recording stays on this computer, in Downloads.",
            "Record",
        );
        // The first time, part of this goes on answering the system's questions.
        options.seconds = 35;
    }
    match record(&options) {
        Ok(outcome) => {
            println!("{}", outcome.report);
            if options.dialogs {
                dialog(&outcome.report, "Show the recording");
                let _ = std::process::Command::new("/usr/bin/open")
                    .args(options.save)
                    .status();
            }
            if outcome.good {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        Err(why) => {
            println!("could not record: {why}");
            if options.dialogs {
                dialog(&why, "Close");
            }
            ExitCode::FAILURE
        }
    }
}
