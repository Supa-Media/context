use super::*;

fn machine(dir: &std::path::Path) -> (Machine, mpsc::Receiver<RunnerMsg>) {
    let state = State::open(Some(dir.to_path_buf())).unwrap();
    let facts: MachineFacts = serde_json::from_value(serde_json::json!({
        "os": "linux", "arch": "x86_64", "memoryMb": 16000, "cores": 8, "tools": []
    }))
    .unwrap();
    let (tx, rx) = mpsc::channel(8);
    (
        Machine::new(state, facts, tx, PathBuf::from("/bin/true"), "box".into()),
        rx,
    )
}

/// Health reporting needs the runner's own flag, the current connection's welcome capability, and a sample.
#[tokio::test]
async fn health_v1_needs_both_flags_and_the_connection_capability() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("local.json"), r#"{"healthReports": true}"#).unwrap();
    let (m, _out) = machine(dir.path());
    m.tick_health().await;
    assert!(
        m.health.lock().await.latest().is_none(),
        "sampling stops while the connection has no health capability"
    );
    let plain = m.status().await;
    assert!(plain.health_v1.is_none());
    assert!(
        plain.load.is_none(),
        "new status fields wait for the capability"
    );
    assert!(plain.free_disk_mb.is_none());
    m.handle(ServerMsg::Welcome(Welcome {
        machine_id: "mch_1".into(),
        name: None,
        rules: Rules::default(),
        keep_runs: vec![],
        health_status_v1: Some(true),
    }))
    .await;
    let granted = m.status().await;
    assert!(
        granted.health_v1.is_some(),
        "the welcome takes the first sample"
    );
    assert!(granted.free_disk_mb.is_some());
    // A welcome from an older server, without the field, turns the permission off and restores the base shape.
    m.handle(ServerMsg::Welcome(Welcome {
        machine_id: "mch_1".into(),
        name: None,
        rules: Rules::default(),
        keep_runs: vec![],
        health_status_v1: None,
    }))
    .await;
    let legacy = m.status().await;
    assert!(legacy.health_v1.is_none());
    assert!(legacy.load.is_none());
    assert!(legacy.free_disk_mb.is_none());
    // The runner's own flag off sends no healthV1 even after a capable welcome.
    std::fs::write(dir.path().join("local.json"), r#"{"healthReports": false}"#).unwrap();
    m.set_health_grant(true);
    m.tick_health().await;
    assert!(m.status().await.health_v1.is_none());
}

/// An old strict server rejects unknown status fields, so without its capability the status keeps the base shape.
#[tokio::test]
async fn a_status_without_the_capability_keeps_the_base_shape() {
    let dir = tempfile::tempdir().unwrap();
    let (m, _out) = machine(dir.path());
    let value = serde_json::to_value(m.status().await).unwrap();
    for key in ["load", "freeDiskMb", "healthV1"] {
        assert!(
            value.get(key).is_none(),
            "{key} must be absent without the healthStatusV1 capability"
        );
    }
    m.handle(ServerMsg::Welcome(Welcome {
        machine_id: "mch_1".into(),
        name: None,
        rules: Rules::default(),
        keep_runs: vec![],
        health_status_v1: None,
    }))
    .await;
    let value = serde_json::to_value(m.status().await).unwrap();
    for key in ["load", "freeDiskMb", "healthV1"] {
        assert!(
            value.get(key).is_none(),
            "{key} must stay absent for an old server"
        );
    }
}

/// A limit only stops new work: a run already going is not cancelled when
/// the rule turns to `away` or `never` under it.
#[tokio::test]
async fn a_when_rule_never_stops_a_run_that_has_started() {
    let dir = tempfile::tempdir().unwrap();
    let (m, mut out) = machine(dir.path());
    let (run_tx, mut run_rx) = mpsc::channel(4);
    m.inner.lock().await.running.insert("run_1".into(), run_tx);
    for when in [When::Away, When::Never] {
        let rules = Rules {
            when: Some(when),
            ..Rules::default()
        };
        assert_eq!(
            m.handle(ServerMsg::Rules(RulesChanged { rules })).await,
            Stop::No
        );
        let inner = m.inner.lock().await;
        assert_eq!(inner.rules.when(), when);
        assert!(inner.running.contains_key("run_1"), "{when:?}");
    }
    assert!(run_rx.try_recv().is_err(), "the run was sent nothing");
    assert!(out.try_recv().is_err(), "nothing was reported about it");
}

