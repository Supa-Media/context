use super::*;
use crate::{
    device::Device,
    moves::{digest, Item},
};

const PDF: &str = "0190a000-0000-7000-8000-0000000000f1";
const SHEET: &str = "0190a000-0000-7000-8000-0000000000f2";
const PASTED: &str = "paste-00112233445566aa.webp";

fn run(engine: &mut Engine, command: Value) -> Result<Value> {
    engine.execute(Role::Owner, serde_json::from_value(command).unwrap())
}
/// As the console and the relay send one: a piece at a time, carrying on from what the Mac says it has.
fn send(engine: &mut Engine, bytes: &[u8]) -> (String, usize) {
    let (sum, mut have) = (hash(bytes), 0);
    loop {
        let end = bytes.len().min(have + PIECE as usize);
        let piece = json!({"op":"file_piece","hash":sum,"size":bytes.len(),"at":have,
            "data":STANDARD.encode(&bytes[have..end])});
        have = run(engine, piece).unwrap()["have"].as_u64().unwrap() as usize;
        if have == bytes.len() {
            return (sum, have);
        }
    }
}
fn read(engine: &mut Engine, which: Value) -> Result<Vec<u8>> {
    let mut bytes = vec![];
    loop {
        let mut ask = which.clone();
        ask["op"] = json!("file_read");
        ask["at"] = json!(bytes.len());
        let piece = run(engine, ask)?;
        bytes.extend(STANDARD.decode(piece["data"].as_str().unwrap()).unwrap());
        if bytes.len() as u64 == piece["size"].as_u64().unwrap() {
            assert_eq!(hash(&bytes), piece["hash"]);
            return Ok(bytes);
        }
    }
}
fn big() -> Vec<u8> {
    (0..PIECE as u32 * 2 + 77)
        .map(|n| (n % 251) as u8)
        .collect()
}

#[test]
fn a_file_is_kept_whole_moved_replaced_and_read_back() {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    let bytes = big();
    let (sum, size) = send(&mut e, &bytes);
    let folder = run(
        &mut e,
        json!({"op":"create","kind":"folder","name":"Papers"}),
    )
    .unwrap();
    let keep =
        json!({"op":"file_keep","hash":sum,"size":size,"parent":folder["id"],"name":"a.pdf"});
    let made = run(&mut e, keep.clone()).unwrap();
    assert_eq!(
        (&made["kind"], &made["private"]),
        (&json!("file"), &json!(true))
    );
    assert_eq!(run(&mut e, keep).unwrap_err().code(), "conflict");
    let by_id = json!({"id":made["id"]});
    assert_eq!(read(&mut e, by_id.clone()).unwrap(), bytes);
    // Over the version it was opened at, and no other.
    let (next, len) = send(&mut e, b"%PDF-2");
    let over = json!({"op":"file_keep","hash":next,"size":len,"id":made["id"],"expected":1});
    assert_eq!(run(&mut e, over.clone()).unwrap()["version"], 2);
    assert_eq!(run(&mut e, over).unwrap_err().code(), "conflict");
    // It moves and closes as a note does, and is never read or saved as one.
    let moved = json!({"op":"move","id":made["id"],"expected":2,"parent":null,"name":"b.pdf"});
    assert_eq!(run(&mut e, moved).unwrap()["path"], "b.pdf");
    let save = json!({"op":"save","id":made["id"],"expected":3,"markdown":"x"});
    assert_eq!(run(&mut e, save).unwrap_err().code(), "invalid");
    let (pic, n) = send(&mut e, b"RIFFpicture");
    let attach = json!({"op":"file_keep","hash":pic,"size":n,"attachment":PASTED});
    run(&mut e, attach.clone()).unwrap();
    run(&mut e, attach).unwrap();
    drop(e);
    let mut e = Engine::open(dir.path()).unwrap();
    assert_eq!(read(&mut e, by_id.clone()).unwrap(), b"%PDF-2");
    assert_eq!(
        read(&mut e, json!({"attachment":PASTED})).unwrap(),
        b"RIFFpicture"
    );
    // The way out and back in of the command line keeps both, with every version.
    let out = dir.path().join("out");
    e.export_to(&out).unwrap();
    let mut copy = Engine::open(dir.path().join("copy")).unwrap();
    copy.import_from(&out).unwrap();
    assert_eq!(read(&mut copy, by_id).unwrap(), b"%PDF-2");
    assert_eq!(
        versions(&copy.db, made["id"].as_str().unwrap())
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        read(&mut copy, json!({"attachment":PASTED})).unwrap(),
        b"RIFFpicture"
    );
}

