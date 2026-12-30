//! The folder that automatic backups go to: which one can be used, what is in it, and
//! which of that goes again.

use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use jiff::{Timestamp, civil::DateTime, tz::TimeZone};

use crate::{files, history::looks_whole};

const DAY: Duration = Duration::from_secs(24 * 60 * 60);
/// How long at least a copy stays that a restore made of what it replaced, unless there are
/// more than this.
pub const SAFETY_STAYS: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const SAFETIES_MOST: usize = 5;
/// After this long, a file that is not finished never will be.
const UNFINISHED_FOR: Duration = DAY;
/// The most names VRX looks at in a folder. In one with more, it could miss the newest
/// backup, so it neither makes nor deletes any there.
const NAMES_MOST: usize = 10_000;

const ENDS_WITH: &str = ".db";
/// Beside the settings of other apps for the same games, and of the VRX that is out
/// now. Those folders belong to them.
const APPS: [&str; 4] = ["VRCX", "CVRX", "VRX", "vrx"];
/// Where games keep what they save on Windows, from the user's own folder.
const GAMES_SAVE_IN: [&str; 2] = ["AppData", "LocalLow"];
/// Where Steam has its games, wherever its folder is.
const GAMES_ARE_IN: &str = "steamapps";

/// Why a copy was made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    /// It was time for one.
    Due,
    /// The same while VRX kept no history. It only has the notes, stars and linked friends.
    DueWithoutHistory,
    /// A restore was about to replace what is in it.
    Safety,
}

impl Why {
    const ALL: [Self; 3] = [Self::Due, Self::DueWithoutHistory, Self::Safety];

    const fn begins(self) -> &'static str {
        match self {
            Self::Due => "vrx-backup-",
            Self::DueWithoutHistory => "vrx-notes-",
            Self::Safety => "vrx-safety-",
        }
    }

    pub const fn has_history(self) -> bool {
        match self {
            Self::Due | Self::Safety => true,
            Self::DueWithoutHistory => false,
        }
    }
}

/// A backup in the folder. Everything about it is in its name.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Backup {
    pub file: PathBuf,
    pub why: Why,
    /// Which VRX made it. Two computers can share a folder, and each only counts and
    /// deletes its own.
    pub mark: u32,
    pub at: SystemTime,
    pub bytes: u64,
}

/// `vrx-backup-0a1b2c3d-20261226T021530Z.db`
fn name(why: Why, mark: u32, at: SystemTime) -> String {
    let at = Timestamp::try_from(at).unwrap_or_default();
    let at = at.strftime("%Y%m%dT%H%M%SZ");
    format!("{}{mark:08x}-{at}{ENDS_WITH}", why.begins())
}

/// Where the next copy goes. Its name is always the newest of its kind, also when two
/// are made within a second, or somebody set the clock back.
pub fn next(folder: &Path, why: Why, mark: u32, now: SystemTime) -> PathBuf {
    const TRIES: u32 = 60;
    const SECOND: Duration = Duration::from_secs(1);
    let copies = copies(folder).unwrap_or_default();
    let mut alike = copies.iter().filter(|it| it.mark == mark && it.why == why);
    let newest = alike.find(|copy| !is_misdated(copy, now));
    let from = newest.map_or(now, |newest| now.max(newest.at + SECOND));
    let named = |later| folder.join(name(why, mark, from + later * SECOND));
    let mut names = (0..TRIES).map(named);
    let is_free = |file: &PathBuf| fs::symlink_metadata(file).is_err();
    // Nothing is replaced when all of them are taken, so there is no copy then.
    names.find(is_free).unwrap_or_else(|| named(0))
}

/// What [`name`] says. `None` for every other name.
fn read_name(name: &str) -> Option<(Why, u32, SystemTime)> {
    let mut whys = Why::ALL.into_iter();
    let (why, rest) = whys.find_map(|why| Some((why, name.strip_prefix(why.begins())?)))?;
    let (mark, at) = rest.strip_suffix(ENDS_WITH)?.split_once('-')?;
    let mark = u32::from_str_radix(mark, 16).ok()?;
    let at = DateTime::strptime("%Y%m%dT%H%M%SZ", at).ok()?;
    let at = at.to_zoned_datetime(TimeZone::UTC).ok()?.timestamp();
    let at = SystemTime::try_from(at).ok()?;
    // There may be other ways to write the same.
    (self::name(why, mark, at) == name).then_some((why, mark, at))
}

