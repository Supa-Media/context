use std::sync::{Mutex, OnceLock};

/// Where the credential is kept. Called from a blocking thread.
pub trait SecretStore: Send + Sync + 'static {
    /// False when nothing is written down: the credential then lives in memory
    /// until the app quits, and Settings says so.
    fn encrypted(&self) -> bool;
    /// What is saved, `None` when nothing is, and an error when the keychain
    /// would not say. Only the second means that something new may be written.
    fn load(&self) -> Result<Option<String>, String>;
    fn read(&self) -> Option<String> {
        self.load().ok().flatten()
    }
    fn write(&self, value: &str) -> Result<(), String>;
    fn clear(&self);
}

/// The system keychain: Keychain on a Mac, the Secret Service on Linux,
/// Credential Manager on Windows.
///
/// Falls back to memory when there is none, and never to a plain file.
///
/// Opened on first use, because asking the keychain can wait on a dialog.
pub struct KeychainStore {
    account: String,
    entry: OnceLock<Option<keyring::Entry>>,
    memory: MemoryStore,
}

const SERVICE: &str = crate::SOFTWARE_ID;

/// Ask the keychain on a thread of its own. The Linux library drives a runtime
/// of its own to talk to the keyring, and panics on a thread that already
/// belongs to one, which is where every request of ours runs.
fn apart<T: Send>(ask: impl FnOnce() -> T + Send) -> Option<T> {
    if cfg!(target_os = "linux") {
        std::thread::scope(|scope| scope.spawn(ask).join().ok())
    } else {
        Some(ask())
    }
}

/// Only the keychain's own "no entry" is nothing saved. Anything else said
/// instead is a failure, or a caller would write over what is there.
fn answered(answer: Option<keyring::Result<Vec<u8>>>) -> Result<Option<String>, String> {
    match answer {
        Some(Ok(saved)) => String::from_utf8(saved)
            .map(Some)
            .map_err(|_| "What the keychain holds is not ours.".to_owned()),
        Some(Err(keyring::Error::NoEntry)) => Ok(None),
        _ => Err("The keychain did not answer.".to_owned()),
    }
}

impl KeychainStore {
    /// `account` separates two copies of the app with different data folders.
    pub fn open(account: &str) -> Self {
        Self {
            account: account.to_owned(),
            entry: OnceLock::new(),
            memory: MemoryStore::default(),
        }
    }

    fn entry(&self) -> Option<&keyring::Entry> {
        self.entry
            .get_or_init(|| {
                apart(|| {
                    keyring::Entry::new(SERVICE, &self.account)
                        .ok()
                        // "Nothing saved" is a keychain that answered.
                        .filter(|entry| {
                            matches!(entry.get_secret(), Ok(_) | Err(keyring::Error::NoEntry))
                        })
                })
                .flatten()
            })
            .as_ref()
    }
}

impl SecretStore for KeychainStore {
    fn encrypted(&self) -> bool {
        self.entry().is_some()
    }
    fn load(&self) -> Result<Option<String>, String> {
        let Some(entry) = self.entry() else {
            return self.memory.load();
        };
        answered(apart(|| entry.get_secret()))
    }
    fn write(&self, value: &str) -> Result<(), String> {
        match self.entry() {
            // As bytes, which is what a password is on the other two. Windows
            // writes a password in two bytes a letter, and has room for 2560.
            Some(entry) => match apart(|| entry.set_secret(value.as_bytes())) {
                Some(Ok(())) => Ok(()),
                _ => Err("The keychain would not save this machine's connection.".to_owned()),
            },
            None => self.memory.write(value),
        }
    }
    fn clear(&self) {
        if let Some(entry) = self.entry() {
            let _ = apart(|| entry.delete_credential());
        }
        self.memory.clear();
    }
}

/// For tests, and for a system with no keychain.
#[derive(Default)]
pub struct MemoryStore(Mutex<Option<String>>);

impl SecretStore for MemoryStore {
    fn encrypted(&self) -> bool {
        false
    }
    fn load(&self) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, value: &str) -> Result<(), String> {
        *self.0.lock().unwrap() = Some(value.to_owned());
        Ok(())
    }
    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_no_entry_means_nothing_is_saved() {
        use keyring::Error;
        assert_eq!(answered(Some(Err(Error::NoEntry))), Ok(None));
        assert_eq!(
            answered(Some(Ok(b"kept".to_vec()))),
            Ok(Some("kept".into()))
        );
        for locked in [
            Error::NoStorageAccess("locked".into()),
            Error::PlatformFailure("no answer".into()),
        ] {
            assert!(answered(Some(Err(locked))).is_err());
        }
        assert!(answered(Some(Ok(vec![0xff]))).is_err());
        assert!(answered(None).is_err());
    }

    /// With or without a keyring to answer, asking must not end the task.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_request_can_ask_the_keyring() {
        let store = KeychainStore::open("test/asked-from-a-request");
        store.write("kept").unwrap();
        assert_eq!(store.read().as_deref(), Some("kept"));
        store.clear();
        assert_eq!(store.read(), None);
    }
}
