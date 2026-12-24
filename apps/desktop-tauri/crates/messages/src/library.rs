//! Everything this crate may read on the Mac, and nothing else: `chat.db`, the
//! files Messages keeps in `Attachments`, and the Contacts databases, all under
//! the signed-in person's `~/Library`.
//!
//! No function takes a path. A caller can name a row range or the filename a
//! row holds, and each filename is checked, after links are followed, to be
//! inside `Attachments`. The databases are opened read-only and in place, never
//! copied, and closed after each read so that Messages is never held up.

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, Row};
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use crate::contacts::{self, Contact};
use crate::contract::MAX_FILE_BYTES;
use crate::queries::{self, Columns, Window};
use crate::rows::{AttachmentRow, ChatRow, FileRow, MemberRow, MessageRow};

const ADDRESS_BOOK_FILE: &str = "AddressBook-v22.abcddb";
/// How long a read waits for Messages to finish writing.
const BUSY: Duration = Duration::from_secs(3);
/// How long one read may take at all.
const DEADLINE: Duration = Duration::from_secs(15);

/// A read that failed. It carries no detail on purpose: SQLite's message can
/// quote a piece of somebody's texts.
#[derive(Debug, PartialEq, Eq)]
pub struct Unreadable;

impl From<rusqlite::Error> for Unreadable {
    fn from(_: rusqlite::Error) -> Self {
        Self
    }
}

/// Whether this app holds Full Disk Access, as far as trying can tell.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Permission {
    Granted,
    /// macOS refused to open the database.
    Denied,
    /// Not tried, or failed for a reason that granting access would not fix.
    Unknown,
}

/// One file's bytes, or why there are none.
#[derive(Debug, PartialEq, Eq)]
pub enum FileRead {
    Bytes(Vec<u8>),
    /// Not on this Mac, or not somewhere this app reads.
    Missing,
    TooLarge,
}

/// How many `message` rows there are, and the highest ROWID.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Totals {
    pub max_row_id: i64,
    pub rows: i64,
}

/// What a pass reads. [`Library`] is the real one; the pass's tests script theirs.
pub trait Source: Send + Sync + 'static {
    fn columns(&self) -> Result<Columns, Unreadable>;
    fn totals(&self) -> Result<Totals, Unreadable>;
    fn chats(&self) -> Result<(Vec<ChatRow>, Vec<MemberRow>), Unreadable>;
    /// Every Contacts row with an address; fewer, or none, when Contacts cannot be read.
    fn contacts(&self) -> Vec<Contact>;
    /// The messages of one window, with their files' names and sizes.
    fn messages(
        &self,
        window: Window,
        columns: Columns,
    ) -> Result<(Vec<MessageRow>, Vec<AttachmentRow>), Unreadable>;
    fn max_attachment_id(&self) -> Result<i64, Unreadable>;
    fn files(&self, after: i64, through: i64, columns: Columns)
        -> Result<Vec<FileRow>, Unreadable>;
    fn read_file(&self, filename: Option<&str>) -> FileRead;
}

/// The size and time of the database and its write-ahead log.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Written([Option<(u64, SystemTime)>; 2]);

/// The signed-in person's `~/Library`.
#[derive(Clone, Debug)]
pub struct Library {
    home: PathBuf,
}

impl Library {
    /// `None` when the system does not say where home is.
    pub fn of_this_person() -> Option<Self> {
        std::env::home_dir()
            .filter(|home| home.is_absolute())
            .map(|home| Self { home })
    }

    #[cfg(test)]
    pub fn at(home: &Path) -> Self {
        Self {
            home: home.to_owned(),
        }
    }

    pub(crate) fn messages_folder(&self) -> PathBuf {
        self.home.join("Library/Messages")
    }

    fn chat_db_path(&self) -> PathBuf {
        self.messages_folder().join("chat.db")
    }

    fn attachments(&self) -> PathBuf {
        self.messages_folder().join("Attachments")
    }

    /// When Messages last wrote, as far as the files say. Opening the database
    /// can itself touch the folder, and an empty log says nothing, so a watcher
    /// compares this rather than trusting that an event is news.
    pub fn written(&self) -> Written {
        let of = |name: &str| {
            let info = std::fs::metadata(self.messages_folder().join(name)).ok()?;
            (info.len() > 0)
                .then(|| Some((info.len(), info.modified().ok()?)))
                .flatten()
        };
        Written([of("chat.db"), of("chat.db-wal")])
    }

