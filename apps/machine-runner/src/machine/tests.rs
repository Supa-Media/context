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
