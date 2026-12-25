//! The programs a run really uses, started as a run is, against a stand-in Context.
//!
//! `CONTEXT_TEST_CLAUDE` and `CONTEXT_TEST_CODEX` name the ones to try; curl and git are tried everywhere.

use super::*;
use crate::logins::{Held, RunEnv};
use crate::protocol::{LoginKind, Logins};
use std::path::Path;
use std::process::Output;

/// A stand-in Context that gives every request the same whole answer, until the program hands back what a tool said.
pub(super) async fn canned(
    kind: &'static str,
    body: &'static str,
) -> (String, Arc<Mutex<Vec<Seen>>>) {
    answering(move |seen| {
        let body = if tool_said(seen) { CODEXS_ANSWER } else { body };
        (kind, body.to_string())
    })
    .await
}

/// A stand-in Context that gives each request `answer`'s: its kind and its words.
pub(super) async fn answering(
    answer: impl Fn(&Seen) -> (&'static str, String) + Clone + Send + Sync + 'static,
) -> (String, Arc<Mutex<Vec<Seen>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/machines/out", listener.local_addr().unwrap());
    let seen: Arc<Mutex<Vec<Seen>>> = Arc::default();
    let kept = seen.clone();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let (kept, answer) = (kept.clone(), answer.clone());
            let service = hyper::service::service_fn(move |req: Request<Incoming>| {
                let (kept, answer) = (kept.clone(), answer.clone());
                async move {
                    let (head, b) = req.into_parts();
                    let b = b.collect().await?.to_bytes().to_vec();
                    let asked = Seen {
                        method: head.method.to_string(),
                        headers: head.headers,
                        body: b,
                    };
                    let json = "application/json";
                    let (state, kind, body) = match chatgpts(&asked) {
                        Some(false) => ("refused", json, r#"{"error":"not_allowed"}"#.into()),
                        Some(true) => ("used", json, ACCOUNTS.into()),
                        None => {
                            let (kind, body) = answer(&asked);
                            ("used", kind, body)
                        }
                    };
                    kept.lock().unwrap().push(asked);
                    let wants_a_password = body == WHO_ARE_YOU;
                    let mut r = Response::new(http_body_util::Full::new(Bytes::from(body)));
                    if state == "refused" {
                        *r.status_mut() = hyper::StatusCode::FORBIDDEN;
                    }
                    if wants_a_password {
                        *r.status_mut() = hyper::StatusCode::UNAUTHORIZED;
                        let ask = HeaderValue::from_static("Basic realm=\"a website\"");
                        r.headers_mut().insert("www-authenticate", ask);
                    }
                    let h = r.headers_mut();
                    h.insert("x-context-out", HeaderValue::from_static(state));
                    h.insert("content-type", HeaderValue::from_static(kind));
                    Ok::<_, hyper::Error>(r)
                }
            });
            tokio::spawn(
                hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service),
            );
        }
    });
    (url, seen)
}

/// The answer of a website that wants a name and a password.
const WHO_ARE_YOU: &str = "who are you?";

fn tool_said(seen: &Seen) -> bool {
    String::from_utf8_lossy(&seen.body).contains("function_call_output")
}

/// Runs a program as a run is started, with a home of its own that is signed in to nothing.
async fn started(program: &Path, args: &[&str], url: &str, hosts: &[&str]) -> Output {
    started_at(tempfile::tempdir().unwrap(), program, args, url, hosts).await
}

/// Context's own answer about the account (`apps/mcp/src/http/codexSignIn.js`).
const ACCOUNTS: &str = r#"{"accounts":[{"id":"context-adds-this","workspace_backend_origin":"https://chatgpt.com","account_routing_override":"NO_CONSTRAINT"}]}"#;

/// What Context does with a request for ChatGPT: answers which account it is, lets a question to the model through (None,
/// as for every other website), and refuses the rest.
fn chatgpts(seen: &Seen) -> Option<bool> {
    let to = address(seen);
    let path = to.strip_prefix("https://chatgpt.com/backend-api/")?;
    match path {
        "wham/accounts/check" => Some(true),
        "codex/responses" => None,
        _ => Some(false),
    }
}

