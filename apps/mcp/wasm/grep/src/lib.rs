//! A line grep for the workspace object, called from `apps/mcp/src/search/grepEngine.js`.
//!
//! No bindings crate: the module exports `alloc`/`dealloc` for buffers, `compile` to build one regex from a pattern
//! (literal or regex, case ignored or not), `find_lines` to report the matching lines of one text, and `release`.

use regex::bytes::{Regex, RegexBuilder};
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

/// A compiled pattern, boxed and handed out as a pointer; 0 for a pattern that does not compile.
#[no_mangle]
pub extern "C" fn compile(ptr: *const u8, len: usize, flags: u32) -> *mut Regex {
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let Ok(text) = std::str::from_utf8(bytes) else { return std::ptr::null_mut() };
    let source = if flags & LITERAL != 0 { regex::escape(text) } else { text.to_string() };
    let built = RegexBuilder::new(&source)
        .case_insensitive(flags & IGNORE_CASE != 0)
        // ^ and $ are each line's start and end, as in grep, with \r\n read as one line end.
        .multi_line(true)
        .crlf(true)
        // Bounded so a huge pattern is refused rather than compiled.
        .size_limit(1 << 20)
        .dfa_size_limit(1 << 21)
        .build();
    match built {
        Ok(re) => Box::into_raw(Box::new(re)),
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn release(re: *mut Regex) {
    if !re.is_null() {
        unsafe { drop(Box::from_raw(re)) }
    }
}

/// The lines of `text` the pattern matches, written to `out` as pairs of u32: the line's index from 0, and the byte
/// where the match starts within that line. At most `cap` pairs; answers how many were written.
#[no_mangle]
pub extern "C" fn find_lines(re: *const Regex, ptr: *const u8, len: usize, out: *mut u32, cap: usize) -> usize {
    if re.is_null() || cap == 0 {
        return 0;
    }
    let re = unsafe { &*re };
    let text = unsafe { std::slice::from_raw_parts(ptr, len) };
    let out = unsafe { std::slice::from_raw_parts_mut(out, cap * 2) };
    let mut written = 0;
    let mut line = 0u32;
    let mut start = 0usize;
    // One search over the whole text, then each match's line: far fewer searches than one per line.
    let mut from = 0usize;
    while from <= text.len() && written < cap {
        let Some(found) = re.find_at(text, from) else { break };
        let at = found.start();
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
