use super::*;
use serde_json::json;

const A: &str = "0190a000-0000-7000-8000-00000000000a";
const B: &str = "0190a000-0000-7000-8000-00000000000b";

fn note(id: &str, path: &str, text: &str, team: bool) -> Item {
    Item {
        id: id.into(),
        path: path.into(),
        kind: "note".into(),
        etag: Some(etag(text)),
        size: 0,
        team,
    }
}
fn folder(id: &str, path: &str, team: bool) -> Item {
    Item {
        id: id.into(),
        path: path.into(),
        kind: "folder".into(),
        etag: None,
        size: 0,
        team,
    }
}
fn device(dir: &std::path::Path) -> (Device, String) {
    let mut device = Device::new(dir.into());
    device.account(Some("a")).unwrap();
    let server = device.reserve("ws_a").unwrap();
    (device, server)
}

/// The same three lines are in `apps/mcp/test/hostingMove.test.mjs`: the two sides must agree to the letter.
#[test]
fn the_digest_is_the_workspace_objects_own() {
    assert_eq!(etag("one"), "7692c3ad3540bb803c020b3aee66cd88");
    let items = [
        note(A, "team/one.md", "one", true),
        folder("f1", "team", true),
        note(B, "two.md", "é\u{1F600}", false),
    ];
    assert_eq!(
        digest(items.iter(), true),
        "aa311253b9e72907ba8c8b42e44ba668"
    );
    assert_eq!(
        digest(items.iter(), false),
        "4a9b32ebbf673f567381bf5a8f152e6c"
    );
}

#[test]
fn a_note_made_here_gets_one_cloud_id_and_a_cloud_note_keeps_its_own() {
    let made = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
    assert_eq!(cloud_id(made), "3f2504e0-4f89-71d3-9a0c-0305e82c3301");
    assert_eq!(cloud_id(&cloud_id(made)), cloud_id(made));
    assert_eq!(cloud_id(A), A);
}

#[test]
fn a_copy_follows_the_list_and_is_seen_only_once_published() {
    let dir = tempfile::tempdir().unwrap();
    let (mut device, server) = device(dir.path());
    let mut items = vec![
        folder("f1", "team", true),
        note(A, "team/one.md", "one", true),
        note(B, "two.md", "two", false),
    ];
    let mut copy = device.moving("ws_a").unwrap();
    assert_eq!(copy.place(&items).unwrap(), [A, B]);
    copy.take(&[(A.into(), "one".into()), ("gone".into(), "x".into())])
        .unwrap();
    // A text that is not the one listed is still missing.
    copy.take(&[(B.into(), "tow".into())]).unwrap();
    assert_eq!(copy.place(&items).unwrap(), [B]);
    assert_ne!(
        digest(copy.inventory(false).unwrap().iter(), true),
        digest(items.iter(), true)
    );
    drop(copy);
    // Quit here: nothing is listed, and the next run carries on with what it has.
    assert_eq!(device.catalog().unwrap()["spaces"], json!([]));
    assert!(device.execute_hosted("ws_a", json!({"op":"list"})).is_err());
    let mut copy = device.moving("ws_a").unwrap();
    // Meanwhile the two traded places in the cloud, one lost its folder's sharing, and one folder went.
    items = vec![
        note(B, "one.md", "two", false),
        note(A, "two.md", "one", false),
    ];
    assert_eq!(copy.place(&items).unwrap(), [B]);
    copy.take(&[(B.into(), "two".into())]).unwrap();
    assert!(copy.place(&items).unwrap().is_empty());
    assert_eq!(
        digest(copy.inventory(false).unwrap().iter(), true),
        digest(items.iter(), true)
    );
    drop(copy);
    device.publish("ws_a", &server, "Team", "team").unwrap();
    device.publish("ws_a", &server, "Team", "team").unwrap();
    assert_eq!(
        device
            .execute_hosted("ws_a", json!({"op":"read","id":A}))
            .unwrap()["markdown"],
        "one"
    );
    assert_eq!(device.catalog().unwrap()["unavailable"], 0);
    assert!(device.moving("ws_a").is_err());
    let found = device
        .execute_hosted("ws_a", json!({"op":"query","text":"two"}))
        .unwrap();
    assert_eq!(found[0]["id"], B);
}

#[test]
fn a_list_this_mac_cannot_keep_is_refused_and_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let (device, _) = device(dir.path());
    let mut copy = device.moving("ws_a").unwrap();
    let good = [note(A, "one.md", "one", true)];
    copy.place(&good).unwrap();
    copy.take(&[(A.into(), "one".into())]).unwrap();
    for bad in [
        vec![note(A, "lost/one.md", "one", true)],
        vec![note(A, "a.md", "", true), note(A, "b.md", "", true)],
        vec![note(A, "a.md", "", true), note(B, "a.md", "", true)],
        vec![note(A, "..", "", true)],
        vec![note(A, " a.md", "", true)],
        vec![folder("f", "", true)],
    ] {
        assert!(matches!(copy.place(&bad), Err(Error::Invalid(_))));
        assert_eq!(copy.inventory(false).unwrap()[0].path, "one.md");
    }
}

