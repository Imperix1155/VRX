//! Reads the lines of VRChat's own log file that say where the user is and who
//! else is there. VRChat tells no app over the network, so VRCX reads the same file.
//! VRX never writes to it, and keeps nothing else of it.

use std::time::SystemTime;

use jiff::{
    civil::DateTime,
    tz::{AmbiguousOffset, TimeZone},
};

use super::{
    account::is_user_id,
    fields::{NAME, line_of},
    location::is_world_id,
    wire::{log, tag},
};
use crate::adapter::{GameLog, LogLine, Logged};

pub(super) const LOG: GameLog = GameLog {
    folders: if cfg!(target_os = "windows") {
        log::ON_WINDOWS
    } else if cfg!(target_os = "linux") {
        log::ON_LINUX
    } else {
        &[]
    },
    is_file,
    read,
};

fn is_file(name: &str) -> bool {
    let name = name.strip_prefix(log::FILE_PREFIX);
    let time = name.and_then(|name| name.strip_suffix(log::FILE_SUFFIX));
    let is_plain = |byte: u8| byte.is_ascii_digit() || b"_-".contains(&byte);
    time.is_some_and(|time| !time.is_empty() && time.bytes().all(is_plain))
}

/// `None` for a line without a time.
fn read(line: &str, zone: &TimeZone) -> Option<LogLine> {
    let line = line.trim_end();
    // Before the message is the time, always as long.
    let (before, message) = line.split_at_checked(log::MESSAGE_AT)?;
    let (at, or_later) = time(before.get(..log::TIME_LENGTH)?, zone)?;
    let what = match message.strip_prefix(log::BEHAVIOUR) {
        Some(message) => told(message),
        None if message.starts_with(log::QUIT) => Some(Logged::Closed),
        None => signed_in(message),
    };
    Some(LogLine { at, or_later, what })
}

/// Without this line, nobody knows whose rooms are in the file.
fn signed_in(message: &str) -> Option<Logged> {
    let checked = || {
        let (before, person) = message.split_once(log::CHECKED)?;
        before.starts_with(log::AUTHENTICATION).then_some(person)
    };
    let person = message.strip_prefix(log::SIGNED_IN).or_else(checked)?;
    Some(Logged::User(somebody(person)?.1))
}

fn told(message: &str) -> Option<Logged> {
    if let Some(person) = message.strip_prefix(log::JOINED) {
        let (name, id) = somebody(person)?;
        let name = line_of(name, NAME)?;
        return Some(Logged::Came { id, name });
    }
    if let Some(person) = message.strip_prefix(log::LEFT) {
        return Some(Logged::Went(somebody(person)?.1));
    }
    if let Some(world) = message.strip_prefix(log::WORLD) {
        return Some(Logged::World(line_of(world, NAME)?));
    }
    if let Some(room) = message.strip_prefix(log::ROOM) {
        return Some(Logged::Entered(room_of(room)?));
    }
    if message == log::LEFT_ROOM {
        return Some(Logged::Left);
    }
    signed_in(message)
}

/// `Name (usr_…)`. A name can have brackets too, so the last ones count.
fn somebody(text: &str) -> Option<(&str, String)> {
    let (name, id) = text.strip_suffix(')')?.rsplit_once(" (")?;
    is_user_id(id).then(|| (name, id.to_owned()))
}

/// The same room as VRCX and VRX 1 name it: without the code that only lets
/// people in once.
pub(super) fn room_of(text: &str) -> Option<String> {
    let mut parts = text.trim().split('~');
    let start = parts.next()?;
    let world = start.split(':').next()?;
    if !is_world_id(world) || text.len() > LONGEST_ROOM {
        return None;
    }
    let is_nonce = |part: &&str| {
        let rest = part.strip_prefix(tag::NONCE);
        rest.is_some_and(|rest| rest.starts_with('('))
    };
    let kept = parts.filter(|part| !is_nonce(part));
    let room: Vec<&str> = std::iter::once(start).chain(kept).collect();
    Some(room.join("~"))
}

const LONGEST_ROOM: usize = 1024;

/// VRChat writes down the time on this computer's clock. In the hour that comes twice
/// when the clocks are set back, that can be two moments.
fn time(text: &str, zone: &TimeZone) -> Option<(SystemTime, Option<SystemTime>)> {
    let at = DateTime::strptime(log::TIME, text).ok()?;
    let at = zone.to_ambiguous_zoned_datetime(at);
    let is_twice = matches!(at.offset(), AmbiguousOffset::Fold { .. });
    let later = is_twice.then(|| at.clone().later().ok()?.try_into().ok());
    Some((at.compatible().ok()?.try_into().ok()?, later.flatten()))
}

#[cfg(test)]
mod tests {
    use jiff::Timestamp;

    use super::*;

