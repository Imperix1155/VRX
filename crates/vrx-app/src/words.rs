//! Words that several pages use, and how numbers and times are written. Words
//! of one page are at the top of that page's file.
//!
//! They come from VRX 1's own translations.

use std::time::{Duration, SystemTime};

use jiff::{ToSpan, Unit, ZonedDateTime, civil::Date};
use vrx_core::{Friend, InboxItem, Place, Platform, Whereabouts};
use vrx_ui::{
    Ui,
    labels::{Language, Words, fill, words},
};

use crate::{
    data::Key,
    settings::Quiet,
    start::IS_RELEASED,
    store::{PageId, Store},
};

pub const JOIN: Words = words("Join", "参加");
pub const JOINING: Words = words("Joining…", "参加中…");
pub const SIGN_OUT: Words = words("Sign out", "サインアウト");
pub const ACCEPT: Words = words("Accept", "承認");
pub const DECLINE: Words = words("Decline", "拒否");
pub const SENDING: Words = words("Sending…", "送信中…");
pub const REQUEST_SENT: Words = words("Friend request sent.", "フレンドリクエストを送りました。");
pub const NOW_FRIENDS: Words = words("{} is now your friend", "{}さんとフレンドになりました");
/// A change went out, and `{}` is the platform that did not say whether it happened.
pub const UNSURE: Words = words(
    "{} didn’t confirm this, so it may have worked. Check before you try again.",
    "{} から確認がなく、反映された可能性があります。確認してからもう一度お試しください。",
);
pub const PRONOUNS: Words = words("Pronouns", "代名詞");
pub const CREATOR: Words = words("Creator", "作者");
pub const BACK: Words = words("Back", "戻る");
pub const CANCEL: Words = words("Cancel", "キャンセル");
pub const REFRESH: Words = words("Refresh", "更新");
pub const REFRESHING: Words = words("Refreshing…", "更新中…");
pub const LOADING: Words = words("Loading…", "読み込み中…");
pub const TRY_AGAIN: Words = words("Try again", "再試行");
/// VRX does not ask for this again yet.
pub const UP_TO_DATE: Words = words(
    "This is from a moment ago. Try again soon.",
    "最新の情報です。少ししてからもう一度お試しください。",
);
/// The same when there is nothing from a moment ago, because it did not work.
pub const JUST_TRIED: Words = words(
    "VRX already tried. Try again in a little while.",
    "先ほど試しました。少ししてからもう一度お試しください。",
);
/// Of another app whose file VRX wants to read. One that was cut off leaves behind what an
/// open one has.
pub const APP_IS_OPEN: Words = words(
    "{} is open or didn’t close properly. Close it and try again. If it is closed already, open \
     it once and close it.",
    "{}が開いているか、正しく終了していません。閉じてからもう一度お試しください。すでに閉じている\
     場合は、一度開いてから閉じてください。",
);
pub const CLEAR: Words = words("Clear", "クリア");
pub const VIEW_ROOMS: Words = words("View rooms", "ルームを見る");
pub const PEOPLE_COUNT: Words = words("People: {}", "人数: {}");
pub const COUNT_UNKNOWN: Words = words("Count unknown", "人数不明");
pub const DESCRIPTION: Words = words("Description", "説明");
pub const DETAILS: Words = words("Details", "詳細");
pub const OWNER_ROLE: Words = words("Owner", "オーナー");
pub const MEMBER_ROLE: Words = words("Member", "メンバー");
/// Goes between the things of a list.
pub const COMMA: Words = words(", ", "、");
pub const QUIET: Words = words("Do not disturb", "取り込み中");
pub const WEARING_NOW: Words = words("Wearing now", "着用中");
pub const NOTHING_HOT: Words = words(
    "No hot instances right now",
    "いまホットインスタンスはありません",
);
pub const NO_WORLDS: Words = words(
    "No worlds to show right now.",
    "いま表示できるワールドはありません。",
);
pub const PRIVATE: Words = words("Private", "プライベート");
pub const UNKNOWN_WORLD: Words = words("Unknown World", "不明なワールド");
pub const FRIENDS_ONLINE: Words = words("friends", "人のフレンド");
pub const FRIEND_ONLINE: Words = words("friend", "人のフレンド");
pub const LIVE: Words = words("Live", "接続中");
pub const CONNECTING: Words = words("Connecting", "接続を確立中");
pub const DOWN: Words = words("Down", "切断");
pub const SIGNED_OUT: Words = words("Signed out", "サインアウト");
pub const NEEDS_CODE: Words = words("Needs code", "コードが必要");
pub const VR: Words = words("VR", "VR");
pub const DESKTOP: Words = words("Desktop", "デスクトップ");
pub const ABOUT: Words = if IS_RELEASED {
    words("About VRX", "VRXについて")
} else {
    words("About this preview", "このプレビューについて")
};
/// What VRX is, or that this one is not it.
pub const ABOUT_THIS: Words = if IS_RELEASED {
    words(
        "See who is online and where, and join them. VRX asks each platform for as little as it \
         can.",
        "誰がオンラインで、どこにいるのかを確認して、参加できます。VRXは、各プラットフォームへの\
         リクエストをできるだけ少なくしています。",
    )
} else {
    words(
        "A test build, to try what comes next. It does not update itself.",
        "次のバージョンを試すためのテスト版です。自動ではアップデートされません。",
    )
};
/// Where it keeps what the user chose.
pub const ABOUT_SETTINGS: Words = if IS_RELEASED {
    words(
        "VRX 2 is built anew and starts afresh. What VRX 1 saved stays on this computer as it was.",
        "VRX 2は一から作り直したため、新しい状態で始まります。VRX 1で保存した内容は、この\
         コンピューターにそのまま残っています。",
    )
} else {
    words(
        "Its settings are its own. The VRX you use every day is not touched.",
        "設定はこのプレビュー専用です。普段お使いのVRXには影響しません。",
    )
};
pub const UNOFFICIAL: Words = words(
    "VRX is an unofficial app, not affiliated with any platform’s team.",
    "VRXは非公式アプリで、どのプラットフォームのチームとも関係ありません。",
);
/// Said for each platform. ChilloutVR's terms ask for exactly these words.
const NOT_BY: Words = words(
    "This application is not created by or affiliated with {} or the {} team in any way.",
    "本アプリは{}および{}チームが作成したものではなく、一切関係ありません。",
);
/// How long do not disturb can last, and that many hours.
pub const QUIET_LENGTHS: [(Words, Option<u64>); 3] = [
    (words("1 hour", "1時間"), Some(1)),
    (words("3 hours", "3時間"), Some(3)),
    (words("Until off", "解除まで"), None),
];
const UNTIL_OFF: Words = words("On until you turn it off.", "自分で解除するまでオンです。");
const ALMOST_OVER: Words = words("Less than a minute left.", "まもなく終わります。");
/// A name, then where they are.
const IS_IN: Words = words("{} is in {}", "{}さんが{}にいます");
const SOMEONE: Words = words("Someone", "誰か");
const PERSON: Words = words("{} person", "{}人");
const PEOPLE: Words = words("{} people", "{}人");
const MEMBER: Words = words("{} member", "メンバー{}人");
const MEMBERS: Words = words("{} members", "メンバー{}人");

