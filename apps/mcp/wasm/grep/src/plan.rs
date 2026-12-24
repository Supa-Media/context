//! What a note must hold for a pattern to match it, as trigrams the workspace object's trigram index can look up
//! (`workspaceStore/grepIndex.js`). The idea is Google Code Search's: read off the literal text every match contains.
//!
//! The answer is a condition a match cannot do without, never a guess: anything not understood here asks for nothing,
//! so the index can offer a note that does not match (it is read and matched after) but never leave out one that does.
//!
//! Only ASCII trigrams are asked for, folded to lower case. The index folds its text the same way (`foldForIndex`),
//! including the two non-ASCII letters that equal an ASCII one when case is ignored: U+017F (s) and U+212A (k).

use regex_syntax::hir::{Class, Hir, HirKind, Look};
use regex_syntax::ParserBuilder;
use std::collections::BTreeSet;

/// Strings one run may stand for before it is written down and a new run started.
const MAX_EXACT: usize = 32;
/// Characters one class may stand for.
const MAX_CLASS: usize = 10;
/// Trigrams asked for from one string, and how common ones may be before no more are worth the lookup (`enough`).
const MAX_GRAMS: usize = 4;

/// Stands for a character no trigram may include, because it is not ASCII.
const OPAQUE: char = '\u{fffd}';

#[derive(Clone, Debug, PartialEq)]
enum Need {
    Anything,
    /// Trigrams of one string that sits in one line, so all in one part of the note; and how common the rarest is.
    Word(i32, Vec<String>),
    All(Vec<Need>),
    One(Vec<Need>),
}

/// A piece of a pattern: every string it matches where that is few, else what its match must hold.
enum Piece {
    Exact(BTreeSet<String>),
    Needs(Need),
}

fn all(needs: Vec<Need>) -> Need {
    let mut kept: Vec<Need> = Vec::new();
    for need in needs {
        match need {
            Need::Anything => {}
            Need::All(inner) => kept.extend(inner),
            other => kept.push(other),
        }
    }
    let mut unique: Vec<Need> = Vec::new();
    for need in kept {
        if !unique.contains(&need) {
            unique.push(need);
        }
    }
    match unique.len() {
        0 => Need::Anything,
        1 => unique.pop().unwrap(),
        _ => Need::All(unique),
    }
}

fn one(needs: Vec<Need>) -> Need {
    let mut unique: Vec<Need> = Vec::new();
    for need in needs {
        if need == Need::Anything {
            return Need::Anything;
        }
        if !unique.contains(&need) {
            unique.push(need);
        }
    }
    match unique.len() {
        0 => Need::Anything,
        1 => unique.pop().unwrap(),
        _ => Need::One(unique),
    }
}

/// Roughly how common each trigram is in notes, 0 to 15, by hash: `common.mjs` makes it and says how. It decides which
/// trigrams are asked for, so only speed rests on it, never what is found.
static COMMON: &[u8; 32_768] = &packed(include_bytes!("common.hex"));

/// `common.hex` (a digit a place, 128 to a line) as two places to a byte, done by the compiler.
const fn packed(text: &[u8; 65_536 + 512]) -> [u8; 32_768] {
    let mut out = [0; 32_768];
    let mut at = 0;
    while at < 65_536 {
        let digit = text[at + at / 128];
        let value = if digit <= b'9' { digit - b'0' } else { digit - b'a' + 10 };
        out[at / 2] |= value << (4 * (at % 2));
        at += 1;
    }
    out
}

fn common(gram: &[char]) -> i32 {
    let packed = gram.iter().fold(0u32, |sum, &c| (sum << 8) | c as u32);
    let at = (packed.wrapping_mul(0x9e37_79b1) >> 16) as usize;
    ((COMMON[at / 2] >> (4 * (at % 2))) & 15) as i32
}

/// What a string asks for: each of its lines, by its own trigrams.
fn grams(text: &str) -> Need {
    all(text.split(['\n', '\r']).map(word).collect())
}

/// How many of a string's trigrams, rarest first, to ask for: enough that about no part of a large workspace should
/// hold them all by chance. Each is a list to walk, and each part offered for nothing is a note to read. One trigram
/// says something about the next, so each after the first is counted for half of what it would rule out alone.
fn enough(found: &[(i32, String)]) -> usize {
    /// log2 of the pieces of text `common.hex` was counted over.
    const PIECES: i32 = 13;
    let mut left = 2 * PIECES;
    for (at, (common, _)) in found.iter().enumerate() {
        left -= if at == 0 { 2 * (PIECES - common) } else { PIECES - common };
        if left <= 0 {
            return at + 1;
        }
    }
    found.len()
}

