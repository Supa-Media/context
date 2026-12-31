//! The workspaces kept on this Mac: hosting one, moving one, and answering for
//! its notes. The console never receives a database handle or the native
//! credential.
use context_connection::{gateway_base, Credential, Owner, TokenSource};
use context_settings::DEFAULT_GATEWAY_ENDPOINT;

mod hosting;
pub use hosting::host_workspace;
mod moves;
pub use moves::Moves;
mod notes;
pub use notes::{local_notes, people_notes};
mod reach;
pub use reach::{hosted, Notes, Reach};
mod wire;

/// The one gateway a credential goes to.
fn gateway() -> Option<String> {
    // The tests' gateway is on this computer. No release is built with this.
    if cfg!(debug_assertions) {
        if let Ok(there) = std::env::var("CONTEXT_TEST_GATEWAY") {
            return gateway_base(&there).filter(|base| base.starts_with("http://127.0.0.1:"));
        }
    }
    gateway_base(DEFAULT_GATEWAY_ENDPOINT)
}

/// Whether workspaces can be hosted through this gateway.
pub fn hosts_through(endpoint: &str) -> bool {
    gateway_base(endpoint).is_some_and(|base| Some(base) == gateway())
}

async fn credential(tokens: &dyn TokenSource) -> Result<Credential, u16> {
    let held = tokens.credential().await.ok_or(401u16)?;
    if Some(&held.base_url) != gateway().as_ref() || tokens.owner().as_ref() != Some(&held.owner) {
        return Err(403);
    }
    Ok(held)
}

#[cfg(test)]
mod tests;
