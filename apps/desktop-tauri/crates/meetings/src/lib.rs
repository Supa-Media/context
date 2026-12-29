//! Meeting recording for the Context desktop app.
//!
//! [`Service`] is the way in. It notices a meeting, asks, opens the microphone
//! and this machine's own sound, sends each short piece to be transcribed, and
//! files the words through the host's outbox. The host supplies the connection
//! ([`gateway::Gateway`]), the outbox ([`gateway::MeetingQueue`]) and the
//! settings, and draws whatever a person sees.
//!
//! Three rules hold everywhere here:
//!
//! - Nothing records without a yes for that meeting, and detection only asks.
//! - Audio is on disk only until its words are safe, and only sealed.
//! - Logs carry ids and counts, never a word from a meeting.

use context_recordings::audio;
pub mod collect;
pub mod consent;
pub mod controller;
pub mod desktop;
pub mod detect;
mod evidence;
pub mod gateway;
pub mod journal;
pub mod notices;
pub mod protocol;
mod refusal;
mod request;
pub mod service;
pub mod spool;
pub mod transcribe;

use std::sync::Arc;

pub use controller::{Controller, SessionView};
pub use service::{DetectionUpdate, Service};

#[derive(Debug, Clone)]
pub enum Event {
    /// Words arrived for the open meeting.
    Segment(protocol::TranscriptSegment),
    Level(audio::Level),
    /// Something a page or the tray shows may be different. Read it again.
    Changed,
    Detection(Box<DetectionUpdate>),
    /// A meeting was noticed. Answer with `Service::accept` or `decline`.
    Ask {
        episode: String,
        title: Option<String>,
    },
    /// A sentence for a person who pressed something that could not be done.
    Explain(&'static str),
}

/// Called from this crate's threads, never while it holds a lock. Return soon:
/// the recorder may be waiting.
pub type EventSink = Arc<dyn Fn(Event) + Send + Sync>;

#[cfg(test)]
extern crate self as context_meetings;
#[cfg(test)]
#[path = "../tests/support/mod.rs"]
mod support;
