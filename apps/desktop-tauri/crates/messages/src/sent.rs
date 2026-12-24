//! What became of a text this Mac was asked to send, for the sending crate
//! (`crates/messages-send`). Read-only, like everything here.

use serde::Serialize;

use crate::contacts::same_address;
use crate::library::{integer, text, Library, Unreadable};
use crate::queries;
use crate::records::{self, service, Chat};

/// A text in Messages' own record of what this person sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sent {
    pub row_id: i64,
    pub guid: Option<String>,
    /// It left this Mac.
    pub is_sent: bool,
    pub is_delivered: bool,
    /// Apple's own number for what went wrong; 0 is nothing.
    pub error: i64,
    /// `iMessage`, `SMS`, `RCS` or `other`.
    pub service: &'static str,
}

/// Who an address is, as far as this Mac knows.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Person {
    /// The contact's name, when every contact with this address has the same one.
    pub name: Option<String>,
    /// What carried the newest message of a conversation with only them.
    pub service: Option<&'static str>,
}

impl Library {
    /// The newest row, to look after with [`Library::sent`].
    pub fn newest_row(&self) -> Result<i64, Unreadable> {
        let open = self.open()?;
        Ok(open
            .db
            .query_row(queries::NEWEST_ROW, [], |row| row.get(0))?)
    }

    /// The first text after `after_row` that this person sent to `address`, and nobody else, with exactly these words.
    pub fn sent(
        &self,
        after_row: i64,
        address: &str,
        words: &str,
    ) -> Result<Option<Sent>, Unreadable> {
        let open = self.open()?;
        let theirs = alone_with(&open.chats()?, address);
        let mut statement = open.db.prepare(&queries::sent_after(open.columns))?;
        let mut rows = statement.query([after_row])?;
        while let Some(row) = rows.next()? {
            if !theirs.contains(&row.get(7)?) || records::words(row, 2, 3)? != words.trim() {
                continue;
            }
            return Ok(Some(Sent {
                row_id: row.get(0)?,
                guid: text(row, 1)?,
                is_sent: integer(row, 4)? == Some(1),
                is_delivered: integer(row, 5)? == Some(1),
                error: integer(row, 6)?.unwrap_or(0),
                service: service(text(row, 8)?.as_deref()),
            }));
        }
        Ok(None)
    }

    pub fn person(&self, address: &str) -> Result<Person, Unreadable> {
        let open = self.open()?;
        let theirs = alone_with(&open.chats()?, address);
        let carrier = match queries::last_service(open.columns, &theirs) {
            Some(sql) => open.all(&sql, [], |row| text(row, 0))?.pop().flatten(),
            None => None,
        };
        Ok(Person {
            name: self.names().get(address).map(str::to_owned),
            service: carrier.map(|carrier| service(Some(&carrier))),
        })
    }
}

/// The conversations with this person and nobody else. iMessage and SMS keep one each.
fn alone_with(chats: &[Chat], address: &str) -> Vec<i64> {
    let alone = chats
        .iter()
        .filter(|chat| matches!(&chat.members[..], [member] if same_address(member, address)));
    alone.map(|chat| chat.row_id).collect()
}
