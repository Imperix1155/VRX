//! What time VRX goes by when it deletes what is too old. While the computer's clock is
//! wrong and ahead, everything there is looks too old. The platforms say what time it is, too,
//! so something is only too old when both say so.

use rusqlite::{Connection, OptionalExtension};

/// The name in `extra` of what the clock said last, what VRX went by then, and until when
/// that can be something else.
const CLOCK: &str = "clock";
const DAY: i64 = 24 * 60 * 60;
/// When the clock says that more than this passed, either VRX was not open for so long or
/// somebody moved the clock. While no platform answers, VRX cannot tell, so for a day it goes
/// by what the clock said before that.
const LONG: i64 = 7 * DAY;

/// What time VRX goes by when the clock says `now`, in seconds. `told` is what a platform says.
/// Remembers what it needs for the next time.
pub fn goes_by(history: &Connection, now: i64, told: Option<i64>) -> rusqlite::Result<i64> {
    let [last, by, until] = times(history, now, told)?;
    // On a full disk it stays as it was, and what is too old goes all the same.
    let remembers = "INSERT OR REPLACE INTO extra VALUES (?1, ?2)";
    history
        .execute(remembers, [CLOCK, &format!("{last} {by} {until}")])
        .ok();
    Ok(by)
}

/// The same for a file that may be damaged, and then has to stay as it is.
pub fn would_go_by(history: &Connection, now: i64, told: Option<i64>) -> rusqlite::Result<i64> {
    let [_, by, _] = times(history, now, told)?;
    Ok(by)
}

/// What the clock says, what VRX goes by, and until when that can be something else.
fn times(history: &Connection, now: i64, told: Option<i64>) -> rusqlite::Result<[i64; 3]> {
    let said = "SELECT value FROM extra WHERE name = ?1";
    let said = history.query_row(said, [CLOCK], |row| row.get::<_, String>(0));
    let said = said.optional()?.and_then(|said| read(&said));
    let is_long_after = |before: i64| now.saturating_sub(before) > LONG;
    Ok(match (told, said) {
        (Some(told), _) => [told.min(now); 3],
        // Another one within that day says all the more that the clock is wrong.
        (None, Some([last, by, until])) if is_long_after(last) => {
            let by = if last < until { by } else { last };
            [now, by, now.saturating_add(DAY)]
        }
        // Still the same leap.
        (None, Some([_, by, until])) if is_long_after(by) && now < until => [now, by, until],
        // Or there is nothing to compare it with yet.
        (None, Some(_) | None) => [now; 3],
    })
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
        // How much passes on the clock, how far behind it is what a platform says, if one
        // does, and how far behind what VRX goes by.
        let days: [&[(i64, Option<i64>, i64)]; 6] = [
            &[
                (0, None, 0),
                (hour, None, 0),
                (3 * DAY, None, 0),
                (LONG, None, 0),
            ],
            // Somebody sets it a year ahead, a little back, another year ahead, and right.
            &[
                (year, None, year),
                (2 * hour, None, year + 2 * hour),
                (-hour, None, year + hour),
                (year, None, 2 * year + hour),
                (-2 * year, None, 0),
            ],
            // After a year without VRX, what is too old stays for one more day, unless a
            // platform answers.
            &[
                (year, None, year),
                (DAY - hour, None, year + DAY - hour),
                (hour, None, 0),
                (year, None, year),
                (hour, Some(0), 0),
                (year, Some(hour), hour),
            ],
            // An hour a week alone proves nothing, but an answer or a whole day does.
            &[
                (week, None, week + hour),
                (hour, None, week + 2 * hour),
                (week, None, 2 * week + 2 * hour),
                (hour, Some(0), 0),
                (week, None, week),
                (DAY, None, 0),
            ],
            // Its battery was empty, and then it is right again.
            &[
                (-20 * year, None, 0),
                (20 * year, None, 20 * year),
                (DAY, None, 0),
            ],
            // Platforms know better than a clock that is a year ahead, and VRX remembers what
            // they said. While the clock is behind, everything looks new.
            &[
                (year, Some(year), year),
                (hour, Some(year), year),
                (hour, None, year + hour),
                (week, None, year + week + hour),
                (-year, Some(-DAY), 0),
            ],
        ];
        let mut history = Connection::open_in_memory().unwrap();
        tables::bring_up_to_date(&mut history).unwrap();
        let mut now = 1_800_000_000;
        for (day, times) in days.into_iter().enumerate() {
            for (passes, told, behind) in times {
                now += passes;
                let by = goes_by(&history, now, told.map(|behind| now - behind)).unwrap();
                assert_eq!(now - by, *behind, "{day}: {passes} seconds later");
            }
        }
    }
}
