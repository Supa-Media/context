//! Reading what Electron's `safeStorage` wrote on a Mac.
//!
//! Chromium's format: a random password in the login keychain, stretched with
//! PBKDF2 into an AES-128 key, and each value stored as `v10` followed by
//! AES-CBC ciphertext. macOS lets this app read that keychain entry without
//! asking, because the entry trusts the bundle identifier and signing team that
//! made it and this app has both. An unsigned build is asked for the person's
//! password instead.
//!
//! There is no authentication tag in this format, so a wrong key shows up as
//! bad padding or as text that does not parse. The caller treats both as "no
//! credential", which costs one approval.

use crate::old_app::OldApp;
use aes::cipher::{block_padding::Pkcs7, BlockModeDecrypt, KeyIvInit};

const VERSION_PREFIX: &[u8] = b"v10";
const SALT: &[u8] = b"saltysalt";
const ROUNDS: u32 = 1003;
const IV: [u8; 16] = [b' '; 16];

/// The password the old app's key is made from. No `Debug`, so it cannot be
/// printed by accident.
pub struct OldKey(Vec<u8>);

#[derive(Debug, PartialEq, Eq)]
pub enum KeyError {
    /// The old app never made one, or this system has no such keychain.
    Missing,
    /// The keychain is locked, or the person said no. Worth asking again.
    Refused,
}

impl OldKey {
    pub fn from_password(password: impl Into<Vec<u8>>) -> Self {
        Self(password.into())
    }

    #[cfg(target_os = "macos")]
    pub fn from_keychain(old: &OldApp) -> Result<Self, KeyError> {
        const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
        let service = format!("{} Safe Storage", old.name());
        // The first is what v0.1.79 made on a Mac; older Electrons left out `Key`.
        for account in [format!("{} Key", old.name()), old.name().to_owned()] {
            match security_framework::passwords::get_generic_password(&service, &account) {
                Ok(password) => return Ok(Self(password)),
                Err(error) if error.code() == ERR_SEC_ITEM_NOT_FOUND => {}
                Err(_) => return Err(KeyError::Refused),
            }
        }
        Err(KeyError::Missing)
    }

    /// Linux keeps the key in whichever desktop keyring is running. Reading it
    /// would bring a D-Bus stack into the app for one read, and the console's
    /// own sign-in, which does come over, connects the machine again.
    #[cfg(not(target_os = "macos"))]
    pub fn from_keychain(_: &OldApp) -> Result<Self, KeyError> {
        Err(KeyError::Missing)
    }

    pub fn decrypt(&self, stored: &[u8]) -> Option<String> {
        let ciphertext = stored.strip_prefix(VERSION_PREFIX)?;
        let mut key = [0u8; 16];
        pbkdf2::pbkdf2_hmac::<sha1::Sha1>(&self.0, SALT, ROUNDS, &mut key);
        let plain = cbc::Decryptor::<aes::Aes128>::new(&key.into(), &IV.into())
            .decrypt_padded_vec::<Pkcs7>(ciphertext)
            .ok()?;
        String::from_utf8(plain)
            .ok()
            .filter(|text| !text.is_empty())
    }
}