/// The rule the gateway sent is the one a later assignment meets.
#[tokio::test]
async fn never_refuses_the_next_assignment_with_rule() {
    let dir = tempfile::tempdir().unwrap();
    let (m, mut out) = machine(dir.path());
    let rules = Rules {
        when: Some(When::Never),
        tools: vec![Tool::Claude],
        ..Rules::default()
    };
    m.handle(ServerMsg::Rules(RulesChanged { rules })).await;
    let a: Assign = serde_json::from_value(serde_json::json!({
        "runId": "run_2", "jobId": "bot_1", "part": 1, "tool": "claude", "folder": "@work", "permission": "full",
        "brief": "b", "doneWhen": "", "grant": { "token": "t", "expiresAt": 1, "mcpUrl": "https://context.example/mcp" },
        "deadline": now_ms() + 60_000, "fromOwner": true, "network": true, "helpers": false, "computerUse": false,
        "kind": "bot"
    }))
    .unwrap();
    m.handle(ServerMsg::Assign(Box::new(a))).await;
    match out.try_recv().unwrap() {
        RunnerMsg::Refuse(r) => {
            assert_eq!((r.run_id.as_str(), r.code), ("run_2", RefusalCode::Rule))
        }
        other => panic!("{other:?}"),
    }
    assert!(m.inner.lock().await.running.is_empty());
}

/// What the stand-in podman was asked, a line a call. Each call writes its own file: two at once tear a shared one.
#[cfg(unix)]
fn asked(dir: &std::path::Path) -> String {
    let calls = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path());
    let calls = calls.filter(|p| p.file_stem().is_some_and(|n| n == "asked"));
    calls.map(|p| std::fs::read_to_string(p).unwrap()).collect()
}

/// A server, and a stand-in podman that writes down what it is asked and answers as Claude Code would in a box.
#[cfg(unix)]
async fn server(dir: &std::path::Path) -> (Machine, mpsc::Receiver<RunnerMsg>) {
    use std::os::unix::fs::PermissionsExt;
    let podman = dir.join("podman");
    let script = format!(
        r#"#!/bin/sh
echo "$@" > "{}.$$"
[ "$1" = run ] && echo '{{"type":"result","subtype":"success","is_error":false,"result":"from the box"}}'
exit 0
"#,
        dir.join("asked").display()
    );
    std::fs::write(&podman, script).unwrap();
    std::fs::set_permissions(&podman, std::fs::Permissions::from_mode(0o755)).unwrap();
    crate::boxes::STAND_IN.with(|s| *s.borrow_mut() = Some(podman));
    let (mut m, rx) = machine(&dir.join("state"));
    (m.key_apart, m.by_keeper) = (true, true);
    m.room = Some(Room::of(64_000));
    m.logins = Some(std::sync::Arc::new(|_| {
        Box::pin(async {
            Ok(crate::logins::Held {
                opened: crate::forwarder::Opened {
                    port: 4321,
                    password: "made-up-password".into(),
                    ca_pem: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n".into(),
                },
                closes: Box::new(()),
            })
        })
    }));
    let rules = Rules {
        tools: vec![Tool::Claude, Tool::Codex],
        folders: vec![dir.display().to_string()],
        ..Rules::default()
    };
    m.handle(ServerMsg::Rules(RulesChanged { rules })).await;
    (m, rx)
}

