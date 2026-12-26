//! A service's file can outlive the service: an install or uninstall that stopped half way leaves it.
#![cfg(unix)]

use context_machine_host::service_runs;
use std::process::Command;

fn file_for(person: &str) -> tempfile::NamedTempFile {
    let file = tempfile::NamedTempFile::new().unwrap();
    let body = format!("[Service]\nExecStart=/x/context-machine guard --for {person}\n");
    std::fs::write(file.path(), body).unwrap();
    file
}

fn me() -> String {
    let id = Command::new("/usr/bin/id").arg("-un").output().unwrap();
    String::from_utf8(id.stdout).unwrap().trim().to_owned()
}

#[test]
fn a_file_left_behind_with_nothing_loaded_does_not_count() {
    let mine = file_for(&me());
    assert!(!service_runs(mine.path(), || false));
    assert!(service_runs(mine.path(), || true));
}

#[test]
fn a_loaded_service_for_somebody_else_does_not_count() {
    let theirs = file_for("somebody-else");
    assert!(!service_runs(theirs.path(), || true));
}