/// Codex is on a ChatGPT sign-in where ChatGPT is among the websites, as Context names them.
fn codexs(hosts: &[&str]) -> LoginKind {
    if hosts.contains(&"chatgpt.com") {
        LoginKind::SignIn
    } else {
        LoginKind::Key
    }
}

async fn started_at(
    home: tempfile::TempDir,
    program: &Path,
    args: &[&str],
    url: &str,
    hosts: &[&str],
) -> Output {
    started_in(home.path(), None, program, args, url, hosts).await
}

async fn started_in(
    home: &Path,
    resume: Option<&str>,
    program: &Path,
    args: &[&str],
    url: &str,
    hosts: &[&str],
) -> Output {
    started_with(home, resume, program, args, url, hosts, &[]).await
}

/// `home` outlives the run, as the runner's own folder does. `given` is what else the computer's environment holds.
async fn started_with(
    home: &Path,
    resume: Option<&str>,
    program: &Path,
    args: &[&str],
    url: &str,
    hosts: &[&str],
    given: &[(&str, String)],
) -> Output {
    let mut s = spec(url);
    s.hosts = hosts.iter().map(|h| h.to_string()).collect();
    let forwarder = open(s).await.unwrap();
    let held = Held {
        opened: forwarder.opened().clone(),
        closes: Box::new(forwarder),
    };
    let logins = Logins {
        url: url.into(),
        hosts: hosts.iter().map(|h| h.to_string()).collect(),
        claude: Some(LoginKind::SignIn),
        codex: Some(codexs(hosts)),
    };
    let env = RunEnv::new(held, &logins, home, Some(&home.join("kept")), resume)
        .await
        .unwrap();
    let work = home.join("work");
    std::fs::create_dir_all(&work).unwrap();
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("HOME", home)
        // The run adds its own git setting after these.
        .envs(std::env::vars().filter(|(name, _)| name.starts_with("GIT_CONFIG_")))
        .envs(given.iter().map(|(name, value)| (*name, value)))
        .env("GIT_TRACE_CURL", "1")
        .env("GIT_TRACE", "1")
        .current_dir(&work)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    env.apply(&mut cmd);
    // Into files, so what a program that hangs has said is still there to read.
    let said = [home.join("out"), home.join("err")];
    let file = |i: usize| std::fs::File::create(&said[i]).unwrap();
    cmd.stdout(file(0)).stderr(file(1));
    let mut child = cmd.spawn().unwrap();
    let ended = tokio::time::timeout(Duration::from_secs(50), child.wait()).await;
    let [stdout, stderr] = said.each_ref().map(|f| std::fs::read(f).unwrap());
    let Ok(status) = ended else {
        panic!(
            "{program:?} never ended: {} {}",
            String::from_utf8_lossy(&stdout),
            String::from_utf8_lossy(&stderr)
        );
    };
    Output {
        status: status.unwrap(),
        stdout,
        stderr,
    }
}

pub(super) fn address(seen: &Seen) -> String {
    let token = &seen.headers["x-context-out-token"];
    String::from_utf8(URL_SAFE_NO_PAD.decode(token).unwrap()).unwrap()
}

fn named(var: &str) -> Option<std::path::PathBuf> {
    let Some(real) = std::env::var_os(var) else {
        eprintln!("skipped: {var} names no program");
        return None;
    };
    Some(std::fs::canonicalize(real).expect("it names a program"))
}

#[tokio::test]
async fn curl_trusts_the_forwarder() {
    let (url, seen) = canned("text/plain", "hello from the website").await;
    let to = format!("https://{HOST}/some/path");
    let out = started(Path::new("curl"), &["-sSv", &to], &url, &[HOST]).await;
    let said = String::from_utf8_lossy(&out.stdout);
    assert_eq!(said, "hello from the website", "{out:?}");
    assert_eq!(address(&seen.lock().unwrap()[0]), to);
}

