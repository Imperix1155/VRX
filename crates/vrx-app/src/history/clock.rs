//! What time VRX goes by when it deletes what is too old. While the computer's clock is
//! wrong and ahead, everything there is looks too old.

use rusqlite::{Connection, OptionalExtension};

/// The name in `extra` of what the clock said last, what VRX went by then, and until when
/// that can be something else.
const CLOCK: &str = "clock";
const DAY: i64 = 24 * 60 * 60;
/// When the clock says that more than this passed, either VRX was not open for so long or
/// somebody moved the clock. VRX cannot tell, so for a day it goes by what the clock said
/// before that.
const LONG: i64 = 7 * DAY;

/// What time VRX goes by when the clock says `now`, in seconds. Remembers both.
pub fn goes_by(history: &Connection, now: i64) -> rusqlite::Result<i64> {
    let said = "SELECT value FROM extra WHERE name = ?1";
    let said = history.query_row(said, [CLOCK], |row| row.get::<_, String>(0));
    let said = said.optional()?.and_then(|said| read(&said));
    let is_long_after = |before: i64| now.saturating_sub(before) > LONG;
    let (by, until) = match said {
        Some([last, _, _]) if is_long_after(last) => (last, now.saturating_add(DAY)),
        // Still the same leap.
        Some([_, by, until]) if is_long_after(by) && now < until => (by, until),
        // Or there is nothing to compare it with yet.
        Some(_) | None => (now, now),
    };
    // On a full disk it stays as it was, and what is too old goes all the same.
    let remembers = "INSERT OR REPLACE INTO extra VALUES (?1, ?2)";
    history
        .execute(remembers, [CLOCK, &format!("{now} {by} {until}")])
        .ok();
    Ok(by)
}

fn read(said: &str) -> Option<[i64; 3]> {
    let said: Result<Vec<i64>, _> = said.split(' ').map(str::parse).collect();
    said.ok()?.try_into().ok()
}

#[cfg(test)]
mod tests {
    use super::{super::tables, *};

    #[test]
    fn after_a_leap_it_goes_by_the_time_before_for_a_day() {
        let mut history = Connection::open_in_memory().unwrap();
        tables::bring_up_to_date(&mut history).unwrap();
        let mut now = 1_800_000_000;
        let mut behind_after = |passed| {
            now += passed;
            now - goes_by(&history, now).unwrap()
        };
        let (hour, year) = (60 * 60, 365 * DAY);
        for passed in [0, hour, 3 * DAY, LONG] {
            assert_eq!(behind_after(passed), 0);
        }
        // Somebody sets it a year ahead, a little back, and right a few hours later.
        assert_eq!(behind_after(year), year);
        assert_eq!(behind_after(2 * hour), year + 2 * hour);
        assert_eq!(behind_after(-hour), year + hour);
        assert_eq!(behind_after(-year), 0);
        // Whoever comes back after a year has what is too old for one more day.
        assert_eq!(behind_after(year), year);
        assert_eq!(behind_after(DAY - hour), year + DAY - hour);
        assert_eq!([behind_after(hour), behind_after(hour)], [0, 0]);
        // Whoever opens it for an hour a week has it for one more week, and not forever.
        let week = LONG + hour;
        for _ in 0..3 {
            assert_eq!(behind_after(week), week);
            assert_eq!(behind_after(hour), week + hour);
        }
        assert_eq!(behind_after(DAY), 0);
        // Its battery was empty, and then it is right again.
        assert_eq!(behind_after(-20 * year), 0);
        assert_eq!(behind_after(20 * year), 20 * year);
        assert_eq!(behind_after(DAY), 0);
    }
}