/// Everything in a folder, or nothing when that is too much.
fn all_in(folder: &Path, most: usize) -> io::Result<Vec<fs::DirEntry>> {
    let all: Vec<_> = fs::read_dir(folder)?.take(most + 1).collect();
    if all.len() > most {
        return Err(io::ErrorKind::FileTooLarge.into());
    }
    all.into_iter().collect()
}

/// The backups in a folder, the newest first. One that is empty or cut off is none,
/// whatever its name says: it does not count, and it is not VRX's to delete.
fn copies(folder: &Path) -> io::Result<Vec<Backup>> {
    let mut copies = Vec::new();
    for entry in all_in(folder, NAMES_MOST)? {
        let name = entry.file_name();
        let Some((why, mark, at)) = name.to_str().and_then(read_name) else {
            continue;
        };
        // This does not follow links.
        let Ok(about) = entry.metadata() else {
            continue;
        };
        if about.is_file() && looks_whole(&entry.path()) {
            copies.push(Backup {
                file: entry.path(),
                why,
                mark,
                at,
                bytes: about.len(),
            });
        }
    }
    sort(&mut copies);
    Ok(copies)
}

/// The newest first.
fn sort(copies: &mut [Backup]) {
    let now = SystemTime::now();
    copies.sort_by_key(|copy| (is_misdated(copy, now), std::cmp::Reverse(copy.at)));
}

/// Copies that restores made in VRX's own folder. They go there while the folder that the
/// user chose cannot be used, and before there is one. Whatever mark they have, they were
/// made here.
pub fn set_aside(home: &Path) -> Vec<Backup> {
    let own = own(home);
    if !may_write(&own, Some(home), &off_limits()) {
        return Vec::new();
    }
    let mut copies = copies(&own).unwrap_or_default();
    copies.retain(|copy| copy.why == Why::Safety);
    copies
}

/// Every backup to pick from, the newest first: all in the folder, and those set aside.
pub fn to_pick(folder: &Path, home: &Path) -> io::Result<Vec<Backup>> {
    let mut all = copies(folder)?;
    let real = |folder: &Path| fs::canonicalize(folder).ok();
    if real(folder) != real(&own(home)) {
        all.extend(set_aside(home));
        sort(&mut all);
    }
    Ok(all)
}

/// Whether the clock was wrong when this was made, so that nobody knows how old it is.
fn is_misdated(copy: &Backup, now: SystemTime) -> bool {
    copy.at > now + DAY
}

/// Whether it is time for another one like that of this VRX.
pub fn is_due(copies: &[Backup], why: Why, mark: u32, every: Duration) -> bool {
    let now = SystemTime::now();
    let mut mine = copies
        .iter()
        .filter(|copy| copy.mark == mark && copy.why == why);
    mine.next().is_none_or(|newest| {
        let age = now.duration_since(newest.at).unwrap_or_default();
        is_misdated(newest, now) || age >= every
    })
}

/// Deletes the oldest copies of this VRX, so that this many stay, and as many without the
/// history: those never push out one that has it. One that a restore
/// made goes with them, but not within a week. That there is a newer one like it says
/// nothing: that restore may not have worked. [`clear_safeties`] is for one that did.
/// `recent` is as there.
pub fn thin_out(copies: &[Backup], recent: &[PathBuf], mark: u32, keep: usize, now: SystemTime) {
    let (mut backups, mut without_history) = (0, 0);
    for copy in copies.iter().filter(|copy| copy.mark == mark) {
        let goes = match copy.why {
            Why::Due => {
                backups += 1;
                backups > keep
            }
            Why::DueWithoutHistory => {
                without_history += 1;
                without_history > keep
            }
            Why::Safety => backups >= keep && is_old(copy, recent, now),
        };
        if goes {
            delete(copy);
        }
    }
}

