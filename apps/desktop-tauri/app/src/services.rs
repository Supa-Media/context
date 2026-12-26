//! Where a crate's native work is plugged into the app.
//!
//! This is the one file another piece of work changes to arrive: build the
//! service from [`Plumbing`] and put it in [`Native`] in place of
//! [`Unavailable`]. Everything it needs is an argument, and none of it is Tauri.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use async_trait::async_trait;
use context_connection::{Credential, Owner, SecretStore, TokenSource};
use context_desktop_bridge::origin::{origin_of, DEFAULT_CONSOLE_URL};
use context_desktop_bridge::services::{
    CaptureService, ImessageService, LocalAgentService, MachineService, MeetingsService,
    OfflineService, Unavailable,
};
use context_desktop_bridge::EventSink;
use context_messages::Library;
use context_messages_send::{offer, MessagesSend, Osascript, Timing};
use context_messages_service::{Messages, Ops, Setup};
use context_settings::{SettingsStore, DEFAULT_GATEWAY_ENDPOINT};
use url::Url;

use crate::flags::Flags;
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
    /// What this launch was asked to do.
    pub flags: Flags,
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
    let imessage = messages(
        &plumbing,
        cfg!(target_os = "macos"),
        Library::of_this_person,
    )
    .unwrap_or_else(|| Arc::new(Unavailable));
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
            plumbing.flags.preview(),
        )),
        local_agent: Arc::new(Unavailable),
        offline: stores::open(&plumbing.data_dir),
    }
}

/// Whether this launch reads Messages. Only the preview does, until reading has
/// been tried on a real Mac. In the released app Settings says it is not in this
/// version, nothing dials, and what the Electron app backed up stays where it is.
///
/// It is for the person's own copy, as installed: with the app's own folder and
/// Context's own page, on a Mac, and never on made-up data.
fn reads_messages(flags: &Flags, mac: bool) -> bool {
    let own_page = Url::parse(DEFAULT_CONSOLE_URL).ok();
    flags.preview()
        && mac
        && !flags.fake
        && !flags.custom_data_dir
        && own_page.is_some_and(|own| origin_of(&own) == origin_of(&flags.live))
}

/// The connection, while it is to Context's own server. To Messages, a
/// connection to any other is no connection.
struct ContextOnly(Arc<dyn TokenSource>);

impl ContextOnly {
    fn holds(&self) -> bool {
        self.0.base_url().is_some_and(|url| is_contexts(&url))
    }
}

fn is_contexts(address: &str) -> bool {
    let origin = |address: &str| {
        let url = Url::parse(address).ok()?;
        (url.username().is_empty() && url.password().is_none()).then(|| url.origin())
    };
    origin(address).is_some_and(|given| Some(given) == origin(DEFAULT_GATEWAY_ENDPOINT))
}

#[async_trait]
impl TokenSource for ContextOnly {
    fn base_url(&self) -> Option<String> {
        self.0.base_url().filter(|url| is_contexts(url))
    }
    fn scope(&self) -> Option<String> {
        self.0.scope().filter(|_| self.holds())
    }
    async fn token(&self) -> Option<String> {
        self.credential().await.map(|held| held.token)
    }
    /// The address and the token come together, so a connection that moved
    /// since [`TokenSource::base_url`] was asked gives nothing.
    async fn credential(&self) -> Option<Credential> {
        let held = self.0.credential().await?;
        is_contexts(&held.base_url).then_some(held)
    }
    fn owner(&self) -> Option<Owner> {
        self.0.owner().filter(|_| self.holds())
    }
    async fn refused(&self, token: &str) {
        self.0.refused(token).await;
    }
}

/// `library` is the person's own Messages, and is not opened unless it may be.
fn messages(
    plumbing: &Plumbing,
    mac: bool,
    library: impl FnOnce() -> Option<Library>,
) -> Option<Arc<dyn ImessageService>> {
    if !reads_messages(&plumbing.flags, mac) {
        return None;
    }
    let library = library()?;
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
        tokens: Arc::new(ContextOnly(plumbing.tokens.clone())),
        events: plumbing.events.clone(),
        reader: Arc::new(library),
        ops: offer(Ops::new(), sending.clone()),
        sending,
    };
    let on = tauri::async_runtime::handle();
    Some(Arc::new(Messages::start(setup, on.inner())))
}

#[cfg(test)]
mod tests;
