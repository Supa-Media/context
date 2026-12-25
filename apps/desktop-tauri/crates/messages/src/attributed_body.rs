//! Plain text out of `message.attributedBody`.
//!
//! Since macOS 13 most messages have no `text`, only an archived
//! `NSAttributedString` in Apple's old `streamtyped` form. In it a string is its
//! class name, `NSString`, a few bytes of class table, the type tag `+`, a
//! length and the UTF-8 bytes. The first string is the message; later ones name
//! its attributes. Anything that does not read exactly so is `None`, never a
//! guess.
//!
//! The Electron app looked for a length anywhere after the name, and took the
//! tag itself for a one-letter text: every such message read as `+`.
//! `real_archives_are_read` below asks macOS for the bytes.

const CLASS: &[u8] = b"NSString";
/// Ends the class table: a new C string of type `+`, an array of bytes with its length.
const TAG: &[u8] = &[0x84, 0x01, b'+'];
/// How far past the name the tag may be.
const TABLE: usize = 16;

pub fn plain_text(blob: &[u8]) -> Option<&str> {
    let name = find(blob, CLASS)?;
    let rest = &blob[name + CLASS.len()..];
    let tag = find(&rest[..rest.len().min(TABLE)], TAG)?;
    let rest = &rest[tag + TAG.len()..];
    // One byte, or a marker and a little-endian integer of two or four.
    let (length, from): (u32, usize) = match *rest.first()? {
        0x81 => (
            u16::from_le_bytes(rest.get(1..3)?.try_into().ok()?).into(),
            3,
        ),
        0x82 => (u32::from_le_bytes(rest.get(1..5)?.try_into().ok()?), 5),
        short @ 0..=0x7f => (short.into(), 1),
        _ => return None,
    };
    let end = from.checked_add(usize::try_from(length).ok()?)?;
    std::str::from_utf8(rest.get(from..end)?).ok()
}

fn find(within: &[u8], what: &[u8]) -> Option<usize> {
    within.windows(what.len()).position(|window| window == what)
}

/// `text` as macOS archives it, for tests.
#[cfg(test)]
pub fn archived(text: &str) -> Vec<u8> {
    let mut out = b"\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01+".to_vec();
    match text.len() {
        short @ 0..=0x7f => out.push(short as u8),
        long => match u16::try_from(long) {
            Ok(long) => {
                out.push(0x81);
                out.extend(long.to_le_bytes());
            }
            Err(_) => {
                out.push(0x82);
                out.extend((long as u32).to_le_bytes());
            }
        },
    }
    out.extend(text.as_bytes());
    out.extend(b"\x86\x84\x02iI\x01\x05\x92\x84\x84\x84\x0cNSDictionary\x00\x94\x84\x01i\x01\x92\x84\x96\x96\x1d__kIMMessagePartAttributeName\x86");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXTS: [&str; 5] = [
        "Hello",
        "two\nlines",
        "caf\u{e9} \u{2615} \u{1f44b}",
        "+",
        "a NSString in the words",
    ];

    #[test]
    fn every_length_is_read_whole() {
        let long = "a longer message body ".repeat(40);
        let longest = "x".repeat(70_000);
        for text in TEXTS.into_iter().chain(["", &long, &longest]) {
            assert_eq!(plain_text(&archived(text)), Some(text));
        }
    }

    #[test]
    fn what_it_cannot_read_is_nothing() {
        let whole = archived("Hello there");
        let words = find(&whole, b"Hello").unwrap();
        for cut in 0..words + 11 {
            assert_eq!(plain_text(&whole[..cut]), None, "cut at {cut}");
        }
        let mut not_text = whole.clone();
        not_text[words] = 0xff;
        let mut endless = whole.clone();
        endless.splice(words - 1..words, [0x82, 0xff, 0xff, 0xff, 0xff]);
        for bad in [not_text, endless, b"NSString\x05Hello".to_vec()] {
            assert_eq!(plain_text(&bad), None);
        }
    }

    /// The archiver itself, on a Mac: what the bytes above were written from.
    #[test]
    #[cfg(target_os = "macos")]
    fn real_archives_are_read() {
        use std::io::Write;
        use std::process::{Command, Stdio};

        const ARCHIVE: &str = r#"
            #import <Foundation/Foundation.h>
            int main(void) { @autoreleasepool {
                NSData *read = [NSFileHandle.fileHandleWithStandardInput readDataToEndOfFile];
                NSString *text = [[NSString alloc] initWithData:read encoding:NSUTF8StringEncoding];
                NSAttributedString *body = [[NSMutableAttributedString alloc]
                    initWithString:text attributes:@{@"__kIMMessagePartAttributeName": @0}];
                [NSFileHandle.fileHandleWithStandardOutput
                    writeData:[NSArchiver archivedDataWithRootObject:body]];
            } }
        "#;
        let dir = tempfile::tempdir().unwrap();
        let (source, archive) = (dir.path().join("archive.m"), dir.path().join("archive"));
        std::fs::write(&source, ARCHIVE).unwrap();
        let built = Command::new("xcrun")
            .args([
                "clang",
                "-w",
                "-fobjc-arc",
                "-framework",
                "Foundation",
                "-o",
            ])
            .args([&archive, &source])
            .status()
            .unwrap();
        assert!(built.success());

        let long = "a longer message body ".repeat(40);
        for text in TEXTS.into_iter().chain([long.as_str()]) {
            let mut made = Command::new(&archive)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            made.stdin
                .take()
                .unwrap()
                .write_all(text.as_bytes())
                .unwrap();
            let blob = made.wait_with_output().unwrap().stdout;
            assert_eq!(plain_text(&blob), Some(text), "{blob:02x?}");
        }
    }
}
