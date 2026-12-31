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

async fn credential(tokens: &dyn TokenSource) -> Result<Credential, u16> {
    let held = tokens.credential().await.ok_or(401u16)?;
    if Some(&held.base_url) != gateway_base(DEFAULT_GATEWAY_ENDPOINT).as_ref()
        || tokens.owner().as_ref() != Some(&held.owner)
    {
        return Err(403);
    }
    Ok(held)
}

#[cfg(test)]
mod tests;