#[test]
fn a_guest_reads_a_file_as_a_note_and_never_an_attachment() {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    let (sum, size) = send(&mut e, b"one");
    let made = run(
        &mut e,
        json!({"op":"file_keep","hash":sum,"size":size,"name":"a.bin"}),
    )
    .unwrap();
    run(
        &mut e,
        json!({"op":"file_keep","hash":sum,"size":size,"attachment":PASTED}),
    )
    .unwrap();
    let mut guest =
        |command: Value| e.execute(Role::Guest, serde_json::from_value(command).unwrap());
    let code = |r: Result<Value>| r.unwrap_err().code();
    assert_eq!(
        code(guest(json!({"op":"file_read","id":made["id"]}))),
        "not_found"
    );
    assert_eq!(
        code(guest(json!({"op":"file_read","attachment":PASTED}))),
        "forbidden"
    );
    assert_eq!(
        code(guest(
            json!({"op":"file_piece","hash":sum,"size":3,"at":0,"data":""})
        )),
        "forbidden"
    );
    e.db.execute("UPDATE nodes SET private=0", []).unwrap();
    let mut guest =
        |command: Value| e.execute(Role::Guest, serde_json::from_value(command).unwrap());
    assert!(guest(json!({"op":"file_read","id":made["id"]})).is_ok());
}

#[test]
fn pieces_carry_on_where_they_stopped_and_damage_is_never_kept() {
    let dir = tempfile::tempdir().unwrap();
    let e = Engine::open(dir.path()).unwrap();
    let (bytes, sum) = (big(), hash(&big()));
    let size = bytes.len() as u64;
    assert_eq!(e.arrive(&sum, size, 0, &bytes[..100]).unwrap(), 100);
    drop(e);
    let mut e = Engine::open(dir.path()).unwrap();
    assert_eq!(e.arrived(&sum, size).unwrap(), 100);
    // Sent twice, or out of turn: nothing is added.
    assert_eq!(e.arrive(&sum, size, 0, &bytes[..100]).unwrap(), 100);
    assert_eq!(e.arrive(&sum, size, 200, &bytes[200..300]).unwrap(), 100);
    // One byte wrong in the rest: refused at the end, and started over.
    let mut bent = bytes[100..].to_vec();
    bent[5] ^= 1;
    assert!(e.arrive(&sum, size, 100, &bent).is_err());
    assert_eq!(e.arrived(&sum, size).unwrap(), 0);
    let keep = json!({"op":"file_keep","hash":sum,"size":size,"name":"a.bin"});
    assert_eq!(run(&mut e, keep.clone()).unwrap_err().code(), "not_found");
    e.arrive(&sum, size, 0, &bytes).unwrap();
    let made = run(&mut e, keep).unwrap();
    // Changed on disk since: said, never handed out as whole.
    let at = dir.path().join("files").join(&sum);
    fs::write(&at, &bytes[1..]).unwrap();
    assert!(e.outgoing(made["id"].as_str().unwrap(), "file").is_err());
    fs::write(&at, &bent).unwrap();
    e.recheck().unwrap();
    assert_eq!(
        read(&mut e, json!({"id":made["id"]})).unwrap_err().code(),
        "not_found"
    );
}

