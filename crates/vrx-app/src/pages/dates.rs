//! Which days a page shows, on this computer's clock.

use std::time::SystemTime;

use gpui::Context;
use jiff::{ToSpan, ZonedDateTime, civil::Date, tz::TimeZone};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Language, Words, words},
};

use crate::words::{day, midnight};

const PICK: Words = words(
    "Pick a day, or the first and the last one.",
    "1日、または最初の日と最後の日を選んでください。",
);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dates {
    Today,
    Week,
    Month,
    All,
    /// What the user picks in a calendar.
    Custom,
}

impl Dates {
    pub const ALL: [Self; 5] = [
        Self::Today,
        Self::Week,
        Self::Month,
        Self::All,
        Self::Custom,
    ];

    pub const fn label(self) -> Words {
        match self {
            Self::Today => words("Today", "今日"),
            Self::Week => words("Last 7 days", "過去7日間"),
            Self::Month => words("Last 30 days", "過去30日間"),
            Self::All => words("All", "すべて"),
            Self::Custom => words("Custom", "指定"),
        }
    }

    /// When they begin, and when they are over. Today is one of the days.
    pub fn between(self, picked: &Picked) -> (Option<SystemTime>, Option<SystemTime>) {
        match self {
            Self::Today => (midnight(0), None),
            Self::Week => (midnight(6), None),
            Self::Month => (midnight(29), None),
            Self::All => (None, None),
            Self::Custom => picked.between(),
        }
    }
}

/// The days the user picks, and the month they look at.
#[derive(Clone, Debug)]
pub struct Picked {
    month: Date,
    from: Option<Date>,
    to: Option<Date>,
}

fn begins(day: Date) -> Option<SystemTime> {
    let day = day.to_zoned_datetime(TimeZone::system()).ok()?;
    day.try_into().ok()
}

fn today() -> Date {
    ZonedDateTime::now().date()
}

impl Picked {
    pub fn new() -> Self {
        Self {
            month: today().first_of_month(),
            from: None,
            to: None,
        }
    }

    /// The first press picks a day, and the second one the other end.
    fn pick(&mut self, day: Date) {
        (self.from, self.to) = match (self.from, self.to) {
            (Some(from), None) if day < from => (Some(day), Some(from)),
            (Some(from), None) => (Some(from), Some(day)),
            (None | Some(_), _) => (Some(day), None),
        };
    }

    fn has(&self, day: Date) -> bool {
        let last = self.to.or(self.from);
        self.from.is_some_and(|from| day >= from) && last.is_some_and(|last| day <= last)
    }

    fn between(&self) -> (Option<SystemTime>, Option<SystemTime>) {
        let last = self.to.or(self.from);
        let after = last.and_then(|last| last.tomorrow().ok());
        (self.from.and_then(begins), after.and_then(begins))
    }

    /// The days in words: "Dec 3 to Dec 24".
    pub fn say(&self, ui: &Ui) -> String {
        let day = |one| day(ui, one);
        match (self.from, self.to, ui.language) {
            (Some(from), Some(to), Language::English) if to != from => {
                format!("{} to {}", day(from), day(to))
            }
            (Some(from), Some(to), Language::Japanese) if to != from => {
                format!("{}〜{}", day(from), day(to))
            }
            (Some(from), _, _) => day(from),
            (None, _, _) => ui.say(PICK).to_owned(),
        }
    }
}

/// The month the user looks at. `of` finds what they picked in the page.
pub fn calendar<Page: 'static>(
    picked: &Picked,
    of: fn(&mut Page) -> &mut Picked,
    cx: &Context<Page>,
) -> Month {
    let ui = cx.global::<Ui>();
    let first = picked.month;
    let (title, name, week) = match ui.language {
        Language::English => (
            "%B %Y",
            "%B %-d",
            ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
        ),
        Language::Japanese => (
            "%Y年%-m月",
            "%-m月%-d日",
            ["日", "月", "火", "水", "木", "金", "土"],
        ),
    };
    let today = today();
    let days = first.series(1.day());
    let days = days.take_while(|day| day.month() == first.month());
    let days = days.map(|day| {
        let look = if day > today {
            DayLook::Off
        } else if picked.has(day) {
            DayLook::Chosen
        } else {
            DayLook::Plain
        };
        (day.strftime(name).to_string().into(), look)
    });
    let blank = first.weekday().to_sunday_zero_offset();
    let blank = usize::try_from(blank).unwrap_or(0);
    let turn = |months: i64| {
        cx.listener(move |page: &mut Page, _: &_, _, cx| {
            let picked = of(page);
            if let Ok(month) = picked.month.checked_add(months.months()) {
                picked.month = month;
            }
            cx.notify();
        })
    };
    let page = cx.weak_entity();
    let month = month(
        first.strftime(title).to_string(),
        week,
        blank,
        days.collect(),
        move |number, _, cx| {
            let day = i64::try_from(number - 1).ok();
            let day = day.and_then(|after| first.checked_add(after.days()).ok());
            // The page may be gone.
            page.update(cx, |page, cx| {
                if let Some(day) = day {
                    of(page).pick(day);
                }
                cx.notify();
            })
            .ok();
        },
    );
    let month = month.on_back(turn(-1));
    if first < today.first_of_month() {
        month.on_next(turn(1))
    } else {
        month
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn dates_reach_further_back_one_by_one() {
        let picked = Picked::new();
        let since = Dates::ALL.map(|dates| dates.between(&picked).0);
        assert!(since[0] > since[1] && since[1] > since[2] && since[2].is_some());
        assert_eq!(&since[3..], [None, None]);
    }

    #[test]
    fn two_presses_are_the_first_and_the_last_day() {
        let day = |day| Date::constant(2026, 3, day);
        let mut picked = Picked::new();
        let ui = Ui::default();
        picked.pick(day(9));
        assert_eq!(picked.say(&ui), "Mar 9, 2026");
        let (from, until) = picked.between();
        let long = until.unwrap().duration_since(from.unwrap()).unwrap();
        // Unless the clocks change that day.
        assert!(long >= Duration::from_secs(23 * 60 * 60));
        picked.pick(day(4));
        assert_eq!(picked.say(&ui), "Mar 4, 2026 to Mar 9, 2026");
        assert!(picked.has(day(4)) && picked.has(day(9)) && !picked.has(day(10)));
        assert_eq!(picked.between().0, begins(day(4)));
        assert_eq!(picked.between().1, begins(day(10)));
        // The next press starts over.
        picked.pick(day(12));
        assert_eq!((picked.from, picked.to), (Some(day(12)), None));
    }
}
