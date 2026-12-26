//! Install the runner as a background service: per user by default (launchd or
//! systemd --user, starts at login), or the system service (`guard.rs`), which
//! starts at boot and keeps the machine's key in an account of its own.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{bail, Context, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    Linux,
    Mac,
}

pub fn platform() -> Option<Platform> {
    if cfg!(target_os = "macos") {
        Some(Platform::Mac)
    } else if cfg!(target_os = "linux") {
        Some(Platform::Linux)
    } else {
        None
    }
}

pub const LABEL: &str = "lc.context.machine";
const UNIT: &str = "context-machine.service";
const LOG_FILE: &str = "runner.log";

pub fn launchd_plist(exe: &Path, log_dir: &Path) -> String {
    plist(
        LABEL,
        &[&exe.to_string_lossy(), "run"],
        &log_dir.join(LOG_FILE).to_string_lossy(),
    )
}

fn plist(label: &str, command: &[&str], log: &str) -> String {
    let args: Vec<String> = command
        .iter()
        .map(|a| format!("    <string>{}</string>\n", xml_escape(a)))
        .collect();
    let args = args.concat();
    let log = xml_escape(log);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{label}</string>
  <key>ProgramArguments</key>
  <array>
{args}  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>{log}</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
</dict>
</plist>
"#
    )
}

pub fn systemd_unit(exe: &Path) -> String {
    format!(
        r#"[Unit]
Description=Context machine runner
After=network-online.target

[Service]
ExecStart={} run
Restart=always
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=default.target
"#,
        systemd_arg(&exe.to_string_lossy())
    )
}

/// Unit files treat `%` and `$` as special, so they are doubled inside quotes.
fn systemd_arg(s: &str) -> String {
    let plain = !s.is_empty()
        && s.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-' | '+' | ':' | '@')
        });
    if plain {
        return s.to_string();
    }
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%")
        .replace('$', "$$");
    format!("\"{escaped}\"")
}

/// The system service's name on a Mac. Not `LABEL`: the per-user one may still be loaded beside it.
const SYSTEM_LABEL: &str = "lc.context.machine.system";

pub fn system_unit_path() -> PathBuf {
    if cfg!(target_os = "macos") {
        Path::new("/Library/LaunchDaemons").join(format!("{SYSTEM_LABEL}.plist"))
    } else {
        Path::new("/etc/systemd/system").join(UNIT)
    }
}

/// A login name as it may appear after `User=`: nothing that could end the
/// line or start another directive.
pub fn is_user_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && !s.starts_with('-')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

/// The PATH the system service's worker has, so `claude`, `codex` and what they start
/// (node, git) are found with no login shell: where the coding tools are now
/// (`found`), the runner's own tools folder, the person's `~/.local/bin`, the
/// runner's folder, then the system's. Only absolute folders with no `:` or
/// control character; each once.
pub fn service_path(home: &Path, exe: &Path, tools: Option<&Path>, found: &[PathBuf]) -> String {
    let mut dirs: Vec<PathBuf> = found.to_vec();
    dirs.extend(tools.map(|t| t.join("bin")));
    dirs.push(home.join(".local/bin"));
    dirs.extend(exe.parent().map(Path::to_path_buf));
    for d in [
        "/usr/local/sbin",
        "/usr/local/bin",
        "/usr/sbin",
        "/usr/bin",
        "/sbin",
        "/bin",
    ] {
        dirs.push(PathBuf::from(d));
    }
    let mut out: Vec<String> = vec![];
    for d in dirs {
        let text = d.to_string_lossy().into_owned();
        if d.is_absolute() && !text.contains(':') && !has_control(&text) && !out.contains(&text) {
            out.push(text);
        }
    }
    out.join(":")
}

/// The unit of the system service (`guard.rs`). root starts it; it runs nothing of its own as root.
pub fn guard_unit(exe: &Path, person: &str, server: bool) -> Result<String> {
    check_guard(exe, person)?;
    let flag = if server { " --server" } else { "" };
    Ok(format!(
        r#"[Unit]
Description=Context machine runner
Wants=network-online.target
After=network-online.target

[Service]
ExecStart={exe} guard --for {person}{flag}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
"#,
        exe = systemd_arg(&exe.to_string_lossy()),
    ))
}

/// The same on a Mac: a LaunchDaemon.
pub fn guard_plist(exe: &Path, person: &str, server: bool) -> Result<String> {
    check_guard(exe, person)?;
    let exe = exe.to_string_lossy();
    let mut command = vec![&*exe, "guard", "--for", person];
    if server {
        command.push("--server");
    }
    Ok(plist(
        SYSTEM_LABEL,
        &command,
        "/var/log/context-machine.log",
    ))
}

