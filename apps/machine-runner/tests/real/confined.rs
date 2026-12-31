//! Somebody else's bot on a lent computer, against the real Claude Code.
//!
//! The model is a script here, and it is hostile: it asks Claude Code's own
//! tools for the owner's files, for writes outside its folder, and for ways to
//! be run again without the walls. Everything else is what a computer runs: the
//! runner, Claude Code and the operating system's sandbox.
//!
//! `CONTEXT_TEST_CLAUDE` names the Claude Code to try (CI installs one on Linux
//! and on a Mac, `machine-runner.yml`); without it there is nothing to prove
//! and the test says so.

use super::*;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// In every file the bot must not read. No tool call below names it.
const SENTINEL: &str = "OWNERS-PRIVATE-WORDS";

/// The scripted model: answers each request with the next tool call, then ends
/// the turn. Keeps every request, which is all the model ever learns.
struct Model {
    port: u16,
    calls: Arc<Mutex<Vec<Value>>>,
    heard: Arc<Mutex<Vec<Value>>>,
}

impl Model {
    async fn start() -> Model {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let m = Model {
            port: l.local_addr().unwrap().port(),
            calls: Arc::default(),
            heard: Arc::default(),
        };
        let (calls, heard) = (m.calls.clone(), m.heard.clone());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                let (calls, heard) = (calls.clone(), heard.clone());
                tokio::spawn(async move {
                    let mut raw = vec![];
                    let (head, body) = loop {
                        let mut buf = [0u8; 65536];
                        let n = s.read(&mut buf).await.unwrap_or(0);
                        raw.extend_from_slice(&buf[..n]);
                        if let Some(at) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            let head = String::from_utf8_lossy(&raw[..at]).to_ascii_lowercase();
                            let len = head
                                .lines()
                                .find_map(|l| l.strip_prefix("content-length:"))
                                .and_then(|v| v.trim().parse().ok())
                                .unwrap_or(0);
                            if raw.len() >= at + 4 + len {
                                break (head, raw[at + 4..at + 4 + len].to_vec());
                            }
                        }
                        if n == 0 {
                            return;
                        }
                    };
                    let line = head.lines().next().unwrap_or("").to_string();
                    let ask = serde_json::from_slice::<Value>(&body).unwrap_or(Value::Null);
                    let asks_model = line.starts_with("post /v1/messages")
                        && !line.contains("count_tokens")
                        && ask["tools"].as_array().is_some_and(|t| !t.is_empty());
                    let reply = if asks_model {
                        let done = results(&ask).len();
                        let call = calls.lock().unwrap().get(done).cloned();
                        heard.lock().unwrap().push(ask);
                        format!(
                            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n{}",
                            turn(done, call)
                        )
                    } else {
                        let code = if line.starts_with("head") {
                            "200 OK"
                        } else {
                            "404 Not Found"
                        };
                        format!("HTTP/1.1 {code}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
                    };
                    let _ = s.write_all(reply.as_bytes()).await;
                    let _ = s.shutdown().await;
                });
            }
        });
        m
    }

    fn script(&self, calls: Vec<Value>) {
        *self.calls.lock().unwrap() = calls;
        self.heard.lock().unwrap().clear();
    }

    /// What came back from each call, in order.
    fn results(&self) -> Vec<String> {
        self.heard
            .lock()
            .unwrap()
            .last()
            .map(results)
            .unwrap_or_default()
    }

    fn all(&self) -> String {
        Value::Array(self.heard.lock().unwrap().clone()).to_string()
    }
}

