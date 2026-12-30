//! Brings along what another app on this computer kept: since when friends are friends,
//! their earlier names, the rooms the user was in and who was there. It knows the file
//! of VRCX, the app that most people have such a history with.
//!
//! Only when the user presses for it. Nothing is written to that app's folder: VRX
//! copies the file, reads its copy and deletes that. What VRX knows already stays as it
//! is, so the same history twice changes nothing.

use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    mem,
    path::{Path, PathBuf},
    slice,
    time::SystemTime,
};

use gpui::{App, Task};
use jiff::Timestamp;
use rusqlite::{
    Connection, OpenFlags, OptionalExtension, Row, Transaction, config::DbConfig, limits::Limit,
};
use vrx_platforms::Stop;

use super::{
    Book, History, Owner,
    copies::{BRINGING, LARGEST},
    seconds,
    stays::{STAYS_MOST, add_met},
};
use crate::{files, logbook};

/// What was brought along.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Brought {
    pub rooms: usize,
    /// How many friends VRX now knows since when they are one.
    pub friends: usize,
    pub names: usize,
    /// Some is from before the time the user wants to keep.
    pub has_older: bool,
    /// Some rooms may be from another account of the user, and were left out.
    pub has_others: bool,
}

/// Why nothing was, or not everything.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotBrought {
    /// That app is not on this computer.
    NotFound,
    /// It is open, so its file may change at any moment.
    IsOpen,
    /// It never saw this account.
    NoHistory,
    Failed,
}

/// What to bring along, and from where.
#[derive(Clone, Debug)]
pub struct Bringing {
    /// The other app's file. It is only read.
    pub from: PathBuf,
    /// VRX's own folder. A copy of that file is there for a while.
    pub home: PathBuf,
    /// Names a room as VRX does.
    pub room: fn(&str) -> Option<String>,
    /// Nothing from before this.
    pub since: Option<SystemTime>,
    /// The user signs out, or nothing is to be saved anymore.
    pub stop: Stop,
}

/// How many rows VRX looks at before it saves, and before it looks whether it is to
/// stop.
const ROWS: usize = 2_000;
/// The most rows of each kind. The newest count.
const FRIENDS_MOST: i64 = 200_000;
const PEOPLE_MOST: i64 = 3_000_000;
/// The most people of one room, each time they came, and how many of all rooms wait
/// until they are saved.
const IN_ROOM_MOST: usize = 5_000;
/// The most times the user came to the same room without having been in another.
const TIMES_MOST: usize = 100;
const WAIT_MOST: usize = 20_000;
/// No room and no name is longer, in bytes.
const LONGEST: usize = 2_048;
const LONGEST_NAME: usize = 256;
/// A file where anything is longer than this is not what it says.
const LONGEST_VALUE: i32 = 16 * 1024 * 1024;
/// The same room so soon before or after is the same stay, when VRX has it from a log of the
/// user's own. Two apps do not write down the same moment.
const SAME_WITHIN: i64 = 60;
/// Nobody stays in one room for longer, in seconds. VRX does not look further back for a stay
/// that it has already.
const STAYS_WITHIN: i64 = 7 * 24 * 60 * 60;
/// The same for a name, which one app may notice much later than the other.
const SAME_NAME_WITHIN: i64 = 24 * 60 * 60;

const FRIEND_LOG: &str = "_friend_log_history";
const ROOMS: &str = "gamelog_location";
const PEOPLE: &str = "gamelog_join_leave";

impl From<rusqlite::Error> for NotBrought {
    fn from(error: rusqlite::Error) -> Self {
        logbook::write_why("The history of another app could not be read", &error);
        Self::Failed
    }
}

impl From<io::Error> for NotBrought {
    fn from(error: io::Error) -> Self {
        logbook::write_why("The history of another app could not be read", &error);
        Self::Failed
    }
}

/// Copies the file as it is. When the other app may still write to it, it does not.
fn take(from: &Path, to: &Path) -> Result<(), NotBrought> {
    let about = |file: &Path| fs::symlink_metadata(file).ok();
    let before = about(from).filter(fs::Metadata::is_file);
    let before = before.ok_or(NotBrought::NotFound)?;
    if before.len() > LARGEST {
        return Err(NotBrought::Failed);
    }
    // What is in these is not in the file yet.
    let is_waiting = |ending: &str| {
        let mut name = from.as_os_str().to_owned();
        name.push(ending);
        about(Path::new(&name)).is_some_and(|file| file.len() > 0)
    };
    if is_waiting("-wal") || is_waiting("-journal") {
        return Err(NotBrought::IsOpen);
    }
    let source = File::open(from)?;
    let mut copy = files::empty(to)?;
    // It may grow in the meantime, and then it is not wanted.
    let copied = io::copy(&mut source.take(before.len() + 1), &mut copy)?;
    let is_same = about(from).is_some_and(|after| {
        after.len() == before.len() && after.modified().ok() == before.modified().ok()
    });
    if copied != before.len() || !is_same || is_waiting("-wal") {
        return Err(NotBrought::IsOpen);
    }
    // The file says that there can be a second one with newer things in it. The copy
    // has none, and is to be read as it is.
    const SAYS_SO_AT: u64 = 18;
    if copied > SAYS_SO_AT + 1 {
        copy.seek(SeekFrom::Start(SAYS_SO_AT))?;
        copy.write_all(&[1, 1])?;
    }
    Ok(())
}

/// The name its tables have for an account. `None` for what is no id.
fn prefix(account: &str) -> Option<String> {
    let bare: String = account
        .chars()
        .filter(|letter| !matches!(letter, '-' | '_'))
        .collect();
    let is_plain = bare.bytes().all(|byte| byte.is_ascii_alphanumeric());
    let first = bare
        .bytes()
        .next()
        .filter(|_| is_plain && bare.len() <= 64)?;
    Some(if first.is_ascii_digit() {
        format!("_{bare}")
    } else {
        bare
    })
}

