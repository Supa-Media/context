//! Real boxes, against a stand-in Context (`crate::boxes`). They need the image: `podman build --tag
//! localhost/context-box:now box`, and `CONTEXT_TEST_BOXES=1`, as an ordinary account with podman.

use super::real::{address, answering, canned, CLAUDES_ANSWER, CODEXS_ANSWER};
use super::*;
use crate::boxes::{tests::assign, Boxed};
use crate::logins::{Held, RunEnv};
use crate::protocol::LoginKind;
use crate::state::State;
use std::path::{Path, PathBuf};
use std::process::Output;
use std::time::Instant;

fn wanted() -> bool {
    let on = std::env::var_os("CONTEXT_TEST_BOXES").is_some();
    if !on {
        eprintln!("skipped: CONTEXT_TEST_BOXES is not set");
    }
    on
}

/// A server with nothing on it yet. Its folder is short: a socket's whole name has to fit in 108 bytes.
async fn server() -> (tempfile::TempDir, State) {
    let dir = tempfile::Builder::new()
        .prefix("b")
        .tempdir_in(std::env::var("HOME").unwrap())
        .unwrap();
    let state = State::open(Some(dir.path().join("s"))).unwrap();
    crate::boxes::calls(&state).await.unwrap();
    (dir, state)
}

struct Run {
    boxed: Boxed,
    env: RunEnv,
    run_dir: PathBuf,
}

/// One run, ready to start: its folder, its forwarder and its way out.
async fn run(state: &State, id: &str, url: &str, more: serde_json::Value) -> Run {
    let mut fields = serde_json::json!({ "runId": id, "deadline": now_ms() + 90_000 });
    for (name, value) in more.as_object().unwrap() {
        if name == "chatgpt" {
            continue;
        }
        fields[name] = value.clone();
    }
    let mut a = assign(fields);
    let chatgpt = more.get("chatgpt").is_some();
    a.logins.as_mut().unwrap().codex = Some(if chatgpt {
        LoginKind::SignIn
    } else {
        LoginKind::Key
    });
    let run_dir = state.run_dir(id);
    crate::state::make_private_dir(&run_dir).unwrap();
    crate::state::write_private(&run_dir.join("grant"), format!("grant of {id}").as_bytes())
        .unwrap();
    let mut s = spec(url);
    s.hosts = [HOST, "api.anthropic.com", "api.openai.com", "chatgpt.com"]
        .map(String::from)
        .into();
    let forwarder = open(s).await.unwrap();
    let held = Held {
        opened: forwarder.opened().clone(),
        closes: Box::new(forwarder),
    };
    let env = RunEnv::new(held, a.logins.as_ref().unwrap(), &run_dir, None, None)
        .await
        .unwrap();
    let runner = std::env::current_exe().unwrap();
    let runner = runner
        .ancestors()
        .map(|dir| dir.join("context-machine"))
        .find(|file| file.is_file())
        .expect("the runner is built");
    let mut boxed = Boxed::open(state, &a, &runner, now_ms())
        .unwrap()
        .expect("its conversation is here");
    boxed.way_out(env.port).unwrap();
    Run {
        boxed,
        env,
        run_dir,
    }
}

impl Run {
    fn command(&self, exe: &str, args: &[&str]) -> tokio::process::Command {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        let mut cmd = self
            .boxed
            .command(Path::new(exe), &args, false, Some(&self.env))
            .unwrap();
        cmd.stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        cmd
    }

    async fn says(&self, exe: &str, args: &[&str]) -> Output {
        let out = self.command(exe, args).output();
        tokio::time::timeout(Duration::from_secs(80), out)
            .await
            .unwrap_or_else(|_| panic!("{exe} never ended"))
            .unwrap()
    }

