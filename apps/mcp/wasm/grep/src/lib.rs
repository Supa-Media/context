//! A line grep for the workspace object, called from `apps/mcp/src/search/grepEngine.js`.
//!
//! No bindings crate: the module exports `alloc`/`dealloc` for buffers, `compile` to build one regex from a pattern
//! (literal or regex, case ignored or not), `find_lines` to report the matching lines of one text, and `release`.

use regex::bytes::{Regex, RegexBuilder};
mod plan;

use memchr::{memchr, memchr2, memmem};
use std::cell::OnceCell;
use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};

/// Flag: ignore case.
const IGNORE_CASE: u32 = 1;
/// Flag: the pattern is literal text, not a regex.
const LITERAL: u32 = 2;
/// Every buffer is 8-aligned, so the caller can view `find_lines`' output as u32 pairs.
const ALIGN: usize = 8;

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::NonNull::<u8>::dangling().as_ptr();
    }
    unsafe { raw_alloc(Layout::from_size_align_unchecked(len, ALIGN)) }
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if len == 0 {
        return;
    }
    unsafe { raw_dealloc(ptr, Layout::from_size_align_unchecked(len, ALIGN)) }
}

/// One pattern. Building a regex costs more than a whole indexed search, so ASCII literal text is found without one,
/// and the regex is built the first time a text needs it.
pub struct Matcher {
    literal: Option<Literal>,
    source: String,
    ignore_case: bool,
    regex: OnceCell<Regex>,
}

/// The commonest characters of a note, commonest first; any other is rarer.
const COMMONEST: &[u8] = b" etaoinsrlcdhpumfg-.bywv/`_\"";

/// ASCII text to find as it is, in lower case where case is ignored.
struct Literal {
    text: Vec<u8>,
    ignore_case: bool,
    /// Where in `text` its rarest byte is: the one looked for first.
    rare: usize,
    /// Case ignored, `s` also matches U+017F and `k` U+212A: a text holding either is left to the regex.
    has_s: bool,
    has_k: bool,
}

impl Literal {
    fn new(text: &str, ignore_case: bool) -> Option<Literal> {
        if text.is_empty() || !text.is_ascii() || text.contains(['\n', '\r']) {
            return None;
        }
        let bytes = if ignore_case { text.to_ascii_lowercase().into_bytes() } else { text.as_bytes().to_vec() };
        let rare = (0..bytes.len()).max_by_key(|&at| COMMONEST.iter().position(|&common| common == bytes[at].to_ascii_lowercase()).unwrap_or(COMMONEST.len()))?;
        let has = |letter: u8| ignore_case && bytes.contains(&letter);
        Some(Literal { ignore_case, rare, has_s: has(b's'), has_k: has(b'k'), text: bytes })
    }

    /// Whether `text` holds a letter only the regex knows as this one's `s` or `k`.
    fn needs_regex(&self, text: &[u8]) -> bool {
        (self.has_s && memmem::find(text, "\u{17f}".as_bytes()).is_some()) || (self.has_k && memmem::find(text, "\u{212a}".as_bytes()).is_some())
    }

    fn find_at(&self, text: &[u8], from: usize) -> Option<usize> {
        let length = self.text.len();
        let byte = self.text[self.rare];
        let mut at = from + self.rare;
        while at < text.len() {
            let rest = &text[at..];
            at += if self.ignore_case { memchr2(byte, byte.to_ascii_uppercase(), rest)? } else { memchr(byte, rest)? };
            let start = at - self.rare;
            let held = text.get(start..start + length)?;
            if if self.ignore_case { held.eq_ignore_ascii_case(&self.text) } else { held == self.text } {
                return Some(start);
            }
            at += 1;
        }
        None
    }
}

impl Matcher {
    fn regex(&self) -> Option<&Regex> {
        if self.regex.get().is_none() {
            let built = RegexBuilder::new(&self.source)
                .case_insensitive(self.ignore_case)
                // ^ and $ are each line's start and end, as in grep, with \r\n read as one line end.
                .multi_line(true)
                .crlf(true)
                // Bounded so a huge pattern is refused rather than compiled.
                .size_limit(1 << 20)
                .dfa_size_limit(1 << 21)
                .build()
                .ok()?;
            let _ = self.regex.set(built);
        }
        self.regex.get()
    }
}