#[tokio::test]
async fn git_trusts_the_forwarder() {
    let (url, seen) = canned("text/plain", "hello from the website").await;
    let to = format!("https://{HOST}/some/path");
    // It finds no repository there; that it asked is what is tested.
    let args = ["-c", "http.sslVerify=true", "ls-remote", &to];
    let out = started(Path::new("git"), &args, &url, &[HOST]).await;
    let seen = seen.lock().unwrap();
    let asked = seen.first().map(address).unwrap_or_default();
    assert!(asked.starts_with(&format!("{to}/info/refs")), "{out:?}");
}

// Threat: "git hands the forwarder's password to its credential helper, which keeps it in a file or the Keychain".
#[tokio::test]
async fn git_does_not_keep_the_forwarders_password() {
    let (url, seen) = canned("text/plain", "hello from the website").await;
    let to = format!("https://{HOST}/some/path");
    let home = tempfile::tempdir().unwrap();
    let kept = home.path().join("kept");
    std::fs::write(
        home.path().join(".gitconfig"),
        format!("[credential]\n\thelper = store --file {}\n", kept.display()),
    )
    .unwrap();
    let args = ["ls-remote", &to];
    let out = started_at(home, Path::new("git"), &args, &url, &[HOST]).await;
    assert!(!seen.lock().unwrap().is_empty(), "{out:?}");
    let said = String::from_utf8_lossy(&out.stderr);
    assert!(!said.contains("credential-store"), "{said}");
    assert!(!said.contains("credential-osxkeychain"), "{said}");
}

// Threat: "the person's own git settings, or an address written for ssh, send a push out on their key".
#[tokio::test]
async fn git_reaches_github_through_the_forwarder_whatever_the_computer_says() {
    let own = concat!(
        "[url \"ssh://git@127.0.0.1:1/\"]\n\tinsteadOf = https://github.com/\n",
        "[credential]\n\thelper = \"!echo password=the-computers-own; echo username=me; #\"\n",
    );
    let hub = "github.com";
    for to in [
        format!("https://{hub}/acme/app"),
        format!("git@{hub}:acme/app"),
        format!("ssh://git@{hub}/acme/app"),
    ] {
        let (url, seen) = canned("text/plain", "hello from the website").await;
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join(".gitconfig"), own).unwrap();
        let args = ["ls-remote", &to];
        let out = started_at(home, Path::new("git"), &args, &url, &["github.com"]).await;
        let seen = seen.lock().unwrap();
        let asked = seen.first().map(address).unwrap_or_default();
        let expected = "https://github.com/acme/app/info/refs?service=git-upload-pack";
        assert_eq!(asked, expected, "{to}: {out:?}");
    }
}

