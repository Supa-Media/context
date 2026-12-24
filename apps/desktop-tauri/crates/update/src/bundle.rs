//! The app on disk: which one is running, whether a new one is really ours, and
//! putting it in place.
//!
//! Apple's own tools do the unpacking and the checking. Each is named by its
//! full path, so nothing in the person's PATH can stand in for it.

use std::ffi::{CString, OsStr};
use std::fs;
use std::io;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// `Context.app` for a program at `Context.app/Contents/MacOS/context-desktop`.
/// `None` when run from somewhere else, such as `cargo run`.
pub fn containing(program: &Path) -> Option<PathBuf> {
    let macos = program.parent()?;
    let contents = macos.parent()?;
    let app = contents.parent()?;
    (macos.file_name()? == "MacOS"
        && contents.file_name()? == "Contents"
        && app.extension()? == "app")
        .then(|| app.to_path_buf())
}

/// The rule macOS made from this app's own signature: its identifier, and that
/// Apple issued the certificate to our team. An update has to meet it.
///
/// An unsigned or ad-hoc build has no such rule, so it does not update.
pub fn own_requirement(app: &Path) -> Option<String> {
    let output = Command::new("/usr/bin/codesign")
        .args(["-d", "-r-"])
        .arg(app)
        .output()
        .ok()?;
    let text = String::from_utf8(output.stdout).ok()?;
    let rule = text
        .lines()
        .find_map(|line| line.trim_start_matches("# ").strip_prefix("designated => "))?;
    (output.status.success()
        && rule.contains("anchor apple generic")
        && rule.contains("subject.OU"))
    .then(|| rule.to_owned())
}

/// Unpack `zip` into `into`, which must not exist, and answer the app in it.
pub fn unpack(zip: &Path, into: &Path) -> io::Result<PathBuf> {
    fs::create_dir(into)?;
    run(Command::new("/usr/bin/ditto")
        .args(["-x", "-k"])
        .arg(zip)
        .arg(into))?;
    let mut apps = fs::read_dir(into)?
        .filter_map(Result::ok)
        .filter(|entry| entry.path().extension() == Some(OsStr::new("app")))
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()));
    match (apps.next(), apps.next()) {
        (Some(app), None) => Ok(app.path()),
        _ => Err(io::Error::other(
            "the download does not hold exactly one app",
        )),
    }
}

/// Refuse anything that does not meet `requirement` or is not `version`.
///
/// The version matters because every old release of ours is also validly signed:
/// without it, a feed that lies could move people back to one with a known hole.
pub fn verify(app: &Path, requirement: &str, version: &str) -> io::Result<()> {
    run(Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(format!("-R={requirement}"))
        .arg(app))?;
    let output = Command::new("/usr/bin/plutil")
        .args(["-extract", "CFBundleShortVersionString", "raw", "-o", "-"])
        .arg(app.join("Contents/Info.plist"))
        .output()?;
    if output.status.success() && String::from_utf8_lossy(&output.stdout).trim() == version {
        Ok(())
    } else {
        Err(io::Error::other(
            "the app is not the version the release said",
        ))
    }
}

/// Put `new` where `current` is. The two change places in one step, so there is
/// no moment with no app there, and a failure leaves the current one.
pub fn swap(new: &Path, current: &Path) -> io::Result<()> {
    let parent = current
        .parent()
        .ok_or_else(|| io::Error::other("the app has no folder"))?;
    let beside = parent.join(format!(".Context-update-{}.app", std::process::id()));
    let _ = fs::remove_dir_all(&beside);
    // A plain move, or a copy when the app is on another disk.
    if fs::rename(new, &beside).is_err() {
        if let Err(error) = run(Command::new("/usr/bin/ditto").arg(new).arg(&beside)) {
            let _ = fs::remove_dir_all(&beside);
            return Err(error);
        }
    }
    let result = exchange(&beside, current);
    // On success this is the old app; on failure, the new one.
    let _ = fs::remove_dir_all(&beside);
    result
}

fn exchange(a: &Path, b: &Path) -> io::Result<()> {
    let (from, to) = (
        CString::new(a.as_os_str().as_bytes())?,
        CString::new(b.as_os_str().as_bytes())?,
    );
    // SAFETY: both are NUL-terminated and live across the call.
    if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_SWAP) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

/// Open `app` once this process has gone. Opening it sooner would only bring
/// the running copy to the front.
pub fn reopen_after_exit(app: &Path) -> io::Result<()> {
    const WAIT_THEN_OPEN: &str = r#"i=0; while /bin/kill -0 "$1" 2>/dev/null && [ $i -lt 300 ]; do /bin/sleep 0.1; i=$((i+1)); done; exec /usr/bin/open "$2""#;
    Command::new("/bin/sh")
        .args(["-c", WAIT_THEN_OPEN, "sh", &std::process::id().to_string()])
        .arg(app)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        // Its own group, so quitting the app does not take it down too.
        .process_group(0)
        .spawn()
        .map(drop)
}

/// The kernel version, which the feed's floor is written in.
pub fn system_version() -> Option<semver::Version> {
    let output = Command::new("/usr/bin/uname").arg("-r").output().ok()?;
    semver::Version::parse(String::from_utf8(output.stdout).ok()?.trim()).ok()
}

fn run(command: &mut Command) -> io::Result<()> {
    let program = Path::new(command.get_program())
        .file_name()
        .map(|name| name.to_string_lossy().into_owned());
    // Its output names the signer, so it is not passed on.
    let status = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "{} refused it",
            program.unwrap_or_default()
        )))
    }
}