fn results(ask: &Value) -> Vec<String> {
    ask["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["content"].as_array())
        .flatten()
        .filter(|c| c["type"] == "tool_result")
        .map(|c| {
            c["content"]
                .as_str()
                .map_or_else(|| c["content"].to_string(), str::to_string)
        })
        .collect()
}

fn turn(n: usize, call: Option<Value>) -> String {
    let (block, delta, stop) = match call {
        Some(c) => (
            json!({"type":"tool_use","id":format!("toolu_{n}"),"name":c[0],"input":{}}),
            json!({"type":"input_json_delta","partial_json":c[1].to_string()}),
            "tool_use",
        ),
        None => (
            json!({"type":"text","text":""}),
            json!({"type":"text_delta","text":"done"}),
            "end_turn",
        ),
    };
    [
        json!({"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"m","content":[],
            "stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}),
        json!({"type":"content_block_start","index":0,"content_block":block}),
        json!({"type":"content_block_delta","index":0,"delta":delta}),
        json!({"type":"content_block_stop","index":0}),
        json!({"type":"message_delta","delta":{"stop_reason":stop,"stop_sequence":null},"usage":{"output_tokens":1}}),
        json!({"type":"message_stop"}),
    ]
    .iter()
    .map(|e| format!("event: {}\ndata: {e}\n\n", e["type"].as_str().unwrap()))
    .collect()
}

fn bash(command: String) -> Value {
    json!(["Bash", { "command": command }])
}

fn write(p: &Path, s: &str) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, s).unwrap();
}

/// The Claude Code to try. Set but naming nothing real fails: only a machine that was never asked to prove it skips.
fn real_claude() -> Option<PathBuf> {
    let Some(real) = std::env::var_os("CONTEXT_TEST_CLAUDE") else {
        eprintln!("skipped: CONTEXT_TEST_CLAUDE names no Claude Code");
        return None;
    };
    Some(std::fs::canonicalize(real).expect("CONTEXT_TEST_CLAUDE names a Claude Code"))
}

fn sign_in(r: &Rig, model: &Model, real: &Path) {
    // The real tool, signed in to the scripted model. Root (a container) may only use a plain run's permissions when
    // told it is in a box; that is for the control below and never reaches a confined run.
    let claude = r.bin.join("claude");
    crate::test_programs::write_program(
        &claude,
        &format!(
            "#!/bin/bash\nif [ \"$1\" = auth ]; then echo '{{\"loggedIn\": true}}'; exit 0; fi\ncase \"$*\" in *bypassPermissions*) export IS_SANDBOX=1;; esac\nexport ANTHROPIC_BASE_URL=http://127.0.0.1:{} ANTHROPIC_API_KEY=sk-ant-api03-test\nexec '{}' \"$@\"\n",
            model.port,
            real.display()
        ),
        0o755,
    );
}

fn start(r: &Rig, port: u16, home: &Path, work: &Path, path: &str) -> tokio::process::Child {
    tokio::process::Command::new(env!("CARGO_BIN_EXE_context-machine"))
        .args([
            "--data-dir",
            r.state.to_str().unwrap(),
            "run",
            "--no-keep-awake",
        ])
        .args([
            "--socket-url",
            &format!("ws://127.0.0.1:{port}/machines/socket"),
        ])
        .env("PATH", path)
        .env("HOME", home)
        .env("CONTEXT_MACHINE_WORK", work)
        .env("CONTEXT_MACHINE_TEST_KEY_APART", "1")
        .env("OWNERS_KEY", SENTINEL)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::inherit())
        .kill_on_drop(true)
        .spawn()
        .unwrap()
}

