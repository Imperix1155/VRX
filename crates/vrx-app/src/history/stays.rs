//! The rooms the user was in, and who was there.

use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
    time::{Duration, SystemTime},
};

use gpui::{App, Task};
use rusqlite::{Connection, OptionalExtension, Transaction, named_params, types::Value};
use vrx_core::{Platform, folded};
use vrx_platforms::Few;

use super::{Book, History, Names, Owner, moment, seconds};

/// One stay in one room: the same room at another time is another stay.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InRoom {
    pub room: String,
    pub came: SystemTime,
    pub line: Line,
}

/// What tells a stay from every other one, whatever this computer's clock said: where
/// it begins in the file that a game writes, or which number it has among those that a
/// live connection told.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Line {
    pub log: Arc<str>,
    pub at: u64,
}

/// Something that happened while the user was in a room.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Moved {
    /// The user came, into this world if that is known already.
    Entered(Option<String>),
    /// The world's name arrived later, or it is another one than VRX thought.
    Named(String),
    /// Somebody was there from then on.
    Came {
        id: String,
        name: String,
        at: SystemTime,
    },
    Went {
        id: String,
        at: SystemTime,
    },
    /// The user left.
    Left(SystemTime),
}

pub type Moves = Vec<(InRoom, Moved)>;

/// What a part of a game's log says. The same part twice changes nothing.
#[derive(Clone, Debug)]
pub struct Part {
    pub log: Arc<str>,
    /// The time on its first line. Read again on a computer in another zone, it is
    /// another one.
    pub began: SystemTime,
    pub from: u64,
    pub until: u64,
    /// What happened, with the place of the line that says it.
    pub moves: Vec<(u64, (InRoom, Moved))>,
    /// The room it ends in, and whether the user is still there, when that is not
    /// what the moves say.
    pub here: Option<(InRoom, bool)>,
}

/// One stay of the user in one room.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Stay {
    pub id: i64,
    pub platform: Platform,
    pub room: String,
    pub came: SystemTime,
    pub world: Option<String>,
    /// `None` while the user is there, or when nobody saw the end.
    pub gone: Option<SystemTime>,
    /// How many others were there.
    pub people: u32,
}

/// Somebody who was there.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Met {
    pub id: String,
    pub name: String,
    pub came: SystemTime,
    pub gone: Option<SystemTime>,
}

/// Which stays a read is about.
#[derive(Clone, Debug, Default)]
pub struct Search {
    /// Each account, with words that are all in the world's name or in the names of
    /// whoever was there.
    pub of: Vec<(Owner, Vec<String>)>,
    /// What people are called besides the names that the file knows.
    pub names: Names,
    /// Only what began between these two.
    pub since: Option<SystemTime>,
    pub until: Option<SystemTime>,
}

/// When somebody became a friend.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Since {
    On(SystemTime),
    /// They were one already when VRX first saw them.
    Before(SystemTime),
}

/// What the rooms say about the user and one other person.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Together {
    pub rooms: u32,
    pub long: Duration,
    pub last: SystemTime,
    pub world: Option<String>,
}

/// What the file knows about a friend, besides what they did.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Facts {
    pub since: Option<Since>,
    /// Earlier names and when each ended, the newest first.
    pub names: Vec<(String, SystemTime)>,
    pub together: Option<Together>,
}

/// The most stays that are kept, whatever else the user wants. The oldest go.
pub(super) const STAYS_MOST: i64 = 100_000;
/// The most people a stay lists, and the most earlier names of a friend.
const PEOPLE_MOST: usize = 200;
const NAMES_MOST: i64 = 50;

/// When a stay ended, or `NULL` while the user is still there. What nobody saw the end
/// of, because the game was closed without a word, ended with the last that happened.
const END: &str = "COALESCE(stays.gone, IIF(stays.is_here, NULL, stays.last))";

/// The number of a stay, if the file has it.
fn number(all: &Transaction<'_>, owner: &Owner, at: &InRoom) -> rusqlite::Result<Option<i64>> {
    let platform = owner.platform.info().acronym;
    let of = (platform, &owner.account, &*at.line.log, place(at.line.at));
    all.prepare_cached(
        "SELECT id FROM stays
         WHERE platform = ?1 AND account = ?2 AND log = ?3 AND line = ?4",
    )?
    .query_row(of, |row| row.get(0))
    .optional()
}

/// A place in a file, as the history has it.
fn place(at: u64) -> i64 {
    i64::try_from(at).unwrap_or(i64::MAX)
}

/// Until when the user deleted what an account's stays were, or let it get too old. A
/// log still has it.
fn forgotten(all: &Transaction<'_>, owner: &Owner) -> rusqlite::Result<i64> {
    all.prepare_cached(
        "SELECT COALESCE(MAX(at), 0) FROM forgotten
         WHERE (platform = ?1 AND account = ?2) OR (platform = '' AND account = '')",
    )?
    .query_row((owner.platform.info().acronym, &owner.account), |row| {
        row.get(0)
    })
}

