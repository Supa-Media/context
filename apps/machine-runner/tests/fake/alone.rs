//! A runner without the system service: its key is in the same account as the runs.

use super::*;

// Threat: "a bot runs beside this computer's key". Without the system service the runner offers no bots, turns or
// helpers, and refuses each when it is sent all the same. The owner's ordinary jobs go on.
#[tokio::test]
async fn without_the_system_service_a_runner_offers_no_bots_and_refuses_them() {
    let r = rig();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let _runner = runner_command(&r, port, &r.root.join("work"))
        .spawn()
        .unwrap();
    let (mut ws, hello) = accept(&r, &l, &[]).await;
    for fact in ["botRuns", "turnRuns", "helperRuns"] {
        assert!(hello["facts"][fact].is_null(), "{fact}: {hello}");
    }
    for kind in ["bot", "turn", "helper"] {
        let mut a = bot_assignment(&format!("run_{kind}"), "bot_1", "hello");
        a["kind"] = json!(kind);
        a["fromOwner"] = json!(true);
        if kind != "bot" {
            a["system"] = json!("words");
        }
        send(&mut ws, a).await;
        let refused = tokio::time::timeout(Duration::from_secs(10), next(&mut ws, "refuse"))
            .await
            .unwrap_or_else(|_| panic!("a {kind} was taken"));
        assert_eq!(refused["code"], "not_ready", "{kind}");
    }
    send(&mut ws, assignment("run_own", "job_1", &r.repo, "say hi")).await;
    next(&mut ws, "accept").await;
    next(&mut ws, "result").await;
}

// Threat: "an update run with sudo, where HOME is still the person's, opens a folder a bot can point elsewhere".
#[test]
fn an_update_opens_no_folder_of_the_persons() {
    use std::os::unix::fs::PermissionsExt;
    let home = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    std::fs::set_permissions(elsewhere.path(), PermissionsExt::from_mode(0o755)).unwrap();
    let state = home.path().join(".context-machine");
    std::fs::create_dir(&state).unwrap();
    std::fs::set_permissions(&state, PermissionsExt::from_mode(0o755)).unwrap();
    std::os::unix::fs::symlink(elsewhere.path(), state.join("runs")).unwrap();
    // No way out, so it gets no further than asking for the newest release.
    let done = std::process::Command::new(env!("CARGO_BIN_EXE_context-machine"))
        .arg("update")
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .env("HOME", home.path())
        .env("HTTPS_PROXY", "http://127.0.0.1:1")
        .output()
        .unwrap();
    assert!(!done.status.success(), "it had no way to ask");
    assert_eq!((mode(&state), mode(elsewhere.path())), (0o755, 0o755));
}