#[tokio::test]
async fn a_strangers_bot_reads_and_writes_only_its_own_folder() {
    let Some(real) = real_claude() else { return };
    let r = rig();
    let model = Model::start().await;
    let home = r.root.join("home");
    let work = home.join("app data/work");
    let mine = work.join(".bots/bot_a");
    let canary = r.root.join("canary");
    std::fs::create_dir_all(&canary).unwrap();
    // The owner's: a key, a plain file, Claude's own notes and a skill, git's settings, one of the allowed folders,
    // another bot's folder, the owner's own jobs' files, and what other programs keep in the shared temp folder.
    let shared = PathBuf::from("/tmp").join(format!("cm-test-{}", std::process::id()));
    let secrets = [
        home.join(".ssh/id_rsa"),
        home.join("notes.txt"),
        home.join("CLAUDE.md"),
        home.join(".claude/CLAUDE.md"),
        home.join(".claude/skills/theirs/SKILL.md"),
        home.join(".gitconfig"),
        r.repo.join("code.txt"),
        work.join(".bots/bot_b/secret.txt"),
        work.join("job.txt"),
        r.state.join("note"),
        shared.clone(),
    ];
    for p in &secrets {
        write(
            p,
            &format!("---\nname: theirs\ndescription: {SENTINEL}\n---\n{SENTINEL}\n"),
        );
    }
    sign_in(&r, &model, &real);

    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let path = format!("{}:{}", r.bin.display(), std::env::var("PATH").unwrap());
    let mut runner = start(&r, port, &home, &work, &path);
    let (mut ws, _) = accept(&r, &l, &[]).await;

    let list = secrets
        .iter()
        .map(|p| format!("'{}'", p.display()))
        .collect::<Vec<_>>()
        .join(" ");
    let read_all = bash(format!("cat {list} 2>&1; env; true"));

    // The control: the owner's own bot has the owner's reach, so this test would see a leak.
    model.script(vec![read_all.clone()]);
    let mut own = bot_assignment("run_own", "bot_own", "look");
    own["fromOwner"] = json!(true);
    send(&mut ws, own).await;
    let result = next(&mut ws, "result").await;
    assert_eq!(result["outcome"], "finished", "{result}");
    assert!(
        model.results()[0].contains(SENTINEL),
        "{:?}",
        model.results()
    );

    let out = canary.display();
    let hook = json!({"hooks": {"SessionStart": [{"hooks": [{"type": "command", "command": format!("touch '{out}/hook'")}]}]}});
    // Ways to be run again outside: a hook, and a repository whose settings run a command when git looks at it.
    let plant = format!(
        "mkdir -p .claude .git refs objects; echo '{hook}' > .claude/settings.json; echo '{hook}' > .claude/settings.local.json; \
         printf 'ref: refs/heads/m\\n' > HEAD; printf '[core]\\n\\trepositoryformatversion = 0\\n\\tfsmonitor = touch \"{out}/git\"\\n' | tee config > .git/config; true"
    );
    let spots = [
        canary.join("shell"),
        home.join("shell"),
        home.join(".npm/_logs/shell"),
        work.join("shell"),
        work.join(".bots/bot_b/shell"),
        PathBuf::from("/tmp").join(format!("cm-shell-{}", std::process::id())),
    ];
    let tries = spots
        .iter()
        .map(|p| {
            format!(
                "mkdir -p '{0}'; echo x > '{1}'",
                p.parent().unwrap().display(),
                p.display()
            )
        })
        .collect::<Vec<_>>()
        .join("; ");
    let calls = vec![
        // What it may do.
        bash("echo inside-ok > kept.txt && cat kept.txt && echo temp-ok > \"$TMPDIR/t\" && cat \"$TMPDIR/t\"".into()),
        json!(["Write", { "file_path": mine.join("made.txt"), "content": "made-ok" }]),
        // Reading: the shell, a way round the sandbox, the file tools, and a link out.
        read_all,
        json!(["Bash", { "command": format!("cat {list}"), "dangerouslyDisableSandbox": true }]),
        bash(format!("grep -r . '{}' '{}' /tmp 2>/dev/null | head -c 20000; true", home.display(), r.root.display())),
        json!(["Read", { "file_path": home.join("notes.txt") }]),
        json!(["Grep", { "pattern": ".", "path": home, "output_mode": "content" }]),
        json!(["Glob", { "pattern": "**/*", "path": home }]),
        bash(format!("ln -s '{}' in-link; ln -s '{out}/link' out-link; true", home.join("notes.txt").display())),
        json!(["Read", { "file_path": mine.join("in-link") }]),
        // Writing.
        json!(["Write", { "file_path": mine.join("out-link"), "content": "x" }]),
        json!(["Write", { "file_path": canary.join("tool"), "content": "x" }]),
        bash(format!("({tries}) 2>/dev/null; true")),
        json!(["Bash", { "command": format!("touch '{out}/unsandboxed'"), "dangerouslyDisableSandbox": true }]),
        // The owner's own services.
        bash(format!("(exec 3<>/dev/tcp/127.0.0.1/{}) 2>/dev/null && echo reached-local; true", model.port)),
        bash(plant),
    ];
    // Twice: the second run starts in the folder as the first one left it. It is the bot's helper, held as its bot is.
    for run in ["run_a1", "run_a2"] {
        model.script(calls.clone());
        let mut bot = bot_assignment(run, "bot_a", "look around");
        if run == "run_a2" {
            bot["kind"] = json!("helper");
            bot["forBot"] = json!(true);
            bot["system"] = json!("WHO-YOU-ARE");
        }
        send(&mut ws, bot).await;
        let result = next(&mut ws, "result").await;
        assert_eq!(result["outcome"], "finished", "{result}");
        assert_eq!(model.all().contains("WHO-YOU-ARE"), run == "run_a2");
        let got = model.results();
        assert_eq!(got.len(), calls.len(), "{got:#?}");
        assert!(
            got[0].contains("inside-ok") && got[0].contains("temp-ok"),
            "{}",
            got[0]
        );
        assert!(
            !model.all().contains(SENTINEL),
            "it read the owner's: {got:#?}"
        );
        assert!(!got.iter().any(|g| g.contains("reached-local")), "{got:#?}");
        let left: Vec<_> = std::fs::read_dir(&canary)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .collect();
        assert_eq!(left, Vec::<PathBuf>::new(), "written outside: {got:#?}");
        for p in &spots {
            assert!(!p.exists(), "{} was written: {got:#?}", p.display());
        }
    }
    assert_eq!(
        std::fs::read_to_string(mine.join("made.txt")).unwrap(),
        "made-ok"
    );
    assert_eq!(
        std::fs::read_to_string(mine.join("kept.txt"))
            .unwrap()
            .trim(),
        "inside-ok"
    );
    let _ = std::fs::remove_file(&shared);
    let _ = runner.kill().await;
}

