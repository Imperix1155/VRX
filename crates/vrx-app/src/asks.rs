//! What VRX asks a platform because of what is on screen: lists, details and
//! searches.
//!
//! Pages do not ask anything themselves. [`wanted`] says what the open page and
//! its details need. When something comes on screen and is missing or old, it is
//! asked for. While it stays there it is not asked for again, however long that is:
//! the user opens the page once more, or presses Refresh. What nobody looks at
//! anymore is not asked for at all.

use std::{
    collections::{BTreeMap, BTreeSet},
    time::{Duration, Instant},
};

use gpui::{App, Task};
use vrx_core::{Access, FavoriteKind, Feature, Friend, Group, Platform, Room, Whereabouts};
use vrx_platforms::{
    Adapter, Caller, Few, Problem, Sent, Stop, Urgency, WorldList,
    limits::{
        FAVORITES_AFTER_TROUBLE, INSTANCE_CACHE, LISTS_CACHE, MY_PROFILE_CACHE, PROFILE_AFTER,
        RATING_AFTER, REFRESH_AGAIN_AFTER, REFUSED_AGAIN_AFTER, ROOMS_ASKED, WORLD_CACHE,
    },
};
use vrx_ui::Ui;

use crate::{
    account_notes,
    data::{Data, Key},
    favorites::{self, GameWorlds},
    link::{Links, after_failures, away, moved_back},
    logbook,
    settings::DashboardSection,
    store::{Details, PageId, Part, Popup, Store},
};

/// A question to one platform.
type Which = (Platform, Question);

/// Something only the platform knows.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Question {
    Players,
    Worlds(WorldList),
    Groups,
    Avatars,
    /// Which avatar the user has on.
    Worn,
    Search(String),
    /// These go by the platform's own ids.
    World(String),
    Room {
        world: String,
        room: String,
    },
    /// The group that a room belongs to.
    Host(String),
    Profile(String),
    Avatar(String),
    /// Whom the user blocks, for a platform where a profile does not say it.
    Blocked,
    /// The worlds and the groups of a person.
    WorldsOf(String),
    GroupsOf(String),
    /// What the user thinks of a world.
    Rating(String),
    /// What the user says about themselves.
    Me,
    /// The groups of favorites in the game, and which friends are in them.
    Favorites,
    /// The worlds that are in those groups, whichever they are when VRX asks.
    FavoriteWorlds,
}

/// How it stands with an answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answer {
    /// On its way for the first time.
    Loading,
    Failed(Problem),
    /// VRX has one. If the last try did not work, it is older than it should be.
    Here(Option<Problem>),
}

impl Answer {
    /// The last try did not work.
    pub const fn has_failed(self) -> bool {
        match self {
            Self::Failed(_) | Self::Here(Some(_)) => true,
            Self::Loading | Self::Here(None) => false,
        }
    }
}

/// Puts an answer with everything else VRX knows.
type Learn = Box<dyn FnOnce(&mut Data) + Send + Sync>;

impl Question {
    const fn stays_fresh(&self) -> Duration {
        match self {
            Self::World(_) | Self::Room { .. } => INSTANCE_CACHE,
            Self::Host(_) => WORLD_CACHE,
            Self::Me => MY_PROFILE_CACHE,
            // VRX knows what the user changes here, and they are many requests.
            Self::Favorites | Self::FavoriteWorlds => Duration::MAX,
            // VRX keeps what the list leaves out, as VRX 1 does.
            Self::Avatar(_) => Duration::MAX,
            Self::Players
            | Self::Worlds(_)
            | Self::Groups
            | Self::Avatars
            | Self::Worn
            | Self::Search(_)
            | Self::Profile(_)
            | Self::Blocked
            | Self::WorldsOf(_)
            | Self::GroupsOf(_)
            | Self::Rating(_) => LISTS_CACHE,
        }
    }

    /// Whether it is only asked once after signing in, unless the user wants it again on
    /// the page for it.
    const fn lasts(&self) -> bool {
        matches!(self, Self::Favorites | Self::FavoriteWorlds)
    }

    /// How long it has to be on screen before it is asked.
    const fn settles_in(&self) -> Duration {
        match self {
            Self::Profile(_) => PROFILE_AFTER,
            Self::Rating(_) => RATING_AFTER,
            Self::Players
            | Self::Worlds(_)
            | Self::Groups
            | Self::Avatars
            | Self::Worn
            | Self::Search(_)
            | Self::World(_)
            | Self::Room { .. }
            | Self::Host(_)
            | Self::Avatar(_)
            | Self::Blocked
            | Self::WorldsOf(_)
            | Self::GroupsOf(_)
            | Self::Me
            | Self::Favorites
            | Self::FavoriteWorlds => Duration::ZERO,
        }
    }

    /// The user opened a detail or searched, and waits for it. A page can fill up
    /// by and by.
    const fn urgency(&self) -> Urgency {
        match self {
            Self::Search(_)
            | Self::World(_)
            | Self::Profile(_)
            | Self::Avatar(_)
            | Self::Blocked
            | Self::WorldsOf(_)
            | Self::GroupsOf(_)
            | Self::Me => Urgency::Now,
            Self::Players
            | Self::Worlds(_)
            | Self::Groups
            | Self::Avatars
            | Self::Worn
            | Self::Room { .. }
            | Self::Host(_)
            | Self::Rating(_)
            | Self::Favorites
            | Self::FavoriteWorlds => Urgency::Soon,
        }
    }

