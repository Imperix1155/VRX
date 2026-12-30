//! What was in a box before, for Undo and Redo.
//!
//! GPUI remembers which letters changed. It loses count when an input method types, as people
//! do in Japanese and Chinese. Undo then leaves half a word, or looks for the middle of a letter
//! and ends VRX. So this remembers the whole text instead.

use std::{ops::Range, time::Instant};

use gpui_ce_elements::editable_text::DEFAULT_GROUP_INTERVAL;

/// How many steps Undo can take. Each one is a whole text.
const MOST_STEPS: usize = 100;

/// A text, and what is marked in it, or where the caret is.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Moment {
    pub(super) text: String,
    pub(super) caret: Range<usize>,
}

/// What a box has in it, and what it had before.
#[derive(Default)]
pub(super) struct Past {
    now: Moment,
    before: Vec<Moment>,
    undone: Vec<Moment>,
    /// When the last step began. What is typed right after belongs to it, as long as the caret
    /// does not move in between.
    began: Option<Instant>,
}

impl Past {
    pub(super) fn new(text: &str) -> Self {
        Self {
            now: Moment {
                text: text.to_owned(),
                ..Moment::default()
            },
            ..Self::default()
        }
    }

    /// Hears what is in the box now.
    pub(super) fn sees(&mut self, text: &str, caret: Range<usize>, at: Instant) {
        if self.now.text == text {
            if self.now.caret != caret {
                self.now.caret = caret;
                self.ends_step();
            }
            return;
        }
        let text = text.to_owned();
        let before = std::mem::replace(&mut self.now, Moment { text, caret });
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
    pub(super) fn undo(&mut self) -> Option<Moment> {
        self.ends_step();
        let before = self.before.pop()?;
        self.undone
            .push(std::mem::replace(&mut self.now, before.clone()));
        Some(before)
    }

    /// What to put in the box for Redo.
    pub(super) fn redo(&mut self) -> Option<Moment> {
        self.ends_step();
        let after = self.undone.pop()?;
        self.before
            .push(std::mem::replace(&mut self.now, after.clone()));
        Some(after)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(moment: Option<Moment>) -> Option<String> {
        moment.map(|moment| moment.text)
    }

    #[test]
    fn it_goes_back_and_forth_step_by_step() {
        let start = Instant::now();
        let mut past = Past::new("");
        past.sees("R", 1..1, start);
        past.sees("Ri", 2..2, start + DEFAULT_GROUP_INTERVAL / 2);
        past.sees("Rin", 3..3, start + DEFAULT_GROUP_INTERVAL);
        past.sees("Rin", 3..3, start + DEFAULT_GROUP_INTERVAL * 3);
        assert_eq!(text(past.undo()).as_deref(), Some("Ri"));
        assert_eq!(text(past.undo()).as_deref(), Some(""));
        assert_eq!(past.undo(), None);
        assert_eq!(text(past.redo()).as_deref(), Some("Ri"));
        assert_eq!(text(past.redo()).as_deref(), Some("Rin"));
        assert_eq!(past.redo(), None);

        // Right after Undo, somebody types something else.
        assert_eq!(text(past.undo()).as_deref(), Some("Ri"));
        past.sees("Rio", 3..3, start + DEFAULT_GROUP_INTERVAL);
        assert_eq!(past.redo(), None, "that is gone");
        assert_eq!(text(past.undo()).as_deref(), Some("Ri"));
    }

    /// Nobody can tell from the letters which "o" came last. The caret comes back, too.
    #[test]
    fn what_is_typed_at_another_place_is_another_step() {
        let start = Instant::now();
        let mut past = Past::new("bk");
        past.sees("bko", 3..3, start);
        past.sees("bko", 1..1, start);
        past.sees("book", 2..2, start);
        let mut steps = [past.undo(), past.undo(), past.redo(), past.redo()].into_iter();
        for (text, caret) in [("bko", 1..1), ("bk", 0..0), ("bko", 1..1), ("book", 2..2)] {
            let text = text.to_owned();
            assert_eq!(steps.next().flatten(), Some(Moment { text, caret }));
        }
    }

    #[test]
    fn it_forgets_the_oldest_steps() {
        let mut at = Instant::now();
        let mut past = Past::default();
        for step in 0..MOST_STEPS + 5 {
            at += DEFAULT_GROUP_INTERVAL;
            past.sees(&format!("step {step}"), 0..0, at);
        }
        let mut last = None;
        for _ in 0..MOST_STEPS {
            last = text(past.undo());
        }
        assert_eq!(last.as_deref(), Some("step 4"));
        assert_eq!(past.undo(), None);
    }
}
