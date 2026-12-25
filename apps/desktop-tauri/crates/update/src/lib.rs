//! The app updates itself, and never during a meeting.
//!
//! It reads the same `latest-mac.yml` and the same zip that the Electron app
//! reads, so one release serves both and there is no second feed to keep in
//! step. What makes a download trustworthy is also unchanged: Apple's signature.
//! A new version is installed only when it satisfies the *running* app's own
//! signing requirement (our bundle identifier, our Apple team), so a stolen
//! GitHub token is not enough to put a program on anybody's Mac, and there is no
//! extra signing key to hold, leak or lose.
//!
//! - [`policy`] says when to check and when an update may go in.
//! - [`feed`] reads the release file.
//! - [`fetch`] gets bytes over https.
//! - [`bundle`] unpacks, verifies and swaps the app (macOS).
//! - [`updater`] joins them.
//!
//! Linux builds are not signed and do not update themselves, as before.

#[cfg(target_os = "macos")]
pub mod bundle;
pub mod feed;
pub mod fetch;
pub mod policy;
pub mod updater;

pub use policy::State;
pub use updater::{Found, Installer, Updater};
