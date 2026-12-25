use std::sync::{Mutex, OnceLock};

/// Where the credential is kept. Called from a blocking thread.
pub trait SecretStore: Send + Sync + 'static {
    /// False when nothing is written down: the credential then lives in memory
    /// until the app quits, and Settings says so.
    fn encrypted(&self) -> bool;
    fn read(&self) -> Option<String>;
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
    fn read(&self) -> Option<String> {
        match self.entry() {
            Some(entry) => String::from_utf8(apart(|| entry.get_secret())?.ok()?).ok(),
            None => self.memory.read(),
        }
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
    fn read(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }
    fn write(&self, value: &str) -> Result<(), String> {
        *self.0.lock().unwrap() = Some(value.to_owned());
        Ok(())
    }
    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    /// With or without a keyring to answer, asking must not end the task.
    #[tokio::test]
    async fn a_request_can_ask_the_keyring() {
        let store = KeychainStore::open("test/asked-from-a-request");
        store.write("kept").unwrap();
        assert_eq!(store.read().as_deref(), Some("kept"));
        store.clear();
        assert_eq!(store.read(), None);
    }
}
