//! Follows which room the user is in and who else is there, for the history. No
//! platform is asked for that: one game writes it in a file on this computer, and
//! another platform says it over the live connection VRX has anyway.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    mem,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant, SystemTime},
};

use gpui::{App, Task};
use jiff::tz::TimeZone;
use vrx_core::Place;
use vrx_platforms::{Game, GameLog, Here, LogLine, Logged, limits::INSTANCE_CACHE};

use crate::{
    history::{History, InRoom, Line, Moved, Moves, Owner, Part},
    logbook,
    play::Computer,
};

/// How often VRX looks whether the game wrote something new.
const LOOK_EVERY: Duration = Duration::from_secs(5);
/// After this long without a new line, VRX looks whether the game is still open.
const QUIET_FOR: Duration = Duration::from_secs(60);
/// The most files VRX reads. The newest count.
const FILES_MOST: usize = 8;
/// The most VRX reads before it saves what that says, and in one piece.
const BYTES_AT_ONCE: usize = 4 * 1024 * 1024;
const PIECE: usize = 1024 * 1024;
/// No line VRX wants is longer.
const LONGEST_LINE: usize = 1024;
/// How much of the beginning of a file, and of the end of what was read, has to be the
/// same as before. The time is in every line, so it is not in another file.
const END: usize = 512;
/// When a clock goes back by more than this, it was set back. Two lines of the same
/// moment can be in either order.
const SET_BACK: Duration = Duration::from_secs(5);

/// How far a file is read, and what it said so far.
#[derive(Debug)]
struct Reading {
    until: u64,
    /// The beginning and the end of what is read, and when the file was made, to see
    /// whether it still is the same one. Windows can say of a new file that it was made
    /// when the one before it was.
    start: Vec<u8>,
    end: Vec<u8>,
    made: Option<SystemTime>,
    /// How long the file was, and when it was changed, the last time VRX read all of
    /// it.
    seen: Option<(u64, Option<SystemTime>)>,
    had_end: bool,
    /// When it last grew while VRX looked.
    grew: Option<Instant>,

    /// Where the line begins that is read now, and what there is of it.
    line_at: u64,
    rest: Vec<u8>,
    /// The rest of the line is not wanted, and neither is what it says.
    skips: bool,

    /// Where the computer was when VRX began to read. The clock in the file stays the
    /// same, whatever the computer's is set to later.
    zone: TimeZone,
    /// The time on the first line, and on the last.
    began: Option<SystemTime>,
    last: Option<SystemTime>,
    /// Names the file for the history: its own name, and what it begins with.
    log: Option<Arc<str>>,
    /// Whether it is the user's game. `None` until the file says who signed in.
    is_mine: Option<bool>,
    /// There was a room although the file had not said that yet.
    is_nobodys: bool,
    world: Option<String>,
    at: Option<InRoom>,
    /// The name of the world the user is in, and who else is there.
    there: (Option<String>, BTreeMap<String, String>),
    /// From when on rooms are saved, while the user may be in one from before that.
    since: Option<SystemTime>,
    /// All that is in the file so far is from before that, whatever its clock says.
    passes_over: bool,
    /// What happened and is not told yet.
    moves: Vec<(u64, (InRoom, Moved))>,
    /// Until where it is told.
    told: u64,
    /// Whether VRX said last that the user is still in the room.
    is_here: bool,
    /// Whether the last line VRX knows says that the game closed.
    is_closed: bool,
    /// When VRX last looked whether it is open, and whether it was not.
    asked: Option<Instant>,
    is_over: bool,
}

impl Reading {
    fn new(since: Option<SystemTime>) -> Self {
        Self {
            until: 0,
            start: Vec::new(),
            end: Vec::new(),
            made: None,
            seen: None,
            had_end: false,
            grew: None,
            line_at: 0,
            rest: Vec::new(),
            skips: false,
            zone: TimeZone::system(),
            began: None,
            last: None,
            log: None,
            is_mine: None,
            is_nobodys: false,
            world: None,
            at: None,
            there: Default::default(),
            since,
            passes_over: since.is_some(),
            moves: Vec::new(),
            told: 0,
            is_here: false,
            is_closed: false,
            asked: None,
            is_over: false,
        }
    }

    /// Takes in more of the file. `me` is the account VRX is signed in with.
    fn take(&mut self, name: &str, piece: &[u8], log: &GameLog, me: &str) {
        for part in piece.split_inclusive(|byte| *byte == b'\n') {
            self.until += part.len() as u64;
            let (part, ends) = match part.strip_suffix(b"\n") {
                Some(part) => (part, true),
                None => (part, false),
            };
            let room = LONGEST_LINE - self.rest.len();
            self.skips |= part.len() > room;
            self.rest.extend_from_slice(&part[..part.len().min(room)]);
            if !ends {
                continue;
            }
            let line = mem::take(&mut self.rest);
            let is_cut = mem::take(&mut self.skips);
            if let Some(mut told) = (log.read)(&String::from_utf8_lossy(&line), &self.zone) {
                // Its time still counts.
                told.what = told.what.filter(|_| !is_cut);
                let log = self
                    .log
                    .get_or_insert_with(|| log_name(name, &line))
                    .clone();
                self.hear(told, log, me);
            }
            self.line_at = self.until;
        }
        let missing = END.saturating_sub(self.start.len()).min(piece.len());
        self.start.extend_from_slice(&piece[..missing]);
        self.end.extend_from_slice(piece);
        let too_much = self.end.len().saturating_sub(END);
        self.end.drain(..too_much);
    }

