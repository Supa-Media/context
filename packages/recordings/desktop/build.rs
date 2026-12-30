use std::{env, path::PathBuf, process::Command};

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").unwrap() != "macos" {
        return;
    }
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    let src = "../ios/MeetingSpeech.swift";
    println!("cargo:rerun-if-changed=Voice.swift");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let arch = if env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
        "arm64"
    } else {
        "x86_64"
    };
    println!("cargo:rerun-if-changed={src}");
    println!("cargo:rerun-if-changed=../ios/DraftSpeech.swift");
    let ok = Command::new("xcrun")
        .args([
            "--sdk",
            "macosx",
            "swiftc",
            "-parse-as-library",
            "-O",
            "-emit-library",
            "-static",
            "-target",
            &format!("{arch}-apple-macosx12.0"),
            src,
            "Voice.swift",
            "../ios/DraftSpeech.swift",
            "-module-cache-path",
        ])
        .arg(out.join("cache"))
        .arg("-o")
        .arg(out.join("libMeetingSpeech.a"))
        .status()
        .unwrap();
    assert!(
        ok.success(),
        "Failed to compile the on-device speech engine"
    );
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=MeetingSpeech");
    let compiler = Command::new("xcrun")
        .args(["--find", "swiftc"])
        .output()
        .unwrap();
    let path = PathBuf::from(String::from_utf8(compiler.stdout).unwrap().trim());
    let runtime = path.parent().unwrap().join("../lib/swift/macosx");
    println!("cargo:rustc-link-search=native={}", runtime.display());
    println!("cargo:rustc-link-search=native=/usr/lib/swift");
    for name in ["Speech", "AVFoundation", "Foundation", "AppKit"] {
        println!("cargo:rustc-link-lib=framework={name}");
    }
}