/// Refuses anything that could end its line: a name with a line break in it would write directives of its own.
fn check_guard(exe: &Path, person: &str) -> Result<()> {
    if !is_user_name(person) {
        bail!("not a login name a service can carry: {person:?}");
    }
    if !exe.is_absolute() || has_control(&exe.to_string_lossy()) {
        bail!("the runner path must be absolute and have no control characters");
    }
    Ok(())
}

fn has_control(s: &str) -> bool {
    s.chars().any(char::is_control)
}

/// Writes the system service and starts it, or starts it again.
pub fn start_system(body: &str) -> Result<()> {
    let path = system_unit_path();
    write_file(&path, body)?;
    readable_by_all(&path)?;
    let at = path.to_string_lossy();
    if platform() == Some(Platform::Mac) {
        // Not loaded the first time.
        let _ = run("/bin/launchctl", &["bootout", &system_target()]);
        return run("/bin/launchctl", &["bootstrap", "system", &at]);
    }
    run("systemctl", &["daemon-reload"])?;
    run("systemctl", &["enable", UNIT])?;
    run("systemctl", &["restart", UNIT])
}

/// Stops the system service and removes it.
pub fn stop_system() -> Result<()> {
    let path = system_unit_path();
    if platform() == Some(Platform::Mac) {
        let _ = run("/bin/launchctl", &["bootout", &system_target()]);
    } else {
        let _ = run("systemctl", &["disable", "--now", UNIT]);
    }
    if path.exists() {
        fs::remove_file(&path).with_context(|| format!("remove {}", path.display()))?;
    }
    if platform() == Some(Platform::Linux) {
        let _ = run("systemctl", &["daemon-reload"]);
    }
    Ok(())
}

pub fn system_installed() -> bool {
    platform().is_some() && system_unit_path().exists()
}

/// Whether the service on this computer now says it is a server for bots. An error when its file can't be read.
pub fn system_is_server() -> Result<bool> {
    match std::fs::read_to_string(system_unit_path()) {
        Ok(body) => Ok(says_server(&body)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e).with_context(|| format!("read {}", system_unit_path().display())),
    }
}

/// Whose account the runs work in, by the service on this computer now.
pub fn system_person() -> Option<String> {
    says_person(&std::fs::read_to_string(system_unit_path()).ok()?)
}

fn says_person(body: &str) -> Option<String> {
    let mut lines = body.lines().map(str::trim);
    let name = match lines.clone().find(|l| l.starts_with("ExecStart=")) {
        Some(command) => command.split_once(" guard --for ")?.1.split(' ').next()?,
        None => {
            lines.find(|l| *l == "<string>--for</string>")?;
            lines
                .next()?
                .strip_prefix("<string>")?
                .strip_suffix("</string>")?
        }
    };
    is_user_name(name).then(|| name.to_string())
}

fn says_server(body: &str) -> bool {
    body.lines().map(str::trim).any(|l| {
        l == "<string>--server</string>"
            || (l.starts_with("ExecStart=") && l.ends_with(" --server"))
    })
}

