//! A turn (docs/decisions/app-and-console/node-runs.md) against the real Claude Code and the scripted model: what the
//! model is told, a message that lands while it works, and a session that is not there.

use super::*;

fn turn_of(run: &str, job: &str, brief: &str) -> Value {
    let mut a = bot_assignment(run, job, brief);
    a["kind"] = json!("turn");
    a["fromOwner"] = json!(true);
    // Longer than one argument may be on Linux.
    a["system"] = json!(format!("WHO-YOU-ARE {}", "x".repeat(150_000)));
    a
}

#[tokio::test]
async fn the_real_tool_reads_a_turns_words_and_a_message_while_it_works() {
    let Some(real) = real_claude() else { return };
    let r = rig();
    let model = Model::start().await;
    let home = r.root.join("home");
    let work = home.join("work");
    std::fs::create_dir_all(&work).unwrap();
    sign_in(&r, &model, &real);
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let path = format!("{}:{}", r.bin.display(), std::env::var("PATH").unwrap());
    let mut runner = start(&r, port, &home, &work, &path);
    let (mut ws, _) = accept(&r, &l, &[]).await;

    model.script(vec![bash("sleep 3; echo slept".into())]);
    send(&mut ws, turn_of("run_r1", "turn_r1", "FIRST-WORDS")).await;
    next(&mut ws, "step").await;
    send(&mut ws, json!({"type":"message","runId":"run_r1","messageId":"m1","kind":"note","from":"the person","text":"LATER-WORDS","ack":true})).await;
    assert_eq!(next(&mut ws, "delivered").await["state"], "written");
    let result = next(&mut ws, "result").await;
    assert_eq!(result["outcome"], "finished", "{result}");
    let told = model.all();
    for words in ["WHO-YOU-ARE", "FIRST-WORDS", "LATER-WORDS"] {
        assert!(told.contains(words), "the model never saw {words}");
    }

    // The same conversation carries on, told only what is new.
    model.script(vec![]);
    let mut b = turn_of("run_r2", "turn_r2", "NEXT-DAY");
    b["resumeSession"] = result["session"].clone();
    send(&mut ws, b).await;
    let again = next(&mut ws, "result").await;
    assert_eq!(again["outcome"], "finished", "{again}");
    let told = model.all();
    assert!(told.contains("FIRST-WORDS") && told.contains("NEXT-DAY"));

    // A conversation this computer never had is said so, not started afresh.
    let mut c = turn_of("run_r3", "turn_r3", "hello");
    c["resumeSession"] = json!("0b0b0b0b-0000-4000-8000-000000000000");
    send(&mut ws, c).await;
    let gone = next(&mut ws, "result").await;
    assert_eq!(gone["error"], "sessionGone", "{gone}");

    // An interrupt stops the step it is on, and the same run reads the words next.
    model.script(vec![bash("sleep 25; echo slept".into())]);
    send(&mut ws, turn_of("run_r4", "turn_r4", "SLOW-WORK")).await;
    next(&mut ws, "step").await;
    let started = std::time::Instant::now();
    send(&mut ws, json!({"type":"interrupt","runId":"run_r4","messageId":"m2","from":"the person","text":"STOP-THAT","ack":true})).await;
    assert_eq!(next(&mut ws, "delivered").await["state"], "queued");
    assert_eq!(next(&mut ws, "delivered").await["state"], "written");
    let result = next(&mut ws, "result").await;
    assert_eq!(result["outcome"], "finished", "{result}");
    assert!(started.elapsed() < Duration::from_secs(20));
    assert!(model.all().contains("STOP-THAT"));
    let _ = runner.kill().await;
}
