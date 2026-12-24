//! The import itself: what runs, in what order, and what is remembered.

use crate::console::{ConsoleImport, FINISHED};
use crate::files;
use crate::old_app::OldApp;
use crate::safe_storage::{KeyError, OldKey};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::Path;

/// In the new folder. Says what is finished, and holds no content.
const STATE_FILE: &str = "import.json";

/// A locked keychain is worth asking about again, but not at every launch for
/// ever: each ask can be a password prompt.
const KEYCHAIN_TRIES: u8 = 3;

/// How many launches may hand the old window's storage over before it stops.
const CONSOLE_TRIES: u8 = 5;

/// How much to bring.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// This app has replaced the old one.
    Everything,
    /// A test build that sits beside the old app. Using the old app's grants or
    /// sign-in here would sign the old app out, and sending its queue would
    /// race it, so a test build gets the settings and nothing else.
    SettingsOnly,
}

/// A grant the old app held, and the file it was in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Credential {
    /// This machine's connection to the gateway (`ConnectionRecord` as JSON).
    Connection,
    /// The machine runner's grant: its socket address, this computer's id and
    /// the grant, one to a line.
    Machine,
}

impl Credential {
    const ALL: [Self; 2] = [Self::Connection, Self::Machine];

    fn file(self) -> &'static str {
        match self {
            Self::Connection => "connection.enc",
            Self::Machine => "machine.enc",
        }
    }

    /// The format has no authentication tag, so a wrong key can decrypt to
    /// rubbish. The shape is what says it did not.
    fn looks_right(self, record: &str) -> bool {
        match self {
            Self::Connection => {
                serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(record).is_ok()
            }
            Self::Machine => {
                let lines: Vec<&str> = record.split('\n').collect();
                matches!(lines[..], [url, id, grant] if url.starts_with("ws") && !id.is_empty() && !grant.is_empty())
            }
        }
    }
}

