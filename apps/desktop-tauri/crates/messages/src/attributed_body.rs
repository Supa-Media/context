//! Plain text out of `message.attributedBody`.
//!
//! A message with rich content (an edit, an inline reply) can have no `text`,
//! only an archived `NSAttributedString`: Apple's old `streamtyped` form or a
//! binary property list. Both put the class name `NSString` a few bytes before
//! a length and the string's UTF-8 bytes, so this looks for that rather than
//! parsing either format. What it cannot read is `None`, never a guess: an
//! empty text is a smaller loss than a page that fails.
//!
//! The scan keeps going past a length that does not fit, because real padding
//! can look like a short one. This is the Electron app's rule, unchanged.

use crate::text::js_trim;

const MARKER: &[u8] = b"NSString";
/// How far past the marker a length may sit.
const SCAN_WINDOW: usize = 24;
const MAX_LENGTH: usize = 20_000;

pub fn plain_text(blob: &[u8]) -> Option<String> {
    // The last one: earlier ones name the archiver's own class table.
    let marker = blob
        .windows(MARKER.len())
        .rposition(|window| window == MARKER)?;
    let from = marker + MARKER.len();
    let text = (from..blob.len().min(from + SCAN_WINDOW)).find_map(|at| read_at(blob, at))?;
    let trimmed = js_trim(text);
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// `0x81` and a little-endian `u16` length, or a one-byte length up to 0x80.
fn read_at(blob: &[u8], at: usize) -> Option<&str> {
    let first = blob[at];
    if first == 0x81 {
        let length = u16::from_le_bytes([*blob.get(at + 1)?, *blob.get(at + 2)?]);
        return plausible(blob.get(at + 3..at + 3 + usize::from(length))?);
    }
    if (1..=0x80).contains(&first) {
        return plausible(blob.get(at + 1..at + 1 + usize::from(first))?);
    }
    None
}

/// Words, not archiver structure: valid UTF-8 with no control characters.
fn plausible(bytes: &[u8]) -> Option<&str> {
    if bytes.is_empty() || bytes.len() > MAX_LENGTH {
        return None;
    }
    // JavaScript's decoder drops a leading byte-order mark; the trim above does the same.
    std::str::from_utf8(bytes)
        .ok()
        .filter(|text| !text.chars().any(char::is_control))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blob(text: &str, padding: usize) -> Vec<u8> {
        let mut out = b"some archiver header NSString".to_vec();
        out.extend(vec![0; padding]);
        out.push(text.len() as u8);
        out.extend(text.as_bytes());
        out
    }

    fn long_blob(text: &str) -> Vec<u8> {
        let mut out = b"junk NSString \x81".to_vec();
        out.extend((text.len() as u16).to_le_bytes());
        out.extend(text.as_bytes());
        out
    }

    #[test]
    fn reads_both_lengths_with_any_padding() {
        assert_eq!(
            plain_text(&blob("Hello there", 3)).as_deref(),
            Some("Hello there")
        );
        assert_eq!(
            plain_text(&blob("café ☕ déjà vu", 8)).as_deref(),
            Some("café ☕ déjà vu")
        );
        let long = "a longer message body ".repeat(40);
        assert_eq!(plain_text(&long_blob(&long)).as_deref(), Some(long.trim()));
    }

    #[test]
    fn the_last_marker_wins() {
        let both = [blob("the class table", 3), blob("the real words", 3)].concat();
        assert_eq!(plain_text(&both).as_deref(), Some("the real words"));
    }

    #[test]
    fn what_it_cannot_read_is_nothing() {
        for bad in [
            b"".to_vec(),
            b"nothing to see here".to_vec(),
            [b"NSString".to_vec(), vec![0xff; 40]].concat(),
            b"NSString\x03a\x00b".to_vec(),
            b"NSString\x00\x00\x00\xc8short".to_vec(),
            b"NSString\x00\x00\x00\x05\xff\xfe\xfd\xfc\xfb".to_vec(),
            b"NSString\x81".to_vec(),
            blob("   ", 3),
        ] {
            assert_eq!(plain_text(&bad), None, "{bad:?}");
        }
    }
}
