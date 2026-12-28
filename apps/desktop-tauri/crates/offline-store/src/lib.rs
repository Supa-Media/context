//! What the desktop app keeps on this machine for the console page.
//!
//! Two stores, because they fail in opposite directions:
//!
//! - [`QueueStore`] is a second copy of what somebody typed and nobody has
//!   accepted yet: queued writes, drafts, unsent mail and meetings. The page
//!   keeps the first in `localStorage`, which WebKit writes a moment late and
//!   may clear, and restores from here (`nativeCopy.ts`). A damaged file is
//!   moved aside, never deleted.
//! - [`NotesStore`] holds a copy of notes the server already has. It can be
//!   rebuilt by one sync, so a damaged file is deleted and started again.
//!
//! No Tauri here, and no opinion about what a key or a note record means: the
//! page owns that (`apps/mobile/features/offline`).

mod call;
mod error;
mod files;
mod notes;
mod queue;
mod rows;

pub use call::Stores;
pub use error::{Error, Result};
pub use notes::{Changes, FolderPage, Head, NoteRead, NotesStore, Root, Scope, Slot};
pub use queue::{QueueStore, Row};
