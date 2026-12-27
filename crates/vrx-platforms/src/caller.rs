//! Who asks a platform something, and for how long the answer is wanted.

use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, Ordering},
};

use crate::account::Session;

/// How long an answer can wait. What is first here goes first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Urgency {
    /// The user pressed something and looks at the screen.
    Now,
    /// VRX needs it to show what is true.
    Soon,
    /// It only makes things nicer, such as the name of a world.
    Later,
}

/// Tells work under way that nobody waits for it anymore: its account signed
/// out, or its platform is off. Every copy is the same one.
#[derive(Clone, Debug, Default)]
pub struct Stop {
    is_stopped: Arc<AtomicBool>,
    /// What it is a part of stops it, too.
    whole: Option<Arc<Self>>,
}

impl Stop {
    pub fn now(&self) {
        self.is_stopped.store(true, Ordering::Relaxed);
    }

    pub fn is_stopped(&self) -> bool {
        let is_whole_stopped = || self.whole.as_ref().is_some_and(|all| all.is_stopped());
        self.is_stopped.load(Ordering::Relaxed) || is_whole_stopped()
    }

    /// One for a part of the work, which can stop before the rest.
    #[must_use]
    pub fn part(&self) -> Self {
        Self {
            is_stopped: Arc::default(),
            whole: Some(Arc::new(self.clone())),
        }
    }
}

/// Says when a question went out, to tell which of two answers is newer. Questions
/// wait in line, so the one that was asked first can go out last. Every copy is the
/// same one.
#[derive(Clone, Debug, Default)]
pub struct Sent(Arc<AtomicU64>);

/// In the place of the number of a question that never goes out.
const CALLED_OFF: u64 = u64::MAX;

impl Sent {
    /// It goes out now, unless it was called off. When it takes several requests, the
    /// first one counts.
    #[must_use]
    pub fn now(&self) -> bool {
        static LAST: AtomicU64 = AtomicU64::new(0);
        let number = LAST.fetch_add(1, Ordering::Relaxed) + 1;
        self.becomes(number) || self.0.load(Ordering::Relaxed) != CALLED_OFF
    }

    /// Nobody needs it anymore. Gives back whether that was in time: what is out
    /// already stays out.
    pub fn call_off(&self) -> bool {
        self.becomes(CALLED_OFF)
    }

    /// Only the first of all copies to say something decides.
    fn becomes(&self, number: u64) -> bool {
        let (then, now) = (Ordering::Relaxed, Ordering::Relaxed);
        self.0.compare_exchange(0, number, then, now).is_ok()
    }

    /// Whatever went out later has a higher one. 0 is not at all.
    pub fn number(&self) -> u64 {
        let number = self.0.load(Ordering::Relaxed);
        if number == CALLED_OFF { 0 } else { number }
    }
}

/// Everything a question to a platform is asked with.
#[derive(Clone, Debug)]
pub struct Caller {
    pub session: Session,
    pub urgency: Urgency,
    pub stop: Stop,
    pub sent: Sent,
}

impl Caller {
    /// The same one, with something that can wait longer or less long.
    #[must_use]
    pub fn asking(&self, urgency: Urgency) -> Self {
        Self {
            urgency,
            ..self.clone()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_goes_out_later_has_a_higher_number() {
        let (first, second) = (Sent::default(), Sent::default());
        assert_eq!(first.number(), 0);
        assert!(first.clone().now());
        assert!(second.now());
        let number = first.number();
        assert!(0 < number && number < second.number());
        assert!(first.now());
        assert_eq!(first.number(), number, "a second request is part of it");
    }

    #[test]
    fn a_part_stops_with_the_whole_but_not_the_other_way_round() {
        let whole = Stop::default();
        let (one, other) = (whole.part(), whole.part());
        one.now();
        assert!(one.is_stopped() && !whole.is_stopped() && !other.is_stopped());
        whole.now();
        assert!(other.is_stopped());
    }
}