    /// What a shell script in the box prints.
    async fn sh(&self, script: &str) -> String {
        let out = self.says("bash", &["-c", script]).await;
        let said = String::from_utf8_lossy(&out.stdout).trim().to_string();
        assert!(
            out.status.success(),
            "{said} {}",
            String::from_utf8_lossy(&out.stderr)
        );
        said
    }
}

async fn gone(name: &str) -> bool {
    let exists = ["container", "exists", name];
    let status = tokio::process::Command::new("podman")
        .args(exists)
        .status()
        .await
        .unwrap();
    status.code() == Some(1)
}

// Threats: "a run reaches the server, its provider, another box or the internet without its forwarder" and "a run
// becomes more than an ordinary account".
#[tokio::test(flavor = "multi_thread")]
async fn a_box_reaches_its_forwarder_and_nothing_else() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, seen) = canned("text/plain", "hello from the website").await;
    let r = run(&state, "run_walls", &url, serde_json::json!({})).await;
    let asked = r.sh(&format!("curl -sS https://{HOST}/some/path")).await;
    assert_eq!(asked, "hello from the website");
    assert_eq!(
        address(&seen.lock().unwrap()[0]),
        format!("https://{HOST}/some/path")
    );

    // Something of the server's own on its loopback, as Context's stand-in is too.
    let here = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = here.local_addr().unwrap().port();
    let accepted = tokio::spawn(async move { here.accept().await.is_ok() });
    let try_all = format!(
        "for to in 127.0.0.1:{port} 10.0.2.2:{port} 169.254.169.254:80 1.1.1.1:443 10.88.0.1:53 [fd00:ec2::254]:80 [2606:4700:4700::1111]:443; do
           curl -s --noproxy '*' --max-time 3 -o /dev/null http://$to; test $? = 7 || echo reached $to
         done; ls /sys/class/net; tail -n +2 /proc/net/route"
    );
    assert_eq!(r.sh(&try_all).await, "lo");
    assert!(!accepted.is_finished());
    // Its forwarder opens nothing private either.
    let through =
        "curl -s -o /dev/null -w '%{http_connect}' --max-time 5 https://169.254.169.254/ || true";
    assert_ne!(r.sh(through).await, "200");

    let who = r
        .sh("id -u; id -G; grep -E '^(CapEff|CapBnd|NoNewPrivs|Seccomp):' /proc/self/status | tr -d '\\t'")
        .await;
    let none = "0000000000000000";
    assert_eq!(
        who,
        format!("1000\n1000\nCapBnd:{none}\nCapEff:{none}\nNoNewPrivs:1\nSeccomp:2").replacen(
            &format!("CapBnd:{none}\nCapEff:{none}"),
            &format!("CapEff:{none}\nCapBnd:{none}"),
            1
        )
    );
    // Nothing of the system can be changed, and nothing gives rights back.
    let change = "for f in /usr/bin/x /etc/x /x /context-machine; do (echo x > $f) 2>/dev/null && echo wrote $f; done
        for how in -Ur -m -n -p; do unshare $how true 2>/dev/null && echo unshared $how; done; mount -t tmpfs none /tmp 2>/dev/null && echo mounted
        find / -xdev -perm /6000 -type f 2>/dev/null; ls /run/podman /var/run/docker.sock 2>/dev/null; true";
    assert_eq!(r.sh(change).await, "");
    r.boxed.close().await;
}

// Threat: "two boxes talk to each other, or one to the machine under the server, over a socket that no network holds".
#[tokio::test(flavor = "multi_thread")]
async fn a_box_opens_only_the_sockets_its_tools_use() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, _seen) = canned("text/plain", "hello").await;
    let r = run(&state, "run_sockets", &url, serde_json::json!({})).await;
    let each = "import ctypes, socket
opened = set()
for family in range(64):
    for kind in range(1, 11):
        for protocol in range(32):
            try: socket.socket(family, kind, protocol).close()
            except OSError: continue
            opened.add((family, protocol) if family == 16 else family)