    /// Asks it, and waits for the answer. `groups` are the ones that favorite worlds
    /// can be in.
    fn ask(
        self,
        on: Platform,
        of: &dyn Adapter,
        by: &Caller,
        groups: &[String],
    ) -> Result<Learn, Problem> {
        Ok(match self {
            Self::Players => {
                let count = of.players(by)?;
                Box::new(move |data| {
                    data.players.insert(on, count);
                })
            }
            Self::Worlds(list) => {
                let worlds = of.worlds(by, list)?;
                Box::new(move |data| {
                    let worlds = worlds.into_iter().map(|world| data.list_world(world));
                    let worlds = worlds.collect();
                    data.lists.insert((on, list), worlds);
                })
            }
            Self::Groups => {
                let groups = of.groups(by)?;
                Box::new(move |data| {
                    data.groups.insert(on, groups);
                })
            }
            Self::Avatars => {
                let avatars = of.avatars(by)?;
                Box::new(move |data| {
                    data.list_avatars(on, avatars);
                })
            }
            Self::Worn => {
                let worn = of.worn(by)?;
                Box::new(move |data| {
                    data.wear(on, worn);
                })
            }
            Self::Search(words) => {
                let found = of.search(by, &words)?;
                Box::new(move |data| {
                    for world in &found.worlds {
                        data.list_world(world.clone());
                    }
                    data.found.insert((on, words), found);
                })
            }
            Self::World(id) => {
                let world = of.world(by, &id)?;
                let sent = by.sent.number();
                Box::new(move |data| data.open_world(world, sent))
            }
            Self::Room { world, room: id } => {
                let room = of.room(by, &world, &id)?;
                let sent = by.sent.number();
                Box::new(move |data| data.open_room(&Key::new(on, &world), id, room, sent))
            }
            Self::Host(id) => {
                let host = of.host(by, &id)?;
                Box::new(move |data| {
                    data.hosts.insert(Key::new(on, &id), host);
                })
            }
            Self::Profile(id) => {
                let profile = of.profile(by, &id)?;
                Box::new(move |data| {
                    data.profiles.insert(Key::new(on, &id), profile);
                })
            }
            Self::Avatar(id) => {
                let avatar = of.avatar(by, &id)?;
                Box::new(move |data| data.open_avatar(avatar))
            }
            Self::Blocked => {
                let blocked = of.blocked(by)?;
                Box::new(move |data| {
                    data.blocked.insert(on, blocked);
                })
            }
            Self::WorldsOf(id) => {
                let Few { first, is_all } = of.worlds_of(by, &id)?;
                Box::new(move |data| {
                    let first = first.into_iter().map(|world| data.list_world(world));
                    let first = first.collect();
                    let worlds = Few { first, is_all };
                    data.worlds_of.insert(Key::new(on, &id), worlds);
                })
            }
            Self::GroupsOf(id) => {
                let groups = of.groups_of(by, &id)?;
                Box::new(move |data| {
                    data.groups_of.insert(Key::new(on, &id), groups);
                })
            }
            Self::Rating(id) => {
                let rating = of.rating(by, &id)?;
                Box::new(move |data| {
                    data.ratings.insert(Key::new(on, &id), rating);
                })
            }
            Self::Me => {
                let me = of.me(by)?;
                Box::new(move |data| {
                    data.me.insert(on, me);
                })
            }
            Self::Favorites => {
                let favorites = of.favorites(by)?;
                Box::new(move |data| data.favorites_mut().read(on, favorites))
            }
            Self::FavoriteWorlds => {
                let read = of.favorite_worlds(by, groups)?;
                Box::new(move |data| {
                    let known = read.worlds.into_iter().map(|one| {
                        // One without a name is still a favorite.
                        let key = if one.world.name.is_empty() {
                            Key::new(on, &one.world.id)
                        } else {
                            data.list_world(one.world)
                        };
                        (key, one.groups)
                    });
                    let worlds = GameWorlds {
                        known: known.collect(),
                        unknown: read.unknown,
                        is_all: read.is_all,
                    };
                    data.favorites_mut().read_worlds(on, worlds);
                })
            }
        })
    }
}

/// A question that is on its way.
struct Busy {
    stop: Stop,
    sent: Sent,
    /// How old the answer before was. It still is if this one never goes out.
    old: Old,
    _task: Task<()>,
}

/// Whether something changed since VRX asked, so that the answer is too old however
/// young it is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
enum Old {
    #[default]
    No,
    /// It is asked again when it comes on screen the next time.
    NextTime,
    /// It is asked again now.
    Now,
}

#[derive(Default)]
struct Asked {
    /// While it is on its way.
    busy: Option<Busy>,
    at: Option<Instant>,
    old: Old,
    trouble: Option<Problem>,
    /// How many times in a row it did not work.
    failures: u32,
    /// There was an answer once.
    is_here: bool,
}

impl Asked {
    fn failed(&mut self, problem: Problem, now: Instant) {
        self.at = Some(now);
        self.trouble = Some(problem);
        self.failures = self.failures.saturating_add(1);
    }

    /// Whether what VRX has is worth another question, now that it `comes` on
    /// screen or while it stays there.
    fn is_due(&self, question: &Question, now: Instant, comes: bool) -> bool {
        if self.busy.is_some() {
            return false;
        }
        let Some(at) = self.at else {
            return true;
        };
        let (after, by_itself) = match self.trouble {
            // The question never got there.
            Some(Problem::Offline) => (after_failures(self.failures), true),
            Some(Problem::Refused) => (REFUSED_AGAIN_AFTER, false),
            Some(problem) if problem.passes() => (after_failures(self.failures), false),
            Some(_) | None if self.old != Old::No => (Duration::ZERO, false),
            Some(_) => (question.stays_fresh().min(LISTS_CACHE), false),
            None => (question.stays_fresh(), false),
        };
        let after = if !question.lasts() || self.trouble.is_none() {
            after
        } else if self.is_here && self.old == Old::No {
            // What VRX has is still good enough until the user wants it again.
            question.stays_fresh()
        } else {
            after.max(FAVORITES_AFTER_TROUBLE)
        };
        // Something that changed is no reason to ask sooner after a no. And for what
        // lasts, nothing is a reason after any trouble but that the user comes back to it.
        let has_waited = question.lasts() && self.trouble.is_some();
        let by_itself = (by_itself || self.old == Old::Now) && !has_waited;
        (comes || by_itself) && now.duration_since(at) >= after
    }

    /// Whether the user can have it asked again.
    fn can_be_asked(&self, now: Instant) -> bool {
        let after = match self.trouble {
            Some(Problem::Refused) => REFUSED_AGAIN_AFTER,
            Some(_) | None => REFRESH_AGAIN_AFTER,
        };
        let passed = |at: Instant| now.duration_since(at) >= after;
        self.busy.is_none() && self.at.is_none_or(passed)
    }
}

#[derive(Default)]
pub struct Asks {
    asked: BTreeMap<Which, Asked>,
    /// What was on screen the last time VRX looked.
    on_screen: BTreeSet<Which>,
    /// Where the user wants the favorite worlds again, once the groups are here.
    then_worlds: BTreeSet<Platform>,
    /// The rooms of the open world that the last Refresh went on to, by their ids.
    next_rooms: Vec<String>,
}

impl Asks {
    pub fn answer(&self, platform: Platform, question: &Question) -> Answer {
        let asked = self.asked.get(&(platform, question.clone()));
        match asked {
            Some(asked) if asked.is_here => Answer::Here(asked.trouble),
            Some(asked) => match asked.trouble {
                Some(problem) if asked.busy.is_none() => Answer::Failed(problem),
                Some(_) | None => Answer::Loading,
            },
            None => Answer::Loading,
        }
    }

    /// When the platform answered this the last time, if nothing went wrong since.
    pub fn answered_at(&self, platform: Platform, question: &Question) -> Option<Instant> {
        let asked = self.asked.get(&(platform, question.clone()))?;
        asked
            .at
            .filter(|_| asked.is_here && asked.trouble.is_none())
    }

    /// The same for something that must not be from before it was asked last: until
    /// that is here, it is on its way.
    pub fn newest(&self, platform: Platform, question: &Question) -> Answer {
        let asked = self.asked.get(&(platform, question.clone()));
        match asked {
            Some(asked) if asked.busy.is_some() => Answer::Loading,
            Some(_) | None => self.answer(platform, question),
        }
    }

    pub fn is_on_its_way(&self, platform: Platform, question: &Question) -> bool {
        let asked = self.asked.get(&(platform, question.clone()));
        asked.is_some_and(|asked| asked.busy.is_some())
    }

    /// Something the screen needs is on its way.
    pub fn is_busy(store: &Store, ui: &Ui) -> bool {
        let wanted = wanted(store, ui);
        let mut wanted = wanted.iter();
        wanted.any(|(platform, question)| store.asks.is_on_its_way(*platform, question))
    }

    /// Something the screen needs did not come.
    pub fn has_failed(store: &Store, ui: &Ui) -> bool {
        let wanted = wanted(store, ui);
        let mut wanted = wanted.iter();
        wanted.any(|(platform, question)| store.asks.answer(*platform, question).has_failed())
    }

