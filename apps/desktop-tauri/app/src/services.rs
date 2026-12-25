//! Where a crate's native work is plugged into the app.
//!
//! This is the one file another piece of work changes to arrive: build the
//! service from [`Plumbing`] and put it in [`Native`] in place of
//! [`Unavailable`]. Everything it needs is an argument, and none of it is Tauri.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use context_connection::{SecretStore, TokenSource};
use context_desktop_bridge::services::{
    CaptureService, ImessageService, LocalAgentService, MachineService, MeetingsService,
    OfflineService, Unavailable,
};
use context_desktop_bridge::EventSink;
use context_messages::Library;
use context_messages_send::{offer, MessagesSend, Osascript, Timing};
use context_messages_service::{Messages, Ops, Setup};
use context_settings::SettingsStore;

use crate::machine::Machine;
use crate::stores;

pub struct Plumbing {
    /// The app's own folder. What the Electron app left is imported into it.
    pub data_dir: PathBuf,
    pub settings: Arc<SettingsStore>,
    /// The gateway's address and a token for it, renewed when needed.
    pub tokens: Arc<dyn TokenSource>,
    /// Where this computer's own grant for Tex is kept, apart from the sign-in.
    pub machine_grant: Arc<dyn SecretStore>,
    /// The app runs on made-up data (`--fake`).
    pub fake: bool,
    /// The test build that sits beside the app the person uses (`Flags::preview`).
    pub preview: bool,
    /// Where the key is kept that seals meeting audio still to be sent.
    pub audio_key: Arc<dyn SecretStore>,
    /// Tell the page, and the menu bar, what changed.
    pub events: Arc<dyn EventSink>,
}

pub struct Native {
    pub capture: Arc<dyn CaptureService>,
    pub meetings: Arc<dyn MeetingsService>,
    pub imessage: Arc<dyn ImessageService>,
    pub machine: Arc<dyn MachineService>,
    pub local_agent: Arc<dyn LocalAgentService>,
    /// `None` when it would not open.
    pub offline: Option<Arc<dyn OfflineService>>,
}

/// Runs before settings, the outbox or the credential is opened, so a folder an
/// older version left can be put right first.
pub fn before_state(data_dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(data_dir)
        .map_err(|_| "the app's data folder could not be made".to_owned())
}

/// Called on the main thread before the event loop. Start slow work on
/// `tauri::async_runtime`, not here.
pub fn native(plumbing: Plumbing) -> Native {
    let (capture, meetings): (Arc<dyn CaptureService>, Arc<dyn MeetingsService>) =
        match crate::meetings::open(&plumbing) {
            Ok(both) => (both.clone(), both),
            // Recording with nowhere to keep the words would lose them.
            Err(why) => {
                eprintln!("[desktop] meetings are off for this launch: {why}");
                (Arc::new(Unavailable), Arc::new(Unavailable))
            }
        };
    let imessage = messages(&plumbing).unwrap_or_else(|| Arc::new(Unavailable));
    Native {
        capture,
        meetings,
        imessage,
        machine: Arc::new(Machine::new(
            &plumbing.data_dir,
            plumbing.settings,
            plumbing.tokens,
            plumbing.machine_grant,
            plumbing.events,
        )),
        local_agent: Arc::new(Unavailable),
        offline: stores::open(&plumbing.data_dir),
    }
}

/// Whether this app reads Messages. Only the preview does, until reading has
/// been tried on a real Mac. In the released app Settings says it is not in this
/// version, nothing dials, and what the Electron app backed up stays where it is.
///
/// Messages is only on a Mac, and a copy running on made-up data never opens the
/// person's own.
fn reads_messages(preview: bool, fake: bool, mac: bool) -> bool {
    preview && mac && !fake
}

fn messages(plumbing: &Plumbing) -> Option<Arc<dyn ImessageService>> {
    if !reads_messages(plumbing.preview, plumbing.fake, cfg!(target_os = "macos")) {
        return None;
    }
    let library = Library::of_this_person()?;
    let sending = Arc::new(MessagesSend::new(
        &plumbing.data_dir,
        library.clone(),
        Osascript,
        Timing::default(),
    ));
    let host = gethostname::gethostname();
    let setup = Setup {
        data_dir: &plumbing.data_dir,
        host: &host.to_string_lossy(),
        settings: plumbing.settings.clone(),
        tokens: plumbing.tokens.clone(),
        events: plumbing.events.clone(),
        reader: Arc::new(library),
        ops: offer(Ops::new(), sending.clone()),
        sending,
    };
    let on = tauri::async_runtime::handle();
    Some(Arc::new(Messages::start(setup, on.inner())))
}

#[cfg(test)]
mod tests {
    use super::reads_messages;

    #[test]
    fn only_the_preview_on_a_mac_reads_messages_and_never_on_made_up_data() {
        assert!(reads_messages(true, false, true));
        assert!(!reads_messages(false, false, true), "the released app");
        assert!(!reads_messages(true, true, true), "made-up data");
        assert!(!reads_messages(true, false, false), "not a Mac");
    }
}