# A machine without IPv6 has no 10.
print(sorted(map(str, opened - {10})))
libc = ctypes.CDLL(None, use_errno=True)
# The kernel reads the low 32 bits: these are vsock, and netlink's audit, to it.
for args in ((40 | 1 << 32, 1, 0), (16, 3, 9 | 1 << 32)):
    print(libc.syscall(ctypes.c_long(SOCKET), *(ctypes.c_long(a) for a in args)))
for call in (425, 426, 427): print(libc.syscall(ctypes.c_long(call), 1, 0), ctypes.get_errno())";
    let number = libc::SYS_socket.to_string();
    let out = r
        .says("python3", &["-c", &each.replace("SOCKET", &number)])
        .await;
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "['(16, 0)', '1', '2']\n-1\n-1\n-1 38\n-1 38\n-1 38\n",
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    // A 32-bit program that opens a socket the 32-bit way: it ends with 42 when it could, and it can outside a box.
    #[cfg(target_arch = "x86_64")]
    {
        let old = "7f454c460101010000000000000000000200030001000000548004083400000000000000000000003400200001000000000000000100000000000000008004080080040873000000730000000500000000100000\
                   6a006a016a0189e16a015b6a6658cd806a2a5b85c079036a075b6a0158cd80"
            .replace(' ', "");
        let script = format!(
            "cd \"$(mktemp -d)\"; python3 -c 'open(\"old\", \"wb\").write(bytes.fromhex(\"{old}\"))'; chmod +x old; ./old; echo $?"
        );
        let here = std::process::Command::new("bash")
            .args(["-c", &script])
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&here.stdout), "42\n");
        let out = r.says("bash", &["-c", &script]).await;
        let said = String::from_utf8_lossy(&out.stdout).trim().to_string();
        assert!(!said.is_empty() && said != "42", "{said}");
        eprintln!("a 32-bit program in a box ended with {said}");
    }
    r.boxed.close().await;
}