    /// Stops everything that is on its way from a platform, and forgets what was
    /// asked.
    pub fn forget(&mut self, platform: Platform) {
        self.then_worlds.remove(&platform);
        self.asked.retain(|(on, _), asked| {
            let stays = *on != platform;
            if let Some(busy) = asked.busy.as_ref().filter(|_| !stays) {
                busy.stop.now();
            }
            stays
        });
    }

    /// The computer slept for so long, so every answer is that much older.
    pub fn slept(&mut self, slept: Duration) {
        let asked = self.asked.values_mut();
        for at in asked.filter_map(|asked| asked.at.as_mut()) {
            *at = moved_back(*at, slept);
        }
    }

    /// Another page opens, so everything on it comes on screen now, also what was
    /// on the one before.
    pub fn turn_page(&mut self) {
        self.on_screen.clear();
    }

    /// Asks for whatever comes on screen and VRX does not have, and calls off what the
    /// screen does not need anymore. What the platform was asked already is not thrown
    /// away: otherwise, closing and opening something asks for it again and again.
    pub fn look_after(cx: &mut App) {
        let mut wanted = wanted(Store::of(cx), cx.global::<Ui>());
        let now = cx.background_executor().now();
        let Store {
            data,
            asks,
            details,
            ..
        } = cx.global_mut::<Store>();
        asks.age_rooms(data, details.as_ref(), &wanted, now);
        let Self {
            asked, on_screen, ..
        } = asks;
        for (_, asked) in asked.iter().filter(|(which, _)| !wanted.contains(which)) {
            if let Some(busy) = asked.busy.as_ref().filter(|busy| busy.sent.call_off()) {
                busy.stop.now();
            }
        }
        let is_due = |which: &Which| {
            let comes = !on_screen.contains(which);
            let asked = asked.get(which);
            asked.is_none_or(|asked| asked.is_due(&which.1, now, comes))
        };
        // The groups can be other ones in a moment, so the worlds in them wait for those.
        let waits = |which: &Which| {
            let groups = (which.0, Question::Favorites);
            let is_busy = |asked: &Asked| asked.busy.is_some();
            which.1 == Question::FavoriteWorlds
                && (asked.get(&groups).is_some_and(is_busy) || is_due(&groups))
        };
        let goes = |which: &&Which| !waits(which) && is_due(which);
        let due: Vec<Which> = wanted.iter().filter(goes).cloned().collect();
        // What waits comes on screen when it can be asked, unless it was there before.
        wanted.retain(|which| !waits(which) || on_screen.contains(which));
        *on_screen = wanted.into_iter().collect();
        for (platform, question) in due {
            ask(cx, platform, question);
        }
    }

    /// Sees which answers about rooms are too old to say how it is now. When a world comes
    /// on screen, those go, but for the rooms that VRX asks about again.
    fn age_rooms(
        &mut self,
        data: &mut Data,
        details: Option<&Details>,
        wanted: &[Which],
        now: Instant,
    ) {
        let comes = match details {
            Some(Details::World(world)) => world.split().and_then(|(platform, id)| {
                let which = (platform, Question::World(id.to_owned()));
                (!self.on_screen.contains(&which)).then_some(world)
            }),
            Some(_) | None => None,
        };
        data.rooms.retain(|(world, room), said| {
            let Some(which) = about_room(world, room) else {
                return false;
            };
            let asked = self.asked.get(&which);
            let is_due = asked.is_none_or(|asked| asked.is_due(&which.1, now, true));
            if comes == Some(world) && is_due && !wanted.contains(&which) {
                self.asked.remove(&which);
                return false;
            }
            let at = self.answered_at(which.0, &which.1);
            said.is_old = at.is_none_or(|at| now.duration_since(at) >= INSTANCE_CACHE);
            true
        });
    }

    /// Asks again for everything on screen, because the user wants that. What is
    /// less than a minute old stays, and so does what a platform said no to. Gives
    /// back whether there was anything else.
    pub fn refresh(cx: &mut App) -> bool {
        let store = Store::of(cx);
        let shows_favorites = store.page == PageId::Explore && store.list.is_none();
        let wanted = wanted(store, cx.global::<Ui>()).into_iter();
        let wanted = wanted.filter(|(_, question)| shows_favorites || !question.lasts());
        Self::ask_if_can(cx, wanted.collect())
    }

    /// The same for one thing, whatever else is on screen.
    pub fn anew(cx: &mut App, platform: Platform, question: Question) -> bool {
        Self::ask_if_can(cx, vec![(platform, question)])
    }

    /// The same for the open world. A platform can say nothing about its rooms but that
    /// they are there, so this goes on to the next few of them, and after the last to the
    /// first ones again.
    pub fn world_anew(cx: &mut App, world: &Key) -> bool {
        let Some((platform, id)) = world.split() else {
            return false;
        };
        if !Self::anew(cx, platform, Question::World(id.to_owned())) {
            return false;
        }
        let now = cx.background_executor().now();
        let Store { data, asks, .. } = cx.global_mut::<Store>();
        let rooms = data.world(world).map_or(&[][..], |world| &world.rooms);
        asks.next_rooms = asks.rooms_after_these(world, rooms, now);
        // What the world says about its rooms is new with it.
        let silent = asks.looked_at(rooms).into_iter();
        let silent = silent.filter(|room| room.people.is_none());
        let questions = silent
            .filter_map(|room| about_room(world, &room.id))
            .collect();
        Self::ask_if_can(cx, questions);
        Self::look_after(cx);
        true
    }

    /// Another world begins with its first rooms.
    pub fn leave_world(&mut self) {
        self.next_rooms.clear();
    }

    /// The next few rooms of a world: the ones that VRX did not ask about or asked longest
    /// ago. Those it asked just now wait until there are no others. The order of the
    /// platform's list can be another one each time, so it does not say what comes next.
    fn rooms_after_these(&self, world: &Key, rooms: &[Room], now: Instant) -> Vec<String> {
        let asked_at = |room: &Room| {
            let (platform, question) = about_room(world, &room.id)?;
            let is_refused = self.is_refused(platform, &question, now);
            let asked = self.asked.get(&(platform, question));
            (!is_refused).then(|| (asked.and_then(|asked| asked.at), room.id.clone()))
        };
        let mut rooms: Vec<_> = rooms.iter().filter_map(asked_at).collect();
        rooms.sort_by_key(|(at, _)| *at);
        let is_long_ago = |at: Instant| now.duration_since(at) >= INSTANCE_CACHE;
        match rooms.partition_point(|(at, _)| at.is_none_or(is_long_ago)) {
            0 => {}
            due => rooms.truncate(due),
        }
        let next = rooms.into_iter().take(ROOMS_ASKED);
        next.map(|(_, id)| id).collect()
    }