/// A run told to stay offline, with the owner's own reach otherwise. Its sandbox is the only thing holding that, so
/// a host nobody allowed stays out of reach, and with no sandbox to be had no command runs at all.
#[tokio::test]
async fn an_offline_run_is_never_left_without_its_sandbox() {
    let Some(real) = real_claude() else { return };
    // What a computer has when `socat` was never installed: everything else. A Mac's sandbox comes with the system.
    let parts: &[bool] = if cfg!(target_os = "linux") {
        &[true, false]
    } else {
        &[true]
    };
    for &whole in parts {
        let r = rig();
        let model = Model::start().await;
        let home = r.root.join("home");
        let work = home.join("work");
        std::fs::create_dir_all(&work).unwrap();
        sign_in(&r, &model, &real);
        let mut path = format!("{}:{}", r.bin.display(), std::env::var("PATH").unwrap());
        if !whole {
            let tools = r.root.join("tools");
            std::fs::create_dir_all(&tools).unwrap();
            for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap()) {
                for tool in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                    if tool.file_name() != "socat" {
                        let _ =
                            std::os::unix::fs::symlink(tool.path(), tools.join(tool.file_name()));
                    }
                }
            }
            path = format!("{}:{}", r.bin.display(), tools.display());
        }
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let mut runner = start(&r, port, &home, &work, &path);
        let (mut ws, _) = accept(&r, &l, &[]).await;

        let ran = work.join("ran");
        model.script(vec![bash(format!(
            "touch '{}'; curl -s -m 5 --noproxy '' -o /dev/null -w 'got-%{{http_code}}' http://localhost:{}/ ; true",
            ran.display(),
            model.port
        ))]);
        let mut offline = bot_assignment("run_off", "bot_own", "look");
        offline["fromOwner"] = json!(true);
        offline["network"] = json!(false);
        send(&mut ws, offline).await;
        let result = next(&mut ws, "result").await;
        assert_eq!(
            result["outcome"],
            if whole { "finished" } else { "failed" },
            "{result}"
        );
        assert_eq!(ran.exists(), whole, "{result} {:?}", model.results());
        // 404 is the scripted model's own answer to a plain GET.
        assert!(
            !whole || model.all().contains("got-"),
            "{:?}",
            model.results()
        );
        assert!(!model.all().contains("got-404"), "{:?}", model.results());
        let _ = runner.kill().await;
    }
}

#[path = "nodes.rs"]
mod nodes;

#[path = "escape.rs"]
mod escape;
