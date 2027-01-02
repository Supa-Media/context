//! `settings.json`, read and written in the shape the Electron app uses, so the
//! two can open the same folder. Ported from `core/settings.ts` and `main/store.ts`.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};

use serde::Serialize;
use serde_json::Value;
use url::Url;

pub const DEFAULT_GATEWAY_ENDPOINT: &str = "https://mcp.context.lc/mcp";
const VERSION: u64 = 1;
const FILE: &str = "settings.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Transcription {
    /// Nothing opens the microphone: meetings are typed.
    #[serde(rename = "on-device")]
    OnDevice,
    #[serde(rename = "cloud")]
    Cloud,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    version: u64,
    pub detection_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    watch_calls: Option<bool>,
    pub capture_enabled: bool,
    pub ask_before_every_meeting: bool,
    /// Meetings is turned off in the person's own workspace, as the console last said.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub meetings_off: bool,
    pub blocklist: Vec<String>,
    /// Always false, and written so an older app reads it that way.
    imessage_enabled: bool,
    pub messages_backup: bool,
    pub messages_backup_pictures: bool,
    pub messages_backup_videos: bool,
    pub machine_enabled: bool,
    /// Keep this computer awake while it is plugged in and keeps a workspace.
    pub stay_awake: bool,
    pub transcription: Transcription,
    pub gateway_endpoint: String,
    pub gateway_base_url: Option<String>,
    pub device_name: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: VERSION,
            detection_enabled: false,
            watch_calls: Some(true),
            capture_enabled: false,
            ask_before_every_meeting: true,
            meetings_off: false,
            blocklist: Vec::new(),
            imessage_enabled: false,
            messages_backup: true,
            messages_backup_pictures: true,
            messages_backup_videos: false,
            machine_enabled: false,
            stay_awake: false,
            transcription: Transcription::OnDevice,
            gateway_endpoint: DEFAULT_GATEWAY_ENDPOINT.into(),
            gateway_base_url: None,
            device_name: None,
        }
    }
}

/// `https`, or `http` on loopback, with no credentials in it and no slash at the end.
fn gateway_url(value: &Value) -> Option<String> {
    let url = Url::parse(value.as_str()?.trim()).ok()?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    let ok = url.username().is_empty()
        && url.password().is_none()
        && (url.scheme() == "https" || (url.scheme() == "http" && local));
    ok.then(|| {
        let origin = url.origin().ascii_serialization();
        format!("{origin}{}", url.path().trim_end_matches('/'))
    })
}

impl Settings {
    // Older files used one flag for both detection and Automation. Preserve
    // an explicit false, and never switch Automation on with the new default.
    pub fn watch_calls(&self) -> bool {
        self.watch_calls.unwrap_or(self.detection_enabled)
    }

    pub fn set_watch_calls(&mut self, enabled: bool) {
        self.watch_calls = Some(enabled);
        if !enabled {
            self.detection_enabled = false;
        }
    }

    /// Every field read on its own: one bad value costs that value.
    pub fn normalize(raw: &Value) -> Self {
        let defaults = Self::default();
        // Read before the version: whatever wrote this file, the apps it was told
        // to leave alone are still to be left alone.
        let mut blocklist: Vec<String> = Vec::new();
        for entry in raw["blocklist"].as_array().into_iter().flatten() {
            if let Some(name) = entry.as_str().filter(|name| !name.trim().is_empty()) {
                if !blocklist.iter().any(|held| held == name) {
                    blocklist.push(name.to_owned());
                }
            }
        }
        if raw["version"].as_u64() != Some(VERSION) {
            return Self {
                blocklist,
                ..defaults
            };
        }
        let flag = |name: &str, fallback: bool| raw[name].as_bool().unwrap_or(fallback);
        Self {
            version: VERSION,
            detection_enabled: flag("detectionEnabled", false),
            watch_calls: raw["watchCalls"]
                .as_bool()
                .or_else(|| raw.get("detectionEnabled").is_none().then_some(true)),
            capture_enabled: flag("captureEnabled", false),
            // A file that says anything but `false` asks.
            ask_before_every_meeting: flag("askBeforeEveryMeeting", true),
            meetings_off: flag("meetingsOff", false),
            blocklist,
            imessage_enabled: false,
            messages_backup: flag("messagesBackup", defaults.messages_backup),
            messages_backup_pictures: flag(
                "messagesBackupPictures",
                defaults.messages_backup_pictures,
            ),
            messages_backup_videos: flag("messagesBackupVideos", defaults.messages_backup_videos),
            machine_enabled: flag("machineEnabled", false),
            stay_awake: flag("stayAwake", false),
            transcription: match raw["transcription"].as_str() {
                Some("cloud") => Transcription::Cloud,
                _ => Transcription::OnDevice,
            },
            gateway_endpoint: gateway_url(&raw["gatewayEndpoint"])
                .unwrap_or(defaults.gateway_endpoint),
            gateway_base_url: gateway_url(&raw["gatewayBaseUrl"]),
            device_name: raw["deviceName"]
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_owned),
        }
    }
}

type Listener = Box<dyn Fn(&Settings) + Send + Sync>;

/// The settings, held in memory and written through.
pub struct SettingsStore {
    path: PathBuf,
    held: RwLock<Settings>,
    /// One write at a time, in the order the changes were made.
    writing: Mutex<()>,
    listeners: RwLock<Vec<Listener>>,
}

impl SettingsStore {
    pub fn open(data_dir: &Path) -> Self {
        let path = data_dir.join(FILE);
        let raw = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or(Value::Null);
        Self {
            path,
            held: RwLock::new(Settings::normalize(&raw)),
            writing: Mutex::new(()),
            listeners: RwLock::default(),
        }
    }

    pub fn get(&self) -> Settings {
        self.held.read().unwrap().clone()
    }

    /// Change, write, then tell the listeners. The change holds in memory even
    /// when the disk refuses it.
    pub fn update(&self, change: impl FnOnce(&mut Settings)) -> io::Result<()> {
        let written = {
            let _one = self.writing.lock().unwrap();
            let next = {
                let mut held = self.held.write().unwrap();
                change(&mut held);
                held.clone()
            };
            write_private(&self.path, &serde_json::to_vec_pretty(&next)?)
        };
        let now = self.get();
        for listener in self.listeners.read().unwrap().iter() {
            listener(&now);
        }
        written
    }

    /// Runs after every change, on the thread that made it. Do not call
    /// [`SettingsStore::update`] or `on_change` from inside one.
    pub fn on_change(&self, listener: impl Fn(&Settings) + Send + Sync + 'static) {
        self.listeners.write().unwrap().push(Box::new(listener));
    }
}

/// Replace a file whole, readable by its owner only. A crash leaves the old one
/// or the new one, never half of either.
pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temporary, path)
}
