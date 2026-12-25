//! What stops the runner for good: the app that started it, and the gateway's goodbye.

use super::*;

/// A force quit gives the app no chance to stop its runner, and Tex would go on working on that computer with nothing
/// there to turn it off. The system still closes the app's end of the pipe.
#[tokio::test]
async fn the_runner_and_its_job_end_with_the_app() {
    let r = rig();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    // The stand-in app: a process that holds the pipe and does nothing else.
    let mut app = std::process::Command::new("sleep")
        .arg("300")
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut runner = runner_command(&r, l.local_addr().unwrap().port(), &r.root.join("work"))
        .arg("--stop-with-stdin")
        .stdin(app.stdout.take().unwrap())
        .spawn()
        .unwrap();
    let (mut ws, _) = accept(&r, &l, &[]).await;
    send(
        &mut ws,
        assignment("run_q", "job_q", &r.repo, "work sleep:60"),
    )
    .await;
    let noted = r.log.with_extension("pid");
    let job = loop {
        let pid = std::fs::read_to_string(&noted).unwrap_or_default();
        if let Ok(pid) = pid.trim().parse::<i32>() {
            break pid;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    assert!(runner.try_wait().unwrap().is_none(), "it ran with the app");
    assert_eq!(unsafe { libc::kill(job, 0) }, 0);

    app.kill().unwrap(); // SIGKILL
    app.wait().unwrap();
    let status = tokio::time::timeout(Duration::from_secs(9), runner.wait())
        .await
        .expect("the runner stopped");
    assert_eq!(status.unwrap().code(), Some(0));
    let end = std::time::Instant::now() + Duration::from_secs(5);
    while unsafe { libc::kill(job, 0) } == 0 {
        assert!(std::time::Instant::now() < end, "the job is still running");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

// The Mac app forgets its stored grant only when the runner exits 3
// (`EXIT_GRANT_REFUSED`, apps/desktop/src/main/machineRunner.ts).
#[tokio::test]
async fn a_revoked_grant_exits_3_and_no_other_goodbye_does() {
    for (reason, code, grant_kept) in [("revoked", 3, false), ("replaced", 5, true)] {
        let r = rig();
        let kept = r.state.join("codex-sessions/one");
        std::fs::create_dir_all(&kept).unwrap();
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut runner = start_runner(&r, l.local_addr().unwrap().port());
        let (mut ws, _) = accept(&r, &l, &[]).await;
        send(&mut ws, json!({ "type": "goodbye", "reason": reason })).await;
        let status = tokio::time::timeout(Duration::from_secs(20), runner.wait())
            .await
            .expect("the runner stops on a goodbye")
            .unwrap();
        assert_eq!(status.code(), Some(code), "{reason}");
        assert_eq!(r.state.join("grant").exists(), grant_kept, "{reason}");
        assert_eq!(kept.exists(), grant_kept, "{reason}");
    }
}
