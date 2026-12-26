//! Codex on its environment's ChatGPT sign-in in a real box, as the run's own tool and beside Claude.

use super::*;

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

// Seen on the first server: a bot on Claude couldn't start Codex, and half a gigabyte stayed after each of its runs.
#[tokio::test(flavor = "multi_thread")]
async fn a_bot_on_claude_can_start_codex_and_its_files_go_with_its_box() {
    if !wanted() {
        return;
    }
    let (_d, state) = server().await;
    let (url, _seen) = canned("text/event-stream", CODEXS_ANSWER).await;
    let more = serde_json::json!({ "tool": "claude", "chatgpt": true });
    let r = run(&state, "run_both", &url, more).await;
    let args = codexs(&r, None, "Say hello.");
    let out = r.says("codex", &words(&args)).await;
    let said = String::from_utf8_lossy(&out.stdout).to_string();
    assert!(said.contains("Hello through the forwarder."), "{out:?}");
    r.sh("mkdir -p ~/.npm ~/work/code && echo x > ~/.npm/a && echo x > ~/work/code/b")
        .await;
    let homes = state.dir.join("boxes");
    r.boxed.close().await;
    let left = |dir: &Path| {
        std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect::<Vec<_>>()
    };
    assert_eq!(left(&homes.join("run_both")), ["home"]);
    let home = left(&homes.join("run_both/home"));
    assert!(
        home.iter()
            .all(|name| name == ".claude" || name == ".codex"),
        "{home:?}"
    );
}