#[test]
fn names_sizes_and_links_that_reach_elsewhere_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let mut e = Engine::open(dir.path()).unwrap();
    for bad in ["../../name", "", &"A".repeat(64), &"a".repeat(63)] {
        assert!(run(
            &mut e,
            json!({"op":"file_piece","hash":bad,"size":1,"at":0,"data":"YQ=="})
        )
        .is_err());
    }
    let sum = hash(b"a");
    for (size, at) in [(LARGEST + 1, 0), (1, 1), (1, u64::MAX)] {
        assert!(run(
            &mut e,
            json!({"op":"file_piece","hash":sum,"size":size,"at":at,"data":"YQ=="})
        )
        .is_err());
    }
    let (sum, size) = send(&mut e, b"a");
    for bad in ["../a.png", ".a.png", "a..png", "a/b.png", "", "a b.png"] {
        let keep = json!({"op":"file_keep","hash":sum,"size":size,"attachment":bad});
        assert!(run(&mut e, keep).is_err(), "{bad}");
    }
    let both = json!({"op":"file_keep","hash":sum,"size":size,"attachment":PASTED,"name":"a.png"});
    assert!(run(&mut e, both).is_err());
    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret");
        fs::write(&secret, "a").unwrap();
        fs::remove_file(dir.path().join("files").join(&sum)).unwrap();
        std::os::unix::fs::symlink(&secret, dir.path().join("files").join(&sum)).unwrap();
        let keep = json!({"op":"file_keep","hash":sum,"size":size,"name":"a.png"});
        assert_eq!(run(&mut e, keep).unwrap_err().code(), "forbidden");
        fs::remove_dir_all(dir.path().join("files")).unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("files")).unwrap();
        assert!(e.arrive(&hash(b"b"), 1, 0, b"b").is_err());
        assert!(device::checked(dir.path()).is_err());
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 1);
    }
}

fn item(id: &str, path: &str, kind: &str, etag: &str) -> Item {
    Item {
        id: id.into(),
        path: path.into(),
        kind: kind.into(),
        etag: Some(etag.into()),
        size: 0,
        team: kind == "file",
    }
}

#[test]
fn a_moving_copy_holds_files_under_their_ids_and_says_what_it_still_lacks() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = Device::new(dir.path().into());
    device.account(Some("a")).unwrap();
    let server = device.reserve("ws_a").unwrap();
    let items = [
        item(PDF, "a.pdf", "file", "v1"),
        item(SHEET, "b.csv", "file", "v2"),
        item(PASTED, ".context/assets/images/x", "attachment", "v3"),
    ];
    let items = items.map(|i| Item {
        path: if i.kind == "attachment" {
            format!("{}{PASTED}", crate::moves::ATTACHMENTS)
        } else {
            i.path.clone()
        },
        ..i
    });
    let mut copy = device.moving("ws_a").unwrap();
    assert_eq!(copy.place(&items).unwrap(), [PDF, SHEET, PASTED]);
    for (item, bytes) in items.iter().zip([&b"%PDF"[..], b"a,b\n1,2\n", b"RIFF"]) {
        let sum = hash(bytes);
        let size = bytes.len() as u64;
        copy.arrive(&sum, size, 0, bytes).unwrap();
        copy.settle(
            &item.id,
            &item.kind,
            item.etag.as_deref().unwrap(),
            &sum,
            size,
        )
        .unwrap();
    }
    assert!(copy.place(&items).unwrap().is_empty());
    assert_eq!(
        digest(copy.inventory(false).unwrap().iter(), true),
        digest(items.iter(), true)
    );
    // One changed in the cloud since, and one damaged here: both are asked for again, and only those.
    let mut newer = items.clone();
    newer[1].etag = Some("v9".into());
    assert_eq!(copy.place(&newer).unwrap(), [SHEET]);
    copy.place(&items).unwrap();
    let blob = dir.path().join(copy.blobs.path(&hash(b"%PDF")).unwrap());
    fs::write(&blob, "%PDG").unwrap();
    copy.recheck().unwrap();
    assert_eq!(copy.place(&items).unwrap(), [PDF]);
    assert_ne!(
        digest(copy.inventory(false).unwrap().iter(), true),
        digest(items.iter(), true)
    );
    copy.arrive(&hash(b"%PDF"), 4, 0, b"%PDF").unwrap();
    // Pieces of something no longer wanted go when it is published.
    copy.arrive(&hash(b"never finished"), 14, 0, b"nev")
        .unwrap();
    drop(copy);
    device.publish("ws_a", &server, "Team", "team").unwrap();
    let blobs = blob
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("data/files");
    assert_eq!(fs::read_dir(blobs).unwrap().count(), 2);

    // A sheet is text here and a file there. Changed, it is no version the cloud has; a renamed file still is.
    let mut on = |c: Value| device.execute_hosted("ws_a", c).unwrap();
    assert_eq!(
        on(json!({"op":"read","id":SHEET}))["markdown"],
        "a,b\n1,2\n"
    );
    on(json!({"op":"save","id":SHEET,"expected":1,"markdown":"a,b\n1,3\n"}));
    on(json!({"op":"move","id":PDF,"expected":1,"parent":null,"name":"c.pdf"}));
    let made = on(json!({"op":"create","kind":"note","name":"new.csv","markdown":"x"}));
    let writer = device.hosted_writer("ws_a").unwrap();
    let engine = writer.lock().unwrap();
    let here = engine.inventory(true).unwrap();
    let at = |id: &str| here.iter().find(|i| i.id == id).unwrap();
    assert_eq!(
        (at(PDF).etag.as_deref(), at(PDF).path.as_str()),
        (Some("v1"), "c.pdf")
    );
    assert!(at(SHEET).etag.as_deref().unwrap().starts_with("mac-"));
    assert_eq!(at(made["id"].as_str().unwrap()).kind, "file");
    engine.sent(SHEET, &hash(b"a,b\n1,3\n"), "v10").unwrap();
    assert_eq!(
        engine
            .inventory(true)
            .unwrap()
            .iter()
            .find(|i| i.id == SHEET)
            .unwrap()
            .etag
            .as_deref(),
        Some("v10")
    );
}

