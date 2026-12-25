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
pub fn become_account(a: &Account) -> Result<()> {
    if a.uid == 0 {
        bail!("the runner never runs as root");
    }
    let name = CString::new(a.name.as_str())?;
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

/// Why programs in this account can reach root's files with no password, or None. Asked as root: a service may not use
/// `sudo` itself, though a program the account starts elsewhere could.
pub fn reaches_root(a: &Account) -> Option<String> {
    if a.uid == 0 {
        return Some("it is root".into());
    }
    let said = |program: &str, args: &[&str]| {
        Command::new(program)
            .args(args)
            .env("PATH", ROOT_PATH)
            .env("LC_ALL", "C")
            .stdin(std::process::Stdio::null())
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    // A Mac's Docker is a virtual machine that runs as the person.
    if !cfg!(target_os = "macos") {
        let groups = said("id", &["-Gn", "--", &a.name]).unwrap_or_default();
        if let Some(g) = groups.split_whitespace().find(|g| LIKE_ROOT.contains(g)) {
            return Some(format!(
                "it is in the group {g}, whose members can read any file"
            ));
        }
    }
    let sudo = said("sudo", &["-n", "-l", "-U", &a.name]).unwrap_or_default();
    without_password(&sudo).then(|| "it can use sudo without a password".to_string())
}

/// Whether `sudo -l` lists anything the account may run with no password.
fn without_password(listing: &str) -> bool {
    listing.contains("NOPASSWD:") || listing.contains("!authenticate")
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
        assert!(become_account(&root).is_err(), "never root");
        assert_eq!(named("nobody-of-that-name").unwrap(), None);
        assert!(named("a\nb").is_err() && named("-x").is_err());
    }

    #[test]
    fn sudo_with_no_password_is_noticed() {
        assert!(without_password(
            "User dev may run the following commands on box:\n    (ALL) NOPASSWD: ALL\n"
        ));
        assert!(without_password(
            "Matching Defaults entries for dev on box:\n    !authenticate\n"
        ));
        assert!(!without_password(
            "User dev may run the following commands on box:\n    (ALL : ALL) ALL\n"
        ));
        assert!(!without_password(
            "User dev is not allowed to run sudo on box.\n"
        ));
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
