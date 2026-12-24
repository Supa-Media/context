//! The rows the backup reads, before anything is decided about them.

#[derive(Clone, Debug, Default)]
pub struct MessageRow {
    pub row_id: i64,
    pub guid: Option<String>,
    pub sent_ns: Option<i64>,
    pub text: Option<String>,
    pub attributed_body: Option<Vec<u8>>,
    pub from_me: bool,
    /// 2000 to 3999 is a tapback on `associated_guid`.
    pub associated_type: i64,
    pub associated_guid: Option<String>,
    /// `None` when never edited, or when this macOS does not say.
    pub edited_ns: Option<i64>,
    pub retracted_ns: Option<i64>,
    pub reply_to: Option<String>,
    pub service: Option<String>,
    pub chat: Option<String>,
    pub sender: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct AttachmentRow {
    /// The guid of the message it came with.
    pub message: Option<String>,
    pub guid: Option<String>,
    /// Where Messages keeps it on this Mac. Never sent.
    pub filename: Option<String>,
    /// What it was called when it was sent.
    pub transfer_name: Option<String>,
    pub mime_type: Option<String>,
    pub total_bytes: Option<i64>,
}

#[derive(Clone, Debug, Default)]
pub struct FileRow {
    pub row_id: i64,
    pub sent_ns: Option<i64>,
    pub file: AttachmentRow,
}

#[derive(Clone, Debug, Default)]
pub struct ChatRow {
    pub guid: Option<String>,
    pub display_name: Option<String>,
    pub service: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct MemberRow {
    pub chat: Option<String>,
    pub address: Option<String>,
}