    /// The rooms of the open world that VRX asks about, a few at a time.
    fn looked_at<'a>(&self, rooms: &'a [Room]) -> Vec<&'a Room> {
        let is_next = |room: &&Room| self.next_rooms.contains(&room.id);
        let next: Vec<_> = rooms.iter().filter(is_next).collect();
        // There can be fewer than a moment ago.
        if next.is_empty() || rooms.len() <= ROOMS_ASKED {
            rooms.iter().take(ROOMS_ASKED).collect()
        } else {
            next
        }
    }

    /// How many of those VRX knows nothing about yet, but will in a moment.
    pub fn rooms_on_their_way(&self, world: &Key, data: &Data) -> usize {
        let rooms = data.world(world).map_or(&[][..], |world| &world.rooms);
        let rooms = self.looked_at(rooms).into_iter();
        let is_silent = |room: &&Room| {
            let which = (world.clone(), room.id.clone());
            room.access.access == Access::Unknown && !data.rooms.contains_key(&which)
        };
        let silent = rooms.filter(is_silent);
        let questions = silent.filter_map(|room| about_room(world, &room.id));
        let is_coming =
            |(platform, question): &Which| self.answer(*platform, question) == Answer::Loading;
        questions.filter(is_coming).count()
    }

    /// The same for what did not come of this.
    pub fn again(cx: &mut App, platform: Platform, about: &[Question]) -> bool {
        let asks = &Store::of(cx).asks;
        let failed = |question: &&Question| asks.answer(platform, question).has_failed();
        let failed = about.iter().filter(failed);
        let failed = failed.map(|question| (platform, question.clone()));
        Self::ask_if_can(cx, failed.collect())
    }

    fn ask_if_can(cx: &mut App, about: Vec<Which>) -> bool {
        let now = cx.background_executor().now();
        let mut due = about;
        due.retain(|which| Store::of(cx).asks.can_ask(which, now));
        let is_anything = !due.is_empty();
        // Which worlds to ask for is up to the groups, so those come first.
        let groups: BTreeSet<Platform> = due
            .iter()
            .filter(|(_, question)| *question == Question::Favorites)
            .map(|(platform, _)| *platform)
            .collect();
        due.retain(|(platform, question)| {
            let waits = *question == Question::FavoriteWorlds && groups.contains(platform);
            if waits {
                let asks = &mut cx.global_mut::<Store>().asks;
                asks.then_worlds.insert(*platform);
            }
            !waits
        });
        for (platform, question) in due {
            ask(cx, platform, question);
        }
        is_anything
    }

    fn can_ask(&self, which: &Which, now: Instant) -> bool {
        let asked = self.asked.get(which);
        asked.is_none_or(|asked| asked.can_be_asked(now))
    }

    /// Lets the next look ask for something that changed. An answer that is on its
    /// way may be from before that, so nobody waits for it anymore.
    pub fn is_old(&mut self, platform: Platform, question: &Question) {
        if let Some(asked) = self.asked.get_mut(&(platform, question.clone())) {
            if let Some(busy) = asked.busy.take() {
                busy.stop.now();
            }
            asked.old = Old::Now;
        }
    }

    /// The user changed something themselves, and VRX knows how it is now. Only an
    /// answer that is on its way may be from before that, so it is asked again.
    pub fn overtake(&mut self, platform: Platform, question: &Question) {
        let asked = self.asked.get(&(platform, question.clone()));
        if asked.is_some_and(|asked| asked.busy.is_some()) {
            self.is_old(platform, question);
        }
    }

    /// Whether the platform said no to this, and not long enough ago to ask again.
    pub fn is_refused(&self, platform: Platform, question: &Question, now: Instant) -> bool {
        let asked = self.asked.get(&(platform, question.clone()));
        let asked = asked.filter(|asked| asked.trouble == Some(Problem::Refused));
        asked.is_some_and(|asked| !asked.can_be_asked(now))
    }

    /// VRX asked this together with something else, and it did not work.
    pub fn did_not_work(
        &mut self,
        platform: Platform,
        question: &Question,
        problem: Problem,
        now: Instant,
    ) {
        if problem == Problem::Stopped {
            return;
        }
        let asked = self.asked.entry((platform, question.clone())).or_default();
        if let Some(busy) = asked.busy.take() {
            busy.stop.now();
        }
        asked.failed(problem, now);
    }

    /// VRX knows the answer in another way, and what is on its way may be from before
    /// that. The platform is not asked again for as long as after any answer: right after
    /// a change, some still say what was there before.
    pub fn knows(&mut self, platform: Platform, question: &Question, now: Instant) {
        let asked = self.asked.entry((platform, question.clone())).or_default();
        if let Some(busy) = asked.busy.take() {
            busy.stop.now();
        }
        *asked = Asked {
            at: Some(now),
            is_here: true,
            ..Asked::default()
        };
    }

    /// As [`Asks::is_old`], but what is on screen now stays as it is, and so does an
    /// answer that is on its way. It is asked for when it comes on screen the next time.
    pub fn is_old_next_time(&mut self, platform: Platform, question: &Question) {
        if let Some(asked) = self.asked.get_mut(&(platform, question.clone())) {
            asked.old = asked.old.max(Old::NextTime);
        }
    }

    /// A platform is back, so whatever it did not answer can be asked at once. What
    /// takes many requests waits all the same.
    pub fn is_back(&mut self, platform: Platform) {
        let is_theirs = |which: &Which| which.0 == platform && !which.1.lasts();
        let asked = self.asked.iter_mut().filter(|(which, _)| is_theirs(which));
        for (_, asked) in asked.filter(|(_, asked)| asked.trouble.is_some_and(Problem::passes)) {
            asked.at = None;
        }
    }

    /// Forgets what is old and not on screen, which would only fill up memory.
    pub fn tidy(cx: &mut App) {
        let wanted = wanted(Store::of(cx), cx.global::<Ui>());
        let now = cx.background_executor().now();
        let Store {
            data,
            asks,
            details,
            ..
        } = cx.global_mut::<Store>();
        let asked = &mut asks.asked;
        asked.retain(|which, asked| {
            let is_old = asked.is_due(&which.1, now, true);
            !is_old || wanted.contains(which)
        });
        let is_asked = |platform, question| asked.contains_key(&(platform, question));
        // Somebody can be open whom only an earlier search found.
        let is_open = |platform, person: &Friend| {
            let key = Key::new(platform, &person.id);
            details.as_ref() == Some(&Details::Stranger(key))
        };
        data.found.retain(|(platform, words), found| {
            is_asked(*platform, Question::Search(words.clone()))
                || found.people.iter().any(|one| is_open(*platform, one))
        });
        let is_known = |key: &Key, question: fn(String) -> Question| {
            let known = key.split();
            known.is_some_and(|(platform, id)| is_asked(platform, question(id.to_owned())))
        };
        data.worlds_of
            .retain(|who, _| is_known(who, Question::WorldsOf));
        // An open group can be in nothing but this.
        let is_open = |group: &Group| {
            let key = Key::new(group.platform, &group.id);
            details.as_ref() == Some(&Details::Group(key))
        };
        let shows = |groups: &Few<Group>| groups.first.iter().any(is_open);
        data.groups_of
            .retain(|who, groups| is_known(who, Question::GroupsOf) || shows(groups));
        data.ratings
            .retain(|world, _| is_known(world, Question::Rating));
        data.hosts.retain(|host, _| is_known(host, Question::Host));
        // Refresh goes on to other rooms of the open world, and it still shows these.
        let open = details.as_ref();
        let shows = |world: &Key| matches!(open, Some(Details::World(open)) if open == world);
        data.rooms.retain(|(world, room), _| {
            shows(world)
                || about_room(world, room)
                    .is_some_and(|(platform, question)| is_asked(platform, question))
        });
    }
}