    fn hear(&mut self, line: LogLine, log: Arc<str>, me: &str) {
        // Lines are in the order they were written, also when the clocks were set back.
        let is_before = self.last.is_some_and(|last| line.at + SET_BACK < last);
        let at = line.or_later.filter(|_| is_before).unwrap_or(line.at);
        self.last = Some(at);
        self.began.get_or_insert(at);
        let Some(what) = line.what else {
            return;
        };
        self.is_closed = what == Logged::Closed;
        match what {
            Logged::User(id) => {
                let is_mine = Some(id.eq_ignore_ascii_case(me));
                if self.is_mine != is_mine {
                    // What came before was another account.
                    self.leave(at);
                    self.world = None;
                }
                self.is_mine = is_mine;
            }
            Logged::World(world) => self.world = Some(world),
            Logged::Entered(room) => {
                self.leave(at);
                let world = self.world.take();
                match self.is_mine {
                    Some(true) => {
                        let line = Line {
                            log,
                            at: self.line_at,
                        };
                        let came = at;
                        self.at = Some(InRoom { room, came, line });
                        self.happened(Moved::Entered(world));
                    }
                    Some(false) => {}
                    // The game may say it in another way by now.
                    None => self.is_nobodys = true,
                }
            }
            Logged::Came { id, name } => self.happened(Moved::Came { id, name, at }),
            Logged::Went(id) => self.happened(Moved::Went { id, at }),
            Logged::Left | Logged::Closed => self.leave(at),
        }
    }

    fn happened(&mut self, moved: Moved) {
        if let Some(room) = &self.at {
            match &moved {
                Moved::Entered(world) => self.there = (world.clone(), BTreeMap::new()),
                Moved::Came { id, name, .. } => {
                    self.there.1.insert(id.clone(), name.clone());
                }
                Moved::Went { id, .. } => {
                    self.there.1.remove(id);
                }
                Moved::Named(_) | Moved::Left(_) => {}
            }
            self.moves.push((self.line_at, (room.clone(), moved)));
        }
    }

    fn leave(&mut self, at: SystemTime) {
        self.happened(Moved::Left(at));
        self.at = None;
    }

    /// The user is still in a room they came to before rooms were saved. For the history
    /// it begins now, with everyone who is there.
    fn begin_now(&mut self) {
        // The next second, because what happened in this one is not to be saved.
        let since = self
            .since
            .take()
            .map(|since| since + Duration::from_secs(1));
        let room = self.at.as_mut().zip(since);
        let is_before = |came: SystemTime, since| self.passes_over || came < since;
        let Some((room, at)) = room.filter(|(room, since)| is_before(room.came, *since)) else {
            return;
        };
        room.came = at;
        let (world, here) = self.there.clone();
        self.happened(Moved::Entered(world));
        for (id, name) in here {
            self.happened(Moved::Came { id, name, at });
        }
    }

    /// Whether the game wrote something lately, so it is open.
    fn writes(&self, now: Instant) -> bool {
        !self.is_closed && is_lately(self.grew, now)
    }

    /// Whether the game still goes on, as far as VRX can tell. When it writes nothing,
    /// VRX looks now and then how many are `open`. `others` go on more likely than it.
    fn goes_on(
        &mut self,
        now: Instant,
        others: usize,
        open: &mut impl FnMut() -> Option<usize>,
    ) -> bool {
        let is_known = self.is_closed || self.is_over || self.writes(now);
        if !is_known && !is_lately(self.asked, now) {
            self.asked = Some(now);
            // When the computer does not say it, nobody knows better.
            self.is_over = open().is_some_and(|open| others >= open);
        }
        !self.is_closed && !self.is_over
    }

    /// What is new since the last time.
    fn tell(&mut self, goes_on: bool) -> Option<Part> {
        let is_here = goes_on && self.at.is_some();
        let has_news = !self.moves.is_empty() || self.is_here != is_here;
        self.is_here = is_here;
        let here = self.at.clone().filter(|_| has_news);
        // The history has to know how far the file is read, or the next start brings back
        // what is deleted.
        let has_passed = self.passes_over;
        self.passes_over &= !self.had_end;
        if self.moves.is_empty() && here.is_none() && !has_passed {
            return None;
        }
        Some(Part {
            log: self.log.clone()?,
            began: self.began?,
            from: mem::replace(&mut self.told, self.line_at),
            until: self.line_at,
            moves: mem::take(&mut self.moves),
            here: here.map(|room| (room, is_here)),
        })
    }

    /// Whether this is the file that was read so far.
    fn is_of(&self, file: &mut File, about: &fs::Metadata) -> io::Result<bool> {
        let Some(start) = self.until.checked_sub(self.end.len() as u64) else {
            return Ok(false);
        };
        if about.len() < self.until || about.created().ok() != self.made {
            return Ok(false);
        }
        let mut is_same = |at, before: &[u8]| {
            let mut now = vec![0; before.len()];
            file.seek(SeekFrom::Start(at))?;
            file.read_exact(&mut now)?;
            io::Result::Ok(now == before)
        };
        Ok(is_same(0, &self.start)? && is_same(start, &self.end)?)
    }

