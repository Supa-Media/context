//! What a run is started with to use the logins saved in its environment.
//!
//! The run never gets a login. It gets a made-up one, and the address of its
//! own forwarder (`forwarder.rs`), which Context adds the real one behind. This
//! computer's own keys for the same tool are taken out of what the run is
//! started with, so a run on the environment's login never spends the
//! computer's instead.

use crate::forwarder::{Opened, USER};
use crate::protocol::{Assign, LoginKind, Logins, Tool};
use serde_json::{json, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, OnceLock};

/// Asks the process that holds the machine's key to open one run's forwarder, by the run's id alone.
pub type Source = Arc<dyn Fn(String) -> Opening + Send + Sync>;
pub type Opening = Pin<Box<dyn Future<Output = anyhow::Result<Held>> + Send>>;

/// An open forwarder. Dropping `closes` closes it, wherever it runs.
pub struct Held {
    pub opened: Opened,
    pub closes: Box<dyn Send + Sync>,
}

static KEEPER: OnceLock<Source> = OnceLock::new();

/// Once, as the worker starts: the keeper is who opens forwarders.
pub fn ask(keeper: Source) {
    let _ = KEEPER.set(keeper);
}

/// None without the system service: nothing but the keeper may open a forwarder, since that takes the machine's key.
/// Then the runner never says `loginForwarder`, and refuses an assignment with logins.
pub fn source() -> Option<Source> {
    KEEPER.get().cloned()
}

/// Whether this computer must not take a run because of the logins it names. Context checks who may use a login on
/// every request; this is the computer's own half: never for a bot that is not its owner's.
pub fn refused(a: &Assign, source: Option<&Source>) -> bool {
    a.logins.is_some() && (source.is_none() || !a.from_owner || crate::confine::needed(a))
}

/// Whether the environment brings this tool's login, so this computer need not be signed in to it.
pub fn brings(a: &Assign, tool: Tool) -> bool {
    a.logins.as_ref().is_some_and(|l| match tool {
        Tool::Claude => l.claude.is_some(),
        Tool::Codex => l.codex.is_some(),
        _ => false,
    })
}

/// What stands where a login would be. It opens nothing.
const MADE_UP: &str = "context-adds-this";

/// The sign-in Codex reads in a home of its own (`CODEX_HOME`): of the shape ChatGPT's have, and opening nothing. Context
/// answers for the account of this name (`apps/mcp/src/http/codexSignIn.js`). It ends far off, so Codex never tries to
/// renew it, which would go to OpenAI and fail.
fn codexs_sign_in() -> Value {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine;
    let claims = json!({
        "exp": 4_102_444_800_u64,
        "https://api.openai.com/auth": { "chatgpt_account_id": MADE_UP }
    });
    let token = format!("e30.{}.AA", URL_SAFE_NO_PAD.encode(claims.to_string()));
    json!({
        "auth_mode": "chatgpt",
        "OPENAI_API_KEY": null,
        "tokens": { "id_token": token, "access_token": token, "refresh_token": MADE_UP, "account_id": MADE_UP },
        "last_refresh": "2099-12-31T00:00:00Z"
    })
}

/// A file with nothing in it.
const NOWHERE: &str = if cfg!(windows) { "NUL" } else { "/dev/null" };

/// What a program reaches without a proxy: this computer.
const HERE: &str = "localhost,127.0.0.1,::1";

/// Each is one of the ways Claude Code is given a login or sent to another address.
const CLAUDES: &[&str] = &[
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_CUSTOM_HEADERS",
    "ANTHROPIC_UNIX_SOCKET",
    "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_VERTEX",
];
const CODEXS: &[&str] = &[
    "CODEX_ACCESS_TOKEN",
    "CODEX_API_KEY",
    "CODEX_APP_SERVER_LOGIN_CLIENT_ID",
    "CODEX_REFRESH_TOKEN_URL_OVERRIDE",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
];
/// Who a run that brings GitHub commits as: nobody's account, and an address that goes nowhere. It reaches git as a
/// setting given in the environment, so a bot told to commit under its own name still can, with `git -c`.
const COMMITTER: [(&str, &str); 2] = [
    ("user.name", "Context bot"),
    ("user.email", "bot@context-machine.invalid"),
];

