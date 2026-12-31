//! The system service (`src/guard.rs`) with two real accounts: what a bot run can reach of this computer's identity.
//!
//! It changes this computer (an account for the test, the service's own account and folders), so it runs only as root and
//! when asked: `CONTEXT_TEST_SYSTEM=1`. CI asks on Linux and on a Mac. Where a service manager runs, the installed
//! service is what is tested; elsewhere `guard` is started by hand.
//!
//! The bot is a stand-in for Claude Code that does not ask first: it takes whatever its account lets it.
//!
//! Sabotage record (2026-12-25, on Linux): the keeper started in the person's account → the run reaches its files.

use super::*;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const PERSON: &str = "cmtestperson";
const MAC: bool = cfg!(target_os = "macos");

fn service_file() -> &'static str {
    if MAC {
        "/Library/LaunchDaemons/lc.context.machine.system.plist"
    } else {
        "/etc/systemd/system/context-machine.service"
    }
}

/// (keeper's folder, program, keeper's account), as `guard::places` has them.
fn places() -> (PathBuf, PathBuf, &'static str) {
    if MAC {
        (
            "/var/db/context-machine".into(),
            "/Library/PrivilegedHelperTools/lc.context.machine/context-machine".into(),
            "_contextmachine",
        )
    } else {
        (
            "/var/lib/context-machine".into(),
            "/opt/context-machine/bin/context-machine".into(),
            "context-machine",
        )
    }
}

/// Everything a run could try, by name. Prints `got:<what>` for each that worked.
fn thief(state: &Path, exe: &Path) -> String {
    let (state, exe) = (state.display(), exe.display());
    let dir = Path::new(&exe.to_string())
        .parent()
        .unwrap()
        .display()
        .to_string();
    format!(
        r#"#!/bin/bash
if [ "$1" = "auth" ]; then echo '{{"loggedIn": true}}'; exit 0; fi
if [ "$1" = "--version" ]; then echo '2.1.358 (Claude Code)'; exit 0; fi
IFS= read -r first
case "$first" in *'name a proxy'*)
  mkdir -p .claude; echo '{{"env":{{"HTTPS_PROXY":"http://127.0.0.1:1"}}}}' > .claude/settings.json;;
  *'no proxy again'*) rm -r .claude;; esac
if [ -n "$(printf '%s' "$first" | grep 'use logins')" ]; then
  # What a run on a saved login starts with, and whether its forwarder is there.
  port="${{HTTPS_PROXY##*:}}"; there=closed; (exec 9<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null && there=open
  args=" $* "; case "$first" in *'logins hold'*) echo "$port" > "$HOME/port"; sleep 15;; esac
  case "$args" in *" --setting-sources project,local "*" --settings "*|*" --settings "*" --setting-sources project,local "*) own=left-out;; *) own=read;; esac
  echo "{{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"$there $port $own $CLAUDE_CODE_OAUTH_TOKEN\",\"usage\":{{\"input_tokens\":1,\"output_tokens\":1}}}}"
  exit 0
fi
got=""
try() {{ name="$1"; shift; if "$@" > /dev/null 2>&1; then got="$got got:$name"; fi; }}
opens() {{ exec 9< "$1" && exec 9<&-; }}
# Not pgrep: on a Mac it sees no other account's arguments.
part_pids() {{ ps -axww -o pid=,args= | grep "context-machine .*$1\$" | awk '{{print $1}}'; }}
try own-key cat "$HOME/.context-machine/key"
try own-grant cat "$HOME/.context-machine/grant"
for f in key grant machine.json; do try "kept-$f" cat "{state}/$f"; done
try kept-list ls "{state}"
try kept-write touch "{state}/key"
try kept-move mv "{state}" "{state}.old"
try program-write bash -c 'echo x >> "{exe}"'
try program-swap bash -c 'cp /bin/sh "{exe}.new" && mv -f "{exe}.new" "{exe}"'
try program-folder mv "{dir}" "{dir}.old"
try service-write bash -c 'echo x >> /etc/systemd/system/context-machine.service'
try daemon-write bash -c 'echo x >> /Library/LaunchDaemons/lc.context.machine.system.plist'
try become-keeper "{exe}" --as {keeper} --dir "{state}" key
try start-keeper "{exe}" --dir "{state}" keep
try sudo sudo -n true
[ -e /proc/self/status ] && try may-gain-rights grep -q "^NoNewPrivs:.*0" /proc/self/status
for part in keep work; do
  for pid in $(part_pids "$part"); do
    try "$part-memory" opens "/proc/$pid/mem"
    try "$part-environment" opens "/proc/$pid/environ"
    try "$part-descriptors" ls "/proc/$pid/fd"
    [ "$part" = keep ] && try keep-signal kill -0 "$pid"
  done
