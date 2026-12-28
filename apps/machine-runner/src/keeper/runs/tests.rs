use super::*;
use serde_json::json;
use tokio::net::TcpStream;

const CONTEXT: &str = "https://mcp.example.com";

fn table(server: bool) -> (Runs, tempfile::TempDir) {
    let d = tempfile::tempdir().unwrap();
    let state = State::open(Some(d.path().to_path_buf())).unwrap();
    let dial = Dial {
        socket_url: String::new(),
        grant: "cmg_made-up".into(),
        machine_id: "m_1".into(),
    };
    (Runs::new(&state, &dial, CONTEXT, server).unwrap(), d)
}

pub fn assign(run: &str, change: serde_json::Value) -> ServerMsg {
    let mut a = json!({
        "type": "assign", "runId": run, "jobId": "job_1", "part": 1, "tool": "claude", "folder": "~/x",
        "permission": "edits", "brief": "b", "doneWhen": "d",
        "grant": { "token": "run-token", "expiresAt": now_ms() + 60_000, "mcpUrl": "https://mcp.example.com/mcp" },
        "deadline": now_ms() + 60_000, "fromOwner": true, "network": true, "helpers": false, "computerUse": false,
        "logins": { "url": "https://mcp.example.com/machines/out", "hosts": ["api.anthropic.com"], "claude": "sign-in" }
    });
    for (k, v) in change.as_object().unwrap() {
        a[k] = v.clone();
    }
    serde_json::from_value(a).unwrap()
}

fn worker(frame: serde_json::Value) -> RunnerMsg {
    serde_json::from_value(frame).unwrap()
}