    const MICA: &str = "usr_abcdef00-0000-4000-8000-000000000001";
    const WORLD: &str = "wrld_abcdef00-0000-4000-8000-00000000000a";

    /// The clock in a test does not depend on where it runs.
    fn zone() -> TimeZone {
        TimeZone::posix("EST5EDT,M3.2.0,M11.1.0").unwrap()
    }

    fn says(message: &str) -> Option<Logged> {
        let line = format!("2026.12.24 21:05:09 Debug      -  {message}\r");
        read(&line, &zone())?.what
    }

    #[test]
    fn it_reads_who_is_where() {
        let came = |name: &str| Logged::Came {
            id: MICA.into(),
            name: name.into(),
        };
        let room = format!("{WORLD}:123~private(usr_x)~region(eu)");
        let with_code = format!("{WORLD}:123~private(usr_x)~nonce(5f-3)~region(eu)");
        for (message, what) in [
            (
                format!("[Behaviour] OnPlayerJoined Mica ({MICA})"),
                came("Mica"),
            ),
            (
                format!("[Behaviour] OnPlayerJoined Mi (ca) ({MICA})"),
                came("Mi (ca)"),
            ),
            (
                format!("[Behaviour] OnPlayerLeft Mica ({MICA})"),
                Logged::Went(MICA.into()),
            ),
            (
                "[Behaviour] Entering Room: Harbor".to_owned(),
                Logged::World("Harbor".into()),
            ),
            (
                format!("[Behaviour] Joining {with_code}"),
                Logged::Entered(room),
            ),
            ("[Behaviour] OnLeftRoom".to_owned(), Logged::Left),
            (
                "VRCApplication: HandleApplicationQuit at 81.2".to_owned(),
                Logged::Closed,
            ),
        ] {
            assert_eq!(says(&message), Some(what), "{message}");
        }
    }

    /// VRChat has said it in three ways so far, each year another one.
    #[test]
    fn it_reads_who_signed_in() {
        for name in ["Mica", "Mi (ca)", "] post login checks for"] {
            for before in [
                "[Behaviour] User Authenticated:",
                "User Authenticated:",
                "[Authentication - ÎÎÍÏÎÏÌ] Preforming post login checks for",
                "[Authentication] Performing post login checks for",
            ] {
                let message = format!("{before} {name} ({MICA})");
                assert_eq!(says(&message), Some(Logged::User(MICA.into())), "{message}");
            }
        }
    }

    #[test]
    fn it_leaves_out_everything_else() {
        for message in [
            "",
            "[Behaviour] ",
            "[Behaviour] OnPlayerJoined",
            "[Behaviour] OnPlayerJoined Mica",
            "[Behaviour] OnPlayerJoined Mica (not an id!)",
            "[Behaviour] OnPlayerJoined  (usr_abcdef00-0000-4000-8000-000000000001)",
            "[Behaviour] Joining or Creating Room: Harbor",
            "[Behaviour] Joining wrld_:1",
            "[Behaviour] Entering Room: ",
            "[Behaviour] Authenticated via vrchat",
            "[Authentication] Beginning authentication. Provider: VRChat",
            "[Authentication - ÎÏ] Preforming post login checks for Mica",
            "[Video Playback] Attempting to resolve URL",
        ] {
            assert_eq!(says(message), None, "{message}");
        }
        for line in ["", "short", "ééééééééééééééééééééééééééééééééééééééééé"]
        {
            assert_eq!(read(line, &zone()), None, "{line}");
        }
        let line = "yesterday, at noon   Debug      -  [Behaviour] OnLeftRoom";
        assert_eq!(read(line, &zone()), None);
    }

    #[test]
    fn the_time_is_the_one_on_the_clock() {
        let line = "2026.12.24 21:05:09 Debug      -  [Behaviour] OnLeftRoom";
        let line = read(line, &zone()).unwrap();
        let at = Timestamp::try_from(line.at).unwrap();
        assert_eq!(at.to_string(), "2026-12-25T02:05:09Z");
    }

    #[test]
    fn an_hour_that_comes_twice_can_be_either() {
        // In November the clocks go from two back to one.
        let (at, later) = time("2026.11.01 01:30:00", &zone()).unwrap();
        let hour = std::time::Duration::from_secs(60 * 60);
        assert_eq!(later, Some(at + hour));
        assert_eq!(time("2026.11.01 02:30:00", &zone()).unwrap().1, None);
        // In March an hour is left out.
        assert!(time("2026.03.08 02:30:00", &zone()).is_some_and(|(_, later)| later.is_none()));
    }

    #[test]
    fn it_knows_the_files() {
        assert!(is_file("output_log_2026-12-24_20-58-01.txt"));
        for other in [
            "output_log_.txt",
            "output_log_a.txt",
            "Player.log",
            "notes.txt",
        ] {
            assert!(!is_file(other), "{other}");
        }
    }
}
