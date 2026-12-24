//! What an assistant is told, from a made-up Mac.

use std::time::Duration;

use serde_json::{json, Value};

use crate::attributed_body::archived;
use crate::fixture::{Mac, FIRST, MINUTE};
use crate::texts::{Refused, Texts, OPS};
use crate::{Library, Sent};

const ADA: &str = "iMessage;-;+15550100100";
const FAMILY: &str = "iMessage;+;chat-family";

fn ask(mac: &Mac, op: &str, args: Value) -> Value {
    Texts::new(mac.library()).answer(op, args).unwrap()
}

fn refused(library: Library, op: &str, args: Value) -> Refused {
    Texts::new(library).answer(op, args).unwrap_err()
}

fn ids<'a>(answer: &'a Value, list: &str) -> Vec<&'a str> {
    let records = answer[list].as_array().unwrap();
    records.iter().map(|m| m["id"].as_str().unwrap()).collect()
}

fn search(mac: &Mac, args: Value) -> Vec<String> {
    let found = ask(mac, "texts.search", args);
    ids(&found, "messages")
        .into_iter()
        .map(str::to_owned)
        .collect()
}

/// 2026-10-21T17:12:00Z and `minutes` later, in Unix milliseconds.
fn at(minutes: i64) -> i64 {
    1_792_602_720_000 + minutes * 60_000
}

#[test]
fn a_search_finds_words_newest_first_with_who_said_them() {
    let mac = Mac::new();
    let found = ask(&mac, "texts.search", json!({ "query": "DINNER" }));
    assert_eq!(
        found,
        json!({
            "messages": [
                { "kind": "message", "id": "G4", "chat": ADA, "at": "2026-10-21T17:15:00.000Z", "me": false, "from": "+15550100100", "text": "Dinner at 5", "service": "other", "edited": "2026-10-21T17:22:00.000Z" },
                { "kind": "message", "id": "G1", "chat": ADA, "at": "2026-10-21T17:12:00.000Z", "me": false, "from": "+15550100100", "text": "Dinner at 4?", "service": "other" },
            ],
            "chats": [{ "id": ADA, "members": ["+15550100100"], "service": "iMessage" }],
            "names": { "+15550100100": "Ada Okafor" },
        })
    );
    assert_eq!(
        search(&mac, json!({ "query": "dinner", "limit": 1 })),
        ["G4"]
    );
    assert_eq!(
        search(&mac, json!({ "query": "dinner breakfast" })),
        [""; 0]
    );
}

#[test]
fn a_search_reads_what_is_only_in_the_archive() {
    let mac = Mac::new();
    mac.chat_db()
        .execute(
            "UPDATE message SET text = NULL, attributedBody = ?1 WHERE ROWID = 2",
            [archived("Yes\nsee you at the caf\u{e9}")],
        )
        .unwrap();
    let found = ask(&mac, "texts.search", json!({ "query": "cafe" }));
    assert_eq!(
        found["messages"][0]["text"],
        "Yes\nsee you at the caf\u{e9}"
    );
    assert_eq!(found["messages"][0]["me"], true);
}

#[test]
fn who_it_was_with_is_a_name_a_number_or_a_group() {
    let mac = Mac::new();
    let with = |who: &str| search(&mac, json!({ "with": who }));
    // Ada is in both conversations; Tomi only in the family's.
    assert_eq!(with("ada"), ["G6", "G5", "G4", "G2", "G1"]);
    assert_eq!(with("Tomi"), ["G6", "G5"]);
    assert_eq!(with("okafor FAMILY"), ["G6", "G5"]);
    assert_eq!(with("(555) 010-0200"), ["G6", "G5"]);
    assert_eq!(with("0200"), ["G6", "G5"]);
    assert_eq!(with("Never Texted"), [""; 0]);
    assert_eq!(with("55"), [""; 0]);
    assert_eq!(
        search(&mac, json!({ "query": "dinner", "with": "Tomi" })),
        [""; 0]
    );
}

