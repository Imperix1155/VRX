//! What was in a box before, for Undo and Redo.
//!
//! GPUI remembers which letters changed. It loses count when an input method types, as people
//! do in Japanese and Chinese. Undo then leaves half a word, or looks for the middle of a letter
//! and ends VRX. So this remembers the whole text instead.

use std::time::Instant;

use gpui_ce_elements::editable_text::DEFAULT_GROUP_INTERVAL;

/// How many steps Undo can take. Each one is a whole text.
const MOST_STEPS: usize = 100;

/// What a box has in it, and what it had before.
#[derive(Default)]
pub(super) struct Past {
    now: String,
    before: Vec<String>,
    undone: Vec<String>,
    /// When the last step began. What is typed right after belongs to it.
    began: Option<Instant>,
}

impl Past {
    pub(super) fn new(text: &str) -> Self {
        Self {
            now: text.to_owned(),
            ..Self::default()
        }
    }

    /// Hears what is in the box now.
    pub(super) fn sees(&mut self, text: &str, at: Instant) {
        if self.now == text {
            return;
        }
        let before = std::mem::replace(&mut self.now, text.to_owned());
        self.undone.clear();
        let began = self.began;
        if began.is_some_and(|began| at.duration_since(began) < DEFAULT_GROUP_INTERVAL) {
            return;
        }
        self.began = Some(at);
        if self.before.len() == MOST_STEPS {
            self.before.remove(0);
        }
        self.before.push(before);
    }

    /// What comes next is a step of its own.
    pub(super) const fn ends_step(&mut self) {
        self.began = None;
    }

    /// What to put in the box for Undo.
    pub(super) fn undo(&mut self) -> Option<String> {
        self.ends_step();
        let before = self.before.pop()?;
        self.undone
            .push(std::mem::replace(&mut self.now, before.clone()));
        Some(before)
    }

    /// What to put in the box for Redo.
    pub(super) fn redo(&mut self) -> Option<String> {
        self.ends_step();
        let after = self.undone.pop()?;
        self.before
            .push(std::mem::replace(&mut self.now, after.clone()));
        Some(after)
    }
}

/// The place in `to` where it stops being different from `from`. That is where one types on.
pub(super) fn end_of_change(from: &str, to: &str) -> usize {
    let same = |pairs: &mut dyn Iterator<Item = (char, char)>| -> usize {
        let same = pairs.take_while(|(one, other)| one == other);
        same.map(|(letter, _)| letter.len_utf8()).sum()
    };
    let start = same(&mut from.chars().zip(to.chars()));
    let (from, rest) = (from[start..].chars().rev(), to[start..].chars().rev());
    to.len() - same(&mut from.zip(rest))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_goes_back_and_forth_step_by_step() {
        let start = Instant::now();
        let mut past = Past::new("");
        past.sees("R", start);
        past.sees("Ri", start + DEFAULT_GROUP_INTERVAL / 2);
        past.sees("Rin", start + DEFAULT_GROUP_INTERVAL);
        past.sees("Rin", start + DEFAULT_GROUP_INTERVAL * 3);
        assert_eq!(past.undo().as_deref(), Some("Ri"));
        assert_eq!(past.undo().as_deref(), Some(""));
        assert_eq!(past.undo(), None);
        assert_eq!(past.redo().as_deref(), Some("Ri"));
        assert_eq!(past.redo().as_deref(), Some("Rin"));
        assert_eq!(past.redo(), None);

        // Right after Undo, somebody types something else.
        assert_eq!(past.undo().as_deref(), Some("Ri"));
        past.sees("Rio", start + DEFAULT_GROUP_INTERVAL);
        assert_eq!(past.redo(), None, "that is gone");
        assert_eq!(past.undo().as_deref(), Some("Ri"));
    }

    #[test]
    fn it_forgets_the_oldest_steps() {
        let mut at = Instant::now();
        let mut past = Past::default();
        for step in 0..MOST_STEPS + 5 {
            at += DEFAULT_GROUP_INTERVAL;
            past.sees(&format!("step {step}"), at);
        }
        let mut last = None;
        for _ in 0..MOST_STEPS {
            last = past.undo();
        }
        assert_eq!(last.as_deref(), Some("step 4"));
        assert_eq!(past.undo(), None);
    }

    #[test]
    fn one_types_on_where_something_changed() {
        for (from, to, end) in [
            ("", "", 0),
            ("ab", "ab", 2),
            ("", "日本", 6),
            ("日本", "", 0),
            ("a cat sat", "a sat", 2),
            ("a sat", "a cat sat", 6),
            // Both begin with the same byte.
            ("日", "本", 3),
            ("aaa", "aa", 2),
        ] {
            assert_eq!(end_of_change(from, to), end, "{from:?} {to:?}");
        }
    }
}