fn enter(
    all: &Transaction<'_>,
    owner: &Owner,
    at: &InRoom,
    world: Option<&str>,
) -> rusqlite::Result<()> {
    let (platform, account) = (owner.platform.info().acronym, &owner.account);
    let log = &*at.line.log;
    // Nobody is in two rooms, unless the game is open twice.
    all.prepare_cached(
        "UPDATE stays SET is_here = 0
         WHERE platform = ?1 AND account = ?2 AND is_here AND log = ?3",
    )?
    .execute((platform, account, log))?;
    // VRX may have it from another app already. The log knows more about it.
    let of = named_params! {
        ":platform": platform,
        ":account": account,
        ":room": at.room,
        ":world": world,
        ":came": seconds(at.came),
        ":log": log,
        ":line": place(at.line.at),
    };
    all.prepare_cached(
        "UPDATE stays SET log = :log, line = :line, gone = NULL,
             world = COALESCE(:world, world)
         WHERE id = (
             SELECT id FROM stays
             WHERE platform = :platform AND account = :account AND room = :room
               AND log IS NULL AND came BETWEEN :came - 60 AND :came + 60
             ORDER BY ABS(came - :came) LIMIT 1
         )",
    )?
    .execute(of)?;
    all.prepare_cached(
        "INSERT INTO stays (platform, account, room, world, came, last, is_here, log, line)
         VALUES (:platform, :account, :room, :world, :came, :came, TRUE, :log, :line)
         ON CONFLICT DO UPDATE SET
             is_here = gone IS NULL, world = COALESCE(world, excluded.world)",
    )?
    .execute(of)?;
    Ok(())
}

fn save(all: &Transaction<'_>, owner: &Owner, at: &InRoom, moved: &Moved) -> rusqlite::Result<()> {
    if let Moved::Entered(world) = moved {
        return enter(all, owner, at, world.as_deref());
    }
    // It may be deleted by now.
    let Some(stay) = number(all, owner, at)? else {
        return Ok(());
    };
    let when = match moved {
        Moved::Entered(_) => at.came,
        Moved::Named(world) => {
            all.prepare_cached("UPDATE stays SET world = ?2 WHERE id = ?1")?
                .execute((stay, world))?;
            at.came
        }
        Moved::Came { id, name, at } => {
            add_met(all, owner, stay, (id, name), (seconds(*at), None))?;
            *at
        }
        Moved::Went { id, at } => {
            all.prepare_cached(
                "UPDATE met SET gone = ?3
                 WHERE stay = ?1 AND person = ?2 AND gone IS NULL AND came <= ?3",
            )?
            .execute((stay, id, seconds(*at)))?;
            *at
        }
        Moved::Left(at) => {
            all.prepare_cached("UPDATE stays SET gone = MAX(last, ?2) WHERE id = ?1")?
                .execute((stay, seconds(*at)))?;
            *at
        }
    };
    all.prepare_cached(
        "UPDATE stays SET last = MAX(last, ?2), is_here = gone IS NULL WHERE id = ?1",
    )?
    .execute((stay, seconds(when)))?;
    Ok(())
}

/// How far a computer's clock is from where it was before, in seconds.
#[derive(Clone, Copy)]
struct Shift(i64);

impl Shift {
    fn back(self, at: SystemTime) -> SystemTime {
        moment(seconds(at).saturating_add(self.0))
    }

    fn room(self, at: &InRoom) -> InRoom {
        InRoom {
            came: self.back(at.came),
            ..at.clone()
        }
    }

    fn moved(self, moved: &Moved) -> Moved {
        let mut moved = moved.clone();
        match &mut moved {
            Moved::Came { at, .. } | Moved::Went { at, .. } | Moved::Left(at) => {
                *at = self.back(*at);
            }
            Moved::Entered(_) | Moved::Named(_) => {}
        }
        moved
    }
}

/// Saves what is new in a part of a log, and that it is saved.
fn read_in(all: &Transaction<'_>, owner: &Owner, part: &Part) -> rusqlite::Result<()> {
    let (platform, account) = (owner.platform.info().acronym, &owner.account);
    let known = all
        .prepare_cached(
            "SELECT began, until FROM logs WHERE platform = ?1 AND account = ?2 AND file = ?3",
        )?
        .query_row((platform, account, &*part.log), |row| {
            Ok((row.get(0)?, row.get(1)?))
        });
    let began = seconds(part.began);
    let (was, saved): (i64, i64) = known.optional()?.unwrap_or((began, 0));
    // The computer may be in another zone now. The times in a file stay what they were
    // when VRX first read it, so all of them fit each other and what was deleted.
    let shift = Shift(was.saturating_sub(began));
    let forgotten = forgotten(all, owner)?;
    for (line, (at, moved)) in &part.moves {
        let at = shift.room(at);
        let is_forgotten = matches!(moved, Moved::Entered(_)) && seconds(at.came) <= forgotten;
        if place(*line) >= saved && !is_forgotten {
            save(all, owner, &at, &shift.moved(moved))?;
        }
    }
    // When a part before this one was lost, the next start of VRX reads it again.
    let until = if place(part.from) <= saved {
        place(part.until)
    } else {
        saved
    };
    all.prepare_cached(
        "INSERT INTO logs (platform, account, file, began, until) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT DO UPDATE SET until = MAX(until, excluded.until)",
    )?
    .execute((platform, account, &*part.log, began, until))?;
    if let Some((at, is_here)) = &part.here
        && let Some(stay) = number(all, owner, at)?
    {
        all.prepare_cached("UPDATE stays SET is_here = ?2 AND gone IS NULL WHERE id = ?1")?
            .execute((stay, is_here))?;
    }
    Ok(())
}

