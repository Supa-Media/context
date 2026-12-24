//! The SQL run against `chat.db`.
//!
//! Every value is a bound integer. The only text built here is the column names
//! of [`Columns`], which are fixed, and lists of integers.
//!
//! Apple adds columns over macOS releases, and naming one an older database
//! lacks fails the whole read, so the optional ones are asked about first.

/// The columns of `message` that not every macOS has.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Columns {
    pub date_edited: bool,
    pub date_retracted: bool,
    pub thread_originator_guid: bool,
    pub service: bool,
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
                _ => {}
            }
        }
        found
    }

    /// Whether this database can say which messages were edited or unsent.
    pub fn tell_changes(self) -> bool {
        self.date_edited || self.date_retracted
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Window {
    /// ROWIDs above `after`, up to and including `through`.
    Range { after: i64, through: i64 },
    /// Rows edited or unsent after an Apple instant, the oldest change first.
    Changed { after_ns: i64, limit: i64 },
}

impl Window {
    pub fn bounds(self) -> [i64; 2] {
        match self {
            Self::Range { after, through } => [after, through],
            Self::Changed { after_ns, limit } => [after_ns, limit],
        }
    }
}

pub const MESSAGE_COLUMNS: &str = "SELECT name FROM pragma_table_info('message')";
pub const TOTALS: &str = "SELECT COALESCE(MAX(ROWID), 0), COUNT(*) FROM message";
pub const MAX_ATTACHMENT: &str = "SELECT COALESCE(MAX(ROWID), 0) FROM attachment";
pub const CHATS: &str = "SELECT guid, display_name, service_name FROM chat";
pub const MEMBERS: &str = "SELECT chat.guid, handle.id FROM chat_handle_join
    JOIN chat ON chat.ROWID = chat_handle_join.chat_id
    JOIN handle ON handle.ROWID = chat_handle_join.handle_id";
pub const ROWS_FROM: &str = "SELECT COUNT(*), MIN(NULLIF(date, 0)) FROM message WHERE ROWID >= ?1";
/// The login most chats use: `E:` and an email, or `P:` and a phone number.
pub const ACCOUNT: &str = "SELECT account_login FROM chat
    WHERE account_login IS NOT NULL AND account_login != ''
    GROUP BY account_login ORDER BY COUNT(*) DESC LIMIT 1";

/// A message in no chat is left out by the join: there is no conversation to put it in.
pub fn messages(window: Window, columns: Columns) -> String {
    let when = |has: bool, sql: &'static str| if has { sql } else { "NULL" };
    let changed_at = |has: bool, sql: &'static str| if has { sql } else { "0" };
    let edited_at = changed_at(columns.date_edited, "COALESCE(message.date_edited, 0)");
    let retracted_at = changed_at(
        columns.date_retracted,
        "COALESCE(message.date_retracted, 0)",
    );
    let rows = match window {
        Window::Range { .. } => {
            "message.ROWID > ?1 AND message.ROWID <= ?2 ORDER BY message.ROWID".to_owned()
        }
        Window::Changed { .. } => {
            format!("MAX({edited_at}, {retracted_at}) > ?1 ORDER BY MAX({edited_at}, {retracted_at}) LIMIT ?2")
        }
    };
    format!(
        "SELECT message.ROWID, message.guid, message.date, message.text, message.attributedBody,
            message.is_from_me, message.associated_message_type, message.associated_message_guid,
            {}, {}, {}, {}, chat.guid, sender.id
        FROM message
        JOIN chat_message_join ON chat_message_join.message_id = message.ROWID
        JOIN chat ON chat.ROWID = chat_message_join.chat_id
        LEFT JOIN handle AS sender ON sender.ROWID = message.handle_id
        WHERE {rows}",
        when(columns.date_edited, "NULLIF(message.date_edited, 0)"),
        when(columns.date_retracted, "NULLIF(message.date_retracted, 0)"),
        when(
            columns.thread_originator_guid,
            "message.thread_originator_guid"
        ),
        when(columns.service, "message.service"),
    )
}

macro_rules! attachments {
    ($rows:literal) => {
        concat!(
            "SELECT message.guid, attachment.guid, attachment.filename, attachment.transfer_name,
                attachment.mime_type, attachment.total_bytes
            FROM message_attachment_join
            JOIN message ON message.ROWID = message_attachment_join.message_id
            JOIN attachment ON attachment.ROWID = message_attachment_join.attachment_id
            WHERE message.ROWID ",
            $rows
        )
    };
}

/// Names and sizes only, never the bytes.
pub const ATTACHMENTS_IN_RANGE: &str = attachments!("> ?1 AND message.ROWID <= ?2");

/// The same for rows scattered over the history, as edits are.
pub fn attachments_of(row_ids: &[i64]) -> String {
    let ids: Vec<String> = row_ids.iter().map(i64::to_string).collect();
    format!(attachments!("IN ({})"), ids.join(", "))
}

/// The files of one `attachment` range, with their message. Left out: a file of
/// an unsent message, and one whose message is in no chat.
pub fn files(columns: Columns) -> String {
    let kept = if columns.date_retracted {
        "AND COALESCE(message.date_retracted, 0) = 0"
    } else {
        ""
    };
    format!(
        "SELECT attachment.ROWID, message.date, message.guid, attachment.guid, attachment.filename,
            attachment.transfer_name, attachment.mime_type, attachment.total_bytes
        FROM attachment
        JOIN message_attachment_join ON message_attachment_join.attachment_id = attachment.ROWID
        JOIN message ON message.ROWID = message_attachment_join.message_id
        WHERE attachment.ROWID > ?1 AND attachment.ROWID <= ?2 {kept}
            AND EXISTS (SELECT 1 FROM chat_message_join WHERE chat_message_join.message_id = message.ROWID)
        ORDER BY attachment.ROWID"
    )
}