pub const fn page_name(page: PageId) -> Words {
    match page {
        PageId::Dashboard => words("Dashboard", "ダッシュボード"),
        PageId::Friends => words("Friends", "フレンド"),
        PageId::Hot => words("Hot Instances", "ホットインスタンス"),
        PageId::Activity => words("Activity", "アクティビティ"),
        PageId::Inbox => words("Inbox", "受信箱"),
        PageId::Explore => words("Explore", "探索"),
        PageId::Search => words("Search", "検索"),
        PageId::Groups => words("Groups", "グループ"),
        PageId::Avatars => words("Avatars", "アバター"),
        PageId::Settings => words("Settings", "設定"),
    }
}

/// 48213 as "48,213".
pub fn number(value: u32) -> String {
    let digits = value.to_string();
    let mut grouped = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(digit);
    }
    grouped
}

fn counted(ui: &Ui, count: u32, one: Words, more: Words) -> String {
    let words = if count == 1 { one } else { more };
    fill(ui.say(words), number(count))
}

/// "47 people"
pub fn people(ui: &Ui, count: u32) -> String {
    counted(ui, count, PERSON, PEOPLE)
}

/// "12 / 40": how many people are in a room, and how many fit in where VRX knows that.
pub fn out_of(count: u32, capacity: Option<u32>) -> String {
    match capacity {
        Some(capacity) => format!("{} / {}", number(count), number(capacity)),
        None => number(count),
    }
}

/// "12 / 40 people"
pub fn people_out_of(ui: &Ui, count: u32, capacity: Option<u32>) -> String {
    match capacity {
        Some(_) => fill(ui.say(PEOPLE), out_of(count, capacity)),
        None => people(ui, count),
    }
}

