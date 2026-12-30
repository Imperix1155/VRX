//! Whether VRX can go by the computer's clock when it deletes what is too old. While the
//! clock is wrong and ahead, everything there is looks too old.

use rusqlite::{Connection, OptionalExtension};

/// The name in `extra` of what the clock said last, and of when VRX begins to go by it.
const CLOCK: &str = "clock";
const DAY: i64 = 24 * 60 * 60;
/// When the clock says that more than this passed, either VRX was not open for so long or
/// somebody moved the clock. VRX cannot tell, so nothing goes for a day.
const LONG: i64 = 7 * DAY;

/// Whether VRX goes by a clock that says `now`, in seconds. Remembers what it says.
pub fn goes_by(history: &Connection, now: i64) -> rusqlite::Result<bool> {
    let said = "SELECT value FROM extra WHERE name = ?1";
    let said = history.query_row(said, [CLOCK], |row| row.get::<_, String>(0));
    let before = said.optional()?.and_then(|said| read(&said));
    let from = match before {
        // There is nothing to compare it with yet.
        None => now,
        Some((last, _)) if now.saturating_sub(last) > LONG => now.saturating_add(DAY),
        // It is right again, or was right all the time.
        Some((last, from)) if now < last => from.min(now),
        Some((_, from)) => from,
    };
    // On a full disk it stays as it was, and what is too old goes all the same.
    let remembers = "INSERT OR REPLACE INTO extra VALUES (?1, ?2)";
    history
        .execute(remembers, [CLOCK, &format!("{now} {from}")])
        .ok();
    Ok(now >= from)
}

fn read(said: &str) -> Option<(i64, i64)> {
    let (last, from) = said.split_once(' ')?;
    last.parse().ok().zip(from.parse().ok())
}

#[cfg(test)]
mod tests {
    use super::{super::tables, *};

    #[test]
    fn nothing_goes_for_a_day_after_the_clock_leapt() {
        let mut history = Connection::open_in_memory().unwrap();
        tables::bring_up_to_date(&mut history).unwrap();
        let mut now = 1_800_000_000;
        let mut after = |passed| {
            now += passed;
            goes_by(&history, now).unwrap()
        };
        let (hour, year) = (60 * 60, 365 * DAY);
        assert!(after(0) && after(hour) && after(3 * DAY) && after(LONG));
        // Somebody sets it a year ahead, and back a few hours later.
        assert!(!after(year) && !after(hour) && !after(hour));
        assert!(after(-year) && after(hour));
        // Whoever comes back after a year has what is too old for one more day.
        assert!(!after(year) && !after(DAY - hour) && after(hour) && after(hour));
        // Its battery was empty, and then it is right again.
        assert!(after(-20 * year) && !after(20 * year) && after(DAY));
    }
}
