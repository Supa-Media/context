//! Every sentence this crate can put in front of a person.
//!
//! A closed set, so an error from a server or a driver never reaches a screen.
//! The original text goes to the log.

pub const NOT_CONNECTED: &str = "This machine is not connected to a context yet, so there is nowhere to transcribe audio. Connect it from the menu bar — until then meetings are typed, and your notes still land in your bucket.";
pub const ON_DEVICE_UNAVAILABLE: &str = "Speech recognition is unavailable on this device. Enable cloud transcription to record, or keep typing notes.";
#[cfg(target_os = "macos")]
pub const MIC_ONLY: &str = "This Mac did not hand over its own sound, so only your microphone is recorded — the other people on a call will not be in the transcript. Allow Context under System Settings › Privacy & Security › Screen & System Audio Recording; the next meeting asks again.";
#[cfg(not(target_os = "macos"))]
pub const MIC_ONLY: &str = "This computer did not hand over its own sound, so only your microphone is recorded — the other people on a call will not be in the transcript. The next meeting tries again.";
/// A guess, and worded as one: a quiet call and a refused one look the same.
#[cfg(target_os = "macos")]
pub const SYSTEM_SILENT: &str = "No call audio heard yet. If people are talking, allow Context under System Settings › Privacy & Security › Screen & System Audio Recording. Your microphone is still being recorded.";
#[cfg(not(target_os = "macos"))]
pub const SYSTEM_SILENT: &str = "No call audio heard yet. If people are talking, check that the call plays through this computer. Your microphone is still being recorded.";

pub const ALREADY_RECORDING: &str = "This machine is already recording a meeting.";
pub const NOT_TAKEN: &str = "Your context would not take this meeting from this machine.";
pub const BLOCKED: &str = "You asked this app never to record the app you are in, so it did not start. Change that in the menu bar if you meant to.";
#[cfg(target_os = "macos")]
pub const MICROPHONE_PERMISSION: &str = "macOS has not granted this app the microphone yet, so nothing was recorded. Open System Settings → Privacy & Security → Microphone, enable Context, and record again.";
#[cfg(windows)]
pub const MICROPHONE_PERMISSION: &str = "Windows is not letting this app use the microphone, so nothing was recorded. Open Settings › Privacy & security › Microphone, turn on “Let desktop apps access your microphone”, and record again.";
#[cfg(not(any(target_os = "macos", windows)))]
pub const MICROPHONE_PERMISSION: &str = "This app may not use the microphone, so nothing was recorded. Allow it in your system settings, and record again.";
pub const JOURNAL_UNAVAILABLE: &str =
    "Recording didn’t start. Check free space and restart Context to recover any pending meeting.";
pub const CAPTURE_FAILED: &str = "The Context app on this machine could not open an input, so this meeting is typed. Your notes still land in your bucket.";
pub const NOTHING_TO_OPEN: &str = "There is nothing for this machine to record, so this meeting is typed. Your notes still land in your bucket.";
pub const CAPTURE_DISABLED: &str = "This machine is not recording meetings yet. Connect it from the menu bar — that dialog is where you say this machine may record, and it is what turns recording on.";
pub const MEETINGS_OFF: &str =
    "Meetings is off in your workspace, so nothing was recorded. Turn it on in Settings › Apps.";
pub const MICROPHONE_LOST: &str = "The microphone stopped and did not come back, so this recording ended early. What it heard before that is kept.";

pub const AUDIO_KEPT: &str = "Some audio could not be sent yet. It is kept on this computer, and its words join the meeting once it goes through.";
pub const CHUNK_DROPPED: &str = "Transcription is running behind, so a few seconds of audio were not transcribed. Recording continues.";
pub const CHUNK_FAILED: &str =
    "A few seconds of audio could not be transcribed. Recording continues.";
pub const TRANSCRIPTION_REFUSED: &str = "This meeting is not being transcribed — the gateway would not accept the audio. Your notes and the meeting still land in your bucket.";
pub const NO_SPEECH: &str = "No speech was heard in the last stretch of audio, so nothing was transcribed from it. Recording continues.";
