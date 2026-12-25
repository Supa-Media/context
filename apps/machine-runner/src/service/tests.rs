use super::*;

#[test]
fn plist_has_run_arguments_and_keep_alive() {
    let plist = launchd_plist(
        Path::new("/opt/context/context-machine"),
        Path::new("/home/u/.local/state/context"),
    );
    assert!(plist.contains("<string>lc.context.machine</string>"));
    assert!(
        plist.contains("<string>/opt/context/context-machine</string>\n    <string>run</string>")
    );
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

const EXE: &str = "/opt/context-machine/bin/context-machine";

#[test]
fn the_system_service_starts_the_guard_at_boot() {
    let unit = guard_unit(Path::new(EXE), "sam", false).unwrap();
    assert!(
        unit.contains("\nExecStart=/opt/context-machine/bin/context-machine guard --for sam\n"),
        "{unit}"
    );
    assert!(unit.contains("Restart=always\nRestartSec=5\n"));
    assert!(unit.contains("WantedBy=multi-user.target"));
    assert!(!unit.contains("default.target"));
    assert!(unit.contains("After=network-online.target"));
    // With it, sudo answers nothing, and bots are off. The two halves set it on themselves (`become_account`).
    assert!(!unit.contains("NoNewPrivileges"));
    let plist = guard_plist(Path::new(EXE), "sam", false).unwrap();
    assert!(plist.contains("<string>lc.context.machine.system</string>"));
    assert!(
        plist.contains(&format!(
            "    <string>{EXE}</string>\n    <string>guard</string>\n    <string>--for</string>\n    <string>sam</string>\n  </array>"
        )),
        "{plist}"
    );
}

// Threat: "a name or a path with a line break writes its own directives
// into a unit root installs", such as an `ExecStartPre=` of its own.
#[test]
fn nothing_that_ends_a_line_gets_into_the_system_service() {
    for user in [
        "sam\nUser=root",
        "sam User=root",
        "",
        "-sam",
        "sam;reboot",
        "%i",
        "sam\r",
    ] {
        assert!(guard_unit(Path::new(EXE), user, false).is_err(), "{user:?}");
        assert!(
            guard_plist(Path::new(EXE), user, false).is_err(),
            "{user:?}"
        );
    }
    for exe in ["/opt/x\nExecStartPre=/bin/sh", "relative/context-machine"] {
        assert!(guard_unit(Path::new(exe), "sam", false).is_err());
        assert!(guard_plist(Path::new(exe), "sam", false).is_err());
    }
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

// Threat: "a server's runs reach its own network": only root's service file says a computer is one.
#[test]
fn a_server_is_said_in_the_service_file() {
    let exe = Path::new("/opt/context-machine/bin/context-machine");
    let said = |server| {
        (
            guard_unit(exe, "sam", server).unwrap(),
            guard_plist(exe, "sam", server).unwrap(),
        )
    };
    let (unit, plist) = said(true);
    assert!(unit.contains("guard --for sam --server\n"), "{unit}");
    assert!(plist.contains("<string>--server</string>"), "{plist}");
    assert!(
        says_server(&unit) && says_server(&plist),
        "an install over it keeps it"
    );
    let (unit, plist) = said(false);
    assert!(!unit.contains("--server") && !plist.contains("--server"));
    assert!(!says_server(&unit) && !says_server(&plist));
}

// Whose kept conversations go when the service is removed.
#[test]
fn the_service_file_says_whose_account_the_runs_work_in() {
    let exe = Path::new("/opt/context-machine/bin/context-machine");
    for server in [true, false] {
        for body in [
            guard_unit(exe, "sam", server).unwrap(),
            guard_plist(exe, "sam", server).unwrap(),
        ] {
            assert_eq!(says_person(&body).as_deref(), Some("sam"), "{body}");
        }
    }
    let odd = "ExecStart=/opt/x guard --for ../sam";
    for none in ["", "ExecStart=/opt/x run", odd] {
        assert_eq!(says_person(none), None, "{none}");
    }
}
