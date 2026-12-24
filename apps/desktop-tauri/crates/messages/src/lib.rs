//! The Messages backup: copies the texts in this Mac's `chat.db`, and their
//! pictures, into the person's own storage.
//!
//! [`MessagesBackup`] is the whole of it to the app around it, which supplies a
//! [`Host`]. The argument for what is copied, from where and for whom is in
//! `docs/decisions/communications/messages-backup.md`; the limits that matter:
//!
//! - It reads `chat.db`, the files Messages keeps, and the names of people in
//!   its chats, read-only and in place ([`Library`]). No caller can name a path.
//! - Nothing is read while the switch is off or Full Disk Access is missing.
//! - The cursor moves only past what the gateway kept.
//! - No path, no word of a text and no credential reaches an error or a status.

mod apple_time;
mod attributed_body;
mod contacts;
mod contract;
mod cursor;
mod download;
#[cfg(test)]
mod fixture;
mod gateway;
mod library;
mod pass;
mod queries;
mod records;
mod rows;
mod service;
mod status;
#[cfg(test)]
mod test_support;
mod text;
mod watch;

pub use download::Downloaded;
pub use gateway::{Problem, Tokens};
pub use library::{Library, Permission};
pub use service::{Host, MessagesBackup, Settings};
pub use status::{Backup, Files, Phase, Status};

/// The System Settings pane where Full Disk Access is granted.
pub const FULL_DISK_ACCESS_SETTINGS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";
