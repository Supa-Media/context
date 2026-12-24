//! What survives if the app stops in the middle of a meeting.
//!
//! Words already transcribed are safe in the outbox. What a crash leaves
//! undone is the ending: nothing would ever ask the gateway to write the note.
//! So a meeting this app started keeps one small file until it has been filed,
//! and the next launch files whatever it finds. No audio, ever.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::protocol::{Attendee, MeetingSource};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenMeeting {
    pub id: String,
    pub title: String,
    pub started_at: String,
    pub source: MeetingSource,
    pub attendees: Vec<Attendee>,
    pub recorded_ms: u64,
    pub segment_count: u64,
    /// The last moment this file was written, which is when the meeting ends
    /// if nothing else ever says so.
    pub last_seen_at: String,
}

pub struct Journal {
    path: PathBuf,
    /// Held while this process lives, and let go by the system if it dies.
    /// Without it a second copy of the app would end the first one's meeting.
    _lock: Option<File>,
}

impl Journal {
    pub fn open(directory: &Path) -> Self {
        let lock = fs::create_dir_all(directory)
            .and_then(|()| File::create(directory.join("meeting.lock")))
            .ok()
            .filter(|file| file.try_lock().is_ok());
        if lock.is_none() {
            log::warn!(
                "meeting_journal_unavailable another copy of the app, or an unwritable folder"
            );
        }
        Self {
            path: directory.join("open-meeting.json"),
            _lock: lock,
        }
    }

    /// The meeting a previous run never finished.
    pub fn left_behind(&self) -> Option<OpenMeeting> {
        self._lock.as_ref()?;
        let text = fs::read(&self.path).ok()?;
        match serde_json::from_slice(&text) {
            Ok(meeting) => Some(meeting),
            Err(error) => {
                log::warn!("meeting_journal_unreadable {error}");
                let _ = fs::rename(&self.path, self.path.with_extension("unreadable.json"));
                None
            }
        }
    }

    pub fn write(&self, meeting: &OpenMeeting) {
        if self._lock.is_none() {
            return;
        }
        if let Err(error) = self.replace(meeting) {
            log::warn!("meeting_journal_not_written {error}");
        }
    }

    fn replace(&self, meeting: &OpenMeeting) -> std::io::Result<()> {
        let temporary = self.path.with_extension("tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&temporary)?;
        file.write_all(&serde_json::to_vec(meeting)?)?;
        file.sync_all()?;
        fs::rename(&temporary, &self.path)
    }

    pub fn clear(&self) {
        if self._lock.is_some() {
            let _ = fs::remove_file(&self.path);
        }
    }
}
