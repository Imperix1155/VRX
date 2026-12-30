//! A platform that does not exist, for pictures and tests. It has everything in
//! `sample.rs`, signs in whoever asks, and a few words make it do something else.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs::File,
    io::{self, Cursor},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicU32, Ordering},
    },
    time::{Duration, Instant, SystemTime},
};

use anyhow::{Context as _, Result as Tried, anyhow};
use gpui::{App, AssetRegistry, RenderImage, SvgRenderer, Task};
use image::{ImageFormat, RgbaImage};
use jiff::{ToSpan, ZonedDateTime};
use sha2::{Digest, Sha512};
use vrx_core::{
    Access, Avatar, Door, Event, FavoriteChange, FavoriteKind, FavoriteWorld, FavoriteWorlds,
    Friend, Group, Happening, InGroup, InboxItem, Mark, MyChanges, MyProfile, MyStatus, Place,
    Platform, Presence, Profile, Rating, Room, Secret, UserStatus, Visit, World,
};
use vrx_platforms::{
    Account, Adapter, Asked as Requests, Belongings, Caller, CodeFrom, Counts, Elsewhere,
    Favorites, Few, Folders, Found, Friends, Game, GameLog, Known, LinkTo, LooksUp, Me,
    MemoryVault, News, Notes, OtherApp, People, Play, Problem, Regrouped, Roster, Saved, Session,
    SignIn, Step, Stop, Vault, Waiting, WorldList, Worlds,
};
use vrx_ui::Ui;
use vrx_updates::{Channel, Pack, Packed, Release, Source, Trouble, Version};

use crate::{
    accounts::Accounts,
    alerts::Alert,
    data::{Entry, Key},
    headset::StaysFor,
    history::{FIRST_PAGE, History, InRoom, Line, Moved, Moves, Numbers, Owner},
    link::{Links, hear},
    live::Listed,
    play::{Chance, Computer, Handed},
    report::{Meter, Used},
    sample::{Sample, sample},
    store::Store,
    words::clock_in_row_seen_from,
};

/// Passwords and codes that do not simply work.
pub const WRONG: &str = "wrong";
pub const NEEDS_CODE: &str = "code";
/// Signs in, but gives no answer the first [`TIMES_AWAY`] times it is asked
/// whether that still works.
pub const GOES_AWAY: &str = "away";
pub const TIMES_AWAY: u32 = 2;
/// The same, but the platform says that it is broken.
pub const BREAKS: &str = "breaks";
/// Signs in, but the platform has ended it when asked.
pub const ENDS: &str = "ends";
/// Pronouns that a platform takes, but then nothing else.
pub const HALF: &str = "half";
/// Gives a new key when asked, and the old one never works again.
pub const CHANGES: &str = "changes";
pub const CHANGED: &str = "changed";
/// Signs in, but gives no answer to anything else.
pub const SILENT: &str = "silent";
/// Signs in, but no live connection ever comes.
pub const DEAF: &str = "deaf";
/// The same, and the list of friends only comes the first time.
pub const FADES: &str = "fades";
/// Does what the user wants changed, but never says so.
pub const VAGUE: &str = "vague";
/// With this, a person's profile only says a note once the user saved the next one.
pub const LATE: &str = "late";
/// Signs in, but the list of friends only comes every second time, and then every
/// second time without the rest of it.
pub const MOODY: &str = "moody";
/// Signs in, but the lists of friends, avatars, groups and favorite worlds never come
/// whole, and there are more groups of favorites.
pub const GAPS: &str = "gaps";
/// Signs in, but the platform says that it is broken whenever it is asked whether that
/// still works, or about a world or an instance.
pub const DOWN: &str = "down";
/// With this key, one of the user's favorite worlds is gone.
pub const LOSES: &str = "loses";
/// Signs in, and the groups of favorites are in another order each time.
pub const RESTLESS: &str = "restless";

/// A world and an instance about which the platform only says that it is broken.
pub const LOST: &str = "lost";

/// Whose account it is when a code signs in, and who is signed in from the
/// start.
pub(crate) const SOMEONE: &str = "Mica";

/// What was asked of the platforms, for tests that count it, and what time their clocks say.
#[derive(Clone, Default)]
pub struct Asked {
    all: Arc<Mutex<Vec<(Platform, &'static str)>>>,
    time: Arc<Mutex<Option<(Instant, SystemTime)>>>,
}

impl Asked {
    fn note(&self, platform: Platform, what: &'static str) {
        let mut asked = self.all.lock().unwrap_or_else(PoisonError::into_inner);
        asked.push((platform, what));
    }

    /// What their answers say from now on about the time.
    pub fn say_that_it_is(&self, time: Option<SystemTime>) {
        let said = time.map(|time| (Instant::now(), time));
        *self.time.lock().unwrap_or_else(PoisonError::into_inner) = said;
    }

    /// Everything since the last time, by what it was, and how often on the
    /// platform that got the most.
    pub fn take(&self) -> BTreeMap<&'static str, usize> {
        let asked = std::mem::take(&mut *self.all.lock().unwrap_or_else(PoisonError::into_inner));
        let mut most = BTreeMap::new();
        for (_, what) in &asked {
            let on = |platform| {
                asked
                    .iter()
                    .filter(|one| **one == (platform, *what))
                    .count()
            };
            let count = Platform::ALL.iter().map(|platform| on(*platform)).max();
            most.insert(*what, count.unwrap_or_default());
        }
        most
    }
}

/// Every link that would open a game begins with this.
const LINKS: &str = "pretend://join?";

pub(crate) struct Pretend {
    platform: Platform,
    /// The same as the real platform there.
    looks_up: LooksUp,
    repeats_inbox: bool,
    sample: Arc<Sample>,
    asked: Asked,
    /// What the user put on last.
    worn: Mutex<Option<Avatar>>,
    /// Whom the user blocks, how they rated worlds, and what they say about themselves.
    blocked: Mutex<BTreeSet<String>>,
    ratings: Mutex<BTreeMap<String, Rating>>,
    me: Mutex<MyProfile>,
    /// The groups of favorites that the user changed for somebody or something, and what
    /// they noted about people.
    favorites: Mutex<BTreeMap<(FavoriteKind, String), Vec<InGroup>>>,
    notes: Mutex<BTreeMap<String, Vec<String>>>,
    /// How often it was asked about the last sign-in, or for what changes each time.
    checks: AtomicU32,
}