/// Adds somebody to a stay, from one moment to another.
pub(super) fn add_met(
    all: &Transaction<'_>,
    owner: &Owner,
    stay: i64,
    (id, name): (&str, &str),
    (came, gone): (i64, Option<i64>),
) -> rusqlite::Result<()> {
    // The user is not somebody they met.
    if id.is_empty() || id.eq_ignore_ascii_case(&owner.account) {
        return Ok(());
    }
    all.prepare_cached(
        "INSERT INTO met VALUES (:stay, :platform, :account, :person, :name, :came, :gone)
         ON CONFLICT DO UPDATE SET gone = COALESCE(gone, excluded.gone)",
    )?
    .execute(named_params! {
        ":stay": stay,
        ":platform": owner.platform.info().acronym,
        ":account": owner.account,
        ":person": id,
        ":name": name,
        ":came": came,
        ":gone": gone,
    })?;
    Ok(())
}

/// Deletes the stays that began until then, of one account or of all. Nothing from
/// before `forget` comes back.
pub(super) fn delete(
    all: &Transaction<'_>,
    owner: Option<&Owner>,
    until: i64,
    forget: i64,
) -> rusqlite::Result<()> {
    let platform = owner.map_or("", |owner| owner.platform.info().acronym);
    let account = owner.map_or("", |owner| owner.account.as_str());
    let theirs = "came <= ?3 AND (?1 = '' OR (platform = ?1 AND account = ?2))";
    all.execute(
        &format!("DELETE FROM met WHERE stay IN (SELECT id FROM stays WHERE {theirs})"),
        (platform, account, until),
    )?;
    all.execute(
        &format!("DELETE FROM stays WHERE {theirs}"),
        (platform, account, until),
    )?;
    forget_until(all, (platform, account), forget)
}

/// Nothing from before then comes back, whoever's it was.
pub(super) fn forget_all_before(all: &Transaction<'_>, at: i64) -> rusqlite::Result<()> {
    forget_until(all, ("", ""), at)
}

fn forget_until(
    all: &Transaction<'_>,
    (platform, account): (&str, &str),
    at: i64,
) -> rusqlite::Result<()> {
    all.execute(
        "INSERT INTO forgotten VALUES (?1, ?2, ?3)
         ON CONFLICT DO UPDATE SET at = MAX(at, excluded.at)",
        (platform, account, at),
    )?;
    Ok(())
}

/// Deletes the stays that began until then, because they are too old or too many. A log
/// does not bring them back. Only what there was is forgotten, not everything until then:
/// the clock may have been ahead, and what the user does next would not be saved.
pub(super) fn let_go(all: &Transaction<'_>, until: i64) -> rusqlite::Result<()> {
    let newest = "SELECT MAX(came) FROM stays WHERE came <= ?1";
    match all.query_row(newest, [until], |row| row.get(0))? {
        Some(newest) => delete(all, None, newest, newest),
        None => Ok(()),
    }
}

/// Whatever the clock said when the user deleted something, nothing after now is
/// forgotten.
pub(super) fn forget_nothing_to_come(all: &Connection) -> rusqlite::Result<()> {
    let now = seconds(SystemTime::now());
    all.execute("UPDATE forgotten SET at = ?1 WHERE at > ?1", [now])?;
    Ok(())
}

/// Deletes the oldest when there are too many.
pub(super) fn thin_out(all: &Transaction<'_>) -> rusqlite::Result<()> {
    let oldest = "SELECT came FROM stays ORDER BY came DESC LIMIT 1 OFFSET ?1";
    let oldest = all.query_row(oldest, [STAYS_MOST], |row| row.get(0));
    match oldest.optional()? {
        Some(oldest) => let_go(all, oldest),
        None => Ok(()),
    }
}

/// For words that are looked for as they are.
fn like(word: &str) -> String {
    let word = word.replace('!', "!!").replace('%', "!%");
    format!("%{}%", word.replace('_', "!_"))
}

impl Book {
    /// Until when the user deleted what is still in the file.
    fn waits_to_go(&self, owner: &Owner) -> i64 {
        let untils = self.gone().filter_map(|gone| gone.stays_until(owner));
        untils.max().unwrap_or(0)
    }

