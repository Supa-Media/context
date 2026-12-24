use super::*;
use crate::fixture::{Mac, FIRST, MINUTE};
use crate::records;

const ALL: Window = Window::Range {
    after: 0,
    through: 6,
};

fn guids<'a>(files: impl IntoIterator<Item = &'a AttachmentRow>) -> Vec<&'a str> {
    files
        .into_iter()
        .filter_map(|file| file.guid.as_deref())
        .collect()
}

#[test]
fn reads_every_row_as_it_is() {
    let mac = Mac::new();
    let library = mac.library();
    let columns = library.columns().unwrap();
    assert!(
        columns.date_edited
            && columns.date_retracted
            && columns.thread_originator_guid
            && columns.service
    );
    assert_eq!(
        library.totals(),
        Ok(Totals {
            max_row_id: 6,
            rows: 6
        })
    );

    let (rows, files) = library.messages(ALL, columns).unwrap();
    assert_eq!(
        rows.iter().map(|row| row.row_id).collect::<Vec<_>>(),
        [1, 2, 3, 4, 5, 6]
    );
    assert_eq!((rows[0].edited_ns, rows[0].retracted_ns), (None, None));
    assert_eq!(
        (rows[3].edited_ns, rows[4].retracted_ns),
        (Some(FIRST + 10 * MINUTE), Some(FIRST + 11 * MINUTE))
    );
    assert_eq!((rows[1].from_me, rows[1].sender.as_deref()), (true, None));
    assert_eq!(rows[5].sender.as_deref(), Some("+15550100200"));
    assert_eq!(files.len(), 5);
    assert_eq!(records::messages(rows, &files).len(), 6);
}

#[test]
fn changes_come_oldest_first_with_their_files() {
    let mac = Mac::new();
    let library = mac.library();
    let columns = library.columns().unwrap();
    let changed = |after_ns, limit| {
        library
            .messages(Window::Changed { after_ns, limit }, columns)
            .unwrap()
    };
    let (rows, files) = changed(FIRST, 100);
    assert_eq!(
        rows.iter().map(|row| row.row_id).collect::<Vec<_>>(),
        [4, 5]
    );
    assert_eq!(guids(&files), ["AT-5"]);
    assert_eq!(changed(FIRST, 1).0.len(), 1);
    assert!(changed(FIRST + 11 * MINUTE, 100).0.is_empty());
}

#[test]
fn an_older_database_is_read_without_the_newer_columns() {
    let mac = Mac::empty(false);
    mac.add_text(&mac.chat_db(), 1, "hello", 1, 0);
    let library = mac.library();
    let columns = library.columns().unwrap();
    assert_eq!(columns, Columns::default());
    let (rows, _) = library.messages(ALL, columns).unwrap();
    assert_eq!(
        (rows.len(), rows[0].edited_ns, rows[0].retracted_ns),
        (1, None, None)
    );
    assert!(library.files(0, 5, columns).unwrap().is_empty());
}

#[test]
fn an_unsent_messages_files_are_not_offered() {
    let library = Mac::new();
    let library = library.library();
    let files = library.files(0, 5, library.columns().unwrap()).unwrap();
    assert_eq!(
        guids(files.iter().map(|row| &row.file)),
        ["AT-1", "AT-2", "AT-3", "AT-4"]
    );
    assert_eq!(library.max_attachment_id(), Ok(5));
}

#[test]
fn bytes_that_are_not_text_do_not_fail_the_page() {
    let mac = Mac::empty(true);
    let db = mac.chat_db();
    mac.add_text(&db, 1, "fine", 1, 0);
    mac.add_text(&db, 2, "", 1, 0);
    db.execute(
        "UPDATE message SET text = CAST(x'68ff69' AS TEXT) WHERE ROWID = 2",
        [],
    )
    .unwrap();
    let library = mac.library();
    let (rows, _) = library.messages(ALL, library.columns().unwrap()).unwrap();
    assert_eq!(rows[1].text.as_deref(), Some("h\u{fffd}i"));
}

#[test]
fn only_files_inside_attachments_are_read() {
    let mac = Mac::new();
    let library = mac.library();
    let read = |name: &str| library.read_file(Some(name));
    assert_eq!(
        read("~/Library/Messages/Attachments/aa/01/IMG_0001.HEIC"),
        FileRead::Bytes(b"picture bytes".to_vec())
    );
    let absolute = mac
        .home()
        .join("Library/Messages/Attachments/aa/01/IMG_0001.HEIC");
    assert_eq!(
        read(absolute.to_str().unwrap()),
        FileRead::Bytes(b"picture bytes".to_vec())
    );
    for refused in [
        "~/Library/Messages/Attachments/../chat.db",
        "~/Library/Messages/chat.db",
        "~/Library/Messages/Attachments",
        "~/Library/Messages/Attachments/aa",
        "~/Library/Messages/Attachments/aa/01/none.jpg",
        "/etc/hosts",
        "Attachments/aa/01/IMG_0001.HEIC",
        "",
    ] {
        assert_eq!(read(refused), FileRead::Missing, "{refused}");
    }
    assert_eq!(library.read_file(None), FileRead::Missing);
}

