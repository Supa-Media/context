//! What one launch holds, and how it starts and stops.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use context_connection::{Connector, GatewayConnection, KeychainStore, MemoryStore, SecretStore};
use context_desktop_bridge::services::{CapturePhase, Services};
use context_desktop_bridge::{BridgeEvent, EventSink, Host};
use context_mirror::Mirror;
use context_settings::SettingsStore;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use url::Url;

use crate::calendar::Calendar;
use crate::connect::ConnectFlow;
use crate::flags::Flags;
use crate::moving::Moved;
use crate::page::Page;
use crate::platform::Platform;
use crate::rest::Rest;
use crate::services::{self, Plumbing};
use crate::updates::{UpdateService, Updates};
use crate::{menu, notices, picture, smoke, tray, window};

/// How long quitting waits for a recording to be closed and the runner to stop.
const STOP_PATIENCE: Duration = Duration::from_secs(10);
/// How long the menu bar icon and the sign-in wait for the first screen.
const FIRST_SCREEN: Duration = Duration::from_millis(1_500);
const LOOK_EVERY: Duration = Duration::from_millis(25);

pub struct Shell {
    pub app: AppHandle,
    pub live: Url,
    pub data_dir: PathBuf,
    pub flags: Flags,
    pub settings: Arc<SettingsStore>,
    pub connection: Arc<GatewayConnection>,
    pub page: Page,
    /// The console kept on this disk. `None` only when the address is not a web one.
    pub mirror: Option<Arc<Mirror>>,
    pub calendar: Mutex<Calendar>,
    pub connect: ConnectFlow,
    pub updates: Arc<dyn UpdateService>,
    /// What the Electron app left for this window.
    pub moved: Moved,
    pub tray: Mutex<Option<tray::Drawn>>,
    pub rest: Rest,
    host: OnceLock<Host>,
    stopping: AtomicBool,
}

impl Shell {
    pub fn of(app: &AppHandle) -> Option<Arc<Self>> {
        app.try_state::<Arc<Self>>()
            .map(|held| held.inner().clone())
    }

    /// Runs on the main thread, before the event loop. Nothing here may wait on
    /// the network or the keychain, and the window is not made here: it waits for
    /// the event loop to turn, in `finish_starting`.
    pub fn start(
        app: &AppHandle,
        flags: Flags,
        moved: Moved,
    ) -> Result<Arc<Self>, Box<dyn std::error::Error>> {
        let settings = Arc::new(SettingsStore::open(&flags.data_dir));
        let secret = |what| -> Arc<dyn SecretStore> {
            if flags.fake {
                Arc::new(MemoryStore::default())
            } else {
                Arc::new(KeychainStore::open(&keychain_account(what, &flags)))
            }
        };
        let (store, machine_grant) = (secret("connection"), secret("machine-connection"));
        let audio_key = secret("meeting-audio");
        let revoked = app.clone();
        let connection = Arc::new(GatewayConnection::new(store, Connector::new(), move || {
            if let Some(shell) = Shell::of(&revoked) {
                shell.connection_moved();
            }
        }));

        let shell = Arc::new(Self {
            app: app.clone(),
            live: flags.live.clone(),
            data_dir: flags.data_dir.clone(),
            settings: settings.clone(),
            connection: connection.clone(),
            page: Page::new(flags.live.clone()),
            mirror: Mirror::open(
                &flags.data_dir,
                flags.live.as_str(),
                &app.package_info().version.to_string(),
            )
            .map(Arc::new),
            calendar: Mutex::default(),
            connect: ConnectFlow::default(),
            updates: Arc::new(Updates::new(app, &flags)),
            moved,
            tray: Mutex::default(),
            rest: Rest::default(),
            host: OnceLock::new(),
            stopping: AtomicBool::new(false),
            flags,
        });
        let native = services::native(Plumbing {
            data_dir: shell.data_dir.clone(),
            settings,
            tokens: connection.clone(),
            machine_grant,
            flags: shell.flags.clone(),
            audio_key,
            events: Arc::new(Events(shell.clone())),
        });
        let _ = shell.host.set(Host::new(Services {
            capture: native.capture,
            meetings: native.meetings,
            imessage: native.imessage,
            machine: native.machine,
            local_agent: native.local_agent,
            offline: native.offline,
            connection: Arc::new(crate::connect::Connection(shell.clone())),
            platform: Arc::new(Platform(shell.clone())),
        }));
        app.manage(shell.clone());

        // Before the launch is over, or a press on a notification that started
        // the app is lost.
        notices::prepare(&shell);
        tauri::async_runtime::spawn(shell.clone().finish_starting());
        Ok(shell)
    }

