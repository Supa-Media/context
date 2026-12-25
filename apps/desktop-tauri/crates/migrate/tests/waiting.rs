//! Whose the meetings are that the old app had not sent.

mod support;

use std::fs;

use context_connection::{ConnectionRecord, Owner};
use context_migrate::safe_storage::KeyError;
use context_migrate::{Credential, CredentialSink, OldApp, Scope};
use context_outbox::{Grant, Outcome, Shelf};
use support::{encrypt, Computer, Sink};

/// A connection the old app really could have used, and a meeting it had not
/// sent when it was replaced.
fn a_meeting_was_waiting(computer: &Computer) -> Owner {
    let record = r#"{"endpoint":"https://gateway.example.test/mcp","gatewayBaseUrl":"https://gateway.example.test","clientId":"mcp_old","refreshToken":"fake-grant"}"#;
    let queue = r#"{"version":1,"entries":[
        {"id":"m1:notes","sessionId":"m1","kind":"notes","context":null,"body":{"notes":"old"}},
        {"id":"m1:finalize","sessionId":"m1","kind":"finalize","context":null,"body":{}}]}"#;
    fs::write(computer.old.join("connection.enc"), encrypt(record)).unwrap();
    fs::write(computer.old.join("outbox.json"), queue).unwrap();
    Owner::from(&ConnectionRecord::parse(record).unwrap())
}

/// How many writes the new app sends when it is connected as this person.
fn sent_as(computer: &Computer, who: &Owner) -> usize {
    let shelf = Shelf::open(&computer.new, |_| ()).unwrap();
    let grant = || {
        Some(Grant {
            base_url: "https://gateway.example.test".into(),
            token: "fake-token".into(),
            scope: None,
            owner: who.clone(),
        })
    };
    shelf
        .pass(grant, |_, _| Outcome::Sent { note_path: None }, || 1)
        .sent
}

/// Both writes of the old app's meeting are in the new app's file, words and all.
fn assert_still_waiting(computer: &Computer) {
    let queue = computer.new_file("outbox.json").unwrap();
    let queue: serde_json::Value = serde_json::from_str(&queue).unwrap();
    let entries = queue["entries"].as_array().unwrap();
    let entry = |id: &str| entries.iter().find(|entry| entry["id"] == id);
    assert_eq!(entry("m1:notes").unwrap()["body"]["notes"], "old");
    assert!(entry("m1:finalize").is_some());
}

fn somebody_else() -> Owner {
    Owner::new("https://gateway.example.test", "mcp_new", Some("ben"))
}

#[test]
fn a_waiting_meeting_stays_even_when_a_connection_came_with_it() {
    let computer = Computer::with_old_app();
    let imported = a_meeting_was_waiting(&computer);
    let sink = Sink::default();
    let _ = computer.import(Scope::Everything, &sink);
    assert!(
        sink.holds(Credential::Connection),
        "no connection came over"
    );
    assert_eq!(sent_as(&computer, &imported), 0);
    assert_eq!(sent_as(&computer, &somebody_else()), 0);
    assert_still_waiting(&computer);
}

#[test]
fn a_waiting_meeting_stays_when_no_connection_came_with_it() {
    // The new app is connected already, the key is gone, or the file is.
    let connected = Sink {
        already: vec![Credential::Connection],
        ..Sink::default()
    };
    let computer = Computer::with_old_app();
    let owner = a_meeting_was_waiting(&computer);
    let _ = computer.import(Scope::Everything, &connected);
    let no_key = Computer::with_old_app();
    a_meeting_was_waiting(&no_key);
    let missing = |_: &OldApp| Err(KeyError::Missing);
    let _ = no_key.import_with(Scope::Everything, &Sink::default(), missing);
    let no_file = Computer::with_old_app();
    a_meeting_was_waiting(&no_file);
    fs::remove_file(no_file.old.join("connection.enc")).unwrap();
    let _ = no_file.import(Scope::Everything, &Sink::default());
    for computer in [computer, no_key, no_file] {
        assert_eq!(sent_as(&computer, &owner), 0);
        assert_eq!(sent_as(&computer, &somebody_else()), 0);
        assert!(computer.new_file("outbox.json").unwrap().contains("old"));
    }
}

#[test]
fn a_connection_that_comes_at_a_later_launch_does_not_send_them_either() {
    let computer = Computer::with_old_app();
    let owner = a_meeting_was_waiting(&computer);
    let sink = Sink::default();
    let _ = computer.import_with(Scope::Everything, &sink, |_| Err(KeyError::Refused));
    assert_eq!(sent_as(&computer, &owner), 0);
    // Recorded here since, by somebody the file already names.
    let shelf = Shelf::open(&computer.new, |_| ()).unwrap();
    let body = serde_json::Map::new();
    let kind = context_outbox::Kind::Notes;
    let theirs = somebody_else();
    shelf
        .queue("m2", kind, body, None, Some(&theirs), 1)
        .unwrap();
    drop(shelf);
    let _ = computer.import(Scope::Everything, &sink);
    assert_eq!(sent_as(&computer, &theirs), 1);
    assert_eq!(sent_as(&computer, &owner), 0);
    assert_still_waiting(&computer);
}