/// Its times are like `2024-05-01T12:30:00.000Z`.
fn time(written: &str) -> Option<i64> {
    let at = written.parse::<Timestamp>().ok()?.as_second();
    (at > 0).then_some(at)
}

/// What a row says, if it is text and no longer than this.
fn text(row: &Row<'_>, column: usize, longest: usize) -> Option<String> {
    let text = row.get_ref(column).ok()?.as_str().ok()?;
    (text.len() <= longest).then(|| text.to_owned())
}

/// A room and everyone who was there.
#[derive(Clone, Debug)]
struct Room {
    name: String,
    world: Option<String>,
    came: i64,
    gone: Option<i64>,
    people: Vec<Person>,
}

#[derive(Clone, Debug)]
struct Person {
    id: String,
    name: String,
    came: i64,
    gone: Option<i64>,
}

/// Whoever came and went in one of the rooms.
#[derive(Default)]
struct Visits {
    /// When this account came and went, as that app saw it.
    mine: Vec<(i64, Option<i64>)>,
    people: Vec<Person>,
    /// Where somebody is in `people` who did not go yet.
    here: HashMap<String, usize>,
}

impl Visits {
    fn came(&mut self, is_me: bool, id: String, name: String, at: i64) {
        if is_me {
            let is_gone = self.mine.last().is_none_or(|(_, gone)| gone.is_some());
            if is_gone && self.mine.len() < TIMES_MOST {
                self.mine.push((at, None));
            }
        } else if self.people.len() < IN_ROOM_MOST && !self.here.contains_key(&id) {
            self.here.insert(id.clone(), self.people.len());
            self.people.push(Person {
                id,
                name,
                came: at,
                gone: None,
            });
        }
    }

    fn went(&mut self, is_me: bool, id: &str, at: i64) {
        let gone = if is_me {
            self.mine.last_mut().map(|(_, gone)| gone)
        } else {
            let place = self.here.remove(id);
            let one = place.and_then(|place| self.people.get_mut(place));
            one.map(|one| &mut one.gone)
        };
        if let Some(gone @ None) = gone {
            *gone = Some(at);
        }
    }

    /// The room as this account saw it, or nothing when it was not there. That app has one
    /// log for whoever plays on the computer, so it can be somebody else's room, and this
    /// account a guest there for a while, or more than once.
    fn of(self, room: &Room) -> Vec<Room> {
        let Some((first, _)) = self.mine.first() else {
            return Vec::new();
        };
        let stay = |came, gone, mine: &[(i64, Option<i64>)]| {
            let people = self.people.iter();
            let people = people.flat_map(|one| together(one, mine, room.gone));
            Room {
                came,
                gone: earlier(gone, room.gone),
                people: people.collect(),
                ..room.clone()
            }
        };
        // In a log of their own, going ends the room. And everyone who is there already is
        // named when the user comes in, not before.
        let was_there = |one: &Person| one.came < first - SAME_WITHIN;
        if self.mine.len() > 1 || self.people.iter().any(was_there) {
            // Between two times, they were somewhere else.
            let times = self.mine.iter();
            times
                .map(|time| stay(time.0, time.1, slice::from_ref(time)))
                .collect()
        } else {
            let gone = self.mine.last().and_then(|(_, gone)| *gone);
            vec![stay(room.came, gone, &self.mine)]
        }
    }
}

fn earlier(one: Option<i64>, other: Option<i64>) -> Option<i64> {
    match (one, other) {
        (Some(one), Some(other)) => Some(one.min(other)),
        (one, other) => one.or(other),
    }
}

/// Somebody, each time they and the user were there, until the room is over. Nobody knows
/// what they did after the user went, or between two times.
fn together(
    one: &Person,
    mine: &[(i64, Option<i64>)],
    over: Option<i64>,
) -> impl Iterator<Item = Person> {
    mine.iter().filter_map(move |(from, until)| {
        let until = earlier(*until, over);
        let (came, gone) = (one.came.max(*from), earlier(one.gone, until));
        let is_moment = one.gone == Some(one.came);
        let is_there = gone.is_none_or(|gone| came < gone || is_moment && came == gone);
        is_there.then(|| Person {
            came,
            gone,
            ..one.clone()
        })
    })
}

/// Rooms that are read and wait to be saved, and how many there were.
#[derive(Default)]
struct Done {
    rooms: Vec<Room>,
    count: usize,
    has_older: bool,
}

impl Done {
    /// One room, each time the user came there `since` then.
    fn add(&mut self, times: Vec<Room>, since: i64) {
        self.count += usize::from(!times.is_empty());
        let all = times.len();
        let times = times.into_iter().filter(|time| time.came >= since);
        let before = self.rooms.len();
        self.rooms.extend(times);
        self.has_older |= self.rooms.len() - before < all;
    }

    fn is_much(&self) -> bool {
        let people = self.rooms.iter().map(|room| room.people.len() + 1);
        people.sum::<usize>() >= WAIT_MOST
    }
}

/// Reads the copy and hands everything to the history.
struct Reader<'a> {
    source: Connection,
    history: &'a History,
    owner: &'a Owner,
    what: &'a Bringing,
    since: i64,
    brought: Brought,
}