/// "1,284 members"
pub fn members(ui: &Ui, count: u32) -> String {
    counted(ui, count, MEMBER, MEMBERS)
}

/// "Mica is in Aurora Transit Lounge"
pub fn is_in(ui: &Ui, name: &str, world: &str) -> String {
    let (before, after) = ui.say(IS_IN).split_once("{}").unwrap_or_default();
    format!("{before}{name}{}", fill(after, world))
}

/// How long do not disturb goes on: "43 minutes left."
pub fn quiet_for(ui: &Ui, quiet: Quiet) -> String {
    let Some(until) = quiet.until else {
        return ui.say(UNTIL_OFF).to_owned();
    };
    let left = until.duration_since(SystemTime::now()).unwrap_or_default();
    let minutes = left.as_secs().div_ceil(60);
    let (hours, rest) = (minutes / 60, minutes % 60);
    match ui.language {
        _ if left.as_secs() < 60 => ui.say(ALMOST_OVER).to_owned(),
        Language::English if minutes == 1 => "1 minute left.".to_owned(),
        Language::English if hours == 0 => format!("{minutes} minutes left."),
        Language::Japanese if hours == 0 => format!("残り{minutes}分。"),
        Language::English => {
            let word = if hours == 1 { "hour" } else { "hours" };
            if rest == 0 {
                format!("{hours} {word} left.")
            } else {
                format!("{hours} {word} {rest} min left.")
            }
        }
        Language::Japanese if rest == 0 => format!("残り{hours}時間。"),
        Language::Japanese => format!("残り{hours}時間{rest}分。"),
    }
}

/// A few names as one says them: "A, B and C".
pub fn listed(ui: &Ui, names: &[&str]) -> String {
    let (between, last) = (ui.say(COMMA), ui.say(words(" and ", "と")));
    match names {
        [first @ .., one, other] => {
            let first: String = first
                .iter()
                .map(|name| format!("{name}{between}"))
                .collect();
            format!("{first}{one}{last}{other}")
        }
        names => names.concat(),
    }
}

/// Whose app VRX is not.
pub fn not_by(platform: Platform, ui: &Ui) -> String {
    not_by_in(ui.language, platform)
}

/// The words that the terms ask for are English, also where VRX speaks another language.
pub fn not_by_in(language: Language, platform: Platform) -> String {
    let words = NOT_BY.in_language(language);
    words.replace("{}", platform.info().name)
}

/// Who sent something. A platform may say only their id, and then VRX has the
/// name if they are a friend.
pub fn sender<'a>(ui: &Ui, store: &'a Store, item: &'a InboxItem) -> &'a str {
    let key = Key::new(item.platform, &item.from_id);
    let name = if !item.from.trim().is_empty() && item.from != item.from_id {
        &item.from
    } else {
        let friend = store.data.friend(&key);
        friend.map_or(ui.say(SOMEONE), |friend| &friend.name)
    };
    store.data.name_of(&key, name)
}

/// The world's name, or what VRX says without one.
pub fn world<'a>(ui: &Ui, place: &'a Place) -> &'a str {
    if place.world.is_empty() {
        ui.say(UNKNOWN_WORLD)
    } else {
        &place.world
    }
}

/// Where a room runs. A region VRX has no words for shows as it was sent.
pub fn region<'a>(ui: &Ui, code: &'a str) -> &'a str {
    ui.say(match code.to_lowercase().as_str() {
        "us" => words("US", "米国"),
        "usw" => words("US West", "米国西部"),
        "use" => words("US East", "米国東部"),
        "eu" => words("Europe", "ヨーロッパ"),
        "jp" => words("Japan", "日本"),
        _ => return code,
    })
}

/// The world a friend is in, when they let it show. Empty otherwise.
pub fn whereabouts<'a>(ui: &Ui, friend: &'a Friend) -> &'a str {
    match friend.whereabouts() {
        Whereabouts::At(place) => world(ui, place),
        Whereabouts::Private | Whereabouts::Nowhere => "",
    }
}

/// When the day began, this many days ago, on this computer's clock. Days are not
/// all 24 hours long.
pub fn midnight(days_ago: i64) -> Option<SystemTime> {
    let day = ZonedDateTime::now().checked_sub(days_ago.days()).ok()?;
    day.start_of_day().ok()?.try_into().ok()
}