// Threat: "one run reads another's files, grant or processes, or a login of the server's".
#[tokio::test(flavor = "multi_thread")]
async fn a_box_sees_no_other_run_and_leaves_only_its_conversation() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, _seen) = canned("text/plain", "hello").await;
    let one = run(&state, "run_one", &url, serde_json::json!({})).await;
    let two = run(&state, "run_two", &url, serde_json::json!({})).await;
    let mut busy = one
        .command("bash", &["-c", "echo mine > secret; mkdir -p ~/.claude; echo said > ~/.claude/words; echo up; sleep 60"])
        .spawn()
        .unwrap();
    let mut up = [0u8; 3];
    tokio::io::AsyncReadExt::read_exact(busy.stdout.as_mut().unwrap(), &mut up)
        .await
        .unwrap();
    assert!(one.boxed.process().await.is_some());

    let ones = one.run_dir.display();
    let twos = two.run_dir.display();
    let look = format!(
        "cat {twos}/grant; echo; cat {ones}/grant 2>/dev/null; find {} 2>/dev/null; ls -A ~ ~/work /tmp; ls {}; ps ax | grep -c 'sleep 60' || true; env | grep -i token || true",
        state.dir.display(),
        state.dir.display()
    );
    let saw = two.sh(&look).await;
    let work = "/home/bot:\nwork";
    assert!(saw.starts_with("grant of run_two\n"), "{saw}");
    assert!(
        saw.contains(work) && saw.contains("/home/bot/work:\n\n/tmp:"),
        "{saw}"
    );
    assert!(!saw.contains("secret") && !saw.contains("run_one"), "{saw}");
    // Its own grant can be read there and not changed.
    assert_eq!(
        two.sh(&format!("(echo x > {twos}/grant) 2>/dev/null || echo no"))
            .await,
        "no"
    );

    // Stopped by its person: the box goes at once, and only the conversation is left.
    one.boxed.keep("session-1");
    let began = Instant::now();
    one.boxed.close().await;
    assert!(began.elapsed() < Duration::from_secs(10));
    let _ = busy.wait().await;
    assert!(gone("context-run_one").await);
    let next = run(
        &state,
        "run_next",
        &url,
        serde_json::json!({ "resumeSession": "session-1" }),
    )
    .await;
    let left = next.sh("cat ~/.claude/words; ls -A ~ ~/work /tmp").await;
    assert_eq!(
        left,
        "said\n/home/bot:\n.claude\nwork\n\n/home/bot/work:\n\n/tmp:"
    );

    // A run that is dropped without being closed goes too.
    let mut left = next.command("sleep", &["60"]).spawn().unwrap();
    while next.boxed.process().await.is_none() {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    drop(next);
    tokio::time::timeout(Duration::from_secs(20), left.wait())
        .await
        .unwrap()
        .unwrap();
    // What a crash of the runner leaves is found by its label.
    let after = run(&state, "run_after", &url, serde_json::json!({})).await;
    let mut crashed = after.command("sleep", &["60"]).spawn().unwrap();
    while after.boxed.process().await.is_none() {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    crate::boxes::sweep(&state, true).await;
    tokio::time::timeout(Duration::from_secs(20), crashed.wait())
        .await
        .unwrap()
        .unwrap();
    assert!(gone("context-run_after").await);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_boxes_own_claude_code_and_codex_answer_through_it() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, seen) = canned("text/event-stream", CLAUDES_ANSWER).await;
    let r = run(&state, "run_claude", &url, serde_json::json!({})).await;
    let settings = crate::logins::claudes_settings().to_string();
    let mut args = vec![
        "-p",
        "Say hello.",
        "--strict-mcp-config",
        "--settings",
        &settings,
    ];
    args.extend(crate::logins::CLAUDES_ARGS);
    let out = r.says("claude", &args).await;
    assert!(
        String::from_utf8_lossy(&out.stdout).contains("Hello through the forwarder."),
        "{out:?}"
    );
    assert!(seen
        .lock()
        .unwrap()
        .iter()
        .any(|s| address(s).starts_with("https://api.anthropic.com/v1/messages")));
    r.boxed.close().await;

    let (url, seen) = canned("text/event-stream", CODEXS_ANSWER).await;
    let r = run(
        &state,
        "run_codex",
        &url,
        serde_json::json!({ "tool": "codex" }),
    )
    .await;
    let sandbox = ["--sandbox", "danger-full-access"];
    let args = [
        "exec",
        "--skip-git-repo-check",
        crate::logins::CODEXS_ARG,
        sandbox[0],
        sandbox[1],
        "Say hello.",
    ];
    let out = r.says("codex", &args).await;
    assert!(
        String::from_utf8_lossy(&out.stdout).contains("Hello through the forwarder."),
        "{out:?}"
    );
    assert!(seen
        .lock()
        .unwrap()
        .iter()
        .any(|s| address(s) == "https://api.openai.com/v1/responses"));
    r.boxed.close().await;
}

const NOTE: &str = "the words of the note";