impl Reader<'_> {
    fn has(&self, table: &str, columns: &[&str]) -> rusqlite::Result<bool> {
        let is_table = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1";
        let is_table = self.source.query_row(is_table, [table], |_| Ok(()));
        if is_table.optional()?.is_none() {
            return Ok(false);
        }
        let mut found = self
            .source
            .prepare("SELECT name FROM pragma_table_info(?1)")?;
        let found = found.query_map([table], |row| row.get(0))?;
        let found: Vec<String> = found.collect::<rusqlite::Result<_>>()?;
        Ok(columns.iter().all(|one| found.iter().any(|it| it == one)))
    }

    /// Lets the history write this. `None` when it cannot, or is not to anymore.
    async fn save<R: Send + 'static>(
        &self,
        write: impl Fn(&Transaction<'_>, &Owner) -> rusqlite::Result<R> + Send + 'static,
    ) -> Result<R, NotBrought> {
        let (owner, stop) = (self.owner.clone(), self.what.stop.clone());
        // What the user deletes in the meantime waits behind this, so nothing of it is
        // written after it. It counts as brought in only when it is in the file.
        let job = move |book: &mut Book| {
            let may = !stop.is_stopped() && book.is_all_there();
            may.then(|| {
                let all = book.connection.transaction()?;
                let answer = write(&all, &owner)?;
                all.commit()?;
                Ok(answer)
            })
        };
        let saved: Option<rusqlite::Result<R>> = self.history.answer(job).await.flatten();
        Ok(saved.ok_or(NotBrought::Failed)??)
    }

    /// Since when friends are friends, and their earlier names.
    async fn friends(&mut self, table: &str) -> Result<(), NotBrought> {
        let mut since: HashMap<String, Option<i64>> = HashMap::new();
        let mut names: Vec<(String, String, i64)> = Vec::new();
        {
            // An account's own table, whose name is only letters and digits.
            let mut found = self.source.prepare(&format!(
                "SELECT created_at, type, user_id, previous_display_name FROM (
                     SELECT * FROM {table}
                     WHERE type IN ('Friend', 'Unfriend', 'DisplayName')
                     ORDER BY id DESC LIMIT ?1
                 ) ORDER BY id"
            ))?;
            let mut rows = found.query([FRIENDS_MOST])?;
            while let Some(row) = rows.next()? {
                let text = |column| text(row, column, LONGEST_NAME);
                let (Some(at), Some(kind), Some(id)) =
                    (text(0).as_deref().and_then(time), text(1), text(2))
                else {
                    continue;
                };
                if id.is_empty() {
                    continue;
                }
                match kind.as_str() {
                    "Friend" => since.insert(id, Some(at)),
                    "Unfriend" => since.insert(id, None),
                    _ => {
                        let before = text(3).filter(|name| !name.trim().is_empty());
                        match before {
                            Some(_) if at < self.since => self.brought.has_older = true,
                            Some(before) => names.push((id, before, at)),
                            None => {}
                        }
                        None
                    }
                };
            }
        }
        let saved = self.save(move |all, owner| {
            let (platform, account) = (owner.platform.info().acronym, &owner.account);
            let (mut friends, mut earlier) = (0, 0);
            for (id, at) in &since {
                let Some(at) = at else { continue };
                // Only who is a friend now has a row.
                friends += all
                    .prepare_cached(
                        "UPDATE friends SET since = ?4
                         WHERE platform = ?1 AND account = ?2 AND id = ?3 AND since IS NULL",
                    )?
                    .execute((platform, account, id, at))?;
            }
            for (id, name, at) in &names {
                earlier += all
                    .prepare_cached(
                        "INSERT INTO names SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (
                             SELECT 1 FROM names WHERE platform = ?1 AND account = ?2
                             AND friend = ?3 AND name = ?4 AND ABS(until - ?5) <= ?6)",
                    )?
                    .execute((platform, account, id, name, at, SAME_NAME_WITHIN))?;
            }
            Ok((friends, earlier))
        });
        let (friends, names) = saved.await?;
        (self.brought.friends, self.brought.names) = (friends, names);
        Ok(())
    }

    /// The rooms, the oldest first, without the people.
    fn rooms(&mut self) -> Result<Vec<Room>, NotBrought> {
        let mut rooms = Vec::new();
        // The last one that began too long ago. Whoever was a guest there can have come
        // later than that.
        let mut before: Option<Room> = None;
        {
            let mut found = self.source.prepare(&format!(
                "SELECT created_at, location, world_name, time FROM {ROOMS}
                 ORDER BY id DESC LIMIT ?1"
            ))?;
            let mut rows = found.query([STAYS_MOST])?;
            while let Some(row) = rows.next()? {
                let name = text(row, 1, LONGEST);
                let name = name.and_then(|name| (self.what.room)(&name));
                let came = text(row, 0, LONGEST_NAME).as_deref().and_then(time);
                let (Some(came), Some(name)) = (came, name) else {
                    continue;
                };
                let world = text(row, 2, LONGEST_NAME);
                // In thousandths of a second. Nothing when nobody saw the end.
                let long = row.get::<_, i64>(3).ok().filter(|long| *long > 0);
                let room = Room {
                    name,
                    world: world.filter(|world| !world.trim().is_empty()),
                    came,
                    gone: long.map(|long| came.saturating_add(long / 1000)),
                    people: Vec::new(),
                };
                if came >= self.since {
                    rooms.push(room);
                    continue;
                }
                let is_last = before.as_ref().is_none_or(|before| before.came < came);
                let older = if is_last {
                    before.replace(room)
                } else {
                    Some(room)
                };
                self.brought.has_older |= older.is_some();
            }
        }
        match before {
            Some(room) if room.gone.is_none_or(|gone| gone >= self.since) => rooms.push(room),
            Some(_) => self.brought.has_older = true,
            None => {}
        }
        rooms.sort_by_key(|room| room.came);
        // Nobody is in two rooms at once.
        for next in (1..rooms.len()).rev() {
            let came = rooms[next].came;
            if let Some(gone) = &mut rooms[next - 1].gone {
                *gone = came.min(*gone);
            }
        }
        Ok(rooms)
    }

    /// Puts everyone in the room they were in, and saves the rooms this account was in.
    /// Only a few rooms wait here at once, however long the history is.
    async fn people(&mut self, rooms: Vec<Room>) -> Result<(), NotBrought> {
        let columns = ["created_at", "type", "display_name", "location", "user_id"];
        let Some(first) = rooms.first() else {
            return Ok(());
        };
        if !self.has(PEOPLE, &columns)? {
            // Then nobody knows whose rooms they are.
            self.brought.has_others = true;
            return Ok(());
        }
        let from = Timestamp::from_second(first.came).unwrap_or_default();
        // Its times begin with this, so the order of the letters is that of the times.
        let from = from.strftime("%Y-%m-%dT%H:%M:%S").to_string();
        let mut found = self.source.prepare(&format!(
            "SELECT created_at, type, display_name, location, user_id FROM (
                 SELECT * FROM {PEOPLE}
                 WHERE type IN ('OnPlayerJoined', 'OnPlayerLeft') AND created_at >= ?1
                 ORDER BY id DESC LIMIT ?2
             ) ORDER BY created_at, id"
        ))?;
        let mut rows = found.query((&from, PEOPLE_MOST))?;
        let mut current = (0, Visits::default());
        let mut done = Done::default();
        let mut count = 0;
        while let Some(row) = rows.next()? {
            count += 1;
            if count % ROWS == 0 && self.what.stop.is_stopped() {
                return Err(NotBrought::Failed);
            }
            let said = text(row, 3, LONGEST);
            let text = |column| text(row, column, LONGEST_NAME);
            let (Some(at), Some(kind), Some(id)) =
                (text(0).as_deref().and_then(time), text(1), text(4))
            else {
                continue;
            };
            // The last one the user came into by then.
            let index = rooms.partition_point(|room| room.came <= at);
            let Some(index) = index.checked_sub(1).filter(|_| !id.is_empty()) else {
                continue;
            };
            // An older row may not say which room it was. Then the time does.
            let said = said.and_then(|said| (self.what.room)(&said));
            let is_other = said.is_some_and(|said| said != rooms[index].name);
            if is_other || rooms[index].gone.is_some_and(|gone| at > gone) {
                continue;
            }
            if index != current.0 {
                let (before, visits) = mem::replace(&mut current, (index, Visits::default()));
                done.add(visits.of(&rooms[before]), self.since);
                if done.is_much() {
                    let some = mem::take(&mut done.rooms);
                    let saved = self.save(move |all, owner| save_rooms(all, owner, &some));
                    self.brought.rooms += saved.await?;
                }
            }
            // The user's own coming and going says whose room it is.
            let is_me = id.eq_ignore_ascii_case(&self.owner.account);
            if kind == "OnPlayerLeft" {
                current.1.went(is_me, &id, at);
            } else {
                current.1.came(is_me, id, text(2).unwrap_or_default(), at);
            }
        }
        let (index, visits) = current;
        done.add(visits.of(&rooms[index]), self.since);
        self.brought.has_others = done.count < rooms.len();
        self.brought.has_older |= done.has_older;
        let saved = self.save(move |all, owner| save_rooms(all, owner, &done.rooms));
        self.brought.rooms += saved.await?;
        Ok(())
    }

    async fn read(mut self) -> Result<Brought, NotBrought> {
        let prefix = prefix(&self.owner.account).ok_or(NotBrought::NoHistory)?;
        let friends = format!("{prefix}{FRIEND_LOG}");
        let columns = [
            "id",
            "created_at",
            "type",
            "user_id",
            "previous_display_name",
        ];
        // It makes this one when an account signs in there for the first time.
        if !self.has(&friends, &columns)? {
            return Err(NotBrought::NoHistory);
        }
        self.friends(&friends).await?;
        if self.has(
            ROOMS,
            &["id", "created_at", "location", "world_name", "time"],
        )? {
            let rooms = self.rooms()?;
            self.people(rooms).await?;
        }
        Ok(self.brought)
    }
}

