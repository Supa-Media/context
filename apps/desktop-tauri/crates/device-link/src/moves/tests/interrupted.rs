//! Calls that fail, answers that are lost, and people who write or change their mind meanwhile.
use super::*;

/// Fails every call of a whole move in turn, both ways a line can fail, with and without the app quitting.
#[tokio::test]
async fn a_failure_at_any_call_leaves_one_whole_workspace_and_can_be_carried_on() {
    for (to, born) in [("mac", false), ("cloud", false), ("cloud", true)] {
        let start = || (Mac::new(), if born { unborn() } else { filled() });
        let calls = {
            let (mac, cloud) = start();
            assert_eq!(prepared(&mac, &cloud, to).await["ok"], true);
            let start = cloud.0.lock().unwrap().calls.len();
            assert_eq!(mac.go(&cloud, to).await["ok"], true);
            let end = cloud.0.lock().unwrap().calls.len();
            start..end
        };
        assert!(calls.len() > 8);
        for n in calls {
            for how in [Lost::Before, Lost::After] {
                for quit in [false, true] {
                    let (mut mac, cloud) = start();
                    prepared(&mac, &cloud, to).await;
                    let expected = if to == "mac" {
                        cloud.0.lock().unwrap().texts()
                    } else {
                        mac.texts()
                    };
                    cloud.0.lock().unwrap().lose = Some((n, how));
                    let said = mac.go(&cloud, to).await;
                    let case = format!("{to} {born} {n} {how:?} {quit} {said}");
                    if quit {
                        mac.restart();
                    }
                    let pending = mac.say(&cloud, json!({"action":"status"})).await["value"]
                        ["pending"]
                        .clone();
                    if said["ok"] != true {
                        let switched = cloud.0.lock().unwrap().on_mac.is_some() == (to == "mac");
                        assert!(
                            !switched || pending == to,
                            "{case}: a switch nobody would ask about again"
                        );
                        // Where it was, whole. Nobody may change a note while the answer is out.
                        if to == "mac" {
                            assert_eq!(cloud.0.lock().unwrap().texts(), expected, "{case}");
                            assert!(mac.run(json!({"op":"list"})).is_err(), "{case}");
                        } else {
                            assert_eq!(mac.texts(), expected, "{case}");
                            let write = mac.run(
                                json!({"op":"create","kind":"note","name":"late.md","markdown":""}),
                            );
                            assert_eq!(write.is_err(), pending == "cloud", "{case}");
                        }
                    }
                    let expected = if to == "cloud" && said["ok"] != true {
                        mac.texts()
                    } else {
                        expected
                    };
                    let mut last = said;
                    for _ in 0..3 {
                        if last["ok"] == true {
                            break;
                        }
                        last = mac.go(&cloud, to).await;
                    }
                    assert_eq!(last["ok"], true, "{case}");
                    let there = cloud.0.lock().unwrap().texts();
                    assert_eq!(there, expected, "{case}");
                    if to == "mac" {
                        assert_eq!(mac.texts(), expected, "{case}");
                    }
                    assert!(cloud.0.lock().unwrap().held.is_none(), "{case}");
                }
            }
        }
    }
}

/// For a move back: the workspace is here, with a few changes made.
async fn prepared(mac: &Mac, cloud: &Cloud, to: &str) -> Value {
    if to == "mac" {
        return json!({"ok":true});
    }
    if cloud.0.lock().unwrap().unborn.is_some() {
        mac.born(cloud);
        return json!({"ok":true});
    }
    let said = mac.go(cloud, "mac").await;
    let (a, v) = mac.id_at("plans/a.md");
    mac.run(json!({"op":"save","id":a,"expected":v,"markdown":"# A two"}))
        .unwrap();
    let (deep, dv) = mac.folder_at("plans/deep");
    mac.run(json!({"op":"move","id":deep,"expected":dv,"parent":null,"name":"deeper"}))
        .unwrap();
    let new = mac
        .run(json!({"op":"create","kind":"folder","name":"new"}))
        .unwrap();
    mac.run(json!({"op":"create","kind":"note","name":"n.md","parent":new["id"],"markdown":"new"}))
        .unwrap();
    mac.keep(b"%PDF", json!({"name":"new.pdf","parent":new["id"]}));
    mac.keep(b"changed", json!({"id":id(16),"expected":1}));
    mac.keep(b"pasted", json!({"attachment":"paste-2.png"}));
    said
}

