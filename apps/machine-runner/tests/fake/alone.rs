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
