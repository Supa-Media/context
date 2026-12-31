//! The half only a Mac can check: unpacking, Apple's signature tools, and
//! replacing an app that is there.
//!
//! Skipped unless `CONTEXT_TEST_IDENTITY` names a signing identity
//! (`packaging/test-identity.sh` makes one in CI).
#![cfg(target_os = "macos")]

use context_update::bundle;
use context_update::feed::{Arch, RELEASES};
use context_update::fetch::Curl;
use context_update::updater::{Config, Mac};
use context_update::{Found, Installer, Updater};
use semver::Version;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn identity() -> Option<String> {
    let name = std::env::var("CONTEXT_TEST_IDENTITY").ok();
    if name.is_none() {
        eprintln!("skipped: CONTEXT_TEST_IDENTITY is not set");
    }
    name
}

fn ok(command: &mut Command) {
    assert!(command.status().unwrap().success(), "{command:?}");
}

/// A small signed app. `/usr/bin/true` is its program, so it can be told apart
/// only by its version and its signature, which is the point.
fn app(folder: &Path, id: &str, version: &str, identity: &str) -> PathBuf {
    let app = folder.join("Context.app");
    fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
    fs::create_dir_all(app.join("Contents/Resources")).unwrap();
    fs::copy("/usr/bin/true", app.join("Contents/MacOS/Context")).unwrap();
    fs::write(app.join("Contents/Resources/note.txt"), version).unwrap();
    fs::write(
        app.join("Contents/Info.plist"),
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
            <key>CFBundleIdentifier</key><string>{id}</string>
            <key>CFBundleExecutable</key><string>Context</string>
            <key>CFBundlePackageType</key><string>APPL</string>
            <key>CFBundleShortVersionString</key><string>{version}</string></dict></plist>"#
        ),
    )
    .unwrap();
    ok(Command::new("/usr/bin/codesign")
        .args(["--force", "--sign", identity])
        .arg(&app));
    app
}

fn zip(app: &Path, into: &Path) -> PathBuf {
    let zip = into.join("update.zip");
    let _ = fs::remove_file(&zip);
    ok(Command::new("/usr/bin/ditto")
        .args(["-c", "-k", "--sequesterRsrc", "--keepParent"])
        .arg(app)
        .arg(&zip));
    zip
}

fn rule(app: &Path) -> String {
    let output = Command::new("/usr/bin/codesign")
        .args(["-d", "-r-"])
        .arg(app)
        .output()
        .unwrap();
    let text = String::from_utf8(output.stdout).unwrap();
    text.lines()
        .find_map(|line| line.trim_start_matches("# ").strip_prefix("designated => "))
        .unwrap()
        .to_owned()
}

fn version_of(app: &Path) -> String {
    fs::read_to_string(app.join("Contents/Resources/note.txt")).unwrap()
}

