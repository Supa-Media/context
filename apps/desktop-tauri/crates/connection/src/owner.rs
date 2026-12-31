use std::fmt;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::record::ConnectionRecord;

/// Whose a connection is, in a form that can be saved beside what they made.
///
/// Both parts are hashes: they can be compared, and say nothing about anybody.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Owner {
    /// This one connection. Every new one is a new registration, so two people
    /// never share it.
    connection: String,
    /// The account behind it. `None` until the gateway has said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    account: Option<String>,
}

impl Owner {
    pub fn new(gateway: &str, client_id: &str, account: Option<&str>) -> Self {
        let name = |what: &str, value: &str| {
            let digest = Sha256::digest(format!("{what}\n{gateway}\n{value}"));
            digest.iter().map(|byte| format!("{byte:02x}")).collect()
        };
        Self {
            connection: name("connection", client_id),
            account: account.map(|id| name("account", id)),
        }
    }

    /// Hosting must survive token refresh and re-registration. Wait for the
    /// gateway to identify the account before reserving any local server ID.
    pub fn local_partition(&self) -> Option<&str> {
        self.account.as_deref()
    }

    /// Whether both are certainly one person. A doubt is a no.
    pub fn is(&self, other: &Self) -> bool {
        self.connection == other.connection
            || (self.account.is_some() && self.account == other.account)
    }

    /// This owner with the account that `now` knows and this one does not yet.
    pub fn learned(&self, now: &Self) -> Option<Self> {
        let news = self.connection == now.connection && self.account.is_none();
        (news && now.account.is_some()).then(|| now.clone())
    }
}

impl From<&ConnectionRecord> for Owner {
    fn from(record: &ConnectionRecord) -> Self {
        Self::new(
            &record.gateway_base_url,
            &record.client_id,
            record.account.as_deref(),
        )
    }
}

impl fmt::Debug for Owner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Owner")
            .field("account_known", &self.account.is_some())
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_same_connection_or_the_same_account_is_the_same_person() {
        let of = |client, account| Owner::new("https://a.example", client, account);
        let first = of("one", Some("ana"));
        assert!(first.is(&of("one", None)));
        assert!(first.is(&of("two", Some("ana"))));
        assert!(!first.is(&of("two", Some("ben"))));
        assert!(!first.is(&of("two", None)));
        assert!(!of("one", None).is(&of("two", None)));
        // The same name on another gateway is somebody else.
        assert!(!first.is(&Owner::new("https://b.example", "one", Some("ana"))));
    }

    #[test]
    fn hosting_waits_for_a_stable_account_partition() {
        let grant = |client, account| Owner::new("https://a.example", client, account);
        let legacy = grant("old", None);
        assert_eq!(legacy.local_partition(), None);
        let refreshed = legacy.learned(&grant("old", Some("ana"))).unwrap();
        let partition = refreshed.local_partition().unwrap();
        assert_eq!(grant("new", Some("ana")).local_partition(), Some(partition));
        assert_ne!(grant("new", Some("ben")).local_partition(), Some(partition));
    }

    #[test]
    fn an_account_is_learned_only_from_the_same_connection() {
        let of = |client, account| Owner::new("https://a.example", client, account);
        let unknown = of("one", None);
        assert_eq!(
            unknown.learned(&of("one", Some("ana"))),
            Some(of("one", Some("ana")))
        );
        assert_eq!(unknown.learned(&of("two", Some("ana"))), None);
        assert_eq!(unknown.learned(&of("one", None)), None);
        assert_eq!(
            of("one", Some("ana")).learned(&of("one", Some("ana"))),
            None
        );
    }
}
