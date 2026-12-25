//! What a goodbye from the gateway ends the runner with.

use crate::protocol;

/// The gateway ended this runner for good. The app that started it decides what to do by the exit code: the Mac app
/// (`apps/desktop/src/main/machineRunner.ts`) knows only `EXIT_GRANT_REFUSED`, the Tauri one
/// (`apps/desktop-tauri/crates/machine-host`) all of them.
#[derive(Debug)]
pub(crate) struct Ended(pub(crate) protocol::GoodbyeReason);

/// The machine grant is dead: the owner disconnected this computer in Context, or the gateway no longer knows it.
const EXIT_GRANT_REFUSED: i32 = 3;
/// The grant does not go with this machine's key.
const EXIT_WRONG_KEY: i32 = 4;
/// Another runner connected as this machine.
const EXIT_REPLACED: i32 = 5;

impl Ended {
    fn code(&self) -> i32 {
        use protocol::GoodbyeReason::*;
        match self.0 {
            Revoked => EXIT_GRANT_REFUSED,
            BadSignature => EXIT_WRONG_KEY,
            Replaced => EXIT_REPLACED,
            Protocol => 1,
        }
    }
}

impl std::fmt::Display for Ended {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        use protocol::GoodbyeReason::*;
        f.write_str(match self.0 {
            Revoked => "this machine was disconnected in Context; run `context-machine pair` to connect it again",
            Replaced => "another runner connected as this machine",
            BadSignature => "the gateway did not accept this machine's key; run `context-machine pair` again",
            Protocol => "the gateway did not understand this runner; update it",
        })
    }
}

impl std::error::Error for Ended {}

/// The exit code for an error: the gateway's goodbye has its own (`Ended`), anything else is 1.
pub(crate) fn exit_code(e: &anyhow::Error) -> i32 {
    e.downcast_ref::<Ended>().map_or(1, Ended::code)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Mac app clears its stored grant only on exit code 3
    /// (`EXIT_GRANT_REFUSED` in `machineRunner.ts`). `run` used to exit 1 for
    /// every error, so a disconnected Mac kept trying a dead grant. The Tauri
    /// app also tells 4 and 5 apart.
    #[test]
    fn a_revoked_grant_exits_3_and_nothing_else_does() {
        use protocol::GoodbyeReason::*;
        let ended = |reason| anyhow::Error::from(Ended(reason));
        for (reason, code) in [
            (Revoked, 3),
            (BadSignature, 4),
            (Replaced, 5),
            (Protocol, 1),
        ] {
            assert_eq!(exit_code(&ended(reason)), code, "{reason:?}");
        }
        assert_eq!(exit_code(&anyhow::anyhow!("pair first")), 1);
        // Context added on the way up does not hide it.
        assert_eq!(exit_code(&ended(Revoked).context("run")), 3);
        assert!(format!("{:#}", ended(Revoked)).contains("context-machine pair"));
    }
}
