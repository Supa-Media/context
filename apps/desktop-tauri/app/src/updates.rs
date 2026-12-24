//! Checking for a new version. The packaging work replaces [`NoUpdates`].

use std::sync::Arc;

use crate::dialogs::{self, Words};
use crate::shell::Shell;

pub trait UpdateService: Send + Sync + 'static {
    /// "Check for Updates…". The service says what it found.
    fn check(&self, shell: &Arc<Shell>);
    /// A new version is downloaded, so the menu bar offers a restart.
    fn ready(&self) -> bool;
    fn install(&self, shell: &Arc<Shell>);
}

pub struct NoUpdates;

impl UpdateService for NoUpdates {
    fn check(&self, shell: &Arc<Shell>) {
        dialogs::tell(
            shell,
            Words {
                title: "This version of Context does not update itself yet",
                detail: "Download the newest version from context.lc.",
            },
        );
    }
    fn ready(&self) -> bool {
        false
    }
    fn install(&self, _shell: &Arc<Shell>) {}
}
