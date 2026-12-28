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
