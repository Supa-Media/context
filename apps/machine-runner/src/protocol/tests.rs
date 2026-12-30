use super::*;

#[test]
fn an_unknown_message_is_an_error_not_a_command() {
    assert!(serde_json::from_str::<ServerMsg>(r#"{"type":"exec","command":"rm -rf ~"}"#).is_err());
    assert!(serde_json::from_str::<ServerMsg>(
        r#"{"type":"cancel","runId":"r","reason":"stopped","then":"x"}"#
    )
    .is_err());
}

#[test]
fn signing_texts_match_the_gateways() {
    assert_eq!(
        hello_signing_text("mch_1", "n"),
        "context-machine-hello:v1:mch_1:n"
    );
    assert_eq!(
        pair_signing_text("pair_1"),
        "context-machine-pair:v1:pair_1"
    );
}

/// The names `docs/decisions/app-and-console/computers.md` fixes, exactly.
#[test]
fn the_computers_contract_names() {
    let r: Rules = serde_json::from_value(serde_json::json!({
        "folders": [], "tools": [], "limits": Limits::default(), "computerUse": false, "when": "away"
    }))
    .unwrap();
    assert_eq!(r.when, Some(When::Away));
    assert_eq!(serde_json::to_value(&r).unwrap()["when"], "away");
    for (word, when) in [("never", When::Never), ("always", When::Always)] {
        assert_eq!(serde_json::from_value::<When>(word.into()).unwrap(), when);
    }
    assert!(serde_json::from_value::<When>("sometimes".into()).is_err());
    // Absent stays absent on the wire and reads as always.
    let plain = Rules::default();
    assert_eq!(plain.when(), When::Always);
    assert!(serde_json::to_value(&plain).unwrap().get("when").is_none());

    assert_eq!(
        serde_json::to_value(RefusalCode::InUse).unwrap(),
        "inUse",
        "the refusal code is camelCase, unlike the older ones"
    );
    assert_eq!(
        serde_json::to_value(AssignKind::Bot).unwrap(),
        serde_json::json!("bot")
    );
    assert_eq!(
        serde_json::from_value::<AssignKind>("job".into()).unwrap(),
        AssignKind::Job
    );
    assert!(serde_json::from_value::<AssignKind>("shell".into()).is_err());
}

#[test]
fn ids() {
    assert!(valid_id("run_1-a"));
    for bad in ["", "../x", "a/b", "a.b", "a:b", &"x".repeat(65)] {
        assert!(!valid_id(bad), "{bad}");
    }
}

#[test]
fn health_v1_uses_the_schema_names_and_keeps_unavailable_none() {
    let sample = HealthV1 {
        sampled_at_ms: 1_793_772_000_000,
        sample_interval_ms: 30_000,
        cpu_percent: None,
        memory: HealthMemory {
            total_mib: Some(8000),
            available_mib: None,
            used_percent: None,
        },
        root_disk: HealthRootDisk {
            total_mib: None,
            available_mib: None,
            used_percent: None,
        },
        processes: Some(vec![HealthProcess {
            pid: 42,
            name: "node".into(),
            cpu_percent: Some(1.5),
            rss_mib: Some(256),
        }]),
    };
    let value = serde_json::to_value(&sample).unwrap();
    assert_eq!(value["memory"]["totalMiB"], 8000);
    assert!(value["memory"]["availableMiB"].is_null());
    assert!(value["cpuPercent"].is_null());
    assert_eq!(value["processes"][0]["rssMiB"], 256);
    let back: HealthV1 = serde_json::from_value(value).unwrap();
    assert_eq!(back, sample);
    let mut extra = serde_json::to_value(&sample).unwrap();
    extra["extra"] = serde_json::json!(true);
    assert!(serde_json::from_value::<HealthV1>(extra).is_err());
}

#[test]
fn a_welcome_offers_health_only_when_it_says_so() {
    let mut welcome = serde_json::json!({
        "machineId": "mch_1", "rules": Rules::default(), "keepRuns": []
    });
    let plain: Welcome = serde_json::from_value(welcome.clone()).unwrap();
    assert_eq!(plain.health_status_v1, None);
    assert!(serde_json::to_value(&plain)
        .unwrap()
        .get("healthStatusV1")
        .is_none());
    welcome["healthStatusV1"] = serde_json::json!(true);
    let offered: Welcome = serde_json::from_value(welcome).unwrap();
    assert_eq!(offered.health_status_v1, Some(true));
    let mut extra = serde_json::to_value(&offered).unwrap();
    extra["extra"] = serde_json::json!(true);
    assert!(serde_json::from_value::<Welcome>(extra).is_err());
}

#[test]
fn a_status_without_health_keeps_the_legacy_shape() {
    let status = Status {
        ready: true,
        not_ready: None,
        busy: 0,
        free_memory_mb: 100,
        paused_until: None,
        tools: None,
        load: None,
        free_disk_mb: None,
        health_v1: None,
    };
    let value = serde_json::to_value(&status).unwrap();
    assert!(value.get("healthV1").is_none());
}