/// When it was: "5:14 AM" today, "Dec 23, 5:14 AM" this year, and with the year before that.
pub fn clock(ui: &Ui, at: SystemTime) -> String {
    clock_seen_from(ui, at, &ZonedDateTime::now())
}

/// The same at the end of a row. With the year that is too long for one line, so the day
/// is above the time.
pub fn clock_in_row(ui: &Ui, at: SystemTime) -> String {
    clock_in_row_seen_from(ui, at, &ZonedDateTime::now())
}

pub(crate) fn clock_in_row_seen_from(ui: &Ui, at: SystemTime, now: &ZonedDateTime) -> String {
    match ZonedDateTime::try_from(at) {
        Ok(then) if then.year() != now.year() => {
            let time = clock_seen_from(ui, at, &then);
            format!("{}\n{time}", day(ui, then.date()))
        }
        _ => clock_seen_from(ui, at, now),
    }
}

/// [`clock`] without whatever of the date is the one of `now`.
fn clock_seen_from(ui: &Ui, at: SystemTime, now: &ZonedDateTime) -> String {
    // A time too far away to be a date is left out.
    let Ok(at) = ZonedDateTime::try_from(at) else {
        return String::new();
    };
    let pattern = match (ui.language, at.date() == now.date()) {
        (Language::English, true) => "%-I:%M %p",
        (Language::Japanese, true) => "%-H:%M",
        (Language::English, false) if at.year() == now.year() => "%b %-d, %-I:%M %p",
        (Language::Japanese, false) if at.year() == now.year() => "%-m月%-d日 %-H:%M",
        (Language::English, false) => "%b %-d, %Y, %-I:%M %p",
        (Language::Japanese, false) => "%Y年%-m月%-d日 %-H:%M",
    };
    at.strftime(pattern).to_string()
}

/// From when to when: "Dec 23, 9:05 PM to 9:40 PM".
pub fn from_to(ui: &Ui, from: SystemTime, to: SystemTime) -> String {
    let is_same_day =
        |from: &ZonedDateTime| ZonedDateTime::try_from(to).is_ok_and(|to| to.date() == from.date());
    let day = ZonedDateTime::try_from(from).ok().filter(is_same_day);
    let day = day.unwrap_or_else(ZonedDateTime::now);
    between(ui, &clock(ui, from), &clock_seen_from(ui, to, &day))
}

/// "9:05 PM to still here"
pub fn between(ui: &Ui, from: &str, to: &str) -> String {
    match ui.language {
        Language::English => format!("{from} to {to}"),
        Language::Japanese => format!("{from}〜{to}"),
    }
}

/// "Dec 23, 2026, 5:14 AM"
pub fn day_and_time(ui: &Ui, at: SystemTime) -> String {
    let pattern = match ui.language {
        Language::English => "%b %-d, %Y, %-I:%M %p",
        Language::Japanese => "%Y年%-m月%-d日 %-H:%M",
    };
    ZonedDateTime::try_from(at)
        .map_or_else(|_| String::new(), |at| at.strftime(pattern).to_string())
}

/// How large a file is: "1.4 MB".
pub fn size(bytes: u64) -> String {
    const STEP: u64 = 1024;
    let tenths = |unit: u64| {
        let tenths = bytes.saturating_mul(10) / unit;
        format!("{}.{}", tenths / 10, tenths % 10)
    };
    if bytes < STEP * STEP {
        format!("{} KB", bytes.div_ceil(STEP))
    } else if bytes < STEP * STEP * STEP {
        format!("{} MB", tenths(STEP * STEP))
    } else {
        format!("{} GB", tenths(STEP * STEP * STEP))
    }
}

/// "Dec 23, 2026"
pub fn day(ui: &Ui, day: Date) -> String {
    let pattern = match ui.language {
        Language::English => "%b %-d, %Y",
        Language::Japanese => "%Y年%-m月%-d日",
    };
    day.strftime(pattern).to_string()
}

/// The day when something happened, on this computer's clock.
pub fn day_of(ui: &Ui, at: SystemTime) -> String {
    ZonedDateTime::try_from(at).map_or_else(|_| String::new(), |at| day(ui, at.date()))
}

