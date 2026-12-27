//! Rows of `chat.db` as the assistant is told of them. Their shapes are the
//! ones the Messages backup keeps (`packages/communications/src/backup.js`), so
//! `apps/mcp/src/tools/texts.js` writes an answer from either the same way.
//!
//! An unsent message has no words and no files. No record holds a path on this
//! Mac.

use rusqlite::{Row, Statement};
use serde::Serialize;

use crate::apple_time::apple_iso;
use crate::attributed_body;
use crate::library::{integer, text, ChatDb, Unreadable};
use crate::queries;

/// The longest text sent whole, in characters. The assistant is shown fewer.
const MOST_WORDS: usize = 2_000;
const MOST_FILES: usize = 40;

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Record {
    Message(Message),
    Reaction(Reaction),
}

#[derive(Clone, Debug, Serialize)]
pub struct Message {
    id: String,
    chat: String,
    at: String,
    me: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    text: String,
    service: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    edited: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    unsent: bool,
    #[serde(rename = "replyTo", skip_serializing_if = "Option::is_none")]
    reply_to: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    files: Vec<SentFile>,
}

#[derive(Clone, Debug, Serialize)]
struct SentFile {
    name: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Reaction {
    id: String,
    chat: String,
    at: String,
    me: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    target: String,
    reaction: &'static str,
    #[serde(skip_serializing_if = "is_false")]
    removed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Chat {
    #[serde(skip)]
    pub row_id: i64,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub members: Vec<String>,
    pub service: &'static str,
}

fn is_false(value: &bool) -> bool {
    !value
}

impl Chat {
    pub fn new(
        row_id: i64,
        guid: Option<String>,
        name: Option<String>,
        carrier: Option<String>,
    ) -> Self {
        Self {
            row_id,
            id: guid.unwrap_or_default(),
            name: name.as_deref().and_then(filled),
            members: Vec::new(),
            service: service(carrier.as_deref()),
        }
    }
}

impl Record {
    pub fn from(&self) -> Option<&str> {
        match self {
            Self::Message(Message { from, .. }) | Self::Reaction(Reaction { from, .. }) => {
                from.as_deref()
            }
        }
    }
}

fn filled(value: &str) -> Option<String> {
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

pub fn service(value: Option<&str>) -> &'static str {
    match value {
        Some("iMessage") => "iMessage",
        Some("SMS") => "SMS",
        Some("RCS") => "RCS",
        _ => "other",
    }
}

/// The words of a message: the plain column, or the archive when that is empty.
/// Each picture in it is a placeholder character, which is not a word.
pub fn words(row: &Row, plain: usize, archived: usize) -> rusqlite::Result<String> {
    let clean = |words: &str| words.replace('\u{fffc}', "").trim().to_owned();
    let words = text(row, plain)?.map(|words| clean(&words));
    if let Some(words) = words.filter(|words| !words.is_empty()) {
        return Ok(words);
    }
    let blob = row.get_ref(archived)?.as_blob_or_null().ok().flatten();
    Ok(blob
        .and_then(attributed_body::plain_text)
        .map(clean)
        .unwrap_or_default())
}

/// `p:0/GUID`, `bp:GUID` or a bare guid: the message a tapback is on.
fn tapback_target(guid: &str) -> &str {
    if guid.starts_with("p:") {
        if let Some((_, target)) = guid.split_once('/') {
            return target;
        }
    }
    guid.strip_prefix("bp:").unwrap_or(guid)
}

fn reaction_name(kind: i64) -> &'static str {
    match kind % 1000 {
        0 => "loved",
        1 => "liked",
        2 => "disliked",
        3 => "laughed",
        4 => "emphasized",
        5 => "questioned",
        // Newer kinds, such as an emoji of the sender's choosing.
        _ => "reacted",
    }
}

/// Reads single messages, by row.
pub struct Reader<'db> {
    message: Statement<'db>,
    files: Statement<'db>,
}

impl<'db> Reader<'db> {
    pub fn new(open: &'db ChatDb) -> Result<Self, Unreadable> {
        Ok(Self {
            message: open.db.prepare(&queries::message(open.columns))?,
            files: open.db.prepare(queries::FILES)?,
        })
    }

    /// `None` for a row that is not something somebody said or did: a group renamed, someone added.
    pub fn read(&mut self, row_id: i64, chat: &str) -> Result<Option<Record>, Unreadable> {
        let files: Vec<SentFile> = self
            .files
            .query_map([row_id], sent_file)?
            .take(MOST_FILES)
            .collect::<Result<_, _>>()?;
        let mut rows = self.message.query([row_id])?;
        let Some(row) = rows.next()? else {
            return Ok(None);
        };
        Ok(record(row, chat, files)?)
    }
}

fn sent_file(row: &Row) -> rusqlite::Result<SentFile> {
    // The name it was sent with, else the last part of where it is kept. Never the rest of that.
    let kept = text(row, 1)?.and_then(|path| filled(path.rsplit('/').next()?));
    Ok(SentFile {
        name: text(row, 0)?
            .as_deref()
            .and_then(filled)
            .or(kept)
            .unwrap_or_else(|| "a file".to_owned()),
        mime_type: text(row, 2)?.as_deref().and_then(filled),
        bytes: integer(row, 3)?.filter(|bytes| *bytes >= 0),
    })
}

fn record(row: &Row, chat: &str, files: Vec<SentFile>) -> rusqlite::Result<Option<Record>> {
    let field = |at| Ok::<_, rusqlite::Error>(text(row, at)?.as_deref().and_then(filled));
    let (Some(id), Some(at)) = (field(0)?, integer(row, 1)?.and_then(apple_iso)) else {
        return Ok(None);
    };
    let chat = chat.to_owned();
    let me = integer(row, 4)? == Some(1);
    let from = if me { None } else { field(7)? };

    let kind = integer(row, 5)?.unwrap_or(0);
    if (2000..4000).contains(&kind) {
        let Some(on) = field(6)? else {
            return Ok(None);
        };
        return Ok(Some(Record::Reaction(Reaction {
            id,
            chat,
            at,
            me,
            from,
            target: tapback_target(&on).to_owned(),
            reaction: reaction_name(kind),
            removed: kind >= 3000,
        })));
    }

    let edited = integer(row, 8)?.and_then(apple_iso);
    let unsent = integer(row, 9)?.is_some();
    let (text, files) = if unsent {
        (String::new(), Vec::new())
    } else {
        (cut(words(row, 2, 3)?), files)
    };
    if text.is_empty() && files.is_empty() && !unsent {
        return Ok(None);
    }
    Ok(Some(Record::Message(Message {
        id,
        chat,
        at,
        me,
        from,
        text,
        service: service(field(11)?.as_deref()),
        edited,
        unsent,
        reply_to: field(10)?,
        files,
    })))
}

fn cut(mut text: String) -> String {
    if let Some((at, _)) = text.char_indices().nth(MOST_WORDS) {
        text.truncate(at);
        text.push('…');
    }
    text
}