impl Pretend {
    pub(crate) fn new(platform: Platform, sample: Arc<Sample>, asked: Asked) -> Self {
        let real = vrx_platforms::adapter(platform);
        Self {
            platform,
            looks_up: real.looks_up(),
            repeats_inbox: real.repeats_inbox(),
            worn: Mutex::new(sample.worn.get(&platform).cloned()),
            blocked: Mutex::default(),
            ratings: Mutex::default(),
            me: Mutex::new(MyProfile {
                about: "I build quiet places and walk through loud ones.".into(),
                pronouns: "they/them".into(),
                status: platform.lets_hide().then(|| MyStatus {
                    is: Some(UserStatus::Online),
                    says: "Hanging out".into(),
                }),
            }),
            favorites: Mutex::default(),
            notes: Mutex::default(),
            sample,
            asked,
            checks: AtomicU32::new(0),
        }
    }

    fn here<'a, T>(&self, all: &'a [T], on: fn(&T) -> Platform) -> impl Iterator<Item = &'a T> {
        let platform = self.platform;
        all.iter().filter(move |one| on(one) == platform)
    }

    fn own_avatar(&self, id: &str) -> Result<Avatar, Problem> {
        let mut avatars = self.here(&self.sample.avatars, |avatar| avatar.platform);
        let avatar = avatars.find(|avatar| avatar.id == id);
        avatar.cloned().ok_or(Problem::Refused)
    }

    fn worlds(&self) -> impl Iterator<Item = &World> {
        self.here(&self.sample.worlds, |world| world.platform)
    }

    /// What a platform says about a world, and not only about one of its rooms. The same as
    /// the real one there: some leave it to each room who is in it and how many fit in.
    fn as_listed(&self, world: &World) -> World {
        let mut world = world.clone();
        let is_silent = self.looks_up == LooksUp::Instances;
        if is_silent {
            (world.people, world.capacity) = (None, None);
        }
        for room in &mut world.rooms {
            room.door = Door::Unknown;
            room.group = None;
            (room.title, room.about) = (None, None);
            room.vibes.clear();
            if is_silent {
                room.access = Access::Unknown.on(self.platform);
                (room.people, room.capacity) = (None, None);
                (room.language, room.region) = (None, None);
            }
        }
        world
    }

    /// Real platforms say in two ways whom the user blocks: in one list, or in each
    /// profile. The first one here has a list, also for who is in a group of favorites, and
    /// its list of friends says who is online. On the other only the connection does.
    fn has_lists(&self) -> bool {
        self.platform == Platform::ALL[0]
    }

    /// The friends as they are, with no more about where than the real platform says.
    fn friends_now(&self) -> impl Iterator<Item = Friend> {
        let friends = self.here(&self.sample.friends, |friend| friend.platform);
        friends.cloned().map(|mut friend| {
            let place = friend.place_mut();
            if let Some(place) = place.filter(|_| self.looks_up == LooksUp::Instances) {
                place.world_id.clear();
            }
            friend
        })
    }

    /// The groups of favorites that somebody or something is in.
    fn groups_with(&self, kind: FavoriteKind, id: &str) -> Vec<InGroup> {
        let changed = self
            .favorites
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(groups) = changed.get(&(kind, id.to_owned())) {
            return groups.clone();
        }
        let key = Key::new(self.platform, id);
        let groups = match kind {
            FavoriteKind::World => self.sample.favorite_worlds.get(&key).cloned(),
            FavoriteKind::Friend if self.has_lists() => {
                let favorites = self.sample.favorites.get(&self.platform);
                favorites.and_then(|it| it.friends.get(id)).cloned()
            }
            FavoriteKind::Friend => {
                let mut friends = self.sample.friends.iter();
                let friend = friends.find(|friend| Key::of(friend) == key);
                let groups = friend.and_then(|friend| friend.favorite_groups.clone());
                let groups = groups.into_iter().flatten();
                Some(groups.map(|group| InGroup { group, entry: None }).collect())
            }
        };
        groups.unwrap_or_default()
    }
}

/// Everything the app starts with when it only pretends.
pub(crate) struct Start {
    pub sample: Arc<Sample>,
    pub asked: Asked,
    pub accounts: Accounts,
}

/// Accounts that end with the app and never reach a real platform. If
/// `signed_in`, someone is on every one of them from the start.
pub(crate) fn start(signed_in: bool) -> Tried<Start> {
    let sample = Arc::new(sample()?);
    let vault = MemoryVault::default();
    for platform in Platform::ALL.iter().filter(|_| signed_in) {
        vault.save(*platform, &session(SOMEONE, "key")).ok();
    }
    let asked = Asked::default();
    let adapter = |platform| -> Arc<dyn Adapter> {
        Arc::new(Pretend::new(platform, sample.clone(), asked.clone()))
    };
    Ok(Start {
        accounts: Accounts::new(adapter, Arc::new(vault)),
        asked,
        sample,
    })
}

/// Saves what the invented friends did before VRX opened.
pub(crate) fn remember(history: &History, sample: &Sample) {
    let mut numbers = Numbers::default();
    let now = numbers.next();
    let count = i64::try_from(sample.events.len()).unwrap_or(i64::MAX);
    for &platform in Platform::ALL {
        let owner = Owner {
            platform,
            account: session(SOMEONE, "key").account.id,
        };
        let numbered = (now - count..).zip(sample.events.iter().rev());
        let events = numbered.filter(|(_, event)| event.platform == platform);
        let entries = events.map(|(id, event)| Entry {
            id,
            event: event.clone(),
            nameless: None,
        });
        history.add(&owner, entries.collect());
        let friends = sample.friends.iter();
        let listed = friends.filter(|friend| friend.platform == platform);
        let listed = listed.map(|friend| Listed {
            id: friend.id.clone(),
            name: friend.name.clone(),
            missed: 0,
        });
        history.list(&owner, listed.collect(), Vec::new());
        history.visited(&owner, went(platform, sample));
    }
}

/// A friend went to this world so long ago that VRX does not have it in memory: they did
/// a lot since.
pub fn went_long_ago(cx: &mut App, platform: Platform, world: &str) {
    let store = Store::of(cx);
    let mut friends = store.data.friends().values();
    let friend = friends.find(|friend| friend.platform == platform);
    let Some((owner, friend)) = store.links.owner(platform).zip(friend) else {
        return;
    };
    let most = i64::try_from(FIRST_PAGE * 2).unwrap_or(i64::MAX);
    let entry = |id| Entry {
        id,
        event: Event {
            platform,
            friend_id: friend.id.clone(),
            name: friend.name.clone(),
            what: if id == 1 {
                Happening::World(Visit {
                    world_id: String::new(),
                    world: world.into(),
                })
            } else {
                Happening::Offline
            },
            at: SystemTime::now(),
        },
        nameless: None,
    };
    store.history.add(&owner, (1..=most).map(entry).collect());
    Links::look_back(cx, most);
}