    /// One piece to a turn of the event loop. WebKit's process can only be told
    /// what to do, and the window can only draw, between turns.
    async fn finish_starting(self: Arc<Self>) {
        self.on_main(|shell| {
            if let Err(why) = window::create(shell) {
                eprintln!("[desktop] there is no window: {why}");
                crate::leave::now(1);
            }
            if let Some(link) = &shell.flags.link {
                window::open_link(shell, link);
            }
        })
        .await;
        // Everything from here on, the first screen does not need.
        self.on_main(|shell| {
            if let Err(why) = menu::install(shell) {
                eprintln!("[desktop] no menu: {why}");
            }
        })
        .await;
        for _ in 0..FIRST_SCREEN.as_millis() / LOOK_EVERY.as_millis() {
            if self.page.console_is_up() {
                break;
            }
            tokio::time::sleep(LOOK_EVERY).await;
        }
        self.on_main(tray::create).await;
        crate::calendar::tick(&self);
        self.updates.start(&self);
        self.on_main(|shell| shell.moved.say(shell)).await;
        smoke::report(&self);
        self.connection.load().await;
        self.connection_moved();
        self.services().machine.resume().await;
    }

    pub(crate) async fn on_main(self: &Arc<Self>, work: fn(&Arc<Self>)) {
        let (done, finished) = tokio::sync::oneshot::channel();
        let shell = self.clone();
        let asked = self.app.run_on_main_thread(move || {
            work(&shell);
            let _ = done.send(());
        });
        if asked.is_ok() {
            let _ = finished.await;
        }
    }

    pub fn host(&self) -> &Host {
        self.host.get().expect("set before the shell is managed")
    }

    pub fn services(&self) -> &Services {
        self.host().services()
    }

    pub fn recording(&self) -> bool {
        matches!(
            self.services().capture.tray().phase,
            CapturePhase::Recording | CapturePhase::Finalizing
        )
    }

    pub fn emit(self: &Arc<Self>, event: BridgeEvent) {
        #[cfg(target_os = "macos")]
        if let BridgeEvent::Level(level) = &event {
            extern "C" {
                fn context_panel_level(value: f32);
            }
            unsafe { context_panel_level(level.mic.max(level.system_audio)) };
        }
        let redraw = !matches!(event, BridgeEvent::Segment(_) | BridgeEvent::Level(_));
        window::push(self, &event);
        if redraw {
            tray::refresh(self);
        }
    }

    /// The grant changed: tell the page, the menu bar and the queue.
    pub fn connection_moved(self: &Arc<Self>) {
        #[cfg(target_os = "macos")]
        if let Some(shares) = self.app.try_state::<context_device_link::Shares>() {
            crate::device::account_changed(self);
            shares.retain_owner(context_connection::TokenSource::owner(
                self.connection.as_ref(),
            ));
        }
        let view = self.services().connection.view();
        self.emit(BridgeEvent::Connection(view));
        self.services().meetings.drain();
        self.services().imessage.connection_moved();
    }

    /// Quit from a menu: a recording is ended first, then the runner.
    pub fn quit(self: &Arc<Self>) {
        #[cfg(target_os = "macos")]
        if crate::device::finish(self, crate::device::Finish::Quit) {
            return;
        }
        self.quit_after_save();
    }

    pub(crate) fn quit_after_save(self: &Arc<Self>) {
        if self.stopping.swap(true, Ordering::SeqCst) {
            return;
        }
        let shell = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::join!(shell.stop_work(), picture::keep(shell.clone()));
            shell.app.exit(0);
        });
    }

    /// The process is ending now, whoever asked. The last chance to close a
    /// recording that `quit` never saw.
    pub fn stop_now(self: &Arc<Self>) {
        if !self.stopping.swap(true, Ordering::SeqCst) {
            picture::forget_if_left(self);
            tauri::async_runtime::block_on(self.stop_work());
        }
    }

    async fn stop_work(&self) {
        let services = self.services();
        let work = async {
            if self.recording() {
                let _ = services.capture.end_from_tray().await;
            }
            services.machine.shutdown().await;
        };
        let _ = tokio::time::timeout(STOP_PATIENCE, work).await;
    }
}

/// Two copies of the app with different folders never share a credential.
pub fn keychain_account(what: &str, flags: &Flags) -> String {
    if !flags.custom_data_dir && !flags.preview() {
        return what.to_owned();
    }
    let name: String = folder_id(flags)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("{what}-{name}")
}

/// Sixteen bytes that name a data folder.
pub fn folder_id(flags: &Flags) -> [u8; 16] {
    let digest = Sha256::digest(flags.data_dir.as_os_str().as_encoded_bytes());
    digest[..16].try_into().expect("a digest is 32 bytes")
}

struct Events(Arc<Shell>);

impl EventSink for Events {
    fn emit(&self, event: BridgeEvent) {
        // A service can speak while the others are still being made. The page
        // reads the state when it loads, so nothing is missed.
        if self.0.host.get().is_some() {
            self.0.emit(event);
        }
    }
}
