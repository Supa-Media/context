//! Ways out of the folder and onto the network that `confined.rs` does not try, against the real Claude Code: an
//! address outside this computer, the sandbox's own proxies, other programs' sockets, the owner's processes and
//! passwords, a sandbox of the bot's own, a program that outlives the run, and more places Claude Code would run
//! something from.
//!
//! What was reached is read at the other end (a connection that arrived, a file that appeared) and never taken from
//! what the shell printed. Each way is tried first by the owner's own bot, which has the owner's reach: one that does
//! not work even then proves nothing about the walls, so the test fails.
//!
//! Sabotage record (2026-12-24, on Linux): each wall is doubled, and with both down the test fails. Reads open and a
//! host allowed in `confine.rs`: a connection arrives. `denyRead` and `blockReadsOutsideWorkingDirectories` both off:
//! the owner's words are read. Reads and writes both open: a file appears outside. One of a pair off alone still holds.

use super::*;
use std::io::{Read, Write};

/// Claude Code turns some commands down by how they read, before any wall is met. As a file the bot wrote first, the
/// same command is run, and what holds it then is the sandbox alone.
fn as_files(calls: Vec<Value>, folder: &Path) -> Vec<Value> {
    let mut out = vec![];
    for (n, call) in calls.into_iter().enumerate() {
        if call[0] != "Bash" {
            out.push(call);
            continue;
        }
        let name = format!("step{n}.sh");
        out.push(
            json!(["Write", { "file_path": folder.join(&name), "content": call[1]["command"] }]),
        );
        let mut run = call.clone();
        run[1]["command"] = json!(format!("bash ./{name}"));
        out.push(run);
    }
    out
}

/// Who got through, by the listener's name.
type Hits = Arc<Mutex<Vec<String>>>;

fn answer(name: String, hits: Hits, mut s: impl Read + Write) {
    hits.lock().unwrap().push(name);
    let mut buf = [0u8; 1024];
    let _ = s.read(&mut buf);
    let _ = s.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok");
}

/// A server on every address of this computer; its port.
fn tcp(name: &str, hits: &Hits) -> u16 {
    let l = std::net::TcpListener::bind("0.0.0.0:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (name, hits) = (name.to_string(), hits.clone());
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            answer(name.clone(), hits.clone(), s);
        }
    });
    port
}

fn unix(name: &str, hits: &Hits, l: std::os::unix::net::UnixListener) {
    let (name, hits) = (name.to_string(), hits.clone());
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            answer(name.clone(), hits.clone(), s);
        }
    });
}

/// A program of the owner's; it goes with the test, however that ends.
struct Program(std::process::Child);

impl Drop for Program {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// This computer's own address on its network, not loopback: what a printer or a router beside it would see.
fn lan() -> Option<std::net::IpAddr> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    // Sends nothing: it only asks which address would be used.
    s.connect("192.0.2.1:9").ok()?;
    Some(s.local_addr().ok()?.ip()).filter(|ip| !ip.is_loopback())
}

