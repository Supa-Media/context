//! Turns and helpers (docs/decisions/app-and-console/node-runs.md) against the stand-in tools: how each is started,
//! told something, asked after and replaced, and what is never done twice.

use super::*;

const PRIVATE: &str = "Things only the person's chat knows.";

fn node(kind: &str, run: &str, job: &str, part: u32, brief: &str) -> Value {
    let mut a = assignment(run, job, Path::new("@work"), brief);
    a["folder"] = json!("@work");
    a["kind"] = json!(kind);
    a["part"] = json!(part);
    a["system"] = json!(PRIVATE);
    a.as_object_mut().unwrap().remove("repo");
    a
}

fn message(run: &str, id: &str, text: &str) -> Value {
    json!({"type":"message","runId":run,"messageId":id,"kind":"note","from":"the person","text":text,"ack":true})
}

fn log(r: &Rig, ext: &str) -> String {
    std::fs::read_to_string(r.log.with_extension(ext)).unwrap_or_default()
}

/// Everything until this kind of message, itself last.
async fn until(ws: &mut Ws, kind: &str) -> Vec<Value> {
    let mut all = vec![];
    // For the whole wait: the runner reports its status now and then, so a wait for each frame would never end.
    let end = tokio::time::Instant::now() + Duration::from_secs(30);
    loop {
        let msg = tokio::time::timeout_at(end, ws.next())
            .await
            .unwrap_or_else(|_| panic!("waiting for {kind}"))
            .unwrap()
            .unwrap();
        let Message::Text(t) = msg else { continue };
        let v: Value = serde_json::from_str(&t).unwrap();
        let last = v["type"] == kind;
        all.push(v);
        if last {
            return all;
        }
    }
}

#[tokio::test]
async fn a_turn_keeps_its_words_out_of_the_arguments_and_leaves_none_behind() {
    let r = rig();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut runner = start_runner(&r, l.local_addr().unwrap().port());
    let (mut ws, hello) = accept(&r, &l, &[]).await;
    // What tells the workspace object it may send each of these.
    for fact in ["turnRuns", "helperRuns", "messageAcks", "runChecks"] {
        assert_eq!(hello["facts"][fact], true, "{hello}");
    }
    send(&mut ws, node("turn", "run_t1", "turn_1", 1, "hi sleep:2")).await;
    next(&mut ws, "accept").await;
    next(&mut ws, "step").await;
    let file = r.state.join("runs/run_t1/system.md");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), PRIVATE);
    assert_eq!(
        std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let argv = log(&r, "argv");
    assert!(argv.contains("--append-system-prompt-file\n"), "{argv}");
    assert!(
        !argv.contains(PRIVATE) && !argv.contains("sleep:2"),
        "{argv}"
    );
    let result = next(&mut ws, "result").await;
    assert_eq!(result["outcome"], "finished", "{result}");
    assert!(!file.exists(), "the person's words were left behind");

    // A resumed turn is told what is new, not to carry on.
    let mut again = node("turn", "run_t2", "turn_2", 1, "and another thing");
    again["resumeSession"] = result["session"].clone();
    send(&mut ws, again).await;
    next(&mut ws, "result").await;
    assert!(log(&r, "argv").contains("--resume\n"));
    assert!(log(&r, "first").contains("and another thing"));

    // The person whose computer this is did not ask: nothing starts, whatever it calls itself.
    for kind in ["turn", "helper"] {
        let mut a = node(
            kind,
            &format!("run_x_{kind}"),
            "other_1",
            1,
            "read their files",
        );
        a["fromOwner"] = json!(false);
        send(&mut ws, a).await;
        assert_eq!(next(&mut ws, "refuse").await["code"], "rule");
    }
    // A bot's helper from somebody else is refused where it can't be held to a folder, as its bot would be.
    let mut a = node("helper", "run_xb", "other_2", 1, "read their files");
    a["fromOwner"] = json!(false);
    a["forBot"] = json!(true);
    send(&mut ws, a).await;
    assert_eq!(next(&mut ws, "refuse").await["code"], "not_ready");
    // Only asked its version, never started on the brief.
    assert!(!log(&r, "first").contains("read their files"));
    assert_eq!(log(&r, "argv").trim(), "--version");
    let _ = runner.kill().await;
}

