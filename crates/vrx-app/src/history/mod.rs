//! The file with what friends did, who they are, the rooms the user was in and which
//! worlds VRX knows. It is on this computer only.
//!
//! One thread does everything with it, in the order it was asked to, so nothing
//! on screen waits for the disk.

mod clock;
mod copies;
mod damaged;
mod other_app;
mod stays;
mod tables;

use std::{
    cmp::Reverse,
    collections::{BTreeSet, HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use async_channel::{Receiver, Sender};
use gpui::{App, Task};
use rusqlite::{
    Connection, ErrorCode, OptionalExtension, Row, Transaction, functions::FunctionFlags,
    named_params, types::Type,
};
use serde::{Deserialize, Serialize};
use vrx_core::{Event, Happening, Platform, Visit, folded};
use vrx_platforms::{Known, limits::WORLD_CACHE};

use crate::{
    data::{Entry, Key},
    files,
    live::Listed,
    logbook,
};

pub use copies::{
    Copying, Left, NotCopied, Restored, Unfit, Unsettled, forget_leftovers, looks_whole,
};
pub use other_app::{Bringing, Brought, NotBrought};
pub use stays::{Facts, InRoom, Line, Met, Moved, Moves, Part, Search, Since, Stay};

/// How many entries VRX reads at once, the first time and for every "Show
/// older".
pub const FIRST_PAGE: usize = 300;
pub const PAGE: usize = 100;
/// The most entries that are kept, whatever else the user wants. The oldest go.
const EVENTS_MOST: i64 = 1_000_000;

/// How long VRX keeps what friends did.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum KeepFor {
    /// Until VRX closes. Nothing is saved.
    Session,
    Month,
    Quarter,
    Year,
    Forever,
}

impl KeepFor {
    /// The shortest first.
    pub const ALL: [Self; 5] = [
        Self::Session,
        Self::Month,
        Self::Quarter,
        Self::Year,
        Self::Forever,
    ];

    /// `None` keeps everything.
    pub const fn days(self) -> Option<u64> {
        match self {
            Self::Session => Some(0),
            Self::Month => Some(30),
            Self::Quarter => Some(90),
            Self::Year => Some(365),
            Self::Forever => None,
        }
    }

    /// Whether changing to this from `before` deletes something.
    pub fn deletes(self, before: Self) -> bool {
        let place = |one| Self::ALL.iter().position(|other| *other == one);
        place(self) < place(before)
    }
}

/// Somebody's account. Two that use one computer do not see each other's
/// friends.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Owner {
    pub platform: Platform,
    pub account: String,
}

impl Owner {
    /// Names the account in the settings.
    pub fn key(&self) -> Key {
        Key::new(self.platform, &self.account)
    }
}

/// Which entries a read is about.
#[derive(Clone, Debug, Default)]
pub struct Wanted {
    /// Only what one friend did, by their id.
    pub friend: Option<String>,
    /// Only what happened before this one.
    pub before: Option<i64>,
    /// Only what happened between these two.
    pub since: Option<SystemTime>,
    pub until: Option<SystemTime>,
}

/// What people are called or were, besides the name that an entry or a stay has.
pub type Names = HashMap<Key, BTreeSet<String>>;

/// When friends did the last thing.
pub type LastTimes = HashMap<Key, SystemTime>;

/// Whether something that happened is what the user looks for. It also gets what the file
/// knows about names.
type Has = Box<dyn Fn(&Event, &Names) -> bool + Send>;

/// What a search in everything on file is about.
pub struct LookFor {
    /// Each account, with the entry that the search begins before.
    pub of: Vec<(Owner, i64)>,
    pub since: Option<SystemTime>,
    pub until: Option<SystemTime>,
    /// Whether `has` needs what friends are and were called. Without that, it gets no names.
    pub by_name: bool,
    pub has: Has,
}

/// What VRX knew about an account's friends before it connects.
#[derive(Clone, Debug, Default)]
pub struct Before {
    /// The friends as they were last listed.
    pub listed: Vec<Listed>,
    /// The highest number that an entry has, whoever's it is.
    pub last: i64,
}

type Job = Box<dyn FnOnce(&mut Book) + Send>;
/// All of it happens, or nothing.
type Change = Box<dyn Fn(&Transaction<'_>) -> rusqlite::Result<()> + Send>;

/// What the user no longer wants to have.
#[derive(Clone, Debug)]
enum Gone {
    /// What friends of one account did of these kinds, up to this entry.
    Kinds {
        owner: Owner,
        kinds: Vec<&'static str>,
        last: i64,
    },
    /// The rooms one account was in. `at` is when the user said so, in seconds.
    Stays { owner: Owner, at: i64 },
    /// Everything until then, in seconds.
    Until { at: i64 },
    /// Everything there is, also who the friends were.
    All { at: i64 },
}

impl Gone {
    fn has(&self, owner: &Owner, entry: &Entry) -> bool {
        match self {
            Self::Kinds {
                owner: of,
                kinds,
                last,
            } => of == owner && entry.id <= *last && kinds.contains(&kind(&entry.event.what)),
            Self::Until { at } => seconds(entry.event.at) <= *at,
            Self::All { .. } => true,
            Self::Stays { .. } => false,
        }
    }

    /// Until when the rooms go that this account was in.
    fn stays_until(&self, owner: &Owner) -> Option<i64> {
        match self {
            Self::Until { at } => Some(*at),
            // The clock may have been ahead when the user was there.
            Self::All { .. } => Some(i64::MAX),
            Self::Stays { owner: of, .. } => (of == owner).then_some(i64::MAX),
            Self::Kinds { .. } => None,
        }
    }

    /// Until when the names go that friends of this account had.
    fn names_until(&self, owner: &Owner) -> Option<i64> {
        match self {
            Self::Until { at } => Some(*at),
            Self::All { .. } => Some(i64::MAX),
            Self::Kinds { .. } => self.clears(owner, RENAMED).then_some(i64::MAX),
            Self::Stays { .. } => None,
        }
    }

    /// When the user said that it goes since when this account's friends are friends, in
    /// seconds.
    fn clears_since(&self, owner: &Owner) -> Option<i64> {
        match self {
            Self::Kinds { last, .. } => self.clears(owner, ADDED).then_some(last / MICROSECONDS),
            Self::All { at } => Some(*at),
            Self::Until { .. } | Self::Stays { .. } => None,
        }
    }

    /// Whether everything of this kind goes that friends of this account did.
    fn clears(&self, owner: &Owner, kind: &'static str) -> bool {
        match self {
            Self::Kinds {
                owner: of, kinds, ..
            } => of == owner && kinds.contains(&kind),
            Self::All { .. } => true,
            Self::Until { .. } | Self::Stays { .. } => false,
        }
    }

    const fn has_friends(&self) -> bool {
        matches!(self, Self::All { .. })
    }

    fn delete(&self, all: &Transaction<'_>) -> rusqlite::Result<()> {
        match self {
            Self::Kinds { owner, kinds, last } => {
                for kind in kinds {
                    all.execute(
                        "DELETE FROM events
                         WHERE platform = :platform AND account = :account AND kind = :kind
                           AND id <= :last",
                        named_params! {
                            ":platform": owner.platform.info().acronym,
                            ":account": owner.account,
                            ":kind": kind,
                            ":last": last,
                        },
                    )?;
                }
                // What came after that is written after this. So all of it goes, whatever
                // time the clock said then or says now.
                let of = (owner.platform.info().acronym, &owner.account);
                if self.clears(owner, RENAMED) {
                    all.execute("DELETE FROM names WHERE platform = ?1 AND account = ?2", of)?;
                }
                if let Some(at) = self.clears_since(owner) {
                    all.execute(
                        "UPDATE friends SET since = NULL, first_seen = MAX(first_seen, ?3)
                         WHERE platform = ?1 AND account = ?2 AND since IS NOT NULL",
                        (of.0, of.1, at),
                    )?;
                }
            }
            Self::Stays { owner, at } => stays::delete(all, Some(owner), i64::MAX, *at)?,
            Self::Until { at } => {
                all.execute("DELETE FROM events WHERE at <= ?1", [at])?;
                all.execute("DELETE FROM names WHERE until <= ?1", [at])?;
                stays::let_go(all, *at)?;
            }
            Self::All { at } => {
                // The name of a game's log says when the user played. When rooms are saved
                // again, [`rooms`] passes over what is in one from before.
                all.execute_batch(
                    "DELETE FROM events; DELETE FROM names; DELETE FROM friends;
                     DELETE FROM logs",
                )?;
                stays::delete(all, None, i64::MAX, *at)?;
            }
        }
        Ok(())
    }
}

enum Write {
    Change(Change),
    Delete(Gone),
}

impl Write {
    fn run(&self, connection: &mut Connection) -> rusqlite::Result<()> {
        let all = connection.transaction()?;
        match self {
            Self::Change(change) => change(&all)?,
            Self::Delete(gone) => gone.delete(&all)?,
        }
        all.commit()
    }
}

/// What does not work with the file right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trouble {
    /// What happens now may be gone when VRX closes.
    Unsaved,
    /// The same, because the disk is full.
    Full,
    /// The file is from a newer VRX, and this one keeps its hands off it.
    Newer,
    /// The same, and what the user deleted is still in the file.
    Undeleted,
    /// The file works again, but something that happened since VRX started is not in it.
    Lost,
}

