//! "Let Tex use this Mac": running `context-machine` (`apps/machine-runner`) as a process of its own.
//!
//! A separate process because the runner starts itself again for its hooks, handles its own signals and aborts on a
//! panic: linked in, its crash would end a recording. `docs/decisions/desktop/machine-host.md` has the reasoning.
//!
//! The grant never travels in an argument or the environment, which any process of this account can read. It goes as the
//! path of a 0600 file in a fresh folder, deleted once the runner has read it, and whenever the runner ends.
//!
//! One thread owns the runner and every decision about it, so a start that finishes late cannot bring back a runner
//! somebody has turned off.

mod computer;
mod host;
mod register;
mod service;
mod status;

pub use computer::{login_path, runner_path, Computer, ThisComputer};
pub use host::{restart_after, Config, GrantStore, MachineHost, Program};
pub use register::Connection;
pub use service::{runs as service_runs, service_runs_for_me, service_works_for_me};
pub use status::{MachineStatus, RunState};
