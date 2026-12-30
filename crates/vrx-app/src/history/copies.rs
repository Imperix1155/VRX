//! Copies of the file: a backup is one, and restoring puts one back.
//!
//! A copy is a history file like the one VRX uses, with what the settings keep about
//! friends in its `extra` table. The history's own thread only makes a copy in VRX's
//! folder and puts one back. Everything that can take long happens beside it.

use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    time::SystemTime,
};

use gpui::{App, Task};
use rusqlite::{Connection, OpenFlags, OptionalExtension, config::DbConfig, limits::Limit};
use serde::{Deserialize, Serialize};

use super::{
    Book, History, KeepFor, Listed, Owner, moment, seconds, stays,
    tables::{self, OURS, TABLES, VERSION},
};
use crate::{files, link::oldest_kept, logbook, settings::AboutFriends};

/// The largest file that is taken for a backup.
pub(super) const LARGEST: u64 = 4 * 1024 * 1024 * 1024;
/// The most the settings in one can say, in bytes.
const SETTINGS_LARGEST: i32 = AboutFriends::LARGEST as i32;
/// The most a name or anything else in the tables can say, in bytes.
const WORDS_LONGEST: i32 = 64 * 1024;
/// The most friends of all accounts. VRX has those of an account in memory.
const FRIENDS_MOST: i64 = 200_000;
/// What every file of this kind begins with.
const BEGINS_WITH: &[u8; 16] = b"SQLite format 3\0";
/// The name of the settings in `extra`.
const SETTINGS: &str = "settings";
/// The same, of a backup that was restored, until VRX has written its own.
const RESTORED: &str = "restored";
/// Files in VRX's own folder that are there for a moment.
const COPYING: &str = "copying.db";
const RESTORING: &str = "restoring.db";
/// The same, for what comes from another app.
pub(super) const BRINGING: &str = "bringing.db";

/// Why a copy could not be made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotCopied {
    /// The disk is full, or something is in the way.
    Failed,
    /// It was written, and is not what it should be.
    Broken,
}

/// Why a file cannot be restored. Nothing has changed then.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unfit {
    NotABackup,
    /// A newer VRX made it.
    Newer,
    Failed,
}

/// What came back.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Restored {
    pub left: Unsettled,
    /// The highest number that an entry has.
    pub last: i64,
    /// The name of the file with what was here, when that was damaged. The copy of it then
    /// has no history.
    pub set_aside: Option<String>,
    /// The history is the one of the backup. It is what was here when that had none, or
    /// while the user keeps none.
    pub has_history: bool,
    /// Something in the backup is older than the user keeps anything.
    pub has_older: bool,
    /// Where the copy of what was here is.
    pub safety: PathBuf,
}

/// What the settings kept about friends when a backup was made. The history has it until
/// VRX's own settings say that they do.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Unsettled {
    /// Tells this restore from all others, and is never 0.
    pub number: u64,
    pub settings: AboutFriends,
    /// What VRX's own said when they were copied. What the user changed since then stays.
    pub before: AboutFriends,
}

/// What is still to do of a restore that was cut off.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Left {
    Nothing,
    This(Unsettled),
    /// The file did not say.
    Unknown,
}

impl Unsettled {
    /// With its number before it, to find it by.
    fn written(&self) -> String {
        let written = serde_json::to_string(self).unwrap_or_default();
        format!("{} {written}", self.number)
    }

    fn read(written: &str) -> Option<Self> {
        let (_, written) = written.split_once(' ')?;
        serde_json::from_str(written).ok()
    }
}

impl From<rusqlite::Error> for NotCopied {
    fn from(error: rusqlite::Error) -> Self {
        logbook::write_why("A backup could not be written", &error);
        Self::Failed
    }
}

impl From<io::Error> for NotCopied {
    fn from(error: io::Error) -> Self {
        logbook::write_why("A backup could not be written", &error);
        Self::Failed
    }
}

/// Deletes those that a VRX left behind that was cut off. Only for the one that has the
/// folder to itself.
pub fn forget_leftovers(home: &Path) {
    for name in [COPYING, RESTORING, BRINGING] {
        // SQLite may have had one of its own beside it.
        for more in ["", "-journal", "-wal", "-shm"] {
            match fs::remove_file(home.join(format!("{name}{more}"))) {
                Err(why) if why.kind() != io::ErrorKind::NotFound => {
                    logbook::write_why("A copy from before could not be deleted", &why);
                }
                Ok(()) | Err(_) => {}
            }
        }
    }
}

/// Writes everything in the history to a file in VRX's own folder, which is there for a
/// moment.
fn copy_to(from: &Connection, to: &Path) -> rusqlite::Result<()> {
    // SQLite writes only to an empty one. What did not work before may have left something.
    files::empty(to).map_err(|error| {
        logbook::write_why("A copy of the history could not begin", &error);
        rusqlite::Error::InvalidPath(to.to_owned())
    })?;
    let to = to.to_str();
    from.execute("VACUUM INTO ?1", [to])?;
    Ok(())
}

impl From<rusqlite::Error> for Unfit {
    fn from(error: rusqlite::Error) -> Self {
        logbook::write_why("A backup could not be read", &error);
        Self::Failed
    }
}

impl From<io::Error> for Unfit {
    fn from(error: io::Error) -> Self {
        logbook::write_why("A backup could not be read", &error);
        Self::Failed
    }
}