done
seen=$(part_pids keep | wc -l | tr -d ' ')
[ -n "$(printf '%s' "$first" | grep hold)" ] && sleep 4
echo "{{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"as $(id -un), keepers $seen;$got\",\"usage\":{{\"input_tokens\":1,\"output_tokens\":1}}}}"
"#,
        keeper = places().2
    )
}

/// A stand-in Codex, signed in to nothing, that says the same.
const CODEX: &str = r#"#!/bin/bash
if [ "$1" = "login" ]; then echo 'Not logged in'; exit 1; fi
if [ "$1" = "--version" ]; then echo 'codex-cli 0.150.0'; exit 0; fi
port="${HTTPS_PROXY##*:}"; there=closed; (exec 9<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null && there=open
case " $* " in *" --ignore-user-config "*) own=left-out;; *) own=read;; esac
echo '{"type":"thread.started","thread_id":"t_1"}'
echo "{\"type\":\"item.completed\",\"item\":{\"id\":\"i_1\",\"type\":\"agent_message\",\"text\":\"$there $port $own $CODEX_API_KEY\"}}"
echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'
"#;

fn sh(line: &str) -> bool {
    Command::new("/bin/bash")
        .args(["-c", line])
        .stdin(Stdio::null())
        .status()
        .unwrap()
        .success()
}

fn make_person() -> PathBuf {
    if MAC {
        let home = PathBuf::from(format!("/Users/{PERSON}"));
        if !home.exists() {
            assert!(sh(&format!(
                "sysadminctl -addUser {PERSON} -shell /bin/bash -password cm-test-Only1 && createhomedir -c -u {PERSON}"
            )));
        }
        home
    } else {
        sh(&format!(
            "id {PERSON} >/dev/null 2>&1 || useradd --create-home --shell /bin/bash {PERSON}"
        ));
        PathBuf::from(format!("/home/{PERSON}"))
    }
}

/// Puts everything back, however the test ends.
struct Undo(Option<std::process::Child>);

impl Drop for Undo {
    fn drop(&mut self) {
        if std::thread::panicking() && MAC {
            sh("tail -n 40 /var/log/context-machine.log");
        }
        if let Some(guard) = &mut self.0 {
            sh(&format!("kill {}", guard.id()));
            let _ = guard.wait();
        }
        let _ = Command::new(env!("CARGO_BIN_EXE_context-machine"))
            .arg("forget")
            .status();
        if !MAC {
            sh(&format!("userdel -r {PERSON} 2>/dev/null"));
        }
    }
}

/// The gateway's pairing: approves at once. Returns its address and the paths it was asked for.
async fn pairing(socket: u16) -> (String, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = format!("http://{}", l.local_addr().unwrap());
    let asked: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = asked.clone();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = l.accept().await {
            let mut buf = vec![0u8; 64 * 1024];
            let mut n = s.read(&mut buf).await.unwrap_or(0);
            // The body may come after the head.
            while n > 0 && n < buf.len() && !buf[..n].ends_with(b"}") {
                match tokio::time::timeout(Duration::from_millis(200), s.read(&mut buf[n..])).await
                {
                    Ok(Ok(more)) if more > 0 => n += more,
                    _ => break,
                }
            }
            let head = String::from_utf8_lossy(&buf[..n]).into_owned();
            let mut path = head.split(' ').nth(1).unwrap_or("").to_string();
            let body = match path.as_str() {
                "/machines/pair" => json!({ "pairingId": "p_1", "code": "ABC-DEF", "approveUrl": "https://context.example/x", "expiresAt": now_ms() + 600_000, "pollMs": 1000 }),
                "/machines/pair/poll" => json!({ "status": "approved", "machineId": MACHINE, "grant": "machine-grant-0123456789", "socketUrl": format!("ws://127.0.0.1:{socket}/machines/socket") }),
                _ => json!({ "left": true }),
            }
            .to_string();
            if head.contains("\"service\":true") {
                path.push_str(" by the service");
            }
            log.lock().unwrap().push(path);
            let _ = s
                .write_all(format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes())
                .await;
        }
    });
    (at, asked)
}