/// A workspace made before files is opened by its newer app, with nothing in it changed, and its backup still read.
#[test]
fn a_workspace_from_before_files_takes_them() {
    let dir = tempfile::tempdir().unwrap();
    let db = Connection::open(dir.path().join("workspace.sqlite")).unwrap();
    tree::init(&db).unwrap();
    index::init(&db).unwrap();
    db.execute_batch(
        "CREATE TABLE revisions(id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
         version INTEGER NOT NULL, markdown TEXT NOT NULL, PRIMARY KEY(id,version)) WITHOUT ROWID;
         INSERT INTO nodes VALUES('n',NULL,'a.md','note',1,1);
         INSERT INTO revisions VALUES('n',1,'words'); PRAGMA user_version=1;",
    )
    .unwrap();
    drop(db);
    let old = Engine::open_read_only(dir.path()).unwrap();
    assert!(attachments(&old.db).unwrap().is_empty());
    drop(old);
    for _ in 0..2 {
        let mut e = Engine::open(dir.path()).unwrap();
        assert_eq!(
            run(&mut e, json!({"op":"read","id":"n"})).unwrap()["markdown"],
            "words"
        );
    }
    let mut e = Engine::open(dir.path()).unwrap();
    let (sum, size) = send(&mut e, b"");
    run(
        &mut e,
        json!({"op":"file_keep","hash":sum,"size":size,"name":"empty.bin"}),
    )
    .unwrap();
    let whole: String =
        e.db.query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap();
    assert_eq!(whole, "ok");
    assert!(e
        .db
        .execute("INSERT INTO nodes VALUES('x',NULL,'x','other',1,1)", [])
        .is_err());
}

#[test]
fn a_copy_kept_for_the_owner_has_the_files_too_and_says_when_one_is_damaged() {
    let (home, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let mut device = Device::new(home.path().join("workspaces"));
    let id = device.create("Field notes", None).unwrap();
    {
        let writer = device.writer(&id).unwrap();
        let mut e = writer.lock().unwrap();
        let (sum, size) = send(&mut e, b"%PDF");
        run(
            &mut e,
            json!({"op":"file_keep","hash":sum,"size":size,"name":"a.pdf"}),
        )
        .unwrap();
        let (sum, size) = send(&mut e, b"RIFF");
        run(
            &mut e,
            json!({"op":"file_keep","hash":sum,"size":size,"attachment":PASTED}),
        )
        .unwrap();
    }
    let copied = device.copy_kept(out.path()).unwrap();
    assert_eq!((copied.notes, copied.files, copied.unread), (1, 2, 0));
    let dest = out
        .path()
        .join("Context notes from this computer/Field notes");
    assert_eq!(fs::read(dest.join("a.pdf")).unwrap(), b"%PDF");
    assert_eq!(
        fs::read(dest.join("Attachments").join(PASTED)).unwrap(),
        b"RIFF"
    );
    // A workspace made from this one has them as well.
    let again = device.create("Copy", Some(&device.root.join(&id))).unwrap();
    let blob = device.root.join(&id).join("files").join(hash(b"%PDF"));
    assert_eq!(
        fs::read(device.root.join(&again).join("files").join(hash(b"%PDF"))).unwrap(),
        b"%PDF"
    );
    fs::write(blob, "bent").unwrap();
    let copied = device.copy_kept(out.path()).unwrap();
    assert_eq!((copied.notes, copied.files, copied.unread), (2, 3, 1));
}
