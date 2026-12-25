//! The name inside an encrypted connection: under a network rule, it has to be the website the program asked for.
//!
//! One address can answer for thousands of websites, and it goes by the name in the connection's first message, not by
//! the one in the CONNECT. That message is not encrypted yet, so it is read here, and nothing after it is. What this
//! can't read whole, it refuses.

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

const CHANGE_CIPHER: u8 = 20;
const ALERT: u8 = 21;
const HANDSHAKE: u8 = 22;
const DATA: u8 = 23;

/// A record's five bytes, and what is in it at most (RFC 8446, 5.2).
const HEAD: usize = 5;
const LONGEST_RECORD: usize = 16_384 + 256;
const LONGEST_HELLO: usize = 64 * 1024;

const SERVER_NAME: u16 = 0;
/// Extensions that carry another name nobody but the website can read, in its final form and its first.
const HIDDEN_NAMES: [u16; 2] = [0xfe0d, 0xffce];

/// What a website answers with in place of its own random number when it wants the first message again (RFC 8446, 4.1.3).
const AGAIN: [u8; 32] = [
    0xcf, 0x21, 0xad, 0x74, 0xe5, 0x9a, 0x61, 0x11, 0xbe, 0x1d, 0x8c, 0x02, 0x1e, 0x65, 0xb8, 0x91,
    0xc2, 0xa2, 0x11, 0x16, 0x7a, 0xbb, 0x8c, 0x5e, 0x07, 0x9e, 0x09, 0xe2, 0xc8, 0xa8, 0x33, 0x9c,
];

/// Passes the start of a connection on, as far as it can name a website. None when that is not `host`: nothing of the
/// message that said so has reached the website.
pub async fn is<P, W>(program: &mut P, website: &mut W, host: &str) -> Option<()>
where
    P: AsyncRead + AsyncWrite + Unpin,
    W: AsyncRead + AsyncWrite + Unpin,
{
    let first = record(program).await?;
    let first = hello(program, first, host).await?;
    website.write_all(&first).await.ok()?;
    let answer = loop {
        let answer = record(website).await?;
        program.write_all(&answer).await.ok()?;
        if answer[0] != ALERT {
            break answer;
        }
    };
    if !asks_again(&answer)? {
        return Some(());
    }
    // Asked again, a program could give another name.
    loop {
        let next = record(program).await?;
        match next[0] {
            CHANGE_CIPHER | DATA => website.write_all(&next).await.ok()?,
            HANDSHAKE => {
                let second = hello(program, next, host).await?;
                return website.write_all(&second).await.ok();
            }
            _ => return None,
        }
    }
}

/// One record, its head included.
async fn record<S: AsyncRead + Unpin>(from: &mut S) -> Option<Vec<u8>> {
    let mut record = vec![0; HEAD];
    from.read_exact(&mut record).await.ok()?;
    let long = u16::from_be_bytes([record[3], record[4]]) as usize;
    if !(CHANGE_CIPHER..=DATA).contains(&record[0]) || long == 0 || long > LONGEST_RECORD {
        return None;
    }
    record.resize(HEAD + long, 0);
    from.read_exact(&mut record[HEAD..]).await.ok()?;
    Some(record)
}

/// The whole first message, which starts with `record` and may go on in more of them, when it names `host`.
async fn hello<S: AsyncRead + Unpin>(
    from: &mut S,
    mut whole: Vec<u8>,
    host: &str,
) -> Option<Vec<u8>> {
    if whole[0] != HANDSHAKE {
        return None;
    }
    let mut message = whole[HEAD..].to_vec();
    loop {
        if message.len() >= 4 {
            let long = 4 + u32::from_be_bytes([0, message[1], message[2], message[3]]) as usize;
            if long > LONGEST_HELLO || message.len() > long {
                return None;
            }
            if message.len() == long {
                break;
            }
        }
        let more = record(from).await?;
        if more[0] != HANDSHAKE {
            return None;
        }
        message.extend_from_slice(&more[HEAD..]);
        whole.extend_from_slice(&more);
    }
    named(&message)?
        .eq_ignore_ascii_case(host.as_bytes())
        .then_some(whole)
}

/// Whether a website's first record asks for the first message again. None when it can't be told.
fn asks_again(record: &[u8]) -> Option<bool> {
    const SERVER_HELLO: u8 = 2;
    if record[0] != HANDSHAKE || record[HEAD] != SERVER_HELLO {
        return None;
    }
    Some(record.get(HEAD + 6..HEAD + 6 + 32)? == AGAIN)
}

/// Reads one thing after another out of a message.
struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (taken, rest) = self.0.split_at_checked(n)?;
        self.0 = rest;
        Some(taken)
    }
    fn byte(&mut self) -> Option<u8> {
        self.take(1).map(|b| b[0])
    }
    fn two(&mut self) -> Option<u16> {
        self.take(2).map(|b| u16::from_be_bytes([b[0], b[1]]))
    }
    /// What comes after its own length in two bytes.
    fn block(&mut self) -> Option<&'a [u8]> {
        let n = self.two()?;
        self.take(n.into())
    }
}

/// The one website a whole first message names (RFC 8446, 4.1.2; RFC 6066, 3).
fn named(message: &[u8]) -> Option<&[u8]> {
    const CLIENT_HELLO: u8 = 1;
    let mut r = Reader(message);
    if r.byte()? != CLIENT_HELLO {
        return None;
    }
    // Its length, version and random number.
    r.take(3 + 2 + 32)?;
    let session = r.byte()?;
    r.take(session.into())?;
    r.block()?;
    let compression = r.byte()?;
    r.take(compression.into())?;
    let mut extensions = Reader(r.block()?);
    if !r.0.is_empty() {
        return None;
    }
    let mut name = None;
    while !extensions.0.is_empty() {
        let kind = extensions.two()?;
        let body = extensions.block()?;
        if HIDDEN_NAMES.contains(&kind) || (kind == SERVER_NAME && name.is_some()) {
            return None;
        }
        if kind == SERVER_NAME {
            let mut whole = Reader(body);
            let mut list = Reader(whole.block()?);
            if list.byte()? != 0 {
                return None;
            }
            name = Some(list.block()?);
            if !list.0.is_empty() || !whole.0.is_empty() {
                return None;
            }
        }
    }
    name
}

#[cfg(test)]
mod tests;