    /// Reads what is new in the file, at most as much as there is `room` for. When it
    /// is another one than before, it gives back what was left to tell about that.
    fn read_on(
        &mut self,
        (folder, name): (&Path, &str),
        now: Instant,
        room: &mut usize,
        (log, me): (&GameLog, &str),
    ) -> io::Result<Option<Part>> {
        let mut file = File::open(folder.join(name))?;
        let about = file.metadata()?;
        let seen = Some((about.len(), about.modified().ok()));
        if self.seen == seen && self.made == about.created().ok() {
            return Ok(None);
        }
        // What is new in it is from just now, unless VRX was not done with it.
        let had_all = self.seen.take().is_some();
        let mut before = None;
        if self.until > 0 && !self.is_of(&mut file, &about)? {
            before = mem::replace(self, Self::new(None)).tell(false);
        }
        self.made = about.created().ok();
        file.seek(SeekFrom::Start(self.until))?;
        let mut piece = vec![0; PIECE];
        loop {
            let most = piece.len().min(*room);
            if most == 0 {
                return Ok(before);
            }
            let read = match file.read(&mut piece[..most]) {
                Ok(0) => break,
                Ok(read) => read,
                Err(error) if before.is_none() => return Err(error),
                // The next look says it.
                Err(_) => return Ok(before),
            };
            *room -= read;
            self.take(name, &piece[..read], log, me);
            if had_all {
                self.grew = Some(now);
                self.is_over = false;
            }
        }
        self.seen = seen;
        self.had_end = true;
        Ok(before)
    }
}

fn is_lately(at: Option<Instant>, now: Instant) -> bool {
    at.is_some_and(|at| now.duration_since(at) < QUIET_FOR)
}

/// Names a file for the history. The game may use a name again, but not with the same
/// first line: the time is in it.
fn log_name(name: &str, first: &[u8]) -> Arc<str> {
    // Unlike the standard library's, this number is the same with every version.
    let number = first
        .iter()
        .fold(14_695_981_039_346_656_037_u64, |sum, byte| {
            (sum ^ u64::from(*byte)).wrapping_mul(1_099_511_628_211)
        });
    format!("{name} {number:016x}").into()
}

/// What one look at the files gave.
struct Look {
    parts: Vec<Part>,
    /// Whether there is more to read right away.
    has_more: bool,
    /// What could be read counts, also when something else could not.
    went: io::Result<()>,
    /// A file has rooms, and does not say who signed in.
    is_nobodys: bool,
}

/// Reads what a game writes down, a little more with every look.
struct Reader {
    log: GameLog,
    me: String,
    /// Where it writes. The first that is there.
    folders: Vec<PathBuf>,
    /// When rooms began to be saved, if that is just now.
    since: Option<SystemTime>,
    files: BTreeMap<String, Reading>,
    /// Whether it read all there was once. A file that comes later is from just now.
    had_all: bool,
}

impl Reader {
    /// `home` is the user's own folder.
    fn new(log: GameLog, me: String, home: &Path, since: Option<SystemTime>) -> Self {
        let folders = log.folders.iter().map(|folder| home.join(folder));
        Self {
            log,
            me,
            folders: folders.collect(),
            since,
            files: BTreeMap::new(),
            had_all: false,
        }
    }

    /// The newest files the game wrote, the oldest first.
    fn names(&self, folder: &Path) -> io::Result<BTreeSet<String>> {
        let mut names = BTreeSet::new();
        for file in fs::read_dir(folder)? {
            let file = file?;
            // Never a link to somewhere else.
            if file.file_type()?.is_file()
                && let Ok(name) = file.file_name().into_string()
                && (self.log.is_file)(&name)
            {
                names.insert(name);
                if names.len() > FILES_MOST {
                    names.pop_first();
                }
            }
        }
        Ok(names)
    }

    /// Reads what is new in every file, each by itself: the game can be open more than
    /// once. `open` says how many times it is, for a room where nothing happens
    /// anymore.
    fn look(&mut self, now: Instant, mut open: impl FnMut() -> Option<usize>) -> Look {
        let mut look = Look {
            parts: Vec::new(),
            has_more: false,
            went: Ok(()),
            is_nobodys: false,
        };
        let Some(folder) = self.folders.iter().find(|folder| folder.is_dir()) else {
            self.had_all = true;
            return look;
        };
        let names = match self.names(folder) {
            Ok(names) => names,
            Err(error) => {
                look.went = Err(error);
                return look;
            }
        };
        let gone = self
            .files
            .extract_if(.., |name, _| !names.contains(name))
            .filter_map(|(_, mut reading)| reading.tell(false));
        look.parts.extend(gone);
        let mut room = BYTES_AT_ONCE;
        for name in names {
            if room == 0 {
                // The next look goes on here.
                break;
            }
            let reading = self.files.entry(name.clone()).or_insert_with(|| Reading {
                grew: self.had_all.then_some(now),
                ..Reading::new(self.since.filter(|_| !self.had_all))
            });
            let file = (folder.as_path(), name.as_str());
            match reading.read_on(file, now, &mut room, (&self.log, &self.me)) {
                Ok(before) => look.parts.extend(before),
                Err(error) => look.went = Err(error),
            }
        }
        look.has_more = room == 0;
        self.had_all |= !look.has_more;
        let writes = |reading: &&Reading| reading.writes(now);
        let mut others = self.files.values().filter(writes).count();
        let mut parts = Vec::new();
        // Of those that write nothing, the newest are open most likely.
        for reading in self.files.values_mut().rev() {
            if reading.passes_over {
                reading.moves.clear();
            }
            // Before all of it was read once, the rest may say more.
            let goes_on = reading.had_end && reading.goes_on(now, others, &mut open);
            if goes_on {
                reading.begin_now();
            }
            others += usize::from(goes_on && !reading.writes(now));
            parts.extend(reading.tell(goes_on));
        }
        look.parts.extend(parts.into_iter().rev());
        look.is_nobodys = self.files.values().any(|reading| reading.is_nobodys);
        look
    }
}