#[cfg(unix)]
#[test]
fn a_link_that_leaves_attachments_is_not_followed() {
    let mac = Mac::new();
    let messages = mac.home().join("Library/Messages");
    std::os::unix::fs::symlink(
        messages.join("chat.db"),
        messages.join("Attachments/aa/link.png"),
    )
    .unwrap();
    std::os::unix::fs::symlink("/etc", messages.join("Attachments/etc")).unwrap();
    // And one from elsewhere that leads in: Messages names no file that way.
    std::os::unix::fs::symlink(messages.join("Attachments/aa"), messages.join("way-in")).unwrap();
    for link in [
        "Attachments/aa/link.png",
        "Attachments/etc/hosts",
        "way-in/01/IMG_0001.HEIC",
    ] {
        let name = format!("~/Library/Messages/{link}");
        assert_eq!(
            mac.library().read_file(Some(&name)),
            FileRead::Missing,
            "{link}"
        );
    }
}

#[test]
fn a_file_over_the_limit_is_not_read() {
    let mac = Mac::new();
    let path = mac.home().join("Library/Messages/Attachments/big.bin");
    let read = |bytes: u64| {
        File::create(&path).unwrap().set_len(bytes).unwrap();
        mac.library()
            .read_file(Some("~/Library/Messages/Attachments/big.bin"))
    };
    assert!(matches!(read(MAX_FILE_BYTES), FileRead::Bytes(_)));
    assert_eq!(read(MAX_FILE_BYTES + 1), FileRead::TooLarge);
}

#[test]
fn contacts_come_from_every_account_and_nowhere_else() {
    let mac = Mac::new();
    let sources = mac
        .home()
        .join("Library/Application Support/AddressBook/Sources");
    std::fs::create_dir_all(sources.join("not a source")).unwrap();
    std::fs::copy(
        sources.join("SRC-1").join(ADDRESS_BOOK_FILE),
        sources.join("not a source").join(ADDRESS_BOOK_FILE),
    )
    .unwrap();
    std::fs::create_dir_all(sources.join("BROKEN")).unwrap();
    std::fs::write(
        sources.join("BROKEN").join(ADDRESS_BOOK_FILE),
        "not a database",
    )
    .unwrap();
    assert_eq!(mac.library().contacts().len(), 4);
}

#[test]
fn permission_is_what_opening_the_database_finds() {
    let mac = Mac::new();
    assert_eq!(mac.library().permission(), Permission::Granted);
    assert_eq!(
        Library::at(&mac.home().join("nobody")).permission(),
        Permission::Unknown
    );
}

#[test]
fn the_databases_cannot_be_written() {
    let mac = Mac::new();
    let db = mac.library().chat_db().unwrap();
    assert!(db.execute("DELETE FROM message", []).is_err());
}

#[test]
fn a_failure_says_nothing_about_the_texts() {
    let mac = Mac::new();
    mac.chat_db().execute_batch("DROP TABLE chat").unwrap();
    let library = mac.library();
    let columns = library.columns().unwrap();
    assert_eq!(library.messages(ALL, columns).err(), Some(Unreadable));
    assert_eq!(format!("{Unreadable:?}"), "Unreadable");
}

#[test]
fn reads_while_messages_is_writing() {
    let mac = Mac::new();
    let writer = mac.chat_db();
    writer.pragma_update(None, "journal_mode", "wal").unwrap();
    mac.add_text(&writer, 7, "in the log only", 1, 0);
    writer
        .execute_batch("BEGIN IMMEDIATE; UPDATE message SET text = 'half done' WHERE ROWID = 7")
        .unwrap();
    let library = mac.library();
    let window = Window::Range {
        after: 6,
        through: 7,
    };
    let (rows, _) = library
        .messages(window, library.columns().unwrap())
        .unwrap();
    assert_eq!(rows[0].text.as_deref(), Some("in the log only"));
}

#[test]
fn how_far_back_counts_from_a_row() {
    let library = Mac::new();
    assert_eq!(
        library.library().reached(4),
        Ok((3, Some(FIRST + 3 * MINUTE)))
    );
    assert_eq!(
        library.library().account(),
        Ok(Some("P:+15550104410".to_owned()))
    );
}
