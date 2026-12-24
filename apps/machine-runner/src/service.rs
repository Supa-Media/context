//! Install the runner as a background service: per user by default (launchd or
//! systemd --user, starts at login), or with `--system` as a systemd system
//! unit that starts at boot with nobody logged in, for a server with no screen.
//! The system unit still runs the runner as the person who installed it
//! (`User=`), never as root on their behalf.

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
    let exe = xml_escape(&exe.to_string_lossy());
    let log = xml_escape(&log_dir.join(LOG_FILE).to_string_lossy());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{exe}</string>
    <string>run</string>
  </array>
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

pub const SYSTEM_UNIT_DIR: &str = "/etc/systemd/system";

pub fn system_unit_path() -> PathBuf {
    Path::new(SYSTEM_UNIT_DIR).join(UNIT)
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

fn has_control(s: &str) -> bool {
    s.chars().any(char::is_control)
}

/// The PATH a system unit carries, so `claude`, `codex` and what they start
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

/// The system unit for a server with no screen: starts at boot, as `user`,
/// with the runner's own folder named and a PATH that finds the coding tools.
/// Every value is refused if it could end its line: a path or a name with a
/// line break in it would otherwise write directives of its own (`User=root`).
pub fn system_unit(exe: &Path, user: &str, state_dir: &Path, path: &str) -> Result<String> {
    let exe_text = exe.to_string_lossy();
    let dir_text = state_dir.to_string_lossy();
    if !is_user_name(user) {
        bail!("not a login name a unit can carry: {user:?}");
    }
    if !exe.is_absolute() || has_control(&exe_text) {
        bail!("the runner path must be absolute and have no control characters");
    }
    if !state_dir.is_absolute() || has_control(&dir_text) {
        bail!("the runner's folder must be an absolute path with no control characters");
    }
    if path.is_empty() || has_control(path) {
        bail!("the PATH for the service must have no control characters");
    }
    Ok(format!(
        r#"[Unit]
Description=Context machine runner
Wants=network-online.target
After=network-online.target

[Service]
User={user}
WorkingDirectory=~
Environment={path_env}
ExecStart={exe} --dir {dir} run
Restart=always
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
"#,
        path_env = systemd_env("PATH", path),
        exe = systemd_arg(&exe_text),
        dir = systemd_arg(&dir_text),
    ))
}

/// `Environment="KEY=value"`: quoted, with `%` doubled (a specifier there).
fn systemd_env(key: &str, value: &str) -> String {
    let escaped = value
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%");
    format!("\"{key}={escaped}\"")
}

/// One word for a POSIX shell, for the command a person is asked to paste.
fn sh_quote(s: &str) -> String {
    let plain = !s.is_empty()
        && s.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-' | '+' | ':' | '@')
        });
    if plain {
        s.to_string()
    } else {
        format!("'{}'", s.replace('\'', "'\\''"))
    }
}

/// What a person who is not root pastes to put the staged unit in place.
pub fn sudo_install_command(staged: &Path) -> String {
    format!(
        "sudo install -m 0644 -o root -g root {} {} && sudo systemctl daemon-reload && sudo systemctl enable --now {UNIT}",
        sh_quote(&staged.to_string_lossy()),
        system_unit_path().display()
    )
}

pub fn sudo_uninstall_command() -> String {
    format!(
        "sudo systemctl disable --now {UNIT} && sudo rm -f {} && sudo systemctl daemon-reload",
        system_unit_path().display()
    )
}

/// Who a root shell is acting for, and what to do about it.
#[derive(Debug, PartialEq, Eq)]
pub enum Installer {
    /// Not root: stage the unit and print the one command that needs root.
    Stage,
    /// Root in its own right: write the unit, running as root.
    Root,
    /// Root through sudo: the runner's folder would be root's, not theirs.
    ViaSudo,
}

pub fn installer(uid: u32, sudo_user: Option<&str>) -> Installer {
    match (uid, sudo_user) {
        (0, Some(u)) if !u.is_empty() && u != "root" => Installer::ViaSudo,
        (0, _) => Installer::Root,
        _ => Installer::Stage,
    }
}

const MAC_SYSTEM: &str = "A system-wide service (a LaunchDaemon) is not supported on a Mac yet. \
`context-machine service install` without --system installs the per-user agent, which starts when you log in; \
for a Mac nobody sits at, turn on automatic login for that user.";