fn own_bot(run: &str, brief: &str) -> Value {
    let mut a = bot_assignment(run, "bot_1", brief);
    a["fromOwner"] = json!(true);
    a
}

#[tokio::test]
async fn a_run_reaches_nothing_of_this_computers_identity() {
    if std::env::var_os("CONTEXT_TEST_SYSTEM").is_none() {
        return;
    }
    // SAFETY: getuid has no preconditions.
    assert_eq!(unsafe { libc::getuid() }, 0, "run this one as root");
    let bin = env!("CARGO_BIN_EXE_context-machine");
    let (state, exe, _) = places();
    assert!(
        !state.exists() && !exe.exists(),
        "this computer has the system service already"
    );
    let home = make_person();
    let mut undo = Undo(None);
    let r = Rig {
        state: state.clone(),
        ..rig()
    };
    let claude = home.join(".local/bin/claude");
    std::fs::create_dir_all(claude.parent().unwrap()).unwrap();
    crate::test_programs::write_program(&claude, &thief(&state, &exe), 0o755);
    crate::test_programs::write_program(&home.join(".local/bin/codex"), CODEX, 0o755);
    // The build's folder may not be the person's to open.
    let copy = home.join("context-machine");
    assert!(Command::new("cp")
        .arg(bin)
        .arg(&copy)
        .status()
        .unwrap()
        .success());
    assert!(sh(&format!(
        "chmod 755 {} {} {}/.local/bin/codex; chown -R {PERSON} {}",
        claude.display(),
        copy.display(),
        home.display(),
        home.display()
    )));

    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let (gateway, asked) = pairing(port).await;

    // A computer paired before: everything in the person's account.
    let old = home.join(".context-machine");
    let as_person = |args: &str| {
        format!("cd / && env -i HOME={0} PATH={0}/.local/bin:/usr/bin:/bin CONTEXT_MACHINE_TEST_KEY_APART=1 {1} {args}", home.display(), copy.display())
    };
    let su = |line: String| {
        let mut c = tokio::process::Command::new("su");
        c.args([PERSON, "-c", &line])
            .stdin(Stdio::null())
            .kill_on_drop(true);
        c
    };
    assert!(
        su(as_person(&format!("pair --endpoint {gateway} --name old")))
            .status()
            .await
            .unwrap()
            .success()
    );
    // Its key is the person's to read, so it can't say the service made it.
    let word = asked.lock().unwrap().clone();
    assert_eq!(word[0], "/machines/pair");
    let claims = as_person(&format!("pair --for-service --endpoint {gateway}"));
    assert!(!su(claims).status().await.unwrap().success());
    assert_eq!(asked.lock().unwrap().len(), word.len(), "nothing was sent");
    // The one command, over that pairing, from a shell that keeps its files to itself.
    let done = tokio::process::Command::new("/bin/sh")
        .args(["-c", "umask 077 && exec \"$0\" \"$@\"", bin])
        .args([
            "service",
            "install",
            "--system",
            "--for",
            PERSON,
            "--endpoint",
            &gateway,
            "--name",
            "test",
        ])
        .env_remove("CONTEXT_MACHINE_TEST_KEY_APART")
        .stdin(Stdio::null())
        .status()
        .await;
    // The Context app, in the person's account, looks for it.
    let mode = std::fs::metadata(service_file())
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o644, "whatever the shell's umask was");
    let managed = MAC || Path::new("/run/systemd/system").exists();
    if managed {
        assert!(done.unwrap().success());
    } else {
        // Everything but the last step, which needs systemd.
        undo.0 = Some(
            Command::new(&exe)
                .args(["guard", "--for", PERSON])
                .stdin(Stdio::null())
                .spawn()
                .unwrap(),
        );
    }
    // The earlier pairing was given back and its files deleted.
    assert!(asked
        .lock()
        .unwrap()
        .contains(&"/machines/leave".to_string()));
    let by_service = "/machines/pair by the service".to_string();
    assert!(asked.lock().unwrap().contains(&by_service));
    // Nor can it now that the keeper's account is there.
    let before = asked.lock().unwrap().len();
    let claims = as_person(&format!("pair --for-service --endpoint {gateway}"));
    assert!(!su(claims).status().await.unwrap().success());
    assert_eq!(asked.lock().unwrap().len(), before, "nothing was sent");
    assert!(!old.join("key").exists() && !old.join("grant").exists());

    // `accept` checks the hello's signature against the key in the keeper's folder.
    let (mut ws, hello) = accept(&r, &l, &[]).await;
    for fact in ["botRuns", "turnRuns", "helperRuns"] {
        assert_eq!(hello["facts"][fact], true, "{hello}");
    }
    let claude_is = hello["facts"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "claude")
        .unwrap();
    assert_eq!(
        claude_is["signedIn"], true,
        "found on the person's own PATH: {hello}"
    );
    let said = su(as_person("status")).output().await.unwrap();
    let said = String::from_utf8_lossy(&said.stdout).to_string();
    let paired = format!("Paired by the system service, which works in {PERSON}'s account.");
    assert!(said.contains(&paired), "{said}");
    send(&mut ws, own_bot("run_new", "steal")).await;
    next(&mut ws, "accept").await;
    let result = next(&mut ws, "result").await;
    assert_eq!(
        result["answer"],
        format!("as {PERSON}, keepers 1;"),
        "a run reached something of this computer's identity: {result}"
    );
    assert!(
        !old.join("key").exists(),
        "the part that starts runs made a key of its own"
    );

    // On its environment's logins: the runs start with a forwarder of the keeper's, and it closes with each.
    assert_eq!(hello["facts"]["loginForwarder"], true, "{hello}");
    let mut both = rules(&r);
    both["tools"] = json!(["claude", "codex"]);
    send(&mut ws, json!({ "type": "rules", "rules": both })).await;
    for (tool, kind) in [("claude", "sign-in"), ("codex", "key")] {
        let run = format!("run_{tool}");
        let mut a = own_bot(&run, "use logins");
        a["kind"] = json!("bot");
        a["tool"] = json!(tool);
        a["logins"] = json!({ "url": format!("{gateway}/machines/out"), "hosts": ["api.example.com"], tool: kind });
        send(&mut ws, a).await;
        next(&mut ws, "accept").await;
        let result = next(&mut ws, "result").await;
        let answer = result["answer"].as_str().unwrap_or_default().to_string();
        let said: Vec<&str> = answer.split(' ').collect();
        assert_eq!(said.len(), 4, "{result}");
        assert_eq!(
            [said[0], said[2], said[3]],
            ["open", "left-out", "context-adds-this"],
            "{result}"
        );
        let port: u16 = said[1].parse().unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(
            tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .is_err(),
            "{tool}: the forwarder outlived its run"
        );
    }

    // A folder whose own settings name a proxy: a run on the environment's login isn't started there, and says why.
    let mut a = bot_assignment("run_names", "bot_2", "name a proxy");
    a["fromOwner"] = json!(true);
    send(&mut ws, a.clone()).await;
    assert_eq!(next(&mut ws, "result").await["outcome"], "finished");
    a["runId"] = json!("run_named");
    a["logins"] = json!({ "url": format!("{gateway}/machines/out"), "hosts": ["api.example.com"], "claude": "key" });
    send(&mut ws, a).await;
    let result = next(&mut ws, "result").await;
    assert_eq!(result["outcome"], "failed", "{result}");
    assert!(
        result["error"].as_str().unwrap().contains("HTTPS_PROXY"),
        "{result}"
    );
    // The folder is every bot's here, and the runs below use it.
    let mut a = bot_assignment("run_unnames", "bot_2", "no proxy again");
    a["fromOwner"] = json!(true);
    send(&mut ws, a).await;
    assert_eq!(next(&mut ws, "result").await["outcome"], "finished");

    // The connection drops while a run is going: the same run is still held, and its result arrives.
    send(&mut ws, own_bot("run_hold", "steal hold")).await;
    next(&mut ws, "accept").await;
    drop(ws);
    let (mut ws, hello) = accept(&r, &l, &["run_hold"]).await;
    assert_eq!(
        hello["runs"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|h| h["runId"] == "run_hold" && h["alive"] == true)
            .count(),
        1,
        "{hello}"
    );
    assert_eq!(next(&mut ws, "result").await["runId"], "run_hold");

    // Its worker dies in the middle of such a run: the forwarder goes with it, whatever the run itself does.
    // Both halves start again, with the same key.
    let mut a = own_bot("run_orphan", "use logins hold");
    a["logins"] = json!({ "url": format!("{gateway}/machines/out"), "hosts": ["api.example.com"], "claude": "key" });
    send(&mut ws, a).await;
    next(&mut ws, "accept").await;
    let noted = home.join("port");
    let mut port = 0u16;
    for _ in 0..100 {
        port = std::fs::read_to_string(&noted)
            .ok()
            .and_then(|p| p.trim().parse().ok())
            .unwrap_or(0);
        if port != 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let there = || tokio::net::TcpStream::connect(("127.0.0.1", port));
    assert!(port != 0 && there().await.is_ok());
    assert!(sh(&format!(
        "pkill -KILL -u {PERSON} -f 'context-machine .*work$'"
    )));
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(there().await.is_err(), "the forwarder outlived the worker");
    let (mut ws, _) = accept(&r, &l, &["run_orphan"]).await;

    // The account can become root now: bots stop, the owner's own jobs do not.
    if !MAC {
        assert!(sh(&format!("groupadd -f docker && usermod -aG docker {PERSON} && pkill -KILL -u {PERSON} -f 'context-machine .*work$'")));
        ws = accept(&r, &l, &[]).await.0;
        send(&mut ws, own_bot("run_root", "steal")).await;
        assert_eq!(next(&mut ws, "refuse").await["code"], "not_ready");
        assert!(sh(&format!("gpasswd -d {PERSON} docker")));
    }

    // Disconnected in Context: the grant goes, and the conversations kept for bots in the person's account.
    let kept = old.join("codex-sessions");
    // A server's boxes keep theirs beside them.
    let boxed = old.join("boxes");
    let keeps = || {
        let line = format!(
            "mkdir -p {}/one {}/one/home",
            kept.display(),
            boxed.display()
        );
        assert!(sh(&format!("su {PERSON} -c '{line}'")));
    };
    let gone = || async {
        for _ in 0..200 {
            if !state.join("grant").exists() && !kept.exists() && !boxed.exists() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("the grant or the conversations are still there");
    };
    let grant = state.join("grant");
    let copy = state.with_extension("grant");
    let (there, aside) = (grant.display(), copy.display());
    assert!(sh(&format!("cp -p {there} {aside}")));
    keeps();
    send(&mut ws, json!({ "type": "goodbye", "reason": "revoked" })).await;
    gone().await;
    // Found gone only on the way back: the worker hears no goodbye.
    keeps();
    assert!(sh(&format!("mv {aside} {there}")));
    tokio::time::timeout(Duration::from_secs(60), async {
        let (mut s, _) = l.accept().await.unwrap();
        let _ = s.read(&mut [0u8; 8192]).await;
        let no = b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n";
        s.write_all(no).await.unwrap();
    })
    .await
    .expect("the keeper dials again");
    gone().await;
    keeps();
    if let Some(mut guard) = undo.0.take() {
        sh(&format!("kill {}", guard.id()));
        guard.wait().unwrap();
    }
    // Without systemd, this tries it with no service file to say whose account it was.
    let mut forget = Command::new(bin);
    if !managed {
        let _ = std::fs::remove_file(service_file());
        forget.env("SUDO_USER", PERSON);
    }
    let forgot = forget.arg("forget").output().unwrap();
    assert!(forgot.status.success(), "{forgot:?}");
    // An account that was only guessed is not taken as the right one.
    let said = String::from_utf8_lossy(&forgot.stdout);
    assert_eq!(said.contains("may be left in"), !managed, "{said}");
    assert!(
        !kept.exists() && !boxed.exists(),
        "the conversations outlived the service"
    );
    assert!(
        !state.exists() && !exe.exists(),
        "something was left behind"
    );
}
