//! What time VRX goes by when it deletes what is too old. This computer's clock can be wrong
//! without anybody knowing, and while it is ahead, everything there is looks too old. So
//! somebody else has to say what time it is: a platform, or GitHub. While nobody does, it is
//! at least as late as when somebody did the last time, and as much later as VRX has been open
//! since.

use std::time::Instant;

use rusqlite::{Connection, OptionalExtension};

use super::Book;

/// The name in `extra` of what time it was at least when VRX tidied last, in seconds.
const CLOCK: &str = "clock";

impl Book {
    /// What time VRX goes by when this computer's clock says `now`, in seconds. `told` is what
    /// somebody else says it is. `None` while nobody ever did. Then nothing is too old.
    pub(super) fn goes_by(&mut self, now: i64, told: Option<i64>) -> Option<i64> {
        let at = Instant::now();
        let before = self
            .time
            .or_else(|| Some((at, remembered(&self.connection)?)));
        let time = told.or_else(|| before.map(|before| later(before, at)));
        self.time = time.map(|time| (at, time));
        // What happens while the clock is behind looks old, and is not.
        Some(time?.min(now))
    }

    /// Remembers it for the next time that VRX is open.
    pub(super) fn remember_time(&self) {
        if let Some((_, time)) = self.time {
            let remembers = "INSERT OR REPLACE INTO extra VALUES (?1, ?2)";
            let time = time.to_string();
            // On a full disk it stays as it was, which is early enough.
            self.connection.execute(remembers, [CLOCK, &time]).ok();
        }
    }
}

fn remembered(history: &Connection) -> Option<i64> {
    let said = "SELECT value FROM extra WHERE name = ?1";
    let said = history.query_row(said, [CLOCK], |row| row.get::<_, String>(0));
    said.optional().ok()??.parse().ok()
}

/// What time it is at least when it was `time` at `then`.
fn later((then, time): (Instant, i64), now: Instant) -> i64 {
    let passed = now.saturating_duration_since(then);
    time.saturating_add_unsigned(passed.as_secs())
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{
        super::{Health, open},
        *,
    };

    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 24 * 60 * 60;

    /// The same history, open another time.
    fn again(book: Book) -> Book {
        Book { time: None, ..book }
    }

    #[test]
    fn the_clock_alone_makes_nothing_too_old() {
        let mut book = open(None, Health::default()).unwrap();
        // Nobody ever said what time it is.
        for leap in [0, 365 * DAY, 367 * DAY] {
            assert_eq!(book.goes_by(NOW + leap, None), None);
        }
        assert_eq!(book.goes_by(NOW, Some(NOW)), Some(NOW));
        // However often it leaps, and whether VRX was closed or not.
        for leap in [365 * DAY, 367 * DAY, 9_999 * DAY, 2 * DAY] {
            assert_eq!(book.goes_by(NOW + leap, None), Some(NOW), "{leap}");
            book.remember_time();
            book = again(book);
            assert_eq!(book.goes_by(NOW + leap, None), Some(NOW), "{leap}");
        }
        // Somebody says that it is right after all.
        let later = NOW + 30 * DAY;
        assert_eq!(book.goes_by(later, Some(later)), Some(later));
        // Behind is wrong, too, and then everything is new.
        for told in [None, Some(later)] {
            assert_eq!(book.goes_by(NOW, told), Some(NOW));
        }
        assert_eq!(book.goes_by(later, None), Some(later));
    }

    #[test]
    fn it_is_later_by_how_long_vrx_was_open() {
        let mut book = open(None, Health::default()).unwrap();
        let then = Instant::now();
        assert_eq!(later((then, NOW), then + Duration::from_secs(90)), NOW + 90);
        assert_eq!(later((then + Duration::from_secs(90), NOW), then), NOW);
        let long_ago = then.checked_sub(Duration::from_secs(60)).unwrap();
        book.time = Some((long_ago, NOW));
        let by = book.goes_by(NOW + 365 * DAY, None).unwrap();
        assert!((NOW + 60..NOW + 90).contains(&by), "{}", by - NOW);
        // And it does not count that twice.
        let by = book.goes_by(NOW + 365 * DAY, None).unwrap();
        assert!((NOW + 60..NOW + 90).contains(&by), "{}", by - NOW);
    }

    #[test]
    fn nonsense_in_the_file_says_nothing() {
        let mut book = open(None, Health::default()).unwrap();
        for nonsense in ["", "soon", "1800000000 1800000000 1800000000"] {
            let says = "INSERT OR REPLACE INTO extra VALUES (?1, ?2)";
            book.connection.execute(says, [CLOCK, nonsense]).unwrap();
            assert_eq!(book.goes_by(NOW, None), None, "{nonsense}");
        }
    }
}