/// A friend comes online and goes offline again, so many times.
pub fn comes_and_goes(cx: &mut App, platform: Platform, times: usize) {
    let mut friends = Store::of(cx).data.friends().values();
    let friend = friends.find(|friend| friend.platform == platform).cloned();
    let news = friend.map(|mut friend| {
        friend.presence = Presence::Active;
        let gone = News::Offline(friend.id.clone());
        [News::CameOnline(friend), gone]
    });
    let news = news.into_iter().flatten().cycle().take(times * 2);
    hear(cx, platform, news.collect());
}

/// This friend did something just now that only the file knows, as if it was long ago.
pub fn only_the_file_knows(cx: &App, friend: &Friend) {
    let store = Store::of(cx);
    let entry = Entry {
        id: 1,
        event: Event {
            platform: friend.platform,
            friend_id: friend.id.clone(),
            name: friend.name.clone(),
            what: Happening::Offline,
            at: SystemTime::now(),
        },
        nameless: None,
    };
    if let Some(owner) = store.links.owner(friend.platform) {
        store.history.add(&owner, vec![entry]);
    }
}

/// The same friend has another name from now on. Gives back the one from before.
pub fn takes_name(cx: &mut App, platform: Platform, name: &str) -> String {
    let mut friends = Store::of(cx).data.friends().values();
    let friend = friends.find(|friend| friend.platform == platform);
    let Some(mut friend) = friend.cloned() else {
        return String::new();
    };
    let before = std::mem::replace(&mut friend.name, name.into());
    hear(cx, platform, vec![News::Changed(friend)]);
    before
}

/// What the end of a row says about every few hours of a year, in that year and in the
/// next.
pub fn times_in_rows(ui: &Ui) -> Vec<String> {
    const MINUTE: Duration = Duration::from_secs(60);
    // The third of January, or a day beside it on clocks far from this one.
    let first = SystemTime::UNIX_EPOCH + 2 * 24 * 60 * MINUTE;
    let began = ZonedDateTime::try_from(first).unwrap_or_default();
    let nows = [0, 1].map(|years| &began + years.years());
    let times = (0..360 * 24 * 60).step_by(307).flat_map(|minutes| {
        let at = first + minutes * MINUTE;
        nows.each_ref()
            .map(|now| clock_in_row_seen_from(ui, at, now))
    });
    times.collect()
}

/// The user was in this world while so many people came by.
pub fn met_a_crowd(cx: &mut App, platform: Platform, world: &str, many: usize) {
    let store = Store::of(cx);
    let Some(owner) = store.links.owner(platform) else {
        return;
    };
    let now = SystemTime::now();
    let came = now - Duration::from_secs(60 * 60);
    let room = InRoom {
        room: world.to_owned(),
        came,
        line: Line {
            log: world.into(),
            at: 0,
        },
    };
    let people = (0..many).map(|one| Moved::Came {
        id: format!("passenger-{one}"),
        name: format!("Passenger {one}"),
        at: came,
    });
    let entered = Moved::Entered(Some(world.to_owned()));
    let moves = std::iter::once(entered).chain(people);
    let moves = moves.chain([Moved::Left(now)]);
    let moves = moves.map(|moved| (room.clone(), moved)).collect();
    store.history.visited(&owner, moves);
}

/// Puts a history in the place of VRX's own that says nothing. Gives back the one before.
pub fn break_history(cx: &mut App) -> History {
    let history = &mut cx.global_mut::<Store>().history;
    let silent = history.silent();
    std::mem::replace(history, silent)
}

/// Puts the history in this file in the place of VRX's own, as if VRX had started with it.
pub fn use_history(cx: &mut App, file: &Path) {
    let history = History::open(Some(file), cx);
    cx.global_mut::<Store>().history = history;
    Store::watch_history(cx);
}

/// The rooms the user was in: every world once, every few hours a new one, with a few
/// friends who stayed for a while.
fn went(platform: Platform, sample: &Sample) -> Moves {
    let minutes = |count: usize| Duration::from_secs(count as u64 * 60);
    let mut moves = Moves::new();
    let worlds = sample.worlds.iter().filter(|one| one.platform == platform);
    for (index, world) in worlds.enumerate() {
        let came = SystemTime::now() - minutes(200 + index * 700);
        let line = Line {
            log: "pretend".into(),
            at: index as u64,
        };
        let room = InRoom {
            room: format!("{}:{index}", world.id),
            came,
            line,
        };
        let mut then = |moved| moves.push((room.clone(), moved));
        then(Moved::Entered(Some(world.name.clone())));
        let friends = sample.friends.iter();
        let friends = friends.filter(|friend| friend.platform == platform);
        for (place, friend) in friends.skip(index).step_by(3).take(index % 5).enumerate() {
            let at = came + minutes(place * 7);
            let (id, name) = (friend.id.clone(), friend.name.clone());
            then(Moved::Came {
                id: id.clone(),
                name,
                at,
            });
            then(Moved::Went {
                id,
                at: at + minutes(31),
            });
        }
        then(Moved::Left(came + minutes(75 + index * 13)));
    }
    moves
}

pub(crate) fn session(name: &str, key: &str) -> Session {
    let account = Account {
        id: format!("pretend-{name}"),
        name: name.to_owned(),
    };
    Session {
        account,
        key: Secret::new(key),
    }
}

fn needs_code(key: &str) -> Step {
    Step::NeedsCode(Waiting {
        code_from: CodeFrom::App,
        key: Secret::new(key),
    })
}

impl Pretend {
    /// Whether it answers whoever asks for this.
    fn answers(&self, by: &Caller, what: &'static str) -> Result<(), Problem> {
        if by.stop.is_stopped() || !by.sent.now() {
            return Err(Problem::Stopped);
        }
        self.asked.note(self.platform, what);
        match by.session.key.reveal() {
            SILENT => Err(Problem::Offline),
            _ => Ok(()),
        }
    }