/// How the file is doing, for whoever draws the window.
#[derive(Clone)]
struct Health {
    is_failing: Arc<AtomicBool>,
    is_full: Arc<AtomicBool>,
    is_newer: Arc<AtomicBool>,
    keeps_deleted: Arc<AtomicBool>,
    has_lost: Arc<AtomicBool>,
    /// How many times the file worked again after it had not.
    mended: Arc<AtomicU64>,
    /// The new name of a damaged file that VRX set aside to begin a new one.
    set_aside: (Sender<String>, Receiver<String>),
}

impl Default for Health {
    fn default() -> Self {
        Self {
            is_failing: Arc::default(),
            is_full: Arc::default(),
            is_newer: Arc::default(),
            keeps_deleted: Arc::default(),
            has_lost: Arc::default(),
            mended: Arc::default(),
            set_aside: async_channel::unbounded(),
        }
    }
}

impl Health {
    fn begins_anew(&self, set_aside: String) {
        self.set_aside.0.try_send(set_aside).ok();
    }
}

/// The way to the file. Every copy leads to the same one.
#[derive(Clone)]
pub struct History {
    jobs: Sender<Job>,
    health: Health,
    deletions: Arc<AtomicU64>,
    /// How many times the rooms changed.
    rooms: Arc<AtomicU64>,
}

/// The most that waits for the disk to work again. The oldest is let go, but never
/// something to delete.
const UNWRITTEN_MOST: usize = 500;
/// How long VRX waits when another program has the file just now. Not longer, because whoever
/// quits VRX meanwhile waits, too. After that it tries again now and then.
const WAITS_FOR: Duration = Duration::from_secs(1);

/// What friends of an account are and were called. Of whoever is no friend anymore, only the
/// last thing they did says the last name. One look for each of them, however much it was.
const NAMES: &str = "
    SELECT id, name FROM friends WHERE platform = ?1 AND account = ?2 AND name != ''
    UNION SELECT friend, name FROM names WHERE platform = ?1 AND account = ?2 AND until > ?3
    UNION SELECT friend, name FROM events WHERE id IN (
        SELECT (SELECT MAX(id) FROM events
                WHERE platform = ?1 AND account = ?2 AND friend = renamed.friend)
        FROM (SELECT DISTINCT friend FROM names
              WHERE platform = ?1 AND account = ?2 AND until > ?3) AS renamed
    )";

/// When each friend of an account did the last thing. One look for each of them, however
/// much it was.
const LAST_TIMES: &str = "
    SELECT id, (SELECT at FROM events
                WHERE platform = ?1 AND account = ?2 AND friend = friends.id
                ORDER BY id DESC LIMIT 1) AS last
    FROM friends WHERE platform = ?1 AND account = ?2 AND last IS NOT NULL";

/// The open file.
struct Book {
    connection: Connection,
    /// Where it is. A history that ends with VRX is nowhere.
    file: Option<PathBuf>,
    /// The one from before was damaged. That happens once at most, or a broken disk would
    /// fill up with them.
    has_begun_anew: bool,
    /// The highest number an entry had when it was opened.
    last: i64,
    /// What did not work yet, the oldest first.
    unwritten: VecDeque<Write>,
    /// How long it waits for another program that has the file.
    waits_for: Duration,
    /// The file did not open, so all of this ends with VRX.
    is_lost: bool,
    /// What time it was at least, in seconds, and when VRX knew that. [`clock`] says how.
    time: Option<(Instant, i64)>,
    health: Health,
}

impl Book {
    /// Writes this after everything that did not work before. While the disk is
    /// full or something else has the file, it waits for the next time.
    fn write(&mut self, write: Write) {
        if self.is_lost && matches!(write, Write::Delete(_)) {
            self.health.keeps_deleted.store(true, Ordering::Relaxed);
        }
        self.unwritten.push_back(write);
        self.catch_up();
        let is_change = |write: &Write| matches!(write, Write::Change(_));
        let changes = self.unwritten.iter().filter(|one| is_change(one)).count();
        let mut too_many = changes.saturating_sub(UNWRITTEN_MOST);
        self.unwritten.retain(|write| {
            let goes = too_many > 0 && is_change(write);
            too_many -= usize::from(goes);
            !goes
        });
        if changes > UNWRITTEN_MOST {
            self.health.has_lost.store(true, Ordering::Relaxed);
        }
    }

