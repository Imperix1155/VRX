//! Finding a name by a few typed letters, and putting names in order. Capitals and accents
//! make no difference, nor do full width letters, or which of its two kana Japanese is
//! written in.

use std::ops::Range;

use icu_normalizer::{
    DecomposingNormalizerBorrowed,
    properties::{CanonicalCombiningClassMapBorrowed, CanonicalCompositionBorrowed},
};

const LETTERS: DecomposingNormalizerBorrowed<'static> = DecomposingNormalizerBorrowed::new_nfkd();
const MARKS: CanonicalCombiningClassMapBorrowed<'static> =
    CanonicalCombiningClassMapBorrowed::new();
const TOGETHER: CanonicalCompositionBorrowed<'static> = CanonicalCompositionBorrowed::new();

/// They make another letter of a kana: は and ば are as different as h and b.
const VOICING_MARKS: [char; 2] = ['\u{3099}', '\u{309a}'];

/// Words with everything taken out that makes no difference.
struct Plain {
    text: String,
    /// For every byte of `text`, which bytes of the words it stands for.
    of: Vec<Range<usize>>,
}

impl Plain {
    fn new(words: &str) -> Self {
        let mut plain = Self {
            text: String::with_capacity(words.len()),
            of: Vec::with_capacity(words.len()),
        };
        for (at, letter) in words.char_indices() {
            let whole = at..at + letter.len_utf8();
            for part in LETTERS.normalize_iter(std::iter::once(letter)) {
                plain.add(part, &whole);
            }
        }
        plain
    }

    fn add(&mut self, part: char, whole: &Range<usize>) {
        if VOICING_MARKS.contains(&part) {
            let last = self.text.chars().next_back();
            if let Some(voiced) = last.and_then(|last| TOGETHER.compose(last, part)) {
                self.text.pop();
                let from = self.of.drain(self.text.len()..).next();
                let from = from.map_or(whole.start, |of| of.start);
                self.push(voiced, &(from..whole.end));
                return;
            }
        } else if is_mark(part) {
            // It stays with the letter it is on.
            if let Some(last) = self.text.chars().next_back() {
                let letter = self.of.len() - last.len_utf8();
                self.of[letter..]
                    .iter_mut()
                    .for_each(|of| of.end = whole.end);
            }
            return;
        }
        for small in part.to_lowercase() {
            self.push(plainest(small), whole);
        }
    }

    fn push(&mut self, letter: char, of: &Range<usize>) {
        self.text.push(letter);
        self.of.resize(self.text.len(), of.clone());
    }
}

/// An accent, or a wish for how an emoji should look.
fn is_mark(letter: char) -> bool {
    MARKS.get_u8(letter) != 0 || ('\u{fe00}'..='\u{fe0f}').contains(&letter)
}

/// One of two letters that are the same but for where they stand, or for the kana.
fn plainest(letter: char) -> char {
    match letter {
        'ς' => 'σ',
        // Every one of them is as far behind its hiragana.
        'ァ'..='ヶ' | 'ヽ' | 'ヾ' => char::from_u32(u32::from(letter) - 0x60).unwrap_or(letter),
        other => other,
    }
}

/// Which bytes of `name` are `words`, from the first to the last. Nowhere when there are no
/// words.
pub fn find_in(name: &str, words: &str) -> Vec<Range<usize>> {
    let (name, words) = (Plain::new(name), Plain::new(words.trim()).text);
    let mut found: Vec<Range<usize>> = Vec::new();
    if words.is_empty() {
        return found;
    }
    for (at, _) in name.text.match_indices(&words) {
        let (from, to) = (name.of[at].start, name.of[at + words.len() - 1].end);
        match found.last_mut() {
            // Two matches can share a letter that was made of several.
            Some(last) if from <= last.end => last.end = to,
            Some(_) | None => found.push(from..to),
        }
    }
    found
}

/// Words as [`find_in`] compares them, for looking in what is not a name on screen: what one
/// of them finds, the other does, too.
pub fn folded(words: &str) -> String {
    if words.is_ascii() {
        return words.to_ascii_lowercase();
    }
    Plain::new(words).text
}

