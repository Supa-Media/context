//! Accounts on this computer: whose a process is, moving into one from root,
//! and what would let a person's account reach root's files anyway.

use anyhow::{bail, Context, Result};
use std::ffi::CString;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    pub name: String,
    pub uid: u32,
    pub gid: u32,
    pub home: PathBuf,
    pub shell: PathBuf,
}

/// What a root process looks programs up in. Never a folder a person can write.
pub const ROOT_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";

pub fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

/// The account of this name, or None.
pub fn named(name: &str) -> Result<Option<Account>> {
    if !crate::service::is_user_name(name) {
        bail!("not a login name: {name:?}");
    }
    let c = CString::new(name)?;
    let mut buf = vec![0 as libc::c_char; 16 * 1024];
    // SAFETY: every pointer outlives the call, and the strings read after it are in `buf`.
    unsafe {
        let mut pw: libc::passwd = std::mem::zeroed();
        let mut found: *mut libc::passwd = std::ptr::null_mut();
        let failed = libc::getpwnam_r(c.as_ptr(), &mut pw, buf.as_mut_ptr(), buf.len(), &mut found);
        if found.is_null() {
            if failed != 0 && failed != libc::ENOENT {
                bail!("could not look up the account {name}");
            }
            return Ok(None);
        }
        let text = |p: *const libc::c_char| {
            if p.is_null() {
                String::new()
            } else {
                std::ffi::CStr::from_ptr(p).to_string_lossy().into_owned()
            }
        };
        Ok(Some(Account {
            name: name.to_string(),
            uid: pw.pw_uid,
            gid: pw.pw_gid,
            home: PathBuf::from(text(pw.pw_dir)),
            shell: PathBuf::from(text(pw.pw_shell)),
        }))
    }
}

/// Leaves root for good: this process is `a` from here on, with `a`'s groups and none of root's.
///
/// `boxes` is true only for a server's worker, which starts no run outside a box: podman without root gives a box its
/// own accounts through `newuidmap`, a small root program that a process with no new rights can't use. An account with
/// a way to root is still refused (`reaches_root`), and nothing inside a box can gain rights.
pub fn become_account(a: &Account, boxes: bool) -> Result<()> {
    if a.uid == 0 {
        bail!("the runner never runs as root");
    }
    let name = CString::new(a.name.as_str())?;
    // Set here and not on the service: `sudo` won't even answer `reaches_root` in a process that has it.
    if !boxes {
        no_new_rights()?;
    }
    // SAFETY: plain calls with values from the account database; each result is checked, and so is the outcome.
    unsafe {
        if libc::initgroups(name.as_ptr(), a.gid as _) != 0
            || libc::setgid(a.gid) != 0
            || libc::setuid(a.uid) != 0
        {
            bail!(
                "could not become {}: {}",
                a.name,
                std::io::Error::last_os_error()
            );
        }
        if libc::getuid() != a.uid || libc::geteuid() != a.uid || libc::setuid(0) == 0 {
            bail!("still root after becoming {}", a.name);
        }
    }
    std::env::set_current_dir("/")?;
    Ok(())
}

/// Keeps another program of the same account out of this process: no debugger, no reading its memory, no core file.
pub fn seal_process() {
    // SAFETY: plain calls on this process only.
    unsafe {
        let none = libc::rlimit {
            rlim_cur: 0,
            rlim_max: 0,
        };
        libc::setrlimit(libc::RLIMIT_CORE, &none);
        #[cfg(target_os = "linux")]
        libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0);
        #[cfg(target_os = "macos")]
        libc::ptrace(libc::PT_DENY_ATTACH, 0, std::ptr::null_mut(), 0);
    }
}

/// Nothing this process starts can gain rights again, by sudo or any other program that runs as its owner.
fn no_new_rights() -> Result<()> {
    #[cfg(target_os = "linux")]
    // SAFETY: a plain call on this process only.
    if unsafe { libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) } != 0 {
        bail!("could not give up new rights");
    }
    Ok(())
}

/// Groups whose members can read any file, usually by asking a root service.
const LIKE_ROOT: &[&str] = &[
    "root",
    "docker",
    "lxd",
    "incus",
    "incus-admin",
    "libvirt",
    "disk",
];

/// Sockets of root services that do what they are told by whoever opens them.
const LIKE_ROOTS_SOCKETS: &[&str] = &[
    "/run/docker.sock",
    "/var/run/docker.sock",
    "/run/podman/podman.sock",
    "/run/containerd/containerd.sock",
    "/var/lib/lxd/unix.socket",
    "/var/lib/incus/unix.socket",
    "/var/snap/lxd/common/lxd/unix.socket",
];

