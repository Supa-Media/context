//! Pictures, PDFs, sheets and other files, each way: in pieces, over breaks, and never bent.
use super::*;

fn film(length: usize) -> Vec<u8> {
    (0..length).map(|n| (n * 31 + (n >> 13)) as u8).collect()
}
fn asks(cloud: &Cloud, action: &str) -> usize {
    let state = cloud.0.lock().unwrap();
    state.calls.iter().filter(|call| *call == action).count()
}
/// Where the bytes of the workspace that is arriving, or is here, are on the disk.
fn blob(mac: &Mac, under: &str, bytes: &[u8]) -> std::path::PathBuf {
    let only = |at: &std::path::Path| {
        let mut all = std::fs::read_dir(at).unwrap().map(|e| e.unwrap().path());
        all.find(|p| p.is_dir()).unwrap()
    };
    only(&only(mac.dir.path()))
        .join(under)
        .join("files")
        .join(hash(bytes))
}

#[tokio::test]
async fn a_big_file_comes_in_pieces_and_carries_on_after_the_app_quit() {
    let (mut mac, cloud) = (Mac::new(), filled());
    let whole = film(PIECE * 2 + 99);
    cloud.0.lock().unwrap().file(20, "film.mov", &whole, true);
    let step = json!({"action":"step","to":"mac"});
    // One step never carries much more than one piece, so the page always hears how far it is.
    for _ in 0..40 {
        mac.say(&cloud, step.clone()).await;
        let part = blob(&mac, "moving", &whole).with_extension("part");
        if part.metadata().is_ok_and(|m| m.len() == PIECE as u64) {
            break;
        }
    }
    let before = asks(&cloud, "file");
    mac.restart();
    assert_eq!(mac.go(&cloud, "mac").await["ok"], true);
    // Asked once from the start to learn what the film is, then only for its other two pieces, and the two files left.
    assert_eq!(asks(&cloud, "file") - before, 3 + 2);
    assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts());
}

#[tokio::test]
async fn a_piece_that_comes_bent_is_never_kept_and_is_asked_for_again() {
    let (mac, cloud) = (Mac::new(), filled());
    cloud.0.lock().unwrap().bends = 2;
    assert_eq!(mac.go(&cloud, "mac").await["status"], 503);
    assert_eq!(mac.go(&cloud, "mac").await["status"], 503);
    assert!(!blob(&mac, "moving", &PNG).exists());
    assert_eq!(mac.go(&cloud, "mac").await["ok"], true);
    assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts());
}

#[tokio::test]
async fn a_file_damaged_here_after_it_was_copied_is_fetched_again_before_the_switch() {
    let (mac, cloud) = (Mac::new(), filled());
    mac.ready(&cloud, "mac").await;
    std::fs::write(blob(&mac, "moving", &PNG), [0u8; 7]).unwrap();
    assert_eq!(mac.go(&cloud, "mac").await["ok"], true);
    assert_eq!(mac.texts(), cloud.0.lock().unwrap().texts());

    // Damaged on this Mac later on: it is not sent as if it were whole, and it is named.
    let sheet = mac.keep(b"mine", json!({"name":"mine.bin"}));
    assert_eq!(sheet["kind"], "file");
    std::fs::write(blob(&mac, "data", b"mine"), b"mime").unwrap();
    let said = mac.go(&cloud, "cloud").await;
    assert_eq!(
        (&said["status"], &said["items"]),
        (&json!(422), &json!(["mine.bin"]))
    );
    assert!(cloud.0.lock().unwrap().on_mac.is_some());
}

#[tokio::test]
async fn a_workspace_that_does_not_fit_is_said_before_anything_is_copied() {
    let (mac, cloud) = (Mac::new(), filled());
    cloud.0.lock().unwrap().claims = Some(1 << 60);
    let plan = mac.say(&cloud, json!({"action":"plan","to":"mac"})).await;
    let why = plan["value"]["blocked"].as_str().unwrap();
    assert!(
        why.starts_with("This workspace needs ") && why.contains(" GB free on this computer"),
        "{why}"
    );
    let said = mac.go(&cloud, "mac").await;
    assert_eq!(
        (&said["status"], &said["message"]),
        (&json!(507), &json!(why))
    );
    assert_eq!((asks(&cloud, "file"), asks(&cloud, "read")), (0, 0));
}

#[tokio::test]
async fn files_made_changed_and_moved_here_go_back_and_a_broken_send_carries_on() {
    let (mut mac, cloud) = (Mac::new(), filled());
    mac.go(&cloud, "mac").await;
    let plans = mac.folder_at("plans").0;
    let whole = film(PIECE * 2 + 5);
    mac.keep(&whole, json!({"name":"film.mov","parent":plans}));
    mac.keep(b"%PDF-1.7 pasted", json!({"attachment":"file-9.pdf"}));
    // A sheet made here is text here, and a file there.
    mac.run(json!({"op":"create","kind":"note","name":"new.csv","parent":plans,"private":false,"markdown":"x,y\n"}))
        .unwrap();
    // Two that trade names, and one changed in place.
    let (pic, sums) = (id(16), id(17));
    let version = |id: &str| mac.run(json!({"op":"file_read","id":id,"at":0})).is_ok();
    assert!(version(&pic));
    let changed = mac.keep(b"new bytes", json!({"id":pic,"expected":1}));
    assert_eq!(changed["version"], 2);
    mac.run(json!({"op":"move","id":pic,"expected":2,"parent":plans,"name":"z.csv"}))
        .unwrap();
    mac.run(json!({"op":"move","id":sums,"expected":1,"parent":plans,"name":"pic.png"}))
        .unwrap();
    let here = mac.texts();
    let plan = mac.say(&cloud, json!({"action":"plan","to":"cloud"})).await;
    assert_eq!(plan["value"]["files"], 6);

    // The line drops in the middle of the film, and the app quits.
    for _ in 0..60 {
        mac.say(&cloud, json!({"action":"step","to":"cloud"})).await;
        if !cloud.0.lock().unwrap().pieces.is_empty() {
            break;
        }
    }
    assert_eq!(cloud.0.lock().unwrap().pieces[&hash(&whole)].len(), PIECE);
    let before = asks(&cloud, "send");
    mac.restart();
    assert_eq!(mac.go(&cloud, "cloud").await["ok"], true);
    // Asked how far it got, then only the rest: two pieces, and whatever had not gone yet.
    assert!(asks(&cloud, "send") - before <= 3 + 4);
    let state = cloud.0.lock().unwrap();
    let mut there = state.texts();
    assert_eq!(there.len(), here.len());
    for (path, text, team) in &mut there {
        let mine = here.iter().find(|h| h.0 == *path).unwrap();
        assert_eq!((&mine.1, *team && !mine.2), (&*text, false), "{path}");
    }
    assert!(state.pieces.is_empty());
}