#[test]
fn dates_take_in_the_first_moment_and_not_the_last() {
    let mac = Mac::new();
    let between = |since, before| search(&mac, json!({ "since": since, "before": before }));
    assert_eq!(between(at(1), at(4)), ["G4", "G2"]);
    assert_eq!(between(at(6), at(9)), [""; 0]);
    let read = json!({ "chat": ADA, "since": at(1), "before": at(3) });
    assert_eq!(ids(&ask(&mac, "texts.read", read), "records"), ["G2", "G3"]);
}

#[test]
fn a_search_out_of_time_says_how_far_back_it_got() {
    let mac = Mac::new();
    let hurried = Texts::with_patience(mac.library(), Duration::ZERO);
    let found = hurried
        .answer("texts.search", json!({ "query": "dinner" }))
        .unwrap();
    assert_eq!(found["messages"], json!([]));
    assert_eq!(found["searchedBackTo"], "2026-10-21T17:17:00.000Z");
}

#[test]
fn conversations_are_listed_by_their_last_text() {
    for newer in [true, false] {
        let mac = Mac::empty(newer);
        let db = mac.chat_db();
        mac.add_text(&db, 1, "one", 1, 0);
        mac.add_text(&db, 2, "two", 1, 0);
        db.execute_batch("UPDATE chat_message_join SET chat_id = 2 WHERE message_id = 2")
            .unwrap();
        if newer {
            db.execute_batch("UPDATE chat_message_join SET message_date = (SELECT date FROM message WHERE ROWID = message_id)").unwrap();
        }
        let listed = ask(&mac, "texts.list", json!({}));
        assert_eq!(
            listed,
            json!({
                "chats": [
                    { "chat": { "id": FAMILY, "name": "Okafor family", "members": ["+15550100100", "+15550100200"], "service": "iMessage" }, "last": "2026-10-21T17:13:00.000Z" },
                    { "chat": { "id": ADA, "members": ["+15550100100"], "service": "iMessage" }, "last": "2026-10-21T17:12:00.000Z" },
                ],
                "names": { "+15550100100": "Ada Okafor", "+15550100200": "Tomi" },
            })
        );
        let one = ask(&mac, "texts.list", json!({ "limit": 1 }));
        assert_eq!(one["chats"].as_array().unwrap().len(), 1);
        assert_eq!(
            ids(&ask(&mac, "texts.read", json!({ "chat": ADA })), "records"),
            ["G1"]
        );
    }
}

#[test]
fn a_conversation_reads_oldest_first_with_its_tapbacks_and_files() {
    let mac = Mac::new();
    let read = ask(&mac, "texts.read", json!({ "chat": ADA }));
    assert_eq!(ids(&read, "records"), ["G1", "G2", "G3", "G4"]);
    assert_eq!(
        read["records"][2],
        json!({ "kind": "reaction", "id": "G3", "chat": ADA, "at": "2026-10-21T17:14:00.000Z", "me": false, "from": "+15550100100", "target": "G2", "reaction": "loved" })
    );
    let newest = ask(&mac, "texts.read", json!({ "chat": ADA, "limit": 2 }));
    assert_eq!(ids(&newest, "records"), ["G3", "G4"]);

    let family = ask(&mac, "texts.read", json!({ "chat": FAMILY }));
    assert_eq!(
        family["records"][1]["files"],
        json!([
            { "name": "IMG_0001.HEIC", "type": "image/heic", "bytes": 13 },
            { "name": "clip.MOV", "type": "video/quicktime", "bytes": 40 },
            { "name": "gone.pdf", "type": "application/pdf", "bytes": 10 },
            { "name": "sneaky.png", "type": "image/png", "bytes": 10 },
        ])
    );
    assert_eq!(
        ask(&mac, "texts.read", json!({ "chat": "nobody" })),
        json!({ "chat": null, "records": [], "names": {} })
    );
}