const DOAS_RULES: &[&str] = &["/etc/doas.conf", "/usr/local/etc/doas.conf"];

/// Why programs in this account can reach root's files with no password, or None. Asked as root: a run may not use
/// `sudo` itself, though a program the account starts elsewhere could. A check that fails counts as a way: this must
/// never say "no" because it could not look.
pub fn reaches_root(a: &Account) -> Option<String> {
    if a.uid == 0 {
        return Some("it is root".into());
    }
    let Some(groups) = groups_of(a, "-Gn") else {
        return Some("its groups could not be read".into());
    };
    let groups: Vec<&str> = groups.split_whitespace().collect();
    // A Mac's Docker is a virtual machine that runs as the person.
    if !cfg!(target_os = "macos") {
        if let Some(g) = groups.iter().find(|g| LIKE_ROOT.contains(g)) {
            return Some(format!(
                "it is in the group {g}, whose members can read any file"
            ));
        }
        let open = LIKE_ROOTS_SOCKETS
            .iter()
            .find(|s| Path::new(s).exists() && opens(a, Path::new(s)));
        if let Some(socket) = open {
            return Some(format!(
                "it can open {socket}, and that service can read any file"
            ));
        }
    }
    for rules in DOAS_RULES {
        match std::fs::read_to_string(rules) {
            Ok(text) if doas_without_password(&text, a, &groups) => {
                return Some("it can use doas without a password".into())
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Some(format!("{rules} could not be read"))
            }
            _ => {}
        }
    }
    if !sudo_is_here() {
        return None;
    }
    let listing = asked("sudo", &["-n", "-l", "-U", &a.name]).unwrap_or_default();
    match sudo_says(&listing) {
        Sudo::Never | Sudo::WithPassword => None,
        Sudo::Free => Some("it can use sudo without a password".into()),
        Sudo::Unclear => Some("what sudo lets it do could not be read".into()),
    }
}

/// What `id` says this account's groups are. Only its answer when it succeeds: what it complains of is not a group.
fn groups_of(a: &Account, how: &str) -> Option<String> {
    let o = Command::new("id")
        .args([how, "--", &a.name])
        .env("PATH", ROOT_PATH)
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    let said = String::from_utf8(o.stdout).ok()?;
    (o.status.success() && !said.trim().is_empty()).then_some(said)
}

/// What a program of root's prints, both ways, or None when it can't be run.
fn asked(program: &str, args: &[&str]) -> Option<String> {
    let o = Command::new(program)
        .args(args)
        .env("PATH", ROOT_PATH)
        .env("LC_ALL", "C")
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    let mut said = String::from_utf8_lossy(&o.stdout).into_owned();
    said.push_str(&String::from_utf8_lossy(&o.stderr));
    Some(said)
}

fn sudo_is_here() -> bool {
    ROOT_PATH
        .split(':')
        .chain(["/usr/local/bin", "/opt/homebrew/bin", "/run/wrappers/bin"])
        .any(|d| Path::new(d).join("sudo").exists())
}

#[derive(Debug, PartialEq, Eq)]
enum Sudo {
    Never,
    WithPassword,
    Free,
    Unclear,
}

/// Reads `sudo -l -U name`. Anything but its two plain answers is unclear.
fn sudo_says(listing: &str) -> Sudo {
    if listing.contains("NOPASSWD:") || listing.contains("!authenticate") {
        Sudo::Free
    } else if listing.contains(" may run the following commands") {
        Sudo::WithPassword
    } else if listing.contains(" is not allowed to run sudo ") {
        Sudo::Never
    } else {
        Sudo::Unclear
    }
}

/// Whether a line of doas's rules lets the account through with no password: by its name, its number or a group.
fn doas_without_password(rules: &str, a: &Account, groups: &[&str]) -> bool {
    rules.lines().any(|line| {
        let words: Vec<&str> = line
            .split('#')
            .next()
            .unwrap_or("")
            .split_whitespace()
            .map(|w| w.trim_matches('"'))
            .collect();
        words.first() == Some(&"permit")
            && words.contains(&"nopass")
            && words.iter().any(|w| match w.strip_prefix(':') {
                Some(group) => groups.contains(&group),
                None => *w == a.name || *w == a.uid.to_string(),
            })
    })
}