/// The rarest trigrams of one line: a few rare ones rule out nearly all that every one would, for a fraction of the
/// lookups.
fn word(text: &str) -> Need {
    let chars: Vec<char> = text.chars().collect();
    let mut found: Vec<(i32, String)> = Vec::new();
    for window in chars.windows(3) {
        if window.iter().all(|c| c.is_ascii() && *c != '\0') {
            let gram: String = window.iter().collect();
            if !found.iter().any(|(_, other)| *other == gram) {
                found.push((common(window), gram));
            }
        }
    }
    // A stable sort, so equally rare ones keep the order they are written in.
    found.sort_by_key(|(common, _)| *common);
    found.truncate(enough(&found).min(MAX_GRAMS));
    match found.first() {
        None => Need::Anything,
        Some(&(rarest, _)) => Need::Word(rarest, found.into_iter().map(|(_, gram)| gram).collect()),
    }
}

fn needs_of(set: &BTreeSet<String>) -> Need {
    one(set.iter().map(|text| grams(text)).collect())
}

fn settle(piece: Piece) -> Need {
    match piece {
        Piece::Exact(set) => needs_of(&set),
        Piece::Needs(need) => need,
    }
}

fn fold(c: char) -> char {
    match c {
        '\u{17f}' => 's',
        '\u{212a}' => 'k',
        c if c.is_ascii() => c.to_ascii_lowercase(),
        _ => OPAQUE,
    }
}

fn class_chars(class: &Class) -> Option<BTreeSet<String>> {
    let mut chars = BTreeSet::new();
    let mut add = |start: u32, end: u32| -> bool {
        // Every range is counted before it is walked, so `[^a]` costs nothing.
        if end - start > 64 {
            return false;
        }
        for code in start..=end {
            if let Some(c) = char::from_u32(code) {
                chars.insert(fold(c).to_string());
            }
        }
        chars.len() <= MAX_CLASS
    };
    let fits = match class {
        Class::Unicode(set) => set.iter().all(|range| add(range.start() as u32, range.end() as u32)),
        Class::Bytes(set) => set.iter().all(|range| range.end() < 0x80 && add(range.start() as u32, range.end() as u32)),
    };
    if fits { Some(chars) } else { None }
}

fn empty() -> BTreeSet<String> {
    BTreeSet::from([String::new()])
}

fn piece(hir: &Hir) -> Piece {
    match hir.kind() {
        HirKind::Empty | HirKind::Look(_) => Piece::Exact(empty()),
        HirKind::Literal(literal) => match std::str::from_utf8(&literal.0) {
            Ok(text) => Piece::Exact(BTreeSet::from([text.chars().map(fold).collect::<String>()])),
            Err(_) => Piece::Needs(Need::Anything),
        },
        HirKind::Class(class) => match class_chars(class) {
            Some(set) if !set.is_empty() => Piece::Exact(set),
            _ => Piece::Needs(Need::Anything),
        },
        HirKind::Capture(capture) => piece(&capture.sub),
        HirKind::Repetition(repeat) => {
            if repeat.min == 0 { Piece::Needs(Need::Anything) } else { Piece::Needs(settle(piece(&repeat.sub))) }
        }
        HirKind::Alternation(options) => {
            let mut set = BTreeSet::new();
            let mut needs = Vec::new();
            let mut exact = true;
            for option in options {
                match piece(option) {
                    Piece::Exact(found) => {
                        needs.push(needs_of(&found));
                        set.extend(found);
                    }
                    Piece::Needs(need) => {
                        exact = false;
                        needs.push(need);
                    }
                }
            }
            if exact && set.len() <= MAX_EXACT { Piece::Exact(set) } else { Piece::Needs(one(needs)) }
        }
        HirKind::Concat(parts) => {
            let mut needs = Vec::new();
            let mut run = empty();
            let mut whole = true;
            for part in parts {
                match piece(part) {
                    Piece::Exact(next) if run.len() * next.len() <= MAX_EXACT => {
                        run = run.iter().flat_map(|a| next.iter().map(move |b| format!("{a}{b}"))).collect();
                    }
                    Piece::Exact(next) => {
                        whole = false;
                        needs.push(needs_of(&run));
                        run = next;
                    }
                    Piece::Needs(need) => {
                        whole = false;
                        needs.push(needs_of(&run));
                        needs.push(need);
                        run = empty();
                    }
                }
            }
            if whole {
                return Piece::Exact(run);
            }
            needs.push(needs_of(&run));
            Piece::Needs(all(needs))
        }
    }
}

/// Whether a match could take in more than one line, or asks where the whole text starts or ends. Such a pattern is
/// matched against the whole note, not the part of it the index found.
fn crosses_lines(hir: &Hir) -> bool {
    match hir.kind() {
        HirKind::Empty => false,
        HirKind::Look(look) => matches!(look, Look::Start | Look::End),
        HirKind::Literal(literal) => literal.0.iter().any(|&b| b == b'\n'),
        HirKind::Class(Class::Unicode(set)) => set.iter().any(|range| range.start() <= '\n' && range.end() >= '\n'),
        HirKind::Class(Class::Bytes(set)) => set.iter().any(|range| range.start() <= b'\n' && range.end() >= b'\n'),
        HirKind::Capture(capture) => crosses_lines(&capture.sub),
        HirKind::Repetition(repeat) => crosses_lines(&repeat.sub),
        HirKind::Alternation(parts) | HirKind::Concat(parts) => parts.iter().any(crosses_lines),
    }
}