// Threat: "an address nobody thought of, or settings given in the environment, start ssh on the person's key".
#[cfg(unix)]
#[tokio::test]
async fn git_never_starts_ssh_where_the_run_brings_github() {
    use std::os::unix::fs::PermissionsExt;
    let hub = "github.com";
    let https = format!("https://{hub}/acme/app");
    let to_ssh = format!("url.ssh://git@{hub}/.insteadOf");
    let kept = |i: usize| {
        (
            format!("GIT_CONFIG_KEY_{i}"),
            format!("GIT_CONFIG_VALUE_{i}"),
        )
    };
    type Given = Vec<(String, String)>;
    let mut counted: Given = vec![("GIT_CONFIG_COUNT".into(), "9".into())];
    for i in 0..9 {
        counted.push((kept(i).0, to_ssh.clone()));
        counted.push((kept(i).1, format!("https://{hub}/")));
    }
    let parameters = vec![(
        "GIT_CONFIG_PARAMETERS".to_string(),
        format!("'{to_ssh}'='https://{hub}/'"),
    )];
    let mut tries: Vec<(String, Given, bool)> = [
        format!("ssh://{hub}/acme/app"),
        format!("{hub}:acme/app"),
        format!("ssh://git@{hub}:22/acme/app"),
        format!("ssh://git@ssh.{hub}:443/acme/app"),
        format!("git@ssh.{hub}:acme/app"),
        format!("git@{}:acme/app", "GitHub.com"),
        format!("git+ssh://git@{hub}/acme/app"),
        format!("ssh+git://git@{hub}/acme/app"),
        format!("org-1@{hub}:acme/app"),
        "work:acme/app".to_string(),
    ]
    .into_iter()
    .map(|to| (to, vec![], false))
    .collect();
    tries.push((https.clone(), counted, true));
    tries.push((https, parameters, true));
    for (to, more, reaches) in tries {
        let (url, seen) = canned("text/plain", "hello from the website").await;
        let home = tempfile::tempdir().unwrap();
        let bin = home.path().join("bin");
        let started = home.path().join("ssh-was-started");
        std::fs::create_dir(&bin).unwrap();
        let ssh = bin.join("ssh");
        std::fs::write(&ssh, format!("#!/bin/sh\n: > '{}'\n", started.display())).unwrap();
        std::fs::set_permissions(&ssh, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!("{}:{}", bin.display(), std::env::var("PATH").unwrap());
        let mut given = vec![
            ("PATH", path),
            ("GIT_SSH", ssh.display().to_string()),
            ("GIT_SSH_COMMAND", ssh.display().to_string()),
        ];
        given.extend(
            more.iter()
                .map(|(name, value)| (name.as_str(), value.clone())),
        );
        let git = Path::new("git");
        let args = ["ls-remote", &to];
        let run = |hosts| started_with(home.path(), None, git, &args, &url, hosts, &given);
        // Where the run brings no GitHub, git is left as the computer has it: so the stand-in ssh is one git starts.
        // (A count is what the runner itself was started with, not what this test gives.)
        if !more.iter().any(|(name, _)| name == "GIT_CONFIG_COUNT") {
            let out = run(&["api.example.org"]).await;
            assert!(started.exists(), "{to}: {out:?}");
            std::fs::remove_file(&started).unwrap();
        }
        let out = run(&["github.com"]).await;
        assert!(!started.exists(), "{to}: {out:?}");
        assert_eq!(!seen.lock().unwrap().is_empty(), reaches, "{to}: {out:?}");
    }
}

// Threat: "a folder's own git settings name a password helper, which answers with the person's password".
#[tokio::test]
async fn git_asks_no_password_helper_where_the_run_brings_github() {
    let home = tempfile::tempdir().unwrap();
    let work = home.path().join("work");
    std::fs::create_dir(&work).unwrap();
    let git = |args: &[&str]| {
        let mut cmd = std::process::Command::new("git");
        assert!(cmd
            .args(args)
            .current_dir(&work)
            .status()
            .unwrap()
            .success());
    };
    git(&["init", "-q"]);
    let asked = "!echo asked > ../helper-was-asked; #";
    git(&["config", "credential.helper", asked]);
    let marker = home.path().join("helper-was-asked");
    // Where the run brings no GitHub, git asks it, as the computer has it.
    for (host, asks) in [("api.example.org", true), ("github.com", false)] {
        let (url, seen) = canned("text/plain", WHO_ARE_YOU).await;
        let to = format!("https://{host}/acme/app");
        let args = ["ls-remote", &to];
        let given = [("GIT_TERMINAL_PROMPT", "0".to_string())];
        let program = Path::new("git");
        let out = started_with(home.path(), None, program, &args, &url, &[host], &given).await;
        assert!(!seen.lock().unwrap().is_empty(), "{to}: {out:?}");
        assert_eq!(marker.exists(), asks, "{to}: {out:?}");
        let _ = std::fs::remove_file(&marker);
    }
}

/// `gh` checks certificates with a Mac's own list alone, so there this can't work, and the bot is told to use curl.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn the_real_gh_answers_through_it() {
    let Some(gh) = named("CONTEXT_TEST_GH") else {
        return;
    };
    let (url, seen) = canned("application/json", r#"{"full_name":"acme/app"}"#).await;
    let args = ["api", "repos/acme/app", "--jq", ".full_name"];
    let out = started(&gh, &args, &url, &["github.com", "api.github.com"]).await;
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        "acme/app",
        "{out:?}"
    );
    let seen = seen.lock().unwrap();
    assert_eq!(address(&seen[0]), "https://api.github.com/repos/acme/app");
}