    /// Try to open `chat.db`, and read nothing from it. macOS has no way to ask
    /// for Full Disk Access, or about it.
    ///
    /// Never call this while a connection to `chat.db` is open: closing a file
    /// drops every POSIX lock the process holds on it, SQLite's included.
    pub fn permission(&self) -> Permission {
        match File::open(self.chat_db_path()) {
            Ok(_) => Permission::Granted,
            Err(error) if error.kind() == ErrorKind::PermissionDenied => Permission::Denied,
            Err(_) => Permission::Unknown,
        }
    }

    fn chat_db(&self) -> Result<Connection, Unreadable> {
        open(&self.chat_db_path())
    }

    /// The account Messages is signed into. Shown masked, never sent.
    pub fn account(&self) -> Result<Option<String>, Unreadable> {
        Ok(
            all(&self.chat_db()?, queries::ACCOUNT, [], |row| text(row, 0))?
                .into_iter()
                .flatten()
                .next(),
        )
    }

    /// How many rows sit at or above `from`, and the earliest date among them.
    pub fn reached(&self, from: i64) -> Result<(i64, Option<i64>), Unreadable> {
        let db = self.chat_db()?;
        Ok(db.query_row(queries::ROWS_FROM, [from], |row| {
            Ok((row.get(0)?, integer(row, 1)?))
        })?)
    }

    /// The top-level Contacts database and one for each account.
    fn address_books(&self) -> Vec<PathBuf> {
        let root = self.home.join("Library/Application Support/AddressBook");
        let sources = std::fs::read_dir(root.join("Sources"))
            .into_iter()
            .flatten()
            .flatten();
        let accounts =
            sources.filter(|entry| entry.file_name().to_str().is_some_and(is_source_name));
        std::iter::once(root.join(ADDRESS_BOOK_FILE))
            .chain(accounts.map(|entry| entry.path().join(ADDRESS_BOOK_FILE)))
            .filter(|path| path.exists())
            .collect()
    }

    /// Where a row's file is, or `None` when that is anywhere but inside `Attachments`.
    fn attachment_path(&self, filename: &str) -> Option<PathBuf> {
        let named = match filename.strip_prefix("~/") {
            Some(rest) => self.home.join(rest),
            None => PathBuf::from(filename),
        };
        let root = self.attachments();
        let plain = without_dots(&named)?;
        if !is_inside(&plain, &root) {
            return None;
        }
        // Again with links followed: one that points out of the folder is refused.
        let real = plain.canonicalize().ok()?;
        is_inside(&real, &root.canonicalize().ok()?).then_some(real)
    }
}

impl Source for Library {
    fn columns(&self) -> Result<Columns, Unreadable> {
        let names = all(&self.chat_db()?, queries::MESSAGE_COLUMNS, [], |row| {
            text(row, 0)
        })?;
        Ok(Columns::from_names(
            names.iter().flatten().map(String::as_str),
        ))
    }

    fn totals(&self) -> Result<Totals, Unreadable> {
        let read = |row: &Row| {
            Ok(Totals {
                max_row_id: row.get(0)?,
                rows: row.get(1)?,
            })
        };
        Ok(self.chat_db()?.query_row(queries::TOTALS, [], read)?)
    }

    fn chats(&self) -> Result<(Vec<ChatRow>, Vec<MemberRow>), Unreadable> {
        let db = self.chat_db()?;
        let chats = all(&db, queries::CHATS, [], |row| {
            Ok(ChatRow {
                guid: text(row, 0)?,
                display_name: text(row, 1)?,
                service: text(row, 2)?,
            })
        })?;
        let members = all(&db, queries::MEMBERS, [], |row| {
            Ok(MemberRow {
                chat: text(row, 0)?,
                address: text(row, 1)?,
            })
        })?;
        Ok((chats, members))
    }

    fn contacts(&self) -> Vec<Contact> {
        let mut found = Vec::new();
        for path in self.address_books() {
            for sql in [contacts::PHONES, contacts::EMAILS] {
                // One unreadable account costs its names and nothing else.
                let read = open(&path).and_then(|db| {
                    all(&db, sql, [], |row| {
                        Ok(Contact {
                            first: text(row, 0)?,
                            last: text(row, 1)?,
                            nickname: text(row, 2)?,
                            organization: text(row, 3)?,
                            address: text(row, 4)?,
                        })
                    })
                });
                found.extend(read.unwrap_or_default());
            }
        }
        found
    }

    fn messages(
        &self,
        window: Window,
        columns: Columns,
    ) -> Result<(Vec<MessageRow>, Vec<AttachmentRow>), Unreadable> {
        let db = self.chat_db()?;
        let bounds = window.bounds();
        let messages = all(&db, &queries::messages(window, columns), bounds, message)?;
        let files = match window {
            Window::Range { .. } => all(&db, queries::ATTACHMENTS_IN_RANGE, bounds, |row| {
                attachment(row, 0)
            })?,
            Window::Changed { .. } => {
                let ids: Vec<i64> = messages.iter().map(|row| row.row_id).collect();
                all(&db, &queries::attachments_of(&ids), [], |row| {
                    attachment(row, 0)
                })?
            }
        };
        Ok((messages, files))
    }