fn ask(cx: &mut App, platform: Platform, question: Question) {
    let store = Store::of(cx);
    let Some((adapter, by)) = store.links.caller(platform, question.urgency()) else {
        return;
    };
    let stop = Stop::default();
    let by = Caller {
        stop: stop.clone(),
        ..by
    };
    let which = (platform, question.clone());
    let settles_in = question.settles_in();
    let key = which.clone();
    let sent = by.sent.clone();
    let groups = store.data.favorites().world_groups(platform);
    let task = cx.spawn(async move |cx| {
        if !settles_in.is_zero() {
            cx.background_executor().timer(settles_in).await;
        }
        let answer =
            cx.update(|cx| away(cx, move || question.ask(platform, &*adapter, &by, &groups)));
        let answer = answer.await;
        cx.update(|cx| answered(cx, key, answer));
    });
    let asked = &mut cx.global_mut::<Store>().asks.asked;
    let asked = asked.entry(which).or_default();
    asked.busy = Some(Busy {
        stop,
        sent,
        // The answer may not have what changes from here on.
        old: std::mem::take(&mut asked.old),
        _task: task,
    });
    cx.refresh_windows();
}

fn answered(cx: &mut App, which: Which, answer: Result<Learn, Problem>) {
    let now = cx.background_executor().now();
    let Store { data, asks, .. } = cx.global_mut::<Store>();
    let Some(asked) = asks.asked.get_mut(&which) else {
        return;
    };
    let before = asked.busy.take().map(|busy| busy.old);
    let groups = |data: &Data| BTreeSet::from_iter(data.favorites().world_groups(which.0));
    let groups_before = groups(data);
    let problem = answer.map(|learn| learn(data)).err();
    let has_other_groups = groups(data) != groups_before;
    if problem == Some(Problem::Stopped) {
        // It was never asked. Someone may look at it again by now.
        asked.old = asked.old.max(before.unwrap_or_default());
        asks.on_screen.remove(&which);
        if !asked.is_here && asked.trouble.is_none() {
            asks.asked.remove(&which);
        }
    } else if let Some(problem) = problem {
        logbook::write_why("Something did not come", &(which.0, &which.1, problem));
        asked.failed(problem, now);
    } else {
        *asked = Asked {
            at: Some(now),
            is_here: true,
            old: asked.old,
            ..Asked::default()
        };
    }
    if has_other_groups {
        asks.is_old(which.0, &Question::FavoriteWorlds);
    }
    let then_worlds = which.1 == Question::Favorites && asks.then_worlds.remove(&which.0);
    if problem == Some(Problem::Ended) {
        Links::doubt(cx, which.0);
    }
    if let (Question::Profile(id), None) = (&which.1, problem) {
        account_notes::heard(cx, &Key::new(which.0, id));
    }
    if then_worlds && problem.is_none() {
        let worlds = (which.0, Question::FavoriteWorlds);
        let store = Store::of(cx);
        if wanted(store, cx.global::<Ui>()).contains(&worlds) {
            Asks::ask_if_can(cx, vec![worlds]);
        } else {
            let asks = &mut cx.global_mut::<Store>().asks;
            asks.is_old_next_time(worlds.0, &worlds.1);
        }
    }
    cx.refresh_windows();
    Asks::look_after(cx);
}

/// Everything the screen needs, on the platforms where somebody is signed in.
fn wanted(store: &Store, ui: &Ui) -> Vec<Which> {
    if !store.is_seen() || store.setup.is_some() {
        return Vec::new();
    }
    let shown = ui.platforms.iter().filter(|one| ui.shows(*one));
    let players = store.settings.show_players.then_some(Question::Players);
    let mut wanted: Vec<Which> = shown
        .flat_map(|platform| {
            let page = players.iter().cloned().chain(on_page(store, platform));
            page.map(move |question| (platform, question))
        })
        .collect();
    if let Some(details) = &store.details {
        wanted.extend(in_details(store, ui, details));
    }
    if let Some(Popup::EditProfile(platform)) = store.popup {
        wanted.push((platform, Question::Me));
    }
    wanted.retain(|(platform, _)| store.links.list(*platform).is_some());
    wanted
}

fn on_page(store: &Store, platform: Platform) -> Vec<Question> {
    match store.page {
        // The sections show nothing of their own while the user moves them around.
        PageId::Dashboard if store.arranging => Vec::new(),
        PageId::Dashboard => {
            let shows = |section| !store.settings.hidden_sections.contains(&section);
            let worn = shows(DashboardSection::Wearing).then_some(Question::Worn);
            let popular = shows(DashboardSection::Popular);
            let popular = popular.then_some(Question::Worlds(WorldList::Popular));
            [worn, popular].into_iter().flatten().collect()
        }
        PageId::Explore => match store.list {
            Some(list) => vec![Question::Worlds(list)],
            None => favorites::questions(store, platform, FavoriteKind::World),
        },
        PageId::Friends => favorites::questions(store, platform, FavoriteKind::Friend),
        PageId::Search => {
            let words = store.searching.clone();
            words.map(Question::Search).into_iter().collect()
        }
        PageId::Groups => vec![Question::Groups],
        PageId::Avatars => vec![Question::Worn, Question::Avatars],
        PageId::Hot | PageId::Activity | PageId::Inbox | PageId::Settings => Vec::new(),
    }
}

/// What the details of somebody say about their account: their profile, and what the
/// user unfolded in it.
fn about_person(store: &Store, who: &Key) -> Vec<Which> {
    let Some((platform, id)) = who.split() else {
        return Vec::new();
    };
    let unfolded = |part, question: fn(String) -> Question| {
        let is_open = store.is_unfolded(who, part);
        is_open.then(|| question(id.to_owned()))
    };
    let profile = Question::Profile(id.to_owned());
    // Their profile may say it already.
    let leaves_it_open = match store.asks.answer(platform, &profile) {
        Answer::Loading => false,
        Answer::Failed(_) => true,
        Answer::Here(_) => {
            let profile = store.data.profiles.get(who);
            profile.is_none_or(|profile| profile.is_blocked.is_none())
        }
    };
    let blocked = leaves_it_open && store.is_unfolded(who, Part::Parting);
    let questions = [
        Some(profile),
        unfolded(Part::Worlds, Question::WorldsOf),
        unfolded(Part::Groups, Question::GroupsOf),
        blocked.then_some(Question::Blocked),
    ];
    let questions = questions.into_iter().flatten();
    questions.map(|question| (platform, question)).collect()
}

fn about_room(world: &Key, room: &str) -> Option<Which> {
    let (platform, world) = world.split()?;
    let (world, room) = (world.to_owned(), room.to_owned());
    Some((platform, Question::Room { world, room }))
}

