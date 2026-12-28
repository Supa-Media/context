//! A run for somebody else's bot, held to a folder of its own.
//!
//! A computer lent to "every bot here" runs bots its owner never wrote, whose
//! instructions anyone in the workspace can change. A plain run has the
//! owner's own reach (`claude.rs`), so such a run (`needed`) starts Claude Code
//! another way, and both halves are held to the bot's folder:
//!
//! - **Its shell** runs in Claude Code's own sandbox, which the operating
//!   system enforces (Seatbelt on a Mac, bubblewrap on Linux): the owner's
//!   files are not readable, nothing outside the folder is writable, there is
//!   no network, and no command may leave the sandbox. System folders stay
//!   readable, because programs live there.
//! - **Its file tools** run in Claude Code itself, outside that sandbox, so
//!   `--restricted` holds them to the working folder, symlinks resolved. It
//!   also drops the owner's and the folder's settings, so a hook the bot plants
//!   in its folder never runs, and refuses `bypassPermissions`.
//!
//! What the tool process keeps, the shell can read through its environment, so
//! the environment is a short list with no key in it: a computer whose Claude
//! Code is signed in only by an environment variable runs no one else's bots.
//!
//! Nothing here falls back to a plain run: a computer that can't hold a bot
//! refuses it (`missing`) before the assignment is accepted.
//! `tests/real/confined.rs` proves it against the real Claude Code.

use crate::protocol::{Assign, Tool};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The oldest Claude Code the flags and settings below were tried on. An older
/// one may skip a setting it does not know, which would read as confined.
pub const OLDEST: (u32, u32, u32) = (2, 1, 341);

/// Where those bots' folders are, in the runner's work folder. The dot keeps
/// them out of `workdir::find_repo`: a bot's folder is never taken for a
/// checkout one of the owner's own jobs named.
const ROOMS: &str = ".bots";

/// Everything such a run may use besides Context: no web fetch, which would
/// reach the owner's own network, and no helpers.
const TOOLS: &[&str] = &["Bash", "Read", "Edit", "Write", "Glob", "Grep"];

/// Top-level folders that hold the system and its programs. Every other one is
/// hidden, so a disk mounted somewhere new is hidden without being named here.
const SYSTEM: &[&str] = &[
    "bin",
    "sbin",
    "lib",
    "lib32",
    "lib64",
    "libx32",
    "usr",
    "etc",
    "dev",
    "proc",
    "sys",
    "opt",
    "nix",
    "snap",
    "System",
    "Library",
    "Applications",
    "private",
];

/// What the tool is started with, when the runner has it. Never a key.
const KEPT_ENV: &[&str] = &[
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "PATH",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TZ",
    "CLAUDE_CONFIG_DIR",
    "SSL_CERT_FILE",
    "NODE_EXTRA_CA_CERTS",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "https_proxy",
    "http_proxy",
    "no_proxy",
];

/// Whether this run is somebody else's bot. The owner's own bots, and jobs,
/// keep the reach they have in the owner's own terminal.
pub fn needed(a: &Assign) -> bool {
    a.is_bot() && !a.from_owner
}

/// Why this computer can't hold such a run, or None when it can.
pub async fn missing(tool: Tool) -> Option<String> {
    if tool != Tool::Claude {
        return Some("only Claude Code can be held to a folder".into());
    }
    let Some(exe) = crate::facts::tool_path(tool.name()) else {
        return Some("Claude Code is not installed".into());
    };
    let said = output(&exe, &["--version"]).await.unwrap_or_default();
    match version_of(&said) {
        Some(v) if v >= OLDEST => {}
        _ => {
            let (a, b, c) = OLDEST;
            return Some(format!("needs Claude Code {a}.{b}.{c} or newer"));
        }
    }
    no_sandbox().await
}

/// Why Claude Code can't hold a command here, or None when it can. Asked before a run rather than left to Claude
/// Code: it lets a run start without its sandbox where it takes the whole computer to be one.
pub async fn no_sandbox() -> Option<String> {
    if cfg!(target_os = "macos") {
        return None;
    }
    if !cfg!(target_os = "linux") {
        return Some("no sandbox on this system".into());
    }
    if crate::facts::which("socat").is_none() {
        return Some("needs socat installed".into());
    }
    // Installed is not enough: some systems forbid the namespaces it needs. One inside another, as Claude Code does:
    // Ubuntu's own AppArmor profile for `bwrap` allows the outer one and refuses the inner.
    let Some(bwrap) = crate::facts::which("bwrap") else {
        return Some("needs a working bubblewrap (bwrap)".into());
    };
    let inner = bwrap.display().to_string();
    let probe = [
        "--ro-bind",
        "/",
        "/",
        "--unshare-pid",
        "--unshare-net",
        "--proc",
        "/proc",
        &inner,
        "--unshare-user",
        "--ro-bind",
        "/",
        "/",
        "true",
    ];
    match output(&bwrap, &probe).await {
        Some(_) => None,
        None => Some("needs a working bubblewrap (bwrap)".into()),
    }
}

