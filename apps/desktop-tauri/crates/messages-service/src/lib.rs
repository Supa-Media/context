//! Messages in the app: joins the reader (`crates/messages`) to the line the
//! workspace asks over (`crates/mac-link`), behind the person's own switch.
//!
//! Nothing is copied anywhere. The switch is read again for every ask, so
//! turning it off is over at once. The reasoning is in
//! `docs/decisions/communications/messages-live.md`.

mod device;
#[cfg(test)]
mod tests;

use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use async_trait::async_trait;
use context_connection::TokenSource;
use context_desktop_bridge::services::{Answer, ImessageService};
use context_desktop_bridge::types::{
    FullDiskAccess, ImessageSending, ImessageStatus, MessagesBackupDownload,
    MessagesBackupFilesChoice, MessagesLivePhase, MessagesLiveView,
};
use context_desktop_bridge::{BridgeEvent, EventSink};
pub use context_mac_link::Ops;
use context_mac_link::{AskError, Grant, MacLink, Nudge, State};
use context_messages::{machine_label, mask_account, Library, Permission, Refused, Texts};
use context_messages_send::{Automation, MessagesSend};
use context_settings::SettingsStore;
use serde_json::Value;
use tokio::runtime::Handle;
use tokio::sync::watch;

/// How often to look for what nothing announces: Full Disk Access being given,
/// and this Mac having slept.
const LOOK_EVERY: Duration = Duration::from_secs(10);
/// The clock moved this much further than the app ran: the Mac slept.
const SLEPT: Duration = Duration::from_secs(20);

/// This person's Messages, as far as the app asks.
pub trait Reader: Send + Sync + 'static {
    fn permission(&self) -> Permission;
    /// The account Messages is signed into, whole.
    fn account(&self) -> Option<String>;
    /// Reads the disk: call it where blocking is fine.
    fn answer(&self, op: &str, args: Value) -> Result<Value, Refused>;
}

impl Reader for Library {
    fn permission(&self) -> Permission {
        Library::permission(self)
    }
    fn account(&self) -> Option<String> {
        Library::account(self).ok().flatten()
    }
    fn answer(&self, op: &str, args: Value) -> Result<Value, Refused> {
        Texts::new(self.clone()).answer(op, args)
    }
}

/// The person's switch for texting from this Mac. Its own, apart from reading.
#[async_trait]
pub trait Sending: Send + Sync + 'static {
    fn state(&self) -> ImessageSending;
    /// What came of it is in [`Sending::state`]: macOS may say no.
    async fn set_enabled(&self, enabled: bool) -> Result<(), &'static str>;
}

#[async_trait]
impl<T, M> Sending for MessagesSend<T, M>
where
    T: context_messages_send::Texts,
    M: context_messages_send::Messages,
{
    fn state(&self) -> ImessageSending {
        let state = MessagesSend::state(self);
        ImessageSending {
            enabled: state.enabled,
            automation: match state.automation {
                Automation::Granted => FullDiskAccess::Granted,
                Automation::Denied => FullDiskAccess::Denied,
                Automation::Unknown => FullDiskAccess::Unknown,
            },
        }
    }
    async fn set_enabled(&self, enabled: bool) -> Result<(), &'static str> {
        let set = MessagesSend::set_enabled(self, enabled).await;
        set.map(drop).map_err(|refused| refused.code())
    }
}

/// What the service is built from.
pub struct Setup<'a> {
    pub data_dir: &'a Path,
    /// What this Mac calls itself.
    pub host: &'a str,
    pub settings: Arc<SettingsStore>,
    pub tokens: Arc<dyn TokenSource>,
    pub events: Arc<dyn EventSink>,
    pub reader: Arc<dyn Reader>,
    /// Other things this Mac answers over the same line. The switch here is
    /// about reading, and does not cover them.
    pub ops: Ops,
    /// Texting from this Mac, whose ops are in `ops`.
    pub sending: Arc<dyn Sending>,
}

pub struct Messages {
    held: Arc<Held>,
    nudge: Nudge,
    /// Dropped with the service, which closes the line.
    _open: watch::Sender<bool>,
}

struct Held {
    settings: Arc<SettingsStore>,
    tokens: Arc<dyn TokenSource>,
    events: Arc<dyn EventSink>,
    reader: Arc<dyn Reader>,
    sending: Arc<dyn Sending>,
    machine: Option<String>,
    line: Mutex<State>,
    account: Mutex<Option<String>>,
    told: Mutex<Option<ImessageStatus>>,
}

struct ThisMac(Arc<dyn TokenSource>);

impl Grant for ThisMac {
    fn gateway(&self) -> Option<String> {
        self.0.base_url()
    }
    async fn token(&self) -> Option<String> {
        self.0.token().await
    }
    async fn refused(&self, token: &str) {
        self.0.refused(token).await;
    }
}