/// Saves the ones VRX does not have, and says how many that were. Nobody is in a room twice at
/// the same time, so two whose times overlap are one, wherever VRX has the other one from. Two
/// that do not are two, however soon the user came back.
fn save_rooms(all: &Transaction<'_>, owner: &Owner, rooms: &[Room]) -> rusqlite::Result<usize> {
    let platform = owner.platform.info().acronym;
    let mut saved = 0;
    for room in rooms {
        let seen = room.people.iter().map(|one| one.gone.unwrap_or(one.came));
        let gone = room.gone.or_else(|| seen.max()).unwrap_or(room.came);
        let is_new = all
            .prepare_cached(
                "INSERT INTO stays (platform, account, room, world, came, gone, last, is_here)
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6, FALSE WHERE NOT EXISTS (
                     SELECT 1 FROM stays WHERE platform = ?1 AND account = ?2 AND room = ?3
                     AND came BETWEEN ?5 - ?8 AND ?6 + ?7
                     AND (came = ?5 OR came < ?6 AND COALESCE(gone, last) > ?5
                         OR log IS NOT NULL AND ABS(came - ?5) <= ?7))",
            )?
            .execute((
                platform,
                &owner.account,
                &room.name,
                &room.world,
                room.came,
                gone,
                SAME_WITHIN,
                STAYS_WITHIN,
            ))?;
        if is_new == 0 {
            continue;
        }
        saved += 1;
        let stay = all.last_insert_rowid();
        for one in &room.people {
            let until = one.gone.unwrap_or(gone).max(one.came);
            add_met(
                all,
                owner,
                stay,
                (&one.id, &one.name),
                (one.came, Some(until)),
            )?;
        }
    }
    Ok(saved)
}