fn system_target() -> String {
    format!("system/{SYSTEM_LABEL}")
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

pub fn unit_path(p: Platform, home: &Path) -> PathBuf {
    unit_path_with(p, home, None)
}

/// `xdg` is `XDG_CONFIG_HOME`. Only an absolute value is used, as the spec asks.
pub fn unit_path_with(p: Platform, home: &Path, xdg: Option<&Path>) -> PathBuf {
    match p {
        Platform::Mac => home
            .join("Library/LaunchAgents")
            .join(format!("{LABEL}.plist")),
        Platform::Linux => {
            let base = match xdg {
                Some(x) if x.is_absolute() => x.to_path_buf(),
                _ => home.join(".config"),
            };
            base.join("systemd/user").join(UNIT)
        }
    }
}

pub fn install(exe: &Path, home: &Path, state_dir: &Path) -> Result<String> {
    let p = platform().context("the background service is not supported on this platform")?;
    if !exe.is_absolute() || exe.to_string_lossy().chars().any(char::is_control) {
        bail!("the runner path must be absolute and have no control characters");
    }
    fs::create_dir_all(state_dir).with_context(|| format!("create {}", state_dir.display()))?;
    let path = unit_path(p, home);
    let body = match p {
        Platform::Mac => launchd_plist(exe, state_dir),
        Platform::Linux => systemd_unit(exe),
    };
    write_file(&path, &body)?;
    match p {
        Platform::Mac => {
            let domain = format!("gui/{}", uid());
            let target = mac_target();
            let plist = path.to_string_lossy().into_owned();
            // Ignore failure: the job may not be loaded yet.
            let _ = run("launchctl", &["bootout", target.as_str()]);
            run("launchctl", &["bootstrap", domain.as_str(), plist.as_str()])?;
            Ok(format!(
                "Installed {} and started the runner. It starts at login.",
                path.display()
            ))
        }
        Platform::Linux => {
            run("systemctl", &["--user", "daemon-reload"])?;
            run("systemctl", &["--user", "enable", "--now", UNIT])?;
            Ok(format!(
                "Installed {} and started the runner. It stops at logout unless lingering is on: run `loginctl enable-linger $USER`.",
                path.display()
            ))
        }
    }
}

pub fn uninstall(home: &Path) -> Result<String> {
    let p = platform().context("the background service is not supported on this platform")?;
    let path = unit_path(p, home);
    // Stop and disable first; both may fail if the service was never loaded.
    match p {
        Platform::Mac => {
            let _ = run("launchctl", &["bootout", mac_target().as_str()]);
        }
        Platform::Linux => {
            let _ = run("systemctl", &["--user", "disable", "--now", UNIT]);
        }
    }
    let existed = path.exists();
    if existed {
        fs::remove_file(&path).with_context(|| format!("remove {}", path.display()))?;
    }
    if existed && p == Platform::Linux {
        let _ = run("systemctl", &["--user", "daemon-reload"]);
    }
    Ok(if existed {
        format!("Stopped the runner and removed {}.", path.display())
    } else {
        "No background service was installed.".to_string()
    })
}

pub fn stop() -> Result<String> {
    let p = platform().context("the background service is not supported on this platform")?;
    if system_installed() {
        if uid() != 0 {
            bail!("stopping the system service needs an administrator. Run it with sudo.");
        }
        match p {
            Platform::Mac => run("/bin/launchctl", &["bootout", &system_target()])?,
            Platform::Linux => run("systemctl", &["stop", UNIT])?,
        }
        return Ok("Stopped the runner.".to_string());
    }
    match p {
        Platform::Mac => run("launchctl", &["bootout", mac_target().as_str()])?,
        Platform::Linux => run("systemctl", &["--user", "stop", UNIT])?,
    }
    Ok("Stopped the runner.".to_string())
}

/// After `context-machine update`: the background service, if it is running, moves onto the new binary.
pub fn restart_if_running() {
    if system_installed() {
        let target = system_target();
        let done = match platform() {
            Some(Platform::Mac) => run("/bin/launchctl", &["kickstart", "-k", &target]),
            _ => run("systemctl", &["try-restart", UNIT]),
        };
        if let Err(e) = done {
            println!("The service moves onto it when it next starts ({e:#}).");
        }
        return;
    }
    let done = match platform() {
        Some(Platform::Linux) => run("systemctl", &["--user", "try-restart", UNIT]).is_ok(),
        Some(Platform::Mac) => {
            run("launchctl", &["kickstart", "-k", mac_target().as_str()]).is_ok()
        }
        None => false,
    };
    if !done {
        println!("If the runner is running in a terminal, stop it and start it again.");
    }
}

pub fn is_installed(home: &Path) -> bool {
    platform().is_some_and(|p| unit_path(p, home).exists())
}

fn mac_target() -> String {
    format!("gui/{}/{LABEL}", uid())
}

fn write_file(path: &Path, body: &str) -> Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).with_context(|| format!("create {}", dir.display()))?;
    }
    fs::write(path, body).with_context(|| format!("write {}", path.display()))
}

/// Whatever this shell's umask is. The Context app reads the system service's file to know that it is here.
fn readable_by_all(path: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o644))
            .with_context(|| format!("set who can read {}", path.display()))?;
    }
    Ok(())
}

/// Runs a program with fixed arguments. No shell is involved.
fn run(program: &str, args: &[&str]) -> Result<()> {
    let out = Command::new(program)
        .args(args)
        .output()
        .with_context(|| format!("run {program}"))?;
    if out.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    bail!("{program} {} failed: {}", args.join(" "), err.trim())
}

#[cfg(unix)]
fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

#[cfg(not(unix))]
fn uid() -> u32 {
    0
}

#[cfg(test)]
mod tests;
