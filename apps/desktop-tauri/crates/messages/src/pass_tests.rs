use super::*;
use crate::contacts::Contact;
use crate::library::Totals;
use crate::rows::{ChatRow, MemberRow, MessageRow};
use serde_json::Value;
use std::sync::Mutex;

const NOW_MS: i64 = 1_793_000_000_000;
const CHAT: &str = "iMessage;-;+15550100100";

fn some(text: &str) -> Option<String> {
    Some(text.to_owned())
}

/// A `chat.db` of `texts` messages and the given files, ROWIDs from 1.
#[derive(Default)]
struct Fake {
    texts: i64,
    changed: Vec<MessageRow>,
    files: Vec<FileRow>,
    /// Filenames that are not on this Mac.
    absent: Vec<&'static str>,
}

fn text(row_id: i64) -> MessageRow {
    MessageRow {
        row_id,
        guid: Some(format!("G{row_id}")),
        sent_ns: Some(apple_ns(NOW_MS)),
        text: some("words"),
        chat: some(CHAT),
        ..MessageRow::default()
    }
}

fn file(row_id: i64, name: &str, sent_ms: i64) -> FileRow {
    let file = AttachmentRow {
        message: Some(format!("G{row_id}")),
        guid: Some(format!("AT-{row_id}")),
        filename: some(name),
        ..AttachmentRow::default()
    };
    FileRow {
        row_id,
        sent_ns: Some(apple_ns(sent_ms)),
        file,
    }
}

impl Source for Fake {
    fn columns(&self) -> Result<Columns, Unreadable> {
        Ok(EDITS)
    }
    fn totals(&self) -> Result<Totals, Unreadable> {
        Ok(Totals {
            max_row_id: self.texts,
            rows: self.texts,
        })
    }
    fn chats(&self) -> Result<(Vec<ChatRow>, Vec<MemberRow>), Unreadable> {
        let chat = ChatRow {
            guid: some(CHAT),
            display_name: None,
            service: some("iMessage"),
        };
        Ok((
            vec![chat],
            vec![MemberRow {
                chat: some(CHAT),
                address: some("+15550100100"),
            }],
        ))
    }
    fn contacts(&self) -> Vec<Contact> {
        vec![Contact {
            first: some("Ada"),
            address: some("+1 555 010 0100"),
            ..Contact::default()
        }]
    }
    fn messages(
        &self,
        window: Window,
        _: Columns,
    ) -> Result<(Vec<MessageRow>, Vec<AttachmentRow>), Unreadable> {
        Ok(match window {
            Window::Range { after, through } => {
                ((after + 1..=through).map(text).collect(), Vec::new())
            }
            Window::Changed { .. } => (self.changed.clone(), Vec::new()),
        })
    }
    fn max_attachment_id(&self) -> Result<i64, Unreadable> {
        Ok(self.files.iter().map(|file| file.row_id).max().unwrap_or(0))
    }
    fn files(&self, after: i64, through: i64, _: Columns) -> Result<Vec<FileRow>, Unreadable> {
        Ok(self
            .files
            .iter()
            .filter(|file| file.row_id > after && file.row_id <= through)
            .cloned()
            .collect())
    }
    fn read_file(&self, filename: Option<&str>) -> FileRead {
        match filename {
            Some(name) if !self.absent.contains(&name) => FileRead::Bytes(b"0123456789".to_vec()),
            _ => FileRead::Missing,
        }
    }
}

const EDITS: Columns = Columns {
    date_edited: true,
    date_retracted: true,
    thread_originator_guid: false,
    service: false,
};

/// Keeps what it is sent, until `fail` says otherwise about the nth thing sent.
#[derive(Default)]
struct Sent {
    log: Mutex<Vec<String>>,
    fail: Option<(usize, Problem)>,
}

impl Sent {
    fn take(&self, things: Vec<String>) -> Result<(), Problem> {
        let mut log = self.log.lock().unwrap();
        match self.fail {
            Some((at, problem)) if log.len() >= at => Err(problem),
            _ => {
                log.extend(things);
                Ok(())
            }
        }
    }
    fn log(&self) -> Vec<String> {
        self.log.lock().unwrap().clone()
    }
}

impl Uplink for Sent {
    async fn records(&self, records: &[Record]) -> Result<(), Problem> {
        let name = |record: &Record| {
            let json: Value = serde_json::to_value(record).unwrap();
            json.get("id")
                .or(json.get("name"))
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned()
        };
        self.take(records.iter().map(name).collect())
    }
    async fn file(&self, _: &str, id: &str, _: Vec<u8>) -> Result<(), Problem> {
        self.take(vec![id.to_owned()])
    }
}

/// Runs `$go` on a pass and answers (its result, the cursor as saved, its budget left).
macro_rules! run {
    ($source:expr, $sent:expr, $cursor:expr, $limits:expr, $wanted:expr, |$pass:ident| $go:expr) => {{
        let saved = Mutex::new(Cursor::clone(&$cursor));
        let limits: Limits = $limits;
        let mut $pass = Pass {
            source: Arc::new($source),
            uplink: $sent,
            columns: EDITS,
            limits,
            now_ms: NOW_MS,
            wanted: $wanted,
            save: &|cursor| {
                *saved.lock().unwrap() = cursor.clone();
                Ok(())
            },
            cursor: $cursor.clone(),
            sent: 0,
            budget: limits.file_bytes,
        };
        let result = $go.await;
        let cursor = saved.lock().unwrap().clone();
        (result, cursor)
    }};
}