/// Deletes old copies that restores with this VRX made, wherever they are, now that there is
/// a new one. Whoever tries one backup after another can still go back to what they had
/// before the first. `recent` are the ones that VRX saw being made within [`SAFETY_STAYS`],
/// and the last of them is the new one.
pub fn clear_safeties(recent: &[PathBuf], home: &Path, mark: u32, now: SystemTime) {
    let safety = recent.last();
    let copies = safety.and_then(|safety| to_pick(safety.parent()?, home).ok());
    let copies = copies.unwrap_or_default();
    // Without it, the others are the only ones.
    let Some(kept) = copies.iter().find(|copy| Some(&copy.file) == safety) else {
        return;
    };
    let is_like_it = |copy: &&Backup| copy.why == kept.why && copy.mark == mark;
    for (index, copy) in copies.iter().filter(is_like_it).enumerate() {
        let goes = is_old(copy, recent, now) || index >= SAFETIES_MOST;
        if goes && copy.file != kept.file {
            delete(copy);
        }
    }
}

/// Whether a copy that a restore made has been there for long enough. Its name goes by this
/// computer's clock, which can leap in between. That says nothing about a recent one.
fn is_old(copy: &Backup, recent: &[PathBuf], now: SystemTime) -> bool {
    let age = now.duration_since(copy.at).unwrap_or_default();
    age >= SAFETY_STAYS && !recent.contains(&copy.file)
}

fn delete(copy: &Backup) {
    if is_still_there(copy) {
        fs::remove_file(&copy.file).ok();
    }
}

/// Whether a file is what it was when VRX looked, and not something else with its name.
fn is_still_there(copy: &Backup) -> bool {
    let about = fs::symlink_metadata(&copy.file);
    about.is_ok_and(|about| about.is_file() && about.len() == copy.bytes) && looks_whole(&copy.file)
}

/// Whether a file is empty, or begins like any file that VRX keeps its history in.
fn is_begun(file: &Path) -> bool {
    const BEGINS_WITH: &[u8] = b"SQLite format 3";
    let mut begins = Vec::new();
    let read = File::open(file).and_then(|file| {
        let most = BEGINS_WITH.len() as u64;
        file.take(most).read_to_end(&mut begins)
    });
    read.is_ok() && BEGINS_WITH.starts_with(&begins)
}

/// Deletes copies of this VRX that were never finished.
pub fn clear_unfinished(folder: &Path, mark: u32) -> io::Result<()> {
    let now = SystemTime::now();
    for entry in all_in(folder, NAMES_MOST)? {
        let name = entry.file_name();
        let begun = name.to_str().and_then(files::unfinished);
        let begun = begun.and_then(read_name);
        let is_old = |(_, whose, at): (Why, u32, SystemTime)| {
            let age = now.duration_since(at).unwrap_or_default();
            whose == mark && age >= UNFINISHED_FOR
        };
        // This does not follow links.
        let is_file = || entry.file_type().is_ok_and(|it| it.is_file());
        if begun.is_some_and(is_old) && is_file() && is_begun(&entry.path()) {
            fs::remove_file(entry.path()).ok();
        }
    }
    Ok(())
}

/// Folders on this computer that VRX never writes to.
pub fn off_limits() -> Vec<PathBuf> {
    let apps = [dirs::config_dir(), dirs::data_dir()];
    let apps = apps.into_iter().flatten();
    let apps = apps.flat_map(|folder| APPS.map(|app| folder.join(app)));
    let games = dirs::home_dir().map(|home| home.join(GAMES_SAVE_IN.iter().collect::<PathBuf>()));
    apps.chain(games).collect()
}

/// Whether VRX may write into this folder, which has to be there. `ours` is the folder
/// VRX keeps everything in, where only its own backups belong.
pub fn may_write(folder: &Path, ours: Option<&Path>, off_limits: &[PathBuf]) -> bool {
    // Where it really is, whatever links lead there.
    let real = |folder: &Path| fs::canonicalize(folder).ok();
    let Some(folder) = real(folder).filter(|folder| folder.is_dir()) else {
        return false;
    };
    let mut parts = folder.components();
    if parts.any(|part| part.as_os_str().eq_ignore_ascii_case(GAMES_ARE_IN)) {
        return false;
    }
    let is_in = |outer: &Path| real(outer).is_some_and(|outer| folder.starts_with(outer));
    let is_among_ours = ours.is_some_and(is_in) && !ours.is_some_and(|it| is_in(&own(it)));
    !is_among_ours && !off_limits.iter().any(|it| is_in(it))
}