/// What to sort names by: "Suit 2" comes before "Suit 10", and "Étoile" is among the names
/// with E.
pub fn name_order(name: &str) -> String {
    let name = Plain::new(name.trim()).text;
    let mut order = String::with_capacity(name.len());
    let mut rest = name.as_str();
    while let Some(first) = rest.chars().next() {
        let number = rest.len()
            - rest
                .trim_start_matches(|one: char| one.is_ascii_digit())
                .len();
        let (part, after) = rest.split_at(number.max(first.len_utf8()));
        if number > 0 {
            // The longer number is the larger one.
            let digits = part.trim_start_matches('0');
            order.push('0');
            order.push(char::from(u8::try_from(digits.len()).unwrap_or(u8::MAX)));
            order.push_str(digits);
        } else {
            order.push(first);
        }
        rest = after;
    }
    order
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What of a name is marked for these words.
    fn marked<'a>(name: &'a str, words: &str) -> Vec<&'a str> {
        let found = find_in(name, words).into_iter();
        found.map(|part| &name[part]).collect()
    }

    #[test]
    fn capitals_accents_and_width_make_no_difference() {
        assert_eq!(marked("VRChat Friend", "chat"), ["Chat"]);
        assert_eq!(marked("José", "jose"), ["José"]);
        assert_eq!(marked("Jose\u{301} Alvarez", "jose"), ["Jose\u{301}"]);
        assert_eq!(marked("Café", "CAFÉ "), ["Café"]);
        assert_eq!(marked("ＶＲねこ", "vr"), ["ＶＲ"]);
        assert_eq!(marked("ＶＲＣｈａｔ太郎", "vrchat"), ["ＶＲＣｈａｔ"]);
        assert_eq!(marked("❤\u{fe0f} Mica", "❤ mica"), ["❤\u{fe0f} Mica"]);
        for words in ["ΟΣ", "ος", "οσ"] {
            assert_eq!(marked("ΟΣ", words), ["ΟΣ"], "{words}");
        }
    }

    #[test]
    fn both_kana_are_the_same() {
        assert_eq!(marked("タロウ", "たろう"), ["タロウ"]);
        assert_eq!(marked("ﾀﾛｳ", "たろう"), ["ﾀﾛｳ"]);
        assert_eq!(marked("ﾀﾛｳ", "タロウ"), ["ﾀﾛｳ"]);
        assert_eq!(marked("ねこ太郎", "ネコ"), ["ねこ"]);
        assert_eq!(marked("ヴィ", "ゔぃ"), ["ヴィ"]);
        assert_eq!(marked("ヽ", "ゝ"), ["ヽ"]);
    }

    #[test]
    fn folded_words_find_the_same() {
        for (name, words) in [
            ("VRChat Friend", "chat"),
            ("José", "JOSE"),
            ("デルタ・フレーム", "でるた"),
            ("デルタ・フレーム", "ﾃﾞﾙﾀ"),
            ("Fern", "ｆｅｒｎ"),
            ("ｱｲﾘｽ＠低浮上", "アイリス"),
            ("ΟΣ", "ος"),
            ("はなこ", "ば"),
        ] {
            let is_found = folded(name).contains(&folded(words));
            assert_eq!(is_found, !find_in(name, words).is_empty(), "{words}");
        }
    }

    #[test]
    fn a_voiced_kana_is_another_letter() {
        assert_eq!(marked("はなこ", "ば"), [""; 0]);
        assert_eq!(marked("カズ", "ガ"), [""; 0]);
        assert_eq!(marked("ばなな", "ば"), ["ば"]);
        assert_eq!(marked("ｶﾞｽ", "が"), ["ｶﾞ"]);
        assert_eq!(marked("ヷ", "ﾜﾞ"), ["ヷ"]);
    }

    #[test]
    fn every_match_is_marked_and_no_letter_is_cut() {
        assert_eq!(marked("Banana", "a"), ["a", "a", "a"]);
        assert_eq!(marked("Banana", "an"), ["anan"]);
        // A Korean letter is a few letters in one.
        for (name, words) in [("갂", "ᆩ"), ("각", "ᄀ"), ("각", "각"), ("힣", "ᇂ")] {
            assert_eq!(marked(name, words), [name], "{words}");
        }
        assert_eq!(marked("가가가가", "ᅡᄀ"), ["가가가가"]);
        assert_eq!(marked("Alice", ""), [""; 0]);
        assert_eq!(marked("Alice", " \u{301} "), [""; 0]);
        assert_eq!(marked("Alice", "zed"), [""; 0]);
    }

    #[test]
    fn names_go_by_their_letters_and_numbers() {
        let mut names = [
            "Zebra",
            "Suit 10",
            "suit 2",
            "Étoile",
            "Suit 1",
            "Echo",
            "Suit",
            "Suit 02 b",
            "Fern",
            "タロウ",
            "たろい",
            "Suit 1b",
        ];
        names.sort_by_cached_key(|name| name_order(name));
        let sorted = [
            "Echo",
            "Étoile",
            "Fern",
            "Suit",
            "Suit 1",
            "Suit 1b",
            "suit 2",
            "Suit 02 b",
            "Suit 10",
            "Zebra",
            "たろい",
            "タロウ",
        ];
        assert_eq!(names, sorted);
    }
}