/// Stdout of a short command that succeeded.
async fn output(exe: &Path, args: &[&str]) -> Option<String> {
    let run = tokio::process::Command::new(exe)
        .args(args)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(Duration::from_secs(10), run)
        .await
        .ok()?
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// `2.1.358 (Claude Code)`.
fn version_of(said: &str) -> Option<(u32, u32, u32)> {
    let mut parts = said.split_whitespace().next()?.split('.');
    let mut next = || parts.next()?.parse::<u32>().ok();
    Some((next()?, next()?, next()?))
}

/// The bot's own folder, made the first time: one per bot, so two of them on
/// one computer never read each other's files. `job_id` passed `valid_id`.
pub fn folder(work: &Path, job_id: &str) -> Option<PathBuf> {
    let rooms = work.join(ROOMS);
    let dir = rooms.join(job_id);
    crate::state::make_private_dir(&rooms).ok()?;
    crate::state::make_private_dir(&dir).ok()?;
    let real = std::fs::canonicalize(&dir).ok()?;
    // The sandbox reads these characters as a pattern, not as a path.
    let plain = !real.to_str()?.contains(['*', '?', '[', ']', '{', '}']);
    (plain && real.parent()? == std::fs::canonicalize(&rooms).ok()?).then_some(real)
}

/// One run's folder, and a temp folder of its own that goes when the run ends.
///
/// Without one, Claude Code's shell shares `/tmp/claude-<uid>` with every
/// session the owner has open. The path is short on purpose: Claude Code goes
/// back to the shared one when a temp path is too long.
pub struct Room {
    pub folder: PathBuf,
    pub temp: PathBuf,
}

impl Room {
    pub fn open(folder: &Path) -> std::io::Result<Room> {
        let name = uuid::Uuid::new_v4().simple().to_string();
        let temp = std::fs::canonicalize("/tmp")?.join(format!("cm-{}", &name[..12]));
        // `create_dir`, not `create_dir_all`: a folder someone else put there is refused.
        std::fs::create_dir(&temp)?;
        let room = Room {
            folder: folder.to_path_buf(),
            temp,
        };
        crate::state::make_private_dir(&room.temp).map_err(std::io::Error::other)?;
        Ok(room)
    }

    pub fn env(&self) -> Vec<(String, String)> {
        let mut env: Vec<(String, String)> = KEPT_ENV
            .iter()
            .filter_map(|k| Some((k.to_string(), std::env::var(k).ok()?)))
            // A proxy address can carry a password.
            .filter(|(k, v)| !(k.to_ascii_lowercase().ends_with("_proxy") && v.contains('@')))
            .collect();
        for (k, v) in [
            ("CLAUDE_CODE_TMPDIR", self.temp.to_str().unwrap_or("/tmp")),
            // The owner's own notes to Claude are not the bot's to read, and
            // Claude Code runs no git of its own in a folder the bot writes.
            ("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1"),
            ("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1"),
            ("CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS", "1"),
            ("DISABLE_AUTOUPDATER", "1"),
        ] {
            env.push((k.into(), v.into()));
        }
        env
    }

    /// The `--settings` document. `hidden` is what must not be readable
    /// besides everything `hidden_roots` names.
    pub fn settings(&self, hidden: &[PathBuf]) -> Value {
        let mut deny: Vec<String> = hidden_roots()
            .iter()
            .chain(hidden)
            .map(|p| p.display().to_string())
            .collect();
        deny.sort();
        deny.dedup();
        let open = [&self.folder, &self.temp].map(|p| p.display().to_string());
        // Claude Code's shell may write these by default, wherever it runs.
        let mut no_write = shared_temp();
        if let Some(home) = crate::rules::home_dir() {
            no_write.push(home.join(".npm").display().to_string());
        }
        json!({
            "permissions": {
                "blockReadsOutsideWorkingDirectories": true,
                "disableBypassPermissionsMode": "disable"
            },
            "sandbox": {
                "enabled": true,
                "failIfUnavailable": true,
                "allowUnsandboxedCommands": false,
                "filesystem": {
                    "denyRead": deny,
                    "allowRead": open,
                    "allowWrite": open,
                    "denyWrite": no_write
                },
                "network": { "allowedDomains": [], "strictAllowlist": true }
            }
        })
    }
}

impl Drop for Room {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.temp);
    }
}