fn small() -> Limits {
    Limits {
        page: 10,
        forward_pages: 2,
        history_pages: 1,
        file_page: 2,
        ..Limits::default()
    }
}

fn always() -> bool {
    true
}

fn ids(range: impl Iterator<Item = i64>, of: &str) -> Vec<String> {
    range.map(|id| format!("{of}{id}")).collect()
}

fn file_ids(rows: &[i64]) -> Vec<String> {
    rows.iter()
        .map(|id| digest_id(&format!("AT-{id}")))
        .collect()
}

#[tokio::test]
async fn the_first_pass_names_the_chat_then_starts_at_the_newest_text() {
    let sent = Sent::default();
    let source = Fake {
        texts: 25,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, Cursor::default(), small(), &always, |pass| {
        pass.texts(25)
    });
    assert_eq!(result, Ok(true));
    assert_eq!(sent.log()[..2], [CHAT, "Ada"]);
    assert_eq!(sent.log()[2..], ids(16..=25, "G"));
    assert_eq!(
        (cursor.newest, cursor.oldest, cursor.changes_after_ns),
        (25, Some(16), apple_ns(NOW_MS))
    );
}

#[tokio::test]
async fn passes_copy_everything_once_and_then_nothing() {
    let sent = Sent::default();
    let mut cursor = Cursor::default();
    let mut more = true;
    while more {
        let source = Fake {
            texts: 25,
            ..Fake::default()
        };
        let (result, next) = run!(source, &sent, cursor, small(), &always, |pass| pass
            .texts(25));
        (more, cursor) = (result.unwrap(), next);
    }
    assert!(cursor.history_done());
    let mut texts: Vec<String> = sent.log().split_off(2);
    texts.sort_by_key(|id| id[1..].parse::<i64>().unwrap());
    assert_eq!(texts, ids(1..=25, "G"));

    let source = Fake {
        texts: 25,
        ..Fake::default()
    };
    let before = sent.log().len();
    let (result, again) = run!(source, &sent, cursor, small(), &always, |pass| pass
        .texts(25));
    assert_eq!(
        (result, sent.log().len(), again),
        (Ok(false), before, cursor)
    );
}

#[tokio::test]
async fn new_texts_go_before_history() {
    let sent = Sent::default();
    let cursor = Cursor {
        newest: 20,
        oldest: Some(11),
        ..Cursor::default()
    };
    let source = Fake {
        texts: 45,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, cursor, small(), &always, |pass| pass
        .texts(45));
    assert_eq!(result, Ok(true));
    assert_eq!(
        sent.log()[2..],
        [ids(21..=40, "G"), ids(1..=10, "G")].concat()
    );
    assert_eq!((cursor.newest, cursor.oldest), (40, Some(1)));
}

#[tokio::test]
async fn the_cursor_never_passes_what_was_not_kept() {
    let start = Cursor {
        newest: 20,
        oldest: Some(11),
        ..Cursor::default()
    };
    // The chat, the name and one page are kept; the next page is not.
    let sent = Sent {
        fail: Some((12, Problem::Offline)),
        ..Sent::default()
    };
    let source = Fake {
        texts: 45,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, start, small(), &always, |pass| pass
        .texts(45));
    assert_eq!(result, Err(Stop::Problem(Problem::Offline)));
    assert_eq!((cursor.newest, cursor.oldest), (30, Some(11)));

    let refused = Sent {
        fail: Some((0, Problem::Reconnect)),
        ..Sent::default()
    };
    let source = Fake {
        texts: 45,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &refused, start, small(), &always, |pass| pass
        .texts(45));
    assert_eq!(
        (result, cursor),
        (Err(Stop::Problem(Problem::Reconnect)), start)
    );
}

#[tokio::test]
async fn edits_and_unsends_are_sent_once() {
    let start = Cursor {
        newest: 3,
        oldest: Some(1),
        changes_after_ns: 100,
        ..Cursor::default()
    };
    let sent = Sent::default();
    let changed = vec![
        MessageRow {
            edited_ns: Some(150),
            ..text(1)
        },
        MessageRow {
            retracted_ns: Some(300),
            edited_ns: Some(200),
            ..text(2)
        },
    ];
    let source = Fake {
        texts: 3,
        changed,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, start, small(), &always, |pass| pass.texts(3));
    assert_eq!((result, cursor.changes_after_ns), (Ok(false), 300));
    assert_eq!(sent.log()[2..], ["G1", "G2"]);
}