    /// Tries again what did not work.
    fn catch_up(&mut self) {
        // Whoever kept the file the last time is not waited for again. Otherwise everything
        // that comes in until they let go of it would wait, one after the other.
        let was_failing = self.health.is_failing.load(Ordering::Relaxed);
        let was_full = self.health.is_full.load(Ordering::Relaxed);
        let waits_for = if was_failing {
            Duration::ZERO
        } else {
            self.waits_for
        };
        self.connection.busy_timeout(waits_for).ok();
        let mut left = VecDeque::new();
        let (mut fails, mut is_full) = (false, false);
        while let Some(next) = self.unwritten.pop_front() {
            let mut set_aside = None;
            let done = self.or_anew(&mut set_aside, |book| next.run(&mut book.connection));
            if let Some(name) = set_aside {
                self.health.begins_anew(name);
            }
            let Err(error) = done else {
                continue;
            };
            let has_no_room = error.sqlite_error_code() == Some(ErrorCode::DiskFull);
            let waits = passes(&error);
            // Until it works again, the log says it once.
            if !waits || !was_failing || has_no_room != was_full {
                logbook::write_why("The history could not be written", &error);
            }
            is_full |= has_no_room;
            fails = true;
            if waits || matches!(next, Write::Delete(_)) {
                left.push_back(next);
            } else {
                self.health.has_lost.store(true, Ordering::Relaxed);
            }
            if waits {
                break;
            }
        }
        left.append(&mut self.unwritten);
        self.unwritten = left;
        self.connection.busy_timeout(self.waits_for).ok();
        let health = &self.health;
        let is_over = |flag: &AtomicBool, now| flag.swap(now, Ordering::Relaxed) && !now;
        let mut works_again = is_over(&health.is_failing, fails || self.is_lost);
        if !self.is_lost {
            health.is_full.store(is_full, Ordering::Relaxed);
            works_again |= is_over(&health.keeps_deleted, self.gone().next().is_some());
        }
        if works_again {
            health.mended.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Does this. When the file turns out to be damaged, it is `set_aside`, and the same is
    /// done with a new one.
    fn or_anew<R>(
        &mut self,
        set_aside: &mut Option<String>,
        does: impl Fn(&mut Self) -> rusqlite::Result<R>,
    ) -> rusqlite::Result<R> {
        let done = does(self);
        if done.as_ref().is_err_and(damaged::is_damaged)
            && let Some(name) = self.begin_anew()
        {
            *set_aside = Some(name);
            return does(self);
        }
        done
    }

    /// Sets the damaged file aside and begins a new one. Gives back the name that the old
    /// one has now.
    fn begin_anew(&mut self) -> Option<String> {
        let file = self.file.clone().filter(|_| !self.has_begun_anew)?;
        self.has_begun_anew = true;
        // Nothing gets another name on Windows while it is open.
        self.connection = connect(None).ok()?.0;
        let name = damaged::set_aside(&file);
        let opened = if name.is_some() {
            connect_anew(&file)
        } else {
            connect(Some(&file))
        };
        match opened {
            Ok((connection, _)) => self.connection = connection,
            Err(error) => {
                logbook::write_why("The history cannot be saved", &error);
                self.is_lost = true;
            }
        }
        name
    }

    /// What the user deleted, and the file still has.
    fn gone(&self) -> impl Iterator<Item = &Gone> {
        self.unwritten.iter().filter_map(|write| match write {
            Write::Delete(gone) => Some(gone),
            Write::Change(_) => None,
        })
    }

    /// Until when the user deleted the names that friends of an account had, and the file
    /// still has them.
    fn names_wait_to_go(&self, owner: &Owner) -> i64 {
        let untils = self.gone().filter_map(|gone| gone.names_until(owner));
        untils.max().unwrap_or(i64::MIN)
    }

    /// The friends of an account as they were last listed.
    fn listed(&self, owner: &Owner) -> rusqlite::Result<Vec<Listed>> {
        if self.gone().any(Gone::has_friends) {
            return Ok(Vec::new());
        }
        let mut found = self.connection.prepare_cached(
            "SELECT id, name, missed FROM friends WHERE platform = :platform AND account = :account",
        )?;
        let of =
            named_params! { ":platform": owner.platform.info().acronym, ":account": owner.account };
        let listed = found.query_map(of, |row| {
            Ok(Listed {
                id: row.get(0)?,
                name: row.get(1)?,
                missed: row.get(2)?,
            })
        })?;
        listed.collect()
    }

    /// What friends of an account are called, and what they were called before.
    fn names(&self, owner: &Owner) -> rusqlite::Result<Names> {
        let mut names = Names::new();
        if self.gone().any(Gone::has_friends) {
            return Ok(names);
        }
        let mut found = self.connection.prepare_cached(NAMES)?;
        let until = self.names_wait_to_go(owner);
        let mut found = found.query((owner.platform.info().acronym, &owner.account, until))?;
        while let Some(row) = found.next()? {
            let friend = Key::new(owner.platform, &row.get::<_, String>(0)?);
            names.entry(friend).or_default().insert(row.get(1)?);
        }
        Ok(names)
    }

    /// When each friend of an account did the last thing.
    fn last_times(&self, owner: &Owner) -> rusqlite::Result<LastTimes> {
        if self.gone().next().is_some() {
            return Ok(LastTimes::new());
        }
        let mut found = self.connection.prepare_cached(LAST_TIMES)?;
        let of = (owner.platform.info().acronym, &owner.account);
        let found = found.query_map(of, |row| {
            let friend = Key::new(owner.platform, &row.get::<_, String>(0)?);
            Ok((friend, moment(row.get(1)?)))
        })?;
        found.collect()
    }

    /// Up to `most` entries that are like that, the newest first, without what the user
    /// deleted. It ends early when it is not to go on.
    fn entries(
        &self,
        owner: &Owner,
        wanted: &Wanted,
        most: usize,
        is_like: &dyn Fn(&Event) -> bool,
        goes_on: &dyn Fn() -> bool,
    ) -> rusqlite::Result<Vec<Entry>> {
        let mut found = self.connection.prepare_cached(
            "SELECT id, friend, name, kind, world, before, at FROM events
             WHERE platform = :platform AND account = :account
               AND (:friend IS NULL OR friend = :friend)
               AND (:before IS NULL OR id < :before)
               AND at >= :since AND at < :until
             ORDER BY id DESC",
        )?;
        let which = named_params! {
            ":platform": owner.platform.info().acronym,
            ":account": owner.account,
            ":friend": wanted.friend,
            ":before": wanted.before,
            ":since": wanted.since.map_or(i64::MIN, seconds),
            ":until": wanted.until.map_or(i64::MAX, seconds),
        };
        let entries = found.query_map(which, |row| entry(row, owner.platform))?;
        // One a newer VRX wrote is left out, not the rest with it.
        let entries = entries.take_while(|_| goes_on()).filter_map(Result::ok);
        let entries = entries.filter(|entry| is_like(&entry.event));
        let stays = |entry: &Entry| !self.gone().any(|gone| gone.has(owner, entry));
        Ok(entries.filter(stays).take(most).collect())
    }

    /// The newest of all accounts together, and what their friends are called.
    fn look_for(
        &self,
        what: &LookFor,
        most: usize,
        goes_on: &dyn Fn() -> bool,
    ) -> rusqlite::Result<(Vec<Entry>, Names)> {
        let mut names = Names::new();
        for (owner, _) in what.of.iter().filter(|_| what.by_name) {
            names.extend(self.names(owner)?);
        }
        let has = |event: &Event| (what.has)(event, &names);
        let mut found = Vec::new();
        for (owner, before) in &what.of {
            let wanted = Wanted {
                friend: None,
                before: Some(*before),
                since: what.since,
                until: what.until,
            };
            found.extend(self.entries(owner, &wanted, most, &has, goes_on)?);
        }
        found.sort_by_key(|entry| Reverse(entry.id));
        found.truncate(most);
        Ok((found, names))
    }

    /// Gives the room of what was deleted back to the disk. When that does not work, only
    /// the file stays larger.
    fn give_back(&mut self) {
        let give_back = || -> rusqlite::Result<()> {
            let connection = &self.connection;
            let free = "SELECT freelist_count > 0 FROM pragma_freelist_count";
            if connection.query_row(free, [], |row| row.get(0))? {
                // It gives back a page for every row that is read.
                let mut gives = connection.prepare("PRAGMA incremental_vacuum")?;
                let mut pages = gives.query([])?;
                while pages.next()?.is_some() {}
                // The file gets smaller once what is written beside it is in it.
                connection.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
            }
            Ok(())
        };
        if let Err(error) = give_back() {
            logbook::write_why("The history could not get smaller", &error);
        }
    }
}

/// Whether the same may work later.
fn passes(error: &rusqlite::Error) -> bool {
    let code = error.sqlite_error_code();
    code.is_some_and(|code| {
        matches!(
            code,
            ErrorCode::DatabaseBusy
                | ErrorCode::DatabaseLocked
                | ErrorCode::DiskFull
                | ErrorCode::SystemIoFailure
                | ErrorCode::CannotOpen
                | ErrorCode::ReadOnly
        )
    })
}

fn connect(file: Option<&Path>) -> rusqlite::Result<(Connection, i64)> {
    let connection = file.map_or_else(Connection::open_in_memory, |file| {
        // SQLite would leave it to the system who can read a new one. What it writes beside
        // the file is as private as that is.
        files::new_file(file).ok();
        Connection::open(file)
    });
    prepare(connection?)
}

/// Begins a new file in the place of a damaged one. That one knew what the user deleted,
/// and a game's log still has it. So nothing from before now is read from a log again.
fn connect_anew(file: &Path) -> rusqlite::Result<(Connection, i64)> {
    let mut opened = connect(Some(file))?;
    let all = opened.0.transaction()?;
    stays::forget_all_before(&all, seconds(SystemTime::now()))?;
    all.commit()?;
    Ok(opened)
}

/// Opens the file, or a new one when it is damaged. It is a history that ends with VRX
/// when there is no `file` or it does not open.
fn open(file: Option<&Path>, health: Health) -> rusqlite::Result<Book> {
    let mut opened = connect(file);
    let mut has_begun_anew = false;
    if let Some(file) = file
        && let Err(error) = &opened
        && damaged::is_damaged(error)
    {
        logbook::write_why("The history is damaged", error);
        if let Some(name) = damaged::set_aside(file) {
            has_begun_anew = true;
            health.begins_anew(name);
            opened = connect_anew(file);
        }
    }
    let ((connection, last), is_lost) = match opened {
        Ok(opened) => (opened, false),
        Err(error) => {
            logbook::write_why("The history cannot be saved", &error);
            let is_newer = error == rusqlite::Error::InvalidQuery;
            health.is_newer.store(is_newer, Ordering::Relaxed);
            let is_full = error.sqlite_error_code() == Some(ErrorCode::DiskFull);
            health.is_full.store(is_full, Ordering::Relaxed);
            (connect(None)?, true)
        }
    };
    health.is_failing.store(is_lost, Ordering::Relaxed);
    let mut book = Book {
        connection,
        file: file.filter(|_| !is_lost).map(Path::to_owned),
        has_begun_anew,
        last,
        unwritten: VecDeque::new(),
        waits_for: WAITS_FOR,
        is_lost,
        time: None,
        health,
    };
    // While nobody can write to the file, this waits, and all that is in it is there to read.
    let forget = |all: &Transaction<'_>| stays::forget_nothing_to_come(all);
    book.write(Write::Change(Box::new(forget)));
    Ok(book)
}

/// Gives back the highest number that an entry has, too. Without it, new entries
/// could get one that is taken.
fn prepare(mut connection: Connection) -> rusqlite::Result<(Connection, i64)> {
    // Nothing in the file changes before VRX knows that it is its own.
    if tables::look(&connection)? == 0 {
        // So that the file can get smaller again. Once it has tables, it is too late.
        connection.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
    }
    // A crash loses the last moments at most, never the file.
    connection.pragma_update(None, "journal_mode", "WAL")?;
    connection.pragma_update(None, "synchronous", "NORMAL")?;
    // On a Mac, what is written down is only on the disk with this.
    connection.pragma_update(None, "fullfsync", true)?;
    connection.pragma_update(None, "secure_delete", true)?;
    tables::bring_up_to_date(&mut connection)?;
    let flags = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC;
    connection
        .create_scalar_function("folded", 1, flags, |of| Ok(folded(of.get_raw(0).as_str()?)))?;
    let last = "SELECT COALESCE(MAX(id), 0) FROM events";
    let last = connection.query_row(last, [], |row| row.get(0))?;
    Ok((connection, last))
}

/// Forgets the oldest entries when there are more than this.
fn thin_out(all: &Transaction<'_>, most: i64) -> rusqlite::Result<()> {
    all.execute(
        "DELETE FROM events
         WHERE id <= (SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET ?1)",
        [most],
    )?;
    Ok(())
}

fn moment(at: i64) -> SystemTime {
    // A file from elsewhere can say anything.
    let since = Duration::from_secs(at.max(0).unsigned_abs());
    UNIX_EPOCH.checked_add(since).unwrap_or(UNIX_EPOCH)
}

fn seconds(at: SystemTime) -> i64 {
    let since = at.duration_since(UNIX_EPOCH).unwrap_or_default();
    i64::try_from(since.as_secs()).unwrap_or(i64::MAX)
}

/// The kinds that also say who a friend is, as [`learn`] keeps it.
const RENAMED: &str = "renamed";
const ADDED: &str = "added";

const fn kind(what: &Happening) -> &'static str {
    match what {
        Happening::Online(_) => "online",
        Happening::Offline => "offline",
        Happening::World(_) => "world",
        Happening::Renamed(_) => RENAMED,
        Happening::Added => ADDED,
        Happening::Removed => "removed",
    }
}

fn entry(row: &Row<'_>, platform: Platform) -> rusqlite::Result<Entry> {
    let kind: String = row.get("kind")?;
    // Where exactly somebody was is not saved, only the world's name.
    let visit = row.get::<_, Option<String>>("world")?;
    let visit = visit.map(|world| Visit {
        world_id: String::new(),
        world,
    });
    let what = match (kind.as_str(), visit) {
        ("online", visit) => Happening::Online(visit),
        ("offline", _) => Happening::Offline,
        ("world", visit) => Happening::World(visit.unwrap_or(Visit {
            world_id: String::new(),
            world: String::new(),
        })),
        ("renamed", _) => Happening::Renamed(row.get("before")?),
        ("added", _) => Happening::Added,
        ("removed", _) => Happening::Removed,
        _ => {
            let unknown = format!("kind {kind}").into();
            return Err(rusqlite::Error::FromSqlConversionFailure(
                0,
                Type::Text,
                unknown,
            ));
        }
    };
    Ok(Entry {
        id: row.get("id")?,
        event: Event {
            platform,
            friend_id: row.get("friend")?,
            name: row.get("name")?,
            what,
            at: moment(row.get("at")?),
        },
        nameless: None,
    })
}

fn save(all: &Transaction<'_>, owner: &Owner, entries: &[Entry]) -> rusqlite::Result<()> {
    for Entry { id, event, .. } in entries {
        let (world, before) = match &event.what {
            Happening::Online(Some(visit)) | Happening::World(visit) => {
                ((!visit.world.is_empty()).then_some(&visit.world), None)
            }
            Happening::Renamed(before) => (None, Some(before)),
            Happening::Online(None)
            | Happening::Offline
            | Happening::Added
            | Happening::Removed => (None, None),
        };
        all.prepare_cached(
            "INSERT OR IGNORE INTO events VALUES
             (:id, :platform, :account, :friend, :name, :kind, :world, :before, :at)",
        )?
        .execute(named_params! {
            ":id": id,
            ":platform": owner.platform.info().acronym,
            ":account": owner.account,
            ":friend": event.friend_id,
            ":name": event.name,
            ":kind": kind(&event.what),
            ":world": world,
            ":before": before,
            ":at": seconds(event.at),
        })?;
        learn(all, owner, event)?;
    }
    Ok(())
}

/// Keeps what an entry says about who a friend is.
fn learn(all: &Transaction<'_>, owner: &Owner, event: &Event) -> rusqlite::Result<()> {
    let (platform, account) = (owner.platform.info().acronym, &owner.account);
    let (friend, at) = (&event.friend_id, seconds(event.at));
    match &event.what {
        Happening::Renamed(before) => {
            all.prepare_cached("INSERT OR IGNORE INTO names VALUES (?1, ?2, ?3, ?4, ?5)")?
                .execute((platform, account, friend, before, at))?;
        }
        Happening::Added => {
            all.prepare_cached(
                "INSERT INTO friends VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)
                 ON CONFLICT DO UPDATE SET since = excluded.since",
            )?
            .execute((platform, account, friend, &event.name, at))?;
        }
        Happening::Online(_) | Happening::Offline | Happening::World(_) | Happening::Removed => {}
    }
    Ok(())
}

impl History {
    /// Without a `file`, everything is forgotten when VRX closes.
    pub fn open(file: Option<&Path>, cx: &App) -> Self {
        let (jobs, asked) = async_channel::unbounded::<Job>();
        let health = Health::default();
        let file = file.map(Path::to_owned);
        let its_health = health.clone();
        let work = cx
            .background_executor()
            .spawn_dedicated(move |_| async move {
                let mut book = match open(file.as_deref(), its_health) {
                    Ok(book) => book,
                    Err(error) => return logbook::write_why("There is no history", &error),
                };
                while let Ok(job) = asked.recv().await {
                    job(&mut book);
                }
            });
        work.detach();
        Self {
            jobs,
            health,
            deletions: Arc::default(),
            rooms: Arc::default(),
        }
    }

