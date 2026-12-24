//! Whether a text has the words somebody is looking for.
//!
//! Every word has to be there, in any order, each at the start of a word of the
//! text: `flight` finds "flights" and not "inflight". Case and accents do not
//! count. In scripts written without spaces a word is found anywhere.

use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

/// As many words as the backup's search takes.
const MOST_WORDS: usize = 12;

pub struct Wanted(Vec<Word>);

struct Word {
    text: String,
    /// Written in a script with no spaces between words.
    unspaced: bool,
}

impl Wanted {
    /// `None` when there is no word in it, only punctuation.
    pub fn new(query: &str) -> Option<Self> {
        let words: Vec<Word> = fold(query)
            .split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty())
            .take(MOST_WORDS)
            .map(|word| Word {
                text: word.to_owned(),
                unspaced: word.chars().any(is_unspaced),
            })
            .collect();
        (!words.is_empty()).then_some(Self(words))
    }

    pub fn is_in(&self, text: &str) -> bool {
        let text = fold(text);
        self.0.iter().all(|word| word.is_in(&text))
    }
}

impl Word {
    fn is_in(&self, text: &str) -> bool {
        text.match_indices(&self.text).any(|(at, _)| {
            self.unspaced
                || !text[..at]
                    .chars()
                    .next_back()
                    .is_some_and(char::is_alphanumeric)
        })
    }
}

/// Lowercase, with the accents taken off.
fn fold(text: &str) -> String {
    if text.is_ascii() {
        return text.to_ascii_lowercase();
    }
    text.nfd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// Thai, Lao, Khmer, Myanmar, kana and Han.
fn is_unspaced(c: char) -> bool {
    matches!(u32::from(c), 0x0E00..=0x0EFF | 0x1000..=0x109F | 0x1780..=0x17FF | 0x3040..=0x30FF | 0x3400..=0x9FFF | 0x2_0000..=0x3_FFFF)
}

#[cfg(test)]
mod tests {
    use super::Wanted;

    fn finds(query: &str, text: &str) -> bool {
        Wanted::new(query).unwrap().is_in(text)
    }

    #[test]
    fn every_word_from_its_start_in_any_order() {
        assert!(finds("lands FLIGHT", "The flight lands at six"));
        assert!(finds("flight", "two flights"));
        assert!(!finds("flight hotel", "The flight lands at six"));
        assert!(!finds("light", "The flight lands at six"));
        assert!(finds("light", "flight, light"));
    }

    #[test]
    fn accents_case_and_quotes_do_not_count() {
        assert!(finds("cafe", "Un CAFÉ s’il te plaît"));
        assert!(finds("café", "the cafe"));
        assert!(finds("don't", "I DON’T know"));
        assert!(finds("straße", "Straße 4"));
        assert!(finds("ночь", "Доброй НОЧЬ"));
    }

    #[test]
    fn scripts_without_spaces_are_searched_inside() {
        assert!(finds("空港", "明日空港で会う"));
        assert!(finds("서울", "서울에서 만나"));
    }

    #[test]
    fn a_query_of_punctuation_is_none() {
        for nothing in ["", "  ", "?!", "👋"] {
            assert!(Wanted::new(nothing).is_none(), "{nothing}");
        }
    }
}