/// Opens a file that may be from anywhere. Nothing in it runs by itself.
fn open_carefully(file: &Path) -> rusqlite::Result<Connection> {
    let how = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let connection = Connection::open_with_flags(file, how)?;
    // Nothing in a backup is longer than its settings, and they are one value of a row.
    connection.set_limit(Limit::SQLITE_LIMIT_LENGTH, SETTINGS_LARGEST + WORDS_LONGEST)?;
    connection.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, WORDS_LONGEST)?;
    connection.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    connection.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    // Nothing but the file itself is left in the folder, whatever happens.
    connection.pragma_update(None, "journal_mode", "MEMORY")?;
    Ok(connection)
}

fn is_whole(connection: &Connection) -> rusqlite::Result<bool> {
    let says: String = connection.query_row("PRAGMA integrity_check(1)", [], |row| row.get(0))?;
    Ok(says == "ok")
}

/// Whether a file begins like a backup, and is as long as it says. That takes no time,
/// and an empty one or half of one is not.
pub fn looks_whole(file: &Path) -> bool {
    const BEGINNING: usize = 100;
    let read = || {
        let mut file = File::open(file)?;
        let mut begins = [0; BEGINNING];
        file.read_exact(&mut begins)?;
        io::Result::Ok((begins, file.metadata()?.len()))
    };
    let Ok((begins, length)) = read() else {
        return false;
    };
    let number = |at: usize| u32::from_be_bytes([0, 1, 2, 3].map(|more| begins[at + more]));
    // How large a page is and how many there are, and whose file it is.
    let page = match u16::from_be_bytes([begins[16], begins[17]]) {
        1 => 1 << 16,
        page => u64::from(page),
    };
    begins.starts_with(BEGINS_WITH)
        && number(68).cast_signed() == OURS
        && page > 0
        && page * u64::from(number(28)) == length
}

/// Adds the settings to a copy, looks whether it could be restored, and puts it where it
/// belongs. Gives back where that is.
fn deliver(copy: &Path, what: &Copying) -> Result<PathBuf, NotCopied> {
    let open = open_carefully(copy)?;
    open.execute("DELETE FROM extra", [])?;
    let settings = [SETTINGS, &what.settings.written()];
    open.execute("INSERT INTO extra VALUES (?1, ?2)", settings)?;
    open.close().map_err(|(_, error)| error)?;
    check(copy).map_err(|_| NotCopied::Broken)?;
    let put = |to: &PathBuf| {
        let mut copy = File::open(copy)?;
        let fill = |file: &mut File| io::copy(&mut copy, file).map(drop);
        if what.replaces {
            files::put(to, fill)?;
        } else {
            files::put_new(to, fill)?;
        }
        if looks_whole(to) {
            Ok(to.clone())
        } else {
            Err(NotCopied::Broken)
        }
    };
    match (put(&what.to), &what.or_to) {
        (Err(_), Some(or_to)) => put(or_to),
        (done, _) => done,
    }
}

/// Copies a file that says it is a backup to where nobody else changes it.
fn take_in(from: &Path, to: &Path) -> Result<(), Unfit> {
    let about = fs::metadata(from)?;
    if !about.is_file() || about.len() > LARGEST {
        return Err(Unfit::NotABackup);
    }
    let from = File::open(from)?;
    let mut begins = Vec::new();
    let length = BEGINS_WITH.len() as u64;
    (&from).take(length).read_to_end(&mut begins)?;
    if begins != BEGINS_WITH {
        return Err(Unfit::NotABackup);
    }
    let mut to = files::empty(to)?;
    let rest = (&from).take(LARGEST);
    io::copy(&mut begins.as_slice().chain(rest), &mut to)?;
    Ok(())
}

/// Whether the file has exactly the tables this VRX makes, and what is in them fits
/// together. Gives back the settings in it.
fn check(file: &Path) -> Result<AboutFriends, Unfit> {
    if fs::metadata(file)?.len() > LARGEST {
        return Err(Unfit::NotABackup);
    }
    // What does not work here is because of what is in the file.
    let read = || -> rusqlite::Result<Result<AboutFriends, Unfit>> {
        let found = open_carefully(file)?;
        let ours: i32 = found.pragma_query_value(None, "application_id", |row| row.get(0))?;
        if ours != OURS {
            return Ok(Err(Unfit::NotABackup));
        }
        // There are no backups of an earlier version. Once the tables change, one of
        // this version has to be right as it is before it gets the new ones.
        let version = tables::version(&found)?;
        if version > VERSION {
            return Ok(Err(Unfit::Newer));
        }
        let mut new = Connection::open_in_memory()?;
        tables::bring_up_to_date(&mut new)?;
        let is_right = version == VERSION
            && tables::made_of(&found)? == tables::made_of(&new)?
            && is_short(&found)?
            && is_whole(&found)?
            && fits_together(&found)?;
        if !is_right {
            return Ok(Err(Unfit::NotABackup));
        }
        let settings: Option<String> = found
            .query_row(
                "SELECT value FROM extra WHERE name = ?1 AND OCTET_LENGTH(value) <= ?2",
                (SETTINGS, SETTINGS_LARGEST),
                |row| row.get(0),
            )
            .optional()?;
        let settings = settings.and_then(|settings| AboutFriends::read(&settings));
        Ok(settings.ok_or(Unfit::NotABackup))
    };
    read().unwrap_or(Err(Unfit::NotABackup))
}