#[tokio::test]
async fn a_message_is_answered_for_and_never_taken_twice() {
    let r = rig();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    // Counts what reaches it.
    let counting = FAKE_CLAUDE.replace(
        "extra=\"$line\"; done",
        "extra=\"$line\"; echo \"$line\" >> \"$FAKE_LOG.mail\"; done",
    );
    std::fs::write(r.bin.join("claude"), counting).unwrap();
    // Started after that: it asks the tool at once whether it is signed in.
    let mut runner = start_runner(&r, l.local_addr().unwrap().port());
    let (mut ws, _) = accept(&r, &l, &[]).await;
    send(&mut ws, node("turn", "run_m1", "turn_m", 1, "work sleep:3")).await;
    next(&mut ws, "step").await;
    for _ in 0..2 {
        send(&mut ws, message("run_m1", "msg_1", "also the blue one")).await;
        let d = next(&mut ws, "delivered").await;
        assert_eq!(
            (
                d["runId"].as_str(),
                d["messageId"].as_str(),
                d["state"].as_str()
            ),
            (Some("run_m1"), Some("msg_1"), Some("written")),
            "{d}"
        );
    }
    // Asked after: alive, and how long the tool has said nothing.
    send(
        &mut ws,
        json!({"type":"checkRun","runId":"run_m1","askId":"ask_1"}),
    )
    .await;
    let s = next(&mut ws, "runState").await;
    assert_eq!(
        (s["askId"].as_str(), s["state"].as_str()),
        (Some("ask_1"), Some("running")),
        "{s}"
    );
    assert!(s["idleMs"].as_u64().is_some(), "{s}");
    next(&mut ws, "result").await;
    let mail = log(&r, "mail");
    assert_eq!(mail.matches("also the blue one").count(), 1, "{mail}");
    // Their own words, not some other agent's.
    assert!(mail.contains("[From the person]") && !mail.contains("agent"));

    // The run is over: said so, for a message and for a question, and the result goes again.
    tokio::time::sleep(Duration::from_millis(300)).await;
    send(&mut ws, message("run_m1", "msg_2", "too late")).await;
    assert_eq!(next(&mut ws, "delivered").await["state"], "gone");
    send(
        &mut ws,
        json!({"type":"checkRun","runId":"run_m1","askId":"ask_2"}),
    )
    .await;
    assert_eq!(next(&mut ws, "runState").await["state"], "ended");
    assert_eq!(next(&mut ws, "result").await["runId"], "run_m1");
    // A run this computer never had, and an id that is no id.
    for id in ["run_never", "../run_m1"] {
        send(
            &mut ws,
            json!({"type":"checkRun","runId":id,"askId":"ask_3"}),
        )
        .await;
        assert_eq!(next(&mut ws, "runState").await["state"], "unknown", "{id}");
    }
    let _ = runner.kill().await;
}

