//! Text rules shared with the JavaScript on the other end of the contract.
//!
//! Rust and JavaScript disagree about what whitespace is and how strings sort.
//! Both show in what is sent, and in the digests kept in the cursor file, so
//! this app keeps JavaScript's answers.

use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::fmt::Write;

/// `String.prototype.trim`: Unicode white space plus the byte-order mark, and not U+0085.
pub fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

/// `Array.prototype.sort`'s order: UTF-16 code units, not code points.
pub fn js_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// At most `max` UTF-16 units, never half a character.
pub fn js_prefix(text: &str, max: usize) -> &str {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        units += c.len_utf16();
        if units > max {
            return &text[..at];
        }
    }
    text
}

/// SHA-256 as 64 lowercase hex characters.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

/// The name the backup gives an id of Apple's: the first 32 characters of its SHA-256.
pub fn digest_id(text: &str) -> String {
    let mut hex = sha256_hex(text.as_bytes());
    hex.truncate(32);
    hex
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_what_javascript_trims() {
        assert_eq!(js_trim("\u{feff} \u{a0}hi\n\u{2028}"), "hi");
        assert_eq!(js_trim("\u{85}hi"), "\u{85}hi");
    }

    #[test]
    fn sorts_by_utf16_units() {
        // U+1F600 is a surrogate pair (0xD83D…), so JavaScript puts it before U+FF01.
        assert_eq!(js_cmp("\u{1F600}", "\u{FF01}"), Ordering::Less);
        assert_eq!("\u{1F600}".cmp("\u{FF01}"), Ordering::Greater);
    }

    #[test]
    fn cuts_on_a_character() {
        assert_eq!(js_prefix("ab\u{1F600}c", 3), "ab");
        assert_eq!(js_prefix("ab\u{1F600}c", 4), "ab\u{1F600}");
    }
}