/// The ways git and `gh` are given this computer's own GitHub, or sent to another.
const GITHUBS: &[&str] = &[
    "GH_ENTERPRISE_TOKEN",
    // These win over any git setting: the person's own name would sign the run's commits.
    "GIT_AUTHOR_EMAIL",
    "GIT_AUTHOR_NAME",
    "GIT_COMMITTER_EMAIL",
    "GIT_COMMITTER_NAME",
    "GH_HOST",
    "GITHUB_ENTERPRISE_TOKEN",
    "GITHUB_TOKEN",
    "GIT_ASKPASS",
    "GIT_CONFIG_PARAMETERS",
    "GIT_SSH",
    "SSH_ASKPASS",
];
/// Proxy settings that would send the tool round the forwarder.
const PROXIES: &[&str] = &["ALL_PROXY", "all_proxy"];
/// Where programs look for the certificates they trust. All but Node's replace the usual ones, so the file has both.
const CERTIFICATES: &[&str] = &[
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "GIT_SSL_CAINFO",
    "CURL_CA_BUNDLE",
    "CODEX_CA_CERTIFICATE",
];

/// What Claude Code is told besides, so the person's own settings can't send its requests round the forwarder: an
/// `env` in their `settings.json` wins over the environment a run starts with. Their own settings are left out, and
/// these win over the folder's, which are still read.
pub const CLAUDES_ARGS: &[&str] = &["--setting-sources", "project,local"];

pub fn claudes_settings() -> Value {
    json!({ "env": {
        "ANTHROPIC_BASE_URL": "https://api.anthropic.com",
        "NO_PROXY": HERE,
        "no_proxy": HERE
    } })
}

/// Whether a folder's own Claude Code settings name a proxy. They win over the forwarder's address, so a run on the
/// environment's login could only fail there, with nothing to say why.
pub fn names_a_proxy(folder: &Path) -> bool {
    ["settings.json", "settings.local.json"].iter().any(|name| {
        let text = std::fs::read(folder.join(".claude").join(name)).unwrap_or_default();
        let settings: Value = serde_json::from_slice(&text).unwrap_or_default();
        ["HTTPS_PROXY", "https_proxy"]
            .iter()
            .any(|key| settings["env"].get(key).is_some())
    })
}

/// The same for Codex: its own `config.toml` can name another address.
pub const CODEXS_ARG: &str = "--ignore-user-config";

/// And without the apps and plugins of whoever is signed in: a run gets a sign-in to ask a model with, nothing else of
/// the person's account. Context refuses their addresses all the same.
pub const CODEXS_OFF: &[&str] = &["--disable", "apps", "--disable", "plugins"];

/// What to change in the environment a run starts with.
pub struct RunEnv {
    pub unset: Vec<&'static str>,
    pub set: Vec<(String, String)>,
    certificates: PathBuf,
    /// The forwarder's port on this computer's loopback.
    pub port: u16,
    /// Codex's home for this run, when it is on a sign-in.
    codexs: Option<PathBuf>,
    /// The forwarder, open for as long as this is kept.
    _closes: Box<dyn Send + Sync>,
}

impl RunEnv {
    /// Writes the certificates the run trusts into its folder: this computer's own, and the forwarder's.
    /// `sessions` is where Codex's are kept between runs (`sessions.rs`), and `resume` the one this run goes on with. A
    /// box has none: it keeps its own conversations, and Codex's home is the usual one in it (`boxes.rs`).
    pub async fn new(
        held: Held,
        logins: &Logins,
        run_dir: &Path,
        sessions: Option<&Path>,
        resume: Option<&str>,
    ) -> anyhow::Result<RunEnv> {
        let certificates = run_dir.join("certificates.pem");
        let ca = held.opened.ca_pem.clone();
        // Off the runner's own threads: a Mac can take seconds to list its certificates.
        let all = tokio::task::spawn_blocking(move || trusted(&ca)).await?;
        crate::state::write_private(&certificates, all.as_bytes())?;
        let mut env = run_env(held, logins, certificates);
        if logins.codex == Some(LoginKind::SignIn) {
            let home = run_dir.join("codex");
            crate::state::make_private_dir(&home)?;
            env.codexs = Some(home.clone());
            let sign_in = codexs_sign_in().to_string();
            crate::state::write_private(&home.join("auth.json"), sign_in.as_bytes())?;
            if let Some(sessions) = sessions {
                env.set
                    .push(("CODEX_HOME".into(), home.display().to_string()));
                sessions::link(sessions, resume, &home)?;
            }
        }
        Ok(env)
    }

    /// The file of Codex's made-up sign-in, when the run is on one.
    pub fn codexs_sign_in(&self) -> Option<PathBuf> {
        self.codexs.as_ref().map(|home| home.join("auth.json"))
    }

    /// The names of what is set, without a value of any.
    pub fn names(&self) -> Vec<&str> {
        self.set.iter().map(|(name, _)| name.as_str()).collect()
    }

    pub fn apply(&self, cmd: &mut tokio::process::Command) {
        for name in &self.unset {
            cmd.env_remove(name);
        }
        for (name, value) in &self.set {
            cmd.env(name, value);
        }
    }
}

impl Drop for RunEnv {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.certificates);
        if let Some(home) = &self.codexs {
            let _ = std::fs::remove_dir_all(home);
        }
    }
}

