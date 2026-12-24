//! Names for the numbers in `chat.db`, from the Mac's own Contacts.
//!
//! Only people in the answer are named; the address book itself is never sent.

use std::collections::hash_map::Entry;
use std::collections::HashMap;

pub const PHONES: &str = "SELECT r.ZFIRSTNAME, r.ZLASTNAME, r.ZNICKNAME, r.ZORGANIZATION, p.ZFULLNUMBER
    FROM ZABCDPHONENUMBER AS p JOIN ZABCDRECORD AS r ON r.Z_PK = p.ZOWNER WHERE p.ZFULLNUMBER IS NOT NULL";
pub const EMAILS: &str = "SELECT r.ZFIRSTNAME, r.ZLASTNAME, r.ZNICKNAME, r.ZORGANIZATION, e.ZADDRESS
    FROM ZABCDEMAILADDRESS AS e JOIN ZABCDRECORD AS r ON r.Z_PK = e.ZOWNER WHERE e.ZADDRESS IS NOT NULL";

/// One address of one contact.
#[derive(Clone, Debug, Default)]
pub struct Contact {
    pub first: Option<String>,
    pub last: Option<String>,
    pub nickname: Option<String>,
    pub organization: Option<String>,
    pub address: Option<String>,
}

impl Contact {
    fn name(&self) -> Option<String> {
        let part = |field: &Option<String>| {
            field
                .as_deref()
                .map(str::trim)
                .filter(|part| !part.is_empty())
                .map(str::to_owned)
        };
        let full: Vec<String> = [&self.first, &self.last]
            .into_iter()
            .filter_map(part)
            .collect();
        if full.is_empty() {
            part(&self.nickname).or_else(|| part(&self.organization))
        } else {
            Some(full.join(" "))
        }
    }
}

/// What two spellings of one address share: an email in lowercase, or a
/// number's last ten digits. Under seven digits is a short code, not a person.
fn address_key(address: &str) -> Option<String> {
    let trimmed = address.trim();
    if trimmed.contains('@') {
        return Some(trimmed.to_lowercase());
    }
    let digits = digits(trimmed);
    (digits.len() >= 7).then(|| digits[digits.len().saturating_sub(10)..].to_owned())
}

pub fn digits(text: &str) -> String {
    text.chars().filter(char::is_ascii_digit).collect()
}

/// Whether two addresses are the same person's. A short code is only itself.
pub fn same_address(a: &str, b: &str) -> bool {
    match (address_key(a), address_key(b)) {
        (Some(a), Some(b)) => a == b,
        (None, None) => a.trim() == b.trim(),
        _ => false,
    }
}

/// Who each address belongs to.
#[derive(Debug, Default)]
pub struct Names(HashMap<String, Option<String>>);

impl Names {
    /// An address two contacts name differently has no name: the wrong one is worse than none.
    pub fn of(contacts: &[Contact]) -> Self {
        let mut names: HashMap<String, Option<String>> = HashMap::new();
        for contact in contacts {
            let Some(key) = contact.address.as_deref().and_then(address_key) else {
                continue;
            };
            let Some(name) = contact.name() else { continue };
            match names.entry(key) {
                Entry::Vacant(unnamed) => {
                    unnamed.insert(Some(name));
                }
                Entry::Occupied(mut named) => {
                    if named.get().as_ref() != Some(&name) {
                        named.insert(None);
                    }
                }
            }
        }
        Self(names)
    }

    pub fn get(&self, address: &str) -> Option<&str> {
        self.0.get(&address_key(address)?)?.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contact(first: &str, last: &str, organization: &str, address: &str) -> Contact {
        let field = |text: &str| (!text.is_empty()).then(|| text.to_owned());
        Contact {
            first: field(first),
            last: field(last),
            nickname: None,
            organization: field(organization),
            address: field(address),
        }
    }

    #[test]
    fn spellings_of_one_address_meet() {
        assert_eq!(
            address_key("+1 (555) 010-0100"),
            address_key("+15550100100")
        );
        assert_eq!(
            address_key(" Ada@Example.com ").as_deref(),
            Some("ada@example.com")
        );
        assert_eq!(address_key("22395"), None);
    }

    #[test]
    fn a_name_is_never_guessed() {
        let contacts = [
            contact("Ada", "Okafor", "", "+1 (555) 010-0100"),
            contact("", "", "Dentist", "+1 555 010 0200"),
            contact("Sam", "", "", "+15550100300"),
            contact("Samuel", "", "", "555-010-0300"),
            contact("Sam", "", "", "15550100300"),
            contact("Never", "Texted", "", "+15550109999"),
        ];
        let names = Names::of(&contacts);
        assert_eq!(names.get("+15550100100"), Some("Ada Okafor"));
        assert_eq!(names.get("+15550100200"), Some("Dentist"));
        assert_eq!(names.get("+15550100300"), None);
        assert_eq!(names.get("22395"), None);
    }

    #[test]
    fn a_short_code_is_only_itself() {
        assert!(same_address("22395", " 22395"));
        assert!(!same_address("22395", "22396"));
        assert!(!same_address("22395", "+15550122395"));
        assert!(same_address("(555) 010-0100", "+15550100100"));
    }
}