/// `service install --system`: a systemd system unit on Linux.
pub fn install_system(exe: &Path, home: &Path, state_dir: &Path) -> Result<String> {
    match platform() {
        Some(Platform::Linux) => {}
        Some(Platform::Mac) => bail!(MAC_SYSTEM),
        None => bail!("the background service is not supported on this platform"),
    }
    if unit_path(Platform::Linux, home).exists() {
        bail!("the per-user service is installed and would run a second runner: run `context-machine service uninstall` first");
    }
    let sudo_user = std::env::var("SUDO_USER").ok();
    let who = installer(uid(), sudo_user.as_deref());
    if who == Installer::ViaSudo {
        bail!("run this without sudo, as the user the runner should run as: it prints the one command that needs root");
    }
    let user = user_name().context("could not tell which user this is")?;
    let mut found: Vec<PathBuf> = vec![];
    for tool in ["claude", "codex"] {
        if let Some(dir) = crate::facts::which(tool).and_then(|p| p.parent().map(Path::to_path_buf))
        {
            found.push(dir);
        }
    }
    let tools = crate::install::tools_dir();
    let path = service_path(home, exe, tools.as_deref(), &found);
    let body = system_unit(exe, &user, state_dir, &path)?;
    let target = system_unit_path();
    if who == Installer::Root {
        write_file(&target, &body)?;
        run("systemctl", &["daemon-reload"])?;
        run("systemctl", &["enable", "--now", UNIT])?;
        return Ok(format!(
            "Installed {} and started the runner. It starts at boot, as root: some coding tools refuse full permission as root, so a user of its own is better.",
            target.display()
        ));
    }
    let staged = state_dir.join(UNIT);
    write_file(&staged, &body)?;
    Ok(format!(
        "Wrote the unit to {}. It runs the runner as {user} at boot, with nobody logged in.\nPutting it in place needs root. Run:\n\n  {}\n",
        staged.display(),
        sudo_install_command(&staged)
    ))
}

/// `service uninstall --system`.
pub fn uninstall_system() -> Result<String> {
    if platform() != Some(Platform::Linux) {
        bail!(MAC_SYSTEM);
    }
    let target = system_unit_path();
    if !target.exists() {
        return Ok("No system service was installed.".to_string());
    }
    if uid() != 0 {
        return Ok(format!(
            "Removing the system service needs root. Run:\n\n  {}\n",
            sudo_uninstall_command()
        ));
    }
    let _ = run("systemctl", &["disable", "--now", UNIT]);
    fs::remove_file(&target).with_context(|| format!("remove {}", target.display()))?;
    let _ = run("systemctl", &["daemon-reload"]);
    Ok(format!(
        "Stopped the runner and removed {}.",
        target.display()
    ))
}

pub fn system_installed() -> bool {
    platform() == Some(Platform::Linux) && system_unit_path().exists()
}