/// How long something is true, in its largest part: "2 years". `None` for less than
/// a day.
pub fn age(ui: &Ui, since: SystemTime) -> Option<String> {
    let since = ZonedDateTime::try_from(since).ok()?.date();
    let age = since
        .until((Unit::Year, ZonedDateTime::now().date()))
        .ok()?;
    let parts = [
        (i64::from(age.get_years()), "year", "年"),
        (i64::from(age.get_months()), "month", "か月"),
        (i64::from(age.get_days()), "day", "日"),
    ];
    let (count, english, japanese) = parts.into_iter().find(|(count, ..)| *count > 0)?;
    Some(match ui.language {
        Language::English if count == 1 => format!("1 {english}"),
        Language::English => format!("{count} {english}s"),
        Language::Japanese => format!("{count}{japanese}"),
    })
}

/// "2 h 5 min"
pub fn duration(ui: &Ui, long: Duration) -> String {
    let minutes = long.as_secs() / 60;
    let (hours, minutes) = (minutes / 60, minutes % 60);
    match (hours, minutes) {
        (0, 0) => ui.say(words("Under a minute", "1分未満")).to_owned(),
        (0, _) => fill(ui.say(words("{} min", "{}分")), minutes),
        (_, _) => {
            let hours = fill(ui.say(words("{} h", "{}時間")), hours);
            let minutes = fill(ui.say(words(" {} min", "{}分")), minutes);
            format!("{hours}{minutes}")
        }
    }
}