#[cfg(unix)]
fn helper(dir: &std::path::Path, run_id: &str, more: serde_json::Value) -> ServerMsg {
    let mut a = serde_json::json!({
        "runId": run_id, "jobId": format!("job_{run_id}"), "part": 1, "tool": "claude", "folder": dir, "permission": "full",
        "brief": "b", "doneWhen": "", "grant": { "token": "t", "expiresAt": 1, "mcpUrl": "https://context.example/mcp" },
        "deadline": now_ms() + 600_000, "fromOwner": true, "network": true, "helpers": false, "computerUse": false,
        "kind": "helper", "system": "You are a helper.",
        "logins": { "url": "https://mcp.example.com/machines/out", "hosts": ["api.example.com"], "claude": "sign-in", "codex": "key" },
        "environment": { "network": "full" }
    });
    for (name, value) in more.as_object().unwrap() {
        a[name] = value.clone();
    }
    ServerMsg::Assign(Box::new(serde_json::from_value(a).unwrap()))
}

// Threat: "a server runs something outside a box". Nothing but podman is asked to start the run.
#[cfg(unix)]
#[tokio::test]
async fn a_server_starts_a_run_in_a_box_and_nowhere_else() {
    let d = tempfile::tempdir().unwrap();
    let dir = std::fs::canonicalize(d.path()).unwrap();
    let (m, mut out) = server(&dir).await;
    m.handle(helper(&dir, "run_boxed", serde_json::json!({})))
        .await;
    let result = loop {
        let next = tokio::time::timeout(std::time::Duration::from_secs(20), out.recv());
        match next.await.expect("it ended").unwrap() {
            RunnerMsg::Refuse(r) => panic!("{r:?}"),
            RunnerMsg::Result(r) => break r,
            _ => {}
        }
    };
    assert_eq!(result.answer.as_deref(), Some("from the box"), "{result:?}");
    let asked = asked(&dir);
    let runs: Vec<&str> = asked.lines().filter(|l| l.starts_with("run ")).collect();
    assert_eq!(runs.len(), 1, "{asked}");
    assert!(
        runs[0].contains("--network=none") && runs[0].contains(" -- claude "),
        "{asked}"
    );
}

// The same runner refuses what a box can't take, before anything starts.
#[cfg(unix)]
#[tokio::test]
async fn a_server_refuses_a_run_no_box_can_take() {
    let d = tempfile::tempdir().unwrap();
    let dir = std::fs::canonicalize(d.path()).unwrap();
    let (m, mut out) = server(&dir).await;
    let reads = serde_json::json!({ "tool": "codex", "permission": "read" });
    m.handle(helper(&dir, "run_reads", reads)).await;
    match out.recv().await.unwrap() {
        RunnerMsg::Refuse(r) => assert_eq!(r.code, RefusalCode::NotReady),
        other => panic!("{other:?}"),
    }
    assert!(m.inner.lock().await.running.is_empty());
    assert_eq!(asked(&dir), "");
}

#[cfg(unix)]
#[tokio::test]
async fn a_server_signs_in_and_installs_no_tool_of_its_own() {
    let d = tempfile::tempdir().unwrap();
    let (m, mut out) = server(d.path()).await;
    let sign_in = SignIn {
        sign_in_id: "s1".into(),
        tool: Tool::Claude,
        code: None,
    };
    m.handle(ServerMsg::SignIn(sign_in)).await;
    match out.recv().await.unwrap() {
        RunnerMsg::SignInState(s) => {
            assert_eq!(s.state, SignInStep::Failed);
            assert!(s.error.unwrap().contains("the bot's environment"));
        }
        other => panic!("{other:?}"),
    }
    let install = Install {
        install_id: "i1".into(),
        tool: Tool::Claude,
    };
    m.handle(ServerMsg::Install(install)).await;
    match out.recv().await.unwrap() {
        RunnerMsg::InstallState(s) => assert!(s.error.unwrap().contains("boxes")),
        other => panic!("{other:?}"),
    }
    assert!(m.sign_ins.lock().await.is_empty() && m.installs.lock().await.is_empty());
}