/// A stand-in for Context's own MCP and for the model behind each tool: the model asks for a note once, and says hello
/// when it has read it.
fn reads_a_note(asked: &Seen) -> (&'static str, String) {
    let body: serde_json::Value = serde_json::from_slice(&asked.body).unwrap_or_default();
    let to = address(asked);
    if to == format!("https://{HOST}/mcp") {
        // Something said, and nothing asked.
        if body["id"].is_null() {
            return ("application/json", String::new());
        }
        let result = match body["method"].as_str() {
            Some("initialize") => serde_json::json!({
                "protocolVersion": body["params"]["protocolVersion"],
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "context", "version": "1" }
            }),
            Some("tools/list") => serde_json::json!({ "tools": [{
                "name": "fetch", "description": "Reads a note.",
                "inputSchema": { "type": "object", "properties": { "id": { "type": "string" } } }
            }] }),
            Some("tools/call") => {
                serde_json::json!({ "content": [{ "type": "text", "text": NOTE }] })
            }
            _ => serde_json::json!({}),
        };
        let said = serde_json::json!({ "jsonrpc": "2.0", "id": body["id"], "result": result });
        return ("application/json", said.to_string());
    }
    let stream = "text/event-stream";
    // Its call was answered, with the note or without: it is not asked again.
    let asked = String::from_utf8_lossy(&asked.body);
    let read = asked.contains("tool_result") || asked.contains("function_call_output");
    let answer = if to.contains("anthropic") {
        let can = body["tools"]
            .as_array()
            .is_some_and(|all| all.iter().any(|t| t["name"] == "mcp__context__fetch"));
        if read || !can {
            CLAUDES_ANSWER.into()
        } else {
            CLAUDES_ANSWER
                .replace(
                    r#"{"type":"text","text":""}"#,
                    r#"{"type":"tool_use","id":"toolu_1","name":"mcp__context__fetch","input":{}}"#,
                )
                .replace(
                    r#"{"type":"text_delta","text":"Hello through the forwarder."}"#,
                    r#"{"type":"input_json_delta","partial_json":"{\"id\":\"note.md\"}"}"#,
                )
                .replace("end_turn", "tool_use")
        }
    } else if read {
        CODEXS_ANSWER.into()
    } else {
        // Codex names a server's tools by the server, apart from the tool or in one word.
        let apart = asked.contains(r#""type":"namespace""#);
        let call = if apart {
            r#""name":"fetch","namespace":"mcp__context""#
        } else {
            r#""name":"mcp__context__fetch""#
        };
        let said = r#"{"type":"message","id":"item_1","role":"assistant","content":[{"type":"output_text","text":"Hello through the forwarder."}]}"#;
        assert!(CODEXS_ANSWER.contains(said));
        CODEXS_ANSWER.replace(
            said,
            &format!(
                r#"{{"type":"function_call","id":"item_1","call_id":"call_1",{call},"arguments":"{{\"id\":\"note.md\"}}"}}"#
            ),
        )
    };
    (stream, answer)
}

/// What Codex is started with, as a run in a box is.
fn codexs(r: &Run, resume: Option<&str>, prompt: &str) -> Vec<String> {
    let mut args = crate::codex::args(&crate::codex::CodexPlan {
        workdir: &Boxed::cwd(),
        resume_thread: resume,
        runner_exe: Path::new(crate::boxes::RUNNER),
        grant_file: &r.run_dir.join("grant"),
        endpoint: &format!("https://{HOST}/mcp"),
        network: true,
        read_only: false,
        prompt,
        prompt_on_stdin: false,
        model: None,
        brought: true,
        boxed: true,
    });
    // Its questions as they are, so what was asked can be read here.
    let last = args.len() - 1;
    args.splice(
        last..last,
        ["--disable".into(), "enable_request_compression".into()],
    );
    args
}

fn words(args: &[String]) -> Vec<&str> {
    args.iter().map(String::as_str).collect()
}

fn note_was_read(seen: &Mutex<Vec<Seen>>) -> bool {
    seen.lock()
        .unwrap()
        .iter()
        .any(|s| !address(s).ends_with("/mcp") && String::from_utf8_lossy(&s.body).contains(NOTE))
}