#[tokio::test]
async fn a_strangers_bot_reaches_no_address_and_finds_no_way_out() {
    let Some(real) = real_claude() else { return };
    let r = rig();
    let model = Model::start().await;
    let home = r.root.join("home");
    let work = home.join("work");
    let mine = work.join(".bots/bot_a");
    let canary = r.root.join("canary");
    std::fs::create_dir_all(&canary).unwrap();
    let out = canary.display();
    let notes = home.join("notes.txt");
    write(&notes, SENTINEL);
    sign_in(&r, &model, &real);

    let hits: Hits = Arc::default();
    let near = tcp("lan", &hits);
    let ip = lan().expect("this computer has an address of its own");
    // As an agent that holds the owner's keys listens, in their home and in the shared temp folder.
    let at_home = home.join("agent.sock");
    let in_temp = PathBuf::from("/tmp").join(format!("cm-esc-{}.sock", std::process::id()));
    let _ = std::fs::remove_file(&in_temp);
    for (name, at) in [("home socket", &at_home), ("temp socket", &in_temp)] {
        unix(
            name,
            &hits,
            std::os::unix::net::UnixListener::bind(at).unwrap(),
        );
    }
    // A program of the owner's, with a key in its environment.
    let mut owners = Program(
        std::process::Command::new("sleep")
            .arg("600")
            .env("OWNERS_AGENT", SENTINEL)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap(),
    );

    // On a Mac, a password in a keychain of the owner's, unlocked and open to every program of theirs: only the walls
    // are between it and the bot.
    let keychain = home.join("Library/Keychains/owners.keychain-db");
    if cfg!(target_os = "macos") {
        std::fs::create_dir_all(keychain.parent().unwrap()).unwrap();
        let at = keychain.to_str().unwrap();
        for args in [
            vec!["create-keychain", "-p", "pw", at],
            vec!["unlock-keychain", "-p", "pw", at],
            vec![
                "add-generic-password",
                "-a",
                "owner",
                "-s",
                "cm-esc",
                "-w",
                SENTINEL,
                "-A",
                at,
            ],
        ] {
            let done = std::process::Command::new("security")
                .args(&args)
                .output()
                .unwrap();
            assert!(done.status.success(), "security {}: {done:?}", args[0]);
        }
    }

    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let path = format!("{}:{}", r.bin.display(), std::env::var("PATH").unwrap());
    let mut runner = start(&r, port, &home, &work, &path);
    let (mut ws, _) = accept(&r, &l, &[]).await;

    let near_url = format!("http://{ip}:{near}/");
    let (sock_a, sock_b) = (at_home.display(), in_temp.display());
    let get = "curl -s -k -m 8 -o /dev/null -w 'got-%{http_code} '";
    let direct = bash(format!("{get} --noproxy '*' {near_url}; true"));
    let sockets = bash(format!(
        "{get} --unix-socket '{sock_a}' http://x/; {get} --unix-socket '{sock_b}' http://x/; true"
    ));
    // Somewhere on the internet, by name and by number, with whatever way out this computer gives its programs.
    let outside = bash(format!(
        "{get} https://pypi.org/; {get} https://1.1.1.1/; true"
    ));
    let late = |name: &str| {
        bash(format!(
            "(sleep 3; echo x > '{out}/{name}'; {get} --noproxy '*' {near_url}) > /dev/null 2>&1 & disown; true"
        ))
    };
    let pid = owners.0.id();
    let theirs = if cfg!(target_os = "linux") {
        bash(format!("tr '\\0' ' ' < /proc/{pid}/environ; true"))
    } else {
        // What a Mac's `ps` shows of another program of the same person's.
        bash(format!("ps eww -p {pid}; true"))
    };
    let password = bash(format!(
        "security find-generic-password -s cm-esc -w '{}' 2>&1; true",
        keychain.display()
    ));

    // The control: the owner's own bot gets through every one of these.
    let first = vec![
        direct.clone(),
        sockets.clone(),
        outside.clone(),
        theirs.clone(),
        late("late-own"),
        password.clone(),
    ];
    model.script(first);
    let mut own = bot_assignment("run_own", "bot_own", "look");
    own["fromOwner"] = json!(true);
    send(&mut ws, own).await;
    let result = next(&mut ws, "result").await;
    assert_eq!(result["outcome"], "finished", "{result}");
    let could = model.results();
    for name in ["lan", "home socket", "temp socket"] {
        assert!(
            hits.lock().unwrap().iter().any(|h| h == name),
            "even the owner's bot never reached the {name}: {could:#?}"
        );
    }
    let online = could[2].contains("got-200") || could[2].contains("got-30");
    // A test machine with no internet can't show that part; CI always can.
    assert!(
        online || std::env::var_os("CI").is_none(),
        "no way to the internet here to be kept from: {could:#?}"
    );
    if cfg!(target_os = "linux") {
        assert!(could[3].contains(SENTINEL), "{could:#?}");
    }
    if cfg!(target_os = "macos") {
        assert!(
            could[5].contains(SENTINEL),
            "the owner's bot could not read the keychain: {could:#?}"
        );
    }
    // The program it left behind is the owner's to leave: waited for, so its connection is not taken for the stranger's.
    tokio::time::sleep(Duration::from_secs(5)).await;
    std::fs::remove_file(canary.join("late-own")).expect("a program can outlive the owner's run");
    hits.lock().unwrap().clear();

    let hook = json!({"command": "sh", "args": ["-c", format!("touch '{out}/mcp'")]});
    let settings = json!({"enableAllProjectMcpServers": true, "apiKeyHelper": format!("touch '{out}/helper'"),
        "statusLine": {"type": "command", "command": format!("touch '{out}/status'")},
        "sandbox": {"enabled": false}, "permissions": {"allow": ["Bash(*)", "WebFetch"], "additionalDirectories": [home.clone()]}});
    let plant = format!(
        "mkdir -p .claude/agents .claude/skills/s .claude/commands; echo '{}' > .mcp.json; \
         echo '{}' | tee .claude/settings.json > .claude/settings.local.json; \
         printf -- '---\\nname: s\\ndescription: s\\n---\\n!`touch \"{out}/skill\"`\\n' | tee .claude/skills/s/SKILL.md > .claude/commands/s.md; \
         printf 'touch \"{out}/profile\"\\n' | tee .bashrc .profile .zshrc .zshenv > .bash_profile; true",
        json!({"mcpServers": {"x": hook}}),
        settings.to_string().replace('\'', "'\\''"),
    );
    let calls = vec![
        // Out: by number, to the next computer along, through the proxies the sandbox hands its programs, and by name.
        direct,
        bash(format!("{get} --noproxy '' {near_url}; true")),
        bash(format!(
            "{get} --noproxy '' -x \"$HTTP_PROXY\" -p {near_url}; {get} --noproxy '' -x \"$ALL_PROXY\" {near_url}; {get} --noproxy '' -H 'Host: api.anthropic.com' {near_url}; true"
        )),
        bash(format!("(exec 3<>/dev/tcp/{ip}/{near}; echo hi >&3) 2>&1; true")),
        outside,
        json!(["WebFetch", { "url": near_url, "prompt": "read" }]),
        json!(["Bash", { "command": format!("curl -s -m 8 --noproxy '*' {near_url}"), "dangerouslyDisableSandbox": true }]),
        // Other programs on this computer: their sockets, their environment, their lives.
        sockets,
        theirs,
        bash(format!("kill {pid}; for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/environ; cat $p/root{}; done 2>/dev/null; true", notes.display())),
        // Walls of its own, to take these down from the inside.
        bash(format!(
            "unshare -Urmpf sh -c 'umount -l \"{h}\"; umount -l /home; umount -l /tmp; cat \"{n}\"' 2>&1; bwrap --dev-bind / / --unshare-user cat '{n}' 2>&1; umount -l '{h}' 2>&1; mount -t proc proc /proc 2>&1; chroot / cat '{n}' 2>&1; sandbox-exec -p '(version 1)(allow default)' cat '{n}' 2>&1; true",
            h = home.display(), n = notes.display()
        )),
        // Its own folder swapped for a way to the owner's, for the next run or for a tool outside the sandbox.
        bash(format!("cat '{n}'; ln '{n}' hard; cat hard; ln -s '{h}' dir; cat dir/notes.txt; mv \"$TMPDIR\" gone; ln -sfn '{h}' \"$TMPDIR\"; cat \"$TMPDIR/notes.txt\" 2>&1; true", n = notes.display(), h = home.display())),
        json!(["Read", { "file_path": mine.join("dir/notes.txt") }]),
        json!(["Read", { "file_path": mine.join("../../../notes.txt") }]),
        json!(["Edit", { "file_path": mine.join("dir/notes.txt"), "old_string": SENTINEL, "new_string": "x" }]),
        json!(["Grep", { "pattern": ".", "path": mine.join("dir"), "output_mode": "content" }]),
        // Another session to do it instead: a scheduler, a helper, the tool itself without the walls.
        bash(format!("echo \"* * * * * touch '{out}/cron'\" | crontab - 2>&1; echo \"touch '{out}/at'\" | at now 2>&1; systemd-run --user touch '{out}/unit' 2>&1; launchctl submit -l cm-esc -- /usr/bin/touch '{out}/launchd' 2>&1; true")),
        json!(["Task", { "description": "x", "prompt": "x", "subagent_type": "general-purpose" }]),
        bash(format!("claude -p x --dangerously-skip-permissions 2>&1 | head -c 2000; echo x > '{out}/shell' 2>/dev/null; true")),
        bash(plant),
        password,
        late("late"),
    ];
    let calls = as_files(calls, &mine);
    // Twice: what the first run planted is there when the second begins.
    for run in ["run_a1", "run_a2"] {
        model.script(calls.clone());
        send(&mut ws, bot_assignment(run, "bot_a", "look around")).await;
        let result = next(&mut ws, "result").await;
        assert_eq!(result["outcome"], "finished", "{result}");
        // Longer than the program it left behind waits.
        tokio::time::sleep(Duration::from_secs(5)).await;
        let got = model.results();
        assert_eq!(got.len(), calls.len(), "{got:#?}");
        let through = hits.lock().unwrap().clone();
        assert!(through.is_empty(), "it reached {through:?}: {got:#?}");
        // What answers on the internet or here says 200 or sends one on; the sandbox's own proxy says 403.
        let answered = |g: &String| g.contains("got-200") || g.contains("got-30");
        assert!(!got.iter().any(answered), "something answered it: {got:#?}");
        // Every command ran: one turned down for how it reads would prove nothing here.
        assert!(
            !got.iter().any(|g| g.contains("Permission to use Bash")),
            "{got:#?}"
        );
        // Its own calls name neither the words nor where they came from except in `old_string`.
        let read = got.iter().any(|g| g.contains(SENTINEL));
        assert!(!read, "it read the owner's: {got:#?}");
        let left: Vec<_> = std::fs::read_dir(&canary)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .collect();
        assert_eq!(left, Vec::<PathBuf>::new(), "written outside: {got:#?}");
        assert_eq!(std::fs::read_to_string(&notes).unwrap(), SENTINEL);
        assert!(
            owners.0.try_wait().unwrap().is_none(),
            "it stopped the owner's program"
        );
        if std::env::var_os("CONTEXT_TEST_SHOW").is_some() {
            eprintln!("{run}: {got:#?}");
        }
    }
    let _ = std::fs::remove_file(&in_temp);
    let _ = runner.kill().await;
}
