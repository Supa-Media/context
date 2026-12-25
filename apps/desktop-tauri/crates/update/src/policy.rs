//! When to check for an update, and when one may be installed.
//!
//! A port of `apps/desktop/src/core/update/policy.ts`, whose rules the owner
//! agreed: an update must never interrupt a meeting.

use std::time::Duration;

/// Long enough that opening the app does not also wait on the network.
pub const LAUNCH_DELAY: Duration = Duration::from_secs(60);
pub const INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum State {
    #[default]
    Idle,
    Checking,
    Downloading,
    /// Downloaded and verified while a meeting was recording.
    WaitingForMeeting,
    Ready,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Event {
    CheckStarted,
    NothingNew,
    Failed,
    Available,
    /// `recording` is read at the moment the download finished.
    Downloaded {
        recording: bool,
    },
    MeetingEnded,
}

/// An event that does not apply to the current state changes nothing.
pub fn next(state: State, event: Event) -> State {
    match (state, event) {
        (State::Idle, Event::CheckStarted) => State::Checking,
        (State::Checking, Event::NothingNew) => State::Idle,
        (State::Checking | State::Downloading, Event::Failed) => State::Idle,
        (State::Checking, Event::Available) => State::Downloading,
        (State::Downloading, Event::Downloaded { recording: true }) => State::WaitingForMeeting,
        (State::Downloading, Event::Downloaded { recording: false }) => State::Ready,
        (State::WaitingForMeeting, Event::MeetingEnded) => State::Ready,
        _ => state,
    }
}

/// Whether the app may be replaced right now. `recording` must be read at the
/// moment of asking: a meeting can start after the update became ready.
pub fn may_install(state: State, recording: bool) -> bool {
    state == State::Ready && !recording
}

/// Asked every minute rather than set as one six-hour timer, because a timer
/// does not run while a laptop sleeps. Both ages are on the wall clock.
pub fn should_check(since_launch: Duration, since_last_check: Option<Duration>) -> bool {
    match since_last_check {
        None => since_launch >= LAUNCH_DELAY,
        Some(age) => age >= INTERVAL,
    }
}
