//! What the desktop app keeps on this machine for the console page.
//!
//! Two stores, because they fail in opposite directions:
//!
//! - [`QueueStore`] holds what somebody typed and nobody has accepted yet:
//!   queued writes, drafts, unsent mail, pending collaboration updates. It is
//!   the only copy, so a write is on the disk before it is answered and a
//!   damaged file is moved aside, never deleted.
//! - [`NotesStore`] holds a copy of notes the server already has. It can be
//!   rebuilt by one sync, so a damaged file is deleted and started again.
//!
//! Both live outside the page on purpose. `localStorage` and IndexedDB belong
//! to one origin, and the console is served from two: the live site, and
//! `app://console` when there is no network. Edits queued on one were
//! invisible on the other.
//!
//! No Tauri here, and no opinion about what a key or a note record means: the
//! page owns that (`apps/mobile/features/offline`).

mod electron;
mod error;
mod files;
mod notes;
mod queue;

pub use electron::{import_electron_queue, Imported};
pub use error::{Error, Result};
pub use notes::{Changes, FolderPage, Head, NoteRead, NotesStore, Root, Scope, Slot};
pub use queue::{Displaced, QueueStore, Replayed};
