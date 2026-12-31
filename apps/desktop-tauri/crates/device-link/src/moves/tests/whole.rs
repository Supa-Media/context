//! A whole move: there and back, one born here, and what counts as a refusal.

use super::*;

#[tokio::test]
async fn one_born_here_waits_for_its_storage_then_moves_whole() {
    let (mac, cloud) = (Mac::new(), unborn());
    mac.born(&cloud);
    let here = mac.texts();
    let plan = mac.say(&cloud, json!({"action":"plan","to":"cloud"})).await;
    assert_eq!(
        (&plan["value"]["notes"], &plan["value"]["bytes"]),
        (&json!(3), &json!(10))
    );
    // Storage that could not be made: said, and it is all still here to change.
    cloud.0.lock().unwrap().broken = true;
    let step = json!({"action":"step","to":"cloud"});
    assert_eq!(mac.say(&cloud, step.clone()).await["status"], 409);
    mac.run(json!({"op":"create","kind":"note","name":"new.md","markdown":""}))
        .unwrap();
    for _ in 0..3 {
        assert_eq!(
            mac.say(&cloud, step.clone()).await["value"],
            json!({"step":"copying","done":0,"total":4,"preparing":true})
        );
    }
    assert!(cloud.0.lock().unwrap().texts().is_empty());
    assert_eq!(mac.go(&cloud, "cloud").await["value"]["step"], "done");
    let there = cloud.0.lock().unwrap().texts();
    assert_eq!(there.len(), here.len() + 1);
    assert!(here.iter().all(|note| there.contains(note)));
    // The first look of a try may begin again after a failure. The rest only look.
    let started: Vec<bool> = cloud.0.lock().unwrap().starts.clone();
    assert_eq!(started, [true, true, false, false, false]);
}

#[tokio::test]
async fn there_and_back_loses_nothing_and_lands_every_change() {
    let (mac, cloud) = (Mac::new(), filled());
    let before = cloud.0.lock().unwrap().texts();
    let plan = mac.say(&cloud, json!({"action":"plan","to":"mac"})).await;
    assert_eq!(
        plan["value"],
        json!({"from":"cloud","to":"mac","notes":5,"files":3,"bytes":53,"people":2})
    );
    assert_eq!(
        mac.go(&cloud, "mac").await,
        json!({"ok":true,"value":{"step":"done"}})
    );
    assert_eq!(mac.texts(), before);
    assert_eq!(cloud.0.lock().unwrap().texts(), before);
    // Already here: moving again says so and changes nothing.
    assert_eq!(mac.go(&cloud, "mac").await["status"], 409);

    // On the Mac: an edit, two notes that trade names, a folder renamed, a note out of a private folder, new ones.
    let (a, v) = mac.id_at("plans/a.md");
    mac.run(json!({"op":"save","id":a,"expected":v,"markdown":"# A two"}))
        .unwrap();
    let (b, bv) = mac.id_at("plans/b.md");
    let plans = mac.folder_at("plans").0;
    mac.run(json!({"op":"move","id":a,"expected":v + 1,"parent":plans,"name":"t.md"}))
        .unwrap();
    mac.run(json!({"op":"move","id":b,"expected":bv,"parent":plans,"name":"a.md"}))
        .unwrap();
    mac.run(json!({"op":"move","id":a,"expected":v + 2,"parent":plans,"name":"b.md"}))
        .unwrap();
    let (deep, dv) = mac.folder_at("plans/deep");
    mac.run(json!({"op":"move","id":deep,"expected":dv,"parent":null,"name":"deeper"}))
        .unwrap();
    let (pay, pv) = mac.id_at("hr/pay.md");
    mac.run(json!({"op":"move","id":pay,"expected":pv,"parent":plans,"name":"pay.md"}))
        .unwrap();
    let new = mac
        .run(json!({"op":"create","kind":"folder","name":"new","private":false}))
        .unwrap();
    for (name, private) in [("n.md", false), ("mine.md", true)] {
        mac.run(json!({"op":"create","kind":"note","name":name,"parent":new["id"],"private":private,"markdown":name})).unwrap();
    }
    {
        // The Mac app has no way to delete yet; the engine does.
        let mut device = mac.device.lock().unwrap();
        let writer = device.hosted_writer("ws_one").unwrap();
        let gone = context_engine::Command::Delete {
            id: id(4),
            expected: 1,
        };
        writer
            .lock()
            .unwrap()
            .execute(context_engine::Role::Owner, gone)
            .unwrap();
        // Filed in the cloud's copy meanwhile by its control plane: nobody here ever had it.
        cloud.0.lock().unwrap().put(9, "hr/filed.md", "kept", false);
    }
    let here = mac.texts();
    assert_eq!(
        mac.say(&cloud, json!({"action":"plan","to":"cloud"})).await["value"]["notes"],
        6
    );
    assert_eq!(
        mac.go(&cloud, "cloud").await,
        json!({"ok":true,"value":{"step":"done"}})
    );
    {
        let state = cloud.0.lock().unwrap();
        let mut there = state.texts();
        let filed = there.iter().position(|n| n.0 == "hr/filed.md").unwrap();
        assert_eq!(there.remove(filed).1, "kept");
        assert_eq!(there, here);
        assert!(
            there.iter().any(|n| n.0 == "plans/pay.md" && !n.2),
            "private there because it was private here"
        );
        assert_eq!(
            state
                .trash
                .iter()
                .map(|t| t.1.path.as_str())
                .collect::<Vec<_>>(),
            ["readme.md"]
        );
        assert!(
            state.notes.values().any(|k| k.path == "hr"),
            "a folder that still holds something stays"
        );
        assert_eq!(state.notes[&id(1)].path, "plans/b.md");
        // Folders too: one made here, and one moved out of where it was shared.
        let closed = |id: &str| state.closed.iter().any(|one| one == id);
        assert!(closed(new["id"].as_str().unwrap()) && closed(&deep));
        assert!(!closed(&plans));
    }
    // The copy here is a backup: listed and opened by nobody, and still on disk.
    assert!(mac.run(json!({"op":"list"})).is_err());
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
        .path()
        .join("backup-1");
    let kept = context_engine::Engine::open_read_only(kept).unwrap();
    assert_eq!(
        kept.inventory(true)
            .unwrap()
            .iter()
            .filter(|i| i.kind != "folder")
            .count(),
        here.len()
    );
    // And again, from what the cloud has now.
    assert_eq!(mac.go(&cloud, "mac").await["ok"], true);
    assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts());
}

#[test]
fn only_a_named_refusal_counts_as_one() {
    assert!(heard(true, json!({"ok":true})).is_ok());
    assert!(matches!(
        heard(false, json!({"ok":false,"code":"CHANGED"})),
        Err(No::Refused { .. })
    ));
    for (success, answer) in [
        (false, json!({"error":"offline"})),
        (true, json!({})),
        (false, json!({"ok":true})),
        (true, json!({"ok":false,"code":"X"})),
    ] {
        assert!(matches!(heard(success, answer), Err(No::Unheard(503))));
    }
}