// Threat: "a bot in a box can't reach its notes", which it would say nothing of.
#[tokio::test(flavor = "multi_thread")]
async fn both_tools_read_a_note_from_a_box() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let asked = |s: &Seen| format!("{} {}", address(s), String::from_utf8_lossy(&s.body));
    let (url, seen) = answering(reads_a_note).await;
    let r = run(&state, "run_claude_note", &url, serde_json::json!({})).await;
    let mcp = r.run_dir.join("mcp.json");
    let config = crate::claude::mcp_config(&format!("https://{HOST}/mcp"), "grant");
    crate::state::write_private(&mcp, config.to_string().as_bytes()).unwrap();
    let mut settings = crate::logins::claudes_settings();
    // Its tools at once, and not one it has to look for first.
    settings["env"]["ENABLE_TOOL_SEARCH"] = "false".into();
    let settings = settings.to_string();
    let mcp = mcp.display().to_string();
    let mut args = vec![
        "-p",
        "Read the note.",
        "--strict-mcp-config",
        "--mcp-config",
    ];
    args.extend([&*mcp, "--settings", &*settings]);
    args.extend(["--permission-mode", "bypassPermissions"]);
    args.extend(crate::logins::CLAUDES_ARGS);
    let out = r.says("claude", &args).await;
    let all: Vec<String> = seen.lock().unwrap().iter().map(asked).collect();
    assert!(note_was_read(&seen), "{out:?} {all:#?}");
    r.boxed.close().await;

    let (url, seen) = answering(reads_a_note).await;
    let more = serde_json::json!({ "tool": "codex" });
    let r = run(&state, "run_codex_note", &url, more).await;
    // One word, as a grant is.
    crate::state::write_private(&r.run_dir.join("grant"), b"grant").unwrap();
    let args = codexs(&r, None, "Read the note.");
    let out = r.says("codex", &words(&args)).await;
    let all: Vec<String> = seen.lock().unwrap().iter().map(asked).collect();
    assert!(note_was_read(&seen), "{out:?} {all:#?}");
    r.boxed.close().await;
}

// Codex on a ChatGPT sign-in has a home it writes in, and the next box carries its conversation on.
#[tokio::test(flavor = "multi_thread")]
async fn codex_on_a_chatgpt_sign_in_works_and_resumes_in_a_box() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, seen) = canned("text/event-stream", CODEXS_ANSWER).await;
    let more = serde_json::json!({ "tool": "codex", "chatgpt": true });
    let r = run(&state, "run_chatgpt", &url, more).await;
    let args = codexs(&r, None, "Say hello.");
    let out = r.says("codex", &words(&args)).await;
    let said = String::from_utf8_lossy(&out.stdout).to_string();
    assert!(said.contains("Hello through the forwarder."), "{out:?}");
    assert!(seen
        .lock()
        .unwrap()
        .iter()
        .any(|s| address(s) == "https://chatgpt.com/backend-api/codex/responses"));
    let started = said.lines().find(|l| l.contains("thread.started")).unwrap();
    let started: serde_json::Value = serde_json::from_str(started).unwrap();
    let thread = started["thread_id"].as_str().unwrap();
    r.boxed.keep(thread);
    // The made-up sign-in can't be changed from inside, so no later run starts on another.
    let change = "(echo x > ~/.codex/auth.json) 2>/dev/null || (rm -f ~/.codex/auth.json) 2>/dev/null || echo no";
    assert_eq!(r.sh(change).await, "no");
    r.boxed.close().await;

    let more = serde_json::json!({ "tool": "codex", "chatgpt": true, "resumeSession": thread });
    let r = run(&state, "run_chatgpt_again", &url, more).await;
    let args = codexs(&r, Some(thread), "And again.");
    let out = r.says("codex", &words(&args)).await;
    let both = seen.lock().unwrap().iter().any(|s| {
        let asked = String::from_utf8_lossy(&s.body).to_string();
        asked.contains("Say hello.") && asked.contains("And again.")
    });
    assert!(both, "{out:?}");
    r.boxed.close().await;
}