    fn stays(&self, search: &Search, most: usize) -> rusqlite::Result<Vec<Stay>> {
        let mut found = Vec::new();
        for (owner, words) in &search.of {
            let words: Vec<String> = words.iter().map(|word| folded(word)).collect();
            let has_all = " AND (folded(IFNULL(world, '')) LIKE ? ESCAPE '!' OR EXISTS (
                     SELECT 1 FROM met WHERE stay = stays.id
                         AND (folded(name) LIKE ? ESCAPE '!'
                             OR person IN (SELECT value FROM json_each(?)))))"
                .repeat(words.len());
            let names = if words.is_empty() {
                Names::new()
            } else {
                self.names(owner)?
            };
            // Whoever is or was called that at another time.
            let called = |word: &str| {
                let names = names.iter().chain(&search.names);
                let they =
                    names.filter(|(_, names)| names.iter().any(|it| folded(it).contains(word)));
                let they = they.filter_map(|(key, _)| key.split());
                let they = they.filter(|(platform, _)| *platform == owner.platform);
                let ids: BTreeSet<&str> = they.map(|(_, id)| id).collect();
                serde_json::to_string(&ids).unwrap_or_default()
            };
            let sql = format!(
                "SELECT id, room, world, came, {END},
                        (SELECT COUNT(DISTINCT person) FROM met WHERE stay = stays.id)
                 FROM stays
                 WHERE platform = ? AND account = ? AND came > ? AND came >= ? AND came < ?{has_all}
                 ORDER BY came DESC, id DESC LIMIT ?"
            );
            let mut values: Vec<Value> = vec![
                owner.platform.info().acronym.to_owned().into(),
                owner.account.clone().into(),
                self.waits_to_go(owner).into(),
                search.since.map_or(i64::MIN, seconds).into(),
                search.until.map_or(i64::MAX, seconds).into(),
            ];
            for word in &words {
                let like = like(word);
                values.extend([like.clone().into(), like.into(), called(word).into()]);
            }
            values.push(i64::try_from(most).unwrap_or(i64::MAX).into());
            let mut ask = self.connection.prepare_cached(&sql)?;
            let stays = ask.query_map(rusqlite::params_from_iter(values), |row| {
                Ok(Stay {
                    id: row.get(0)?,
                    platform: owner.platform,
                    room: row.get(1)?,
                    world: row.get(2)?,
                    came: moment(row.get(3)?),
                    gone: row.get::<_, Option<i64>>(4)?.map(moment),
                    people: row.get(5)?,
                })
            })?;
            for stay in stays {
                found.push(stay?);
            }
        }
        found.sort_by_key(|stay: &Stay| std::cmp::Reverse((stay.came, stay.id)));
        found.truncate(most);
        Ok(found)
    }

    /// The first who were there, each of them once, in the order they came.
    fn met(&self, owner: &Owner, stay: i64) -> rusqlite::Result<Few<Met>> {
        let mut found = self.connection.prepare_cached(&format!(
            "SELECT person, name, met.came, COALESCE(met.gone, MAX(met.came, {END}))
             FROM met JOIN stays ON stays.id = met.stay
             WHERE stay = ?1 AND met.platform = ?2 AND met.account = ?3
             ORDER BY met.came, person"
        ))?;
        let of = (stay, owner.platform.info().acronym, &owner.account);
        let found = found.query_map(of, |row| {
            Ok(Met {
                id: row.get(0)?,
                name: row.get(1)?,
                came: moment(row.get(2)?),
                gone: row.get::<_, Option<i64>>(3)?.map(moment),
            })
        })?;
        let mut people: Vec<Met> = Vec::new();
        let mut places: BTreeMap<String, usize> = BTreeMap::new();
        for met in found {
            let met = met?;
            match places.get(&met.id).and_then(|place| people.get_mut(*place)) {
                // They came back.
                Some(before) => {
                    before.gone = before.gone.zip(met.gone).map(|(one, other)| one.max(other));
                    before.name = met.name;
                }
                None => {
                    places.insert(met.id.clone(), people.len());
                    people.push(met);
                }
            }
        }
        let is_all = people.len() <= PEOPLE_MOST;
        people.truncate(PEOPLE_MOST);
        Ok(Few {
            first: people,
            is_all,
        })
    }

    fn facts(&self, owner: &Owner, friend: &str) -> rusqlite::Result<Facts> {
        if self.gone().any(super::Gone::has_friends) {
            return Ok(Facts::default());
        }
        let of = (owner.platform.info().acronym, &owner.account, friend);
        let cleared = self
            .gone()
            .filter_map(|gone| gone.clears_since(owner))
            .max();
        let since = self.connection.query_row(
            "SELECT since, first_seen FROM friends
             WHERE platform = ?1 AND account = ?2 AND id = ?3",
            of,
            |row| {
                let first_seen: i64 = row.get(1)?;
                let since: Option<i64> = row.get(0)?;
                Ok(match (since, cleared) {
                    (Some(since), None) => Since::On(moment(since)),
                    (Some(_), Some(at)) => Since::Before(moment(first_seen.max(at))),
                    (None, _) => Since::Before(moment(first_seen)),
                })
            },
        );
        let mut names = self.connection.prepare_cached(
            "SELECT name, until FROM names
             WHERE platform = ?1 AND account = ?2 AND friend = ?3 AND until > ?4
             ORDER BY until DESC LIMIT ?5",
        )?;
        let which = (of.0, of.1, of.2, self.names_wait_to_go(owner), NAMES_MOST);
        let names = names.query_map(which, |row| Ok((row.get(0)?, moment(row.get(1)?))))?;
        let theirs = "FROM met JOIN stays ON stays.id = met.stay
                 AND stays.platform = met.platform AND stays.account = met.account
             WHERE met.platform = ?1 AND met.account = ?2 AND met.person = ?3 AND stays.came > ?4";
        let of = (of.0, of.1, of.2, self.waits_to_go(owner));
        let end = "MAX(met.came, COALESCE(met.gone, stays.gone, stays.last))";
        let (rooms, long, last) = self.connection.query_row(
            &format!(
                "SELECT COUNT(DISTINCT met.stay), COALESCE(SUM({end} - met.came), 0), MAX({end})
                 {theirs}"
            ),
            of,
            |row| {
                Ok((
                    row.get(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                ))
            },
        )?;
        let world = format!("SELECT stays.world {theirs} ORDER BY met.came DESC LIMIT 1");
        let world = self.connection.query_row(&world, of, |row| row.get(0));
        let world: Option<Option<String>> = world.optional()?;
        Ok(Facts {
            since: since.optional()?,
            names: names.collect::<rusqlite::Result<_>>()?,
            together: last.map(|last| Together {
                rooms,
                long: Duration::from_secs(long.max(0).unsigned_abs()),
                last: moment(last),
                world: world.flatten(),
            }),
        })
    }
}