    /// The same, but it does not answer when pages read the rooms again.
    #[cfg(feature = "pretend")]
    pub fn silent(&self) -> Self {
        self.rooms_changed();
        Self {
            jobs: async_channel::unbounded().0,
            health: self.health.clone(),
            deletions: self.deletions.clone(),
            rooms: self.rooms.clone(),
        }
    }

    /// How many times something was deleted. An answer from before the last time may
    /// still have what is gone, so ask again.
    pub fn deletions(&self) -> u64 {
        self.deletions.load(Ordering::Relaxed)
    }

    /// How many times something changed about the rooms the user was in.
    pub fn rooms(&self) -> u64 {
        self.rooms.load(Ordering::Relaxed)
    }

    fn rooms_changed(&self) {
        self.rooms.fetch_add(1, Ordering::Relaxed);
    }

    /// What was read so far may be gone.
    pub fn everything_changed(&self) {
        self.deletions.fetch_add(1, Ordering::Relaxed);
        self.rooms_changed();
    }

    /// `None` when everything is saved.
    pub fn trouble(&self) -> Option<Trouble> {
        let is = |flag: &AtomicBool| flag.load(Ordering::Relaxed);
        let health = &self.health;
        [
            (is(&health.is_newer), Trouble::Newer),
            (is(&health.keeps_deleted), Trouble::Undeleted),
            (is(&health.is_failing) && is(&health.is_full), Trouble::Full),
            (is(&health.is_failing), Trouble::Unsaved),
            (is(&health.has_lost), Trouble::Lost),
        ]
        .into_iter()
        .find_map(|(is_so, trouble)| is_so.then_some(trouble))
    }

    /// How many times that was over. What goes wrong after that is something new.
    pub fn mended(&self) -> u64 {
        self.health.mended.load(Ordering::Relaxed)
    }

    /// Says how a damaged file is called now, each time that VRX sets one aside and begins
    /// a new one.
    pub fn set_aside(&self) -> Receiver<String> {
        self.health.set_aside.1.clone()
    }

    /// A file that somebody else has does not work right away, and not only after a while.
    #[cfg(test)]
    pub fn waits_for_nobody(&self) {
        let job = |book: &mut Book| book.waits_for = Duration::ZERO;
        self.jobs.try_send(Box::new(job)).unwrap();
    }

    /// Whether something waits to be written.
    pub fn is_behind(&self) -> bool {
        matches!(
            self.trouble(),
            Some(Trouble::Unsaved | Trouble::Full | Trouble::Undeleted)
        )
    }

    /// Tries again what could not be written. Call it now and then.
    pub fn retry(&self) {
        if self.is_behind() {
            self.jobs.try_send(Box::new(Book::catch_up)).ok();
        }
    }

    /// Gives the answer of `job`, or `None` when there is no history.
    fn answer<R: Send + 'static, J: FnOnce(&mut Book) -> R + Send + 'static>(
        &self,
        job: J,
    ) -> impl Future<Output = Option<R>> + Send + use<R, J> {
        let (say, hear) = async_channel::bounded(1);
        let job: Job = Box::new(move |book| {
            say.try_send(job(book)).ok();
        });
        // When it is not sent, neither is an answer.
        self.jobs.try_send(job).ok();
        async move { hear.recv().await.ok() }
    }

    /// Gives the answer of `read`, or `None` when the file did not work.
    fn read<R: Send + Sync + 'static>(
        &self,
        cx: &App,
        read: impl FnOnce(&Book) -> rusqlite::Result<R> + Send + 'static,
    ) -> Task<Option<R>> {
        let answer = self.answer(move |book| {
            let answer = read(book).inspect_err(|error| {
                logbook::write_why("The history could not be read", error);
            });
            answer.ok()
        });
        cx.background_executor()
            .spawn(async move { answer.await.flatten() })
    }