/// Reads the log of a game for as long as it is kept.
pub struct Reads {
    goes_on: GoesOn,
    _task: Task<()>,
}

impl Drop for Reads {
    fn drop(&mut self) {
        self.goes_on.end();
    }
}

/// Whether what is read still counts. After its end nothing more gets to the history,
/// so whoever reads next is the only one.
#[derive(Clone)]
struct GoesOn(Arc<Mutex<bool>>);

impl GoesOn {
    fn end(&self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = false;
    }

    /// Does this unless it is over, and not while it ends.
    fn before_the_end<R>(&self, act: impl FnOnce() -> R) -> Option<R> {
        let goes_on = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        goes_on.then(act)
    }
}

/// Saves which rooms the user was in, as the game writes it down. The files are read
/// from their beginning: what happened while VRX was closed is in them, and nothing is
/// saved twice. `since` is when rooms began to be saved, if that is just now.
pub fn read_log(
    cx: &App,
    (log, game): (GameLog, Game),
    owner: Owner,
    since: Option<SystemTime>,
    history: History,
    computer: Arc<dyn Computer>,
) -> Option<Reads> {
    if log.folders.is_empty() {
        return None;
    }
    let mut reader = Reader::new(log, owner.account.clone(), &dirs::home_dir()?, since);
    let clock = cx.background_executor().clone();
    let goes_on = GoesOn(Arc::new(Mutex::new(true)));
    let counts = goes_on.clone();
    let reading = cx
        .background_executor()
        .spawn_dedicated(move |_| async move {
            let (mut has_said, mut has_said_whose) = (false, false);
            loop {
                let open = || Some(computer.open_games(&[game])?.len());
                let look = reader.look(Instant::now(), open);
                let saved = counts.before_the_end(|| history.read_in(&owner, look.parts));
                let Some(saved) = saved else {
                    return;
                };
                // The file keeps the rest until there is somewhere to put it.
                match saved.await {
                    Some(true) => {}
                    Some(false) => {
                        while history.is_behind() {
                            clock.timer(LOOK_EVERY).await;
                        }
                    }
                    None => return,
                }
                // The game may have it for itself right now.
                if let Err(error) = look.went
                    && !mem::replace(&mut has_said, true)
                {
                    logbook::write_why("The game's log could not be read", &error);
                }
                // Then none of them show, and nobody can tell why. A game may say it in
                // another way after an update.
                if look.is_nobodys && !mem::replace(&mut has_said_whose, true) {
                    logbook::write("The game's log has instances, but does not say who signed in");
                }
                if !look.has_more {
                    clock.timer(LOOK_EVERY).await;
                }
            }
        });
    Some(Reads {
        goes_on,
        _task: reading,
    })
}

/// How many instances VRX remembers who was in. The user may go to one of them.
const SEEN_MOST: usize = 20;

/// The room of the user where the live connection says it.
#[derive(Debug)]
struct Mine {
    room: InRoom,
    world: Option<String>,
    /// Friends the connection says are there.
    friends: BTreeSet<String>,
    /// Everyone who came and did not go, as far as VRX can tell.
    here: BTreeSet<String>,
}

/// Follows the user on a platform whose live connection says where everyone is.
#[derive(Debug)]
pub struct Following {
    /// Tells the rooms of this one from all others, together with their number.
    name: Arc<str>,
    rooms: u64,
    mine: Option<Mine>,
    /// Who was in an instance when VRX looked it up for its name.
    seen: BTreeMap<String, (SystemTime, Vec<Here>)>,
}

impl Default for Following {
    fn default() -> Self {
        let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH);
        Self {
            name: format!("live {}", now.unwrap_or_default().as_nanos()).into(),
            rooms: 0,
            mine: None,
            seen: BTreeMap::new(),
        }
    }
}

impl Following {
    /// VRX looked up an instance, and this is who was in it.
    pub fn saw(&mut self, instance: &str, here: Vec<Here>, now: SystemTime) {
        self.seen.retain(|_, (at, _)| is_fresh(*at, now));
        while self.seen.len() >= SEEN_MOST {
            let oldest = self.seen.iter().min_by_key(|(_, (at, _))| *at);
            let Some(oldest) = oldest.map(|(instance, _)| instance.clone()) else {
                break;
            };
            self.seen.remove(&oldest);
        }
        self.seen.insert(instance.to_owned(), (now, here));
    }