fn open_to_read(file: &Path) -> rusqlite::Result<Connection> {
    let how = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let source = Connection::open_with_flags(file, how)?;
    source.set_limit(Limit::SQLITE_LIMIT_LENGTH, LONGEST_VALUE)?;
    source.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    source.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    Ok(source)
}

async fn bring(history: &History, owner: &Owner, what: &Bringing) -> Result<Brought, NotBrought> {
    let private = what.home.join(BRINGING);
    take(&what.from, &private)?;
    let reader = Reader {
        source: open_to_read(&private)?,
        history,
        owner,
        what,
        since: what.since.map_or(0, seconds),
        brought: Brought::default(),
    };
    reader.read().await
}

impl History {
    /// Brings the history of another app along for one account.
    pub fn bring(
        &self,
        cx: &App,
        owner: Owner,
        what: Bringing,
    ) -> Task<Result<Brought, NotBrought>> {
        let history = self.clone();
        cx.background_executor()
            .spawn_dedicated(move |_| async move {
                let brought = bring(&history, &owner, &what).await;
                fs::remove_file(what.home.join(BRINGING)).ok();
                history.rooms_changed();
                brought
            })
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use gpui::TestAppContext;
    use vrx_core::Platform;

    use super::*;
    use crate::{
        history::{Facts, KeepFor, Search, Since, Stay},
        live::Listed,
    };

    const ACCOUNT: &str = "usr_1a-2b";

    /// A file like VRCX's, for one account.
    const THEIRS: &str = "
        CREATE TABLE usr1a2b_friend_log_history (
            id INTEGER PRIMARY KEY, created_at TEXT, type TEXT, user_id TEXT,
            display_name TEXT, previous_display_name TEXT);
        INSERT INTO usr1a2b_friend_log_history VALUES
            (1, '2026-01-02T03:04:05.000Z', 'Friend', 'mica', 'Mica', NULL),
            (2, '2026-01-02T03:04:05.000Z', 'Friend', 'gone', 'Gone', NULL),
            (3, '2026-02-02T03:04:05.000Z', 'DisplayName', 'mica', 'Mica', 'Mika'),
            (4, 'yesterday', 'DisplayName', 'mica', 'Mica', 'Nobody'),
            (5, '2026-02-03T03:04:05.000Z', 'TrustLevel', 'mica', 'Mica', NULL);
        CREATE TABLE gamelog_location (
            id INTEGER PRIMARY KEY, created_at TEXT, location TEXT, world_id TEXT,
            world_name TEXT, time INTEGER, group_name TEXT);
        INSERT INTO gamelog_location VALUES
            (1, '2025-01-01T10:00:00.000Z', 'room:old', '', 'Long ago', 1000, ''),
            (2, '2026-03-01T10:00:00.000Z', 'room:1', '', 'Harbor', 7200000, ''),
            (3, '2026-03-01T11:00:00.000Z', 'room:2', '', '', 0, ''),
            (4, '2026-03-01T12:00:00.000Z', 'traveling', '', '', 0, '');
        CREATE TABLE gamelog_join_leave (
            id INTEGER PRIMARY KEY, created_at TEXT, type TEXT, display_name TEXT,
            location TEXT, user_id TEXT, time INTEGER);
        INSERT INTO gamelog_join_leave VALUES
            (1, '2026-03-01T10:00:01.000Z', 'OnPlayerJoined', 'Me', 'room:1', 'usr_1A-2B', 0),
            (2, '2026-03-01T10:10:00.000Z', 'OnPlayerJoined', 'Mica', 'room:1', 'mica', 0),
            (3, '2026-03-01T10:30:00.000Z', 'OnPlayerLeft', 'Mica', 'room:1', 'mica', 0),
            (4, '2026-03-01T10:40:00.000Z', 'OnPlayerJoined', 'Iris', '', 'iris', 0),
            (5, '2026-03-01T11:20:00.000Z', 'OnPlayerJoined', 'Mica', 'room:2', 'mica', 0),
            (6, '2026-03-01T11:30:00.000Z', 'OnPlayerJoined', 'Rin', 'room:1', 'rin', 0),
            (7, '2026-03-01T11:00:02.000Z', 'OnPlayerJoined', 'Me', 'room:2', 'usr_1a-2b', 0);
    ";

    struct Here {
        history: History,
        owner: Owner,
        what: Bringing,
        folder: PathBuf,
        cx: TestAppContext,
    }

    impl Here {
        fn new(name: &str, theirs: &str) -> Self {
            let folder = std::env::temp_dir().join(format!("vrx-{name}-{}", std::process::id()));
            fs::remove_dir_all(&folder).ok();
            fs::create_dir_all(&folder).unwrap();
            let from = folder.join("theirs.db");
            let file = Connection::open(&from).unwrap();
            file.execute_batch(theirs).unwrap();
            file.close().unwrap();
            let cx = TestAppContext::single();
            let since = "2026-01-01T00:00:00Z".parse::<Timestamp>().unwrap();
            let here = Self {
                history: cx.update(|cx| History::open(None, cx)),
                owner: Owner {
                    platform: Platform::ALL[0],
                    account: ACCOUNT.into(),
                },
                what: Bringing {
                    from,
                    home: folder.clone(),
                    room: |name| name.starts_with("room:").then(|| name.to_owned()),
                    since: Some(since.try_into().unwrap()),
                    stop: Stop::default(),
                },
                folder,
                cx,
            };
            let mica = Listed {
                id: "mica".into(),
                name: "Mica".into(),
                missed: 0,
            };
            here.history.list(&here.owner, vec![mica], Vec::new());
            here
        }

        fn get<R: Send + 'static>(&self, task: Task<Option<R>>) -> R {
            self.cx.run_until_parked();
            self.cx.foreground_executor().block_test(task).unwrap()
        }

        fn bring(&self) -> Result<Brought, NotBrought> {
            let (owner, what) = (self.owner.clone(), self.what.clone());
            let brought = self.cx.update(|cx| self.history.bring(cx, owner, what));
            self.cx.run_until_parked();
            let brought = self.cx.foreground_executor().block_test(brought);
            assert!(!self.what.home.join(BRINGING).exists());
            brought
        }

        fn stays(&self) -> Vec<Stay> {
            let search = Search {
                of: vec![(self.owner.clone(), Vec::new())],
                ..Search::default()
            };
            self.get(self.cx.update(|cx| self.history.stays(cx, search, 99)))
        }

        fn facts(&self) -> Facts {
            self.get(
                self.cx
                    .update(|cx| self.history.facts(cx, &self.owner, "mica")),
            )
        }
    }

