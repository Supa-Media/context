//! Names for the numbers in `chat.db`, from the Mac's own Contacts.
//!
//! Only people who appear in a conversation are named. The address book is
//! never copied, and a contact who has never texted this Mac is never sent.

use std::collections::hash_map::Entry;
use std::collections::{BTreeSet, HashMap};

use crate::records::Record;
use crate::text::{js_cmp, js_trim};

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
                .map(js_trim)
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
    let trimmed = js_trim(address);
    if trimmed.contains('@') {
        return Some(trimmed.to_lowercase());
    }
    let digits: String = trimmed.chars().filter(char::is_ascii_digit).collect();
    (digits.len() >= 7).then(|| digits[digits.len().saturating_sub(10)..].to_owned())
}

/// A person record for each handle that has a name. A handle two contacts name
/// differently is left out: the wrong name is worse than none.
pub fn people(handles: &BTreeSet<&str>, contacts: &[Contact]) -> Vec<Record> {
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
    let mut named: Vec<(&str, String)> = handles
        .iter()
        .filter_map(|handle| Some((*handle, names.get(&address_key(handle)?)?.clone()?)))
        .collect();
    named.sort_by(|a, b| js_cmp(a.0, b.0));
    named
        .into_iter()
        .map(|(handle, name)| Record::person(handle.to_owned(), name))
        .collect()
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
    fn names_only_the_people_in_a_chat_and_never_guesses() {
        let contacts = [
            contact("Ada", "Okafor", "", "+1 (555) 010-0100"),
            contact("", "", "Dentist", "+1 555 010 0200"),
            contact("Sam", "", "", "+15550100300"),
            contact("Samuel", "", "", "555-010-0300"),
            contact("Sam", "", "", "15550100300"),
            contact("Never", "Texted", "", "+15550109999"),
        ];
        let handles = BTreeSet::from(["+15550100300", "+15550100200", "+15550100100", "22395"]);
        let json = serde_json::to_string(&people(&handles, &contacts)).unwrap();
        assert_eq!(
            json,
            r#"[{"v":1,"kind":"person","handle":"+15550100100","name":"Ada Okafor"},{"v":1,"kind":"person","handle":"+15550100200","name":"Dentist"}]"#
        );
    }
}