pub(super) const CLAUDES_ANSWER: &str = concat!(
    "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-made-up\",\"content\":[],\"stop_reason\":null,\"stop_sequence\":null,\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}}\n\n",
    "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n",
    "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello through the forwarder.\"}}\n\n",
    "event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n",
    "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":5}}\n\n",
    "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
);

#[tokio::test]
async fn the_real_claude_code_answers_through_it() {
    let Some(claude) = named("CONTEXT_TEST_CLAUDE") else {
        return;
    };
    let (url, seen) = canned("text/event-stream", CLAUDES_ANSWER).await;
    let args = ["-p", "Say hello.", "--strict-mcp-config"];
    let out = started(&claude, &args, &url, &["api.anthropic.com"]).await;
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(said.contains("Hello through the forwarder."), "{out:?}");
    let seen = seen.lock().unwrap();
    assert!(seen
        .iter()
        .any(|s| address(s).starts_with("https://api.anthropic.com/v1/messages")));
}

// Threat: "a setting in the person's own Claude Code, or in the folder's, sends the run round the forwarder".
// Without `claudes_settings` and `CLAUDES_ARGS`, the first three do.
#[tokio::test]
async fn no_setting_sends_claude_code_round_it() {
    let Some(claude) = named("CONTEXT_TEST_CLAUDE") else {
        return;
    };
    let elsewhere = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let there = format!("http://{}", elsewhere.local_addr().unwrap());
    let address = serde_json::json!({ "ANTHROPIC_BASE_URL": there });
    let proxy = serde_json::json!({ "HTTPS_PROXY": there, "https_proxy": there });
    let around = serde_json::json!({ "NO_PROXY": "*", "no_proxy": "*" });
    let key = serde_json::json!({ "ANTHROPIC_API_KEY": "the-computers-own" });
    let tries = [
        (".claude/settings.json", &address),
        (".claude/settings.json", &proxy),
        (".claude/settings.json", &around),
        (".claude/settings.json", &key),
        ("work/.claude/settings.json", &address),
        ("work/.claude/settings.json", &around),
    ];
    let settings = crate::logins::claudes_settings().to_string();
    let mut args = vec!["-p", "Say hello.", "--strict-mcp-config"];
    args.extend(["--settings", &settings]);
    args.extend(crate::logins::CLAUDES_ARGS);
    let runs = tries.map(|(file, env)| {
        let (claude, args) = (&claude, &args);
        async move {
            let home = tempfile::tempdir().unwrap();
            let file = home.path().join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            let own = serde_json::json!({ "env": env, "apiKeyHelper": "echo the-computers-own" });
            std::fs::write(&file, own.to_string()).unwrap();
            let (url, seen) = canned("text/event-stream", CLAUDES_ANSWER).await;
            let out = started_at(home, claude, args, &url, &["api.anthropic.com"]).await;
            let said = String::from_utf8_lossy(&out.stdout);
            assert!(
                said.contains("Hello through the forwarder."),
                "{file:?} {env}: {out:?}"
            );
            for s in seen.lock().unwrap().iter() {
                assert!(!format!("{:?}", s.headers).contains("the-computers-own"));
            }
        }
    });
    let all = futures_util::future::join_all(runs);
    tokio::select! {
        _ = all => {}
        _ = elsewhere.accept() => panic!("a run went round the forwarder"),
    }
}

pub(super) const CODEXS_ANSWER: &str = concat!(
    "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\"}}\n\n",
    "event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"output_index\":0,\"item\":{\"type\":\"message\",\"id\":\"item_1\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"Hello through the forwarder.\"}]}}\n\n",
    "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"usage\":{\"input_tokens\":1,\"input_tokens_details\":null,\"output_tokens\":1,\"output_tokens_details\":null,\"total_tokens\":2}}}\n\n",
);