    /// Takes in where the user is, and which friends are there too. Gives back what is
    /// new about it.
    pub fn hear(&mut self, place: Option<&Place>, friends: Vec<Here>, now: SystemTime) -> Moves {
        let mut moves = Moves::new();
        let place = place.filter(|place| !place.instance_id.is_empty());
        let is_there = |mine: &Mine| place.is_some_and(|it| it.instance_id == mine.room.room);
        if let Some(gone) = self.mine.take_if(|mine| !is_there(mine)) {
            moves.push((gone.room, Moved::Left(now)));
        }
        let Some(place) = place else {
            return moves;
        };
        let world = place.world_name();
        let mine = self.mine.get_or_insert_with(|| {
            let line = Line {
                log: self.name.clone(),
                at: self.rooms,
            };
            self.rooms += 1;
            let room = InRoom {
                room: place.instance_id.clone(),
                came: now,
                line,
            };
            moves.push((room.clone(), Moved::Entered(world.map(str::to_owned))));
            Mine {
                room,
                world: world.map(str::to_owned),
                friends: BTreeSet::new(),
                here: BTreeSet::new(),
            }
        });
        let mut news = Vec::new();
        if let Some(world) = world.filter(|_| mine.world.as_deref() != world) {
            mine.world = Some(world.to_owned());
            news.push(Moved::Named(world.to_owned()));
        }
        // They were there before the user, as far as anybody can tell.
        let seen = self.seen.remove(&mine.room.room);
        let seen = seen.filter(|(at, _)| is_fresh(*at, now));
        for Here { id, name } in seen.into_iter().flat_map(|(_, here)| here) {
            if mine.here.insert(id.clone()) {
                let at = mine.room.came;
                news.push(Moved::Came { id, name, at });
            }
        }
        let gone = mine.friends.iter();
        let gone = gone.filter(|id| !friends.iter().any(|one| one.id == **id));
        for id in gone.cloned().collect::<Vec<_>>() {
            mine.friends.remove(&id);
            mine.here.remove(&id);
            news.push(Moved::Went { id, at: now });
        }
        for Here { id, name } in friends {
            // Without a name yet, they come with the next news.
            if name.is_empty() || !mine.friends.insert(id.clone()) {
                continue;
            }
            if mine.here.insert(id.clone()) {
                news.push(Moved::Came { id, name, at: now });
            }
        }
        moves.extend(news.into_iter().map(|news| (mine.room.clone(), news)));
        moves
    }
}

