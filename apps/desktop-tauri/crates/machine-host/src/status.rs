//! What the page shows about this computer's runner. It crosses the bridge, so it never holds a credential or a path.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    #[default]
    Off,
    Unavailable,
    Starting,
    Online,
    Offline,
    Paused,
    NotReady,
    Failed,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct MachineStatus {
    /// This build has the runner in it.
    pub available: bool,
    /// The person turned it on.
    pub enabled: bool,
    pub state: RunState,
    pub slots: u8,
    pub busy: u8,
    /// This computer is being kept awake for Tex right now.
    pub awake: bool,
    /// A sentence, when something needs the person.
    pub message: Option<String>,
}

impl MachineStatus {
    pub(crate) fn wants_awake(&self) -> bool {
        use RunState::{Online, Paused, Starting};
        self.enabled && matches!(self.state, Online | Paused | Starting)
    }
}

/// What one line of the runner's output says, or `None` for a line that is not a status.
#[derive(Debug, PartialEq)]
pub struct Line {
    pub state: RunState,
    pub slots: u8,
    pub busy: u8,
    pub message: Option<String>,
}

pub fn read_line(line: &str) -> Option<Line> {
    let value: Value = serde_json::from_str(line).ok()?;
    let state = RunState::deserialize(value.get("state")?).ok()?;
    if matches!(state, RunState::Off | RunState::Unavailable) {
        return None;
    }
    let count = |name: &str| {
        let n = value.get(name).and_then(Value::as_u64).unwrap_or(0);
        u8::try_from(n).ok().filter(|n| *n <= 64).unwrap_or(0)
    };
    let message = value.get("message").and_then(Value::as_str);
    Some(Line {
        state,
        slots: count("slots"),
        busy: count("busy"),
        message: message
            .filter(|m| !m.is_empty())
            .map(|m| m.chars().take(200).collect()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_status_is_read_and_only_what_makes_sense_in_it() {
        let line = read_line(r#"{"state":"online","slots":4,"busy":1,"path":"/secret"}"#).unwrap();
        assert_eq!(
            (line.state, line.slots, line.busy),
            (RunState::Online, 4, 1)
        );
        for odd in [
            "Looking for Claude Code",
            r#"{"state":"hacked"}"#,
            r#"{"state":"off"}"#,
            "[]",
            "",
        ] {
            assert_eq!(read_line(odd), None, "{odd}");
        }
        let line =
            read_line(r#"{"state":"notReady","slots":9999,"busy":-1,"message":""}"#).unwrap();
        assert_eq!((line.slots, line.busy, line.message), (0, 0, None));
        let long = format!(r#"{{"state":"failed","message":"{}"}}"#, "é".repeat(500));
        assert_eq!(
            read_line(&long).unwrap().message.unwrap().chars().count(),
            200
        );
    }

    #[test]
    fn the_page_gets_the_spelling_it_already_reads() {
        let status = MachineStatus {
            state: RunState::NotReady,
            ..Default::default()
        };
        let want = r#"{"available":false,"enabled":false,"state":"notReady","slots":0,"busy":0,"awake":false,"message":null}"#;
        assert_eq!(serde_json::to_string(&status).unwrap(), want);
    }
}