/// Whether the account itself may write to this socket, asked as that account. True when it can't be asked.
#[cfg(not(target_os = "macos"))]
fn opens(a: &Account, socket: &Path) -> bool {
    use std::os::unix::process::CommandExt;
    let Some(gids) = groups_of(a, "-G") else {
        return true;
    };
    let gids: Vec<libc::gid_t> = gids
        .split_whitespace()
        .filter_map(|g| g.parse().ok())
        .collect();
    let (uid, gid) = (a.uid, a.gid);
    let mut test = Command::new("test");
    test.arg("-w").arg(socket).env("PATH", ROOT_PATH);
    // SAFETY: only system calls between fork and exec, on values made before it.
    unsafe {
        test.pre_exec(move || {
            if libc::setgroups(gids.len() as _, gids.as_ptr()) != 0
                || libc::setgid(gid) != 0
                || libc::setuid(uid) != 0
            {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    // `test` says 1 for no. Anything else is not an answer.
    test.status().map_or(true, |s| s.code() != Some(1))
}

#[cfg(target_os = "macos")]
fn opens(_: &Account, _: &Path) -> bool {
    true
}

/// Whether only root can change this file, or put another in its place.
pub fn only_root_writes(path: &Path) -> Result<()> {
    use std::os::unix::fs::MetadataExt;
    let real = std::fs::canonicalize(path).with_context(|| format!("find {}", path.display()))?;
    for p in real.ancestors() {
        let m = std::fs::metadata(p)?;
        if m.uid() != 0 || m.mode() & 0o022 != 0 {
            bail!(
                "{} can be changed by someone other than root, so the runner's program can't be kept there",
                p.display()
            );
        }
    }
    Ok(())
}

/// The system account the keeper runs as: made the first time, never one a person logs in to.
pub fn ensure_system(name: &str) -> Result<Account> {
    if named(name)?.is_none() {
        make_system(name).with_context(|| format!("make the system account {name}"))?;
    }
    let a = named(name)?.with_context(|| format!("the system account {name} was not made"))?;
    let people_from = if cfg!(target_os = "macos") { 500 } else { 1000 };
    if a.uid == 0 || a.uid >= people_from {
        bail!("{name} is already an account here, and not a system one");
    }
    Ok(a)
}

#[cfg(not(target_os = "macos"))]
fn make_system(name: &str) -> Result<()> {
    run(
        "useradd",
        &[
            "--system",
            "--user-group",
            "--no-create-home",
            "--home-dir",
            "/nonexistent",
            "--shell",
            "/usr/sbin/nologin",
            name,
        ],
    )
}

#[cfg(target_os = "macos")]
fn make_system(name: &str) -> Result<()> {
    let free = |kind: &str, field: &str| -> Result<Vec<u32>> {
        let out = Command::new("/usr/bin/dscl")
            .args([".", "-list", kind, field])
            .output()?;
        Ok(String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|l| l.split_whitespace().last()?.parse().ok())
            .collect())
    };
    let mut taken = free("/Users", "UniqueID")?;
    taken.extend(free("/Groups", "PrimaryGroupID")?);
    // Apple keeps 200 to 400 for services' own accounts, and gives its own from the bottom.
    let id = (300..400)
        .rev()
        .find(|n| !taken.contains(n))
        .context("no free system account number")?
        .to_string();
    let (user, group) = (format!("/Users/{name}"), format!("/Groups/{name}"));
    for (at, key, value) in [
        (&group, "PrimaryGroupID", id.as_str()),
        (&user, "UniqueID", id.as_str()),
        (&user, "PrimaryGroupID", id.as_str()),
        (&user, "UserShell", "/usr/bin/false"),
        (&user, "NFSHomeDirectory", "/var/empty"),
        (&user, "RealName", "Context machine runner"),
        (&user, "Password", "*"),
        (&user, "IsHidden", "1"),
    ] {
        run("/usr/bin/dscl", &[".", "-create", at, key, value])?;
    }
    // Names are cached; the new one is asked for at once.
    let _ = run("/usr/bin/dscacheutil", &["-flushcache"]);
    Ok(())
}

fn run(program: &str, args: &[&str]) -> Result<()> {
    let out = Command::new(program)
        .args(args)
        .env("PATH", ROOT_PATH)
        .output()
        .with_context(|| format!("run {program}"))?;
    if !out.status.success() {
        bail!(
            "{program} failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_are_read_and_an_unknown_or_odd_name_is_not_one() {
        let root = named("root").unwrap().unwrap();
        assert_eq!((root.uid, root.name.as_str()), (0, "root"));
        assert!(become_account(&root, false).is_err(), "never root");
        assert_eq!(named("nobody-of-that-name").unwrap(), None);
        assert!(named("a\nb").is_err() && named("-x").is_err());
    }

    // Threat: "something the runner starts becomes root".
    #[cfg(target_os = "linux")]
    #[test]
    fn a_process_that_gives_up_new_rights_has_none() {
        // The kernel keeps it for each thread, so this one alone gives them up.
        let said = std::thread::spawn(|| {
            let status = || std::fs::read_to_string("/proc/thread-self/status").unwrap();
            no_new_rights().unwrap();
            status().contains("NoNewPrivs:\t1")
        });
        assert!(said.join().unwrap());
    }

    // Threat: "a check that failed is read as a safe answer". Only sudo's own two plain answers are.
    #[test]
    fn sudo_with_no_password_is_noticed_and_silence_is_not_an_answer() {
        let may = "User dev may run the following commands on box:\n";
        assert_eq!(
            sudo_says(&format!("{may}    (ALL) NOPASSWD: ALL\n")),
            Sudo::Free
        );
        let defaults = "Matching Defaults entries for dev on box:\n    !authenticate\n";
        assert_eq!(
            sudo_says(&format!("{defaults}{may}    (ALL) ALL\n")),
            Sudo::Free
        );
        assert_eq!(
            sudo_says(&format!("{may}    (ALL : ALL) ALL\n")),
            Sudo::WithPassword
        );
        assert_eq!(
            sudo_says("User dev is not allowed to run sudo on box.\n"),
            Sudo::Never
        );
        for unclear in ["", "sudo: unable to open /etc/sudoers: Permission denied\n"] {
            assert_eq!(sudo_says(unclear), Sudo::Unclear);
        }
    }

    #[test]
    fn groups_that_could_not_be_read_are_a_way_to_root() {
        let gone = Account {
            name: "cm-no-such-account".into(),
            uid: 4_000_001,
            gid: 4_000_001,
            home: "/".into(),
            shell: "/bin/sh".into(),
        };
        // `id` fails with a message here, and the message must not be read as groups.
        assert_eq!(groups_of(&gone, "-Gn"), None);
        assert_eq!(groups_of(&gone, "-G"), None);
        let why = reaches_root(&gone).unwrap();
        assert!(why.contains("groups could not be read"), "{why}");
        assert!(opens(&gone, Path::new("/etc/passwd")));
        assert!(groups_of(&named("root").unwrap().unwrap(), "-Gn").is_some());
    }

    #[test]
    fn doas_with_no_password_is_noticed() {
        let dev = Account {
            name: "dev".into(),
            uid: 1000,
            gid: 1000,
            home: "/home/dev".into(),
            shell: "/bin/sh".into(),
        };
        let free = |rules: &str| doas_without_password(rules, &dev, &["dev", "wheel"]);
        assert!(free("permit nopass dev as root\n"));
        assert!(free("deny :wheel\npermit nopass keepenv :wheel\n"));
        assert!(free("permit nopass 1000 cmd id\n"));
        assert!(!free("permit persist :wheel\n# permit nopass dev\n"));
        assert!(!free("permit nopass sam\npermit nopass :other\n"));
        assert!(!free("deny nopass dev\n"));
    }

    // Threat: "a Docker socket anybody can open", with nobody in the group. Asked as the account, so it needs root.
    #[cfg(target_os = "linux")]
    #[test]
    fn as_root_a_socket_the_account_can_open_is_noticed() {
        use std::os::unix::fs::PermissionsExt;
        if uid() != 0 {
            return;
        }
        let nobody = named("nobody").unwrap().unwrap();
        let d = tempfile::tempdir().unwrap();
        std::fs::set_permissions(d.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        let socket = d.path().join("docker.sock");
        let _l = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        let mode =
            |m| std::fs::set_permissions(&socket, std::fs::Permissions::from_mode(m)).unwrap();
        mode(0o660);
        assert!(!opens(&nobody, &socket));
        mode(0o666);
        assert!(opens(&nobody, &socket));
    }

    // Threat: "a bot swaps the program root starts", at the file or by moving a folder above it.
    #[test]
    fn a_program_anyone_else_could_replace_is_refused() {
        assert!(only_root_writes(Path::new("/bin/sh")).is_ok());
        let d = tempfile::tempdir().unwrap();
        let exe = d.path().join("context-machine");
        std::fs::write(&exe, "x").unwrap();
        // Even as root: the temp folder above it is everyone's.
        assert!(only_root_writes(&exe).is_err());
    }
}