#[test]
fn what_was_taken_back_is_never_told() {
    let mac = Mac::new();
    mac.chat_db()
        .execute(
            "UPDATE message SET text = 'regretted', attributedBody = ?1 WHERE ROWID = 5",
            [archived("regretted")],
        )
        .unwrap();
    let read = ask(&mac, "texts.read", json!({ "chat": FAMILY }));
    assert_eq!(
        read["records"][0],
        json!({ "kind": "message", "id": "G5", "chat": FAMILY, "at": "2026-10-21T17:16:00.000Z", "me": false, "from": "+15550100200", "text": "", "service": "other", "unsent": true })
    );
    let everything = [
        read,
        ask(&mac, "texts.search", json!({ "with": "Tomi" })),
        ask(&mac, "texts.search", json!({ "query": "regretted" })),
        ask(&mac, "texts.list", json!({})),
    ];
    let told = json!(everything).to_string();
    assert!(!told.contains("regretted") && !told.contains("taken-back"));
    // That a search for its words found one would tell as much.
    assert_eq!(everything[2]["messages"], json!([]));
}

#[test]
fn no_path_on_this_mac_is_ever_told() {
    let mac = Mac::new();
    mac.chat_db()
        .execute_batch("UPDATE attachment SET transfer_name = NULL")
        .unwrap();
    let read = ask(&mac, "texts.read", json!({ "chat": FAMILY }));
    assert_eq!(read["records"][1]["files"][0]["name"], "IMG_0001.HEIC");
    let told = read.to_string();
    assert!(
        !told.contains("Library") && !told.contains("aa/01"),
        "{told}"
    );
}

#[test]
fn a_picture_alone_has_no_words_and_a_long_text_is_cut() {
    let mac = Mac::new();
    let db = mac.chat_db();
    db.execute("UPDATE message SET text = '\u{fffc}' WHERE ROWID = 6", [])
        .unwrap();
    db.execute(
        "UPDATE message SET text = ?1 WHERE ROWID = 1",
        ["\u{e9}".repeat(2_001)],
    )
    .unwrap();
    let family = ask(&mac, "texts.read", json!({ "chat": FAMILY }));
    assert_eq!(family["records"][1]["text"], "");
    let ada = ask(&mac, "texts.read", json!({ "chat": ADA }));
    let text = ada["records"][0]["text"].as_str().unwrap();
    assert_eq!(text.chars().count(), 2_001);
    assert!(text.ends_with('…'));
}

#[test]
fn an_answer_stays_under_what_the_link_carries() {
    let mac = Mac::empty(true);
    let db = mac.chat_db();
    for id in 1..=60 {
        mac.add_text(&db, id, &"\u{1f44b}\"\n".repeat(700), 1, 0);
    }
    for (op, args) in [
        ("texts.read", json!({ "chat": ADA, "limit": 5000 })),
        ("texts.search", json!({ "with": "Ada", "limit": 5000 })),
    ] {
        let answer = ask(&mac, op, args).to_string();
        assert!(answer.len() < 512 * 1024, "{op}: {}", answer.len());
        assert_eq!(answer.matches("\"kind\"").count(), 50);
    }
}

#[test]
fn arguments_it_does_not_know_are_refused() {
    let library = Mac::new();
    for (op, args) in [
        ("texts.search", json!({})),
        ("texts.search", json!({ "limit": 5 })),
        ("texts.search", json!({ "query": "?!" })),
        ("texts.search", json!({ "with": "  " })),
        ("texts.search", json!({ "query": "a", "path": "/etc" })),
        ("texts.search", json!({ "query": 7 })),
        ("texts.search", json!("dinner")),
        ("texts.search", Value::Null),
        ("texts.list", json!({ "limit": -1 })),
        ("texts.read", json!({})),
    ] {
        let code = refused(library.library(), op, args.clone());
        assert_eq!(code, Refused::BadArgs, "{op} {args}");
    }
    for op in ["texts.send", "texts.Search", ""] {
        assert_eq!(
            refused(library.library(), op, json!({})),
            Refused::NotSupported
        );
    }
}

#[test]
fn a_mac_without_messages_says_so_and_a_broken_one_says_no_more() {
    let mac = Mac::new();
    let nobody = Library::at(&mac.home().join("nobody"));
    for op in OPS {
        let args = if op == "texts.list" {
            json!({})
        } else if op == "texts.read" {
            json!({ "chat": ADA })
        } else {
            json!({ "query": "dinner" })
        };
        assert_eq!(
            refused(nobody.clone(), op, args.clone()),
            Refused::NoMessages
        );
        let broken = Mac::new();
        broken.chat_db().execute_batch("DROP TABLE chat").unwrap();
        assert_eq!(refused(broken.library(), op, args), Refused::Unreadable);
    }
}

