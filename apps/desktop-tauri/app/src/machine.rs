//! "Let Tex use this Mac": `context-machine-host` as the page's `machine`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use async_trait::async_trait;
use context_connection::{SecretStore, TokenSource};
use context_desktop_bridge::services::{Answer, MachineService};
use context_desktop_bridge::types::{MachineRunState, MachineRunStatus};
use context_desktop_bridge::{BridgeEvent, EventSink};
use context_machine_host::{
    login_path, restart_after, runner_path, service_runs_for_me, service_works_for_me, Config,
    Connection, GrantStore, MachineHost, MachineStatus, Program, ThisComputer,
};
use context_settings::SettingsStore;
use serde_json::json;
use tauri::async_runtime::block_on;

use crate::flags::packaged;

/// Not in a Windows download yet, so there it is never found.
const RUNNER: &str = "context-machine";
const NOT_HERE: &str = "This Mac could not be turned on for Tex.";
const NOT_SAVED: &str = "The app could not save that choice, so it may be forgotten when it quits.";

pub struct Machine(Arc<Inner>);

struct Inner {
    program: Option<PathBuf>,
    data_dir: PathBuf,
    settings: Arc<SettingsStore>,
    tokens: Arc<dyn TokenSource>,
    grants: Arc<dyn SecretStore>,
    events: Arc<dyn EventSink>,
    /// A test build gives way only to a system service that is loaded, not to its file alone. Off in the released
    /// app until the project's owner turns it on.
    preview: bool,
    /// Opened on first use, because it reads the keychain, which can wait on a dialog.
    host: OnceLock<Option<MachineHost>>,
    /// One turn of the switch at a time, so what is saved is what was asked for last.
    turning: Mutex<()>,
}

struct Grants(Arc<dyn SecretStore>);

impl GrantStore for Grants {
    fn read(&self) -> Option<String> {
        self.0.read()
    }
    fn write(&self, grant: &str) {
        let _ = self.0.write(grant);
    }
    fn clear(&self) {
        self.0.clear();
    }
}

/// Beside the app's own program in a release, where the bundle puts it. A build from source names its own.
fn runner() -> Option<PathBuf> {
    let path = if packaged() {
        std::env::current_exe().ok()?.parent()?.join(RUNNER)
    } else {
        std::env::var_os("CONTEXT_MACHINE_RUNNER")?.into()
    };
    path.is_file().then_some(path)
}

fn for_page(status: &MachineStatus) -> MachineRunStatus {
    // The same fields and names on both sides, which the test below holds.
    serde_json::from_value(json!(status)).unwrap_or_default()
}

impl Machine {
    pub fn new(
        data_dir: &Path,
        settings: Arc<SettingsStore>,
        tokens: Arc<dyn TokenSource>,
        grants: Arc<dyn SecretStore>,
        events: Arc<dyn EventSink>,
        preview: bool,
    ) -> Self {
        Self(Arc::new(Inner {
            program: runner(),
            data_dir: data_dir.join("machine"),
            settings,
            tokens,
            grants,
            events,
            preview,
            host: OnceLock::new(),
            turning: Mutex::new(()),
        }))
    }

    /// Everything the host does can wait on the keychain, the runner or the network.
    async fn blocking<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Inner) -> T + Send + 'static,
    ) -> Option<T> {
        let inner = self.0.clone();
        tokio::task::spawn_blocking(move || work(&inner)).await.ok()
    }
}

impl Inner {
    fn host(&self) -> Option<&MachineHost> {
        let open = || {
            let (tokens, refusing) = (self.tokens.clone(), self.tokens.clone());
            let events = self.events.clone();
            let config = Config {
                program: self.program.clone().map(|path| Program {
                    path,
                    leading: vec![],
                }),
                data_dir: self.data_dir.clone(),
                grants: Box::new(Grants(self.grants.clone())),
                computer: Box::new(ThisComputer),
                connection: Box::new(move || {
                    Some(Connection {
                        endpoint: tokens.base_url()?,
                        token: block_on(tokens.token())?,
                    })
                }),
                refused: Box::new(move |token| block_on(refusing.refused(token))),
                path: Box::new(|| {
                    let home = dirs::home_dir().unwrap_or_default();
                    let inherited = std::env::var("PATH").ok();
                    runner_path(
                        login_path().as_deref(),
                        &home.to_string_lossy(),
                        inherited.as_deref(),
                    )
                }),
                service_here: Box::new(match self.preview {
                    true => service_runs_for_me,
                    false => service_works_for_me,
                }),
                restart_after,
            };
            MachineHost::open(config, move |status| {
                events.emit(BridgeEvent::Machine(for_page(status)));
            })
            .ok()
        };
        self.host.get_or_init(open).as_ref()
    }

    fn save(&self, enabled: bool) -> Answer<()> {
        if self.settings.get().machine_enabled == enabled {
            return Ok(());
        }
        self.settings
            .update(|s| s.machine_enabled = enabled)
            .map_err(|_| NOT_SAVED.to_owned())
    }
}

#[async_trait]
impl MachineService for Machine {
    fn status(&self) -> MachineRunStatus {
        if let Some(Some(host)) = self.0.host.get() {
            return for_page(&host.status());
        }
        let available = self.0.program.is_some();
        let enabled = available && self.0.settings.get().machine_enabled;
        MachineRunStatus {
            available,
            enabled,
            state: match enabled {
                true => MachineRunState::Starting,
                false => MachineRunState::Off,
            },
            ..Default::default()
        }
    }

    async fn set_enabled(&self, enabled: bool) -> Answer<MachineRunStatus> {
        self.blocking(move |inner| {
            let _one = inner.turning.lock().unwrap_or_else(|e| e.into_inner());
            let status = inner.host().ok_or(NOT_HERE)?.set_enabled(enabled);
            inner.save(status.enabled)?;
            Ok(for_page(&status))
        })
        .await
        .unwrap_or_else(|| Err(NOT_HERE.to_owned()))
    }

    async fn id(&self) -> Option<String> {
        self.blocking(|inner| inner.host()?.machine_id()).await?
    }

    async fn resume(&self) {
        self.blocking(|inner| {
            let _one = inner.turning.lock().unwrap_or_else(|e| e.into_inner());
            // Without the runner in this build the choice is kept, for the build that has it.
            if inner.program.is_none() || !inner.settings.get().machine_enabled {
                return;
            }
            // Somebody may have disconnected this computer on the Tex page, and then it stays off.
            if let Some(host) = inner.host() {
                let _ = inner.save(host.resume().enabled);
            }
        })
        .await;
    }

    async fn shutdown(&self) {
        self.blocking(|inner| {
            if let Some(Some(host)) = inner.host.get() {
                host.shutdown();
            }
        })
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use context_machine_host::RunState::*;

    #[test]
    fn the_page_is_told_exactly_what_the_host_says() {
        for state in [
            Off,
            Unavailable,
            Starting,
            Online,
            Offline,
            Paused,
            NotReady,
            Failed,
        ] {
            let status = MachineStatus {
                available: true,
                enabled: true,
                state,
                slots: 4,
                busy: 1,
                awake: true,
                message: Some("a sentence".into()),
            };
            assert_eq!(json!(for_page(&status)), json!(status));
        }
    }
}
