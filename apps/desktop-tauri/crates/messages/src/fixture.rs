//! A made-up person's `~/Library`: a `chat.db`, Contacts and attachments. Every
//! name, number and word is invented; nothing is copied from a real Mac.

use rusqlite::Connection;
use std::path::Path;
use tempfile::TempDir;

use crate::library::Library;

/// 2026-10-21T17:12:00Z, when the first text was sent.
pub const FIRST: i64 = 814_295_520_000_000_000;
pub const MINUTE: i64 = 60_000_000_000;

const TABLES: &str = "
    CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, chat_identifier TEXT, display_name TEXT, service_name TEXT, account_login TEXT);
    CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
    CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
    CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
    CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY, guid TEXT, filename TEXT, mime_type TEXT, total_bytes INTEGER, transfer_name TEXT);
    CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
    CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT, text TEXT, handle_id INTEGER, date INTEGER,
        is_from_me INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0, associated_message_guid TEXT, attributedBody BLOB);
    INSERT INTO handle VALUES (1, '+15550100100', 'iMessage'), (2, '+15550100200', 'iMessage');
    INSERT INTO chat VALUES (1, 'iMessage;-;+15550100100', '+15550100100', NULL, 'iMessage', 'P:+15550104410'),
        (2, 'iMessage;+;chat-family', 'chat-family', 'Okafor family', 'iMessage', 'P:+15550104410');
    INSERT INTO chat_handle_join VALUES (1, 1), (2, 1), (2, 2);";
/// What Apple added with editing and unsending.
const NEWER: &str = "
    ALTER TABLE message ADD COLUMN date_edited INTEGER DEFAULT 0;
    ALTER TABLE message ADD COLUMN date_retracted INTEGER DEFAULT 0;
    ALTER TABLE message ADD COLUMN thread_originator_guid TEXT;
    ALTER TABLE message ADD COLUMN service TEXT;";
const FILES: &str = "
    INSERT INTO attachment VALUES
        (1, 'AT-1', '~/Library/Messages/Attachments/aa/01/IMG_0001.HEIC', 'image/heic', 13, 'IMG_0001.HEIC'),
        (2, 'AT-2', '~/Library/Messages/Attachments/aa/02/clip.MOV', 'video/quicktime', 40, 'clip.MOV'),
        (3, 'AT-3', '~/Library/Messages/Attachments/aa/03/gone.pdf', 'application/pdf', 10, 'gone.pdf'),
        (4, 'AT-4', '~/Library/Messages/../Messages/chat.db', 'image/png', 10, 'sneaky.png'),
        (5, 'AT-5', '~/Library/Messages/Attachments/aa/05/taken-back.jpg', 'image/jpeg', 10, 'taken-back.jpg');
    INSERT INTO message_attachment_join VALUES (6, 1), (6, 2), (6, 3), (6, 4), (5, 5);";
const CONTACTS: &str = "
    CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZFIRSTNAME TEXT, ZLASTNAME TEXT, ZNICKNAME TEXT, ZORGANIZATION TEXT);
    CREATE TABLE ZABCDPHONENUMBER (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZFULLNUMBER TEXT);
    CREATE TABLE ZABCDEMAILADDRESS (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZADDRESS TEXT);
    INSERT INTO ZABCDRECORD VALUES (1, 'Ada', 'Okafor', NULL, NULL), (2, 'Tomi', NULL, NULL, NULL), (3, 'Never', 'Texted', NULL, NULL);
    INSERT INTO ZABCDPHONENUMBER VALUES (1, 1, '+1 (555) 010-0100'), (2, 2, '555-010-0200'), (3, 3, '+1 555 010 9999');
    INSERT INTO ZABCDEMAILADDRESS VALUES (1, 1, 'ada@example.com');";

pub struct Mac {
    home: TempDir,
}

impl Mac {
    /// Six rows: a text, an answer, a tapback, an edited text, an unsent one and one with files.
    pub fn new() -> Self {
        let mac = Self::empty(true);
        let db = mac.chat_db();
        for (id, text, handle, me) in [
            (1, "Dinner at 4?", 1, 0),
            (2, "Yes", 0, 1),
            (3, "Loved “Yes”", 1, 0),
            (4, "Dinner at 5", 1, 0),
            (5, "", 2, 0),
            (6, "photo", 2, 0),
        ] {
            mac.add_text(&db, id, text, handle, me);
        }
        db.execute_batch(&format!(
            "UPDATE message SET associated_message_type = 2000, associated_message_guid = 'p:0/G2' WHERE ROWID = 3;
             UPDATE message SET date_edited = {} WHERE ROWID = 4;
             UPDATE message SET date_retracted = {} WHERE ROWID = 5;
             UPDATE chat_message_join SET chat_id = 2 WHERE message_id >= 5;",
            FIRST + 10 * MINUTE,
            FIRST + 11 * MINUTE
        ))
        .unwrap();
        db.execute_batch(FILES).unwrap();
        mac.add_attachment("aa/01/IMG_0001.HEIC", b"picture bytes");
        mac.add_attachment("aa/02/clip.MOV", b"video bytes");
        mac.add_attachment("aa/05/taken-back.jpg", b"unsent bytes");
        mac
    }

    /// Chats and contacts, and no texts. `newer` has Apple's later columns.
    pub fn empty(newer: bool) -> Self {
        let mac = Self {
            home: tempfile::tempdir().unwrap(),
        };
        std::fs::create_dir_all(mac.home().join("Library/Messages/Attachments")).unwrap();
        mac.chat_db().execute_batch(TABLES).unwrap();
        if newer {
            mac.chat_db().execute_batch(NEWER).unwrap();
        }
        let source = mac
            .home()
            .join("Library/Application Support/AddressBook/Sources/SRC-1");
        std::fs::create_dir_all(&source).unwrap();
        Connection::open(source.join("AddressBook-v22.abcddb"))
            .unwrap()
            .execute_batch(CONTACTS)
            .unwrap();
        mac
    }

    pub fn home(&self) -> &Path {
        self.home.path()
    }

    pub fn library(&self) -> Library {
        Library::at(self.home())
    }

    pub fn chat_db(&self) -> Connection {
        Connection::open(self.home().join("Library/Messages/chat.db")).unwrap()
    }

    pub fn add_text(&self, db: &Connection, id: i64, text: &str, handle: i64, me: i64) {
        db.execute(
            "INSERT INTO message (ROWID, guid, text, handle_id, date, is_from_me) VALUES (?1, 'G' || ?1, ?2, ?3, ?4, ?5)",
            (id, text, handle, FIRST + (id - 1) * MINUTE, me),
        )
        .unwrap();
        db.execute("INSERT INTO chat_message_join VALUES (1, ?1)", [id])
            .unwrap();
    }

    fn add_attachment(&self, name: &str, bytes: &[u8]) {
        let path = self.home().join("Library/Messages/Attachments").join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
}