#[tokio::test]
async fn switched_off_it_stops_between_pages() {
    let sent = Sent::default();
    let wanted = || sent.log().len() < 12;
    let source = Fake {
        texts: 45,
        ..Fake::default()
    };
    let start = Cursor {
        newest: 20,
        oldest: Some(11),
        ..Cursor::default()
    };
    let (result, cursor) = run!(source, &sent, start, small(), &wanted, |pass| pass
        .texts(45));
    assert_eq!(
        (result, cursor.newest, cursor.oldest),
        (Err(Stop::Unwanted), 30, Some(11))
    );
}

fn old(row_id: i64, name: &str) -> FileRow {
    file(row_id, name, NOW_MS - 86_400_000)
}

#[tokio::test]
async fn each_kind_of_file_has_its_own_walk() {
    let files = vec![
        old(1, "a.heic"),
        old(2, "b.MOV"),
        old(3, "c.pdf"),
        old(4, "d.pluginPayloadAttachment"),
        old(5, "e.jpg"),
    ];
    let sent = Sent::default();
    let source = Fake {
        files: files.clone(),
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, Cursor::default(), small(), &always, |pass| {
        pass.files(Kind::Pictures)
    });
    assert_eq!((result, sent.log()), (Ok(false), file_ids(&[5, 3, 1])));
    assert_eq!(
        (cursor.files_newest, cursor.files_oldest, cursor.files_bytes),
        (5, Some(1), 30)
    );
    assert_eq!((cursor.videos_newest, cursor.videos_oldest), (0, None));

    let source = Fake {
        files,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, cursor, small(), &always, |pass| pass
        .files(Kind::Videos));
    assert_eq!(
        (result, sent.log().last()),
        (Ok(false), file_ids(&[2]).last())
    );
    assert_eq!((cursor.videos_oldest, cursor.files_bytes), (Some(1), 40));
}

#[tokio::test]
async fn a_new_file_still_downloading_is_waited_for_and_an_old_one_is_not() {
    let files = vec![
        old(1, "gone.jpg"),
        old(2, "gone.jpg"),
        old(3, "c.jpg"),
        file(4, "gone.jpg", NOW_MS - 60_000),
        old(5, "e.jpg"),
    ];
    let start = Cursor {
        files_newest: 2,
        files_oldest: Some(3),
        ..Cursor::default()
    };
    let sent = Sent::default();
    let source = Fake {
        files,
        absent: vec!["gone.jpg"],
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, start, small(), &always, |pass| pass
        .files(Kind::Pictures));
    assert_eq!((result, sent.log()), (Ok(false), file_ids(&[3])));
    assert_eq!((cursor.files_newest, cursor.files_oldest), (3, Some(1)));
}

#[tokio::test]
async fn a_pass_sends_no_more_than_its_budget() {
    let files: Vec<FileRow> = (1..=5).map(|id| old(id, "a.jpg")).collect();
    let limits = Limits {
        file_bytes: 15,
        ..small()
    };
    let sent = Sent::default();
    let source = Fake {
        files,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, Cursor::default(), limits, &always, |pass| {
        pass.files(Kind::Pictures)
    });
    assert_eq!((result, sent.log()), (Ok(true), file_ids(&[5, 4])));
    assert_eq!(cursor.files_oldest, Some(4));
}

#[tokio::test]
async fn a_failed_file_is_sent_again_and_a_refused_one_is_passed_over() {
    let files: Vec<FileRow> = (1..=4).map(|id| old(id, "a.jpg")).collect();
    let sent = Sent {
        fail: Some((1, Problem::Busy)),
        ..Sent::default()
    };
    let source = Fake {
        files: files.clone(),
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, Cursor::default(), small(), &always, |pass| {
        pass.files(Kind::Pictures)
    });
    assert_eq!(result, Err(Stop::Problem(Problem::Busy)));
    assert_eq!((cursor.files_oldest, cursor.files_bytes), (Some(4), 10));

    let sent = Sent {
        fail: Some((0, Problem::Refused)),
        ..Sent::default()
    };
    let source = Fake {
        files,
        ..Fake::default()
    };
    let (result, cursor) = run!(source, &sent, Cursor::default(), small(), &always, |pass| {
        pass.files(Kind::Pictures)
    });
    assert_eq!(
        (result, cursor.files_oldest, cursor.files_bytes),
        (Ok(false), Some(1), 0)
    );
}

#[test]
fn what_the_database_says_decides_whether_a_file_goes() {
    let row = |name: &str, kind: Option<&str>, bytes| AttachmentRow {
        transfer_name: some(name),
        mime_type: kind.map(str::to_owned),
        total_bytes: bytes,
        ..AttachmentRow::default()
    };
    let limit = MAX_FILE_BYTES as i64;
    assert!(is_wanted(&row("a.jpg", None, Some(limit)), Kind::Pictures));
    assert!(!is_wanted(
        &row("a.jpg", None, Some(limit + 1)),
        Kind::Pictures
    ));
    assert!(!is_wanted(
        &row("a.jpg", Some("Video/mp4"), None),
        Kind::Pictures
    ));
    assert!(is_wanted(
        &row("a.jpg", Some("video/mp4"), None),
        Kind::Videos
    ));
    assert!(!is_wanted(&row("notes.mov", None, None), Kind::Pictures));
    assert!(is_wanted(&row("no extension", None, None), Kind::Pictures));
}