    /// A list, which with [`GAPS`] is not all there is.
    fn as_far_as_it_goes<T>(by: &Caller, first: Vec<T>) -> Few<T> {
        Few {
            first,
            is_all: by.session.key.reveal() != GAPS,
        }
    }

    /// Says that a change worked.
    fn confirms<T>(by: &Caller, change: T) -> Result<T, Problem> {
        let is_vague = by.session.key.reveal() == VAGUE;
        (!is_vague).then_some(change).ok_or(Problem::Unsure)
    }
}

/// Whether a question still goes out, after it waited in line.
fn goes_out(stop: &Stop) -> Result<(), Problem> {
    let is_wanted = !stop.is_stopped();
    is_wanted.then_some(()).ok_or(Problem::Stopped)
}

impl SignIn for Pretend {
    fn sign_in(&self, name: &str, password: &Secret, stop: &Stop) -> Result<Step, Problem> {
        goes_out(stop)?;
        self.asked.note(self.platform, "sign in");
        self.checks.store(0, Ordering::Relaxed);
        match password.reveal() {
            WRONG | "" => Err(Problem::WrongDetails),
            NEEDS_CODE => Ok(needs_code(NEEDS_CODE)),
            password => Ok(Step::SignedIn(session(name, password))),
        }
    }

    fn enter_code(&self, _: &Waiting, code: &str, stop: &Stop) -> Result<Secret, Problem> {
        goes_out(stop)?;
        match code {
            WRONG | "" => Err(Problem::WrongCode),
            code => Ok(Secret::new(code)),
        }
    }

    fn check(&self, saved: &Session, stop: &Stop) -> Result<Step, Problem> {
        goes_out(stop)?;
        self.asked.note(self.platform, "check");
        let earlier = self.checks.fetch_add(1, Ordering::Relaxed);
        let mut session = if saved.account == Account::default() {
            session(SOMEONE, saved.key.reveal())
        } else {
            saved.clone()
        };
        match saved.key.reveal() {
            NEEDS_CODE => return Ok(needs_code(NEEDS_CODE)),
            GOES_AWAY if earlier < TIMES_AWAY => return Err(Problem::Offline),
            BREAKS if earlier < TIMES_AWAY => return Err(Problem::ServiceDown),
            DOWN => return Err(Problem::ServiceDown),
            ENDS => return Err(Problem::Ended),
            CHANGES if earlier > 0 => return Err(Problem::Ended),
            CHANGES => session.key = Secret::new(CHANGED),
            _ => {}
        }
        Ok(Step::SignedIn(session))
    }

    /// The real one, so that a test can bring its own file.
    fn elsewhere(&self) -> Option<Elsewhere> {
        vrx_platforms::adapter(self.platform).elsewhere()
    }

    fn sign_in_with(&self, found: &Session, stop: &Stop) -> Result<Step, Problem> {
        self.checks.store(0, Ordering::Relaxed);
        let is_from_vrx = |key: &&str| found.key.reveal().contains(*key);
        let key = [NEEDS_CODE, GOES_AWAY, ENDS].into_iter().find(is_from_vrx);
        let key = key.map_or_else(|| found.key.clone(), Secret::new);
        let account = Account::default();
        self.check(&Session { account, key }, stop)
    }
}

impl Friends for Pretend {
    fn friends(&self, by: &Caller) -> Result<Roster, Problem> {
        self.answers(by, "friends")?;
        let is_moody = by.session.key.reveal() == MOODY;
        let mood = is_moody.then(|| self.checks.fetch_add(1, Ordering::Relaxed) % 4);
        if mood.is_some_and(|mood| mood % 2 == 1) {
            return Err(Problem::ServiceDown);
        }
        let fades = by.session.key.reveal() == FADES;
        if fades && self.checks.fetch_add(1, Ordering::Relaxed) > 0 {
            return Err(Problem::Offline);
        }
        let friends = self.friends_now().map(|mut friend| {
            if !self.has_lists() {
                friend.presence = Presence::Offline;
                friend.move_to(None);
            }
            let groups = || {
                self.groups_with(FavoriteKind::Friend, &friend.id)
                    .into_iter()
            };
            friend.favorite_groups =
                (!self.has_lists()).then(|| groups().map(|it| it.group).collect());
            friend
        });
        Ok(Roster {
            friends: friends.collect(),
            complete: mood != Some(2) && by.session.key.reveal() != GAPS,
            only_named: Vec::new(),
            has_presence: self.has_lists(),
            mine: None,
        })
    }

    /// Says who is online, where the list does not, and what waits. It stays quiet after
    /// that.
    fn listen(&self, by: &Caller, hear: &mut dyn FnMut(News)) -> Problem {
        if let Err(problem) = self.answers(by, "listen") {
            return problem;
        }
        if [DEAF, FADES].contains(&by.session.key.reveal()) {
            return Problem::Offline;
        }
        hear(News::Connected);
        if !self.has_lists() {
            let online = self.friends_now();
            let online = online.filter(|friend| friend.presence != Presence::Offline);
            let online = online.map(|mut friend| {
                let place = friend.place_mut().cloned();
                (friend.id, place)
            });
            hear(News::Online(online.collect()));
        }
        for item in self.here(&self.sample.inbox, |item| item.platform) {
            hear(News::Inbox(item.clone()));
        }
        Problem::Stopped
    }

    fn repeats_inbox(&self) -> bool {
        self.repeats_inbox
    }

    fn profile(&self, by: &Caller, person_id: &str) -> Result<Profile, Problem> {
        self.answers(by, "profile")?;
        let profile = self
            .sample
            .profiles
            .get(&Key::new(self.platform, person_id));
        let mut profile = profile.cloned().ok_or(Problem::Refused)?;
        let blocked = self.blocked.lock().unwrap_or_else(PoisonError::into_inner);
        profile.is_blocked = (!self.has_lists()).then(|| blocked.contains(person_id));
        let notes = self.notes.lock().unwrap_or_else(PoisonError::into_inner);
        let before = profile.note.take().unwrap_or_default();
        let written = notes.get(person_id).map_or(&[][..], Vec::as_slice);
        let is_late = by.session.key.reveal() == LATE;
        let shown = written.iter().rev().nth(usize::from(is_late));
        profile.note = Some(shown.cloned().unwrap_or(before));
        Ok(profile)
    }

    fn answer(&self, by: &Caller, _request: &InboxItem, _accept: bool) -> Result<(), Problem> {
        self.answers(by, "answer")?;
        Self::confirms(by, ())
    }
}

