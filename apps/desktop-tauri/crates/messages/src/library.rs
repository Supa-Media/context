//! Everything this crate may read on the Mac, and nothing else: `chat.db` and
//! the Contacts databases, under the signed-in person's `~/Library`.
//!
//! No function takes a path. The databases are opened read-only and in place,
//! never copied, and closed after each answer so that Messages is never held up.

use std::io::ErrorKind;
use std::path::Path;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, Row};

use crate::contacts::{self, Contact, Names};
use crate::queries::{self, Columns};
use crate::records::Chat;

const ADDRESS_BOOK_FILE: &str = "AddressBook-v22.abcddb";
/// How long a read waits for Messages to finish writing.
const BUSY: Duration = Duration::from_secs(3);
/// How long one answer may read at all.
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
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Permission {
    Granted,
    /// macOS refused to show the Messages folder.
    Denied,
    /// There is no Messages database on this Mac, or something else is wrong.
    Unknown,
}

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

    /// Another home folder's, which is how the tests bring made-up Messages.
    pub fn at(home: &Path) -> Self {
        Self {
            home: home.to_owned(),
        }
    }

    fn messages_folder(&self) -> PathBuf {
        self.home.join("Library/Messages")
    }

    /// Looks at the Messages folder and reads nothing in it: macOS has no way to
    /// ask for Full Disk Access, or about it. The database itself is not opened
    /// to find out, because closing it again would drop the locks of an answer
    /// being read at the same moment.
    pub fn permission(&self) -> Permission {
        match std::fs::read_dir(self.messages_folder()) {
            Err(error) if error.kind() == ErrorKind::PermissionDenied => Permission::Denied,
            Ok(mut entries) => {
                if entries.any(|entry| entry.is_ok_and(|entry| entry.file_name() == "chat.db")) {
                    Permission::Granted
                } else {
                    Permission::Unknown
                }
            }
            Err(_) => Permission::Unknown,
        }
    }

    /// The account Messages is signed into. Shown masked, never sent.
    pub fn account(&self) -> Result<Option<String>, Unreadable> {
        let found = self.open()?.all(queries::ACCOUNT, [], |row| text(row, 0))?;
        Ok(found.into_iter().flatten().next())
    }

    pub(crate) fn open(&self) -> Result<ChatDb, Unreadable> {
        let db = open(&self.messages_folder().join("chat.db"))?;
        let mut open = ChatDb {
            db,
            columns: Columns::default(),
        };
        let names = open.all(queries::COLUMNS, [], |row| text(row, 0))?;
        open.columns = Columns::from_names(names.iter().flatten().map(String::as_str));
        Ok(open)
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

    /// The names in Contacts, by address; fewer, or none, when it cannot be read.
    pub(crate) fn names(&self) -> Names {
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
        Names::of(&found)
    }
}

/// `chat.db`, open for one answer.
pub(crate) struct ChatDb {
    pub db: Connection,
    pub columns: Columns,
}

impl ChatDb {
    pub fn all<T>(
        &self,
        sql: &str,
        bounds: impl rusqlite::Params,
        read: impl FnMut(&Row) -> rusqlite::Result<T>,
    ) -> Result<Vec<T>, Unreadable> {
        all(&self.db, sql, bounds, read)
    }

    /// Every conversation, with who is in it.
    pub fn chats(&self) -> Result<Vec<Chat>, Unreadable> {
        let mut chats = self.all(queries::CHATS, [], |row| {
            Ok(Chat::new(
                row.get(0)?,
                text(row, 1)?,
                text(row, 2)?,
                text(row, 3)?,
            ))
        })?;
        chats.retain(|chat| !chat.id.is_empty());
        chats.sort_by_key(|chat| chat.row_id);
        for (chat, address) in self.all(queries::MEMBERS, [], |row| {
            Ok((row.get::<_, i64>(0)?, text(row, 1)?))
        })? {
            let at = chats.binary_search_by_key(&chat, |chat| chat.row_id);
            if let (Ok(at), Some(address)) = (at, address.filter(|address| !address.is_empty())) {
                let members = &mut chats[at].members;
                if !members.contains(&address) {
                    members.push(address);
                }
            }
        }
        Ok(chats)
    }
}

fn is_source_name(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn open(path: &std::path::Path) -> Result<Connection, Unreadable> {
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
    let mut statement = db.prepare_cached(sql)?;
    let rows = statement
        .query_map(bounds, read)?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/// A text column. A sender's bytes can be anything, so ones that are not UTF-8 are replaced, not refused.
pub(crate) fn text(row: &Row, at: usize) -> rusqlite::Result<Option<String>> {
    Ok(match row.get_ref(at)? {
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        _ => None,
    })
}

pub(crate) fn integer(row: &Row, at: usize) -> rusqlite::Result<Option<i64>> {
    Ok(match row.get_ref(at)? {
        ValueRef::Integer(value) => Some(value),
        _ => None,
    })
}

#[cfg(test)]
#[path = "library_tests.rs"]
mod tests;