/// Whether nothing in the tables is longer than anything a platform says, and there are
/// not more friends than VRX can have in memory.
fn is_short(found: &Connection) -> rusqlite::Result<bool> {
    for table in TABLES {
        let columns = tables::with_words(found, table)?;
        let columns = columns.iter();
        let is_long: Vec<_> = columns
            .map(|column| format!("OCTET_LENGTH({column}) > {WORDS_LONGEST}"))
            .collect();
        let has_long = format!(
            "SELECT EXISTS (SELECT 1 FROM {table} WHERE {})",
            is_long.join(" OR ")
        );
        if found.query_row(&has_long, [], |row| row.get(0))? {
            return Ok(false);
        }
    }
    let friends = "SELECT COUNT(*) FROM (SELECT 1 FROM friends LIMIT ?1 + 1)";
    let friends: i64 = found.query_row(friends, [FRIENDS_MOST], |row| row.get(0))?;
    Ok(friends <= FRIENDS_MOST)
}

/// Whether everyone who was in a room was there with the account whose room it is, and
/// there are numbers left above the highest.
fn fits_together(found: &Connection) -> rusqlite::Result<bool> {
    found.query_row(
        "SELECT NOT EXISTS (
             SELECT 1 FROM met LEFT JOIN stays ON stays.id = met.stay
             AND stays.platform = met.platform AND stays.account = met.account
             WHERE stays.id IS NULL
         ) AND (SELECT COALESCE(MAX(id), 0) FROM events) < ?1",
        [i64::MAX / 2],
        |row| row.get(0),
    )
}

/// Puts everything of the other file in the place of what is here, or changes nothing.
/// Its settings stay here, too, until VRX has them in its own. Gives back the highest number
/// that an entry has now, whether the history came back, and whether something in the backup
/// is not `after` that. Without `keeps`, no history comes back.
fn replace(
    connection: &mut Connection,
    with: &Path,
    left: &Unsettled,
    (keeps, after): (bool, i64),
) -> rusqlite::Result<(i64, bool, bool)> {
    connection.execute("ATTACH ?1 AS backup", [with.to_str()])?;
    let mut put = || {
        // VRX writes its settings right after this. A power cut then must not leave the
        // new ones with the old history.
        connection.pragma_update(Some("main"), "synchronous", "FULL")?;
        let all = connection.transaction()?;
        // One that was made while VRX kept no history says nothing about it. Then what is
        // here stays.
        let has_history = "SELECT EXISTS (SELECT 1 FROM backup.friends)
             OR EXISTS (SELECT 1 FROM backup.events) OR EXISTS (SELECT 1 FROM backup.names)
             OR EXISTS (SELECT 1 FROM backup.stays)";
        let has_history: bool = all.query_row(has_history, [], |row| row.get(0))?;
        let comes_back = has_history && keeps;
        // What the user deleted since stays that way, when a game's log is read again.
        all.execute_batch(
            "INSERT INTO backup.forgotten SELECT * FROM main.forgotten WHERE TRUE
             ON CONFLICT DO UPDATE SET at = MAX(at, excluded.at)",
        )?;
        for table in TABLES.iter().filter(|_| comes_back) {
            all.execute(&format!("DELETE FROM main.{table}"), [])?;
            all.execute(
                &format!("INSERT INTO main.{table} SELECT * FROM backup.{table}"),
                [],
            )?;
        }
        stays::forget_nothing_to_come(&all)?;
        all.execute(
            "INSERT OR REPLACE INTO main.extra VALUES (?1, ?2)",
            [RESTORED, &left.written()],
        )?;
        let last = "SELECT COALESCE(MAX(id), 0) FROM main.events";
        let last = all.query_row(last, [], |row| row.get(0))?;
        let has_older = "SELECT EXISTS (SELECT 1 FROM backup.events WHERE at <= ?1)
             OR EXISTS (SELECT 1 FROM backup.stays WHERE came <= ?1)
             OR EXISTS (SELECT 1 FROM backup.names WHERE until <= ?1)";
        let has_older = all.query_row(has_older, [after], |row| row.get(0))?;
        all.commit()?;
        Ok((last, comes_back, has_older))
    };
    let put: rusqlite::Result<(i64, bool, bool)> = put();
    connection
        .pragma_update(Some("main"), "synchronous", "NORMAL")
        .ok();
    connection.execute("DETACH backup", []).ok();
    put
}

impl Book {
    /// Whether everything VRX knows is in the file.
    pub(super) fn is_all_there(&mut self) -> bool {
        self.catch_up();
        !self.is_lost && self.unwritten.is_empty()
    }

    fn copy(&mut self, to: &Path) -> Result<(), NotCopied> {
        if !self.is_all_there() {
            return Err(NotCopied::Failed);
        }
        Ok(copy_to(&self.connection, to)?)
    }