impl People for Pretend {
    fn befriend(&self, by: &Caller, _person_id: &str) -> Result<(), Problem> {
        self.answers(by, "befriend")?;
        Self::confirms(by, ())
    }

    fn unfriend(&self, by: &Caller, _person_id: &str) -> Result<(), Problem> {
        self.answers(by, "unfriend")?;
        Self::confirms(by, ())
    }

    fn block(&self, by: &Caller, person_id: &str, block: bool) -> Result<(), Problem> {
        self.answers(by, "block")?;
        let mut blocked = self.blocked.lock().unwrap_or_else(PoisonError::into_inner);
        if block {
            blocked.insert(person_id.to_owned());
        } else {
            blocked.remove(person_id);
        }
        Self::confirms(by, ())
    }

    fn blocked(&self, by: &Caller) -> Result<Few<String>, Problem> {
        if !self.has_lists() {
            return Err(Problem::Refused);
        }
        self.answers(by, "blocked")?;
        let blocked = self.blocked.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(Few {
            first: blocked.iter().cloned().collect(),
            is_all: true,
        })
    }

    /// Everybody made the same ones.
    fn worlds_of(&self, by: &Caller, _person_id: &str) -> Result<Few<World>, Problem> {
        self.answers(by, "worlds_of")?;
        Ok(Few {
            first: self.worlds().take(2).map(|it| self.as_listed(it)).collect(),
            is_all: true,
        })
    }

    fn groups_of(&self, by: &Caller, person_id: &str) -> Result<Few<Group>, Problem> {
        self.answers(by, "groups_of")?;
        let groups = self.here(&self.sample.groups, |group| group.platform);
        let theirs = groups.take(2).cloned().map(|group| Group {
            // The user is not in this one.
            id: format!("{} of {person_id}", group.id),
            owned: false,
            ..group
        });
        Ok(Few {
            first: theirs.collect(),
            is_all: false,
        })
    }
}

impl Me for Pretend {
    fn me(&self, by: &Caller) -> Result<MyProfile, Problem> {
        self.answers(by, "me")?;
        let me = self.me.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(me.clone())
    }

    /// Takes everything but [`WRONG`] as pronouns, and [`HALF`] without what the user
    /// says about themselves.
    fn change_me(&self, by: &Caller, changes: &MyChanges) -> Saved {
        if let Err(problem) = self.answers(by, "change_me") {
            return Saved::not(problem);
        }
        let mut saved = Saved {
            done: changes.clone(),
            ..Saved::default()
        };
        match changes.pronouns.as_deref() {
            Some(WRONG) => return Saved::not(Problem::Refused),
            Some(HALF) => {
                saved.done.about = None;
                saved.problem = Some(Problem::Refused);
            }
            Some(_) | None => {}
        }
        let mut me = self.me.lock().unwrap_or_else(PoisonError::into_inner);
        *me = me.clone().with(&saved.done);
        if let Err(problem) = Self::confirms(by, ()) {
            saved = Saved {
                unsure: saved.done,
                ..Saved::not(problem)
            };
        }
        saved
    }
}

/// A note that the user changes in the game as soon as they have it there, and what they
/// make of it.
pub const REWRITTEN: &str = "Rewritten soon";
pub const REWRITTEN_AS: &str = "Written in the game";
/// The most letters in a note on the platform that has a limit.
pub const LONGEST_NOTE: usize = 256;

impl Notes for Pretend {
    fn longest_note(&self) -> Option<usize> {
        self.has_lists().then_some(LONGEST_NOTE)
    }

    fn noted(&self, note: &str) -> String {
        note.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    fn write_note(&self, by: &Caller, person_id: &str, note: &str) -> Result<(), Problem> {
        self.answers(by, "write_note")?;
        let mut notes = self.notes.lock().unwrap_or_else(PoisonError::into_inner);
        let after = if note == REWRITTEN {
            REWRITTEN_AS
        } else {
            note
        };
        let written = notes.entry(person_id.to_owned()).or_default();
        written.push(after.to_owned());
        Self::confirms(by, ())
    }
}

impl Favorites for Pretend {
    fn favorites(&self, by: &Caller) -> Result<vrx_core::Favorites, Problem> {
        self.answers(by, "favorites")?;
        let favorites = self.sample.favorites.get(&self.platform);
        let mut favorites = favorites.cloned().unwrap_or_default();
        let is_restless = by.session.key.reveal() == RESTLESS;
        if is_restless && self.checks.fetch_add(1, Ordering::Relaxed) % 2 == 1 {
            favorites.groups.reverse();
        }
        if by.session.key.reveal() == GAPS {
            favorites.has_more = [FavoriteKind::Friend, FavoriteKind::World].into();
        }
        favorites.friends.clear();
        let friends = self.here(&self.sample.friends, |friend| friend.platform);
        for friend in friends.filter(|_| self.has_lists()) {
            let groups = self.groups_with(FavoriteKind::Friend, &friend.id);
            if !groups.is_empty() {
                favorites.friends.insert(friend.id.clone(), groups);
            }
        }
        Ok(favorites)
    }

    fn favorite_worlds(&self, by: &Caller, groups: &[String]) -> Result<FavoriteWorlds, Problem> {
        self.answers(by, "favorite_worlds")?;
        let worlds = self.worlds().map(|world| FavoriteWorld {
            groups: self.groups_with(FavoriteKind::World, &world.id),
            world: World {
                rooms: Vec::new(),
                ..self.as_listed(world)
            },
        });
        let is_in = |one: &FavoriteWorld| one.groups.iter().any(|it| groups.contains(&it.group));
        let Few { first, is_all } = Self::as_far_as_it_goes(by, worlds.filter(is_in).collect());
        let gone = groups.iter().take(1).map(|group| InGroup {
            group: group.clone(),
            entry: None,
        });
        let loses = by.session.key.reveal() == LOSES;
        Ok(FavoriteWorlds {
            worlds: first,
            unknown: gone.filter(|_| loses).collect(),
            is_all,
        })
    }

    fn reads_before_change(&self) -> bool {
        vrx_platforms::adapter(self.platform).reads_before_change()
    }