#[test]
fn a_still_workspace_changes_for_nobody_and_a_retired_one_is_kept_unlisted() {
    let dir = tempfile::tempdir().unwrap();
    let (mut device, server) = device(dir.path());
    device.host("ws_a", &server, "Team", "team").unwrap();
    let create =
        json!({"op":"create","name":"N.md","kind":"note","private":true,"markdown":"mine"});
    let made = device.execute_hosted("ws_a", create.clone()).unwrap();
    assert!(device.retire("ws_a").is_err());
    let session = device.hosted_writer("ws_a").unwrap();
    device.still("ws_a", true).unwrap();
    assert!(device.execute_hosted("ws_a", create.clone()).is_err());
    assert!(session
        .lock()
        .unwrap()
        .execute(
            crate::Role::Owner,
            serde_json::from_value(create.clone()).unwrap()
        )
        .is_err());
    assert!(device
        .execute_hosted("ws_a", json!({"op":"read","id":made["id"]}))
        .is_ok());
    drop((device, session));
    // It stays still over a restart, until somebody says otherwise.
    let (mut device, _) = self::device(dir.path());
    assert_eq!(device.asked("ws_a").unwrap(), Some("cloud"));
    assert!(device.execute_hosted("ws_a", create.clone()).is_err());
    device.still("ws_a", false).unwrap();
    assert!(device
        .execute_hosted("ws_a", create)
        .is_err_and(|e| e.code() == "conflict"));
    device.still("ws_a", true).unwrap();
    device.retire("ws_a").unwrap();
    let catalog = device.catalog().unwrap();
    assert_eq!(
        (
            &catalog["spaces"],
            &catalog["unavailable"],
            &catalog["selected"]
        ),
        (&json!([]), &json!(0), &json!(null))
    );
    assert!(device.execute_hosted("ws_a", json!({"op":"list"})).is_err());
    let kept =
        Engine::open_read_only(device.reservation("ws_a").unwrap().join("backup-1")).unwrap();
    assert_eq!(kept.inventory(true).unwrap()[0].etag, Some(etag("mine")));
    // A second round trip leaves the first backup alone.
    device.moving("ws_a").unwrap().place(&[]).unwrap();
    device.publish("ws_a", &server, "Team", "team").unwrap();
    device.still("ws_a", true).unwrap();
    assert_eq!(place(dir.path()), (true, Some("cloud"), false));
    device.retire("ws_a").unwrap();
    assert_eq!(place(dir.path()), (false, None, true));
    assert!(device
        .reservation("ws_a")
        .unwrap()
        .join("backup-2")
        .is_dir());
}

fn place(root: &Path) -> (bool, Option<&'static str>, bool) {
    let all = places(root).unwrap();
    assert_eq!((all.len(), all[0].id.as_str()), (1, "ws_a"));
    assert_eq!(all[0].kept(), all[0].here || all[0].asked.is_some());
    (all[0].here, all[0].asked, all[0].returned)
}

#[test]
fn a_copy_cut_off_at_any_point_of_the_switch_is_kept_and_can_go_on() {
    let dir = tempfile::tempdir().unwrap();
    assert_eq!(places(&dir.path().join("none")).unwrap(), []);
    let (mut device, server) = device(dir.path());
    device
        .moving("ws_a")
        .unwrap()
        .place(&[note(A, "a.md", "a", true)])
        .unwrap();
    assert_eq!(place(dir.path()), (false, None, false));
    // The cloud may have switched, and nobody has heard.
    device.ask_arriving("ws_a", true).unwrap();
    assert_eq!(place(dir.path()), (false, Some("mac"), false));
    // Heard, and stopped between the rename and the marker that lists it.
    let space = device.reservation("ws_a").unwrap();
    let copy = space.join("moving");
    fs::write(copy.join("name"), "Team").unwrap();
    fs::write(copy.join("slug"), "team").unwrap();
    fs::rename(copy, space.join("data")).unwrap();
    assert_eq!(place(dir.path()), (true, Some("mac"), false));
    assert_eq!(device.asked("ws_a").unwrap(), Some("mac"));
    assert!(device.discard("ws_a").is_err());
    let (name, slug) = device.heard("ws_a").unwrap().unwrap();
    device.publish("ws_a", &server, &name, &slug).unwrap();
    assert_eq!(device.heard("ws_a").unwrap(), None);
    assert_eq!(place(dir.path()), (true, None, false));
    assert_eq!(device.catalog().unwrap()["spaces"][0]["id"], "ws_a");
}

#[test]
fn another_account_or_a_planted_link_reaches_no_copy() {
    let dir = tempfile::tempdir().unwrap();
    let (mut device, server) = device(dir.path());
    device
        .moving("ws_a")
        .unwrap()
        .place(&[note(A, "a.md", "a", true)])
        .unwrap();
    device.ask_arriving("ws_a", true).unwrap();
    assert!(device.discard("ws_a").is_err());
    device.account(Some("b")).unwrap();
    assert!(device.moving("ws_a").is_err());
    assert!(device.publish("ws_a", &server, "Team", "team").is_err());
    assert_ne!(device.reserve("ws_a").unwrap(), server);
    assert_eq!(device.asked("ws_a").unwrap(), None);
    device.account(Some("a")).unwrap();
    device.ask_arriving("ws_a", false).unwrap();
    device.discard("ws_a").unwrap();
    #[cfg(unix)]
    {
        let elsewhere = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), device.arriving("ws_a").unwrap()).unwrap();
        assert!(device.moving("ws_a").is_err());
        assert!(device.discard("ws_a").is_err());
        assert!(elsewhere.path().exists());
    }
}
