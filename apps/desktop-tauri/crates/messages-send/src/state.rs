//! The one small file this crate keeps: whether sending is on, and the ids it
//! has sent. Never an address, never a word.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

const FILE: &str = "messages-send.json";
const HOUR_MS: u64 = 60 * 60_000;
const DAY_MS: u64 = 24 * HOUR_MS;
/// Far longer than any request can still be waiting.
const KEPT_MS: u64 = 7 * DAY_MS;
const PER_HOUR: usize = 20;
const PER_DAY: usize = 100;

/// Whether macOS lets this app control Messages, as last found.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Automation {
    Granted,
    Denied,
    #[default]
    Unknown,
}

/// How an id ended. `Asked` is written before Messages is, so an id still `Asked` after a crash may have gone.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ending {
    Asked,
    Delivered,
    Sent,
    NotDelivered,
    /// Nothing went: Messages could not be asked.
    NotAsked,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Entry {
    id: String,
    at: u64,
    ending: Ending,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Kept {
    enabled: bool,
    #[serde(default)]
    automation: Automation,
    #[serde(default)]
    sent: Vec<Entry>,
}

pub struct Store {
    folder: PathBuf,
    kept: Kept,
}

impl Store {
    /// A missing or unreadable file is off: it is turned on again by hand, never assumed.
    pub fn open(folder: &Path) -> Self {
        let kept = std::fs::read(folder.join(FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            folder: folder.to_owned(),
            kept,
        }
    }

    pub fn enabled(&self) -> bool {
        self.kept.enabled
    }

    pub fn automation(&self) -> Automation {
        self.kept.automation
    }

    pub fn ending(&self, id: &str) -> Option<Ending> {
        self.kept
            .sent
            .iter()
            .find(|entry| entry.id == id)
            .map(|entry| entry.ending)
    }

    /// Whether one more would pass the hour's or the day's limit.
    pub fn full(&self, now: u64) -> bool {
        let since = |span: u64| {
            self.kept
                .sent
                .iter()
                .filter(|entry| entry.ending != Ending::NotAsked && entry.at + span > now)
                .count()
        };
        since(HOUR_MS) >= PER_HOUR || since(DAY_MS) >= PER_DAY
    }

    pub fn set(&mut self, enabled: bool, automation: Automation) -> std::io::Result<()> {
        self.change(|kept| {
            kept.enabled = enabled;
            kept.automation = automation;
        })
    }

    /// What macOS said just now. Leaves the switch as the person has it.
    pub fn found(&mut self, automation: Automation) -> std::io::Result<()> {
        self.change(|kept| kept.automation = automation)
    }

    pub fn asked(&mut self, id: &str, now: u64) -> std::io::Result<()> {
        self.change(|kept| {
            kept.sent.retain(|entry| entry.at + KEPT_MS > now);
            kept.sent.push(Entry {
                id: id.to_owned(),
                at: now,
                ending: Ending::Asked,
            });
        })
    }

    pub fn ended(&mut self, id: &str, ending: Ending) -> std::io::Result<()> {
        self.change(|kept| {
            if let Some(entry) = kept.sent.iter_mut().find(|entry| entry.id == id) {
                entry.ending = ending;
            }
        })
    }

    /// On disk, whole, before it is true here.
    fn change(&mut self, edit: impl FnOnce(&mut Kept)) -> std::io::Result<()> {
        let mut next = self.kept.clone();
        edit(&mut next);
        std::fs::create_dir_all(&self.folder)?;
        // Readable by this person alone, as `tempfile` makes it.
        let mut file = tempfile::NamedTempFile::new_in(&self.folder)?;
        file.write_all(&serde_json::to_vec(&next)?)?;
        file.as_file().sync_all()?;
        file.persist(self.folder.join(FILE))?;
        std::fs::File::open(&self.folder)?.sync_all()?;
        self.kept = next;
        Ok(())
    }
}
