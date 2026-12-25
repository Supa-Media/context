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
        unit.contains("\nEnvironment=\"PATH=/home/sam/.local/bin:/usr/local/bin:/usr/bin:/bin\"\n"),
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