/// How common what `need` asks for is, at its commonest: lower rules out more.
fn commonness(need: &Need) -> i32 {
    match need {
        Need::Anything => i32::MAX,
        Need::Word(rarest, _) => *rarest,
        Need::All(inner) => inner.iter().map(commonness).min().unwrap_or(i32::MAX),
        Need::One(inner) => inner.iter().map(commonness).max().unwrap_or(i32::MAX),
    }
}

/// `need` with the rarest one kept of each set asked for together: the parts of a match that takes in several lines can
/// be in different parts of the note, but one string of one line never is.
fn loosest(need: Need) -> Need {
    match need {
        Need::All(inner) => inner.into_iter().map(loosest).min_by_key(commonness).unwrap_or(Need::Anything),
        Need::One(inner) => one(inner.into_iter().map(loosest).collect()),
        other => other,
    }
}

fn write(need: &Need, out: &mut String) {
    match need {
        Need::Anything => {}
        Need::Word(_, grams) => {
            let quoted: Vec<String> = grams.iter().map(|gram| format!("\"{}\"", gram.replace('"', "\"\""))).collect();
            let text = quoted.join(" AND ");
            out.push_str(&if quoted.len() > 1 { format!("({text})") } else { text });
        }
        Need::All(inner) | Need::One(inner) => {
            let word = if matches!(need, Need::All(_)) { " AND " } else { " OR " };
            out.push('(');
            for (at, part) in inner.iter().enumerate() {
                if at > 0 {
                    out.push_str(word);
                }
                write(part, out);
            }
            out.push(')');
        }
    }
}

/// The plan as text: `1` or `0` (whether a match can cross lines), then the FTS5 expression, empty where the pattern
/// asks for nothing the index holds. `None` for a pattern that does not parse.
pub fn plan(source: &str, ignore_case: bool) -> Option<String> {
    let hir = ParserBuilder::new().case_insensitive(ignore_case).multi_line(true).crlf(true).utf8(false).build().parse(source).ok()?;
    let crosses = crosses_lines(&hir);
    let need = settle(piece(&hir));
    let mut out = String::from(if crosses { "1" } else { "0" });
    write(&if crosses { loosest(need) } else { need }, &mut out);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::plan;

    /// The plan, with the trigrams of each `AND` in alphabetical order.
    fn of(pattern: &str) -> String {
        let plan = plan(pattern, true).unwrap();
        plan.split(" OR ")
            .map(|part| {
                let open = part.len() - part.trim_start_matches(['0', '1', '(']).len();
                let close = part.trim_end_matches(')').len();
                let mut grams: Vec<&str> = part[open..close.max(open)].split(" AND ").collect();
                grams.sort();
                format!("{}{}{}", &part[..open], grams.join(" AND "), &part[close.max(open)..])
            })
            .collect::<Vec<_>>()
            .join(" OR ")
    }

    #[test]
    fn literal_text_is_its_trigrams() {
        assert_eq!(of("T_k3"), "0(\"_k3\" AND \"t_k\")");
        assert_eq!(of("ab"), "0");
        assert_eq!(of("a\"bc"), "0(\"\"\"bc\" AND \"a\"\"b\")");
    }

    #[test]
    fn alternatives_and_classes_are_either() {
        assert_eq!(of("abc|abd"), "0(\"abc\" OR \"abd\")");
        assert_eq!(of("abc|x"), "0", "one alternative that asks for nothing asks for nothing");
        assert_eq!(of("ab[cd]"), "0(\"abc\" OR \"abd\")");
        assert_eq!(of("#(684|749)\\b"), "0((\"#68\" AND \"684\") OR (\"#74\" AND \"749\"))");
    }

    #[test]
    fn what_may_be_absent_is_not_asked_for() {
        assert_eq!(of("(abc)?def"), "0\"def\"");
        assert_eq!(of("(abc)*"), "0");
        assert_eq!(of("(abc)+"), "0\"abc\"");
        assert_eq!(of("HOLD.*665"), "0((\"665\" AND \"hol\" AND \"old\"))");
    }

    #[test]
    fn a_match_over_lines_asks_for_one_string_and_says_so() {
        assert!(["1\"abc\"", "1\"def\""].contains(&of("abc\\s+def").as_str()));
        assert_eq!(of("abc\\ndef"), "1\"abc\"");
        assert_eq!(of("\\Aabc"), "1\"abc\"");
        assert_eq!(of("^abc$"), "0\"abc\"");
    }

    #[test]
    fn letters_outside_ascii_ask_for_nothing_but_their_neighbours_do() {
        assert_eq!(of("é"), "0");
        assert_eq!(of("caféteria"), "0(\"caf\" AND \"eri\" AND \"ria\" AND \"ter\")");
        // Case ignored, `s` also matches U+017F and `k` U+212A; the index folds both.
        assert_eq!(of("sky"), "0\"sky\"");
    }
}