    fn at(written: &str) -> SystemTime {
        written.parse::<Timestamp>().unwrap().try_into().unwrap()
    }

    /// The user can have cleared it when this computer's clock was behind.
    #[test]
    fn clearing_leaves_nothing_whatever_the_clock_says() {
        let here = Here::new("clear", &THEIRS.replace("2026-", "2096-"));
        assert_eq!(here.bring().unwrap().names, 1);
        let is_known = |facts: Facts| {
            let is_since = matches!(facts.since, Some(Since::On(_)));
            (is_since, !facts.names.is_empty())
        };
        assert_eq!(is_known(here.facts()), (true, true));
        let last = super::super::Numbers::default().next();
        here.history.clear(&here.owner, last, |_| true);
        assert_eq!(is_known(here.facts()), (false, false));
        fs::remove_dir_all(&here.folder).unwrap();
    }

    #[test]
    fn it_brings_everything_along_once() {
        let here = Here::new("bring", THEIRS);
        let before = fs::read(&here.what.from).unwrap();
        let brought = Brought {
            rooms: 2,
            friends: 1,
            names: 1,
            has_older: true,
            has_others: false,
        };
        assert_eq!(here.bring(), Ok(brought));
        let stays = here.stays();
        let [second, first] = stays.as_slice() else {
            panic!("{stays:?}");
        };
        assert_eq!(first.world.as_deref(), Some("Harbor"));
        assert_eq!(first.people, 2);
        // The next room ends the one before.
        assert_eq!(first.gone, Some(at("2026-03-01T11:00:00Z")));
        // Nobody saw the end of that one, only who was there last.
        assert_eq!((&second.world, second.people), (&None, 1));
        assert_eq!(second.gone, Some(at("2026-03-01T11:20:00Z")));
        let facts = here.facts();
        assert_eq!(facts.since, Some(Since::On(at("2026-01-02T03:04:05Z"))));
        assert_eq!(
            facts.names,
            [("Mika".to_owned(), at("2026-02-02T03:04:05Z"))]
        );
        assert_eq!(facts.together.unwrap().rooms, 2);

        let again = Brought {
            has_older: true,
            ..Brought::default()
        };
        assert_eq!(here.bring(), Ok(again));
        assert_eq!(here.stays(), stays);
        assert_eq!(fs::read(&here.what.from).unwrap(), before);
        fs::remove_dir_all(&here.folder).unwrap();
    }

    #[test]
    fn only_what_this_account_saw_comes_along() {
        // Somebody else played on this computer, and this account was a guest there.
        let theirs = format!(
            "{THEIRS}
             DELETE FROM gamelog_join_leave WHERE id = 7;
             INSERT INTO gamelog_location VALUES
                 (5, '2026-03-02T10:00:00.000Z', 'room:3', '', 'Garden', 7200000, '');
             INSERT INTO gamelog_join_leave VALUES
                 (10, '2026-03-02T10:00:01.000Z', 'OnPlayerJoined', 'Other', 'room:3', 'other', 0),
                 (11, '2026-03-02T10:00:01.000Z', 'OnPlayerJoined', 'Early', 'room:3', 'early', 0),
                 (12, '2026-03-02T10:05:00.000Z', 'OnPlayerLeft', 'Early', 'room:3', 'early', 0),
                 (13, '2026-03-02T10:30:00.000Z', 'OnPlayerJoined', 'Me', 'room:3', 'usr_1a-2b', 0),
                 (14, '2026-03-02T10:40:00.000Z', 'OnPlayerJoined', 'Mica', 'room:3', 'mica', 0),
                 (15, '2026-03-02T11:00:00.000Z', 'OnPlayerLeft', 'Me', 'room:3', 'usr_1a-2b', 0),
                 (16, '2026-03-02T11:10:00.000Z', 'OnPlayerJoined', 'Late', 'room:3', 'late', 0),
                 (17, '2026-03-02T11:20:00.000Z', 'OnPlayerJoined', 'Me', 'room:3', 'usr_1a-2b', 0),
                 (18, '2026-03-02T11:30:00.000Z', 'OnPlayerLeft', 'Me', 'room:3', 'usr_1a-2b', 0);"
        );
        let here = Here::new("others", &theirs);
        let brought = here.bring().unwrap();
        assert_eq!((brought.rooms, brought.has_others), (3, true));
        let stays = here.stays();
        let [again, guest, first] = stays.as_slice() else {
            panic!("{stays:?}");
        };
        assert_eq!(again.room, guest.room);
        assert_eq!(again.came, at("2026-03-02T11:20:00Z"));
        assert_eq!(again.gone, Some(at("2026-03-02T11:30:00Z")));
        assert_eq!(
            (first.room.as_str(), guest.room.as_str()),
            ("room:1", "room:3")
        );
        assert_eq!(guest.came, at("2026-03-02T10:30:00Z"));
        assert_eq!(guest.gone, Some(at("2026-03-02T11:00:00Z")));
        let met = here.get(
            here.cx
                .update(|cx| here.history.met(cx, &here.owner, guest.id)),
        );
        let met: Vec<_> = met
            .first
            .iter()
            .map(|one| (one.name.as_str(), one.came))
            .collect();
        assert_eq!(
            met,
            [("Other", guest.came), ("Mica", at("2026-03-02T10:40:00Z"))]
        );
        fs::remove_dir_all(&here.folder).unwrap();
    }

