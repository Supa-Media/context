//! The backup contract's constants, as `packages/communications/src/backup.js`
//! states them. The gateway holds every one of these on its side too.

pub const BACKUP_VERSION: u8 = 1;
pub const BATCH_ROUTE: &str = "/messages/imessage/batch";
pub const FILE_ROUTE: &str = "/messages/imessage/file";
pub const LOG_ROUTE: &str = "/messages/imessage/log";
/// Every object the backup keeps in the person's bucket is under this.
pub const BACKUP_PREFIX: &str = ".context/messages/imessage/";

/// Records in one batch.
pub const MAX_RECORDS: usize = 2000;
/// Bytes of one batch's JSON body.
pub const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
/// Bytes of one copied file. Anything larger stays on the Mac.
pub const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;
/// UTF-16 units of an id or a handle, and files on one message, as the gateway keeps them.
pub const MAX_ID: usize = 200;
pub const MAX_FILES: usize = 40;

/// The largest integer JavaScript holds exactly. The gateway drops a size past it.
pub const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

const VIDEO_EXTENSIONS: [&str; 12] = [
    "mov", "mp4", "m4v", "avi", "mkv", "webm", "3gp", "3g2", "hevc", "mpg", "mpeg", "wmv",
];

/// Whether a file is a video, by its type or, when that says nothing, its name.
pub fn is_video(mime_type: Option<&str>, name: &str) -> bool {
    if mime_type.is_some_and(|kind| kind.to_lowercase().starts_with("video/")) {
        return true;
    }
    extension(name).is_some_and(|ext| VIDEO_EXTENSIONS.contains(&ext.as_str()))
}

/// What follows the last dot, lowercased.
pub fn extension(name: &str) -> Option<String> {
    name.rsplit_once('.').map(|(_, ext)| ext.to_lowercase())
}

/// A file's id, or its message's folder: 32 lowercase hex characters.
pub fn is_file_id(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}