fn is_fresh(at: SystemTime, now: SystemTime) -> bool {
    now.duration_since(at).is_ok_and(|age| age < INSTANCE_CACHE)
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use vrx_core::Platform;

    use super::*;

    #[test]
    fn it_remembers_only_a_few_instances() {
        let mut following = Following::default();
        for at in 0..100_u64 {
            let now = SystemTime::UNIX_EPOCH + Duration::from_secs(at);
            following.saw(&at.to_string(), Vec::new(), now);
        }
        assert_eq!(following.seen.len(), SEEN_MOST);
        assert!(following.seen.contains_key("99"));
    }

    /// A line is a time in seconds, what happened, and who or where.
    fn read(line: &str, _zone: &TimeZone) -> Option<LogLine> {
        let mut parts = line.splitn(3, ' ');
        let at = SystemTime::UNIX_EPOCH + Duration::from_secs(parts.next()?.parse().ok()?);
        let what = parts.next()?;
        let of = parts.next().unwrap_or_default().to_owned();
        let what = match what {
            "user" => Some(Logged::User(of)),
            "world" => Some(Logged::World(of)),
            "room" => Some(Logged::Entered(of)),
            "came" => Some(Logged::Came {
                name: of.to_uppercase(),
                id: of,
            }),
            "went" => Some(Logged::Went(of)),
            "left" => Some(Logged::Left),
            "closed" => Some(Logged::Closed),
            _ => None,
        };
        Some(LogLine {
            at,
            or_later: None,
            what,
        })
    }

    fn told(moves: Moves) -> Vec<String> {
        let after = |at: SystemTime| at.duration_since(SystemTime::UNIX_EPOCH).unwrap().as_secs();
        let told = moves.into_iter().map(|(room, moved)| {
            let what = match moved {
                Moved::Entered(world) => format!("in {}", world.unwrap_or_default()),
                Moved::Named(world) => format!("is {world}"),
                Moved::Came { name, at, .. } => format!("{name} came {}", after(at)),
                Moved::Went { id, at } => format!("{id} went {}", after(at)),
                Moved::Left(at) => format!("left {}", after(at)),
            };
            format!("{}@{} {what}", room.room, after(room.came))
        });
        told.collect()
    }

    struct Game {
        home: PathBuf,
        reader: Reader,
        now: Instant,
    }

    impl Drop for Game {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.home).ok();
        }
    }

    impl Game {
        fn new(name: &str) -> Self {
            let home = std::env::temp_dir().join(format!("vrx-{name}-{}", std::process::id()));
            fs::create_dir_all(home.join("log")).unwrap();
            let log = GameLog {
                folders: &["nowhere", "log"],
                is_file: |name| name.starts_with("log_"),
                read,
            };
            let reader = Reader::new(log, "me".into(), &home, None);
            let now = Instant::now();
            Self { home, reader, now }
        }

        fn write(&self, file: &str, text: &str) {
            let mut options = File::options();
            let file = options
                .create(true)
                .append(true)
                .open(self.home.join("log").join(file));
            file.unwrap().write_all(text.as_bytes()).unwrap();
        }

        fn look(&mut self, open: usize) -> Vec<String> {
            let look = self.reader.look(self.now, || Some(open));
            look.went.unwrap();
            let mut all = Vec::new();
            for part in look.parts {
                assert!(part.from <= part.until);
                assert!(
                    part.moves
                        .iter()
                        .all(|(line, _)| (part.from..=part.until).contains(line))
                );
                all.extend(told(
                    part.moves.into_iter().map(|(_, moved)| moved).collect(),
                ));
                let here = part.here.filter(|(_, is_here)| !is_here);
                all.extend(here.map(|(room, _)| format!("{} is over", room.room)));
            }
            all
        }
    }

    #[test]
    fn it_reads_what_the_game_writes_down() {
        let mut game = Game::new("log");
        assert!(game.look(1).is_empty());
        game.write(
            "log_1",
            "1 user ME\n2 world Harbor\n3 room a\n4 came me\n5 ca",
        );
        assert_eq!(game.look(1), ["a@3 in Harbor", "a@3 ME came 4"]);
        game.write("log_1", "me mica\r\nnothing\n");
        // The end of a line belongs to its start, whenever it comes.
        assert_eq!(game.look(1), ["a@3 MICA\r came 5"]);
        game.write("log_1", &"x".repeat(3 * LONGEST_LINE));
        game.write("log_1", "9 room b\n6 went mica\n7 room b\n8 left\n");
        assert_eq!(
            game.look(1),
            ["a@3 mica went 6", "a@3 left 7", "b@7 in ", "b@7 left 8"]
        );
        assert!(game.look(1).is_empty());
    }

    /// None of its rooms show then, and nobody could tell why.
    #[test]
    fn it_notices_a_room_in_a_file_that_does_not_say_whose_it_is() {
        let mut game = Game::new("log-nobody");
        let is_nobodys = |game: &mut Game| game.reader.look(game.now, || Some(1)).is_nobodys;
        game.write("log_1", "1 user me\n2 room a\n");
        game.write("log_2", "1 user somebody else\n2 room b\n");
        assert!(!is_nobodys(&mut game));
        game.write("log_3", "3 room c\n4 user me\n5 room d\n");
        assert!(is_nobodys(&mut game));
    }

    #[test]
    fn a_room_ends_with_the_game() {
        let mut game = Game::new("log-end");
        game.write("log_1", "1 user me\n2 room a\n3 came mica\n");
        assert_eq!(game.look(1).len(), 2);
        game.now += QUIET_FOR;
        assert!(game.look(1).is_empty());
        game.now += QUIET_FOR;
        assert_eq!(game.look(0), ["a is over"]);
        game.now += QUIET_FOR;
        assert!(game.look(1).is_empty(), "it is another start of the game");
        // Then there is more in it after all.
        game.write("log_1", "4 went mica\n");
        assert_eq!(game.look(0), ["a@2 mica went 4"]);
        // What was closed before VRX started is over at once.
        let mut later = Reader::new(game.reader.log, "me".into(), &game.home, None);
        let look = later.look(game.now, || Some(0));
        assert_eq!(look.parts.len(), 1);
        assert!(matches!(&look.parts[0].here, Some((_, false))));
        // When the game says so itself, nobody has to look, whatever comes after.
        game.write("log_1", "5 closed\n6 bye\n");
        let look = game.reader.look(game.now, || unreachable!());
        assert_eq!(
            told(
                look.parts[0]
                    .moves
                    .iter()
                    .map(|(_, moved)| moved.clone())
                    .collect()
            ),
            ["a@2 left 5"]
        );
        game.now += QUIET_FOR;
        assert!(
            game.reader
                .look(game.now, || unreachable!())
                .parts
                .is_empty()
        );
    }

    #[test]
    fn two_games_do_not_get_in_each_others_way() {
        let mut game = Game::new("log-two");
        game.write("log_1", "1 user me\n2 room a\n");
        game.look(1);
        game.write("log_2", "3 user other\n4 room b\n");
        game.write("log_1", "5 came mica\n");
        assert_eq!(game.look(1), ["a@2 MICA came 5"]);
        game.write("log_1", "6 came iris\n");
        assert_eq!(game.look(1), ["a@2 IRIS came 6"]);
        // As long as both are open, being quiet does not matter.
        game.now += QUIET_FOR;
        assert!(game.look(2).is_empty());
        game.now += QUIET_FOR;
        // Of two, the one that writes something is open.
        game.write("log_1", "7 went mica\n");
        assert_eq!(game.look(1), ["a@2 mica went 7"]);
        assert!(game.reader.files["log_2"].is_over);
        // Otherwise it is the newer one, unless that has closed.
        game.write("log_3", "8 user me\n9 room c\n");
        assert_eq!(game.look(1), ["c@9 in "]);
        game.now += QUIET_FOR;
        assert_eq!(game.look(1), ["a is over"]);
        game.write("log_1", "10 came iris\n");
        game.write("log_3", "11 closed\n");
        assert_eq!(game.look(1), ["a@2 IRIS came 10", "c@9 left 11"]);
        game.now += QUIET_FOR;
        assert!(game.look(1).is_empty());
    }

    #[test]
    fn a_long_log_comes_in_pieces() {
        let mut game = Game::new("log-long");
        game.write("log_1", "1 user me\n2 room a\n");
        let noise = format!("3 {}\n", "x".repeat(LONGEST_LINE / 2));
        game.write("log_1", &noise.repeat(BYTES_AT_ONCE / noise.len() + 1));
        game.write("log_1", "4 room b\n");
        // What is read so far says nothing about now.
        let look = game.reader.look(game.now, || unreachable!());
        assert!(look.has_more);
        assert!(matches!(&look.parts[0].here, Some((_, false))));
        let look = game.reader.look(game.now, || Some(1));
        assert!(!look.has_more);
        assert!(matches!(&look.parts[0].here, Some((room, true)) if room.room == "b"));
    }

    #[test]
    fn a_game_that_waits_to_be_read_is_still_open() {
        let mut game = Game::new("log-waits");
        game.write("log_1", "1 user me\n2 room a\n");
        game.write("log_2", "3 user me\n4 room b\n");
        assert_eq!(game.look(2), ["a@2 in ", "b@4 in "]);
        let noise = format!("5 {}\n", "x".repeat(LONGEST_LINE / 2));
        game.write("log_1", &noise.repeat(BYTES_AT_ONCE / noise.len() + 1));
        game.write("log_2", "6 came mica\n");
        assert!(game.look(2).is_empty());
        assert_eq!(game.look(2), ["b@4 MICA came 6"]);
    }

    #[test]
    fn the_room_the_user_is_in_begins_when_rooms_are_saved() {
        let mut game = Game::new("log-since");
        let since = SystemTime::UNIX_EPOCH + Duration::from_secs(9);
        game.reader.since = Some(since);
        // In a game that is closed, nobody is in a room now.
        game.write("log_0", "1 user me\n2 room z\n");
        game.write(
            "log_1",
            "1 user me\n2 room a\n3 left\n4 world Harbor\n5 room b\n",
        );
        game.write("log_1", "6 came mica\n7 came iris\n8 went mica\n");
        // The computer was in another zone when the game wrote this.
        game.write("log_2", "1 user me\n90 room y\n91 left\n");
        let look = game.reader.look(game.now, || Some(2));
        let until: Vec<_> = look.parts.iter().map(|part| part.until).collect();
        let ends = ["log_0", "log_1", "log_2"].map(|name| {
            let file = game.home.join("log").join(name);
            file.metadata().unwrap().len()
        });
        assert_eq!(until, ends, "the next start does not read it again");
        let moves = look.parts.into_iter().flat_map(|part| part.moves);
        assert_eq!(
            told(moves.map(|(_, moved)| moved).collect()),
            ["b@10 in Harbor", "b@10 IRIS came 10"]
        );
        game.write("log_1", "11 went iris\n12 left\n13 room c\n");
        assert_eq!(
            game.look(1),
            ["b@10 iris went 11", "b@10 left 12", "c@13 in "]
        );
        // What the game writes from now on is no longer from before.
        game.write("log_3", "14 user me\n15 room d\n16 left\n");
        assert_eq!(game.look(1), ["d@15 in ", "d@15 left 16"]);
    }

    #[test]
    fn whoever_reads_no_more_says_no_more() {
        let goes_on = GoesOn(Arc::new(Mutex::new(true)));
        let reads = Reads {
            goes_on: goes_on.clone(),
            _task: Task::ready(()),
        };
        assert_eq!(goes_on.before_the_end(|| 7), Some(7));
        drop(reads);
        assert_eq!(goes_on.before_the_end(|| unreachable!()), None::<u32>);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_cannot_be_read_keeps_nothing_from_the_others() {
        use std::os::unix::fs::PermissionsExt;

        let mut game = Game::new("log-closed");
        game.write("log_1", "1 user me\n2 room a\n");
        game.look(1);
        game.write("log_1", "3 came mica\n");
        game.write("log_2", "4 user me\n");
        game.write("log_3", "5 user me\n");
        let closed = |mode| {
            let file = game.home.join("log/log_2");
            fs::set_permissions(file, fs::Permissions::from_mode(mode)).unwrap();
        };
        closed(0);
        let look = game.reader.look(game.now, || Some(1));
        assert!(look.went.is_err());
        assert_eq!(look.parts.len(), 1);
        closed(0o600);
        assert!(game.look(1).is_empty());
    }

    #[test]
    fn another_account_in_the_same_game_is_not_the_users() {
        let mut game = Game::new("log-switch");
        game.write(
            "log_1",
            "1 user me\n2 room a\n3 world Harbor\n4 user other\n",
        );
        assert_eq!(game.look(1), ["a@2 in ", "a@2 left 4"]);
        game.write("log_1", "5 came mica\n6 room b\n7 came mica\n");
        assert!(game.look(1).is_empty());
        game.write("log_1", "8 user me\n9 came mica\n10 room c\n");
        assert_eq!(game.look(1), ["c@10 in "]);
        // Signing in once more changes nothing.
        game.write("log_1", "11 user me\n12 came mica\n");
        assert_eq!(game.look(1), ["c@10 MICA came 12"]);
    }

    #[test]
    fn the_hour_that_comes_twice_is_in_the_order_of_the_lines() {
        let read = |line: &str, zone: &TimeZone| {
            let mut line = read(line, zone)?;
            // The clocks went back by a hundred seconds.
            line.or_later = Some(line.at + Duration::from_secs(100));
            Some(line)
        };
        let log = GameLog {
            folders: &[],
            is_file: |_| true,
            read,
        };
        let mut reading = Reading::new(None);
        // Two lines of the same moment are not in order, and only one that VRX does not
        // need tells that the clocks went back.
        let long = "x".repeat(LONGEST_LINE);
        let text = format!("1 user me\n50 room a\n49 came iris\n20 {long}\n60 went iris\n");
        reading.take("log_1", text.as_bytes(), &log, "me");
        let part = reading.tell(true).unwrap();
        let moves = part.moves.into_iter().map(|(_, moved)| moved);
        assert_eq!(
            told(moves.collect()),
            ["a@50 in ", "a@50 IRIS came 49", "a@50 iris went 160"]
        );
    }

    #[test]
    fn somebody_elses_game_is_not_the_users() {
        let mut game = Game::new("log-whose");
        game.write("log_1", "1 user other\n2 room a\n3 came mica\n4 left\n");
        // Here nobody says whose it is. The user can be a guest of somebody else.
        game.write("log_2", "5 room b\n6 came mica\n7 came me\n");
        assert!(game.look(1).is_empty());
        game.write("log_2", "8 user me\n9 came iris\n10 room c\n");
        assert_eq!(game.look(1), ["c@10 in "]);
    }

    #[test]
    fn a_file_that_starts_again_is_read_again() {
        let mut game = Game::new("log-again");
        game.write("log_1", "1 user me\n2 room a\n3 left\n");
        assert_eq!(game.look(1).len(), 2);
        fs::remove_file(game.home.join("log/log_1")).unwrap();
        game.write("log_1", "4 user me\n5 room b\n");
        assert_eq!(game.look(1), ["b@5 in "]);
        // Also when it is not shorter, and somebody else's.
        let first = game.reader.files["log_1"].log.clone();
        fs::remove_file(game.home.join("log/log_1")).unwrap();
        game.write("log_1", "6 user other\n7 room c\n8 room d\n9 room e\n");
        assert_eq!(game.look(1), ["b is over"]);
        assert_ne!(game.reader.files["log_1"].log, first);
        // Also when it ends with the same.
        let same = "nothing ".repeat(END / 8);
        game.write("log_2", &format!("1 user me\n2 room f\n{same}\n"));
        assert_eq!(game.look(1), ["f@2 in "]);
        fs::remove_file(game.home.join("log/log_2")).unwrap();
        game.write("log_2", &format!("1 user an\n2 room f\n{same}\n3 room g\n"));
        assert_eq!(game.look(1), ["f is over"]);
    }

    /// A world with a star is one the platform named itself.
    fn place(instance: &str, world: &str) -> Place {
        let platform = Platform::ALL[0];
        Place {
            world_id: world.strip_suffix('*').unwrap_or_default().into(),
            world: world.into(),
            instance_id: instance.into(),
            access: vrx_core::AccessTier::Public.on(platform),
        }
    }

    #[test]
    fn it_follows_the_live_connection() {
        let at = |seconds| SystemTime::UNIX_EPOCH + Duration::from_secs(seconds);
        let here = |id: &str| Here {
            id: id.into(),
            name: id.to_uppercase(),
        };
        let mut following = Following::default();
        let mut hear = |place: Option<Place>, friends: &[&str], seconds| {
            let friends = friends.iter().map(|id| here(id)).collect();
            told(following.hear(place.as_ref(), friends, at(seconds)))
        };
        assert!(hear(None, &[], 1).is_empty());
        assert_eq!(
            hear(Some(place("a", "")), &["mica"], 2),
            ["a@2 in ", "a@2 MICA came 2"]
        );
        following.saw("a", vec![here("mica"), here("sam")], at(3));
        following.saw("b", vec![here("iris")], at(3));
        let mut hear = |place: Option<Place>, friends: &[&str], seconds| {
            let friends = friends.iter().map(|id| here(id)).collect();
            told(following.hear(place.as_ref(), friends, at(seconds)))
        };
        assert_eq!(
            hear(Some(place("a", "Our room")), &["mica"], 4),
            ["a@2 SAM came 2"]
        );
        // What somebody calls the room is not its world's name, and takes nothing away.
        assert_eq!(
            hear(Some(place("a", "Harbor*")), &["mica"], 4),
            ["a@2 is Harbor*"]
        );
        assert!(hear(Some(place("a", "Our room")), &["mica"], 4).is_empty());
        assert_eq!(
            hear(Some(place("a", "Our room")), &[], 5),
            ["a@2 mica went 5"]
        );
        // Who was there long ago may be gone.
        let later = 3 + INSTANCE_CACHE.as_secs();
        assert_eq!(
            hear(Some(place("b", "")), &[], later),
            [format!("a@2 left {later}"), format!("b@{later} in ")]
        );
        assert_eq!(hear(None, &[], 999), [format!("b@{later} left 999")]);
    }

    #[test]
    fn the_same_room_again_is_another_stay() {
        let mut following = Following::default();
        let now = SystemTime::now();
        let mut lines = Vec::new();
        for room in ["a", "b", "a"] {
            let moves = following.hear(Some(&place(room, "")), Vec::new(), now);
            lines.push(moves.last().unwrap().0.line.clone());
        }
        lines.dedup();
        assert_eq!(lines.len(), 3);
        let other = Following::default().hear(Some(&place("a", "")), Vec::new(), now);
        assert!(!lines.contains(&other[0].0.line));
    }
}
