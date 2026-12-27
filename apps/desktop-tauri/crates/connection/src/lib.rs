//! This machine's own, revocable grant on the gateway.
//!
//! Ported from `core/sync/connection.ts`, `main/connect.ts` and the CLI's
//! `oauth.js`. The credential lives in the system keychain, is read into this
//! process, and never crosses to a page: nothing here is `Serialize` into a
//! bridge payload, and [`ConnectionRecord`]'s `Debug` hides both tokens.
//!
//! A crate that calls the gateway takes an [`Arc<dyn TokenSource>`].

mod connection;
mod oauth;
mod owner;
mod record;
mod store;

pub use connection::{Credential, GatewayConnection, State, TokenSource};
pub use oauth::{Connector, OAuthError, Pending};
pub use owner::Owner;
pub use record::{gateway_base, grant_covers_meetings, ConnectionRecord};
pub use store::{KeychainStore, MemoryStore, SecretStore};

/// What a meeting needs: to write notes, at the person's own tier.
pub const SCOPE: &str = "context:write context:private";
pub const SOFTWARE_ID: &str = "lc.context.desktop";

/// Shown when the grant cannot file a meeting privately.
pub const MEETING_TIER_REFUSAL: &str = "This machine was approved for team-visible notes only. Filing a meeting would make it readable by everyone you share with, so it is holding them instead. Disconnect and connect it again, choosing to include private notes.";