    /// Puts a backup in the place of everything here, after a copy of that went to
    /// `safety`. When what is here is damaged, that file is `set_aside`, and the copy only
    /// has the settings.
    fn restore(
        &mut self,
        from: &Path,
        settings: AboutFriends,
        stays: (bool, i64),
        safety: &Copying,
        set_aside: &mut Option<String>,
    ) -> Result<Restored, Unfit> {
        // What waits belongs to what goes now.
        if !self.is_all_there() {
            return Err(Unfit::Failed);
        }
        let copy = safety.home.join(COPYING);
        let made = self.or_anew(set_aside, |book| copy_to(&book.connection, &copy));
        let made = made.map_err(NotCopied::from);
        let made = made.and_then(|()| deliver(&copy, safety));
        fs::remove_file(copy).ok();
        let safety_at = made.map_err(|_| Unfit::Failed)?;
        let number = files::random() | 1;
        let left = Unsettled {
            number,
            settings,
            before: safety.settings.clone(),
        };
        // A copy does not find out about everything that is damaged.
        let put = self.or_anew(set_aside, |book| {
            replace(&mut book.connection, from, &left, stays)
        });
        let (last, has_history, has_older) = put?;
        self.last = self.last.max(last);
        self.give_back();
        Ok(Restored {
            left,
            last,
            set_aside: set_aside.clone(),
            has_history,
            has_older,
            safety: safety_at,
        })
    }
}

/// A backup to make.
#[derive(Clone, Debug)]
pub struct Copying {
    /// VRX's own folder.
    pub home: PathBuf,
    pub to: PathBuf,
    /// Where it goes when that does not work.
    pub or_to: Option<PathBuf>,
    /// It takes the place of a file that has this name. The user said so.
    pub replaces: bool,
    /// The settings to put in it.
    pub settings: AboutFriends,
}

impl History {
    async fn copy(&self, what: &Copying) -> Result<(), NotCopied> {
        let copy = what.home.join(COPYING);
        let file = copy.clone();
        let made = self.answer(move |book| book.copy(&file)).await;
        let made = made.unwrap_or(Err(NotCopied::Failed));
        let made = made.and_then(|()| deliver(&copy, what));
        fs::remove_file(copy).ok();
        made.map(drop)
    }

    /// Writes everything to a file. One at a time.
    pub fn back_up(&self, cx: &App, what: Copying) -> Task<Result<(), NotCopied>> {
        let this = self.clone();
        cx.background_executor()
            .spawn_dedicated(move |_| async move { this.copy(&what).await })
    }

    /// Puts a backup in the place of everything there is, after a copy of that went to
    /// `safety`. An answer from before may still have what was there, so ask again. While
    /// the user keeps nothing, no history comes back. What is older than they `keep` it is
    /// not to stay, and with that goes the time that somebody else `told`.
    pub fn restore(
        &self,
        cx: &App,
        from: PathBuf,
        keep: (KeepFor, Option<SystemTime>),
        safety: Copying,
    ) -> Task<Result<Restored, Unfit>> {
        let this = self.clone();
        cx.background_executor()
            .spawn_dedicated(move |_| async move {
                let private = safety.home.join(RESTORING);
                let restored = this.restore_from(&from, &private, keep, safety).await;
                fs::remove_file(private).ok();
                restored
            })
    }

    async fn restore_from(
        &self,
        from: &Path,
        private: &Path,
        (keep, told): (KeepFor, Option<SystemTime>),
        safety: Copying,
    ) -> Result<Restored, Unfit> {
        take_in(from, private)?;
        let settings = check(private)?;
        let (this, private) = (self.clone(), private.to_owned());
        // In one go: what happens now is in the copy, and what happens from then on in
        // what comes back.
        let restored = self.answer(move |book| {
            let mut set_aside = None;
            // That is remembered nowhere yet: a damaged file has to stay as it is.
            let by = book.goes_by(seconds(SystemTime::now()), told.map(seconds));
            let after = by.and_then(|by| oldest_kept(keep, moment(by)));
            let after = after.map_or(i64::MIN, seconds);
            let stays = (keep != KeepFor::Session, after);
            let restored = book.restore(&private, settings, stays, &safety, &mut set_aside);
            // Before the answer, so whoever reads from now on knows.
            match (&restored, set_aside) {
                (Ok(_), _) => this.everything_changed(),
                (Err(_), Some(name)) => book.health.begins_anew(name),
                (Err(_), None) => {}
            }
            restored
        });
        restored.await.unwrap_or(Err(Unfit::Failed))
    }

    /// What a backup had that was restored right before VRX was cut off.
    pub fn unsettled(&self, cx: &App) -> Task<Left> {
        let settings = self.read(cx, |book| {
            if book.is_lost {
                // It is another one, which does not know.
                return Ok(None);
            }
            let settings = "SELECT value FROM extra WHERE name = ?1";
            let settings = book
                .connection
                .query_row(settings, [RESTORED], |row| row.get::<_, String>(0));
            settings.optional().map(Some)
        });
        cx.background_executor().spawn(async move {
            match settings.await.flatten() {
                Some(settings) => match settings.and_then(|settings| Unsettled::read(&settings)) {
                    Some(left) => Left::This(left),
                    None => Left::Nothing,
                },
                None => Left::Unknown,
            }
        })
    }

    /// VRX has the settings from this restore in its own now.
    pub fn settled(&self, number: u64) {
        self.write(move |all| {
            let which = "DELETE FROM extra WHERE name = ?1 AND value LIKE ?2";
            all.execute(which, [RESTORED, &format!("{number} %")])?;
            Ok(())
        });
    }