/// How long ago something was: "4 minutes ago".
pub fn ago(ui: &Ui, at: SystemTime) -> String {
    let seconds = SystemTime::now()
        .duration_since(at)
        .map_or(0, |passed| passed.as_secs());
    let (count, english, japanese) = match seconds {
        0..60 => {
            return ui.say(words("Just now", "たった今")).to_owned();
        }
        60..3_600 => (seconds / 60, "minute", "分"),
        3_600..86_400 => (seconds / 3_600, "hour", "時間"),
        _ => (seconds / 86_400, "day", "日"),
    };
    match ui.language {
        Language::English if count == 1 => format!("1 {english} ago"),
        Language::English => format!("{count} {english}s ago"),
        Language::Japanese => format!("{count}{japanese}前"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_has_a_size() {
        let sizes = [
            (1, "1 KB"),
            (40 * 1024, "40 KB"),
            (1_536 * 1024, "1.5 MB"),
            (5 << 30, "5.0 GB"),
        ];
        for (bytes, written) in sizes {
            assert_eq!(size(bytes), written);
        }
    }

    #[test]
    fn numbers_get_commas() {
        for (value, written) in [(0, "0"), (999, "999"), (1_876, "1,876"), (56_210, "56,210")] {
            assert_eq!(number(value), written);
        }
        assert_eq!(number(1_234_567), "1,234,567");
    }

    /// ChilloutVR's terms ask for this sentence, word for word, in the app and wherever
    /// people get it.
    #[test]
    fn says_whose_app_it_is_not() {
        let sentence = "This application is not created by or affiliated with ChilloutVR or the \
                        ChilloutVR team in any way.";
        let mut said = Platform::ALL
            .iter()
            .map(|one| not_by_in(Language::English, *one));
        assert!(said.any(|words| words == sentence));
        let readme = include_str!("../../../README.md").split_whitespace();
        assert!(readme.collect::<Vec<_>>().join(" ").contains(sentence));
    }

    #[test]
    fn says_how_long_ago_and_who_is_where() {
        let mut ui = Ui::default();
        let before = |seconds| SystemTime::now() - Duration::from_secs(seconds);
        assert_eq!(ago(&ui, before(5)), "Just now");
        assert_eq!(ago(&ui, before(61)), "1 minute ago");
        assert_eq!(ago(&ui, before(7_300)), "2 hours ago");
        assert_eq!(is_in(&ui, "Mica", "Harbor"), "Mica is in Harbor");
        assert_eq!(people(&ui, 1), "1 person");
        ui.language = Language::Japanese;
        assert_eq!(ago(&ui, before(200_000)), "2日前");
        assert_eq!(is_in(&ui, "Mica", "Harbor"), "MicaさんがHarborにいます");
    }

    #[test]
    fn says_how_long_do_not_disturb_goes_on() {
        let mut ui = Ui::default();
        let quiet = |seconds| Quiet {
            until: Some(SystemTime::now() + Duration::from_secs(seconds)),
            hours: Some(3),
        };
        assert_eq!(
            quiet_for(&ui, Quiet::lasting(None)),
            "On until you turn it off."
        );
        assert_eq!(quiet_for(&ui, Quiet::lasting(Some(3))), "3 hours left.");
        for (seconds, words) in [
            (0, "Less than a minute left."),
            (30, "Less than a minute left."),
            (2 * 60, "2 minutes left."),
            (60 * 60, "1 hour left."),
            (90 * 60, "1 hour 30 min left."),
        ] {
            assert_eq!(quiet_for(&ui, quiet(seconds)), words);
        }
        let a_minute = Quiet {
            until: Some(SystemTime::now() + Duration::from_secs(121) / 2),
            hours: Some(3),
        };
        assert_eq!(quiet_for(&ui, a_minute), "1 minute left.");
        ui.language = Language::Japanese;
        assert_eq!(quiet_for(&ui, quiet(150 * 60)), "残り2時間30分。");
    }

    #[test]
    fn says_how_long_something_was() {
        let mut ui = Ui::default();
        let long = |ui: &Ui, minutes: u64| duration(ui, Duration::from_secs(minutes * 60 + 59));
        assert_eq!(long(&ui, 0), "Under a minute");
        assert_eq!(long(&ui, 5), "5 min");
        assert_eq!(long(&ui, 125), "2 h 5 min");
        let days = |days| midnight(days).unwrap();
        assert_eq!(age(&ui, days(0)), None);
        assert_eq!(age(&ui, days(1)).as_deref(), Some("1 day"));
        assert_eq!(age(&ui, days(40)).as_deref(), Some("1 month"));
        assert_eq!(age(&ui, days(800)).as_deref(), Some("2 years"));
        ui.language = Language::Japanese;
        assert_eq!(long(&ui, 125), "2時間5分");
        assert_eq!(age(&ui, days(800)).as_deref(), Some("2年"));
    }

    #[test]
    fn a_time_says_its_day_when_that_is_another_one() {
        let mut ui = Ui::default();
        let zoned = |year, month, day, hour| {
            let at = jiff::civil::date(year, month, day).at(hour, 5, 0, 0);
            at.to_zoned_datetime(jiff::tz::TimeZone::system()).unwrap()
        };
        let now = zoned(2026, 3, 9, 23);
        let at = |at: &ZonedDateTime| SystemTime::try_from(at).unwrap();
        let clock = |ui: &Ui, then: ZonedDateTime| clock_seen_from(ui, at(&then), &now);
        assert_eq!(clock(&ui, zoned(2026, 3, 9, 1)), "1:05 AM");
        assert_eq!(clock(&ui, zoned(2026, 3, 8, 21)), "Mar 8, 9:05 PM");
        assert_eq!(clock(&ui, zoned(2025, 3, 9, 12)), "Mar 9, 2025, 12:05 PM");
        let in_row = |ui: &Ui, then: ZonedDateTime| clock_in_row_seen_from(ui, at(&then), &now);
        assert_eq!(in_row(&ui, zoned(2026, 3, 9, 1)), "1:05 AM");
        assert_eq!(in_row(&ui, zoned(2026, 3, 8, 21)), "Mar 8, 9:05 PM");
        assert_eq!(in_row(&ui, zoned(2025, 3, 9, 12)), "Mar 9, 2025\n12:05 PM");
        let evening = zoned(2020, 3, 8, 21);
        let stay = |to: ZonedDateTime| from_to(&ui, at(&evening), at(&to));
        let written = "Mar 8, 2020, 9:05 PM to 11:05 PM";
        assert_eq!(stay(zoned(2020, 3, 8, 23)), written);
        let written = "Mar 8, 2020, 9:05 PM to Mar 9, 2020, 1:05 AM";
        assert_eq!(stay(zoned(2020, 3, 9, 1)), written);
        ui.language = Language::Japanese;
        assert_eq!(clock(&ui, zoned(2026, 3, 9, 1)), "1:05");
        assert_eq!(clock(&ui, zoned(2026, 3, 8, 21)), "3月8日 21:05");
        assert_eq!(in_row(&ui, evening.clone()), "2020年3月8日\n21:05");
        assert_eq!(clock(&ui, evening), "2020年3月8日 21:05");
    }

    #[test]
    fn a_day_begins_at_midnight() {
        let today = midnight(0).unwrap();
        let day = |at: SystemTime| ZonedDateTime::try_from(at).unwrap().date();
        let is_today = |at| day(at) == ZonedDateTime::now().date();
        assert!(is_today(today) && today <= SystemTime::now());
        assert!(!is_today(today - Duration::from_secs(1)));
        for days in [6, 29] {
            let then = ZonedDateTime::try_from(midnight(days).unwrap()).unwrap();
            let expected = ZonedDateTime::now().date().checked_sub(days.days());
            assert_eq!(then.date(), expected.unwrap());
        }
    }
}