/// This user's login name, from `id -un`, else the environment.
fn user_name() -> Option<String> {
    Command::new("id")
        .arg("-un")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|n| !n.is_empty())
        .or_else(|| std::env::var("USER").ok().filter(|n| !n.is_empty()))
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
            bail!("the system service needs root to stop: sudo systemctl stop {UNIT}");
        }
        run("systemctl", &["stop", UNIT])?;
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
        if uid() != 0 || run("systemctl", &["try-restart", UNIT]).is_err() {
            println!(
                "The system service moves onto it when it restarts: sudo systemctl restart {UNIT}"
            );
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
mod tests {
    use super::*;

    #[test]
    fn plist_has_run_arguments_and_keep_alive() {
        let plist = launchd_plist(
            Path::new("/opt/context/context-machine"),
            Path::new("/home/u/.local/state/context"),
        );
        assert!(plist.contains("<string>lc.context.machine</string>"));
        assert!(plist
            .contains("<string>/opt/context/context-machine</string>\n    <string>run</string>"));
        assert!(plist.contains("<key>KeepAlive</key>\n  <true/>"));
        assert!(plist.contains("<key>RunAtLoad</key>\n  <true/>"));
        assert!(plist.contains("<string>Background</string>"));
        assert_eq!(
            plist
                .matches("<string>/home/u/.local/state/context/runner.log</string>")
                .count(),
            2
        );
    }

    #[test]
    fn plist_escapes_xml_in_paths() {
        let plist = launchd_plist(Path::new("/tmp/a&b<c>/x"), Path::new("/tmp/\"q\"'s"));
        assert!(plist.contains("<string>/tmp/a&amp;b&lt;c&gt;/x</string>"));
        assert!(plist.contains("/tmp/&quot;q&quot;&apos;s/runner.log"));
        assert!(!plist.contains("a&b<c>"));
    }

    #[test]
    fn systemd_unit_plain_path() {
        let unit = systemd_unit(Path::new("/opt/context/context-machine"));
        assert!(unit.contains("\nExecStart=/opt/context/context-machine run\n"));
        assert!(unit.contains("After=network-online.target"));
        assert!(unit.contains("Restart=always\nRestartSec=5\n"));
        assert!(unit.contains("NoNewPrivileges=true"));
        assert!(unit.contains("WantedBy=default.target"));
    }

    #[test]
    fn systemd_unit_quotes_spaces() {
        let unit = systemd_unit(Path::new("/home/u/My Apps/context-machine"));
        assert!(unit.contains("ExecStart=\"/home/u/My Apps/context-machine\" run\n"));
    }

    #[test]
    fn systemd_unit_escapes_specifiers_and_quotes() {
        let unit = systemd_unit(Path::new("/x/a%b\"c$d"));
        assert!(unit.contains("ExecStart=\"/x/a%%b\\\"c$$d\" run\n"));
    }

    const PATH: &str = "/home/sam/.local/bin:/usr/local/bin:/usr/bin:/bin";

    #[test]
    fn the_system_unit_runs_as_the_person_at_boot() {
        let unit = system_unit(
            Path::new("/home/sam/.context-machine/bin/context-machine"),
            "sam",
            Path::new("/home/sam/.context-machine"),
            PATH,
        )
        .unwrap();
        assert!(unit.contains("\nUser=sam\n"), "{unit}");
        assert!(unit.contains(
            "\nExecStart=/home/sam/.context-machine/bin/context-machine --dir /home/sam/.context-machine run\n"
        ), "{unit}");
        assert!(
            unit.contains(
                "\nEnvironment=\"PATH=/home/sam/.local/bin:/usr/local/bin:/usr/bin:/bin\"\n"
            ),
            "{unit}"
        );
        assert!(unit.contains("Restart=always\nRestartSec=5\n"));
        assert!(unit.contains("WantedBy=multi-user.target"));
        assert!(!unit.contains("default.target"));
        assert!(unit.contains("After=network-online.target"));
        assert!(unit.contains("NoNewPrivileges=true"));
        assert_eq!(unit.matches("User=").count(), 1);
    }

    #[test]
    fn the_system_unit_quotes_what_it_carries() {
        let unit = system_unit(
            Path::new("/srv/My Apps/context-machine"),
            "svc-bot.1",
            Path::new("/srv/state 100%"),
            "/opt/a\"b/bin:/opt/50%/bin",
        )
        .unwrap();
        assert!(
            unit.contains(
                "ExecStart=\"/srv/My Apps/context-machine\" --dir \"/srv/state 100%%\" run\n"
            ),
            "{unit}"
        );
        assert!(
            unit.contains("Environment=\"PATH=/opt/a\\\"b/bin:/opt/50%%/bin\"\n"),
            "{unit}"
        );
    }

    // Threat: "a name or a path with a line break writes its own directives
    // into a unit root installs", such as a second `User=root`.
    #[test]
    fn nothing_that_ends_a_line_gets_into_the_system_unit() {
        let exe = Path::new("/opt/context-machine");
        let dir = Path::new("/home/sam/.context-machine");
        for user in [
            "sam\nUser=root",
            "sam User=root",
            "",
            "-sam",
            "sam;reboot",
            "%i",
            "sam\r",
        ] {
            assert!(system_unit(exe, user, dir, PATH).is_err(), "{user:?}");
        }
        assert!(system_unit(Path::new("/opt/x\nUser=root"), "sam", dir, PATH).is_err());
        assert!(system_unit(Path::new("relative/context-machine"), "sam", dir, PATH).is_err());
        assert!(system_unit(
            exe,
            "sam",
            Path::new("/home/sam/x\nExecStartPre=/bin/sh"),
            PATH
        )
        .is_err());
        assert!(system_unit(exe, "sam", Path::new("state"), PATH).is_err());
        assert!(system_unit(exe, "sam", dir, "/bin\nUser=root").is_err());
        assert!(system_unit(exe, "sam", dir, "").is_err());
    }

    #[test]
    fn the_service_path_finds_the_tools_first_and_drops_what_it_cannot_carry() {
        let path = service_path(
            Path::new("/home/sam"),
            Path::new("/home/sam/.context-machine/bin/context-machine"),
            Some(Path::new("/home/sam/.local/share/context-machine/tools")),
            &[
                PathBuf::from("/home/sam/.nvm/versions/node/v22/bin"),
                PathBuf::from("/usr/bin"),
                PathBuf::from("relative/bin"),
                PathBuf::from("/odd:dir/bin"),
                PathBuf::from("/odd\ndir/bin"),
            ],
        );
        assert_eq!(
            path,
            "/home/sam/.nvm/versions/node/v22/bin:/usr/bin:/home/sam/.local/share/context-machine/tools/bin:/home/sam/.local/bin:/home/sam/.context-machine/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/sbin:/bin"
        );
    }

    #[test]
    fn someone_who_is_not_root_is_handed_the_exact_command() {
        assert_eq!(
            sudo_install_command(Path::new("/home/sam/.context-machine/context-machine.service")),
            "sudo install -m 0644 -o root -g root /home/sam/.context-machine/context-machine.service /etc/systemd/system/context-machine.service && sudo systemctl daemon-reload && sudo systemctl enable --now context-machine.service"
        );
        // A path with a space or a quote stays one word.
        assert!(
            sudo_install_command(Path::new("/home/a b/it's/context-machine.service"))
                .contains(" '/home/a b/it'\\''s/context-machine.service' /etc/systemd/system/")
        );
        assert_eq!(
            sudo_uninstall_command(),
            "sudo systemctl disable --now context-machine.service && sudo rm -f /etc/systemd/system/context-machine.service && sudo systemctl daemon-reload"
        );
    }

    #[test]
    fn root_through_sudo_is_sent_back_to_run_it_as_themselves() {
        assert_eq!(installer(1000, None), Installer::Stage);
        assert_eq!(installer(1000, Some("sam")), Installer::Stage);
        assert_eq!(installer(0, Some("sam")), Installer::ViaSudo);
        assert_eq!(installer(0, None), Installer::Root);
        assert_eq!(installer(0, Some("root")), Installer::Root);
        assert_eq!(installer(0, Some("")), Installer::Root);
    }

    #[test]
    fn unit_paths_per_platform() {
        let home = Path::new("/home/u");
        assert_eq!(
            unit_path(Platform::Mac, home),
            PathBuf::from("/home/u/Library/LaunchAgents/lc.context.machine.plist")
        );
        assert_eq!(
            unit_path(Platform::Linux, home),
            PathBuf::from("/home/u/.config/systemd/user/context-machine.service")
        );
    }

    #[test]
    fn xdg_config_home_only_when_absolute() {
        let home = Path::new("/home/u");
        assert_eq!(
            unit_path_with(Platform::Linux, home, Some(Path::new("/srv/cfg"))),
            PathBuf::from("/srv/cfg/systemd/user/context-machine.service")
        );
        assert_eq!(
            unit_path_with(Platform::Linux, home, Some(Path::new("relative/cfg"))),
            PathBuf::from("/home/u/.config/systemd/user/context-machine.service")
        );
        assert_eq!(
            unit_path_with(Platform::Linux, home, None),
            PathBuf::from("/home/u/.config/systemd/user/context-machine.service")
        );
        // The launchd path ignores XDG.
        assert_eq!(
            unit_path_with(Platform::Mac, home, Some(Path::new("/srv/cfg"))),
            unit_path(Platform::Mac, home)
        );
    }

    #[test]
    fn is_installed_follows_the_unit_file() {
        let Some(p) = platform() else { return };
        let dir = tempfile::tempdir().unwrap();
        assert!(!is_installed(dir.path()));
        let path = unit_path(p, dir.path());
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "x").unwrap();
        assert!(is_installed(dir.path()));
    }
}
