//! The programs a run really uses, started as a run is, against a stand-in Context.
//!
//! `CONTEXT_TEST_CLAUDE` and `CONTEXT_TEST_CODEX` name the ones to try; curl and git are tried everywhere.

use super::*;
use crate::logins::{Held, RunEnv};
use crate::protocol::{LoginKind, Logins};
use std::path::Path;
use std::process::Output;

/// A stand-in Context that gives every request the same whole answer.
async fn canned(kind: &'static str, body: &'static str) -> (String, Arc<Mutex<Vec<Seen>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/machines/out", listener.local_addr().unwrap());
    let seen: Arc<Mutex<Vec<Seen>>> = Arc::default();
    let kept = seen.clone();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let kept = kept.clone();
            let service = hyper::service::service_fn(move |req: Request<Incoming>| {
                let kept = kept.clone();
                async move {
                    let (head, b) = req.into_parts();
                    let b = b.collect().await?.to_bytes().to_vec();
                    kept.lock().unwrap().push(Seen {
                        method: head.method.to_string(),
                        headers: head.headers,
                        body: b,
                    });
                    let mut r = Response::new(http_body_util::Full::new(Bytes::from_static(
                        body.as_bytes(),
                    )));
                    let h = r.headers_mut();
                    h.insert("x-context-out", HeaderValue::from_static("used"));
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

/// Runs a program as a run is started, with a home of its own that is signed in to nothing.
async fn started(program: &Path, args: &[&str], url: &str, hosts: &[&str]) -> Output {
    let home = tempfile::tempdir().unwrap();
    let mut s = spec(url);
    s.hosts = hosts.iter().map(|h| h.to_string()).collect();
    let forwarder = open(s).await.unwrap();
    let held = Held {
        opened: forwarder.opened().clone(),
        closes: Box::new(forwarder),
    };
    let logins = Logins {
        url: url.into(),
        hosts: vec![],
        claude: Some(LoginKind::SignIn),
        codex: Some(LoginKind::Key),
    };
    let env = RunEnv::new(held, &logins, home.path()).unwrap();
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("HOME", home.path())
        .current_dir(home.path())
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    env.apply(&mut cmd);
    tokio::time::timeout(Duration::from_secs(50), cmd.output())
        .await
        .expect("the program ended")
        .unwrap()
}

fn address(seen: &Seen) -> String {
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
async fn curl_and_git_trust_the_forwarder() {
    let (url, seen) = canned("text/plain", "hello from the website").await;
    let to = format!("https://{HOST}/some/path");
    let curl = started(Path::new("curl"), &["-sS", &to], &url, &[HOST]).await;
    assert_eq!(
        String::from_utf8_lossy(&curl.stdout),
        "hello from the website",
        "{curl:?}"
    );
    // It finds no repository there; that it asked is what is tested.
    let git = started(Path::new("git"), &["ls-remote", &to], &url, &[HOST]).await;
    let seen = seen.lock().unwrap();
    assert_eq!(address(&seen[0]), to);
    assert!(
        address(&seen[1]).starts_with(&format!("{to}/info/refs")),
        "{git:?}"
    );
}

const CLAUDES_ANSWER: &str = concat!(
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

const CODEXS_ANSWER: &str = concat!(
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
