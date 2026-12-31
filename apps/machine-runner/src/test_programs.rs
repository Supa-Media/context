//! Stand-in programs that tests write and then start.
//!
//! A file written and started straight away can meet "Text file busy" (os error 26): another test starting a program
//! at that moment forks and briefly holds the still-open file for writing, and Linux then refuses to start it
//! (SUPA-367). A child process writes the program here, so this test process never holds it open for writing and no
//! other test's fork can inherit it.

use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

/// Writes `what` to `to` and makes it runnable with `mode`, from a child process.
pub(crate) fn write_program(to: &Path, what: &str, mode: u32) {
    let mut child = std::process::Command::new("/bin/sh")
        .args(["-c", "cat > \"$1\"", "sh"])
        .arg(to)
        .stdin(std::process::Stdio::piped())
        .spawn()
        .expect("start /bin/sh to write the stand-in");
    child
        .stdin
        .take()
        .expect("the stand-in's write pipe")
        .write_all(what.as_bytes())
        .expect("write the stand-in");
    assert!(child.wait().expect("wait for the stand-in").success());
    std::fs::set_permissions(to, std::fs::Permissions::from_mode(mode)).unwrap();
}
