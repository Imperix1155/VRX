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

/// What time VRX goes by when the clock says `now`, in seconds. Remembers both. `is_first`
/// is whether VRX has not asked since it opened.
pub fn goes_by(history: &Connection, now: i64, is_first: bool) -> rusqlite::Result<i64> {
    let said = "SELECT value FROM extra WHERE name = ?1";
    let said = history.query_row(said, [CLOCK], |row| row.get::<_, String>(0));
    let said = said.optional()?.and_then(|said| read(&said));
    let is_long_after = |before: i64| now.saturating_sub(before) > LONG;
    let (by, until) = match said {
        Some([last, by, until]) if is_long_after(last) => {
            // While VRX is open, a second one says that the clock is wrong. But whoever opens
            // it for an hour a week has one each time, and what is too old has to go someday.
            let is_another = last < until && !is_first;
            (if is_another { by } else { last }, now.saturating_add(DAY))
        }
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
        let (hour, year, week) = (60 * 60, 365 * DAY, LONG + 60 * 60);
        // How much passes on the clock, whether VRX was closed until then, and how far behind
        // the clock is what it goes by.
        let days: [&[(i64, bool, i64)]; 5] = [
            &[
                (0, true, 0),
                (hour, false, 0),
                (3 * DAY, false, 0),
                (LONG, false, 0),
            ],
            // Somebody sets it a year ahead, a little back, another year ahead, and right.
            &[
                (year, false, year),
                (2 * hour, false, year + 2 * hour),
                (-hour, false, year + hour),
                (year, false, 2 * year + hour),
                (-2 * year, false, 0),
            ],
            // Whoever comes back after a year has what is too old for one more day.
            &[
                (year, true, year),
                (DAY - hour, false, year + DAY - hour),
                (hour, false, 0),
                (hour, false, 0),
            ],
            // Whoever opens it for an hour a week has it for one more week, and not forever.
            &[
                (week, true, week),
                (hour, false, week + hour),
                (week, true, week),
                (hour, false, week + hour),
                (DAY, false, 0),
            ],
            // Its battery was empty, and then it is right again.
            &[
                (-20 * year, true, 0),
                (20 * year, false, 20 * year),
                (DAY, false, 0),
            ],
        ];
        let mut history = Connection::open_in_memory().unwrap();
        tables::bring_up_to_date(&mut history).unwrap();
        let mut now = 1_800_000_000;
        for (passes, is_first, behind) in days.into_iter().flatten() {
            now += passes;
            let by = goes_by(&history, now, *is_first).unwrap();
            assert_eq!(now - by, *behind, "{passes} seconds later");
        }
    }
}