#[test]
fn only_our_own_newer_app_takes_the_place_of_this_one() {
    let Some(identity) = identity() else { return };
    let root = tempfile::tempdir().unwrap();
    let dir = |name: &str| {
        let dir = root.path().join(name);
        fs::create_dir_all(&dir).unwrap();
        dir
    };
    let current = app(&dir("installed"), "lc.context.desktop", "0.2.5", &identity);
    let mac = Mac::at(current.clone(), rule(&current));
    let wanted = Version::new(0, 2, 6);
    let try_app = |new: &Path, name: &str| mac.prepare(&zip(new, &dir(name)), &dir(name), &wanted);

    let unsigned_by_us = app(&dir("a"), "lc.context.desktop", "0.2.6", "-");
    assert!(
        try_app(&unsigned_by_us, "a-in").is_err(),
        "an ad-hoc signature"
    );

    let other_app = app(&dir("b"), "com.example.other", "0.2.6", &identity);
    assert!(
        try_app(&other_app, "b-in").is_err(),
        "our certificate on another app"
    );

    let replayed = app(&dir("c"), "lc.context.desktop", "0.2.4", &identity);
    assert!(
        try_app(&replayed, "c-in").is_err(),
        "an old release under a new number"
    );

    let tampered = app(&dir("d"), "lc.context.desktop", "0.2.6", &identity);
    fs::write(tampered.join("Contents/Resources/note.txt"), "changed").unwrap();
    assert!(try_app(&tampered, "d-in").is_err(), "changed after signing");

    assert_eq!(version_of(&current), "0.2.5");

    let good = app(&dir("e"), "lc.context.desktop", "0.2.6", &identity);
    let prepared = try_app(&good, "e-in").unwrap();
    // Changed between the download and the install.
    fs::write(prepared.join("Contents/Resources/note.txt"), "changed").unwrap();
    assert!(mac.replace(&prepared, &wanted).is_err());
    assert_eq!(version_of(&current), "0.2.5");

    let prepared = try_app(&good, "f-in").unwrap();
    mac.replace(&prepared, &wanted).unwrap();
    assert_eq!(version_of(&current), "0.2.6");
    bundle::verify(&current, &rule(&good), "0.2.6").unwrap();
    let left: Vec<_> = fs::read_dir(current.parent().unwrap())
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(left, ["Context.app"], "nothing is left beside it");
}

#[test]
fn a_build_apple_did_not_vouch_for_does_not_update() {
    let root = tempfile::tempdir().unwrap();
    let adhoc = app(root.path(), "lc.context.desktop", "0.2.5", "-");
    assert_eq!(bundle::own_requirement(&adhoc), None);
    if let Some(identity) = identity() {
        let other = tempfile::tempdir().unwrap();
        assert_eq!(
            bundle::own_requirement(&app(other.path(), "lc.context.desktop", "0.2.5", &identity)),
            None
        );
    }
    // And one it did: a real app shipped with macOS is anchored to Apple but to no team of ours.
    assert_eq!(
        bundle::own_requirement(Path::new("/System/Applications/Calculator.app")),
        None
    );
}

#[test]
fn finds_the_app_a_program_is_in() {
    let find = |path: &str| bundle::containing(Path::new(path));
    assert_eq!(
        find("/Applications/Context.app/Contents/MacOS/Context"),
        Some("/Applications/Context.app".into())
    );
    assert_eq!(find("/Users/a/target/debug/context-desktop"), None);
}

/// The way back, with nothing made up but the current version: the signed app,
/// told it is older than it is, replaces itself with the newest release on
/// GitHub. The newest release may use a different app shell from this one.
#[test]
fn the_signed_app_takes_the_current_release() {
    let Ok(installed) = std::env::var("CONTEXT_SIGNED_APP") else {
        eprintln!("skipped: CONTEXT_SIGNED_APP is not set");
        return;
    };
    let installed = PathBuf::from(installed);
    let rule = bundle::own_requirement(&installed).expect("signed by our team");
    let folder = tempfile::tempdir().unwrap();
    let config = Config {
        current: Version::new(0, 1, 0),
        system: bundle::system_version().unwrap(),
        arch: Arch::current(),
        releases: RELEASES.into(),
        folder: folder.path().join("update"),
    };
    let mac = Mac::at(installed.clone(), rule);
    let now = std::time::SystemTime::now();
    let updater = Updater::new(
        config,
        Box::new(Curl),
        Some(Box::new(mac)),
        Box::new(|| false),
        now,
    );
    let found = updater.check(now);
    let Found::Downloaded { version, .. } = found else {
        panic!("expected a downloaded release, got {found:?}");
    };
    assert!(updater.install().unwrap());
    let output = std::process::Command::new("/usr/bin/plutil")
        .args(["-extract", "CFBundleShortVersionString", "raw", "-o", "-"])
        .arg(installed.join("Contents/Info.plist"))
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "the installed app has no readable version"
    );
    assert_eq!(
        String::from_utf8_lossy(&output.stdout).trim(),
        version.to_string(),
        "the update did not replace the installed app with the release it downloaded"
    );
}