/// Where the new app keeps a credential.
pub trait CredentialSink {
    /// Whether the new app already holds one, which is then left alone.
    fn holds(&self, which: Credential) -> bool;
    /// Keep it in the operating system's credential store.
    fn store(&self, which: Credential, record: &str) -> io::Result<()>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Step {
    #[default]
    Waiting,
    Done,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct State {
    settings: Step,
    account: Step,
    credentials: Step,
    credential_tries: u8,
    console: Step,
    console_tries: u8,
}

/// What this launch has to do next.
#[derive(Default)]
pub struct Outcome {
    /// Set when the old window's storage still has to be handed over.
    pub console: Option<ConsoleImport>,
    /// The old app is open. Nothing that belongs to an account was brought
    /// over; ask the person to quit it, then call [`import`] again.
    pub old_app_open: bool,
    /// What went wrong, in words safe to log. An import never stops a launch.
    pub problems: Vec<String>,
}

/// Bring over whatever has not been brought over yet.
///
/// Call it before anything reads or writes the new folder. After the first
/// finished import it reads one small file and returns.
///
/// `key` is a function because reading the keychain can put up a prompt, and it
/// is only called when there is something to decrypt.
pub fn import(
    old: Option<&OldApp>,
    new_dir: &Path,
    scope: Scope,
    console_origin: &str,
    key: impl FnOnce(&OldApp) -> Result<OldKey, KeyError>,
    sink: &dyn CredentialSink,
) -> Outcome {
    let mut outcome = Outcome::default();
    let Some(old) = old else { return outcome };
    let mut state = read_state(new_dir);

    if state.settings == Step::Waiting {
        state.settings = copy_all(old, new_dir, files::SETTINGS, &mut outcome.problems);
    }
    let account_done = [state.account, state.credentials, state.console]
        .iter()
        .all(|step| *step == Step::Done);
    if scope == Scope::Everything && !account_done {
        if old.is_running() {
            outcome.old_app_open = true;
        } else {
            bring_account(
                old,
                new_dir,
                console_origin,
                key,
                sink,
                &mut state,
                &mut outcome,
            );
        }
    }
    save_state(new_dir, &state, &mut outcome.problems);
    outcome
}

fn bring_account(
    old: &OldApp,
    new_dir: &Path,
    console_origin: &str,
    key: impl FnOnce(&OldApp) -> Result<OldKey, KeyError>,
    sink: &dyn CredentialSink,
    state: &mut State,
    outcome: &mut Outcome,
) {
    if state.account == Step::Waiting {
        state.account = copy_all(old, new_dir, files::ACCOUNT, &mut outcome.problems);
        if let Err(error) = files::copy_dir(
            &old.dir().join(files::MACHINE),
            &new_dir.join(files::MACHINE),
        ) {
            outcome
                .problems
                .push(format!("the machine folder did not copy: {}", error.kind()));
            state.account = Step::Waiting;
        }
    }
    if state.credentials == Step::Waiting {
        state.credential_tries = state.credential_tries.saturating_add(1);
        let finished = bring_credentials(old, key, sink, &mut outcome.problems);
        if finished || state.credential_tries >= KEYCHAIN_TRIES {
            state.credentials = Step::Done;
        }
    }
    if state.console == Step::Waiting {
        state.console_tries = state.console_tries.saturating_add(1);
        match ConsoleImport::read(&old.local_storage(), console_origin) {
            Ok(found) if found.is_empty() => state.console = Step::Done,
            Ok(found) => outcome.console = Some(found),
            Err(error) => outcome
                .problems
                .push(format!("the old window's storage did not open: {error}")),
        }
        if state.console_tries >= CONSOLE_TRIES {
            state.console = Step::Done;
        }
    }
}

/// Record what the new window answered to [`crate::console::MARK_EXPRESSION`].
/// Anything but a finished import is tried again at the next launch.
pub fn console_answered(new_dir: &Path, mark: Option<&str>) -> io::Result<()> {
    if mark != Some(FINISHED) {
        return Ok(());
    }
    let mut state = read_state(new_dir);
    state.console = Step::Done;
    write_state(new_dir, &state)
}

/// `true` when no later launch could do better.
fn bring_credentials(
    old: &OldApp,
    key: impl FnOnce(&OldApp) -> Result<OldKey, KeyError>,
    sink: &dyn CredentialSink,
    problems: &mut Vec<String>,
) -> bool {
    let waiting: Vec<(Credential, Vec<u8>)> = Credential::ALL
        .into_iter()
        .filter(|which| !sink.holds(*which))
        .filter_map(|which| Some((which, fs::read(old.dir().join(which.file())).ok()?)))
        .collect();
    if waiting.is_empty() {
        return true;
    }
    let key = match key(old) {
        Ok(key) => key,
        Err(KeyError::Missing) => {
            problems.push(
                "the old app's key is not in the keychain, so this machine connects again".into(),
            );
            return true;
        }
        Err(KeyError::Refused) => {
            problems.push("the keychain did not give up the old app's key".into());
            return false;
        }
    };
    let mut finished = true;
    for (which, stored) in waiting {
        let record = key.decrypt(&stored).filter(|text| which.looks_right(text));
        match record {
            None => problems.push(format!("{} could not be read", which.file())),
            Some(record) => {
                if let Err(error) = sink.store(which, &record) {
                    problems.push(format!(
                        "{} was read but not kept: {}",
                        which.file(),
                        error.kind()
                    ));
                    finished = false;
                }
            }
        }
    }
    finished
}

fn copy_all(old: &OldApp, new_dir: &Path, names: &[&str], problems: &mut Vec<String>) -> Step {
    let mut step = Step::Done;
    for name in names {
        if let Err(error) = files::copy_file(&old.dir().join(name), &new_dir.join(name)) {
            problems.push(format!("{name} did not copy: {}", error.kind()));
            step = Step::Waiting;
        }
    }
    step
}

fn read_state(new_dir: &Path) -> State {
    fs::read(new_dir.join(STATE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_state(new_dir: &Path, state: &State) -> io::Result<()> {
    files::create_private_dir(new_dir)?;
    files::write_private(&new_dir.join(STATE_FILE), &serde_json::to_vec(state)?)
}

fn save_state(new_dir: &Path, state: &State, problems: &mut Vec<String>) {
    if let Err(error) = write_state(new_dir, state) {
        problems.push(format!(
            "the import could not be recorded: {}",
            error.kind()
        ));
    }
}