impl Messages {
    /// Opens the line and keeps it open. Returns at once.
    pub fn start(setup: Setup<'_>, on: &Handle) -> Self {
        let name = setup
            .settings
            .get()
            .device_name
            .or_else(|| machine_label(setup.host));
        let device = device::this_mac(
            setup.data_dir,
            setup.host,
            name.as_deref().unwrap_or("This Mac"),
        );
        let held = Arc::new(Held {
            settings: setup.settings,
            tokens: setup.tokens.clone(),
            events: setup.events,
            reader: setup.reader,
            sending: setup.sending,
            machine: name,
            line: Mutex::new(State::Offline),
            account: Mutex::default(),
            told: Mutex::default(),
        });

        let ops = context_messages::OPS.iter().fold(setup.ops, |ops, op| {
            let held = held.clone();
            ops.on(op, move |args| held.clone().answer(op, args))
        });
        let link = MacLink::new(device, ThisMac(setup.tokens), ops);
        let nudge = link.nudge();
        let (open, stop) = watch::channel(false);
        on.spawn(held.clone().look(nudge.clone(), stop.clone()));
        let line = held.clone();
        on.spawn(async move {
            link.run(stop, |state| {
                *lock(&line.line) = state;
                line.tell();
            })
            .await;
        });
        Self {
            held,
            nudge,
            _open: open,
        }
    }
}

impl Held {
    fn on(&self) -> bool {
        self.settings.get().messages_backup
    }

    async fn answer(self: Arc<Self>, op: &'static str, args: Value) -> Result<Value, AskError> {
        if !self.on() {
            return Err(AskError::new("off"));
        }
        let reader = self.reader.clone();
        let answered = tokio::task::spawn_blocking(move || reader.answer(op, args)).await;
        // Turned off while it was being read: it is not said.
        if !self.on() {
            return Err(AskError::new("off"));
        }
        answered
            .unwrap_or(Err(Refused::Unreadable))
            .map_err(|refused| AskError::new(refused.code()))
    }

    fn status(&self) -> ImessageStatus {
        let enabled = self.on();
        let permission = self.reader.permission();
        let phase = match (permission, *lock(&self.line)) {
            _ if !enabled => MessagesLivePhase::Off,
            (Permission::Denied, _) => MessagesLivePhase::NeedsPermission,
            (Permission::Unknown, _) => MessagesLivePhase::NoMessages,
            _ if self.tokens.base_url().is_none() => MessagesLivePhase::NotConnected,
            (_, State::SignedOut) => MessagesLivePhase::NotConnected,
            (_, State::NotAllowed) => MessagesLivePhase::NotAllowed,
            (_, State::Offline) => MessagesLivePhase::Offline,
            (_, State::Online) => MessagesLivePhase::Online,
        };
        ImessageStatus {
            enabled,
            permission: match permission {
                Permission::Granted => FullDiskAccess::Granted,
                Permission::Denied => FullDiskAccess::Denied,
                Permission::Unknown => FullDiskAccess::Unknown,
            },
            live: Some(MessagesLiveView {
                phase,
                account: lock(&self.account).clone(),
                machine: self.machine.clone(),
            }),
            sending: Some(self.sending.state()),
            ..Default::default()
        }
    }

    /// Tells the page, when there is something new to tell.
    fn tell(&self) {
        let now = self.status();
        let new = lock(&self.told).replace(now.clone()).as_ref() != Some(&now);
        if new {
            self.events.emit(BridgeEvent::Imessage(now));
        }
    }

    async fn look(self: Arc<Self>, nudge: Nudge, mut stop: watch::Receiver<bool>) {
        let mut ran = Instant::now();
        let mut clock = SystemTime::now();
        loop {
            let held = self.clone();
            let _ = tokio::task::spawn_blocking(move || {
                if lock(&held.account).is_none() && held.reader.permission() == Permission::Granted
                {
                    let account = held.reader.account();
                    *lock(&held.account) = account.as_deref().and_then(mask_account);
                }
                held.tell();
            })
            .await;
            tokio::select! {
                _ = stop.changed() => return,
                () = tokio::time::sleep(LOOK_EVERY) => {}
            }
            if slept(ran.elapsed(), clock.elapsed().unwrap_or_default()) {
                nudge.now();
            }
            (ran, clock) = (Instant::now(), SystemTime::now());
        }
    }
}

/// macOS stops the running clock while the Mac sleeps, and not the one on the wall.
fn slept(ran: Duration, passed: Duration) -> bool {
    passed.saturating_sub(ran) >= SLEPT
}

#[async_trait]
impl ImessageService for Messages {
    fn status(&self) -> ImessageStatus {
        self.held.status()
    }

    async fn set_enabled(&self, enabled: bool) -> Answer<()> {
        let kept = self
            .held
            .settings
            .update(|settings| settings.messages_backup = enabled);
        self.held.tell();
        kept.map_err(|_| "That choice could not be saved on this Mac.".to_owned())
    }

    async fn set_sending(&self, enabled: bool) -> Answer<()> {
        let set = self.held.sending.set_enabled(enabled).await;
        self.held.tell();
        set.map_err(str::to_owned)
    }

    /// Nothing is copied, so there is no choice of what.
    async fn set_files(&self, _choice: MessagesBackupFilesChoice) -> Answer<()> {
        Err("This app copies no messages.".to_owned())
    }

    async fn download(&self) -> Answer<MessagesBackupDownload> {
        Ok(MessagesBackupDownload::Failed {
            problem: "not_available".to_owned(),
        })
    }

    /// The backup an earlier app made was deleted. This one keeps no place in it.
    async fn forget(&self) -> Answer<()> {
        Ok(())
    }

    fn connection_moved(&self) {
        self.nudge.now();
        self.held.tell();
    }
}

/// Nothing here can be left half changed, so a panic elsewhere costs nothing.
fn lock<T>(held: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    held.lock().unwrap_or_else(PoisonError::into_inner)
}