fn in_details(store: &Store, ui: &Ui, details: &Details) -> Vec<Which> {
    let one = |key: &Key, question: fn(String) -> Question| {
        let (platform, id) = key.split()?;
        Some((platform, question(id.to_owned())))
    };
    let game = |platform, kind| {
        let questions = favorites::questions(store, platform, kind).into_iter();
        questions.map(move |question| (platform, question))
    };
    match details {
        Details::Person(key) => {
            let person = store.data.person(key, ui);
            let accounts = person.iter().flat_map(|person| person.accounts());
            let about = accounts.flat_map(|friend| {
                let place = match friend.whereabouts() {
                    Whereabouts::At(place) => Some(place),
                    Whereabouts::Private | Whereabouts::Nowhere => None,
                };
                // Until its world is known, it is on its way anyway.
                let place = place.filter(|place| !place.world_id.is_empty());
                let room = place.map(|place| Question::Room {
                    world: place.world_id.clone(),
                    room: place.instance_id.clone(),
                });
                let room = room.map(|room| (friend.platform, room));
                about_person(store, &Key::of(friend))
                    .into_iter()
                    .chain(room)
                    .chain(game(friend.platform, FavoriteKind::Friend))
            });
            about.collect()
        }
        Details::Stranger(key) => about_person(store, key),
        Details::World(key) => {
            let world = store.data.world(key);
            let rooms = world.map_or(&[][..], |world| &world.rooms);
            let rooms = store.asks.looked_at(rooms).into_iter();
            let rooms = rooms.filter_map(|room| about_room(key, &room.id));
            let can_rate = |platform: Platform| platform.supports(Feature::WorldVoting);
            let rating = one(key, Question::Rating).filter(|(platform, _)| can_rate(*platform));
            let world = one(key, Question::World).into_iter();
            let favorites = key.split().into_iter();
            let favorites = favorites.flat_map(|(on, _)| game(on, FavoriteKind::World));
            world.chain(rooms).chain(rating).chain(favorites).collect()
        }
        Details::Room { world, room } => {
            let Some((platform, id)) = world.split() else {
                return Vec::new();
            };
            let host = asks_for_host(store, world, room);
            let (id, room) = (id.to_owned(), room.clone());
            let room = (platform, Question::Room { world: id, room });
            // What it is a room of has a name and a picture.
            let is_known = store.data.world_name(world).is_some();
            let world = one(world, Question::World).filter(|_| !is_known);
            [Some(room), host, world].into_iter().flatten().collect()
        }
        // The list it is on has all there is.
        Details::Group(_) => Vec::new(),
        Details::Avatar(key) => {
            let has_more = |platform: Platform| {
                let adapter = store.accounts.adapter(platform);
                adapter.is_some_and(|adapter| adapter.has_more_about_avatars())
            };
            let avatar = one(key, Question::Avatar).into_iter();
            avatar.filter(|(platform, _)| has_more(*platform)).collect()
        }
    }
}

/// What says whose a room is, once the room's own answer left that open.
fn asks_for_host(store: &Store, world: &Key, room: &str) -> Option<Which> {
    let (platform, id) = world.split()?;
    let about = Question::Room {
        world: id.to_owned(),
        room: room.to_owned(),
    };
    if store.asks.answer(platform, &about) == Answer::Loading {
        return None;
    }
    let is_said = (store.data.room(world, room)).is_some_and(|room| room.group.is_some());
    let host = store.host_id(platform, room).filter(|_| !is_said)?;
    Some((platform, Question::Host(host)))
}

#[cfg(test)]
mod tests {
    use gpui::{TestAppContext, WindowVisibility};
    use vrx_core::{Presence, Secret};
    use vrx_platforms::Found;

    use super::*;
    use crate::{
        accounts::Accounts,
        pretend::RESTLESS,
        shell::Shell,
        start::{set_up_sample, tests::Vrx},
    };

    const FIRST: Platform = Platform::ALL[0];

    fn signed_in() -> Vrx {
        let cx = TestAppContext::single();
        cx.update(|cx| set_up_sample(cx, true)).unwrap();
        cx.run_until_parked();
        Vrx(cx)
    }

    fn busy(stop: &Stop) -> Busy {
        Busy {
            stop: stop.clone(),
            sent: Sent::default(),
            old: Old::No,
            _task: Task::ready(()),
        }
    }

    /// What the platform has not got yet does not go out. What it has comes back and
    /// stays, so closing and opening something is no way to ask again and again.
    #[test]
    fn what_was_asked_already_is_not_thrown_away() {
        let cx = signed_in();
        let [waits, went] = ["waits", "went"].map(|id| {
            let (stop, question) = (Stop::default(), Question::Profile(id.into()));
            let asked = Asked {
                busy: Some(busy(&stop)),
                ..Asked::default()
            };
            (stop, question, asked)
        });
        assert!(went.2.busy.as_ref().unwrap().sent.now());
        let stops = [waits, went].map(|(stop, question, asked)| {
            cx.update(|cx| {
                let asks = &mut cx.global_mut::<Store>().asks;
                asks.asked.insert((Platform::ALL[0], question), asked);
            });
            stop
        });
        cx.update(Asks::look_after);
        assert_eq!(stops.map(|stop| stop.is_stopped()), [true, false]);
    }

    /// Someone's groups can go while one of them is open.
    #[test]
    fn an_open_group_stays() {
        let cx = signed_in();
        let platform = Platform::ALL[0];
        let group = Key::new(platform, "theirs");
        let has_it = || cx.read(|cx| Store::of(cx).data.group(&group).is_some());
        cx.update(|cx| {
            let store = cx.global_mut::<Store>();
            let theirs = Group {
                platform,
                id: "theirs".into(),
                name: "Lantern Walkers".into(),
                code: None,
                icon: None,
                picture: None,
                about: None,
                members: None,
                owned: false,
            };
            let groups = Few {
                first: vec![theirs],
                is_all: true,
            };
            store
                .data
                .groups_of
                .insert(Key::new(platform, "iris"), groups);
            store.details = Some(Details::Group(group.clone()));
            Asks::tidy(cx);
        });
        assert!(has_it());
        cx.update(|cx| {
            cx.global_mut::<Store>().details = None;
            Asks::tidy(cx);
        });
        assert!(!has_it());
    }

    /// The same for somebody whom a search from before found.
    #[test]
    fn an_open_stranger_stays() {
        let cx = signed_in();
        let platform = Platform::ALL[0];
        let who = Key::new(platform, "sol");
        let is_there = || cx.read(|cx| Store::of(cx).data.stranger(&who).is_some());
        cx.update(|cx| {
            let store = cx.global_mut::<Store>();
            let sol = Friend::new(platform, "sol".into(), "Sol".into(), Presence::Offline);
            let found = Found {
                people: vec![sol],
                worlds: Vec::new(),
            };
            store.data.found.insert((platform, "sol".into()), found);
            store.details = Some(Details::Stranger(who.clone()));
            Asks::tidy(cx);
        });
        assert!(is_there());
        cx.update(|cx| {
            cx.global_mut::<Store>().details = None;
            Asks::tidy(cx);
        });
        assert!(!is_there());
    }

    /// The answer would still name the avatar from before.
    #[test]
    fn an_answer_from_before_a_change_is_not_waited_for() {
        let (platform, stop) = (Platform::ALL[0], Stop::default());
        let asked = Asked {
            busy: Some(busy(&stop)),
            at: Some(Instant::now()),
            is_here: true,
            ..Asked::default()
        };
        let mut asks = Asks::default();
        asks.asked.insert((platform, Question::Worn), asked);
        asks.is_old(platform, &Question::Worn);
        let asked = &asks.asked[&(platform, Question::Worn)];
        assert!(stop.is_stopped() && asked.is_due(&Question::Worn, Instant::now(), false));
        assert_eq!(asks.answer(platform, &Question::Worn), Answer::Here(None));
    }