    fn change_favorite(&self, by: &Caller, change: &FavoriteChange) -> Result<Regrouped, Problem> {
        self.answers(by, "change_favorite")?;
        let mut groups = self.groups_with(change.kind, &change.id);
        groups.retain(|it| it.group != change.group);
        groups.extend(change.goes_in.then(|| InGroup {
            group: change.group.clone(),
            entry: None,
        }));
        let mut favorites = self
            .favorites
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        favorites.insert((change.kind, change.id.clone()), groups.clone());
        Self::confirms(by, Regrouped::To(groups))
    }
}

impl Worlds for Pretend {
    fn looks_up(&self) -> LooksUp {
        self.looks_up
    }

    fn look_up(&self, by: &Caller, place: &Place) -> Result<Known, Problem> {
        self.answers(by, "look_up")?;
        if by.session.key.reveal() == DOWN || self.looks_up.key(place) == LOST {
            return Err(Problem::ServiceDown);
        }
        let has_room = |world: &World| world.rooms.iter().any(|room| room.id == place.instance_id);
        let is_it = |world: &&World| match self.looks_up {
            LooksUp::Worlds => world.id == place.world_id,
            LooksUp::Instances => has_room(world),
        };
        let world = self.worlds().find(is_it).ok_or(Problem::Refused)?;
        let room = world.rooms.iter().find(|room| room.id == place.instance_id);
        Ok(Known {
            world_id: world.id.clone(),
            world: world.name.clone(),
            picture: world.picture.clone(),
            people: room.and_then(|room| room.people),
            here: Vec::new(),
        })
    }

    fn worlds(&self, by: &Caller, list: WorldList) -> Result<Vec<World>, Problem> {
        self.answers(by, "worlds")?;
        let mut worlds: Vec<World> = self.worlds().map(|it| self.as_listed(it)).collect();
        match list {
            WorldList::Popular => {}
            WorldList::New => worlds.sort_by_key(|world| std::cmp::Reverse(world.published)),
            WorldList::Updated => worlds.sort_by_key(|world| std::cmp::Reverse(world.updated)),
        }
        for world in &mut worlds {
            world.rooms.clear();
        }
        Ok(worlds)
    }

    fn world(&self, by: &Caller, world_id: &str) -> Result<World, Problem> {
        self.answers(by, "world")?;
        let world = self.worlds().find(|world| world.id == world_id);
        world.map(|it| self.as_listed(it)).ok_or(Problem::Refused)
    }

    fn room(&self, by: &Caller, world_id: &str, room_id: &str) -> Result<Room, Problem> {
        self.answers(by, "room")?;
        if room_id == LOST {
            return Err(Problem::ServiceDown);
        }
        let world = self.worlds().find(|world| world.id == world_id);
        let mut rooms = world.ok_or(Problem::Refused)?.rooms.iter();
        let room = rooms.find(|room| room.id == room_id);
        let mut room = room.cloned().ok_or(Problem::Refused)?;
        if self.host_id(room_id).is_some() {
            room.group = None;
        }
        Ok(room)
    }

    /// Real platforms say it in two ways, too. Here, a group's name is its id.
    fn host_id(&self, room_id: &str) -> Option<String> {
        let mut rooms = self.worlds().flat_map(|world| &world.rooms);
        let room = rooms.find(|room| room.id == room_id)?;
        let group = room.group.as_ref().filter(|_| self.has_lists())?;
        Some(group.name.clone())
    }

    fn host(&self, by: &Caller, host_id: &str) -> Result<Mark, Problem> {
        self.answers(by, "host")?;
        let rooms = self.worlds().flat_map(|world| &world.rooms);
        let mut groups = rooms.filter_map(|room| room.group.as_ref());
        let group = groups.find(|group| group.name == host_id);
        group.cloned().ok_or(Problem::Refused)
    }

    fn search(&self, by: &Caller, words: &str) -> Result<Found, Problem> {
        self.answers(by, "search")?;
        let words = words.trim().to_lowercase();
        let has = |name: &str| name.to_lowercase().contains(&words);
        let everyone = self.sample.strangers.iter().chain(&self.sample.friends);
        let people = everyone.filter(|one| one.platform == self.platform && has(&one.name));
        let offline = |one: &Friend| {
            let presence = Presence::Offline;
            Friend::new(one.platform, one.id.clone(), one.name.clone(), presence)
        };
        let worlds = self.worlds().filter(|world| has(&world.name));
        Ok(Found {
            people: people.map(offline).collect(),
            worlds: worlds.map(|it| self.as_listed(it)).collect(),
        })
    }

    fn players(&self, by: &Caller) -> Result<u32, Problem> {
        self.answers(by, "players")?;
        let players = self.sample.players.get(&self.platform);
        players.copied().ok_or(Problem::Unexpected)
    }

    fn set_home(&self, by: &Caller, _world_id: &str) -> Result<(), Problem> {
        self.answers(by, "set_home")?;
        Self::confirms(by, ())
    }

    fn rating(&self, by: &Caller, world_id: &str) -> Result<Option<Rating>, Problem> {
        self.answers(by, "rating")?;
        let ratings = self.ratings.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(ratings.get(world_id).copied())
    }

    fn rate(
        &self,
        by: &Caller,
        world_id: &str,
        rating: Option<Rating>,
    ) -> Result<Option<Rating>, Problem> {
        self.answers(by, "rate")?;
        let mut ratings = self.ratings.lock().unwrap_or_else(PoisonError::into_inner);
        ratings.remove(world_id);
        ratings.extend(rating.map(|rating| (world_id.to_owned(), rating)));
        Self::confirms(by, rating)
    }
}

impl Belongings for Pretend {
    fn groups(&self, by: &Caller) -> Result<Few<Group>, Problem> {
        self.answers(by, "groups")?;
        let groups = self.here(&self.sample.groups, |group| group.platform);
        Ok(Self::as_far_as_it_goes(by, groups.cloned().collect()))
    }

    fn avatars(&self, by: &Caller) -> Result<Few<Avatar>, Problem> {
        self.answers(by, "avatars")?;
        let avatars = self.here(&self.sample.avatars, |avatar| avatar.platform);
        Ok(Self::as_far_as_it_goes(by, avatars.cloned().collect()))
    }

    fn worn(&self, by: &Caller) -> Result<Option<Avatar>, Problem> {
        self.answers(by, "worn")?;
        let worn = self.worn.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(worn.clone())
    }

    /// The same as the real platform there.
    fn has_more_about_avatars(&self) -> bool {
        vrx_platforms::adapter(self.platform).has_more_about_avatars()
    }

    fn avatar(&self, by: &Caller, avatar_id: &str) -> Result<Avatar, Problem> {
        self.answers(by, "avatar")?;
        self.own_avatar(avatar_id)
    }