/// VRX's own folder for backups, in the folder it keeps everything in.
pub fn own(home: &Path) -> PathBuf {
    home.join("backups")
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINE: u32 = 0x0a1b_2c3d;

    fn at(seconds_ago: u64) -> SystemTime {
        let now = Timestamp::now().as_second().unsigned_abs();
        SystemTime::UNIX_EPOCH + Duration::from_secs(now - seconds_ago)
    }

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("vrx-{name}-{}", std::process::id()));
        fs::remove_dir_all(&folder).ok();
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn a_name_says_everything() {
        let made = SystemTime::UNIX_EPOCH + Duration::from_secs(1_782_440_130);
        let name = name(Why::Due, MINE, made);
        assert_eq!(name, "vrx-backup-0a1b2c3d-20260626T021530Z.db");
        assert_eq!(read_name(&name), Some((Why::Due, MINE, made)));
        for other in [
            "vrx-backup-0a1b2c3d-20260626T021530Z.db.part",
            "vrx-backup-A1B2C3D-20260626T021530Z.db",
            "vrx-backup-0a1b2c3d-20261326T021530Z.db",
            "vrx-backup-20260626T021530Z.db",
            "vrx-backup-2026-06-26.db",
            "history.db",
        ] {
            assert_eq!(read_name(other), None, "{other}");
        }
    }

    /// The smallest file that is one of VRX's.
    fn one(folder: &Path) -> Vec<u8> {
        let file = folder.join("made.db");
        let made = rusqlite::Connection::open(&file).unwrap();
        let ours = "PRAGMA application_id = 0x56525868; CREATE TABLE a (b)";
        made.execute_batch(ours).unwrap();
        made.close().unwrap();
        let bytes = fs::read(&file).unwrap();
        fs::remove_file(file).unwrap();
        bytes
    }

    #[test]
    fn only_its_own_old_ones_go() {
        let folder = folder("copies");
        let day = DAY.as_secs();
        let whole = one(&folder);
        let put = |why, mark, ago| {
            let name = name(why, mark, at(ago));
            fs::write(folder.join(&name), &whole).unwrap();
            name
        };
        let newest = put(Why::Due, MINE, 100);
        let second = put(Why::Due, MINE, day);
        let third = put(Why::Due, MINE, 2 * day);
        let of_another = put(Why::Due, 7, 90 * day);
        let safety = put(Why::Safety, MINE, 3 * day);
        let older_safety = put(Why::Safety, MINE, 4 * day);
        let old_safety = put(Why::Safety, MINE, 8 * day);
        let part = |ago| {
            let part = format!("{}.0123456789abcdef.part", name(Why::Due, MINE, at(ago)));
            fs::write(folder.join(&part), "SQLite").unwrap();
            part
        };
        let (part, new_part, other_part) = (part(2 * day), part(5), part(3 * day));
        fs::write(folder.join(&other_part), "something else").unwrap();
        fs::write(folder.join("holiday.db"), "x").unwrap();
        // Another program left these here under names like VRX's.
        let [empty, half] = [(50, 0), (60, whole.len() / 2)].map(|(ago, length)| {
            let name = name(Why::Due, MINE, at(ago));
            fs::write(folder.join(&name), &whole[..length]).unwrap();
            name
        });
        let there = |name: &str| folder.join(name).exists();
        let [one, two] = [(); 2].map(|()| {
            let next = next(&folder, Why::Due, 5, SystemTime::now());
            fs::write(&next, "x").unwrap();
            next
        });
        assert_ne!(one, two);

        let found = copies(&folder).unwrap();
        assert_eq!(found.len(), 7);
        assert_eq!(found[0].file, folder.join(&newest));
        assert!(!is_due(&found, Why::Due, MINE, DAY));
        assert!(is_due(&found, Why::Due, MINE, Duration::from_secs(50)));
        assert!(is_due(&found, Why::Due, 9, DAY), "that is another VRX");
        // Something else took a name since VRX looked.
        let taken = folder.join(&third);
        fs::write(&taken, "x").unwrap();
        thin_out(&found, &[], MINE, 2, SystemTime::now());
        assert!(there(&third));
        fs::write(&taken, &whole).unwrap();
        thin_out(&found, &[], MINE, 2, SystemTime::now());
        clear_unfinished(&folder, MINE).unwrap();
        assert!(there(&newest) && there(&second) && there(&of_another));
        assert!(there("holiday.db") && there(&empty) && there(&half));
        assert!(there(&new_part), "somebody may be writing it");
        assert!(there(&other_part), "it only has the name");
        assert!(all_in(&folder, 3).is_err(), "nobody knows what is missing");
        assert!(!there(&third) && !there(&part));
        assert!(there(&safety) && there(&older_safety), "not within a week");
        assert!(!there(&old_safety));

        // The clock was ahead when the last restore made its copy, and there are two
        // restores within a second.
        let safeties = || {
            let copies = copies(&folder).unwrap().into_iter();
            let mine = copies.filter(|copy| copy.mark == MINE && copy.why == Why::Safety);
            mine.map(|copy| copy.file).collect::<Vec<_>>()
        };
        let early = SystemTime::now() + DAY / 2;
        fs::write(folder.join(self::name(Why::Safety, MINE, early)), &whole).unwrap();
        // The second one there was is older than a week by now.
        let older = folder.join(self::name(Why::Safety, MINE, at(8 * DAY.as_secs())));
        fs::write(&older, &whole).unwrap();
        let mut before = safeties();
        assert_eq!(before.pop(), Some(older.clone()));
        for _ in 0..5 {
            let made = self::next(&folder, Why::Safety, MINE, SystemTime::now());
            let made = [made];
            clear_safeties(&made, &folder.join("vrx"), MINE, SystemTime::now());
            assert!(before.iter().all(|one| one.exists()), "it is not there yet");
            fs::write(&made[0], &whole).unwrap();
            clear_safeties(&made, &folder.join("vrx"), MINE, SystemTime::now());
            assert!(!older.exists());
            // Those of the last week stay, and of too many the oldest goes.
            before.insert(0, made[0].clone());
            before.truncate(5);
            assert_eq!(safeties(), before);
        }
        for safety in safeties() {
            fs::remove_file(safety).unwrap();
        }
        assert!(there(&newest) && there(&second) && there(&of_another));

        // One from the future says nothing about its age.
        let ahead = SystemTime::now() + 30 * DAY;
        fs::remove_file(folder.join(&newest)).unwrap();
        fs::write(folder.join(name(Why::Due, MINE, ahead)), &whole).unwrap();
        let found = copies(&folder).unwrap();
        assert_eq!(found[0].file, folder.join(&second));
        fs::remove_dir_all(folder).unwrap();
    }

    /// The computer's clock leaps while the user tries one backup after another. What they had
    /// before the first looks old then, and is not.
    #[test]
    fn a_clock_that_leaps_makes_no_copy_old() {
        let folder = folder("leap");
        let whole = one(&folder);
        let put = |why, days| {
            let file = folder.join(name(why, MINE, at(days * DAY.as_secs() + 100)));
            fs::write(&file, &whole).unwrap();
            file
        };
        let (first, of_another_time) = (put(Why::Safety, 8), put(Why::Safety, 9));
        let second = next(&folder, Why::Safety, MINE, SystemTime::now());
        fs::write(&second, &whole).unwrap();
        let recent = [first.clone(), second.clone()];
        let thin_out = |recent| {
            thin_out(
                &copies(&folder).unwrap(),
                recent,
                MINE,
                1,
                SystemTime::now(),
            )
        };
        clear_safeties(&recent, &folder.join("vrx"), MINE, SystemTime::now());
        assert!(first.exists() && second.exists() && !of_another_time.exists());
        // An automatic backup comes after that.
        let backup = put(Why::Due, 0);
        thin_out(&recent);
        assert!(first.exists() && second.exists());
        // A week later it goes, as any other.
        thin_out(&recent[1..]);
        assert!(!first.exists() && second.exists() && backup.exists());
        fs::remove_dir_all(folder).unwrap();
    }

    /// However many of them there are, the last that has the history stays.
    #[test]
    fn copies_without_the_history_are_counted_by_themselves() {
        let folder = folder("without-history");
        let whole = one(&folder);
        let day = DAY.as_secs();
        let put = |why, days| {
            let file = folder.join(name(why, MINE, at(days * day + 100)));
            fs::write(&file, &whole).unwrap();
            file
        };
        let with = put(Why::Due, 9);
        let without = [0, 1, 2].map(|days| put(Why::DueWithoutHistory, days));
        let found = copies(&folder).unwrap();
        assert!(is_due(&found, Why::Due, MINE, DAY));
        assert!(!is_due(&found, Why::DueWithoutHistory, MINE, DAY));
        thin_out(&found, &[], MINE, 2, SystemTime::now());
        assert!(with.exists());
        let there = without.map(|file| file.exists());
        assert_eq!(there, [true, true, false]);
        fs::remove_dir_all(folder).unwrap();
    }

    /// The folder that the user chose was away while something was restored, and is back.
    #[test]
    fn what_a_restore_put_in_the_own_folder_is_not_forgotten() {
        let all = folder("set-aside");
        let (chosen, home) = (all.join("chosen"), all.join("vrx"));
        let own = own(&home);
        for folder in [&chosen, &own] {
            fs::create_dir_all(folder).unwrap();
        }
        let whole = one(&all);
        let day = DAY.as_secs();
        let put = |folder: &Path, why, mark, days| {
            let file = folder.join(name(why, mark, at(days * day + 100)));
            fs::write(&file, &whole).unwrap();
            file
        };
        let newest = put(&chosen, Why::Due, MINE, 0);
        let in_time = put(&own, Why::Safety, MINE, 3);
        let too_old = put(&own, Why::Safety, MINE, 9);
        // This one is of no restore.
        put(&own, Why::Due, MINE, 1);
        // VRX had to begin anew since then, with another mark.
        let earlier = put(&own, Why::Safety, 7, 10);
        let found = |folder: &Path| {
            let found = to_pick(folder, &home).unwrap().into_iter();
            found.map(|copy| copy.file).collect::<Vec<_>>()
        };
        assert_eq!(
            found(&chosen),
            [&newest, &in_time, &too_old, &earlier].map(Clone::clone)
        );
        assert_eq!(found(&own).len(), 4, "everything is there once");
        assert_eq!(set_aside(&home).len(), 3);

        thin_out(
            &to_pick(&chosen, &home).unwrap(),
            &[],
            MINE,
            2,
            SystemTime::now(),
        );
        assert!(too_old.exists(), "there are not enough others yet");
        thin_out(
            &to_pick(&chosen, &home).unwrap(),
            &[],
            MINE,
            1,
            SystemTime::now(),
        );
        assert!(!too_old.exists() && in_time.exists() && earlier.exists());

        // The next restore looks there, too.
        let too_old = put(&own, Why::Safety, MINE, 9);
        let safety = put(&chosen, Why::Safety, MINE, 0);
        clear_safeties(
            std::slice::from_ref(&safety),
            &home,
            MINE,
            SystemTime::now(),
        );
        assert!(!too_old.exists() && in_time.exists());
        assert!(safety.exists() && earlier.exists());
        fs::remove_dir_all(all).unwrap();
    }

    #[test]
    fn folders_of_others_are_left_alone() {
        let home = folder("limits");
        let inside = |parts: &[&str]| {
            let folder = home.join(parts.iter().collect::<PathBuf>());
            fs::create_dir_all(&folder).unwrap();
            folder
        };
        let ours = inside(&["vrx-rs-test"]);
        let theirs = inside(&["VRCX"]);
        let limits = [theirs.clone(), home.join("not there")];
        let may = |folder: &Path| may_write(folder, Some(&ours), &limits);
        assert!(may(&inside(&["Documents"])));
        assert!(may(&inside(&["vrx-rs-test", "backups"])));
        assert!(!may(&ours));
        assert!(!may(&inside(&["vrx-rs-test", "pictures"])));
        assert!(!may(&theirs));
        assert!(!may(&inside(&["VRCX", "deeper"])));
        assert!(!may(&inside(&["Steam", "SteamApps", "common"])));
        assert!(!may(&home.join("nowhere")));
        #[cfg(unix)]
        {
            let link = home.join("link");
            std::os::unix::fs::symlink(&theirs, &link).unwrap();
            assert!(!may(&link));
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn the_folders_of_the_games_and_apps_are_known() {
        let all = off_limits();
        assert!(all.iter().any(|folder| folder.ends_with("VRCX")));
        assert!(all.iter().any(|folder| folder.ends_with("LocalLow")));
    }
}