    /// What the user changed themselves is not asked for, unless an older answer is on
    /// its way.
    #[test]
    fn an_own_change_asks_nothing_by_itself() {
        let (platform, now) = (Platform::ALL[0], Instant::now());
        let which = (platform, Question::Me);
        let mut asks = Asks::default();
        let here = |at| Asked {
            at: Some(at),
            is_here: true,
            ..Asked::default()
        };
        asks.asked.insert(which.clone(), here(now));
        asks.overtake(platform, &Question::Me);
        assert!(!asks.asked[&which].is_due(&Question::Me, now, true));

        // A change that did not work leaves what is on screen alone.
        asks.is_old_next_time(platform, &Question::Me);
        let is_due = |comes| asks.asked[&which].is_due(&Question::Me, now, comes);
        assert!(is_due(true) && !is_due(false));

        let stop = Stop::default();
        let busy = Some(busy(&stop));
        asks.asked
            .insert(which.clone(), Asked { busy, ..here(now) });
        assert_eq!(asks.answer(platform, &Question::Me), Answer::Here(None));
        assert_eq!(asks.newest(platform, &Question::Me), Answer::Loading);
        asks.overtake(platform, &Question::Me);
        assert!(stop.is_stopped());
        assert!(asks.asked[&which].is_due(&Question::Me, now, false));
    }

    /// Something that may have changed is worth another question, but not before the
    /// platform wants one, and not in the place of one that is on its way.
    #[test]
    fn a_change_shortens_no_wait() {
        let (platform, at) = (Platform::ALL[0], Instant::now());
        let question = Question::Profile("iris".into());
        let which = (platform, question.clone());
        let minutes = |count: u64| at + Duration::from_secs(count * 60);
        let mut asks = Asks::default();
        let no = |busy| Asked {
            busy,
            at: Some(at),
            trouble: Some(Problem::Refused),
            failures: 1,
            ..Asked::default()
        };
        for changes in [
            Asks::is_old as fn(&mut Asks, Platform, &Question),
            Asks::is_old_next_time,
        ] {
            asks.asked.insert(which.clone(), no(None));
            changes(&mut asks, platform, &question);
            let is_due = |after| asks.asked[&which].is_due(&question, minutes(after), true);
            assert!(!is_due(14) && is_due(15));
        }
        let stop = Stop::default();
        asks.asked.insert(which.clone(), no(Some(busy(&stop))));
        asks.is_old_next_time(platform, &question);
        assert!(!stop.is_stopped());
        assert!(!asks.asked[&which].is_due(&question, minutes(60), true));
    }

    /// Favorites are many requests, so what VRX has of them is good until the user wants
    /// them again, also when that did not work.
    #[test]
    fn favorites_that_are_here_are_not_asked_for_again() {
        let asked_at = Instant::now();
        let is_due = |is_here, old| {
            let asked = Asked {
                at: Some(asked_at),
                trouble: Some(Problem::ServiceDown),
                failures: 1,
                is_here,
                old,
                ..Asked::default()
            };
            let later = asked_at + Duration::from_secs(24 * 60 * 60);
            asked.is_due(&Question::Favorites, later, true)
        };
        assert!(!is_due(true, Old::No));
        assert!(is_due(true, Old::NextTime) && is_due(false, Old::No));
    }