#[test]
fn it_answers_while_messages_is_writing() {
    let mac = Mac::new();
    let writer = mac.chat_db();
    writer.pragma_update(None, "journal_mode", "wal").unwrap();
    mac.add_text(&writer, 7, "only in the log", 1, 0);
    writer
        .execute_batch("BEGIN IMMEDIATE; UPDATE message SET text = 'half done' WHERE ROWID = 7")
        .unwrap();
    assert_eq!(search(&mac, json!({ "query": "log" })), ["G7"]);
}

#[test]
fn bytes_that_are_not_text_do_not_fail_an_answer() {
    let mac = Mac::new();
    mac.chat_db()
        .execute_batch("UPDATE message SET text = CAST(X'48FF69' AS TEXT) WHERE ROWID = 1; UPDATE message SET text = X'00', attributedBody = X'FF' WHERE ROWID = 2")
        .unwrap();
    let read = ask(&mac, "texts.read", json!({ "chat": ADA }));
    assert_eq!(ids(&read, "records"), ["G1", "G3", "G4"]);
    assert_eq!(read["records"][0]["text"], "H\u{fffd}i");
}

/* What became of a text that was sent. */

fn send(mac: &Mac, id: i64, text: &str, chat: i64) {
    let db = mac.chat_db();
    mac.add_text(&db, id, "", 0, 1);
    db.execute(
        "UPDATE message SET text = NULL, attributedBody = ?2, service = 'SMS', is_sent = 1 WHERE ROWID = ?1",
        (id, archived(text)),
    )
    .unwrap();
    db.execute(
        "UPDATE chat_message_join SET chat_id = ?2 WHERE message_id = ?1",
        [id, chat],
    )
    .unwrap();
}

#[test]
fn a_sent_text_is_found_by_who_and_what_after_a_row() {
    let mac = Mac::new();
    let library = mac.library();
    assert_eq!(library.newest_row(), Ok(6));
    let find = |after, to: &str, text: &str| library.sent(after, to, text).unwrap();
    assert_eq!(find(6, "+15550100100", "On my way"), None);

    // The same words to the family, from Ada, and to Ada before, are not it.
    send(&mac, 7, "On my way", 2);
    mac.add_text(&mac.chat_db(), 8, "On my way", 1, 0);
    assert_eq!(find(6, "+15550100100", "On my way"), None);
    send(&mac, 9, "On my way", 1);
    let sent = Sent {
        row_id: 9,
        guid: Some("G9".into()),
        is_sent: true,
        is_delivered: false,
        error: 0,
        service: "SMS",
    };
    assert_eq!(
        find(6, "(555) 010-0100", " On my way\n"),
        Some(sent.clone())
    );
    assert_eq!(find(9, "+15550100100", "On my way"), None);
    assert_eq!(find(6, "+15550100100", "On my"), None);
    assert_eq!(find(6, "+15550100200", "On my way"), None);

    mac.chat_db()
        .execute_batch(
            "UPDATE message SET is_delivered = 1, error = 22, is_sent = 0 WHERE ROWID = 9",
        )
        .unwrap();
    let failed = Sent {
        is_sent: false,
        is_delivered: true,
        error: 22,
        ..sent
    };
    assert_eq!(find(6, "+15550100100", "On my way"), Some(failed));
}

#[test]
fn a_person_is_their_name_and_what_last_carried_their_texts() {
    let mac = Mac::new();
    let person = |address: &str| {
        let person = mac.library().person(address).unwrap();
        (person.name, person.service)
    };
    assert_eq!(person("+15550100100"), (Some("Ada Okafor".into()), None));
    send(&mac, 7, "hello", 1);
    assert_eq!(
        person("555 010 0100"),
        (Some("Ada Okafor".into()), Some("SMS"))
    );
    // Only ever in a group, and nobody at all.
    assert_eq!(person("+15550100200"), (Some("Tomi".into()), None));
    assert_eq!(person("+15550107777"), (None, None));
    assert_eq!(FIRST + MINUTE, 814_295_580_000_000_000);
}