/// The temp folders Claude Code's shells share, on this computer.
fn shared_temp() -> Vec<String> {
    #[cfg(unix)]
    // SAFETY: getuid has no preconditions and cannot fail.
    let mine = format!("claude-{}", unsafe { libc::getuid() });
    #[cfg(not(unix))]
    let mine = String::from("claude-0");
    ["/tmp", "/private/tmp"]
        .iter()
        .flat_map(|t| [format!("{t}/claude"), format!("{t}/{mine}")])
        .collect()
}

/// Where the owner's files are: their home, and every top-level folder that is
/// not the system's own.
fn hidden_roots() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir("/")
        .into_iter()
        .flatten()
        .flatten()
        // A link (`/tmp` on a Mac) is hidden where it points.
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter(|e| !SYSTEM.contains(&e.file_name().to_string_lossy().as_ref()))
        .map(|e| e.path())
        .collect();
    // Named as well, so an unreadable `/` hides them all the same.
    let mut named = vec![
        "/home", "/Users", "/Volumes", "/mnt", "/media", "/srv", "/tmp",
    ];
    if cfg!(target_os = "macos") {
        // Not the whole of `/var`: the shell and the tools it starts read a few links there.
        named.extend([
            "/private/tmp",
            "/private/var/tmp",
            "/private/var/folders",
            "/private/var/root",
        ]);
    } else {
        named.extend(["/root", "/var"]);
    }
    out.extend(named.into_iter().map(PathBuf::from));
    out.extend(shared_temp().into_iter().map(PathBuf::from));
    out.extend(crate::rules::home_dir());
    out.extend(std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from));
    out.retain(|p| p.is_absolute());
    out
}

pub struct ConfinedPlan<'a> {
    pub session_id: &'a str,
    pub resume: bool,
    pub mcp_config: &'a Path,
    pub settings_file: &'a Path,
    pub network: bool,
    pub system_prompt: &'a str,
    pub model: &'a str,
}

/// The argv after `claude`. `dontAsk` denies whatever is not allowed here, and
/// a flag Claude Code does not know ends it before it starts.
pub fn args(p: &ConfinedPlan) -> Vec<String> {
    let mut tools = TOOLS.to_vec();
    if p.network {
        // Searched by the model's own service, not from this computer.
        tools.push("WebSearch");
    }
    let tools = tools.join(",");
    let s = |v: &str| v.to_string();
    vec![
        s("-p"),
        s("--input-format"),
        s("stream-json"),
        s("--output-format"),
        s("stream-json"),
        s("--verbose"),
        s("--restricted"),
        s("--disable-slash-commands"),
        s("--strict-mcp-config"),
        s("--mcp-config"),
        p.mcp_config.display().to_string(),
        s("--settings"),
        p.settings_file.display().to_string(),
        s("--tools"),
        tools.clone(),
        s("--permission-mode"),
        s("dontAsk"),
        s("--allowedTools"),
        format!("mcp__context,{tools}"),
        s("--model"),
        s(p.model),
        s(if p.resume { "--resume" } else { "--session-id" }),
        s(p.session_id),
        s("--append-system-prompt"),
        format!("{}\n{WORDS}", p.system_prompt),
    ]
}

/// What such a run is told, so it does not spend its turn finding the walls.
const WORDS: &str = "Your shell and file tools reach only the folder you started in, and what you leave there is kept for your next run. The shell has no internet. Nothing else on this computer is readable, so do not look for it.";

#[cfg(test)]
mod tests {
    use super::*;

    fn assign(kind: &str, from_owner: bool) -> Assign {
        serde_json::from_value(json!({
            "runId": "run_1", "jobId": "bot_a", "part": 1, "tool": "claude", "folder": "@work", "permission": "full",
            "brief": "b", "doneWhen": "", "grant": { "token": "t", "expiresAt": 1, "mcpUrl": "https://x/mcp" },
            "deadline": 1, "fromOwner": from_owner, "network": true, "helpers": false, "computerUse": false, "kind": kind
        }))
        .unwrap()
    }