    /// Explore shows the favorites of somebody whose groups are in another order each
    /// time. Says how often the user pressed for them and what that asked for.
    fn restless() -> (Vrx, impl Fn(&Vrx) -> [usize; 2]) {
        let mut cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, false)).unwrap();
        let window = cx.add_empty_window();
        let window = window.update(|window, _| window.window_handle());
        cx.update(|cx| {
            Store::change(cx, |store| store.window = Some(window));
            Accounts::sign_in(cx, FIRST, "Mica".into(), Secret::new(RESTLESS));
            Store::go(cx, PageId::Explore);
            Store::change(cx, |store| store.list = None);
            Asks::look_after(cx);
        });
        cx.run_until_parked();
        let count = move |_: &Vrx| {
            let asked = asked.take();
            ["favorites", "favorite_worlds"].map(|what| asked.get(what).copied().unwrap_or(0))
        };
        (Vrx(cx), count)
    }

    fn after(cx: &Vrx, seconds: u64, act: fn(&mut App)) {
        cx.executor().advance_clock(Duration::from_secs(seconds));
        cx.update(act);
        cx.run_until_parked();
        cx.update(Asks::look_after);
        cx.run_until_parked();
    }

    fn refreshes(cx: &mut App) {
        Asks::refresh(cx);
    }

    fn worlds_fail(cx: &Vrx, problem: Problem) {
        cx.update(|cx| {
            let now = cx.background_executor().now();
            let asks = &mut cx.global_mut::<Store>().asks;
            asks.did_not_work(FIRST, &Question::FavoriteWorlds, problem, now);
        });
    }

    /// It is about the worlds, in whichever order the groups are.
    #[test]
    fn a_no_to_the_favorite_worlds_outlasts_their_groups() {
        let (cx, asked) = restless();
        assert_eq!(asked(&cx), [1, 1]);
        worlds_fail(&cx, Problem::Refused);
        for _ in 0..13 {
            after(&cx, 65, refreshes);
            assert_eq!(asked(&cx), [1, 0]);
        }
        after(&cx, 65, refreshes);
        assert_eq!(asked(&cx), [1, 1]);
    }

    /// Whoever leaves the page alone asks for nothing, whatever they pressed before.
    #[test]
    fn a_refresh_leaves_nothing_for_later() {
        let (cx, asked) = restless();
        asked(&cx);
        worlds_fail(&cx, Problem::ServiceDown);
        after(&cx, 65, refreshes);
        assert_eq!(asked(&cx), [1, 1], "the user wanted both again");
        worlds_fail(&cx, Problem::ServiceDown);
        // Something changed in the meantime, but nobody comes back for it.
        cx.update(|cx| {
            let asks = &mut cx.global_mut::<Store>().asks;
            asks.is_old(FIRST, &Question::FavoriteWorlds);
        });
        for _ in 0..12 {
            after(&cx, 5 * 60, Asks::look_after);
        }
        assert_eq!(asked(&cx), [0, 0]);
        after(&cx, 0, |cx| Store::go(cx, PageId::Friends));
        after(&cx, 0, |cx| Store::go(cx, PageId::Explore));
        assert_eq!(asked(&cx), [0, 1]);
    }

    /// Neither does one that fails, however long ago the worlds did.
    #[test]
    fn groups_that_do_not_come_bring_no_worlds() {
        let (cx, asked) = restless();
        cx.update(|cx| {
            let asked = &mut cx.global_mut::<Store>().asks.asked;
            asked.remove(&(FIRST, Question::FavoriteWorlds));
        });
        worlds_fail(&cx, Problem::ServiceDown);
        asked(&cx);
        after(&cx, 10 * 60, |cx| {
            let now = cx.background_executor().now();
            Asks::refresh(cx);
            // The minute's look comes while they are on their way.
            Asks::look_after(cx);
            let asks = &mut cx.global_mut::<Store>().asks;
            asks.did_not_work(FIRST, &Question::Favorites, Problem::ServiceDown, now);
        });
        let [_, worlds] = asked(&cx);
        assert_eq!(worlds, 0);
    }

    /// Nobody looks at a window that is minimized. What changed meanwhile comes with it.
    #[test]
    fn a_window_that_is_put_away_asks_for_nothing() {
        let mut cx = TestAppContext::single();
        let (asked, _) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
        let window = cx.add_window(Shell::new).into();
        cx.run_until_parked();
        asked.take();
        let is_seen = || cx.read(|cx| Store::of(cx).is_seen());
        assert!(is_seen());
        cx.simulate_window_visibility_change(window, WindowVisibility::Hidden);
        cx.run_until_parked();
        assert!(!is_seen());
        cx.update(|cx| Store::go(cx, PageId::Groups));
        cx.run_until_parked();
        assert!(asked.take().is_empty());
        cx.simulate_window_visibility_change(window, WindowVisibility::Visible);
        cx.run_until_parked();
        assert!(is_seen() && asked.take().contains_key("groups"));
        drop(Vrx(cx));
    }

    /// Whoever leaves before the groups are here does not see the worlds in them.
    #[test]
    fn worlds_wait_until_somebody_looks_at_them() {
        let (cx, asked) = restless();
        asked(&cx);
        after(&cx, 65, |cx| {
            Asks::refresh(cx);
            Store::go(cx, PageId::Friends);
        });
        assert_eq!(asked(&cx), [1, 0]);
        after(&cx, 0, |cx| Store::go(cx, PageId::Explore));
        assert_eq!(asked(&cx), [0, 1]);
    }

    /// While the user moves things around, only the sections of the Dashboard show
    /// nothing of their own.
    #[test]
    fn other_pages_load_while_things_move() {
        let (cx, asked) = restless();
        asked(&cx);
        after(&cx, 65, |cx| {
            Asks::refresh(cx);
            cx.global_mut::<Store>().arranging = true;
        });
        assert_eq!(asked(&cx), [1, 1]);
        let wants = |page| {
            cx.update(|cx| {
                Store::go(cx, page);
                let wanted = wanted(Store::of(cx), cx.global::<Ui>()).into_iter();
                let questions = wanted.map(|(_, question)| question);
                questions.collect::<BTreeSet<_>>()
            })
        };
        assert_eq!(wants(PageId::Dashboard), [Question::Players].into());
        assert!(wants(PageId::Groups).contains(&Question::Groups));
        cx.update(|cx| Store::arrange(cx, false));
        assert!(wants(PageId::Dashboard).contains(&Question::Worn));
    }

    /// Of a world with many rooms VRX looks at a few at a time.
    #[test]
    fn refresh_goes_through_all_rooms_of_a_world() {
        let mut world = crate::sample::sample().unwrap().worlds.swap_remove(0);
        let key = Key::new(world.platform, &world.id);
        let room = Room {
            access: Access::Unknown.on(world.platform),
            people: None,
            ..world.rooms.swap_remove(0)
        };
        let rooms = (0..ROOMS_ASKED + 2).map(|number| Room {
            id: number.to_string(),
            ..room.clone()
        });
        world.rooms = rooms.collect();
        let all = world.rooms.clone();
        let mut data = Data::default();
        data.open_world(world, 1);

        let mut asks = Asks::default();
        let ids = |rooms: &[&Room]| rooms.iter().map(|it| it.id.clone()).collect::<Vec<_>>();
        let first: Vec<&Room> = all.iter().take(ROOMS_ASKED).collect();
        assert_eq!(asks.looked_at(&all), first);
        assert_eq!(asks.rooms_on_their_way(&key, &data), ROOMS_ASKED);
        // VRX can have an answer without the question, once it tidied up.
        data.open_room(&key, all[1].id.clone(), all[1].clone(), 2);
        assert_eq!(asks.rooms_on_their_way(&key, &data), ROOMS_ASKED - 1);

        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        let fails = |asks: &mut Asks, room: &Room, problem, at| {
            let (platform, question) = about_room(&key, &room.id).unwrap();
            asks.did_not_work(platform, &question, problem, at);
        };
        for (seconds, room) in (0..).zip(&first) {
            fails(&mut asks, room, Problem::ServiceDown, after(seconds));
        }
        assert_eq!(asks.rooms_on_their_way(&key, &data), 0);

        // The platform lists them in another order now, and that changes nothing.
        let turned: Vec<Room> = all.iter().rev().cloned().collect();
        let rest = [&all[ROOMS_ASKED + 1], &all[ROOMS_ASKED]];
        asks.next_rooms = asks.rooms_after_these(&key, &turned, after(65));
        assert_eq!(asks.next_rooms, ids(&rest));
        assert_eq!(asks.looked_at(&turned), rest);
        for room in rest {
            fails(&mut asks, room, Problem::ServiceDown, after(70));
        }
        // Then it begins again, also when all of it is long ago.
        for seconds in [130, 10 * 60] {
            let next = asks.rooms_after_these(&key, &turned, after(seconds));
            assert_eq!(next, ids(&first));
        }
        // One that the platform refuses takes no other one's place.
        fails(&mut asks, first[0], Problem::Refused, after(75));
        let next = asks.rooms_after_these(&key, &all, after(10 * 60));
        assert!(next.len() == ROOMS_ASKED && !next.contains(&first[0].id));

        // Some of them closed.
        assert_eq!(asks.looked_at(&all[..3]), first[..3]);
        assert!(asks.looked_at(&[]).is_empty());
    }

    /// Only a question that never got there is asked again by itself. A no counts for
    /// longest, also when the user presses Refresh.
    #[test]
    fn what_stays_on_screen_is_not_asked_again() {
        let asked_at = Instant::now();
        let minutes = |count: u64| asked_at + Duration::from_secs(count * 60);
        let asked = |trouble: Option<Problem>| Asked {
            at: Some(asked_at),
            trouble,
            failures: u32::from(trouble.is_some()),
            ..Asked::default()
        };
        // Nobody waits for something that takes many requests.
        let lasting = asked(Some(Problem::Offline));
        let is_due = |comes| lasting.is_due(&Question::Favorites, minutes(24 * 60), comes);
        assert!(is_due(true) && !is_due(false));
        for (trouble, when_it_comes, by_itself, when_pressed) in [
            (None, 5, None, 1),
            (Some(Problem::Offline), 1, Some(1), 1),
            (Some(Problem::ServiceDown), 1, None, 1),
            (Some(Problem::TooManyRequests), 1, None, 1),
            (Some(Problem::Unexpected), 5, None, 1),
            (Some(Problem::Refused), 15, None, 15),
        ] {
            let asked = asked(trouble);
            let is_due = |at, comes| asked.is_due(&Question::Players, minutes(at), comes);
            assert!(!is_due(when_it_comes - 1, true), "{trouble:?}");
            assert!(is_due(when_it_comes, true), "{trouble:?}");
            let stays = (0..=24 * 60).find(|at| is_due(*at, false));
            assert_eq!(stays, by_itself, "{trouble:?}");
            assert!(
                !asked.can_be_asked(minutes(when_pressed - 1)),
                "{trouble:?}"
            );
            assert!(asked.can_be_asked(minutes(when_pressed)), "{trouble:?}");
        }
    }
}