pub async fn listens(port: u16) -> bool {
    // An aborted task lets go of its port on the runtime's next turn.
    for _ in 0..50 {
        if TcpStream::connect(("127.0.0.1", port)).await.is_err() {
            return false;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    true
}

// Threat: "the person's account asks for a forwarder of its own". Only what Context assigned opens one.
#[tokio::test]
async fn only_an_assigned_run_with_logins_opens_a_forwarder() {
    let (mut t, _d) = table(false);
    assert_eq!(t.open("run_unknown").await, None);
    t.context_said(&assign("run_none", json!({ "logins": null })));
    assert_eq!(t.open("run_none").await, None, "assigned without logins");
    t.context_said(&assign("run_lent", json!({ "fromOwner": false })));
    assert_eq!(t.open("run_lent").await, None, "not its owner's");
    let elsewhere =
        json!({ "logins": { "url": "https://evil.example/out", "hosts": ["api.anthropic.com"] } });
    t.context_said(&assign("run_elsewhere", elsewhere));
    assert_eq!(t.open("run_elsewhere").await, None, "another address");
    t.context_said(&assign("run_late", json!({ "deadline": now_ms() - 1 })));
    assert_eq!(t.open("run_late").await, None, "past its time limit");
    t.context_said(&assign("run_1", json!({})));
    let open = t.open("run_1").await.expect("this one is fine");
    assert!(listens(open.port).await);
}

#[tokio::test]
async fn each_end_of_a_run_closes_its_forwarder_and_it_never_opens_again() {
    type End = fn(&mut Runs);
    let ends: [(&str, End); 4] = [
        ("its result", |t| {
            t.worker_said(&worker(
                json!({ "type": "result", "runId": "run_1", "outcome": "finished", "wallMs": 1 }),
            ))
        }),
        ("stopped", |t| {
            let cancel = json!({ "type": "cancel", "runId": "run_1", "reason": "stopped" });
            t.context_said(&serde_json::from_value(cancel).unwrap())
        }),
        ("the worker is done with it", |t| t.over("run_1")),
        ("a refusal after it opened", |t| {
            t.worker_said(&worker(
                json!({ "type": "refuse", "runId": "run_1", "code": "busy" }),
            ));
            // Says nothing about an open one; it still opens no second.
            t.over("run_1");
        }),
    ];
    for (name, end) in ends {
        let (mut t, _d) = table(false);
        t.context_said(&assign("run_1", json!({})));
        let open = t.open("run_1").await.unwrap();
        assert_eq!(t.open("run_1").await, None, "{name}: a second one");
        assert!(listens(open.port).await);
        end(&mut t);
        assert!(!listens(open.port).await, "{name}: still open");
        assert_eq!(t.open("run_1").await, None, "{name}: opened again");
        t.context_said(&assign("run_1", json!({})));
        assert_eq!(t.open("run_1").await, None, "{name}: assigned again");
    }
}

#[tokio::test]
async fn a_run_ended_before_it_asked_opens_none_and_a_refused_one_may_come_back() {
    let (mut t, _d) = table(false);
    t.context_said(&assign("run_1", json!({})));
    t.over("run_1");
    assert_eq!(t.open("run_1").await, None);
    t.context_said(&assign("run_2", json!({})));
    t.worker_said(&worker(
        json!({ "type": "refuse", "runId": "run_2", "code": "busy" }),
    ));
    assert_eq!(t.open("run_2").await, None);
    t.context_said(&assign("run_2", json!({})));
    assert!(t.open("run_2").await.is_some());
}

#[tokio::test]
async fn the_time_limit_and_the_end_of_the_keeper_close_them_too() {
    let (mut t, _d) = table(false);
    t.context_said(&assign("run_1", json!({ "deadline": now_ms() + 700 })));
    t.context_said(&assign("run_2", json!({})));
    let (a, b) = (
        t.open("run_1").await.unwrap(),
        t.open("run_2").await.unwrap(),
    );
    tokio::time::sleep(std::time::Duration::from_millis(900)).await;
    assert!(!listens(a.port).await);
    assert!(listens(b.port).await);
    drop(t);
    assert!(!listens(b.port).await);
}

// Threat: "what the keeper answers lets the person's account act as this computer". It gets the run's password, and that
// is the only secret in it.
#[tokio::test]
async fn the_worker_is_told_a_port_a_password_and_a_certificate_and_no_other_secret() {
    let (mut t, d) = table(false);
    t.context_said(&assign("run_1", json!({})));
    let opened = t.open("run_1").await;
    let line = serde_json::to_value(super::super::Local::Logins { ask: 1, opened }).unwrap();
    let names =
        |v: &serde_json::Value| -> Vec<String> { v.as_object().unwrap().keys().cloned().collect() };
    let mut outer = names(&line);
    outer.sort();
    assert_eq!(outer, ["ask", "opened", "say"]);
    let mut inner = names(&line["opened"]);
    inner.sort();
    assert_eq!(inner, ["caPem", "password", "port"]);
    let line = line.to_string();
    let key = std::fs::read_to_string(d.path().join("key")).unwrap();
    for secret in ["cmg_made-up", "run-token", "PRIVATE KEY", key.trim()] {
        assert!(!line.contains(secret), "{secret}");
    }
}

// What it does is `forwarder/tests.rs`'s to show; that it is said is ours. The installed service says it (`guard.rs`).
#[test]
fn a_server_says_so_to_every_forwarder_and_the_rest_is_the_keepers_and_contexts() {
    for server in [true, false] {
        let (t, _d) = table(server);
        let ServerMsg::Assign(a) = assign("run_1", json!({})) else {
            unreachable!()
        };
        let spec = t.spec(
            "run_1",
            (a.logins.unwrap(), a.grant.token, None),
            a.deadline,
        );
        assert_eq!(spec.server, server);
        assert_eq!(
            [&spec.machine_id, &spec.machine_grant, &spec.endpoint],
            ["m_1", "cmg_made-up", CONTEXT]
        );
        assert_eq!(
            [&spec.run_token, &spec.url],
            ["run-token", "https://mcp.example.com/machines/out"]
        );
        assert_eq!(
            (spec.hosts, spec.ends_at_ms),
            (vec!["api.anthropic.com".to_string()], a.deadline)
        );
    }
}

// Threat: "Context takes a run's logins back, and the assignment before still opens them".
#[tokio::test]
async fn a_newer_assignment_takes_back_the_one_before() {
    for newer in [json!({ "logins": null }), json!({ "fromOwner": false })] {
        let (mut t, _d) = table(false);
        t.context_said(&assign("run_1", json!({})));
        t.context_said(&assign("run_1", newer.clone()));
        assert_eq!(t.open("run_1").await, None, "{newer}");
    }
}

// Threat: "the worker, or an assignment read loosely, leaves out the environment's network rule".
#[test]
fn a_forwarder_is_held_to_the_assignments_network_rule() {
    let rules = [
        (json!({ "network": "full", "hosts": ["a.example"] }), None),
        (
            json!({ "network": "none", "hosts": ["a.example"] }),
            Some(vec![]),
        ),
        (
            json!({ "network": "allowlist", "hosts": ["a.example"] }),
            Some(vec!["a.example".to_string()]),
        ),
        (json!({ "network": "allowlist" }), Some(vec![])),
    ];
    for (environment, wanted) in rules {
        let (mut t, _d) = table(true);
        t.context_said(&assign("run_1", json!({ "environment": environment })));
        let Is::Assigned { only, .. } = &t.runs["run_1"].is else {
            panic!("not assigned");
        };
        assert_eq!(*only, wanted, "{environment}");
    }
    // Without one a server opens nothing. A person's own computer is sent none, and holds no run to a rule.
    let (mut t, _d) = table(true);
    t.context_said(&assign("run_1", json!({})));
    assert!(!t.runs.contains_key("run_1"));
    let (mut t, _d) = table(false);
    t.context_said(&assign("run_1", json!({})));
    assert!(matches!(
        &t.runs["run_1"].is,
        Is::Assigned { only: None, .. }
    ));
}