    fn wear(&self, by: &Caller, avatar_id: &str) -> Result<(), Problem> {
        self.answers(by, "wear")?;
        let avatar = self.own_avatar(avatar_id)?;
        *self.worn.lock().unwrap_or_else(PoisonError::into_inner) = Some(avatar);
        Self::confirms(by, ())
    }

    fn picture(&self, by: &Caller, address: &str) -> Result<Vec<u8>, Problem> {
        self.answers(by, "picture")?;
        let drawing = self.sample.pictures.get(address).ok_or(Problem::Refused)?;
        drawn(drawing, 1.0).map_err(|_| Problem::Unexpected)
    }
}

impl Counts for Pretend {
    fn asked(&self) -> Requests {
        Requests {
            in_all: 34,
            in_a_minute: 9,
        }
    }

    fn time(&self) -> Option<(Instant, SystemTime)> {
        *self
            .asked
            .time
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

impl Play for Pretend {
    fn game(&self) -> Game {
        Game {
            steam_app: 0,
            process: self.platform.info().name,
            links: LINKS,
            pipe: vrx_platforms::adapter(self.platform).game().pipe,
        }
    }

    fn log(&self) -> Option<GameLog> {
        None
    }

    /// The real one, so that a test can bring its own file.
    fn other_app(&self) -> Option<OtherApp> {
        vrx_platforms::adapter(self.platform).other_app()
    }

    fn link_to(&self, what: LinkTo<'_>) -> Option<String> {
        let (page, id) = match what {
            LinkTo::Person(id) => ("person", id),
            LinkTo::World(id) => ("world", id),
            LinkTo::Room { room, .. } => ("room", room),
        };
        Some(format!("https://pretend.invalid/{page}/{id}"))
    }

    fn join_link(&self, place: &Place, in_vr: bool) -> Option<String> {
        let (world, instance) = (&place.world_id, &place.instance_id);
        Some(format!("{LINKS}{world}:{instance}&vr={in_vr}"))
    }

    fn invite_me(&self, by: &Caller, _place: &Place) -> Result<(), Problem> {
        self.answers(by, "invite_me")?;
        Self::confirms(by, ())
    }
}

/// A picture the user could put behind VRX, about as large as a screen. It is a view
/// of one of the worlds, with bright bars that have hard edges: they show at once which
/// glass does not blur them.
pub fn view() -> Tried<Vec<u8>> {
    let sample = sample()?;
    let world = sample.worlds.first().context("no world")?;
    let address = world.picture.as_ref().context("no picture")?;
    let world = sample.pictures.get(address).context("no drawing")?;
    let bars = r##"<path d="M-20 -20 L700 700" stroke="#fff" stroke-width="900"
        stroke-dasharray="9 15" opacity=".45"/></svg>"##;
    drawn(&world.replace("</svg>", bars), VIEW)
}

/// How many times as large as the picture of a world it is.
const VIEW: f32 = 2.0;

/// Turns a drawing into a picture like those the platforms send.
fn drawn(drawing: &str, scale: f32) -> Tried<Vec<u8>> {
    let renderer = SvgRenderer::new(Arc::new(AssetRegistry::default()));
    let image = renderer.render_single_frame(drawing.as_bytes(), scale)?;
    let size = RenderImage::size(&image, 0);
    let (width, height) = (size.width.0.try_into()?, size.height.0.try_into()?);
    let mut dots = image.as_bytes(0).context("no picture")?.to_vec();
    for dot in dots.as_chunks_mut::<4>().0 {
        dot.swap(0, 2);
    }
    let picture = RgbaImage::from_raw(width, height, dots).context("not a picture")?;
    let mut packed = Vec::new();
    picture.write_to(&mut Cursor::new(&mut packed), ImageFormat::Png)?;
    Ok(packed)
}

/// A computer with no games on it. It writes down what it would have done.
#[derive(Default)]
pub struct PretendComputer {
    /// The game is open already.
    pub is_open: std::sync::atomic::AtomicBool,
    /// The computer does not say which programs are open.
    pub says_nothing: std::sync::atomic::AtomicBool,
    /// An open game takes links.
    pub takes_links: std::sync::atomic::AtomicBool,
    /// An open game gets links and says nothing.
    pub is_silent: std::sync::atomic::AtomicBool,
    /// VRX opens when the user signs in, and nothing changes that.
    pub starts_vrx: std::sync::atomic::AtomicBool,
    pub refuses: std::sync::atomic::AtomicBool,
    /// Nobody gives the password for a newer VRX.
    pub gets_no_password: std::sync::atomic::AtomicBool,
    /// How many times a newer VRX was to take the place of this one.
    pub prepared: std::sync::atomic::AtomicU32,
    /// The file or folder somebody picks when they are asked for one.
    pub picks: Mutex<Option<PathBuf>>,
    /// Where other apps keep what they save.
    pub apps: Mutex<Option<PathBuf>>,
    /// The headset cannot be reached.
    pub has_no_headset: std::sync::atomic::AtomicBool,
    /// Nothing starts games here.
    pub has_no_steam: std::sync::atomic::AtomicBool,
    /// Somebody asked it for less motion.
    pub reduces_motion: std::sync::atomic::AtomicBool,
    opened: Mutex<Vec<String>>,
    alerts: Mutex<Vec<Alert>>,
    alerts_in_vr: Mutex<Vec<Alert>>,
}

/// Where a newer VRX comes from that nobody made.
#[derive(Default)]
pub struct PretendReleases {
    /// What there is on each channel.
    pub newest: Mutex<BTreeMap<&'static str, Result<Release, Trouble>>>,
    /// What comes in the place of the file.
    pub comes_as: Mutex<Option<Vec<u8>>>,
    /// Every channel that was looked at, and every file that was fetched.
    pub asked: Mutex<Vec<String>>,
}

impl PretendReleases {
    /// The file that a release of this version comes in.
    pub fn file(version: &str) -> Vec<u8> {
        format!("VRX {version}").into_bytes()
    }

    /// One that is right, with this version.
    pub fn release(version: &str) -> Tried<Release> {
        let file = Self::file(version);
        Ok(Release {
            version: version
                .parse()
                .map_err(|_| anyhow!("no version: {version}"))?,
            tag: format!("v{version}"),
            file: Packed {
                name: format!("VRX-{version}-setup.exe"),
                size: file.len() as u64,
                print: Sha512::digest(file).into(),
            },
        })
    }

    fn note(&self, what: String) {
        let mut asked = self.asked.lock().unwrap_or_else(PoisonError::into_inner);
        asked.push(what);
    }
}

impl Source for PretendReleases {
    fn newest(
        &self,
        channel: Channel,
        running: &Version,
        _pack: Pack,
    ) -> Result<Option<Release>, Trouble> {
        let channel = format!("{channel:?}");
        let newest = self.newest.lock().unwrap_or_else(PoisonError::into_inner);
        let found = newest.get(channel.as_str()).cloned().transpose();
        self.note(channel);
        Ok(found?.filter(|release| release.version > *running))
    }

    fn fetch(
        &self,
        release: &Release,
        to: &Path,
        goes_on: &mut dyn FnMut(u64) -> bool,
    ) -> Result<(), Trouble> {
        self.note(release.tag.clone());
        if !goes_on(release.file.size / 2) {
            return Err(Trouble::Stopped);
        }
        let comes_as = self.comes_as.lock().unwrap_or_else(PoisonError::into_inner);
        let right = Self::file(&release.version.to_string());
        let what = comes_as.clone().unwrap_or_else(|| right.clone());
        if what != right {
            return Err(Trouble::Broken);
        }
        Ok(std::fs::write(to, what)?)
    }
}

impl PretendComputer {
    /// Every link that was opened or handed over since the last time.
    pub fn opened(&self) -> Vec<String> {
        std::mem::take(&mut *self.opened.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// Every alert since the last time.
    pub fn alerts(&self) -> Vec<Alert> {
        std::mem::take(&mut *self.alerts.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// The same for the ones in the headset.
    pub fn alerts_in_vr(&self) -> Vec<Alert> {
        let mut alerts = self
            .alerts_in_vr
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        std::mem::take(&mut *alerts)
    }

    fn note(&self, link: &str) {
        let mut opened = self.opened.lock().unwrap_or_else(PoisonError::into_inner);
        opened.push(link.to_owned());
    }
}

impl Computer for PretendComputer {
    fn open_games(&self, games: &[Game]) -> Option<Vec<Game>> {
        let is_open = self.is_open.load(Ordering::Relaxed);
        let says = !self.says_nothing.load(Ordering::Relaxed);
        says.then(|| games.iter().filter(|_| is_open).copied().collect())
    }

    fn hand_over(&self, _game: &Game, link: &str, chance: &Chance) -> Handed {
        let takes = self.takes_links.load(Ordering::Relaxed);
        let is_silent = self.is_silent.load(Ordering::Relaxed);
        if !(takes || is_silent) || !chance.take() {
            return Handed::Not;
        }
        self.note(link);
        if is_silent {
            Handed::Silent
        } else {
            Handed::Took
        }
    }

    fn reaches_games(&self) -> bool {
        self.takes_links.load(Ordering::Relaxed)
    }

    fn open(&self, link: &str, _cx: &App) {
        self.note(link);
    }

    fn has_steam(&self) -> bool {
        !self.has_no_steam.load(Ordering::Relaxed)
    }

    fn starts_vrx(&self) -> Option<bool> {
        Some(self.starts_vrx.load(Ordering::Relaxed))
    }

    fn start_vrx(&self, starts: bool) -> bool {
        let listens = !self.refuses.load(Ordering::Relaxed);
        if listens {
            self.starts_vrx.store(starts, Ordering::Relaxed);
        }
        listens
    }

    fn pick_file(&self, _cx: &App) -> Task<Option<PathBuf>> {
        let picks = self.picks.lock().unwrap_or_else(PoisonError::into_inner);
        Task::ready(picks.clone())
    }

    fn pick_folder(&self, cx: &App) -> Task<Option<PathBuf>> {
        self.pick_file(cx)
    }

    fn folders(&self) -> Option<Folders> {
        let apps = self.apps.lock().unwrap_or_else(PoisonError::into_inner);
        apps.clone().map(|apps| Folders {
            home: apps.clone(),
            programs: Vec::new(),
            apps,
        })
    }

    fn save_as(&self, _name: &str, cx: &App) -> Task<Option<PathBuf>> {
        self.pick_file(cx)
    }

    fn alert(&self, alert: &Alert, _cx: &App) {
        let mut alerts = self.alerts.lock().unwrap_or_else(PoisonError::into_inner);
        alerts.push(alert.clone());
    }

    fn alert_in_vr(&self, alert: &Alert, _stays_for: StaysFor) -> bool {
        let mut alerts = self
            .alerts_in_vr
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        alerts.push(alert.clone());
        !self.has_no_headset.load(Ordering::Relaxed)
    }

    fn show_log(&self, _cx: &App) -> bool {
        let has_one = !self.refuses.load(Ordering::Relaxed);
        if has_one {
            self.note("the log");
        }
        has_one
    }

    fn system(&self) -> String {
        "Windows 11 (10.0.22631, x64)".into()
    }

    fn reduces_motion(&self) -> bool {
        self.reduces_motion.load(Ordering::Relaxed)
    }

    fn came_as(&self) -> Option<Pack> {
        None
    }

    fn pack(&self) -> Option<Pack> {
        None
    }

    fn prepare(
        &self,
        file: &Path,
        packed: &Packed,
        goes_on: &dyn Fn() -> bool,
    ) -> Result<Option<PathBuf>, Trouble> {
        packed.is_in(&mut File::open(file)?)?;
        if !goes_on() {
            return Err(Trouble::Stopped);
        }
        self.prepared.fetch_add(1, Ordering::Relaxed);
        if self.gets_no_password.load(Ordering::Relaxed) {
            return Err(Trouble::NoPassword);
        }
        let refuses = self.refuses.load(Ordering::Relaxed);
        let refused = Trouble::Disk(io::ErrorKind::PermissionDenied);
        (!refuses).then_some(None).ok_or(refused)
    }

    fn install(&self, file: &Path, packed: &Packed, opens: bool) -> Result<(), Trouble> {
        self.prepare(file, packed, &|| true)?;
        self.note(if opens {
            "the newer VRX"
        } else {
            "the newer VRX, unseen"
        });
        Ok(())
    }

    fn meter(&self) -> Meter {
        let mut has_looked = false;
        Box::new(move || {
            let processor = has_looked.then_some(0.4);
            has_looked = true;
            Some(Used {
                memory: 186 << 20,
                processor,
            })
        })
    }
}
