//! Bringing a person's things over from the Electron app this one replaces.
//!
//! `context-migrate` does the moving. This decides how much may move, gives it
//! this app's keychain, and hands the old window's storage to the new window.

use std::io;
use std::path::Path;
use std::sync::Arc;

use context_connection::{KeychainStore, SecretStore};
use context_migrate::safe_storage::OldKey;
use context_migrate::{console, ConsoleImport, Credential, CredentialSink, OldApp, Scope};
use tauri::WebviewWindow;

use crate::dialogs::{self, Words};
use crate::flags::{packaged, Flags};
use crate::shell::{keychain_account, Shell};

/// What still has to happen once there is a window.
#[derive(Default)]
pub struct Moved {
    console: Option<ConsoleImport>,
    old_app_open: bool,
}

/// Call it with the data folder claimed and nothing in it opened.
pub fn bring(flags: &Flags) -> Moved {
    let Some(scope) = scope(flags, replaced_the_old_app()) else {
        return Moved::default();
    };
    let outcome = context_migrate::import(
        OldApp::find().as_ref(),
        &flags.data_dir,
        scope,
        &flags.live.origin().ascii_serialization(),
        OldKey::from_keychain,
        &Keychain(flags),
    );
    for problem in &outcome.problems {
        eprintln!("[desktop] moving from the old app: {problem}");
    }
    Moved {
        console: outcome.console,
        old_app_open: outcome.old_app_open,
    }
}

/// `None` is nothing at all. A copy that was not installed in the old app's
/// place must not take its sign-in, because that signs the old app out.
fn scope(flags: &Flags, installed: bool) -> Option<Scope> {
    if flags.fake || flags.custom_data_dir || flags.smoke.is_some() {
        None
    } else if installed && !flags.preview {
        Some(Scope::Everything)
    } else {
        Some(Scope::SettingsOnly)
    }
}

#[cfg(target_os = "macos")]
fn replaced_the_old_app() -> bool {
    packaged() && context_update::updater::Mac::running().is_some()
}

/// Linux packages are not signed. An installed one is under `/usr`, and an
/// AppImage says that it is one.
#[cfg(not(target_os = "macos"))]
fn replaced_the_old_app() -> bool {
    let installed = std::env::current_exe().is_ok_and(|exe| exe.starts_with(Path::new("/usr")));
    packaged() && (installed || std::env::var_os("APPIMAGE").is_some())
}

/// This app's own credentials. The runner's grant has an entry of its own, in
/// the three lines the Electron app kept it in.
struct Keychain<'a>(&'a Flags);

impl Keychain<'_> {
    fn entry(&self, which: Credential) -> KeychainStore {
        KeychainStore::open(&match which {
            Credential::Connection => keychain_account("connection", self.0),
            Credential::Machine => keychain_account("machine-connection", self.0),
        })
    }
}

impl CredentialSink for Keychain<'_> {
    fn holds(&self, which: Credential) -> bool {
        self.entry(which).read().is_some()
    }

    fn store(&self, which: Credential, record: &str) -> io::Result<()> {
        let entry = self.entry(which);
        // With no keychain the store is only memory, and this one is dropped
        // here: the old copy is still the only one.
        if !entry.encrypted() {
            return Err(io::ErrorKind::Unsupported.into());
        }
        entry.write(record).map_err(io::Error::other)
    }
}

impl Moved {
    /// Runs in the window before the page's own scripts.
    pub fn script(&self) -> Option<String> {
        self.console.as_ref().map(ConsoleImport::script)
    }

    /// Ask a page that has loaded what it took, and write that down.
    pub fn read_back(&self, shell: &Arc<Shell>, window: &WebviewWindow) {
        if self.console.is_none() || !shell.page.is_console() {
            return;
        }
        let folder = shell.data_dir.clone();
        let _ = window.eval_with_callback(console::MARK_EXPRESSION, move |answer| {
            let mark: Option<String> = serde_json::from_str(&answer).unwrap_or_default();
            if let Err(why) = context_migrate::console_answered(&folder, mark.as_deref()) {
                eprintln!("[desktop] the move could not be recorded: {}", why.kind());
            }
        });
    }

    pub fn say(&self, shell: &Arc<Shell>) {
        if self.old_app_open {
            dialogs::tell(
                shell,
                Words {
                    title: "The old Context app is still open",
                    detail: "Quit both, then open this one again. Your sign-in and anything not sent yet will come over.",
                },
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flags(identifier: &str, args: &[&str]) -> Flags {
        Flags::read(args.iter().map(|a| a.to_string()), |_| None, identifier).unwrap()
    }

    #[test]
    fn only_the_installed_app_takes_the_sign_in() {
        let ours = flags("lc.context.desktop", &[]);
        assert_eq!(scope(&ours, true), Some(Scope::Everything));
        assert_eq!(scope(&ours, false), Some(Scope::SettingsOnly));
        let preview = flags("lc.context.desktop.preview", &[]);
        assert_eq!(scope(&preview, true), Some(Scope::SettingsOnly));
    }

    #[test]
    fn a_test_run_touches_nothing_of_the_persons() {
        for args in [["--smoke"], ["--fake-signals"], ["--user-data-dir=/tmp/x"]] {
            assert_eq!(scope(&flags("lc.context.desktop", &args), true), None);
        }
    }

    #[test]
    fn a_preview_has_its_own_keychain_entries() {
        let ours = keychain_account("connection", &flags("lc.context.desktop", &[]));
        let preview = keychain_account("connection", &flags("lc.context.desktop.preview", &[]));
        assert_eq!(ours, "connection");
        assert_ne!(ours, preview);
    }
}
