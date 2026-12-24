use super::*;
use crate::gateway::client;
use crate::test_support::{Gateway, Request, Token};
use serde_json::json;
use tokio::sync::watch;

const PICTURE: &str = "0123456789abcdef0123456789abcdef";
const GONE: &str = "fedcba9876543210fedcba9876543210";
const LOG: &str = ".context/messages/imessage/log/";

fn line(id: &str, extra: Value) -> String {
    let mut record = json!({"v": 1, "kind": "message", "id": id, "chat": "chat-ada", "at": "2026-10-21T09:00:00.000Z", "text": "words"});
    record
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    format!("{record}\n")
}

fn page(objects: &[(&str, String)], next: Option<&str>) -> (u16, Vec<u8>) {
    let objects: Vec<Value> = objects
        .iter()
        .map(|(key, text)| json!({"key": key, "text": text}))
        .collect();
    (
        200,
        json!({"ok": true, "objects": objects, "next": next})
            .to_string()
            .into_bytes(),
    )
}

/// Two pages; `m-1` is edited in the second, and `m-3` taken back.
fn kept(request: &Request) -> (u16, Vec<u8>) {
    let picture = json!({"files": [{"id": PICTURE, "name": "IMG_3.HEIC"}]});
    if request.path == "/messages/imessage/log" {
        let october = format!("{LOG}2026/10/0002-aa.jsonl");
        let chat = json!({"v": 1, "kind": "chat", "id": "chat-ada", "members": []}).to_string();
        return page(
            &[
                (&format!("{LOG}chats/0001-aa.jsonl"), chat),
                (&october, line("m-1", json!({})) + &line("m-3", picture)),
            ],
            Some("a b"),
        );
    }
    if request.path == "/messages/imessage/log?after=a%20b" {
        let both = json!({"files": [{"id": PICTURE, "name": "1.HEIC"}, {"id": GONE, "type": "image/png"}, {"id": "../../x", "name": "x"}]});
        let text = line("m-1", json!({}))
            + &line("m-2", both)
            + "not json\n"
            + &line(
                "m-3",
                json!({"unsent": true, "files": [{"id": GONE, "name": "x"}]}),
            );
        let escapes = format!("{LOG}../../x");
        return page(
            &[
                (&format!("{LOG}2026/10/0003-aa.jsonl"), text),
                (&escapes, "x".into()),
                ("elsewhere", "x".into()),
            ],
            None,
        );
    }
    if request.path == format!("/messages/imessage/file/{}/{PICTURE}", digest_id("m-2")) {
        return (200, b"picture bytes".to_vec());
    }
    (404, Vec::new())
}

async fn run(gateway: &Gateway, to: &Path) -> Result<Downloaded, Problem> {
    let client = client().unwrap();
    let (_on, cancelled) = watch::channel(false);
    download(
        &Session::new(
            &client,
            &gateway.endpoint,
            &Token(Some("cat_fake")),
            cancelled,
        )
        .unwrap(),
        to,
        "2026-10-27",
    )
    .await
}

#[tokio::test]
async fn the_copy_is_the_backup_as_it_is_kept() {
    let to = tempfile::tempdir().unwrap();
    let gateway = Gateway::start(kept).await;
    let done = run(&gateway, to.path()).await.unwrap();
    let folder = to.path().join("Messages backup 2026-10-27");
    assert_eq!(done.folder.as_deref(), Some(folder.as_path()));
    assert_eq!(
        serde_json::to_value(&done).unwrap(),
        json!({"conversations": 1, "transcripts": 3, "pictures": 1, "notCopied": 1})
    );
    let october = std::fs::read_to_string(folder.join("log/2026/10/0003-aa.jsonl")).unwrap();
    assert!(october.contains("not json") && october.contains("m-2"));
    let picture = folder.join(format!("files/{}/{PICTURE}", digest_id("m-2")));
    assert_eq!(std::fs::read(picture).unwrap(), b"picture bytes");
    // Only the live message's two files are asked for, and nothing lands outside the folder.
    assert_eq!(
        gateway
            .requests()
            .iter()
            .filter(|request| request.path.contains("/file/"))
            .count(),
        2
    );
    assert!(gateway
        .requests()
        .iter()
        .all(|request| request.method == "GET" && request.authorization == "Bearer cat_fake"));
    assert_eq!(std::fs::read_dir(to.path()).unwrap().count(), 1);

    let again = run(&gateway, to.path()).await.unwrap();
    assert!(again
        .folder
        .unwrap()
        .ends_with("Messages backup 2026-10-27 2"));
}

#[tokio::test]
async fn a_log_that_cannot_be_read_to_its_end_leaves_nothing() {
    let to = tempfile::tempdir().unwrap();
    let first_only = Gateway::start(|request| {
        if request.path.contains('?') {
            (429, Vec::new())
        } else {
            kept(request)
        }
    })
    .await;
    assert_eq!(run(&first_only, to.path()).await, Err(Problem::Busy));
    let stuck = Gateway::start(|_| page(&[], Some("same"))).await;
    assert_eq!(run(&stuck, to.path()).await, Err(Problem::Unavailable));
    let no_next = Gateway::start(|_| (200, r#"{"ok":true,"objects":[]}"#)).await;
    assert_eq!(run(&no_next, to.path()).await, Err(Problem::Unavailable));
    assert_eq!(std::fs::read_dir(to.path()).unwrap().count(), 0);
}

#[tokio::test]
async fn a_folder_that_cannot_be_written_is_said() {
    let to = tempfile::tempdir().unwrap();
    let file = to.path().join("a file");
    std::fs::write(&file, "").unwrap();
    assert_eq!(
        run(&Gateway::start(kept).await, &file).await,
        Err(Problem::WriteFailed)
    );
}

#[test]
fn a_key_never_leads_out_of_the_folder() {
    let path = |key: &str| copy_path(&format!("{BACKUP_PREFIX}{key}"));
    assert_eq!(
        path("log/2026/10/a-1.jsonl").as_deref(),
        Some("log/2026/10/a-1.jsonl")
    );
    for bad in [
        "log/../x",
        "log//x",
        "log/.x",
        "log/a\\b",
        "log/",
        "reads/2026/x",
        "log/a b",
    ] {
        assert_eq!(path(bad), None, "{bad}");
    }
    assert_eq!(copy_path("log/2026/10/a.jsonl"), None);
}

#[test]
fn ids_are_cleaned_as_the_contract_cleans_them() {
    assert_eq!(
        one_line(&json!(" a\u{202e}\t\n b ")).as_deref(),
        Some("a  b")
    );
    assert_eq!(one_line(&json!("\u{0}")), None);
    assert_eq!(
        one_line(&json!("é".repeat(300))).unwrap().chars().count(),
        MAX_ID
    );
}