    fn max_attachment_id(&self) -> Result<i64, Unreadable> {
        Ok(self
            .chat_db()?
            .query_row(queries::MAX_ATTACHMENT, [], |row| row.get(0))?)
    }

    fn files(
        &self,
        after: i64,
        through: i64,
        columns: Columns,
    ) -> Result<Vec<FileRow>, Unreadable> {
        all(
            &self.chat_db()?,
            &queries::files(columns),
            [after, through],
            |row| {
                Ok(FileRow {
                    row_id: row.get(0)?,
                    sent_ns: integer(row, 1)?,
                    file: attachment(row, 2)?,
                })
            },
        )
    }

    fn read_file(&self, filename: Option<&str>) -> FileRead {
        let Some(path) = filename.and_then(|name| self.attachment_path(name)) else {
            return FileRead::Missing;
        };
        read_capped(&path).unwrap_or(FileRead::Missing)
    }
}

fn read_capped(path: &Path) -> std::io::Result<FileRead> {
    // Asked before opening: opening a pipe would wait for a writer.
    let info = std::fs::metadata(path)?;
    if !info.is_file() {
        return Ok(FileRead::Missing);
    }
    if info.len() > MAX_FILE_BYTES {
        return Ok(FileRead::TooLarge);
    }
    let mut bytes = Vec::with_capacity(info.len() as usize);
    File::open(path)?
        .take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)?;
    Ok(if bytes.len() as u64 > MAX_FILE_BYTES {
        FileRead::TooLarge
    } else {
        FileRead::Bytes(bytes)
    })
}

fn is_source_name(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn is_inside(path: &Path, folder: &Path) -> bool {
    path != folder && path.starts_with(folder)
}

/// An absolute path with `.` and `..` worked out on paper, or `None` for a relative one.
fn without_dots(path: &Path) -> Option<PathBuf> {
    let mut plain = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                plain.pop();
            }
            Component::CurDir => {}
            other => plain.push(other),
        }
    }
    plain.is_absolute().then_some(plain)
}

fn open(path: &Path) -> Result<Connection, Unreadable> {
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.busy_timeout(BUSY)?;
    let started = Instant::now();
    db.progress_handler(10_000, Some(move || started.elapsed() > DEADLINE));
    Ok(db)
}

fn all<T>(
    db: &Connection,
    sql: &str,
    bounds: impl rusqlite::Params,
    read: impl FnMut(&Row) -> rusqlite::Result<T>,
) -> Result<Vec<T>, Unreadable> {
    let mut statement = db.prepare(sql)?;
    let rows = statement
        .query_map(bounds, read)?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

fn message(row: &Row) -> rusqlite::Result<MessageRow> {
    Ok(MessageRow {
        row_id: row.get(0)?,
        guid: text(row, 1)?,
        sent_ns: integer(row, 2)?,
        text: text(row, 3)?,
        attributed_body: row
            .get_ref(4)?
            .as_bytes_or_null()
            .ok()
            .flatten()
            .map(<[u8]>::to_vec),
        from_me: integer(row, 5)? == Some(1),
        associated_type: integer(row, 6)?.unwrap_or(0),
        associated_guid: text(row, 7)?,
        edited_ns: integer(row, 8)?,
        retracted_ns: integer(row, 9)?,
        reply_to: text(row, 10)?,
        service: text(row, 11)?,
        chat: text(row, 12)?,
        sender: text(row, 13)?,
    })
}

fn attachment(row: &Row, from: usize) -> rusqlite::Result<AttachmentRow> {
    Ok(AttachmentRow {
        message: text(row, from)?,
        guid: text(row, from + 1)?,
        filename: text(row, from + 2)?,
        transfer_name: text(row, from + 3)?,
        mime_type: text(row, from + 4)?,
        total_bytes: integer(row, from + 5)?,
    })
}

/// A text column. A sender's bytes can be anything, so ones that are not UTF-8 are replaced, not refused.
fn text(row: &Row, at: usize) -> rusqlite::Result<Option<String>> {
    Ok(match row.get_ref(at)? {
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        _ => None,
    })
}

fn integer(row: &Row, at: usize) -> rusqlite::Result<Option<i64>> {
    Ok(match row.get_ref(at)? {
        ValueRef::Integer(value) => Some(value),
        _ => None,
    })
}

#[cfg(test)]
#[path = "library_tests.rs"]
mod tests;