    /// Run by CI on Ubuntu before it lifts the profile named in `no_sandbox`; true of no other computer.
    #[tokio::test]
    #[ignore]
    async fn ubuntus_own_bwrap_profile_counts_as_no_sandbox() {
        assert!(no_sandbox().await.is_some());
    }

    #[test]
    fn only_somebody_elses_bot_is_held() {
        assert!(needed(&assign("bot", false)));
        assert!(!needed(&assign("bot", true)));
        assert!(!needed(&assign("job", false)));
    }

    #[test]
    fn versions_compare_by_number() {
        assert_eq!(version_of("2.1.358 (Claude Code)\n"), Some((2, 1, 358)));
        assert!(version_of("2.1.99 (Claude Code)").unwrap() < OLDEST);
        assert!(version_of("2.2.0").unwrap() > OLDEST);
        assert_eq!(version_of("nightly"), None);
        assert_eq!(version_of(""), None);
    }

    #[tokio::test]
    async fn codex_is_never_a_strangers() {
        assert!(missing(Tool::Codex).await.is_some());
    }

    #[test]
    fn each_bot_has_its_own_folder_and_a_link_is_not_one() {
        let d = tempfile::tempdir().unwrap();
        let work = std::fs::canonicalize(d.path()).unwrap();
        let a = folder(&work, "bot_a").unwrap();
        assert_eq!(a, work.join(".bots/bot_a"));
        assert_ne!(a, folder(&work, "bot_b").unwrap());
        #[cfg(unix)]
        {
            let out = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(out.path(), work.join(".bots/bot_c")).unwrap();
            assert_eq!(folder(&work, "bot_c"), None);
        }
    }

    // Threat: "a bot leaves a repository in its folder, and the owner's own job
    // for a repository of that name starts there, with the owner's full reach".
    #[test]
    fn a_bots_folder_is_never_taken_for_the_owners_checkout() {
        let d = tempfile::tempdir().unwrap();
        let work = std::fs::canonicalize(d.path()).unwrap();
        let a = folder(&work, "context").unwrap();
        std::fs::create_dir(a.join(".git")).unwrap();
        assert_eq!(crate::workdir::find_repo(&work, &work, "context"), None);
    }

    #[test]
    fn the_settings_hide_the_owner_and_never_fall_back() {
        let d = tempfile::tempdir().unwrap();
        let room = Room::open(d.path()).unwrap();
        let s = room.settings(&[PathBuf::from("/opt/their-code")]);
        let b = &s["sandbox"];
        assert_eq!(b["enabled"], true);
        assert_eq!(b["failIfUnavailable"], true);
        assert_eq!(b["allowUnsandboxedCommands"], false);
        assert_eq!(b["network"]["allowedDomains"], json!([]));
        let hidden = b["filesystem"]["denyRead"].as_array().unwrap();
        let home = crate::rules::home_dir().unwrap().display().to_string();
        for p in [
            home.as_str(),
            "/home",
            "/Users",
            "/Volumes",
            "/tmp",
            "/opt/their-code",
        ] {
            assert!(hidden.contains(&json!(p)), "{p} in {hidden:?}");
        }
        let open = json!([d.path(), room.temp]);
        assert_eq!(b["filesystem"]["allowRead"], open);
        assert_eq!(b["filesystem"]["allowWrite"], open);
    }

    #[test]
    fn the_tool_gets_no_key_and_no_plain_permissions() {
        let p = Path::new("/r/x");
        let a = args(&ConfinedPlan {
            session_id: "s",
            resume: false,
            mcp_config: p,
            settings_file: p,
            network: false,
            system_prompt: "You are a bot.",
            model: "m",
        });
        assert!(a.contains(&"--restricted".to_string()));
        assert!(a.contains(&"dontAsk".to_string()));
        let all = a.join(" ");
        for never in [
            "bypassPermissions",
            "WebFetch",
            "WebSearch",
            "Task",
            "Agent",
        ] {
            assert!(!all.contains(never), "{never} in {all}");
        }
        for k in KEPT_ENV {
            let k = k.to_ascii_uppercase();
            assert!(
                !["KEY", "TOKEN", "SECRET", "AUTH"]
                    .iter()
                    .any(|w| k.contains(w)),
                "{k}"
            );
        }
    }

    #[test]
    fn the_temp_folder_goes_with_the_run() {
        let d = tempfile::tempdir().unwrap();
        let room = Room::open(d.path()).unwrap();
        let temp = room.temp.clone();
        assert!(temp.is_dir() && temp.as_os_str().len() < 32);
        drop(room);
        assert!(!temp.exists());
    }
}