fn run_env(held: Held, logins: &Logins, certificates: PathBuf) -> RunEnv {
    let opened = &held.opened;
    let proxy = format!(
        "http://{USER}:{}@127.0.0.1:{}",
        opened.password, opened.port
    );
    let mut unset = PROXIES.to_vec();
    let mut set: Vec<(&str, String)> = vec![
        ("HTTPS_PROXY", proxy.clone()),
        ("https_proxy", proxy),
        ("NO_PROXY", HERE.into()),
        ("no_proxy", HERE.into()),
    ];
    let file = certificates.display().to_string();
    set.extend(CERTIFICATES.iter().map(|name| (*name, file.clone())));
    let mut already = std::env::var("GIT_CONFIG_COUNT").ok();
    let mut keys = vec![(
        format!("credential.http://127.0.0.1:{}.helper", opened.port),
        String::new(),
    )];
    if logins.hosts.iter().any(|h| h == "github.com") {
        unset.extend(GITHUBS);
        // `gh` won't start without one.
        set.push(("GH_TOKEN", MADE_UP.into()));
        // The person's own git settings can send GitHub's addresses over ssh, on their key, or answer with their
        // password. So none are read, given in a file or in the environment.
        already = None;
        set.push(("GIT_CONFIG_GLOBAL", NOWHERE.into()));
        set.push(("GIT_CONFIG_NOSYSTEM", "1".into()));
        set.push(("GIT_TERMINAL_PROMPT", "0".into()));
        // The two usual ways to write an address for ssh go the forwarder's way. Every other is refused: there are more
        // than can be listed, the names in the person's own `~/.ssh/config` among them.
        set.push(("GIT_ALLOW_PROTOCOL", "https:file".into()));
        set.push(("GIT_SSH_COMMAND", "false".into()));
        // A folder's own git settings are still read. This clears the password helpers they name.
        keys.push(("credential.helper".into(), String::new()));
        // With the global settings left out there is no name, and `git commit` would stop for one.
        keys.extend(COMMITTER.map(|(key, value)| (key.to_string(), value.to_string())));
        let hub = "github.com";
        for ssh in [format!("git@{hub}:"), format!("ssh://git@{hub}/")] {
            keys.push((format!("url.https://{hub}/.insteadOf"), ssh));
        }
    }
    let gits = gits(keys, already.as_deref());
    set.extend(
        gits.iter()
            .map(|(name, value)| (name.as_str(), value.clone())),
    );
    if let Some(kind) = logins.claude {
        unset.extend(CLAUDES);
        let name = match kind {
            LoginKind::SignIn => "CLAUDE_CODE_OAUTH_TOKEN",
            LoginKind::Key => "ANTHROPIC_API_KEY",
        };
        set.push((name, MADE_UP.into()));
    }
    if logins.codex.is_some() {
        unset.extend(CODEXS);
    }
    if logins.codex == Some(LoginKind::Key) {
        // `codex exec` reads the first; the second is what other programs of OpenAI's read.
        set.push(("CODEX_API_KEY", MADE_UP.into()));
        set.push(("OPENAI_API_KEY", MADE_UP.into()));
    }
    RunEnv {
        unset,
        set: set.into_iter().map(|(k, v)| (k.to_string(), v)).collect(),
        certificates,
        port: opened.port,
        codexs: None,
        _closes: held.closes,
    }
}

/// Tells git to keep the forwarder's password from its credential helpers. After a proxy takes a password, git hands it
/// to them to store: in a file, or on a Mac in the Keychain, which can also stop to ask. An empty helper clears the
/// list, for the forwarder's address alone. `keys` go after the `already` many settings the computer gives git this way.
fn gits(keys: Vec<(String, String)>, already: Option<&str>) -> Vec<(String, String)> {
    let n: usize = already.and_then(|n| n.parse().ok()).unwrap_or(0);
    let mut set = vec![("GIT_CONFIG_COUNT".into(), (n + keys.len()).to_string())];
    for (i, (key, value)) in keys.into_iter().enumerate() {
        set.push((format!("GIT_CONFIG_KEY_{}", n + i), key));
        set.push((format!("GIT_CONFIG_VALUE_{}", n + i), value));
    }
    set
}

/// This computer's own trusted certificates with the run's added, as PEM.
fn trusted(ca_pem: &str) -> String {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    let mut out = String::from(ca_pem);
    for cert in rustls_native_certs::load_native_certs().certs {
        out.push_str("-----BEGIN CERTIFICATE-----\n");
        for line in STANDARD.encode(&cert).as_bytes().chunks(64) {
            out.push_str(&String::from_utf8_lossy(line));
            out.push('\n');
        }
        out.push_str("-----END CERTIFICATE-----\n");
    }
    out
}

pub mod sessions;
#[cfg(test)]
mod tests;