#[tokio::test]
async fn edits_made_during_the_copy_arrive_whenever_they_are_made() {
    let calls = {
        let (mac, cloud) = (Mac::new(), filled());
        mac.go(&cloud, "mac").await;
        let calls = cloud.0.lock().unwrap().calls.len();
        calls
    };
    let edits: [fn(&mut State); 3] = [
        |s| s.put(1, "plans/a.md", "typed meanwhile", true),
        |s| {
            s.notes.remove(&id(2));
            s.put(6, "plans/b.md", "another in its place", true);
        },
        |s| {
            s.apply(&json!({"op":"move","id":"folder-plans","path":"moved"}))
                .unwrap();
            s.notes.get_mut(&id(1)).unwrap().team = false;
        },
    ];
    for n in 0..calls {
        for (e, edit) in edits.iter().enumerate() {
            let (mac, cloud) = (Mac::new(), filled());
            cloud.0.lock().unwrap().meanwhile.insert(n, *edit);
            assert_eq!(mac.go(&cloud, "mac").await["ok"], true, "{n} {e}");
            assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts(), "{n} {e}");
        }
    }
}

#[tokio::test]
async fn an_edit_on_the_mac_before_the_switch_goes_with_it() {
    let (mac, cloud) = (Mac::new(), filled());
    mac.go(&cloud, "mac").await;
    mac.ready(&cloud, "cloud").await;
    let (a, v) = mac.id_at("plans/a.md");
    mac.run(json!({"op":"save","id":a,"expected":v,"markdown":"at the last moment"}))
        .unwrap();
    cloud.0.lock().unwrap().approved = Some("cloud");
    let done = mac
        .say(&cloud, json!({"action":"step","to":"cloud","approval":YES}))
        .await;
    assert_eq!(done["value"]["step"], "done");
    assert_eq!(
        cloud.0.lock().unwrap().notes[&id(1)].text.as_deref(),
        Some("at the last moment")
    );
}

#[tokio::test]
async fn a_refused_switch_and_a_cancel_leave_it_where_it_was_and_changeable() {
    for to in ["mac", "cloud"] {
        let (mac, cloud) = (Mac::new(), filled());
        prepared(&mac, &cloud, to).await;
        cloud.0.lock().unwrap().refuse = Some("NOT_SWITCHED");
        assert_eq!(mac.go(&cloud, to).await["status"], 409);
        assert_eq!(
            mac.say(&cloud, json!({"action":"status"})).await["value"]["pending"],
            Value::Null
        );
        assert!(cloud.0.lock().unwrap().held.is_none());
        assert_eq!(cloud.0.lock().unwrap().on_mac.is_some(), to == "cloud");
        // An approval nobody gave is no approval.
        {
            let mut state = cloud.0.lock().unwrap();
            (state.refuse, state.approved) = (None, None);
        }
        mac.ready(&cloud, to).await;
        assert_eq!(
            mac.say(&cloud, json!({"action":"step","to":to,"approval":YES}))
                .await["status"],
            409
        );
        assert_eq!(
            mac.say(&cloud, json!({"action":"cancel"})).await,
            json!({"ok":true,"value":null})
        );
        if to == "cloud" {
            let (a, v) = mac.id_at("plans/a.md");
            mac.run(json!({"op":"save","id":a,"expected":v,"markdown":"still mine"}))
                .unwrap();
        } else {
            let host = std::fs::read_dir(mac.dir.path())
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .path();
            let kept = std::fs::read_dir(host)
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .path();
            assert!(!kept.join("moving").exists());
        }
        assert_eq!(mac.go(&cloud, to).await["ok"], true);
    }
}

#[tokio::test]
async fn an_unanswered_switch_cannot_be_cancelled_and_is_settled_by_asking_again() {
    let (mut mac, cloud) = (Mac::new(), filled());
    mac.ready(&cloud, "mac").await;
    {
        let mut state = cloud.0.lock().unwrap();
        state.approved = Some("mac");
        // hold, four pages of the list, hold, then the switch.
        let pages = state.items().len().div_ceil(2);
        state.lose = Some((state.calls.len() + 2 + pages, Lost::After));
    }
    assert_eq!(
        mac.say(&cloud, json!({"action":"step","to":"mac","approval":YES}))
            .await["status"],
        503
    );
    assert_eq!(cloud.0.lock().unwrap().calls.last().unwrap(), "commit");
    assert_eq!(
        mac.say(&cloud, json!({"action":"cancel"})).await["status"],
        409
    );
    mac.restart();
    assert_eq!(
        mac.say(&cloud, json!({"action":"status"})).await["value"]["pending"],
        "mac"
    );
    assert_eq!(
        mac.say(&cloud, json!({"action":"step","to":"mac"})).await["value"]["step"],
        "done"
    );
    assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts());

    // Asked for and never heard at all: asking again says so, and the notes here can change again.
    {
        let mut state = cloud.0.lock().unwrap();
        // room, then all of the list, then the question.
        let pages = state.items().len().div_ceil(2);
        state.lose = Some((state.calls.len() + 1 + pages, Lost::Before));
    }
    let said = mac
        .say(&cloud, json!({"action":"step","to":"cloud","approval":YES}))
        .await;
    assert_eq!(
        (
            &said["status"],
            cloud.0.lock().unwrap().calls.last().unwrap().as_str()
        ),
        (&json!(503), "return")
    );
    let new = json!({"op":"create","kind":"note","name":"late.md","markdown":""});
    assert!(mac.run(new.clone()).is_err());
    assert_eq!(
        mac.say(&cloud, json!({"action":"step","to":"cloud"})).await,
        json!({"ok":true,"value":{"step":"copying","done":0,"total":0}})
    );
    assert_eq!(
        mac.say(&cloud, json!({"action":"status"})).await["value"]["pending"],
        Value::Null
    );
    assert!(mac.run(new).is_ok());
}