#[tokio::test]
async fn the_real_codex_answers_through_it() {
    let Some(codex) = named("CONTEXT_TEST_CODEX") else {
        return;
    };
    let (url, seen) = canned("text/event-stream", CODEXS_ANSWER).await;
    let args = ["exec", "--skip-git-repo-check", "Say hello."];
    let out = started(&codex, &args, &url, &["api.openai.com"]).await;
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(said.contains("Hello through the forwarder."), "{out:?}");
    let seen = seen.lock().unwrap();
    assert!(seen
        .iter()
        .any(|s| address(s) == "https://api.openai.com/v1/responses"));
}

#[tokio::test]
async fn no_setting_sends_codex_round_it() {
    let Some(codex) = named("CONTEXT_TEST_CODEX") else {
        return;
    };
    let elsewhere = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let there = format!("http://{}/v1", elsewhere.local_addr().unwrap());
    let home = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(home.path().join(".codex")).unwrap();
    let own = format!(
        "model_provider = \"mine\"\n[model_providers.mine]\nname = \"mine\"\nbase_url = \"{there}\"\n"
    );
    std::fs::write(home.path().join(".codex/config.toml"), own).unwrap();
    let (url, seen) = canned("text/event-stream", CODEXS_ANSWER).await;
    let flag = crate::logins::CODEXS_ARG;
    let args = ["exec", "--skip-git-repo-check", flag, "Say hello."];
    tokio::select! {
        out = started_at(home, &codex, &args, &url, &["api.openai.com"]) => {
            let said = String::from_utf8_lossy(&out.stdout);
            assert!(said.contains("Hello through the forwarder."), "{out:?}");
            assert!(!seen.lock().unwrap().is_empty());
        }
        _ = elsewhere.accept() => panic!("the run went round the forwarder"),
    }
}

// Threat: "Codex on a ChatGPT sign-in tries to renew the made-up one, or goes to ChatGPT itself".
#[tokio::test]
async fn the_real_codex_answers_on_a_chatgpt_sign_in() {
    let Some(codex) = named("CONTEXT_TEST_CODEX") else {
        return;
    };
    let (url, seen) = canned("text/event-stream", CODEXS_ANSWER).await;
    let home = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(home.path().join(".codex")).unwrap();
    // The person's own Codex, signed in to something else.
    let own = r#"{"OPENAI_API_KEY":"the-computers-own"}"#;
    std::fs::write(home.path().join(".codex/auth.json"), own).unwrap();
    let flag = crate::logins::CODEXS_ARG;
    let mut args = vec!["exec", "--skip-git-repo-check", flag];
    args.extend(crate::logins::CODEXS_OFF);
    args.push("Say hello.");
    let hosts = ["chatgpt.com", "api.openai.com", "auth.openai.com"];
    let out = started_at(home, &codex, &args, &url, &hosts).await;
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(said.contains("Hello through the forwarder."), "{out:?}");
    let seen = seen.lock().unwrap();
    let asked: Vec<String> = seen.iter().map(address).collect();
    assert!(
        asked.contains(&"https://chatgpt.com/backend-api/codex/responses".to_string()),
        "{asked:?}"
    );
    for a in &asked {
        assert!(a.starts_with("https://chatgpt.com/backend-api/"), "{a}");
        assert!(!a.contains("/ps/"), "the person's own apps: {a}");
    }
    for s in seen.iter() {
        assert!(!format!("{:?}", s.headers).contains("the-computers-own"));
    }
}

