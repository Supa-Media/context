//! Moving a person from the Electron app to this one, once.
//!
//! The Electron app updates itself into this app: same bundle identifier, same
//! signing team, a different program inside. Whatever it left on disk is the
//! only copy of some things, so the first launch brings over:
//!
//! - settings ([`files`]) and the queue of meetings not yet sent
//!   ([`meetings`]);
//! - this machine's grants, which Electron encrypted with a key in the login
//!   keychain ([`safe_storage`]);
//! - the console's own sign-in and any edits made offline, which live in the
//!   old window's `localStorage` ([`local_storage`], [`console`]).
//!
//! Three rules hold throughout. **The old folder is only read**, so going back
//! to the old app finds it as it was. **Nothing already in the new folder is
//! lost.** And **no credential is written to disk here**: grants go to the
//! [`CredentialSink`] the app supplies, and the console's sign-in goes from the
//! old profile to the new window in memory.

pub mod console;
pub mod files;
pub mod import;
pub mod local_storage;
pub mod meetings;
pub mod old_app;
pub mod safe_storage;

pub use console::ConsoleImport;
pub use import::{console_answered, import, Credential, CredentialSink, Outcome, Scope};
pub use old_app::OldApp;