    /// Somebody else played on this computer, and this account came there three times: once,
    /// again within a minute, and much later.
    const GUEST: &str = "
        INSERT INTO gamelog_location VALUES
            (5, '2026-03-02T10:00:00.000Z', 'room:3', '', 'Garden', 7200000, '');
        INSERT INTO gamelog_join_leave VALUES
            (10, '2026-03-02T10:00:01.000Z', 'OnPlayerJoined', 'Other', 'room:3', 'other', 0),
            (11, '2026-03-02T10:30:00.000Z', 'OnPlayerJoined', 'Me', 'room:3', 'usr_1a-2b', 0),
            (12, '2026-03-02T10:30:10.000Z', 'OnPlayerLeft', 'Me', 'room:3', 'usr_1a-2b', 0),
            (13, '2026-03-02T10:30:40.000Z', 'OnPlayerJoined', 'Me', 'room:3', 'usr_1a-2b', 0),
            (14, '2026-03-02T10:35:00.000Z', 'OnPlayerLeft', 'Me', 'room:3', 'usr_1a-2b', 0),
            (15, '2026-03-02T11:20:00.000Z', 'OnPlayerJoined', 'Me', 'room:3', 'usr_1a-2b', 0);";

    #[test]
    fn a_guest_who_comes_back_soon_was_there_twice() {
        let here = Here::new("back-soon", &format!("{THEIRS}{GUEST}"));
        let came = |here: &Here| {
            let stays = here.stays().into_iter();
            let guest = stays.filter(|stay| stay.room == "room:3");
            guest.map(|stay| stay.came).collect::<Vec<_>>()
        };
        assert_eq!(here.bring().unwrap().rooms, 5);
        let times = ["11:20:00", "10:30:40", "10:30:00"];
        let times = times.map(|time| at(&format!("2026-03-02T{time}Z")));
        assert_eq!(came(&here), times);
        // The same file again has nothing new.
        assert_eq!(here.bring().unwrap().rooms, 0);
        assert_eq!(came(&here), times);
        fs::remove_dir_all(&here.folder).unwrap();
    }

    /// The first time brought only some of it: because that was too old, or not there yet.
    #[test]
    fn a_visit_right_before_or_after_a_known_one_comes_along_later() {
        let mut here = Here::new("before-known", &format!("{THEIRS}{GUEST}"));
        for (since, rooms) in [("10:30:20", 2), ("10:29:59", 1), ("10:00:00", 0)] {
            here.what.since = Some(at(&format!("2026-03-02T{since}Z")));
            assert_eq!(here.bring().unwrap().rooms, rooms, "{since}");
        }
        assert_eq!(here.stays().len(), 3);
        fs::remove_dir_all(&here.folder).unwrap();

        // The user came right after the one whose room it is. That they came back says that
        // it is not their own.
        let theirs = format!("{THEIRS}{GUEST}").replace(
            "T10:00:01.000Z', 'OnPlayerJoined', 'Oth",
            "T10:29:30.000Z', 'OnPlayerJoined', 'Oth",
        );
        let later = "DELETE FROM gamelog_join_leave WHERE id >= 13;";
        let here = Here::new("after-known", &format!("{theirs}{later}"));
        let guest = |here: &Here| {
            let stays = here.stays().into_iter();
            stays.filter(|stay| stay.room == "room:3").count()
        };
        assert_eq!((here.bring().unwrap().rooms, guest(&here)), (3, 1));
        fs::remove_file(&here.what.from).unwrap();
        let file = Connection::open(&here.what.from).unwrap();
        file.execute_batch(&theirs).unwrap();
        file.close().unwrap();
        assert_eq!((here.bring().unwrap().rooms, guest(&here)), (2, 3));
        assert_eq!(here.bring().unwrap().rooms, 0);
        fs::remove_dir_all(&here.folder).unwrap();
    }

    #[test]
    fn a_guest_counts_from_when_they_came_not_from_when_the_room_began() {
        let mut here = Here::new("came-later", &format!("{THEIRS}{GUEST}"));
        for (since, came, has_older) in [
            ("2026-03-02T11:05:00Z", vec!["2026-03-02T11:20:00Z"], true),
            ("2026-03-02T11:30:00Z", Vec::new(), true),
            ("2026-03-02T13:00:00Z", Vec::new(), true),
        ] {
            here.history.tidy(KeepFor::Session);
            here.what.since = Some(at(since));
            let brought = here.bring().unwrap();
            let said = (brought.rooms, brought.has_older, brought.has_others);
            assert_eq!(said, (came.len(), has_older, false), "{since}");
            let stays = here.stays();
            let stays: Vec<_> = stays.iter().map(|stay| stay.came).collect();
            let came: Vec<_> = came.into_iter().map(at).collect();
            assert_eq!(stays, came, "{since}");
        }
        fs::remove_dir_all(&here.folder).unwrap();
    }

