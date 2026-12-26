//! What this crate needs to know, read by the crate that reads Messages.

use context_messages::{Library, Permission, Sent};

use crate::sender::{Person, SentRow, Texts};

/// Anything that could not be read is not known, which never counts as delivered.
impl Texts for Library {
    fn readable(&self) -> bool {
        self.permission() == Permission::Granted
    }
    fn newest_row(&self) -> Option<i64> {
        Library::newest_row(self).ok()
    }
    fn sent(&self, after_row: i64, address: &str, text: &str) -> Option<SentRow> {
        let found = Library::sent(self, after_row, address, text).ok()?;
        found.map(SentRow::from)
    }
    fn person(&self, address: &str) -> Person {
        let found = Library::person(self, address).unwrap_or_default();
        Person {
            name: found.name,
            service: found.service.map(str::to_owned),
        }
    }
}

impl From<Sent> for SentRow {
    fn from(row: Sent) -> Self {
        Self {
            sent: row.is_sent,
            delivered: row.is_delivered,
            failed: row.error != 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn any_error_of_apples_is_a_text_that_failed() {
        let row = |is_sent, is_delivered, error| {
            SentRow::from(Sent {
                row_id: 7,
                guid: None,
                is_sent,
                is_delivered,
                error,
                service: "iMessage",
            })
        };
        let said = |row: SentRow| (row.sent, row.delivered, row.failed);
        assert_eq!(said(row(true, true, 0)), (true, true, false));
        assert_eq!(said(row(true, false, 0)), (true, false, false));
        assert_eq!(said(row(false, false, 22)), (false, false, true));
    }
}