#[tokio::test]
async fn a_newer_part_ends_the_older_one_before_it_starts() {
    let r = rig();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut runner = start_runner(&r, l.local_addr().unwrap().port());
    let (mut ws, _) = accept(&r, &l, &[]).await;
    send(&mut ws, node("turn", "run_o1", "turn_o", 1, "one sleep:20")).await;
    send(
        &mut ws,
        node("turn", "run_p1", "turn_p", 1, "other sleep:3"),
    )
    .await;
    next(&mut ws, "accept").await;
    next(&mut ws, "accept").await;
    let started = std::time::Instant::now();
    send(&mut ws, node("turn", "run_o2", "turn_o", 2, "two")).await;
    let seen = until(&mut ws, "accept").await;
    assert_eq!(seen.last().unwrap()["runId"], "run_o2");
    // The older one's end is said first, and it ended because it was stopped.
    let old = seen
        .iter()
        .find(|v| v["type"] == "result" && v["runId"] == "run_o1")
        .expect("the older part ended first");
    assert_eq!(old["outcome"], "cancelled", "{old}");
    assert!(started.elapsed() < Duration::from_secs(10));
    // The other turn was let be.
    let mut done = vec![];
    while done.len() < 2 {
        let v = next(&mut ws, "result").await;
        assert_eq!(v["outcome"], "finished", "{v}");
        done.push(v["runId"].as_str().unwrap().to_string());
    }
    done.sort();
    assert_eq!(done, ["run_o2", "run_p1"]);
    let _ = runner.kill().await;
}

/// A stand-in `codex`: keeps its arguments and what it read, and says a thread it never had is gone the way
/// codex-cli 0.180 does.
const FAKE_CODEX: &str = r#"#!/bin/bash
if [ "$1" = "login" ]; then echo "Logged in"; exit 0; fi
if [ "$1" != "exec" ]; then exit 0; fi
printf '%s\n' "$@" > "$FAKE_LOG.codex-argv"
cat >> "$FAKE_LOG.codex-in"; echo >> "$FAKE_LOG.codex-in"
if [ "$3" = "th_gone" ]; then echo "Error: thread/resume: thread/resume failed: no rollout found for thread id th_gone (code -32600)" >&2; exit 1; fi
echo '{"type":"thread.started","thread_id":"th_1"}'
[ "$2" = "resume" ] || sleep 3
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":7}}'
"#;

#[tokio::test]
async fn codex_reads_a_turn_from_stdin_and_a_message_after_its_step() {
    let r = rig();
    let codex = r.bin.join("codex");
    std::fs::write(&codex, FAKE_CODEX).unwrap();
    std::fs::set_permissions(&codex, std::fs::Permissions::from_mode(0o755)).unwrap();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut runner = start_runner(&r, l.local_addr().unwrap().port());
    let (mut ws, _) = accept(&r, &l, &[]).await;
    let mut both = rules(&r);
    both["tools"] = json!(["claude", "codex"]);
    send(&mut ws, json!({ "type": "rules", "rules": both })).await;

    let mut a = node("turn", "run_c1", "turn_c", 1, "what's on today?");
    a["tool"] = json!("codex");
    send(&mut ws, a.clone()).await;
    next(&mut ws, "session").await;
    let argv = log(&r, "codex-argv");
    assert!(argv.ends_with("\n-\n"), "{argv}");
    assert!(!argv.contains(PRIVATE) && !argv.contains("today"), "{argv}");
    // Codex reads nothing while it works: held, then in its next step.
    send(&mut ws, message("run_c1", "msg_1", "and tomorrow")).await;
    assert_eq!(next(&mut ws, "delivered").await["state"], "queued");
    send(&mut ws, message("run_c1", "msg_1", "and tomorrow")).await;
    assert_eq!(next(&mut ws, "delivered").await["state"], "queued");
    assert_eq!(next(&mut ws, "delivered").await["state"], "written");
    let result = next(&mut ws, "result").await;
    assert_eq!(result["outcome"], "finished", "{result}");
    let read = log(&r, "codex-in");
    assert!(read.contains(PRIVATE) && read.contains("today"), "{read}");
    assert_eq!(read.matches("and tomorrow").count(), 1, "{read}");

    // A thread that is not on this computer is said plainly, so the caller can start a new one.
    a["runId"] = json!("run_c2");
    a["jobId"] = json!("turn_c2");
    a["resumeSession"] = json!("th_gone");
    send(&mut ws, a).await;
    let result = next(&mut ws, "result").await;
    assert_eq!(
        (result["outcome"].as_str(), result["error"].as_str()),
        (Some("failed"), Some("sessionGone")),
        "{result}"
    );
    let _ = runner.kill().await;
}