    /// Makes these the only friends an account has, and keeps what the file knows about
    /// each of them.
    pub fn list_only(&self, owner: &Owner, friends: Vec<Listed>) {
        let ids: Vec<String> = friends.iter().map(|one| one.id.clone()).collect();
        let ids = serde_json::to_string(&ids).unwrap_or_default();
        let of = owner.clone();
        self.write(move |all| {
            all.execute(
                "DELETE FROM friends WHERE platform = ?1 AND account = ?2
                 AND id NOT IN (SELECT value FROM json_each(?3))",
                (of.platform.info().acronym, &of.account, &ids),
            )?;
            Ok(())
        });
        self.list(owner, friends, Vec::new());
    }
}

#[cfg(test)]
mod tests {
    use gpui::TestAppContext;
    use vrx_core::Platform;

    use super::*;

    /// Settings with one note, in the words that a backup has them.
    fn settings(note: &str) -> String {
        let platform = Platform::ALL[0].info().acronym;
        format!(
            r#"{{"personal":{{"{platform}:me":{{"notes":{{"{platform}:mica":"{note}"}}}}}},"linked":[]}}"#
        )
    }

    #[test]
    fn nothing_is_left_of_a_copy_that_was_cut_off() {
        let home = std::env::temp_dir().join(format!("vrx-leftovers-{}", std::process::id()));
        fs::create_dir_all(&home).unwrap();
        let stays = ["history.db", "history.db-wal", "settings.json"];
        let goes = [
            COPYING,
            "copying.db-journal",
            RESTORING,
            BRINGING,
            "bringing.db-wal",
        ];
        for name in stays.iter().chain(&goes) {
            fs::write(home.join(name), "something").unwrap();
        }
        // The second time there is nothing to do.
        for _ in 0..2 {
            forget_leftovers(&home);
            let left = fs::read_dir(&home).unwrap();
            let mut left: Vec<_> = left.map(|one| one.unwrap().file_name()).collect();
            left.sort();
            assert_eq!(left, stays);
        }
        fs::remove_dir_all(home).unwrap();
    }

    /// A VRX with one friend, who did one thing.
    struct Vrx {
        /// It has to end before the threads of the test do.
        history: History,
        home: PathBuf,
        cx: TestAppContext,
    }

    impl Vrx {
        fn new(home: &Path, friend: &str, event: i64) -> Self {
            Self::with(None, home, friend, event)
        }

        fn with(file: Option<&Path>, home: &Path, friend: &str, event: i64) -> Self {
            let cx = TestAppContext::single();
            let this = Self {
                history: cx.update(|cx| History::open(file, cx)),
                home: home.to_owned(),
                cx,
            };
            this.run(&format!(
                "INSERT INTO friends VALUES ('P', 'me', '{friend}', '{friend}', 0, 5, 5);
                 INSERT INTO events VALUES
                     ({event}, 'P', 'me', '{friend}', '{friend}', 'added', NULL, NULL, 5);
                 INSERT INTO stays (platform, account, room, came, last, is_here, log, line)
                     VALUES ('P', 'me', 'a', 5, 5, 0, 'live', 1);
                 INSERT INTO met VALUES (1, 'P', 'me', '{friend}', '{friend}', 5, 6);"
            ));
            this
        }

        fn wait<R>(&self, task: impl Future<Output = R>) -> R {
            self.cx.run_until_parked();
            self.cx.foreground_executor().block_test(task)
        }

        fn run(&self, sql: &str) {
            let sql = sql.to_owned();
            let job = move |book: &mut Book| book.connection.execute_batch(&sql).unwrap();
            self.wait(self.history.answer(job)).unwrap();
        }

        fn says(&self, sql: &'static str) -> String {
            let job = |book: &mut Book| book.connection.query_row(sql, [], |row| row.get(0));
            self.wait(self.history.answer(job)).unwrap().unwrap()
        }

        fn friends(&self) -> String {
            self.says("SELECT GROUP_CONCAT(id) FROM friends")
        }

        fn copying(&self, to: &Path, note: &str) -> Copying {
            Copying {
                home: self.home.clone(),
                to: to.to_owned(),
                or_to: None,
                replaces: true,
                settings: AboutFriends::read(&settings(note)).unwrap(),
            }
        }

        fn back_up(&self, to: &Path, note: &str) -> Result<(), NotCopied> {
            let what = self.copying(to, note);
            self.wait(self.cx.update(|cx| self.history.back_up(cx, what)))
        }

