//! The SQL run against `chat.db`.
//!
//! Every value is a bound integer. The only text built here is the column names
//! of [`Columns`], which are fixed, and lists of integers.
//!
//! Apple adds columns over macOS releases, and naming one an older database
//! lacks fails the whole read, so the optional ones are asked about first.

/// The columns that not every macOS has.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Columns {
    pub date_edited: bool,
    pub date_retracted: bool,
    pub thread_originator_guid: bool,
    pub service: bool,
    /// `chat_message_join.message_date`: spares a look at every message.
    pub message_date: bool,
}

impl Columns {
    pub fn from_names<'a>(names: impl Iterator<Item = &'a str>) -> Self {
        let mut found = Self::default();
        for name in names {
            match name {
                "date_edited" => found.date_edited = true,
                "date_retracted" => found.date_retracted = true,
                "thread_originator_guid" => found.thread_originator_guid = true,
                "service" => found.service = true,
                "message_date" => found.message_date = true,
                _ => {}
            }
        }
        found
    }
}

pub const COLUMNS: &str = "SELECT name FROM pragma_table_info('message')
    UNION ALL SELECT name FROM pragma_table_info('chat_message_join') WHERE name = 'message_date'";
pub const CHATS: &str = "SELECT ROWID, guid, display_name, service_name FROM chat";
pub const MEMBERS: &str = "SELECT chat_handle_join.chat_id, handle.id FROM chat_handle_join
    JOIN handle ON handle.ROWID = chat_handle_join.handle_id";
/// The login most chats use: `E:` and an email, or `P:` and a phone number.
pub const ACCOUNT: &str = "SELECT account_login FROM chat
    WHERE account_login IS NOT NULL AND account_login != ''
    GROUP BY account_login ORDER BY COUNT(*) DESC LIMIT 1";
pub const NEWEST_ROW: &str = "SELECT COALESCE(MAX(ROWID), 0) FROM message";
pub const CHAT_OF: &str =
    "SELECT chat_id FROM chat_message_join WHERE message_id = ?1 ORDER BY chat_id LIMIT 1";
/// Names and sizes only. Where a file is kept is read for its last part, when it has no other name.
pub const FILES: &str = "SELECT attachment.transfer_name, attachment.filename, attachment.mime_type, attachment.total_bytes
    FROM message_attachment_join
    JOIN attachment ON attachment.ROWID = message_attachment_join.attachment_id
    WHERE message_attachment_join.message_id = ?1 ORDER BY attachment.ROWID";
fn list(ids: &[i64]) -> String {
    let ids: Vec<String> = ids.iter().map(i64::to_string).collect();
    ids.join(", ")
}

/// Rows dated from `?1` to before `?2`, the newest first; in these chats, or in any.
pub fn newest_first(chats: Option<&[i64]>) -> String {
    match chats {
        None => "SELECT ROWID, date, NULL FROM message WHERE date >= ?1 AND date < ?2 ORDER BY date DESC".to_owned(),
        Some(chats) => format!(
            "SELECT message.ROWID, message.date, chat_message_join.chat_id FROM chat_message_join
            JOIN message ON message.ROWID = chat_message_join.message_id
            WHERE chat_message_join.chat_id IN ({}) AND message.date >= ?1 AND message.date < ?2
            ORDER BY message.date DESC, message.ROWID DESC",
            list(chats)
        ),
    }
}

/// A message's words, unless it was taken back: that a search for them found it would tell what they were.
pub fn words(columns: Columns) -> String {
    let kept = if columns.date_retracted {
        "AND COALESCE(date_retracted, 0) = 0"
    } else {
        ""
    };
    format!("SELECT text, attributedBody FROM message WHERE ROWID = ?1 {kept}")
}

pub fn message(columns: Columns) -> String {
    let when = |has: bool, sql: &'static str| if has { sql } else { "NULL" };
    format!(
        "SELECT message.guid, message.date, message.text, message.attributedBody, message.is_from_me,
            message.associated_message_type, message.associated_message_guid, sender.id, {}, {}, {}, {}
        FROM message LEFT JOIN handle AS sender ON sender.ROWID = message.handle_id
        WHERE message.ROWID = ?1",
        when(columns.date_edited, "NULLIF(message.date_edited, 0)"),
        when(columns.date_retracted, "NULLIF(message.date_retracted, 0)"),
        when(columns.thread_originator_guid, "message.thread_originator_guid"),
        when(columns.service, "message.service"),
    )
}

/// What this person sent after a row, the earliest first.
pub fn sent_after(columns: Columns) -> String {
    let carrier = if columns.service {
        "message.service"
    } else {
        "NULL"
    };
    format!(
        "SELECT message.ROWID, message.guid, message.text, message.attributedBody, message.is_sent,
            message.is_delivered, message.error, chat_message_join.chat_id, {carrier}
        FROM message JOIN chat_message_join ON chat_message_join.message_id = message.ROWID
        WHERE message.ROWID > ?1 AND message.is_from_me = 1 ORDER BY message.ROWID"
    )
}

/// When each chat last had a message.
pub fn latest(columns: Columns) -> &'static str {
    if columns.message_date {
        "SELECT chat_id, MAX(message_date) FROM chat_message_join GROUP BY chat_id"
    } else {
        "SELECT chat_message_join.chat_id, MAX(message.date) FROM chat_message_join
            JOIN message ON message.ROWID = chat_message_join.message_id GROUP BY chat_message_join.chat_id"
    }
}

/// The newest message of these chats, by what carried it.
pub fn last_service(columns: Columns, chats: &[i64]) -> Option<String> {
    columns.service.then(|| {
        format!(
            "SELECT message.service FROM chat_message_join
            JOIN message ON message.ROWID = chat_message_join.message_id
            WHERE chat_message_join.chat_id IN ({}) AND message.service IS NOT NULL
            ORDER BY message.date DESC LIMIT 1",
            list(chats)
        )
    })
}
