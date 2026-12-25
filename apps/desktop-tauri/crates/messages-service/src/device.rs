//! How the workspace knows this Mac from the person's other ones.

use std::path::Path;

use context_mac_link::Device;
use context_settings::write_private;
use sha2::{Digest, Sha256};

const FILE: &str = "messages-mac.json";

/// The same id on every start. The Mac's name is mixed in, so an app folder
/// copied onto a new Mac does not make the two take each other's place.
pub fn this_mac(data_dir: &Path, host: &str, name: &str) -> Device {
    let path = data_dir.join(FILE);
    let kept = std::fs::read(&path)
        .ok()
        .and_then(|raw| serde_json::from_slice::<String>(&raw).ok())
        .filter(|kept| kept.len() == 32);
    let install = kept.unwrap_or_else(|| {
        let made = hex(&rand::random::<[u8; 16]>());
        // Unsaved, this Mac is a new one after each start, and that works too.
        let _ = write_private(&path, format!("\"{made}\"").as_bytes());
        made
    });
    let digest = Sha256::digest(format!("{install}\n{host}"));
    Device {
        id: hex(&digest[..16]),
        name: name.to_owned(),
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mac_keeps_its_id_and_a_copied_folder_does_not_give_it_away() {
        let dir = tempfile::tempdir().unwrap();
        let first = this_mac(dir.path(), "one.local", "One");
        assert_eq!(first.id.len(), 32);
        assert_eq!(this_mac(dir.path(), "one.local", "Renamed").id, first.id);
        assert_ne!(this_mac(dir.path(), "two.local", "Two").id, first.id);
        std::fs::write(dir.path().join(FILE), "nonsense").unwrap();
        assert_ne!(this_mac(dir.path(), "one.local", "One").id, first.id);
    }
}