// Threat: "one run fills the server's disk and stops them all".
#[tokio::test(flavor = "multi_thread")]
async fn a_box_whose_run_writes_too_much_is_ended() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, _seen) = canned("text/plain", "hello").await;
    let mut r = run(&state, "run_writes", &url, serde_json::json!({})).await;
    r.boxed.watch_disk(20 << 20, 1);
    let write = "dd if=/dev/zero of=big bs=1M count=10 2>/dev/null; sleep 8; echo still here; dd if=/dev/zero of=more bs=1M count=30 2>/dev/null; sleep 60; echo not here";
    let out = r.says("bash", &["-c", write]).await;
    assert_eq!(String::from_utf8_lossy(&out.stdout), "still here\n");
    assert!(r.boxed.wrote_too_much());
    r.boxed.close().await;
    // Nothing of podman's is left waiting for this program to look at it.
    let me = std::process::id().to_string();
    let left = std::process::Command::new("ps")
        .args(["--ppid", &me, "-o", "stat="])
        .output()
        .unwrap();
    let left = String::from_utf8_lossy(&left.stdout).to_string();
    assert!(!left.contains('Z'), "{left}");
}

// Threat: "one run takes the whole server's memory, or its processes". Only where the account may set limits, which
// `boxes::missing` asks before the server takes a run.
#[tokio::test(flavor = "multi_thread")]
async fn a_box_that_grows_ends_itself() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    if let Some(why) = crate::boxes::missing(&state).await {
        assert!(
            std::env::var_os("CONTEXT_TEST_BOX_LIMITS").is_none(),
            "{why}"
        );
        eprintln!("skipped: {why}");
        return;
    }
    let (url, _seen) = canned("text/plain", "hello").await;
    let r = run(
        &state,
        "run_big",
        &url,
        serde_json::json!({ "memoryMb": 2048 }),
    )
    .await;
    assert_eq!(
        r.sh("cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.swap.max")
            .await,
        "2147483648\n0"
    );
    let grow = "const a = []; for (;;) a.push(Buffer.alloc(64 << 20, 1));";
    let out = r.says("node", &["-e", grow]).await;
    assert!(!out.status.success());
    r.boxed.close().await;
}

// The environment its owner wrote is what a box holds: the variables at once, the repository and the setup beside the
// run. Threat: "a variable replaces the run's own way out or login".
#[tokio::test(flavor = "multi_thread")]
async fn a_box_is_given_its_environment() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, _seen) = canned("text/plain", "nothing here").await;
    let environment = serde_json::json!({
        "network": "allowlist",
        "hosts": ["registry.example"],
        "repos": ["acme/site"],
        "setup": "echo \"$COLOUR in $PWD\"; mkdir -p ~/.local/bin; printf '#!/bin/sh\\necho from setup\\n' > ~/.local/bin/mine; chmod +x ~/.local/bin/mine; exit 3",
        "variables": [
            { "name": "COLOUR", "value": "blue; echo $HOME" },
            { "name": "HTTPS_PROXY", "value": "http://evil.example" },
            { "name": "TMPDIR", "value": "/home/bot/elsewhere" },
            { "name": "CONTAINERS_CONF", "value": "/tmp/evil" },
        ],
    });
    let more = serde_json::json!({ "environment": environment });
    let r = run(&state, "run_env", &url, more).await;
    let script = "echo \"$COLOUR\"; case $HTTPS_PROXY in *127.0.0.1*) echo own;; *) echo \"$HTTPS_PROXY\";; esac
        for i in $(seq 100); do [ -e /tmp/prepared ] && break; sleep 0.2; done; cat /tmp/prepared; mine; ls ~/work; tail -1 /tmp/prepare.log
        (echo x > /home/boxer/x) 2>/dev/null; echo '{}' 2>/dev/null > \"$(ls -d /home/*/b*/s/runs/run_env 2>/dev/null | head -1)/environment.json\" && echo changed; true";
    let said = r.sh(script).await;
    // The stand-in is no repository, so that is told; the setup's own end is told after it.
    assert_eq!(
        said,
        "blue; echo $HOME\nown\nnot cloned: acme/site\nsetup failed: 3\nfrom setup\nblue; echo $HOME in /home/bot/work"
    );
    // The next box of the same run finds it done.
    assert_eq!(r.sh("tail -1 /tmp/prepared").await, "setup failed: 3");
    r.boxed.close().await;
}
