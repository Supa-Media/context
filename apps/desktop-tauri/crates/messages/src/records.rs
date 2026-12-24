//! Rows of `chat.db` in, backup records out. Pure.
//!
//! A tapback is a record of its own, naming its target. An unsent message is a
//! record with no words and no files, so the copy forgets what its sender took
//! back; nothing else deleted on the Mac touches the backup. No record ever
//! holds a path on this Mac.
//!
//! The field order is the JavaScript app's: the digests in the cursor are of
//! this JSON, so a change here sends every chat and name again.

use serde::Serialize;
use std::collections::{BTreeSet, HashMap};

use crate::apple_time::apple_iso;
use crate::attributed_body;
use crate::contract::{BACKUP_VERSION, MAX_SAFE_INTEGER};
use crate::rows::{AttachmentRow, ChatRow, MemberRow, MessageRow};
use crate::text::{digest_id, js_cmp, js_trim};

#[derive(Clone, Debug, Serialize)]
pub struct Record {
    v: u8,
    #[serde(flatten)]
    body: Body,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Body {
    Message(Message),
    Reaction(Reaction),
    Chat(Chat),
    Person { handle: String, name: String },
}

#[derive(Clone, Debug, Serialize)]
struct Message {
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
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
struct Reaction {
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
struct Chat {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    members: Vec<String>,
    service: &'static str,
}

fn is_false(value: &bool) -> bool {
    !value
}

impl Record {
    fn new(body: Body) -> Self {
        Self {
            v: BACKUP_VERSION,
            body,
        }
    }

    pub fn person(handle: String, name: String) -> Self {
        Self::new(Body::Person { handle, name })
    }

    /// Who is in this conversation; nobody for any other record.
    pub fn members(&self) -> &[String] {
        match &self.body {
            Body::Chat(chat) => &chat.members,
            _ => &[],
        }
    }
}

fn filled(value: Option<String>) -> Option<String> {
    value.filter(|text| !text.is_empty())
}

fn trimmed(value: Option<&str>) -> Option<String> {
    value
        .map(js_trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

fn service(value: Option<&str>) -> &'static str {
    match value {
        Some("iMessage") => "iMessage",
        Some("SMS") => "SMS",
        Some("RCS") => "RCS",
        _ => "other",
    }
}

/// The id a file goes by in the backup; none for a file Apple gave no id.
pub fn file_id(attachment_guid: Option<&str>) -> Option<String> {
    attachment_guid
        .filter(|guid| !guid.is_empty())
        .map(digest_id)
}

fn sent_file(row: &AttachmentRow) -> SentFile {
    // The name it was sent with, else the last part of where it is kept. Never the rest of that.
    let stored = || {
        row.filename
            .as_deref()
            .and_then(|path| trimmed(path.rsplit('/').next()))
    };
    SentFile {
        id: file_id(row.guid.as_deref()),
        name: trimmed(row.transfer_name.as_deref()).or_else(stored),
        mime_type: filled(row.mime_type.clone()),
        bytes: row
            .total_bytes
            .filter(|bytes| (0..=MAX_SAFE_INTEGER).contains(bytes)),
    }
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

/// The records of one window, in the order of its rows.
pub fn messages(rows: Vec<MessageRow>, attachments: &[AttachmentRow]) -> Vec<Record> {
    let mut files: HashMap<&str, Vec<&AttachmentRow>> = HashMap::new();
    for file in attachments {
        if let Some(message) = file.message.as_deref() {
            files.entry(message).or_default().push(file);
        }
    }
    rows.into_iter()
        .filter_map(|row| record(row, &files))
        .map(Record::new)
        .collect()
}

fn record(row: MessageRow, files: &HashMap<&str, Vec<&AttachmentRow>>) -> Option<Body> {
    let at = apple_iso(row.sent_ns?)?;
    let id = filled(row.guid)?;
    let chat = filled(row.chat)?;
    let me = row.from_me;
    let from = if me { None } else { filled(row.sender) };

    if (2000..4000).contains(&row.associated_type) {
        let target = tapback_target(&filled(row.associated_guid)?).to_owned();
        let removed = row.associated_type >= 3000;
        let reaction = reaction_name(row.associated_type);
        return Some(Body::Reaction(Reaction {
            id,
            chat,
            at,
            me,
            from,
            target,
            reaction,
            removed,
        }));
    }

    let unsent = row.retracted_ns.is_some();
    let edited = row.edited_ns.and_then(apple_iso);
    let (text, files) = if unsent {
        (String::new(), Vec::new())
    } else {
        let archived = || {
            row.attributed_body
                .as_deref()
                .and_then(attributed_body::plain_text)
        };
        let text = trimmed(row.text.as_deref())
            .or_else(archived)
            .unwrap_or_default();
        let files = files
            .get(id.as_str())
            .into_iter()
            .flatten()
            .map(|file| sent_file(file))
            .collect();
        (text, files)
    };
    // Nothing in it and nothing changed about it: a group renamed, someone added.
    if text.is_empty() && files.is_empty() && !unsent && edited.is_none() {
        return None;
    }
    Some(Body::Message(Message {
        id,
        chat,
        at,
        me,
        from,
        text,
        service: service(row.service.as_deref()),
        edited,
        unsent,
        reply_to: filled(row.reply_to),
        files,
    }))
}

/// One record for each conversation, with who is in it.
pub fn chats(rows: Vec<ChatRow>, members: &[MemberRow]) -> Vec<Record> {
    let mut by_chat: HashMap<&str, BTreeSet<&str>> = HashMap::new();
    for row in members {
        if let (Some(chat), Some(address)) = (row.chat.as_deref(), row.address.as_deref()) {
            if !chat.is_empty() && !address.is_empty() {
                by_chat.entry(chat).or_default().insert(address);
            }
        }
    }
    let mut chats: Vec<Chat> = rows
        .into_iter()
        .filter_map(|row| {
            let id = filled(row.guid)?;
            let mut members: Vec<String> = by_chat
                .get(id.as_str())
                .into_iter()
                .flatten()
                .map(|&member| member.to_owned())
                .collect();
            members.sort_by(|a, b| js_cmp(a, b));
            Some(Chat {
                id,
                name: trimmed(row.display_name.as_deref()),
                members,
                service: service(row.service.as_deref()),
            })
        })
        .collect();
    chats.sort_by(|a, b| js_cmp(&a.id, &b.id));
    chats
        .into_iter()
        .map(|chat| Record::new(Body::Chat(chat)))
        .collect()
}

#[cfg(test)]
#[path = "records_tests.rs"]
mod tests;