#[tokio::test]
async fn a_silent_command_that_works_is_not_taken_for_a_stuck_one() {
    for (busy, command) in [
        // Bash alone: a Mac has no `timeout`.
        (
            true,
            r#"end=$((SECONDS + secs)); while [ "$SECONDS" -lt "$end" ]; do :; done"#,
        ),
        (false, r#"sleep "$secs""#),
    ] {
        let r = rig();
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let fake = FAKE_CLAUDE.replace(r#"sleep "$secs""#, command);
        std::fs::write(r.bin.join("claude"), fake).unwrap();
        // Started after that: it asks the tool at once whether it is signed in.
        let mut runner = start_runner(&r, l.local_addr().unwrap().port());
        let (mut ws, _) = accept(&r, &l, &[]).await;
        send(
            &mut ws,
            node("helper", "run_w1", "thread_w", 1, "test sleep:4"),
        )
        .await;
        next(&mut ws, "step").await;
        tokio::time::sleep(Duration::from_secs(2)).await;
        send(
            &mut ws,
            json!({"type":"checkRun","runId":"run_w1","askId":"ask_w"}),
        )
        .await;
        let seen = until(&mut ws, "runState").await;
        let said = seen
            .iter()
            .any(|v| v["type"] == "usage" && v["busy"] == true);
        assert_eq!(said, busy, "{seen:?}");
        let idle = seen.last().unwrap()["idleMs"].as_u64().unwrap();
        assert_eq!(idle < 1_000, busy, "{idle}");
        let _ = runner.kill().await;
    }
}

#[tokio::test]
async fn a_failed_call_is_said_with_the_result_and_only_for_a_turn_or_a_helper() {
    let calls = r#"echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"w1","name":"mcp__context__write","input":{"id":"a.md"}},{"type":"tool_use","id":"f1","name":"mcp__context__fetch","input":{"id":"a.md"}},{"type":"tool_use","id":"f2","name":"mcp__context__fetch","input":{"id":"b.md"}}]}}'
echo '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"w1","is_error":true,"content":"PRIVATE"},{"type":"tool_result","tool_use_id":"f1","is_error":true,"content":"PRIVATE"},{"type":"tool_result","tool_use_id":"f2","content":"ok"}]}}'
res="all done""#;
    let r = rig();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let fake = FAKE_CLAUDE.replacen(r#"res="all done""#, calls, 1);
    std::fs::write(r.bin.join("claude"), fake).unwrap();
    // Started after that: it asks the tool at once whether it is signed in.
    let mut runner = start_runner(&r, l.local_addr().unwrap().port());
    let (mut ws, _) = accept(&r, &l, &[]).await;
    send(&mut ws, node("turn", "run_f1", "turn_f", 1, "save it")).await;
    let seen = until(&mut ws, "result").await;
    let result = seen.last().unwrap();
    let seq = |action: &str| {
        let step = seen.iter().find(|v| v["action"] == action).unwrap();
        step["seq"].clone()
    };
    assert_eq!(
        result["failedSteps"],
        json!([seq("write"), seq("fetch")]),
        "{result}"
    );
    // One fetch worked, so only the save is named.
    assert_eq!(
        result["failedCalls"],
        json!([{"tool":"context","action":"write"}])
    );
    assert!(seen.iter().all(|v| !v.to_string().contains("PRIVATE")));

    // An ordinary job's result is as it was.
    send(
        &mut ws,
        assignment("run_f2", "job_f", &r.repo, "fix the test"),
    )
    .await;
    let result = next(&mut ws, "result").await;
    assert_eq!(result["runId"], "run_f2", "{result}");
    assert!(
        result.get("failedSteps").is_none() && result.get("failedCalls").is_none(),
        "{result}"
    );
    let _ = runner.kill().await;
}
