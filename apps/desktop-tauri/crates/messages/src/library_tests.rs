use super::*;
use crate::fixture::Mac;

#[test]
fn names_come_from_every_account_and_an_unreadable_one_costs_only_its_own() {
    let mac = Mac::new();
    let sources = mac
        .home()
        .join("Library/Application Support/AddressBook/Sources");
    for name in ["BROKEN", "not a source"] {
        std::fs::create_dir_all(sources.join(name)).unwrap();
        std::fs::write(sources.join(name).join(ADDRESS_BOOK_FILE), "not a database").unwrap();
    }
    let names = mac.library().names();
    assert_eq!(names.get("+15550100100"), Some("Ada Okafor"));
    assert_eq!(names.get("ADA@example.com"), Some("Ada Okafor"));
}

#[test]
fn permission_is_whether_the_folder_can_be_seen() {
    let mac = Mac::new();
    assert_eq!(mac.library().permission(), Permission::Granted);
    let nobody = Library::at(&mac.home().join("nobody"));
    assert_eq!(nobody.permission(), Permission::Unknown);
    std::fs::remove_file(mac.home().join("Library/Messages/chat.db")).unwrap();
    assert_eq!(mac.library().permission(), Permission::Unknown);
}

#[test]
fn the_database_cannot_be_written() {
    let mac = Mac::new();
    let open = mac.library().open().unwrap();
    assert!(open.db.execute("DELETE FROM message", []).is_err());
}

#[test]
fn a_failure_says_nothing_about_the_texts() {
    let mac = Mac::new();
    mac.chat_db().execute_batch("DROP TABLE chat").unwrap();
    let open = mac.library().open().unwrap();
    assert_eq!(open.chats().err(), Some(Unreadable));
    assert_eq!(format!("{Unreadable:?}"), "Unreadable");
}

#[test]
fn the_account_is_the_one_most_chats_use() {
    assert_eq!(
        Mac::new().library().account(),
        Ok(Some("P:+15550104410".to_owned()))
    );
}