    fn write(&self, change: impl Fn(&Transaction<'_>) -> rusqlite::Result<()> + Send + 'static) {
        self.do_write(Write::Change(Box::new(change)));
    }

    fn do_write(&self, write: Write) {
        let deletes = matches!(write, Write::Delete(_));
        if deletes {
            self.everything_changed();
        }
        let job: Job = Box::new(move |book| {
            book.write(write);
            if deletes {
                book.give_back();
            }
        });
        self.jobs.try_send(job).ok();
    }

    /// Done when everything asked so far is, for when VRX closes. What did not work
    /// gets one more try, also if nobody knows yet that it did not.
    pub fn finish(&self, cx: &App) -> Task<Option<()>> {
        self.jobs.try_send(Box::new(Book::catch_up)).ok();
        self.read(cx, |_| Ok(()))
    }

    /// What there is to know before the account connects.
    pub fn before(&self, cx: &App, owner: &Owner) -> Task<Option<Before>> {
        let owner = owner.clone();
        self.read(cx, move |book| {
            // Without the friends VRX only does not know who is new.
            let listed = book.listed(&owner).unwrap_or_else(|error| {
                logbook::write_why("The list of friends could not be read", &error);
                Vec::new()
            });
            let last = book.last;
            Ok(Before { listed, last })
        })
    }

    pub fn list(&self, owner: &Owner, save: Vec<Listed>, forget: Vec<String>) {
        if save.is_empty() && forget.is_empty() {
            return;
        }
        let owner = owner.clone();
        let now = seconds(SystemTime::now());
        self.write(move |all| {
            let platform = owner.platform.info().acronym;
            for one in &save {
                all.prepare_cached(
                    "INSERT INTO friends
                     VALUES (:platform, :account, :id, :name, :missed, NULL, :now)
                     ON CONFLICT DO UPDATE SET name = excluded.name, missed = excluded.missed",
                )?
                .execute(named_params! {
                    ":platform": platform,
                    ":account": owner.account,
                    ":id": one.id,
                    ":name": one.name,
                    ":missed": one.missed,
                    ":now": now,
                })?;
            }
            for id in &forget {
                all.prepare_cached(
                    "DELETE FROM friends
                     WHERE platform = :platform AND account = :account AND id = :id",
                )?
                .execute(named_params! {
                    ":platform": platform,
                    ":account": owner.account,
                    ":id": id,
                })?;
            }
            Ok(())
        });
    }

    /// Saves what friends did.
    pub fn add(&self, owner: &Owner, entries: Vec<Entry>) {
        if entries.is_empty() {
            return;
        }
        let owner = owner.clone();
        self.write(move |all| save(all, &owner, &entries));
    }

    /// Saves the name of the world that entries without one were about.
    pub fn name_world(&self, owner: &Owner, entries: Vec<i64>, world: String) {
        if entries.is_empty() || world.is_empty() {
            return;
        }
        let owner = owner.clone();
        self.write(move |all| {
            for id in &entries {
                all.prepare_cached(
                    "UPDATE events SET world = :world
                     WHERE id = :id AND platform = :platform AND account = :account",
                )?
                .execute(named_params! {
                    ":world": world,
                    ":id": id,
                    ":platform": owner.platform.info().acronym,
                    ":account": owner.account,
                })?;
            }
            Ok(())
        });
    }

    /// Up to `most` entries, the newest first. `None` when the file did not say.
    pub fn entries(
        &self,
        cx: &App,
        owner: &Owner,
        wanted: Wanted,
        most: usize,
    ) -> Task<Option<Vec<Entry>>> {
        let owner = owner.clone();
        self.read(cx, move |book| {
            book.entries(&owner, &wanted, most, &|_| true, &|| true)
        })
    }

    /// Up to `most` entries of all these accounts, the newest first, and what their
    /// friends are called. `None` when the file did not say. Everything else waits for the
    /// file meanwhile, so it ends as soon as nobody waits for the answer.
    pub fn look_for(
        &self,
        cx: &App,
        what: LookFor,
        most: usize,
    ) -> Task<Option<(Vec<Entry>, Names)>> {
        let waits = Arc::new(());
        let whoever_waits = Arc::downgrade(&waits);
        let found = self.read(cx, move |book| {
            book.look_for(&what, most, &|| whoever_waits.strong_count() > 0)
        });
        cx.background_executor().spawn(async move {
            let found = found.await;
            drop(waits);
            found
        })
    }

    /// When each friend of these accounts did the last thing. `None` when the file did not
    /// say.
    pub fn last_times(&self, cx: &App, of: Vec<Owner>) -> Task<Option<LastTimes>> {
        self.read(cx, move |book| {
            let mut times = LastTimes::new();
            for owner in &of {
                times.extend(book.last_times(owner)?);
            }
            Ok(times)
        })
    }

    /// Forgets everything of these kinds that friends of one account did, up to the
    /// entry with this number.
    pub fn clear(&self, owner: &Owner, last: i64, is_gone: impl Fn(&Happening) -> bool) {
        let kinds = [
            Happening::Online(None),
            Happening::Offline,
            Happening::World(Visit {
                world_id: String::new(),
                world: String::new(),
            }),
            Happening::Renamed(String::new()),
            Happening::Added,
            Happening::Removed,
        ];
        let kinds = kinds.iter().filter(|one| is_gone(one)).map(kind);
        self.do_write(Write::Delete(Gone::Kinds {
            owner: owner.clone(),
            kinds: kinds.collect(),
            last,
        }));
    }

    /// Forgets the rooms one account was in.
    pub fn clear_stays(&self, owner: &Owner) {
        self.do_write(Write::Delete(Gone::Stays {
            owner: owner.clone(),
            at: seconds(SystemTime::now()),
        }));
    }

    /// What time tells what is too old, when this computer's clock says `now` and somebody
    /// else says what it was `told`. `None` while nobody ever did. Then nothing is too old.
    pub fn time_by(
        &self,
        now: SystemTime,
        told: Option<SystemTime>,
    ) -> impl Future<Output = Option<SystemTime>> + Send + use<> {
        let (now, told) = (seconds(now), told.map(seconds));
        let by = self.answer(move |book| {
            let by = book.goes_by(now, told);
            book.remember_time();
            by
        });
        async move { by.await.flatten().map(moment) }
    }

    /// Forgets what is older than the user wants, and worlds that VRX would ask
    /// about again anyway.
    pub fn tidy(&self, keep: KeepFor) {
        self.tidy_by(keep, Some(SystemTime::now()));
    }

    /// The same, by another time than the clock's. Without one, nothing is too old.
    pub fn tidy_by(&self, keep: KeepFor, by: Option<SystemTime>) {
        self.tidy_to(keep, by, EVENTS_MOST);
    }

    /// The same, with at most this many entries.
    fn tidy_to(&self, keep: KeepFor, by: Option<SystemTime>, most: i64) {
        let now = SystemTime::now();
        if keep == KeepFor::Session {
            // Whatever time it is. A log that a game wrote until now brings nothing back.
            let at = seconds(now);
            self.do_write(Write::Delete(Gone::All { at }));
        } else if let Some((days, by)) = keep.days().zip(by) {
            let at = seconds(by - Duration::from_secs(days * 24 * 60 * 60));
            self.do_write(Write::Delete(Gone::Until { at }));
        }
        let worlds = seconds(now - WORLD_CACHE);
        self.write(move |all| {
            all.execute("DELETE FROM worlds WHERE at <= ?1", [worlds])?;
            stays::forget_nothing_to_come(all)?;
            stays::thin_out(all)?;
            thin_out(all, most)
        });
        self.jobs.try_send(Box::new(Book::give_back)).ok();
    }

    /// What VRX knows about a world for less than a day.
    pub fn world(
        &self,
        cx: &App,
        platform: Platform,
        world_id: &str,
    ) -> Task<Option<Option<Known>>> {
        let world_id = world_id.to_owned();
        let oldest = seconds(SystemTime::now() - WORLD_CACHE);
        self.read(cx, move |book| {
            let mut found = book.connection.prepare_cached(
                "SELECT name, picture FROM worlds
                 WHERE platform = :platform AND id = :id AND at > :oldest",
            )?;
            let which = named_params! {
                ":platform": platform.info().acronym,
                ":id": world_id,
                ":oldest": oldest,
            };
            let known = found.query_row(which, |row| {
                Ok(Known {
                    world_id: world_id.clone(),
                    world: row.get(0)?,
                    picture: row.get(1)?,
                    people: None,
                    here: Vec::new(),
                })
            });
            known.optional()
        })
    }

    pub fn keep_world(&self, platform: Platform, known: &Known) {
        if known.world_id.is_empty() || known.world.is_empty() {
            return;
        }
        let known = known.clone();
        let at = seconds(SystemTime::now());
        self.write(move |all| {
            all.prepare_cached(
                "INSERT OR REPLACE INTO worlds VALUES (:platform, :id, :name, :picture, :at)",
            )?
            .execute(named_params! {
                ":platform": platform.info().acronym,
                ":id": known.world_id,
                ":name": known.world,
                ":picture": known.picture,
                ":at": at,
            })?;
            Ok(())
        });
    }
}

/// Numbers are microseconds, and times in the file are seconds.
const MICROSECONDS: i64 = 1_000_000;

/// Numbers entries, so that whatever happens later has a higher one, also after
/// VRX was closed.
#[derive(Default)]
pub struct Numbers(i64);

impl Numbers {
    /// The ones up to `last` are taken already. The clock may have been ahead
    /// then.
    pub fn go_on_after(&mut self, last: i64) {
        self.0 = self.0.max(last);
    }

    pub fn next(&mut self) -> i64 {
        let since = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let now = i64::try_from(since.as_micros()).unwrap_or(i64::MAX);
        self.0 = now.max(self.0.saturating_add(1));
        self.0
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use gpui::TestAppContext;
    use rusqlite::StatementStatus;

    use super::*;

    const PLATFORM: Platform = Platform::ALL[0];

    fn owner(account: &str) -> Owner {
        Owner {
            platform: PLATFORM,
            account: account.into(),
        }
    }

    fn visit(world: &str) -> Visit {
        Visit {
            world_id: String::new(),
            world: world.into(),
        }
    }

    /// Something Mica did this many days ago.
    fn did(id: i64, what: Happening, days: u64) -> Entry {
        let at = SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60 + 60);
        Entry {
            id,
            event: Event {
                platform: PLATFORM,
                friend_id: "mica".into(),
                name: "Mica".into(),
                what,
                at: UNIX_EPOCH + Duration::from_secs(seconds(at).unsigned_abs()),
            },
            nameless: None,
        }
    }

    /// Fills the first page of a table or an index with nonsense, in a file that nobody has
    /// open.
    pub fn damage(file: &Path, name: &str) {
        let (page, size): (i64, i64) = {
            let open = Connection::open(file).unwrap();
            let page =
                "SELECT rootpage, page_size FROM sqlite_master, pragma_page_size WHERE name = ?1";
            let page = open.query_row(page, [name], |row| Ok((row.get(0)?, row.get(1)?)));
            page.unwrap()
        };
        let mut all = fs::read(file).unwrap();
        let [from, until] = [page - 1, page].map(|page| usize::try_from(page * size).unwrap());
        all[from..until].fill(0xff);
        fs::write(file, all).unwrap();
    }

