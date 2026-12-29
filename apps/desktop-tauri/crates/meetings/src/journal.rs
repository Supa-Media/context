//! What survives if the app stops in the middle of a meeting.
//!
//! Words already transcribed are safe in the outbox. What a crash leaves
//! undone is the ending: nothing would ever ask the gateway to write the note.
//! So a meeting this app started keeps one small file until it has been filed,
//! and the next launch files whatever it finds. Audio waits in `spool` instead.

use std::fs::{self, File};
use std::path::{Path, PathBuf};

use context_connection::Owner;
use serde::{Deserialize, Serialize};

use crate::protocol::{Attendee, MeetingSource};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenMeeting {
    #[serde(default)]
    pub local: bool,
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
    /// Whose meeting it is: who was connected when it began.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<Owner>,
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

    /// Whether what is in the folder is this copy's to touch.
    pub fn ours(&self) -> bool {
        self._lock.is_some()
    }

    /// A failed read is not proof that the previous ending was saved.
    /// Inspect the entry itself, including an unreadable file or dangling link.
    pub fn vacant(&self, local: bool) -> bool {
        self.ours()
            && matches!(fs::symlink_metadata(self.path_for(local)), Err(error)
            if error.kind() == std::io::ErrorKind::NotFound)
    }

    // A previous binary knows only the cloud queue. It must not finalize a
    // device meeting before the matching private audio has been recovered.
    fn path_for(&self, local: bool) -> PathBuf {
        if local {
            self.path.with_file_name("device-meeting.json")
        } else {
            self.path.clone()
        }
    }

    pub fn left_behind(&self, local: bool) -> Option<OpenMeeting> {
        self._lock.as_ref()?;
        let path = self.path_for(local);
        let text = fs::read(&path).ok()?;
        match serde_json::from_slice(&text) {
            Ok(meeting) => Some(meeting),
            Err(error) => {
                log::warn!("meeting_journal_unreadable {error}");
                let _ = fs::rename(&path, path.with_extension("unreadable.json"));
                None
            }
        }
    }

    pub fn write(&self, meeting: &OpenMeeting) {
        if self._lock.is_none() {
            return;
        }
        if let Err(error) = serde_json::to_vec(meeting)
            .map_err(Into::into)
            .and_then(|text| crate::spool::replace(&self.path_for(meeting.local), &text))
        {
            log::warn!("meeting_journal_not_written {error}");
        }
    }

    pub fn clear(&self, local: bool) {
        if self._lock.is_some() {
            let _ = fs::remove_file(self.path_for(local));
        }
    }
}
