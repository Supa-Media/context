use serde::Deserialize;
use std::time::{SystemTime, UNIX_EPOCH};

/// The longest text, in characters. The gateway refuses longer ones before asking the person.
pub const MAX_TEXT: usize = 2_000;
/// The furthest ahead a request may set its own deadline.
const MAX_AHEAD_MS: u64 = 5 * 60_000;

/// Why nothing was sent.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    /// Sending is not turned on, on this Mac.
    Off,
    Invalid,
    /// Its deadline has passed.
    Expired,
    /// Too many in the last hour or day.
    Limit,
    /// Delivery could not be confirmed without Full Disk Access, so nothing is sent.
    NeedsFullDiskAccess,
    /// macOS does not let this app control Messages.
    NeedsAutomation,
    /// Messages has no account that can send this.
    NoAccount,
    /// Messages tried, and shows it as not delivered.
    NotDelivered,
    /// This Mac could not keep its record of what it sent, so it sends nothing.
    Unavailable,
}

impl Refused {
    pub fn code(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Invalid => "invalid",
            Self::Expired => "expired",
            Self::Limit => "limit",
            Self::NeedsFullDiskAccess => "needs_full_disk_access",
            Self::NeedsAutomation => "needs_automation",
            Self::NoAccount => "no_account",
            Self::NotDelivered => "not_delivered",
            Self::Unavailable => "unavailable",
        }
    }
}

/// One approved text, as the gateway asks for it.
#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Request {
    /// The approval's id. One id is sent at most once.
    pub id: String,
    pub to: String,
    pub text: String,
    /// Epoch milliseconds after which it must not be sent.
    pub until: u64,
}

impl Request {
    /// Refuses anything that is not exactly what the person could have read and approved. Nothing is repaired.
    pub fn check(&self, now: u64) -> Result<(), Refused> {
        let id_ok = (8..=64).contains(&self.id.len())
            && self
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-');
        if !id_ok || !is_address(&self.to) || !is_text(&self.text) {
            return Err(Refused::Invalid);
        }
        if self.until <= now || self.until > now + MAX_AHEAD_MS {
            return Err(Refused::Expired);
        }
        Ok(())
    }
}

/// A full international number (`+` and 7 to 15 digits) or one lowercase email address.
pub fn is_address(address: &str) -> bool {
    if let Some(digits) = address.strip_prefix('+') {
        return (7..=15).contains(&digits.len())
            && !digits.starts_with('0')
            && digits.bytes().all(|b| b.is_ascii_digit());
    }
    let Some((name, domain)) = address.split_once('@') else {
        return false;
    };
    let plain = |part: &str, extra: &[u8]| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || extra.contains(&b))
    };
    address.len() <= 254
        && plain(name, b".!#$%&'*+/=?^_`{|}~-")
        && plain(domain, b".-")
        && domain.contains('.')
        && !domain.starts_with(['.', '-'])
        && !domain.ends_with(['.', '-'])
}

/// Words, with nothing in them that the person could not see when they approved it.
fn is_text(text: &str) -> bool {
    !text.trim().is_empty() && text.chars().count() <= MAX_TEXT && !hides(text)
}

/// The flags of England, Scotland and Wales, the only use of the invisible tag characters.
const TAGGED_FLAGS: [&str; 3] = [
    "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
    "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}",
    "\u{1f3f4}\u{e0067}\u{e0062}\u{e0077}\u{e006c}\u{e0073}\u{e007f}",
];

/// Whether it holds a character nobody sees. The same list as `HIDDEN` in `apps/mcp/src/tools/sendText.js`.
fn hides(text: &str) -> bool {
    let mut text = text.to_owned();
    for flag in TAGGED_FLAGS {
        text = text.replace(flag, "\u{1f3f4}");
    }
    // Emoji and some scripts need one joiner after a character. A run of them could spell something.
    let joins = |c: char| matches!(c, '\u{200c}' | '\u{200d}' | '\u{fe0e}' | '\u{fe0f}');
    let mut after_join = true;
    for c in text.replace("\u{fe0f}\u{200d}", "\u{200d}").chars() {
        if is_hidden(c) || (after_join && joins(c)) {
            return true;
        }
        after_join = joins(c);
    }
    false
}

fn is_hidden(c: char) -> bool {
    (c.is_control() && c != '\n')
        || matches!(c,
            '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}'
            | '\u{180b}'..='\u{180f}' | '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{3164}' | '\u{fe00}'..='\u{fe0d}' | '\u{feff}' | '\u{ffa0}'
            | '\u{fff0}'..='\u{fffc}' | '\u{e0000}'..='\u{e0fff}')
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(to: &str, text: &str) -> Request {
        Request {
            id: "0b3c6e1e-0000-4000-8000-000000000001".into(),
            to: to.into(),
            text: text.into(),
            until: 60_000,
        }
    }

    #[test]
    fn takes_one_full_number_or_email() {
        for good in ["+15550100100", "+442079460000", "ada@example.com"] {
            assert_eq!(request(good, "hi").check(0), Ok(()), "{good}");
        }
        for bad in [
            "",
            "5550100100",
            "+0555010010",
            "+1 555 010 0100",
            "+15550100100,+15550100200",
            "ada@example.com, sam@example.com",
            "Ada@example.com",
            "ada@example",
            "Ada",
            "chat123",
            "22395",
            "+1555010\" & (do shell script \"id\")",
        ] {
            assert_eq!(request(bad, "hi").check(0), Err(Refused::Invalid), "{bad}");
        }
    }

    #[test]
    fn refuses_words_the_person_could_not_see() {
        for good in [
            "hi",
            "two\nlines",
            "“quotes” \\ 👩\u{200d}👩\u{200d}👧 $(id) `id`",
            "\u{2764}\u{fe0f}\u{200d}\u{1f525} 1\u{fe0f}\u{20e3} \u{645}\u{6cc}\u{200c}\u{62e}\u{648}\u{627}\u{647}\u{645}",
            TAGGED_FLAGS[1],
        ] {
            assert_eq!(request("+15550100100", good).check(0), Ok(()), "{good}");
        }
        for bad in [
            "",
            "  \n",
            "a\u{0}b",
            "a\rb",
            "pay \u{202e}001$",
            "a\u{2066}b",
            "a\u{200e}b",
            "a\u{200f}b",
            "a\u{61c}b",
            "a\u{200b}b",
            "a\u{2060}b",
            "a\u{ad}b",
            "a\u{feff}b",
            "hi\u{e0068}\u{e0069}",
            // Tags after the flag that spell anything but one of the three.
            "\u{1f3f4}\u{e0068}\u{e0069}\u{e007f}",
            "a\u{e0101}b",
            "a\u{200d}\u{200c}\u{200d}b",
            "a\u{fe0f}\u{fe0e}b",
            &"x".repeat(MAX_TEXT + 1),
        ] {
            assert_eq!(request("+15550100100", bad).check(0), Err(Refused::Invalid));
        }
    }

    #[test]
    fn refuses_a_request_that_waited_or_never_ends() {
        let one = request("+15550100100", "hi");
        assert_eq!(one.check(59_999), Ok(()));
        assert_eq!(one.check(60_000), Err(Refused::Expired));
        let far = Request {
            until: MAX_AHEAD_MS + 1,
            ..one
        };
        assert_eq!(far.check(0), Err(Refused::Expired));
    }

    #[test]
    fn refuses_fields_it_does_not_know() {
        let json =
            r#"{"id":"aaaaaaaa","to":"+15550100100","text":"hi","until":1,"cc":"+15550100200"}"#;
        assert!(serde_json::from_str::<Request>(json).is_err());
    }
}