    fn get<R: Send + 'static>(cx: &mut TestAppContext, task: Task<R>) -> R {
        cx.run_until_parked();
        cx.foreground_executor().block_test(task)
    }

    fn all(cx: &mut TestAppContext, history: &History, of: &str) -> Vec<Entry> {
        let entries =
            cx.update(|cx| history.entries(cx, &owner(of), Wanted::default(), usize::MAX >> 1));
        get(cx, entries).unwrap()
    }

    #[test]
    fn everything_comes_back_after_vrx_was_closed() {
        let folder = std::env::temp_dir().join(format!("vrx-history-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("history.db");
        let mut cx = TestAppContext::single();
        let whats = [
            Happening::Online(None),
            Happening::Online(Some(visit("Harbor"))),
            Happening::World(visit("Garden")),
            Happening::World(visit("")),
            Happening::Renamed("Mika".into()),
            Happening::Added,
            Happening::Removed,
            Happening::Offline,
        ];
        let entries: Vec<_> = (1..)
            .zip(whats)
            .map(|(id, what)| did(id, what, 0))
            .collect();
        let listed = Listed {
            id: "mica".into(),
            name: "Mica".into(),
            missed: 1,
        };
        cx.update(|cx| {
            let history = History::open(Some(&file), cx);
            history.add(&owner("me"), entries.clone());
            history.list(&owner("me"), vec![listed.clone()], Vec::new());
        });
        cx.run_until_parked();

        let history = cx.update(|cx| History::open(Some(&file), cx));
        let mut found = all(&mut cx, &history, "me");
        found.reverse();
        assert_eq!(found, entries);
        let before = cx.update(|cx| history.before(cx, &owner("me")));
        let Before {
            listed: friends,
            last,
        } = get(&mut cx, before).unwrap();
        assert_eq!((friends, last), (vec![listed], 8));
        assert_eq!(history.trouble(), None);
        assert_eq!(all(&mut cx, &history, "somebody else"), []);
        drop(history);
        cx.run_until_parked();
        fs::remove_dir_all(folder).ok();
    }

    #[test]
    fn what_is_too_old_or_cleared_is_gone() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let entries = vec![
            did(1, Happening::Offline, 100),
            did(2, Happening::Offline, 40),
            did(3, Happening::Added, 40),
            did(4, Happening::Offline, 1),
        ];
        history.add(&owner("me"), entries);
        history.add(&owner("other"), vec![did(5, Happening::Offline, 1)]);
        let ids = |cx: &mut TestAppContext, of: &str| -> Vec<i64> {
            let entries = all(cx, &history, of);
            entries.iter().map(|entry| entry.id).collect()
        };
        history.tidy(KeepFor::Forever);
        assert_eq!(ids(&mut cx, "me"), [4, 3, 2, 1]);
        history.tidy(KeepFor::Quarter);
        assert_eq!(ids(&mut cx, "me"), [4, 3, 2]);
        let is_offline = |what: &Happening| *what == Happening::Offline;
        history.clear(&owner("me"), 3, is_offline);
        assert_eq!(ids(&mut cx, "me"), [4, 3], "that one came later");
        history.clear(&owner("me"), 4, is_offline);
        assert_eq!(ids(&mut cx, "me"), [3]);
        assert_eq!(ids(&mut cx, "other"), [5], "another account keeps its own");
        history.tidy(KeepFor::Session);
        assert_eq!(ids(&mut cx, "other"), Vec::<i64>::new());
    }

    #[test]
    fn a_search_knows_what_friends_are_and_were_called() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let me = owner("me");
        let did = |id, name: &str, what| {
            let mut entry = did(id, what, 0);
            entry.event.name = name.into();
            entry
        };
        let entries = vec![
            did(1, "Rin", Happening::Offline),
            did(2, "Mika", Happening::Renamed("Rin".into())),
            did(3, "Mica", Happening::Renamed("Mika".into())),
        ];
        history.add(&me, entries);
        let names = |cx: &mut TestAppContext| {
            let what = LookFor {
                of: vec![(owner("me"), 3), (owner("other"), 3)],
                since: None,
                until: None,
                by_name: true,
                has: Box::new(|event, names| {
                    let who = Key::new(event.platform, &event.friend_id);
                    names.get(&who).is_some_and(|names| names.contains("Mica"))
                }),
            };
            let found = cx.update(|cx| history.look_for(cx, what, 9));
            let (found, names) = get(cx, found).unwrap();
            let names = names.into_values().flatten().collect::<Vec<_>>();
            (found.len(), names.join(" "))
        };
        // Also of somebody who is on no list anymore.
        assert_eq!(names(&mut cx), (2, "Mica Mika Rin".into()));
        history.tidy(KeepFor::Session);
        assert_eq!(names(&mut cx), (0, String::new()));
    }

    /// Nobody who changed their name once makes every search slow.
    #[test]
    fn names_take_no_longer_with_more_entries() {
        let mut book = open(None, Health::default()).unwrap();
        let mut last = 0;
        let mut steps = |more: i64| {
            let all = book.connection.transaction().unwrap();
            let offline = (last + 1..=last + more).map(|id| did(id, Happening::Offline, 0));
            let renamed = did(last + more + 1, Happening::Renamed("Mika".into()), 0);
            let entries: Vec<_> = offline.chain([renamed]).collect();
            save(&all, &owner("me"), &entries).unwrap();
            all.commit().unwrap();
            last += more + 1;
            let names = book.names(&owner("me")).unwrap();
            let names: Vec<_> = names.into_values().flatten().collect();
            assert_eq!(names, ["Mica", "Mika"]);
            let asked = book.connection.prepare_cached(NAMES).unwrap();
            asked.reset_status(StatementStatus::VmStep)
        };
        let (few, many) = (steps(1), steps(2_000));
        assert!(few > 0 && many < few * 2, "{few}, then {many}");
    }

    #[test]
    fn the_last_time_of_every_friend_takes_one_look() {
        let mut book = open(None, Health::default()).unwrap();
        let listed = "INSERT INTO friends VALUES (?1, 'me', ?2, ?2, 0, NULL, 0)";
        for friend in ["busy", "quiet", "never"] {
            let of = (PLATFORM.info().acronym, friend);
            book.connection.execute(listed, of).unwrap();
        }
        let did = |id, friend: &str| {
            let mut entry = did(id, Happening::Offline, 0);
            entry.event.friend_id = friend.into();
            entry.event.at = moment(id);
            entry
        };
        let mut last = 0;
        let mut steps = |more: i64| {
            let all = book.connection.transaction().unwrap();
            let busy = (last + 1..=last + more).map(|id| did(id, "busy"));
            // Somebody who is no friend is on no list to put in order.
            let entries: Vec<_> = busy.chain([did(-1, "quiet"), did(-2, "gone")]).collect();
            save(&all, &owner("me"), &entries).unwrap();
            all.commit().unwrap();
            last += more;
            let times = book.last_times(&owner("me")).unwrap();
            let expected = [("busy", last), ("quiet", -1)];
            let expected = expected.map(|(who, at)| (Key::new(PLATFORM, who), moment(at)));
            assert_eq!(times, LastTimes::from(expected));
            assert!(book.last_times(&owner("other")).unwrap().is_empty());
            let asked = book.connection.prepare_cached(LAST_TIMES).unwrap();
            asked.reset_status(StatementStatus::VmStep)
        };
        let (few, many) = (steps(1), steps(2_000));
        assert!(few > 0 && many < few * 2, "{few}, then {many}");
    }