/// A pattern, boxed and handed out as a pointer; 0 for one that does not compile.
#[no_mangle]
pub extern "C" fn compile(ptr: *const u8, len: usize, flags: u32) -> *mut Matcher {
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(text) = std::str::from_utf8(bytes) else { return std::ptr::null_mut() };
    let ignore_case = flags & IGNORE_CASE != 0;
    let is_literal = flags & LITERAL != 0;
    let matcher = Matcher {
        literal: if is_literal { Literal::new(text, ignore_case) } else { None },
        source: if is_literal { regex::escape(text) } else { text.to_string() },
        ignore_case,
        regex: OnceCell::new(),
    };
    if matcher.literal.is_none() && matcher.regex().is_none() {
        return std::ptr::null_mut();
    }
    Box::into_raw(Box::new(matcher))
}

#[no_mangle]
pub extern "C" fn release(matcher: *mut Matcher) {
    if !matcher.is_null() {
        unsafe { drop(Box::from_raw(matcher)) }
    }
}

/// The lines of `text` the pattern matches, written to `out` as pairs of u32: the line's index from 0, and the byte
/// where the match starts within that line. At most `cap` pairs; answers how many were written.
#[no_mangle]
pub extern "C" fn find_lines(matcher: *const Matcher, ptr: *const u8, len: usize, out: *mut u32, cap: usize) -> usize {
    if matcher.is_null() || cap == 0 {
        return 0;
    }
    let matcher = unsafe { &*matcher };
    let text = unsafe { std::slice::from_raw_parts(ptr, len) };
    let out = unsafe { std::slice::from_raw_parts_mut(out, cap * 2) };
    let literal = matcher.literal.as_ref().filter(|literal| !literal.needs_regex(text));
    let regex = if literal.is_none() { matcher.regex() } else { None };
    let mut written = 0;
    let mut line = 0u32;
    let mut start = 0usize;
    // One search over the whole text, then each match's line: far fewer searches than one per line.
    let mut from = 0usize;
    while from <= text.len() && written < cap {
        let found = match literal {
            Some(literal) => literal.find_at(text, from),
            None => regex.and_then(|regex| regex.find_at(text, from)).map(|found| found.start()),
        };
        let Some(at) = found else { break };
        // Count the lines between the last reported start and this match.
        while let Some(offset) = text[start..at].iter().position(|&b| b == b'\n') {
            start += offset + 1;
            line += 1;
        }
        out[written * 2] = line;
        out[written * 2 + 1] = (at - start) as u32;
        written += 1;
        // Go on from the next line: one report per line.
        match text[at..].iter().position(|&b| b == b'\n') {
            Some(offset) => {
                start = at + offset + 1;
                line += 1;
                from = start;
            }
            None => break,
        }
    }
    written
}

/// What the trigram index is asked for a pattern (`plan.rs`), as UTF-8 in a buffer whose first 4 bytes are its length;
/// free it with `dealloc(ptr, length + 4)`. 0 for a pattern that does not parse.
#[no_mangle]
pub extern "C" fn plan(ptr: *const u8, len: usize, flags: u32) -> *mut u8 {
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(text) = std::str::from_utf8(bytes) else { return std::ptr::null_mut() };
    let source = if flags & LITERAL != 0 { regex::escape(text) } else { text.to_string() };
    let Some(answer) = plan::plan(&source, flags & IGNORE_CASE != 0) else { return std::ptr::null_mut() };
    let out = alloc(answer.len() + 4);
    unsafe {
        std::ptr::copy_nonoverlapping((answer.len() as u32).to_le_bytes().as_ptr(), out, 4);
        std::ptr::copy_nonoverlapping(answer.as_ptr(), out.add(4), answer.len());
    }
    out
}