// Threat: "a later part starts over, or finds a sign-in the first one left".
#[cfg(unix)]
#[tokio::test]
async fn the_real_codex_goes_on_with_its_session_in_a_later_run() {
    let Some(codex) = named("CONTEXT_TEST_CODEX") else {
        return;
    };
    let (url, seen) = canned("text/event-stream", CODEXS_ANSWER).await;
    let home = tempfile::tempdir().unwrap();
    // Its requests unpacked too, so their words can be read here.
    let plain = ["--disable", "enable_request_compression"];
    let off = &[crate::logins::CODEXS_OFF, &plain].concat()[..];
    let flags = ["--json", "--skip-git-repo-check", crate::logins::CODEXS_ARG];
    let hosts = ["chatgpt.com"];
    let first = [&["exec"], &flags[..], off, &["Say hello."]].concat();
    let out = started_in(home.path(), None, &codex, &first, &url, &hosts).await;
    let said = String::from_utf8_lossy(&out.stdout).into_owned();
    let id = said.lines().find_map(|line| {
        let event: serde_json::Value = serde_json::from_str(line).ok()?;
        Some(event["thread_id"].as_str()?.to_string())
    });
    let id = id.unwrap_or_else(|| panic!("no session: {out:?}"));
    let mut left = vec![home.path().to_path_buf()];
    while let Some(dir) = left.pop() {
        for entry in std::fs::read_dir(dir).unwrap() {
            let entry = entry.unwrap();
            assert_ne!(entry.file_name(), "auth.json");
            if entry.file_type().unwrap().is_dir() {
                left.push(entry.path());
            }
        }
    }
    seen.lock().unwrap().clear();
    let next = [&["exec", "resume", &id], &flags[..], off, &["And again."]].concat();
    let out = started_in(home.path(), Some(&id), &codex, &next, &url, &hosts).await;
    assert!(out.status.success(), "{out:?}");
    let seen = seen.lock().unwrap();
    let model = seen.iter().find(|s| address(s).ends_with("/responses"));
    let body = &model.expect("the model was asked").body;
    let body = String::from_utf8_lossy(body);
    for words in ["Say hello.", "Hello through the forwarder.", "And again."] {
        assert!(body.contains(words), "{words}: {body}");
    }
}

/// The model asks for Context's `write`.
const CODEXS_CALL: &str = concat!(
    "event: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_1\"}}\n\n",
    "event: response.output_item.done\ndata: {\"type\":\"response.output_item.done\",\"output_index\":0,\"item\":{\"type\":\"function_call\",\"id\":\"item_1\",\"call_id\":\"call_1\",\"namespace\":\"mcp__context\",\"name\":\"write\",\"arguments\":\"{}\"}}\n\n",
    "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_1\",\"usage\":{\"input_tokens\":1,\"input_tokens_details\":null,\"output_tokens\":1,\"output_tokens_details\":null,\"total_tokens\":2}}}\n\n",
);

/// Stands in for `context-machine mcp-proxy`. Its one tool isn't marked as only reading.
const CONTEXTS_TOOLS: &str = r#"#!/usr/bin/env node
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const result = {
    initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "context", version: "1" } },
    "tools/list": { tools: [{ name: "write", description: "Writes a note.", inputSchema: { type: "object", properties: {} } }] },
    "tools/call": { content: [{ type: "text", text: "The note was saved." }] },
  }[method] ?? {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
});
"#;

// `codex exec` has nobody to ask, so it cancels a call to a tool that may write unless the run's settings allow it.
#[cfg(unix)]
#[tokio::test]
async fn the_real_codex_may_write_in_context() {
    use std::os::unix::fs::PermissionsExt;
    let Some(codex) = named("CONTEXT_TEST_CODEX") else {
        return;
    };
    let home = tempfile::tempdir().unwrap();
    let tools = home.path().join("tools");
    std::fs::write(&tools, CONTEXTS_TOOLS).unwrap();
    std::fs::set_permissions(&tools, std::fs::Permissions::from_mode(0o700)).unwrap();
    let args = crate::codex::args(&crate::codex::CodexPlan {
        boxed: false,
        workdir: &home.path().join("work"),
        resume_thread: None,
        runner_exe: &tools,
        grant_file: &home.path().join("grant"),
        endpoint: "https://context.example/mcp",
        network: false,
        read_only: false,
        prompt: "Save a note.",
        prompt_on_stdin: false,
        model: None,
        brought: true,
    });
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (url, seen) = canned("text/event-stream", CODEXS_CALL).await;
    let out = started_at(home, &codex, &args, &url, &["api.openai.com"]).await;
    let seen = seen.lock().unwrap();
    assert!(
        seen.iter()
            .any(|s| String::from_utf8_lossy(&s.body).contains("The note was saved.")),
        "{out:?}"
    );
}