impl History {
    /// Saves where the user was and who was there. The same twice is there once.
    pub fn visited(&self, owner: &Owner, moves: Moves) {
        if moves.is_empty() {
            return;
        }
        let owner = owner.clone();
        self.write(move |all| {
            let mut moves = moves.iter();
            moves.try_for_each(|(at, moved)| save(all, &owner, at, moved))
        });
        self.rooms_changed();
    }

    /// The same from a game's log. Whatever was saved from it already, or deleted
    /// since, stays as it is. Says whether it is in the file now, or has to wait.
    /// `None` when there is no history anymore.
    pub fn read_in(
        &self,
        owner: &Owner,
        parts: Vec<Part>,
    ) -> impl Future<Output = Option<bool>> + Send + use<> {
        let has_news = !parts.is_empty();
        if has_news {
            let owner = owner.clone();
            self.write(move |all| parts.iter().try_for_each(|part| read_in(all, &owner, part)));
            self.rooms_changed();
        }
        self.answer(move |book| !has_news || book.unwritten.is_empty())
    }

    /// VRX does not know anymore whether the user still is in the rooms they were in.
    /// Whoever knows says it again.
    pub fn lose_sight(&self, owner: &Owner) {
        let owner = owner.clone();
        self.write(move |all| {
            let mut ends = all.prepare_cached(
                "UPDATE stays SET is_here = 0
                 WHERE platform = ?1 AND account = ?2 AND is_here",
            )?;
            ends.execute((owner.platform.info().acronym, &owner.account))?;
            Ok(())
        });
        self.rooms_changed();
    }

    /// The newest stays, at most this many. `None` when the file did not say.
    pub fn stays(&self, cx: &App, search: Search, most: usize) -> Task<Option<Vec<Stay>>> {
        self.read(cx, move |book| book.stays(&search, most))
    }

    pub fn met(&self, cx: &App, owner: &Owner, stay: i64) -> Task<Option<Few<Met>>> {
        let owner = owner.clone();
        self.read(cx, move |book| book.met(&owner, stay))
    }

    /// What the file knows about a friend.
    pub fn facts(&self, cx: &App, owner: &Owner, friend: &str) -> Task<Option<Facts>> {
        let (owner, friend) = (owner.clone(), friend.to_owned());
        self.read(cx, move |book| book.facts(&owner, &friend))
    }
}

#[cfg(test)]
mod tests {
    use gpui::TestAppContext;
    use vrx_core::{Event, Happening};

    use std::sync::LazyLock;

    use super::*;
    use crate::{
        data::{Entry, Key},
        history::{Gone, KeepFor, Write},
        live::Listed,
    };

    fn owner(account: &str) -> Owner {
        Owner {
            platform: Platform::ALL[0],
            account: account.into(),
        }
    }

    /// Hours after some day not long ago, which is the same one for a whole run.
    fn at(hours: u64) -> SystemTime {
        static DAY: LazyLock<SystemTime> =
            LazyLock::new(|| moment(seconds(SystemTime::now()) - 60 * 60 * 48));
        *DAY + Duration::from_secs(hours * 60 * 60)
    }

    fn room(name: &str, hours: u64) -> InRoom {
        let line = Line {
            log: "live".into(),
            at: hours,
        };
        InRoom {
            room: name.into(),
            came: moment(seconds(at(hours))),
            line,
        }
    }

    fn came(id: &str, hours: u64) -> Moved {
        Moved::Came {
            id: id.into(),
            name: id.to_uppercase(),
            at: at(hours),
        }
    }

    fn went(id: &str, hours: u64) -> Moved {
        Moved::Went {
            id: id.into(),
            at: at(hours),
        }
    }

    struct Vrx {
        /// It has to end before the threads of the test do.
        history: History,
        cx: TestAppContext,
    }

    impl Vrx {
        fn new() -> Self {
            let cx = TestAppContext::single();
            let history = cx.update(|cx| History::open(None, cx));
            Self { cx, history }
        }

        fn get<R: Send + 'static>(&self, task: impl FnOnce(&History, &App) -> Task<R>) -> R {
            let task = self.cx.update(|cx| task(&self.history, cx));
            self.cx.run_until_parked();
            self.cx.foreground_executor().block_test(task)
        }

        fn stays(&self, search: Search) -> Vec<Stay> {
            self.get(|history, cx| history.stays(cx, search, 9))
                .unwrap()
        }