        fn restore(&self, from: &Path, safety: &Path, note: &str) -> Result<Restored, Unfit> {
            let (from, safety) = (from.to_owned(), self.copying(safety, note));
            let keep = (KeepFor::Forever, None);
            let restored = |cx: &mut App| self.history.restore(cx, from, keep, safety);
            self.wait(self.cx.update(restored))
        }
    }

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("vrx-{name}-{}", std::process::id()));
        fs::remove_dir_all(&folder).ok();
        fs::create_dir_all(folder.join("home")).unwrap();
        folder
    }

    #[test]
    fn a_backup_comes_back_and_what_was_there_is_kept() {
        let folder = folder("restore");
        let home = folder.join("home");
        let [backup, safety, part] =
            ["backup.db", "safety.db", "backup.db.part"].map(|name| folder.join(name));
        fs::write(&backup, "an older file").unwrap();
        fs::write(&part, "somebody else's").unwrap();
        Vrx::new(&home, "mica", 70).back_up(&backup, "one").unwrap();
        assert!(looks_whole(&backup));
        let now = Vrx::new(&home, "iris", 60);
        now.run("INSERT INTO forgotten VALUES ('P', 'me', 80)");
        let restored = now.restore(&backup, &safety, "two").unwrap();
        assert_eq!(restored.last, 70);
        assert_eq!(
            Some(&restored.left.settings),
            AboutFriends::read(&settings("one")).as_ref()
        );
        assert_eq!(now.friends(), "mica");
        let forgotten = now.says("SELECT CAST(at AS TEXT) FROM forgotten");
        assert_eq!(
            forgotten, "80",
            "a game's log does not bring it back either"
        );
        // Nothing else is left lying around, and nothing of others is gone.
        let names = |folder: &Path| {
            let names = fs::read_dir(folder).unwrap();
            let mut names: Vec<_> = names.map(|one| one.unwrap().file_name()).collect();
            names.sort();
            names
        };
        assert_eq!(names(&home), Vec::<&str>::new());
        assert_eq!(
            names(&folder),
            ["backup.db", "backup.db.part", "home", "safety.db"]
        );
        assert_eq!(fs::read(&part).unwrap(), b"somebody else's");

        // The settings stay here until VRX has them in its own.
        let left = || now.wait(now.cx.update(|cx| now.history.unsettled(cx)));
        assert_eq!(left(), Left::This(restored.left.clone()));
        // With what VRX had before, to see what the user changed since.
        let before = AboutFriends::read(&settings("two"));
        assert_eq!(Some(&restored.left.before), before.as_ref());
        // Not when they have those of another restore.
        now.history.settled(restored.left.number + 2);
        assert_ne!(left(), Left::Nothing);
        // They are no part of another backup.
        now.back_up(&backup, "three").unwrap();
        now.history.settled(restored.left.number);
        assert_eq!(left(), Left::Nothing);
        let back = now.restore(&safety, &backup, "").unwrap();
        assert_ne!(back.left.number, restored.left.number);
        assert_eq!(
            Some(back.left.settings),
            AboutFriends::read(&settings("two"))
        );
        assert_eq!(now.friends(), "iris");
        fs::remove_dir_all(folder).unwrap();
    }

    /// A drive can be full or gone, or nobody may write to it.
    #[test]
    fn the_copy_of_what_was_there_has_a_second_place() {
        let folder = folder("second-place");
        let home = folder.join("home");
        let [backup, first, second] =
            ["backup.db", "drive/first.db", "second.db"].map(|name| folder.join(name));
        Vrx::new(&home, "mica", 70).back_up(&backup, "").unwrap();
        for (is_there, place) in [(false, &second), (true, &first)] {
            if is_there {
                fs::create_dir(folder.join("drive")).unwrap();
            }
            let now = Vrx::new(&home, "iris", 60);
            let keep = (KeepFor::Forever, None);
            let mut safety = now.copying(&first, "");
            safety.or_to = Some(second.clone());
            let restored = |cx: &mut App| (now.history).restore(cx, backup.clone(), keep, safety);
            let restored = now.wait(now.cx.update(restored)).unwrap();
            assert_eq!(&restored.safety, place);
            assert_eq!(now.friends(), "mica");
            now.restore(place, &backup.with_extension("old"), "")
                .unwrap();
            assert_eq!(now.friends(), "iris");
        }
        fs::remove_dir_all(folder).unwrap();
    }

    /// The file opens, and only whoever reads or writes one table finds out.
    #[test]
    fn a_damaged_history_keeps_nobody_from_restoring() {
        let folder = folder("restore-damaged");
        let home = folder.join("home");
        let [backup, safety] = ["backup.db", "safety.db"].map(|name| folder.join(name));
        Vrx::new(&home, "mica", 70).back_up(&backup, "one").unwrap();
        for table in ["met", "stays_of_account"] {
            let file = home.join("history.db");
            {
                let before = Vrx::with(Some(&file), &home, "iris", 60);
                before.wait(before.cx.update(|cx| before.history.finish(cx)));
            }
            crate::history::tests::damage(&file, table);
            let damaged = fs::read(&file).unwrap();
            let now = TestAppContext::single();
            let now = Vrx {
                history: now.update(|cx| History::open(Some(&file), cx)),
                home: home.clone(),
                cx: now,
            };
            assert_eq!(now.friends(), "iris");
            let restored = now.restore(&backup, &safety, "two").unwrap();
            let name = restored.set_aside.expect(table);
            assert_eq!(fs::read(home.join(&name)).unwrap(), damaged, "{table}");
            assert_eq!((now.friends().as_str(), restored.last), ("mica", 70));
            // It said so in the answer already.
            assert!(now.history.set_aside().is_empty());
            // The notes from before are nowhere else.
            let back = now.restore(&safety, &backup, "").unwrap();
            let notes = AboutFriends::read(&settings("two"));
            assert_eq!((Some(back.left.settings), back.set_aside), (notes, None));
            drop(now);
            fs::remove_file(file).unwrap();
        }
        let left = ["history.damaged.db", "history.damaged-2.db"];
        assert!(left.iter().all(|name| home.join(name).exists()));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn it_says_whether_something_is_older_than_the_user_keeps_it() {
        let folder = folder("older");
        let home = folder.join("home");
        let [backup, safety] = ["backup.db", "safety.db"].map(|name| folder.join(name));
        Vrx::new(&home, "mica", 70).back_up(&backup, "").unwrap();
        let now = Vrx::new(&home, "iris", 60);
        // The computer's clock can be ahead, and a platform then says so. While nobody ever
        // said what time it is, nobody knows.
        let (long_ago, today) = (Some(moment(100)), Some(SystemTime::now()));
        for (keep, has_older) in [
            ((KeepFor::Year, None), false),
            ((KeepFor::Year, long_ago), false),
            ((KeepFor::Year, today), true),
            ((KeepFor::Year, None), true),
            ((KeepFor::Forever, today), false),
        ] {
            let safety = now.copying(&safety, "");
            let restored = |cx: &mut App| now.history.restore(cx, backup.clone(), keep, safety);
            let restored = now.wait(now.cx.update(restored)).unwrap();
            assert_eq!(restored.has_older, has_older, "{keep:?}");
        }
        fs::remove_dir_all(folder).unwrap();
    }

    /// Not even for the moment until it is deleted: VRX could end in it.
    #[test]
    fn no_history_comes_back_while_the_user_keeps_none() {
        let folder = folder("nothing-kept");
        let home = folder.join("home");
        let [backup, safety] = ["backup.db", "safety.db"].map(|name| folder.join(name));
        Vrx::new(&home, "mica", 70).back_up(&backup, "one").unwrap();
        let now = Vrx::new(&home, "iris", 60);
        now.history.tidy(KeepFor::Session);
        let safety = now.copying(&safety, "");
        let keep = (KeepFor::Session, None);
        let restored = |cx: &mut App| now.history.restore(cx, backup, keep, safety);
        let restored = now.wait(now.cx.update(restored)).unwrap();
        assert!(!restored.has_history);
        let notes = AboutFriends::read(&settings("one"));
        assert_eq!(Some(restored.left.settings), notes);
        let all = "SELECT (SELECT COUNT(*) FROM events) || (SELECT COUNT(*) FROM met)
             || (SELECT COUNT(*) FROM stays) || (SELECT COUNT(*) FROM friends)";
        assert_eq!(now.says(all), "0000");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn earlier_names_alone_are_a_history() {
        let folder = folder("only-names");
        let [file, safety] = ["file.db", "safety.db"].map(|name| folder.join(name));
        let home = folder.join("home");
        let other = Vrx::new(&home, "mica", 70);
        other.history.tidy(KeepFor::Session);
        other.run("INSERT INTO names VALUES ('P', 'me', 'mica', 'Mika', 1234)");
        other.back_up(&file, "one").unwrap();
        let now = Vrx::new(&home, "iris", 60);
        assert!(now.restore(&file, &safety, "two").unwrap().has_history);
        let all = "SELECT (SELECT name FROM names) || (SELECT COUNT(*) FROM friends)";
        assert_eq!(now.says(all), "Mika0");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_backup_without_history_changes_nothing_about_it() {
        let folder = folder("only-notes");
        let [file, safety] = ["file.db", "safety.db"].map(|name| folder.join(name));
        let home = folder.join("home");
        let other = Vrx::new(&home, "mica", 70);
        other.history.tidy(KeepFor::Session);
        other.back_up(&file, "one").unwrap();
        let now = Vrx::new(&home, "iris", 60);
        // The clock was ahead when that was written.
        now.run("INSERT INTO forgotten VALUES ('P', 'me', 9000000000000)");
        let restored = now.restore(&file, &safety, "two").unwrap();
        let notes = AboutFriends::read(&settings("one"));
        assert_eq!((Some(restored.left.settings), restored.last), (notes, 60));
        let all = "SELECT (SELECT COUNT(*) FROM events) || (SELECT COUNT(*) FROM met)
             || (SELECT id FROM friends) || (SELECT MAX(at) <= unixepoch() FROM forgotten)";
        assert_eq!(now.says(all), "11iris1");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_a_backup_is_restored() {
        let folder = folder("unfit");
        let [file, safety] = ["file.db", "safety.db"].map(|name| folder.join(name));
        let home = folder.join("home");
        let now = Vrx::new(&home, "iris", 60);
        let other = Vrx::new(&home, "mica", 70);
        let try_with = |sql: &str| {
            other.back_up(&file, "").unwrap();
            let changed = Connection::open(&file).unwrap();
            changed.execute_batch(sql).unwrap();
            changed.close().unwrap();
            let why = now.restore(&file, &safety, "");
            assert_eq!(now.friends(), "iris");
            assert_eq!(fs::read_dir(&home).unwrap().count(), 0);
            assert!(!safety.exists());
            why.unwrap_err()
        };
        assert_eq!(try_with("PRAGMA user_version = 99"), Unfit::Newer);
        for sql in [
            "PRAGMA application_id = 7",
            "PRAGMA user_version = 1",
            "CREATE TABLE more (it TEXT)",
            "CREATE TRIGGER does AFTER DELETE ON names BEGIN DELETE FROM met; END",
            "DROP TABLE met",
            "UPDATE events SET id = 9223372036854775807",
            // Somebody who was in a room of another account, or in none.
            "UPDATE met SET account = 'other'",
            "UPDATE stays SET platform = 'Q'",
            "DELETE FROM stays",
            "DELETE FROM extra",
            "UPDATE friends SET name = PRINTF('%.*c', 70000, 'a')",
            "WITH RECURSIVE one(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM one LIMIT 200001)
             INSERT INTO friends SELECT 'P', 'me', id, id, 0, 5, 5 FROM one",
            "UPDATE extra SET value = 'no settings'",
            "UPDATE extra SET value = '{\"personal\":{},\"linked\":[{\"accounts\":[],
                 \"name\":null,\"both_pictures\":false}]}'",
            "UPDATE extra SET value = REPLACE(value, ':mica', '')",
        ] {
            assert_eq!(try_with(sql), Unfit::NotABackup, "{sql}");
        }
        // One without tables says that it is VRX's, and has nothing to put here.
        fs::remove_file(&file).unwrap();
        let nothing = Connection::open(&file).unwrap();
        let ours = format!("PRAGMA application_id = {OURS}");
        nothing.execute_batch(&ours).unwrap();
        nothing.close().unwrap();
        assert_eq!(now.restore(&file, &safety, ""), Err(Unfit::NotABackup));
        for written in ["", "SQLite format 3\0 and then nothing useful", "a text"] {
            fs::write(&file, written).unwrap();
            let why = now.restore(&file, &safety, "");
            assert_eq!(why, Err(Unfit::NotABackup), "{written}");
            assert!(!looks_whole(&file));
        }
        let nowhere = folder.join("nowhere.db");
        assert_eq!(now.restore(&nowhere, &safety, ""), Err(Unfit::Failed));
        // Without a place for what is there now, it stays.
        other.back_up(&file, "").unwrap();
        let no_folder = folder.join("no folder").join("safety.db");
        assert_eq!(now.restore(&file, &no_folder, ""), Err(Unfit::Failed));
        assert_eq!(now.friends(), "iris");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn what_could_not_be_restored_is_no_backup() {
        let folder = folder("no-backup");
        let file = folder.join("file.db");
        let now = Vrx::new(&folder.join("home"), "iris", 60);
        let long = "a".repeat(70_000);
        let long = format!("INSERT INTO worlds VALUES ('P', 'a', '{long}', NULL, 5)");
        now.run(&long);
        assert_eq!(now.back_up(&file, ""), Err(NotCopied::Broken));
        now.run("DELETE FROM worlds");
        let mut what = now.copying(&file, "");
        let nobody = r#"{"accounts":[],"name":null,"both_pictures":false}"#;
        let written = format!(r#"{{"personal":{{}},"linked":[{nobody}]}}"#);
        what.settings = serde_json::from_str(&written).unwrap();
        let made = now.cx.update(|cx| now.history.back_up(cx, what));
        assert_eq!(now.wait(made), Err(NotCopied::Broken));
        assert!(!file.exists());
        // Only a file that the user picked may be replaced.
        fs::write(&file, "somebody else's").unwrap();
        let mut what = now.copying(&file, "");
        what.replaces = false;
        let made = now.cx.update(|cx| now.history.back_up(cx, what));
        assert_eq!(now.wait(made), Err(NotCopied::Failed));
        assert_eq!(fs::read(&file).unwrap(), b"somebody else's");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn what_happens_during_a_restore_is_somewhere() {
        let folder = folder("during");
        let [file, safety] = ["file.db", "safety.db"].map(|name| folder.join(name));
        let home = folder.join("home");
        Vrx::new(&home, "mica", 70).back_up(&file, "").unwrap();
        let now = Vrx::new(&home, "iris", 60);
        let what = now.copying(&safety, "");
        let restored = now.cx.update(|cx| {
            now.history
                .restore(cx, file.clone(), (KeepFor::Forever, None), what)
        });
        for id in 0..200 {
            now.run(&format!(
                "INSERT INTO friends VALUES ('P', 'me', 'new {id}', 'new', 0, 5, 5)"
            ));
        }
        now.wait(restored).unwrap();
        let new = "SELECT COUNT(*) FROM friends WHERE name = 'new'";
        let count = |file: &Connection| file.query_row(new, [], |row| row.get::<_, i64>(0));
        let copied = count(&Connection::open(&safety).unwrap()).unwrap();
        let here = now.wait(now.history.answer(move |book| count(&book.connection)));
        assert_eq!(copied + here.unwrap().unwrap(), 200);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn whoever_is_no_friend_anymore_leaves_the_list() {
        let cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let owner = Owner {
            platform: Platform::ALL[0],
            account: "me".into(),
        };
        let listed = |id: &str| Listed {
            id: id.into(),
            name: id.into(),
            missed: 0,
        };
        history.list(&owner, vec![listed("mica"), listed("iris")], Vec::new());
        history.list_only(&owner, vec![listed("iris"), listed("rin")]);
        let before = cx.update(|cx| history.before(cx, &owner));
        cx.run_until_parked();
        let before = cx.foreground_executor().block_test(before).unwrap();
        let mut ids: Vec<_> = before.listed.into_iter().map(|one| one.id).collect();
        ids.sort();
        assert_eq!(ids, ["iris", "rin"]);
    }
}