    #[test]
    fn the_oldest_entries_go_when_there_are_too_many() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let entries = (1..=5).map(|id| did(id, Happening::Offline, 0));
        history.add(&owner("me"), entries.collect());
        for (most, left) in [(5, 5), (9, 5), (3, 3)] {
            history.tidy_to(KeepFor::Forever, None, most);
            let found = all(&mut cx, &history, "me");
            assert_eq!((found.len(), found[0].id), (left, 5));
        }
    }

    #[test]
    fn the_file_gets_smaller_when_something_is_deleted() {
        let folder = std::env::temp_dir().join(format!("vrx-smaller-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(Some(&folder.join("history.db")), cx));
        let entries = (1..=20_000).map(|id| did(id, Happening::Offline, 0));
        history.add(&owner("me"), entries.collect());
        let mut size = || {
            let done = cx.update(|cx| history.finish(cx));
            get(&mut cx, done).unwrap();
            // With whatever is written beside it. On Windows, a folder says an old size of
            // a file that is open, so this asks the file.
            let files = fs::read_dir(&folder).unwrap();
            let sizes = files.map(|file| fs::metadata(file.unwrap().path()).unwrap().len());
            sizes.sum::<u64>()
        };
        let full = size();
        history.tidy(KeepFor::Session);
        let empty = size();
        assert!(empty * 5 < full, "{empty} of {full}");
        drop(history);
        cx.run_until_parked();
        fs::remove_dir_all(folder).ok();
    }

    #[test]
    fn pages_follow_each_other_and_worlds_get_their_name() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let entries = (1..=5).map(|id| did(id, Happening::World(visit("")), 0));
        history.add(&owner("me"), entries.collect());
        history.name_world(&owner("other"), vec![2, 3], "Garden".into());
        history.name_world(&owner("me"), vec![2, 3], "Harbor".into());
        let wanted = |friend: Option<&str>, before| Wanted {
            friend: friend.map(str::to_owned),
            before,
            ..Wanted::default()
        };
        let page = cx.update(|cx| history.entries(cx, &owner("me"), wanted(None, Some(4)), 2));
        let page = get(&mut cx, page).unwrap();
        assert_eq!(
            page.iter().map(|entry| entry.id).collect::<Vec<_>>(),
            [3, 2]
        );
        for entry in page {
            assert_eq!(entry.event.what, Happening::World(visit("Harbor")));
        }
        let of = cx.update(|cx| history.entries(cx, &owner("me"), wanted(Some("iris"), None), 9));
        assert_eq!(get(&mut cx, of), Some(vec![]));
    }

    #[test]
    fn a_search_goes_back_to_the_beginning() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let harbor = |id, days| did(id, Happening::World(visit("Harbor")), days);
        let entries = vec![harbor(1, 9), did(2, Happening::Offline, 8), harbor(3, 2)];
        history.add(&owner("me"), entries);
        history.add(&owner("too"), vec![harbor(4, 1), harbor(5, 0)]);
        history.add(&owner("other"), vec![harbor(6, 0)]);
        let mut find = |days: Option<u64>, most| {
            let ago = |days| SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60);
            let what = LookFor {
                of: vec![(owner("me"), 9), (owner("too"), 5)],
                since: days.map(ago),
                until: Some(ago(1)),
                by_name: false,
                has: Box::new(|event, _| matches!(event.what, Happening::World(_))),
            };
            let found = cx.update(|cx| history.look_for(cx, what, most));
            let found = get(&mut cx, found).unwrap();
            found.0.iter().map(|entry| entry.id).collect::<Vec<_>>()
        };
        assert_eq!(find(None, 9), [4, 3, 1]);
        assert_eq!(find(None, 2), [4, 3]);
        assert_eq!(find(Some(5), 9), [4, 3]);
    }

    #[test]
    fn a_search_ends_when_nobody_waits_for_it() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let entries = (1..=9).map(|id| did(id, Happening::Offline, 0)).collect();
        history.add(&owner("me"), entries);
        let looked_at = Arc::new(AtomicU64::new(0));
        let search = || {
            let looked_at = looked_at.clone();
            LookFor {
                of: vec![(owner("me"), 99)],
                since: None,
                until: None,
                by_name: false,
                has: Box::new(move |_, _| {
                    looked_at.fetch_add(1, Ordering::Relaxed);
                    false
                }),
            }
        };
        let all = cx.update(|cx| history.look_for(cx, search(), 1));
        assert_eq!(get(&mut cx, all).unwrap().0, []);
        assert_eq!(looked_at.swap(0, Ordering::Relaxed), 9);

        drop(cx.update(|cx| history.look_for(cx, search(), 1)));
        cx.run_until_parked();
        assert_eq!(looked_at.load(Ordering::Relaxed), 0);

        // It can end in the middle, too.
        let (look, so_far) = (search(), looked_at.clone());
        let some = cx.update(|cx| {
            history.read(cx, move |book| {
                book.look_for(&look, 1, &|| so_far.load(Ordering::Relaxed) < 3)
            })
        });
        assert_eq!(get(&mut cx, some).unwrap().0, []);
        assert_eq!(looked_at.load(Ordering::Relaxed), 3);
    }

    #[test]
    fn a_world_is_known_for_a_while() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let known = Known {
            world_id: "wrld-1".into(),
            world: "Harbor".into(),
            picture: Some("https://example.com/harbor.png".into()),
            people: None,
            here: Vec::new(),
        };
        history.keep_world(PLATFORM, &known);
        let found = cx.update(|cx| history.world(cx, PLATFORM, "wrld-1"));
        assert_eq!(get(&mut cx, found), Some(Some(known)));
        let found = cx.update(|cx| history.world(cx, PLATFORM, "wrld-2"));
        assert_eq!(get(&mut cx, found), Some(None));
    }

    #[test]
    fn a_shorter_time_deletes_and_a_longer_one_does_not() {
        for (index, keep) in KeepFor::ALL.iter().enumerate() {
            for (other, before) in KeepFor::ALL.iter().enumerate() {
                assert_eq!(keep.deletes(*before), index < other);
            }
        }
        let mut numbers = Numbers::default();
        let (first, second) = (numbers.next(), numbers.next());
        assert!(first < second);
        // The clock was ahead when these were given.
        numbers.go_on_after(i64::MAX - 5);
        assert_eq!(numbers.next(), i64::MAX - 4);
    }

    /// Somebody else has the file, and gives it back.
    struct Locked {
        folder: std::path::PathBuf,
        other: Connection,
        book: Book,
    }

    impl Locked {
        fn new(name: &str) -> Self {
            let name = format!("vrx-{name}-{}", std::process::id());
            let folder = std::env::temp_dir().join(name);
            fs::create_dir_all(&folder).unwrap();
            let file = folder.join("history.db");
            let mut book = open(Some(&file), Health::default()).unwrap();
            book.waits_for = Duration::ZERO;
            let other = Connection::open(&file).unwrap();
            other.execute_batch("BEGIN IMMEDIATE").unwrap();
            Self {
                folder,
                other,
                book,
            }
        }

        fn unlock(&self) {
            self.other.execute_batch("COMMIT").unwrap();
        }

        fn is_failing(&self) -> bool {
            self.book.health.is_failing.load(Ordering::Relaxed)
        }

        fn has_lost(&self) -> bool {
            self.book.health.has_lost.load(Ordering::Relaxed)
        }

        fn keeps_deleted(&self) -> bool {
            self.book.health.keeps_deleted.load(Ordering::Relaxed)
        }

        fn count(&self, table: &str) -> i64 {
            let count = format!("SELECT COUNT(*) FROM {table}");
            let count = self.book.connection.query_row(&count, [], |row| row.get(0));
            count.unwrap()
        }
    }

    impl Drop for Locked {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.folder).ok();
        }
    }

    fn add_world(id: i64) -> Write {
        Write::Change(Box::new(move |all| {
            all.execute("INSERT INTO worlds VALUES ('', ?1, '', NULL, 0)", [id])?;
            Ok(())
        }))
    }

    #[test]
    fn what_cannot_be_written_is_written_later() {
        let mut locked = Locked::new("later");
        locked.book.write(add_world(1));
        locked.book.write(add_world(2));
        assert_eq!(
            (locked.count("worlds"), locked.book.unwritten.len()),
            (0, 2)
        );
        assert!(locked.is_failing() && !locked.keeps_deleted());
        locked.unlock();
        locked.book.catch_up();
        assert!(!locked.has_lost());
        // One that can never work keeps nobody waiting.
        let nonsense = |all: &Transaction<'_>| all.execute_batch("nonsense");
        locked.book.write(Write::Change(Box::new(nonsense)));
        assert_eq!(
            (locked.count("worlds"), locked.book.unwritten.len()),
            (2, 0)
        );
        locked.book.catch_up();
        assert!(!locked.is_failing() && locked.has_lost());

        // One of a newer VRX stays as it is, down to the last byte.
        let file = locked.folder.join("newer.db");
        drop(open(Some(&file), Health::default()).unwrap());
        let newer = Connection::open(&file).unwrap();
        newer.pragma_update(None, "journal_mode", "DELETE").unwrap();
        newer.pragma_update(None, "user_version", 99).unwrap();
        drop(newer);
        let before = fs::read(&file).unwrap();
        let mut book = open(Some(&file), Health::default()).unwrap();
        assert!(book.is_lost && book.health.is_failing.load(Ordering::Relaxed));
        book.write(Write::Delete(Gone::Until { at: 0 }));
        assert!(book.health.is_newer.load(Ordering::Relaxed));
        let keeps_deleted = &book.health.keeps_deleted;
        assert!(keeps_deleted.load(Ordering::Relaxed), "it may have some");
        drop(book);
        assert_eq!(fs::read(&file).unwrap(), before);
    }

    /// Whatever is wrong with a file, it stays under another name, and a new one begins.
    #[test]
    fn a_damaged_file_is_set_aside() {
        let folder = std::env::temp_dir().join(format!("vrx-damaged-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("history.db");
        let whole = || {
            let mut book = open(Some(&file), Health::default()).unwrap();
            book.write(add_world(1));
            drop(book);
            fs::read(&file).unwrap()
        };
        let whole = whole();
        let half = whole[..whole.len() / 2].to_vec();
        let mut wiped = whole.clone();
        wiped[..4096].fill(0);
        let theirs = {
            let theirs = Connection::open(folder.join("theirs.db")).unwrap();
            let some = format!(
                "CREATE TABLE theirs (it TEXT); PRAGMA user_version = {}",
                tables::VERSION
            );
            theirs.execute_batch(&some).unwrap();
            drop(theirs);
            fs::read(folder.join("theirs.db")).unwrap()
        };
        let mut names = vec!["history.damaged.db".to_owned()];
        names.extend((2..=5).map(|number| format!("history.damaged-{number}.db")));
        for (damaged, name) in [
            b"not a history".to_vec(),
            half,
            wiped,
            vec![0; 8192],
            theirs,
        ]
        .into_iter()
        .zip(names)
        {
            fs::write(&file, &damaged).unwrap();
            fs::write(folder.join("history.db-wal"), "more").unwrap();
            let health = Health::default();
            let mut book = open(Some(&file), health.clone()).unwrap();
            assert_eq!(health.set_aside.1.try_recv(), Ok(name.clone()));
            assert_eq!(fs::read(folder.join(&name)).unwrap(), damaged, "{name}");
            book.write(add_world(1));
            assert!(!book.is_lost && !health.is_failing.load(Ordering::Relaxed));
            drop(book);
            // The new one is right from now on.
            let book = open(Some(&file), health.clone()).unwrap();
            assert!(!book.is_lost && health.set_aside.1.is_empty());
            let worlds = "SELECT COUNT(*) FROM worlds";
            let worlds = book.connection.query_row(worlds, [], |row| row.get(0));
            assert_eq!(worlds, Ok(1));
        }
        fs::remove_dir_all(folder).unwrap();
    }

    /// Some damage shows only when VRX writes there.
    #[test]
    fn damage_that_shows_later_loses_nothing_that_happens_from_then_on() {
        let folder = std::env::temp_dir().join(format!("vrx-shows-later-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("history.db");
        drop(open(Some(&file), Health::default()).unwrap());
        damage(&file, "worlds");
        let health = Health::default();
        let mut book = open(Some(&file), health.clone()).unwrap();
        assert!(health.set_aside.1.is_empty());
        book.write(add_world(1));
        assert_eq!(
            health.set_aside.1.try_recv(),
            Ok("history.damaged.db".into())
        );
        let worlds = "SELECT COUNT(*) FROM worlds";
        let count = |book: &Book| book.connection.query_row(worlds, [], |row| row.get(0));
        assert_eq!(count(&book), Ok(1));
        assert!(!health.is_failing.load(Ordering::Relaxed));
        // When the disk breaks every file, VRX does not fill it up.
        drop(book);
        damage(&file, "worlds");
        let mut book = open(Some(&file), health.clone()).unwrap();
        book.has_begun_anew = true;
        book.write(add_world(2));
        assert!(health.is_failing.load(Ordering::Relaxed));
        assert!(health.set_aside.1.is_empty());
        drop(book);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn it_says_why_nothing_is_saved() {
        let mut cx = TestAppContext::single();
        let history = cx.update(|cx| History::open(None, cx));
        let is_full = history.answer(|book| {
            let most = book.connection.pragma_update(None, "max_page_count", 1);
            book.write(Write::Change(Box::new(|all| {
                all.execute_batch(
                    "WITH RECURSIVE one(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM one LIMIT 9999)
                     INSERT INTO worlds SELECT 'P', id, id, NULL, 5 FROM one",
                )
            })));
            most
        });
        cx.run_until_parked();
        cx.foreground_executor()
            .block_test(is_full)
            .unwrap()
            .unwrap();
        assert_eq!(history.trouble(), Some(Trouble::Full));
        history.health.is_full.store(false, Ordering::Relaxed);
        assert_eq!(history.trouble(), Some(Trouble::Unsaved));
        assert!(history.is_behind());
        history.health.is_newer.store(true, Ordering::Relaxed);
        assert_eq!(history.trouble(), Some(Trouble::Newer));
        assert!(!history.is_behind(), "waiting does not help");
        get(&mut cx, Task::ready(()));
    }

    /// What was saved is there to read, and what has to be written waits.
    #[test]
    fn a_file_that_nobody_can_write_to_can_be_read() {
        let folder = std::env::temp_dir().join(format!("vrx-read-only-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("history.db");
        let mut book = open(Some(&file), Health::default()).unwrap();
        let entry = did(1, Happening::Offline, 0);
        book.write(Write::Change(Box::new(move |all| {
            save(all, &owner("me"), std::slice::from_ref(&entry))?;
            // The clock was ahead when somebody deleted something.
            all.execute("INSERT INTO forgotten VALUES ('', '', ?1)", [i64::MAX])?;
            Ok(())
        })));
        drop(book);
        let may_write = |may| {
            // Those that are written beside it get the same mark.
            for file in fs::read_dir(&folder).unwrap() {
                let file = file.unwrap();
                let mut allowed = file.metadata().unwrap().permissions();
                allowed.set_readonly(!may);
                fs::set_permissions(file.path(), allowed).unwrap();
            }
        };
        may_write(false);
        let book = open(Some(&file), Health::default()).unwrap();
        let found = book.entries(&owner("me"), &Wanted::default(), 9, &|_| true, &|| true);
        assert_eq!((found.unwrap().len(), book.is_lost), (1, false));
        assert!(book.health.is_failing.load(Ordering::Relaxed));

        drop(book);
        may_write(true);
        let book = open(Some(&file), Health::default()).unwrap();
        assert!(!book.health.is_failing.load(Ordering::Relaxed));
        let to_come = "SELECT COUNT(*) FROM forgotten WHERE at = ?1";
        let to_come = book
            .connection
            .query_row(to_come, [i64::MAX], |row| row.get(0));
        assert_eq!(to_come, Ok(0));
        drop(book);
        fs::remove_dir_all(folder).unwrap();
    }

    /// Somebody else has the file while VRX closes, and gives it back in between.
    #[test]
    fn closing_tries_once_more() {
        let mut cx = TestAppContext::single();
        let locked = Locked::new("closing");
        locked.unlock();
        let file = locked.folder.join("history.db");
        let history = cx.update(|cx| History::open(Some(&file), cx));
        history.add(&owner("me"), vec![did(1, Happening::Offline, 0)]);
        assert_eq!(all(&mut cx, &history, "me").len(), 1);

        let does = |job: Job| history.jobs.try_send(job).unwrap();
        let (lock, unlock) = (Connection::open(&file).unwrap(), "COMMIT");
        lock.execute_batch("BEGIN IMMEDIATE").unwrap();
        history.waits_for_nobody();
        history.clear(&owner("me"), 1, |_| true);
        does(Box::new(move |_| lock.execute_batch(unlock).unwrap()));
        let finished = cx.update(|cx| history.finish(cx));
        assert_eq!(get(&mut cx, finished), Some(()));
        assert_eq!(locked.count("events"), 0);
        drop(history);
        cx.run_until_parked();
    }

    /// Otherwise VRX could need minutes to end, after a lot came in meanwhile.
    #[test]
    fn whoever_keeps_the_file_is_waited_for_once() {
        let mut locked = Locked::new("keeps");
        let waits = WAITS_FOR / 5;
        locked.book.waits_for = waits;
        let mended = |locked: &Locked| locked.book.health.mended.load(Ordering::Relaxed);
        let began = Instant::now();
        for id in 0..20 {
            locked.book.write(add_world(id));
        }
        let waited = began.elapsed();
        assert!(locked.is_failing() && waited >= waits / 2, "{waited:?}");
        assert!(waited < 10 * waits, "{waited:?}");
        assert_eq!(mended(&locked), 0);
        locked.unlock();
        locked.book.catch_up();
        locked.book.catch_up();
        assert!(!locked.is_failing() && locked.count("worlds") == 20);
        assert_eq!(mended(&locked), 1);
    }

    /// Nobody sees it anymore from the moment it is deleted, and it goes however
    /// much else waits.
    #[test]
    fn what_was_deleted_never_comes_back() {
        let mut locked = Locked::new("deleted");
        locked.unlock();
        let me = owner("me");
        let entries = (1..=6).map(|id| {
            let is_even = id % 2 == 0;
            let what = if is_even {
                Happening::Offline
            } else {
                Happening::Added
            };
            did(id, what, 0)
        });
        for entry in entries {
            let me = me.clone();
            locked.book.write(Write::Change(Box::new(move |all| {
                save(all, &me, std::slice::from_ref(&entry))
            })));
        }
        locked.other.execute_batch("BEGIN IMMEDIATE").unwrap();
        locked.book.write(Write::Delete(Gone::Kinds {
            owner: me.clone(),
            kinds: vec![kind(&Happening::Offline)],
            last: 4,
        }));
        for id in (0..).take(UNWRITTEN_MOST + 1) {
            locked.book.write(add_world(id));
        }
        assert_eq!(locked.book.unwritten.len(), UNWRITTEN_MOST + 1);
        assert!(locked.keeps_deleted());
        let ids = |book: &Book, most| -> Vec<i64> {
            let found = book
                .entries(&me, &Wanted::default(), most, &|_| true, &|| true)
                .unwrap();
            found.iter().map(|entry| entry.id).collect()
        };
        assert_eq!(locked.count("events"), 6);
        assert_eq!(ids(&locked.book, 9), [6, 5, 3, 1]);
        assert_eq!(ids(&locked.book, 3), [6, 5, 3], "a page is still a page");
        locked.unlock();
        locked.book.catch_up();
        assert!(!locked.is_failing() && !locked.keeps_deleted());
        assert_eq!(locked.count("events"), 4);
        assert_eq!(ids(&locked.book, 9), [6, 5, 3, 1]);
    }
}