        /// Worlds, how long, and how many people.
        fn told(&self, words: &str) -> Vec<String> {
            let search = Search {
                of: vec![(
                    owner("me"),
                    words.split_whitespace().map(str::to_owned).collect(),
                )],
                ..Search::default()
            };
            let hours = |stay: &Stay| {
                let gone = stay.gone?.duration_since(stay.came).unwrap();
                Some(gone.as_secs() / 60 / 60)
            };
            let told = self.stays(search).into_iter().map(|stay| {
                let hours = hours(&stay).map_or("now".to_owned(), |hours| hours.to_string());
                format!("{} {hours} {}", stay.world.unwrap_or_default(), stay.people)
            });
            told.collect()
        }
    }

    /// Two rooms, of which the first has no end.
    fn moves() -> Moves {
        let (first, second) = (room("a", 1), room("b", 9));
        vec![
            (first.clone(), Moved::Entered(Some("Harbor".into()))),
            (first.clone(), came("ME", 1)),
            (first.clone(), came("mica", 1)),
            (first.clone(), went("mica", 2)),
            (first.clone(), came("mica", 3)),
            (first, came("iris", 4)),
            (second.clone(), Moved::Entered(None)),
            (second.clone(), Moved::Named("Garden_1".into())),
            (second.clone(), came("mica", 9)),
        ]
    }

    #[test]
    fn rooms_are_there_once_however_often_they_are_told() {
        let vrx = Vrx::new();
        for _ in 0..2 {
            vrx.history.visited(&owner("me"), moves());
            assert_eq!(vrx.told(""), ["Garden_1 now 1", "Harbor 3 2"]);
        }
        vrx.history
            .visited(&owner("me"), vec![(room("b", 9), Moved::Left(at(11)))]);
        assert_eq!(vrx.told(""), ["Garden_1 2 1", "Harbor 3 2"]);
        // Every word counts, and none of them is more than its letters.
        assert_eq!(vrx.told("harb IRIS"), ["Harbor 3 2"]);
        assert_eq!(vrx.told("n_1"), ["Garden_1 2 1"]);
        assert_eq!(vrx.told("r_o"), Vec::<String>::new());
        assert_eq!(vrx.told("100%"), Vec::<String>::new());

        let stays = vrx.stays(Search {
            of: vec![(owner("me"), Vec::new())],
            until: Some(at(5)),
            ..Search::default()
        });
        let [stay] = stays.as_slice() else {
            panic!("{stays:?}");
        };
        let met = |of| vrx.get(|history, cx| history.met(cx, &owner(of), stay.id));
        let met_now: Few<Met> = met("me").unwrap();
        assert!(met_now.is_all);
        // The one who came back is there once.
        let met_now = met_now.first;
        let mica = &met_now[0];
        assert_eq!((met_now.len(), mica.name.as_str()), (2, "MICA"));
        assert_eq!(mica.came, room("", 1).came);
        assert!(met("other").unwrap().first.is_empty());
    }

    /// The row says how many there were, so whoever is not listed must not look forgotten.
    #[test]
    fn only_the_first_of_a_crowd_are_listed() {
        let vrx = Vrx::new();
        for (at, many) in [(1, PEOPLE_MOST), (2, PEOPLE_MOST + 1)] {
            let room = room(&at.to_string(), at);
            let mut moves = vec![(room.clone(), Moved::Entered(Some("Station".into())))];
            let people = (0..many).map(|one| came(&format!("one-{one:03}"), at));
            // Whoever comes back is no other one.
            let people = people.chain([went("one-000", at + 1), came("one-000", at + 2)]);
            moves.extend(people.map(|moved| (room.clone(), moved)));
            vrx.history.visited(&owner("me"), moves);
            let stays = vrx.stays(Search {
                of: vec![(owner("me"), Vec::new())],
                ..Search::default()
            });
            assert_eq!(stays[0].people as usize, many);
            let met = vrx.get(|history, cx| history.met(cx, &owner("me"), stays[0].id));
            let met = met.unwrap();
            assert_eq!(met.first.len(), PEOPLE_MOST);
            assert_eq!(met.first[0].id, "one-000");
            assert_eq!(met.is_all, many == PEOPLE_MOST);
        }
    }

    #[test]
    fn a_search_finds_every_name_in_every_script() {
        let vrx = Vrx::new();
        let me = owner("me");
        let renamed = |id, name: &str, before: &str| Entry {
            id,
            event: Event {
                platform: Platform::ALL[0],
                friend_id: "mica".into(),
                name: name.into(),
                what: Happening::Renamed(before.into()),
                at: at(id.unsigned_abs()),
            },
            nameless: None,
        };
        let (first, second) = (room("a", 1), room("b", 9));
        let mut alisa = came("alisa", 1);
        if let Moved::Came { name, .. } = &mut alisa {
            *name = "Алиса".into();
        }
        let moves = vec![
            (first.clone(), Moved::Entered(Some("Über ＶＲ睡眠".into()))),
            (first, alisa),
            (second.clone(), Moved::Entered(Some("ΚΟΣΜΟΣ".into()))),
            (second, came("mica", 9)),
        ];
        vrx.history.visited(&me, moves);
        let (first, second) = (["Über ＶＲ睡眠 0 1"], ["ΚΟΣΜΟΣ now 1"]);
        vrx.history.lose_sight(&owner("other"));
        for typed in ["Über", "uber", "ＶＲ", "vr", "ｖｒ睡", "Алиса", "ber"] {
            assert_eq!(vrx.told(typed), first, "{typed}");
        }
        assert_eq!(vrx.told("ΚΟΣ"), second);
        // Somebody who was called that before, or is now.
        assert_eq!(vrx.told("eris"), Vec::<String>::new());
        let entries = vec![renamed(1, "Eris", "MICA"), renamed(2, "Naïa", "Eris")];
        vrx.history.add(&me, entries);
        for typed in ["eris", "NAÏA", "mica"] {
            assert_eq!(vrx.told(typed), second, "{typed}");
        }
        let picked = |platform| Key::new(platform, "mica");
        for (platform, count) in [(Platform::ALL[0], 1), (Platform::ALL[1], 0)] {
            let stays = vrx.stays(Search {
                of: vec![(owner("me"), vec!["sunny".into()])],
                names: Names::from([(picked(platform), ["Sunny".to_owned()].into())]),
                ..Search::default()
            });
            assert_eq!(stays.len(), count);
        }
    }

    /// The clock was ahead by a year when VRX looked for what is too old.
    #[test]
    fn a_clock_that_was_ahead_keeps_no_room_out() {
        let vrx = Vrx::new();
        let me = owner("me");
        read(&vrx, &me, in_log("one", 0));
        let ahead = seconds(SystemTime::now()) + 275 * 24 * 60 * 60;
        let until = |at| Write::Delete(Gone::Until { at });
        vrx.history.do_write(until(ahead));
        assert_eq!(vrx.told(""), Vec::<String>::new());
        read(&vrx, &me, in_log("two", 20));
        assert_eq!(vrx.told("").len(), 2);
        // What was deleted stays that way.
        vrx.history.write(|all| {
            all.execute("DELETE FROM logs", [])?;
            Ok(())
        });
        read(&vrx, &me, in_log("one", 0));
        assert_eq!(vrx.told("").len(), 2);

        // It was ahead when the user deleted all of it.
        let forget = Write::Delete(Gone::Stays {
            owner: owner("me"),
            at: ahead,
        });
        vrx.history.do_write(forget);
        vrx.history.tidy(KeepFor::Forever);
        let mut later = in_log("three", 60);
        let now = SystemTime::now() + Duration::from_secs(5);
        for (_, (room, _)) in &mut later.moves {
            room.came = now;
        }
        read(&vrx, &me, later);
        assert_eq!(vrx.told("").len(), 2);
    }

    #[test]
    fn what_is_deleted_stays_deleted() {
        let vrx = Vrx::new();
        vrx.history.visited(&owner("me"), moves());
        vrx.history.clear_stays(&owner("other"));
        assert_eq!(vrx.told("").len(), 2);
        vrx.history.clear_stays(&owner("me"));
        assert_eq!(vrx.told(""), Vec::<String>::new());
        // Where the user goes right after that counts.
        let now = InRoom {
            came: SystemTime::now(),
            ..room("c", 99)
        };
        let went = vec![(now, Moved::Entered(Some("Cafe".into())))];
        vrx.history.visited(&owner("me"), went);
        assert_eq!(vrx.told(""), ["Cafe now 0"]);
        vrx.history.visited(&owner("other"), moves());
        vrx.history.tidy(KeepFor::Session);
        let of = vec![(owner("other"), Vec::new())];
        let search = Search {
            of,
            ..Search::default()
        };
        assert_eq!(vrx.stays(search), []);
    }

    #[test]
    fn a_stay_without_an_end_ends_with_what_happened_last() {
        let vrx = Vrx::new();
        vrx.history.visited(&owner("me"), moves());
        vrx.history.lose_sight(&owner("me"));
        assert_eq!(vrx.told(""), ["Garden_1 0 1", "Harbor 3 2"]);
        // The user is still there after all.
        vrx.history
            .visited(&owner("me"), vec![(room("b", 9), came("iris", 12))]);
        assert_eq!(vrx.told(""), ["Garden_1 now 2", "Harbor 3 2"]);
        vrx.history.lose_sight(&owner("me"));
        assert_eq!(vrx.told(""), ["Garden_1 3 2", "Harbor 3 2"]);
    }

    /// The two rooms as a game's log has them, every line ten letters long. `shift` is
    /// how many hours the clock is off, because it is set to another zone.
    fn in_log(log: &str, shift: u64) -> Part {
        let log: Arc<str> = log.into();
        let hours = Duration::from_secs(shift * 60 * 60);
        let mut at = 0;
        let moves = moves().into_iter().zip((0..).step_by(10));
        let moves = moves.map(|((mut room, mut moved), line)| {
            if matches!(moved, Moved::Entered(_)) {
                at = line;
            }
            room.came += hours;
            room.line = Line {
                log: log.clone(),
                at,
            };
            match &mut moved {
                Moved::Came { at, .. } | Moved::Went { at, .. } | Moved::Left(at) => *at += hours,
                Moved::Entered(_) | Moved::Named(_) => {}
            }
            (line, (room, moved))
        });
        let moves: Vec<_> = moves.collect();
        Part {
            log,
            began: super::tests::at(0) + hours,
            from: 0,
            until: 90,
            here: moves.last().map(|(_, (room, _))| (room.clone(), true)),
            moves,
        }
    }

    fn read(vrx: &Vrx, owner: &Owner, part: Part) {
        let saved = vrx.history.read_in(owner, vec![part]);
        vrx.cx.run_until_parked();
        let saved = vrx.cx.foreground_executor().block_test(saved);
        assert_eq!(saved, Some(true));
    }

    #[test]
    fn a_log_is_saved_once_whatever_the_clock_says() {
        let vrx = Vrx::new();
        let me = owner("me");
        let told = ["Garden_1 now 1", "Harbor 3 2"];
        read(&vrx, &me, in_log("one", 0));
        assert_eq!(vrx.told(""), told);
        // VRX starts again, in another zone, and the game was closed since.
        for shift in [0, 5] {
            vrx.history.lose_sight(&me);
            assert_eq!(vrx.told(""), ["Garden_1 0 1", "Harbor 3 2"]);
            read(&vrx, &me, in_log("one", shift));
            assert_eq!(vrx.told(""), told);
        }
        // Only a part of what is there already changes nothing about it, either.
        let mut part = in_log("one", 0);
        part.moves.truncate(4);
        part.here = None;
        read(&vrx, &me, part);
        assert_eq!(vrx.told(""), told);
        // What comes later fits what was there, in whichever zone the computer is now.
        let mut part = in_log("one", 5);
        let (room, _) = part.moves.pop().unwrap().1;
        let left = Moved::Left(at(11 + 5));
        part.moves = vec![(90, (room, left))];
        (part.from, part.until, part.here) = (90, 100, None);
        read(&vrx, &me, part);
        assert_eq!(vrx.told(""), ["Garden_1 2 1", "Harbor 3 2"]);

        vrx.history.clear_stays(&me);
        for shift in [0, 5] {
            read(&vrx, &me, in_log("one", shift));
            assert_eq!(vrx.told(""), Vec::<String>::new());
        }
        // Another file is something else.
        read(&vrx, &owner("other"), in_log("one", 0));
        read(&vrx, &me, in_log("two", 60));
        assert_eq!(vrx.told("").len(), 2);
        vrx.history.clear_stays(&me);
        assert_eq!(vrx.told(""), Vec::<String>::new(), "also what is ahead");
    }

    /// The damaged file knew what was deleted and how far the log was read. Nobody else does.
    #[test]
    fn what_is_deleted_stays_deleted_when_the_file_is_damaged() {
        let folder = std::env::temp_dir().join(format!("vrx-stays-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("history.db");
        let me = owner("me");
        let vrx = || {
            let mut vrx = Vrx::new();
            vrx.history = vrx.cx.update(|cx| History::open(Some(&file), cx));
            vrx
        };
        // It shows when VRX writes there, or when it opens the file.
        for damaged in ["logs", "sqlite_schema"] {
            let before = vrx();
            read(&before, &me, in_log("one", 0));
            before.history.clear_stays(&me);
            assert_eq!(before.told(""), Vec::<String>::new());
            drop(before);
            if damaged == "logs" {
                super::super::tests::damage(&file, damaged);
            } else {
                std::fs::write(&file, damaged).unwrap();
            }
            let after = vrx();
            read(&after, &me, in_log("one", 0));
            assert_eq!(after.history.set_aside().len(), 1, "{damaged}");
            assert_eq!(after.told(""), Vec::<String>::new(), "{damaged}");
            // Where the user goes from then on counts.
            let mut later = in_log("two", 0);
            let now = SystemTime::now() + Duration::from_secs(5);
            for (_, (room, _)) in &mut later.moves {
                room.came = now;
            }
            read(&after, &me, later);
            assert_eq!(after.told("").len(), 2, "{damaged}");
            drop(after);
            std::fs::remove_file(&file).unwrap();
        }
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn what_got_lost_in_between_is_read_again() {
        let vrx = Vrx::new();
        let me = owner("me");
        let all = in_log("one", 0);
        let part = |from: usize, until: usize| Part {
            from: from as u64 * 10,
            until: until as u64 * 10,
            moves: all.moves[from..until].to_vec(),
            here: None,
            ..all.clone()
        };
        read(&vrx, &me, part(0, 3));
        // The part from three to six did not make it into the file.
        read(&vrx, &me, part(6, 9));
        assert_eq!(vrx.told(""), ["Garden_1 now 1", "Harbor 0 1"]);
        read(&vrx, &me, part(0, 9));
        assert_eq!(vrx.told(""), ["Garden_1 now 1", "Harbor 3 2"]);
        // Also what came after a gap stays deleted, whatever the clock says.
        let vrx = Vrx::new();
        read(&vrx, &me, part(6, 9));
        vrx.history.clear_stays(&me);
        read(&vrx, &me, in_log("one", 60));
        assert_eq!(vrx.told(""), Vec::<String>::new());
    }

    #[test]
    fn it_knows_about_a_friend() {
        let vrx = Vrx::new();
        let facts = |id: &'static str| {
            let facts = vrx.get(move |history, cx| history.facts(cx, &owner("me"), id));
            facts.unwrap()
        };
        assert_eq!(facts("mica"), Facts::default());
        let listed = |id: &str| Listed {
            id: id.into(),
            name: id.to_uppercase(),
            missed: 0,
        };
        let did = |id, friend: &str, what, hours| Entry {
            id,
            event: Event {
                platform: Platform::ALL[0],
                friend_id: friend.into(),
                name: friend.to_uppercase(),
                what,
                at: at(hours),
            },
            nameless: None,
        };
        let me = owner("me");
        vrx.history.add(
            &me,
            vec![
                did(1, "iris", Happening::Added, 1),
                did(2, "iris", Happening::Renamed("Eris".into()), 2),
                did(3, "iris", Happening::Renamed("Ires".into()), 3),
            ],
        );
        vrx.history
            .list(&me, vec![listed("mica"), listed("iris")], Vec::new());
        vrx.history.visited(&me, moves());
        let left = vec![(room("b", 9), Moved::Left(at(11)))];
        vrx.history.visited(&me, left);

        let iris = facts("iris");
        assert_eq!(iris.since, Some(Since::On(room("", 1).came)));
        let names: Vec<_> = iris.names.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(names, ["Ires", "Eris"]);
        let mica = facts("mica");
        assert!(matches!(mica.since, Some(Since::Before(_))));
        let together = mica.together.unwrap();
        // One hour, one until the room ended with the last who came, and two.
        assert_eq!(together.long, Duration::from_secs(4 * 60 * 60));
        assert_eq!((together.rooms, together.last), (2, room("", 11).came));
        assert_eq!(together.world.as_deref(), Some("Garden_1"));

        // Without the news about it, nobody knows since when.
        let last = seconds(SystemTime::now()) * super::super::MICROSECONDS;
        vrx.history
            .clear(&me, last, |what| !matches!(what, Happening::Offline));
        let iris = facts("iris");
        assert!(matches!(iris.since, Some(Since::Before(_))) && iris.names.is_empty());
        vrx.history.tidy(KeepFor::Session);
        assert_eq!(facts("iris"), Facts::default());
    }
}
