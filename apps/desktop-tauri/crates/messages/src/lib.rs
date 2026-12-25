//! This person's own Messages, read where they are, when they or their
//! assistant ask. Nothing is copied to be kept anywhere.
//!
//! [`Texts::answer`] is what the live link calls (`crates/mac-link`): three ops,
//! `texts.search`, `texts.list` and `texts.read`. [`Library`] also tells the
//! sending crate what became of a text. The reasoning is in
//! `docs/decisions/communications/messages-live.md`; the limits that matter:
//!
//! - It reads `chat.db` and the names in Contacts, read-only and in place. No
//!   caller can name a path, and no attachment is ever opened.
//! - An answer holds at most 50 texts, only the ones asked for.
//! - What a sender took back stays taken back.
//! - No path, no word of a text and no number reaches an error.

mod apple_time;
mod attributed_body;
mod contacts;
#[cfg(test)]
mod fixture;
mod library;
mod queries;
mod records;
mod search;
mod sent;
mod status;
mod texts;
#[cfg(test)]
mod texts_tests;

pub use library::{Library, Permission, Unreadable};
pub use sent::{Person, Sent};
pub use status::{machine_label, mask_account};
pub use texts::{Refused, Texts, OPS};

/// The System Settings pane where Full Disk Access is granted.
pub const FULL_DISK_ACCESS_SETTINGS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";