    #[test]
    fn people_are_there_only_while_the_user_is() {
        let person = |id: &str, came, gone| Person {
            id: id.into(),
            name: id.into(),
            came,
            gone,
        };
        let mine = [(1_000, Some(1_100)), (1_200, Some(1_300))];
        let visits = |is_guest, times| Visits {
            mine: mine[..times].to_vec(),
            people: vec![
                person("early", if is_guest { 0 } else { 960 }, Some(970)),
                person("gone just before", 960, Some(990)),
                person("stays", 970, None),
                person("goes", 1_050, Some(1_200)),
                person("between", 1_110, Some(1_190)),
                person("a moment", 1_250, Some(1_250)),
                person("late", 1_300, Some(1_400)),
            ],
            here: HashMap::new(),
        };
        let room = Room {
            name: "room:1".into(),
            world: None,
            came: 0,
            gone: Some(1_280),
            people: Vec::new(),
        };
        let first = [("stays", 1_000, Some(1_100)), ("goes", 1_050, Some(1_100))];
        let second = [
            ("stays", 1_200, Some(1_280)),
            ("a moment", 1_250, Some(1_250)),
        ];
        let sees = |is_guest, times| {
            let times = visits(is_guest, times).of(&room);
            let times = times.iter().map(|room| {
                let people = room.people.iter();
                let people = people.map(|one| (one.id.clone(), one.came, one.gone));
                (room.came, room.gone, people.collect::<BTreeSet<_>>())
            });
            times.collect::<Vec<_>>()
        };
        let all = |of: &[(&str, i64, Option<i64>)]| {
            let of = of.iter();
            of.map(|(id, came, gone)| ((*id).to_owned(), *came, *gone))
                .collect::<BTreeSet<_>>()
        };
        // In somebody else's room, between two times the user was not there at all. In their
        // own there are no two.
        let expected = [
            (1_000, Some(1_100), all(&first)),
            (1_200, Some(1_280), all(&second)),
        ];
        assert_eq!(
            (sees(true, 2), sees(false, 2)),
            (expected.to_vec(), expected.to_vec())
        );
        assert_eq!(sees(true, 1), expected[..1]);
        assert_eq!(sees(false, 1), [(0, Some(1_100), all(&first))]);
    }

    #[test]
    fn a_long_history_comes_in_pieces() {
        let theirs = "
            CREATE TABLE usr1a2b_friend_log_history (id INTEGER, created_at TEXT, type TEXT,
                user_id TEXT, previous_display_name TEXT);
            CREATE TABLE gamelog_location (id INTEGER, created_at TEXT, location TEXT,
                world_name TEXT, time INTEGER);
            CREATE TABLE gamelog_join_leave (id INTEGER, created_at TEXT, type TEXT,
                display_name TEXT, location TEXT, user_id TEXT);
            WITH RECURSIVE room(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM room LIMIT 30)
            INSERT INTO gamelog_location SELECT id,
                strftime('%Y-%m-%dT%H:%M:%S.000Z', 1767300000 + id * 3600, 'unixepoch'),
                'room:' || id, 'World', 0 FROM room;
            WITH RECURSIVE one(id) AS (SELECT 0 UNION ALL SELECT id + 1 FROM one LIMIT 45000)
            INSERT INTO gamelog_join_leave SELECT id,
                strftime('%Y-%m-%dT%H:%M:%S.000Z', 1767303600 + id * 2, 'unixepoch'),
                'OnPlayerJoined', 'One', '', IIF(id % 1800, id, 'usr_1a-2b') FROM one;";
        let here = Here::new("long", theirs);
        let brought = here.bring().unwrap();
        assert_eq!((brought.rooms, brought.has_others), (25, true));
        let people = here.stays().iter().map(|stay| stay.people).sum::<u32>();
        assert_eq!(people, 45_000 - 25);
        fs::remove_dir_all(&here.folder).unwrap();
    }

    #[test]
    fn it_says_why_not() {
        let mut here = Here::new("why-not", "CREATE TABLE something (id INTEGER)");
        assert_eq!(here.bring(), Err(NotBrought::NoHistory));
        let waiting = here.folder.join("theirs.db-wal");
        fs::write(&waiting, "something newer").unwrap();
        assert_eq!(here.bring(), Err(NotBrought::IsOpen));
        fs::remove_file(waiting).unwrap();
        fs::write(&here.what.from, "not a history, but long enough for one").unwrap();
        assert_eq!(here.bring(), Err(NotBrought::Failed));
        here.what.from = here.folder.join("nowhere.db");
        assert_eq!(here.bring(), Err(NotBrought::NotFound));
        fs::remove_dir_all(&here.folder).unwrap();

        let here = Here::new("stopped", THEIRS);
        here.what.stop.now();
        assert_eq!(here.bring(), Err(NotBrought::Failed));
        assert_eq!(here.stays(), []);
        fs::remove_dir_all(&here.folder).unwrap();

        // Where nothing can be saved, nothing is brought in.
        let here = Here::new("lost", THEIRS);
        let lose = here.history.answer(|book| book.is_lost = true);
        here.cx.foreground_executor().block_test(lose).unwrap();
        assert_eq!(here.bring(), Err(NotBrought::Failed));
        fs::remove_dir_all(&here.folder).unwrap();
    }

    #[test]
    fn accounts_have_their_own_tables() {
        assert_eq!(prefix("usr_1a-2b").as_deref(), Some("usr1a2b"));
        assert_eq!(prefix("8JoV9XEdpo").as_deref(), Some("_8JoV9XEdpo"));
        for odd in ["", "-", "x; DROP", "usr_é"] {
            assert_eq!(prefix(odd), None, "{odd}");
        }
    }
}