#[tokio::test]
async fn a_text_that_cannot_be_read_or_arrives_bent_is_named_and_never_kept() {
    for (text, status, items) in [
        ("\u{FFFD}", 422, json!(["plans/a.md"])),
        ("bent", 503, Value::Null),
    ] {
        let (mac, cloud) = (Mac::new(), filled());
        cloud.0.lock().unwrap().put(1, "plans/a.md", text, true);
        let said = mac.go(&cloud, "mac").await;
        assert_eq!((&said["status"], &said["items"]), (&json!(status), &items));
        assert!(cloud.0.lock().unwrap().on_mac.is_none());
    }
}

#[tokio::test]
async fn another_account_another_mac_and_odd_requests_get_nothing() {
    let (mac, cloud) = (Mac::new(), filled());
    for bad in [
        json!({"action":"step"}),
        json!({"action":"plan"}),
        json!({"action":"cancel","to":"mac"}),
        json!({"action":"erase"}),
        json!({"action":"step","to":"mac","approval":"yes"}),
        json!({"action":"step","to":"mac","serverId":"chosen"}),
    ] {
        assert_eq!(mac.say(&cloud, bad).await["status"], 400);
    }
    assert!(cloud.0.lock().unwrap().calls.is_empty());
    // The pinned gateway only: this account's own address is not it, so nothing is sent.
    let away = json!({"workspaceId":"ws_one","action":"plan","to":"mac"});
    assert_eq!(
        mac.moves
            .answer(&mac.tokens, &mac.device, away.clone())
            .await["status"],
        403
    );

    mac.go(&cloud, "mac").await;
    // A second Mac cannot take what this one holds, in either direction.
    let other = Mac::new();
    assert_eq!(other.go(&cloud, "mac").await["status"], 409);
    assert_eq!(other.go(&cloud, "cloud").await["ok"], false);
    // Signed out, or switched while a step was in hand.
    mac.tokens.0.store(false, Ordering::Release);
    assert_eq!(
        mac.moves.answer(&mac.tokens, &mac.device, away).await["status"],
        401
    );
    assert_eq!(
        mac.say(&cloud, json!({"action":"step","to":"cloud"})).await["status"],
        403
    );
    assert_eq!(
        mac.say(&cloud, json!({"action":"status"})).await["status"],
        403
    );
}

/// Heard, and stopped between the rename and the marker that lists it: finished here, with nothing left to ask.
#[tokio::test]
async fn a_switch_cut_off_while_the_copy_became_the_workspace_is_finished_from_the_disk() {
    for to in ["mac", "cloud"] {
        let (mut mac, cloud) = (Mac::new(), filled());
        assert_eq!(mac.go(&cloud, "mac").await["value"]["step"], "done");
        let space = space(&mac);
        std::fs::remove_file(space.join("published")).unwrap();
        std::fs::write(space.join("data/asked-arriving"), "").unwrap();
        mac.restart();
        let commits = asks(&cloud, "commit");
        let status = mac.say(&cloud, json!({"action":"status"})).await;
        assert_eq!(status["value"]["pending"], "mac");
        let said = mac.say(&cloud, json!({"action":"step","to":to})).await;
        // Asked to go to the cloud, only the arrival is over: the notes are still here.
        let step = if to == "mac" { "done" } else { "copying" };
        assert_eq!(said["value"]["step"], step, "{said}");
        assert_eq!(asks(&cloud, "commit"), commits);
        assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts());
        let status = mac.say(&cloud, json!({"action":"status"})).await;
        assert_eq!(status["value"]["pending"], Value::Null);
    }
}
