fn main() {
    // The static speech bridge uses Swift's system concurrency runtime.
    // Cargo link arguments must be set on the final executable or test.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_panel();
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    // Naming the commands is what puts them under the permission check. Without
    // this list Tauri lets any page in the window call them.
    let commands = tauri_build::AppManifest::new().commands(&[
        "bridge",
        "bridge_listen",
        "window_drag",
        "device_request",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("tauri.conf.json is read and the icons are there");
}

fn build_panel() {
    use std::{env, path::PathBuf, process::Command};
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let arch = if env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
        "arm64"
    } else {
        "x86_64"
    };
    let source = "src/MeetingPanel.swift";
    println!("cargo:rerun-if-changed={source}");
    let mut html = std::fs::read_to_string("src/meeting-panel.html").unwrap();
    println!("cargo:rerun-if-changed=src/meeting-panel.html");
    for (key, file) in [
        ("SANS_FONT", "public/InstrumentSans-latin.woff2"),
        ("SERIF_FONT", "public/Libron-Regular.woff2"),
        ("CONTEXT_MARK", "assets/favicon.png"),
    ] {
        let path = format!("../../mobile/{file}");
        println!("cargo:rerun-if-changed={path}");
        let encoded = Command::new("/usr/bin/base64")
            .args(["-i", &path])
            .output()
            .unwrap();
        assert!(encoded.status.success());
        html = html.replace(key, String::from_utf8(encoded.stdout).unwrap().trim());
    }
    let assets = out.join("PanelAssets.swift");
    std::fs::write(&assets, format!("let panelHTML = #\"\"\"\n{html}\n\"\"\"#")).unwrap();
    let compiled = Command::new("xcrun")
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
            source,
        ])
        .arg(assets)
        .arg("-o")
        .arg(out.join("libMeetingPanel.a"))
        .status()
        .unwrap();
    assert!(
        compiled.success(),
        "Failed to compile the Mac meeting panel"
    );
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=MeetingPanel");
    println!("cargo:rustc-link-lib=framework=AppKit");
    println!("cargo:rustc-link-lib=framework=WebKit");
    println!("cargo:rustc-link-lib=framework=CoreAudio");
}
