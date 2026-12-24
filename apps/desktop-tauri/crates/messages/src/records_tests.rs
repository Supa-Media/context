use super::*;
use serde_json::{json, Value};

const SENT: i64 = 814_295_520_000_000_000; // 2026-10-21T17:12:00Z

fn some(text: &str) -> Option<String> {
    Some(text.to_owned())
}

fn row() -> MessageRow {
    MessageRow {
        row_id: 1,
        guid: some("G1"),
        sent_ns: Some(SENT),
        text: some("Dinner at 4"),
        chat: some("iMessage;-;+15550100100"),
        sender: some("+15550100100"),
        service: some("iMessage"),
        ..MessageRow::default()
    }
}

fn file() -> AttachmentRow {
    AttachmentRow {
        message: some("G1"),
        guid: some("AT-1"),
        filename: some("~/Library/Messages/Attachments/ab/12/IMG_1.HEIC"),
        transfer_name: some("sent as.HEIC"),
        mime_type: some("image/heic"),
        total_bytes: Some(2048),
    }
}

fn one(row: MessageRow, files: &[AttachmentRow]) -> Value {
    let records = messages(vec![row], files);
    assert_eq!(records.len(), 1);
    serde_json::to_value(&records[0]).unwrap()
}

#[test]
fn a_text_and_its_file() {
    assert_eq!(
        serde_json::to_string(&messages(vec![row()], &[file()])[0]).unwrap(),
        format!(
            r#"{{"v":1,"kind":"message","id":"G1","chat":"iMessage;-;+15550100100","at":"2026-10-21T17:12:00.000Z","me":false,"from":"+15550100100","text":"Dinner at 4","service":"iMessage","files":[{{"id":"{}","name":"sent as.HEIC","type":"image/heic","bytes":2048}}]}}"#,
            digest_id("AT-1")
        )
    );
}

#[test]
fn a_stored_path_never_leaves_the_mac() {
    let record = one(
        row(),
        &[AttachmentRow {
            transfer_name: None,
            ..file()
        }],
    );
    assert_eq!(record["files"][0]["name"], "IMG_1.HEIC");
    assert!(!record.to_string().contains("Library"));
}

#[test]
fn a_text_the_person_sent_has_no_sender() {
    let record = one(
        MessageRow {
            from_me: true,
            ..row()
        },
        &[],
    );
    assert_eq!(record["me"], true);
    assert_eq!(record.get("from"), None);
}

#[test]
fn an_unsent_message_keeps_no_words_and_no_files() {
    let unsent = MessageRow {
        retracted_ns: Some(SENT),
        attributed_body: Some(b"NSString\x05words".to_vec()),
        ..row()
    };
    let record = one(unsent, &[file()]);
    assert_eq!(
        (&record["unsent"], &record["text"]),
        (&json!(true), &json!(""))
    );
    assert_eq!(record.get("files"), None);
}

#[test]
fn an_edit_says_when() {
    let record = one(
        MessageRow {
            text: some("Dinner at 5"),
            edited_ns: Some(SENT),
            ..row()
        },
        &[],
    );
    assert_eq!(
        (&record["text"], &record["edited"]),
        (&json!("Dinner at 5"), &json!("2026-10-21T17:12:00.000Z"))
    );
}

#[test]
fn words_come_from_the_archive_when_there_is_no_plain_text() {
    let record = one(
        MessageRow {
            text: some(" "),
            attributed_body: Some(b"NSString\x05words".to_vec()),
            ..row()
        },
        &[],
    );
    assert_eq!(record["text"], "words");
}

#[test]
fn rows_that_are_not_messages_are_left_out() {
    let left_out = [
        MessageRow {
            text: None,
            ..row()
        },
        MessageRow {
            sent_ns: None,
            ..row()
        },
        MessageRow {
            sent_ns: Some(-1),
            ..row()
        },
        MessageRow {
            chat: None,
            ..row()
        },
        MessageRow {
            associated_type: 2000,
            associated_guid: None,
            ..row()
        },
    ];
    assert!(messages(left_out.to_vec(), &[]).is_empty());
}

#[test]
fn tapbacks_are_reactions_of_every_kind() {
    let tapback = |kind, target: &str| {
        let words = some("Loved “Dinner at 4”");
        one(
            MessageRow {
                text: words,
                associated_type: kind,
                associated_guid: some(target),
                ..row()
            },
            &[],
        )
    };
    let loved = tapback(2000, "p:0/G9");
    assert_eq!(
        (&loved["kind"], &loved["target"], &loved["reaction"]),
        (&json!("reaction"), &json!("G9"), &json!("loved"))
    );
    assert_eq!((loved.get("text"), loved.get("removed")), (None, None));
    let removed = tapback(3001, "bp:G9");
    assert_eq!(
        (
            &removed["target"],
            &removed["reaction"],
            &removed["removed"]
        ),
        (&json!("G9"), &json!("liked"), &json!(true))
    );
    assert_eq!(tapback(2006, "G9")["reaction"], "reacted");
    // 1000 is a sticker, 4000 something else: neither is a tapback.
    assert_eq!(tapback(1000, "G9")["kind"], "message");
    assert_eq!(tapback(4000, "G9")["kind"], "message");
}

#[test]
fn chats_are_sorted_with_distinct_members() {
    let chat = |guid, name, service| ChatRow {
        guid: some(guid),
        display_name: name,
        service: some(service),
    };
    let member = |address| MemberRow {
        chat: some("c2"),
        address: some(address),
    };
    let records = chats(
        vec![
            chat("c2", some(" Okafor family "), "iMessage"),
            chat("c1", None, "Pigeon"),
        ],
        &[member("+3"), member("+2"), member("+2")],
    );
    assert_eq!(
        serde_json::to_string(&records).unwrap(),
        r#"[{"v":1,"kind":"chat","id":"c1","members":[],"service":"other"},{"v":1,"kind":"chat","id":"c2","name":"Okafor family","members":["+2","+3"],"service":"iMessage"}]"#
    );
}
