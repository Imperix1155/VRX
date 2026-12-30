//! Into the game: Join and Launch.
//!
//! A game that is not open is started with a link. One that is open takes the
//! same link, or gets it another way, or its user gets an invite there.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
    },
    time::{Duration, Instant},
};

use gpui::{App, AsyncApp, Subscription, Task};
use serde::{Deserialize, Serialize};
use vrx_core::{Door, Friend, Place, Platform, Request};
use vrx_platforms::{Caller, Folders, Game, Problem, Urgency};
use vrx_ui::{
    Ui,
    labels::{Words, fill, words},
};
use vrx_updates::{Pack, Packed, Trouble};

use crate::{
    acts::act,
    alerts::Alert,
    data::Key,
    headset::StaysFor,
    link::away,
    report::Meter,
    settings::Quiet,
    store::{Popup, Store},
    words::UNSURE,
};

const STARTING: Words = words("Starting {}…", "{}を起動中…");
const NOT_STARTED: Words = words(
    "Couldn’t start {}. VRX starts it through Steam, so check that Steam and the game are \
     installed.",
    "{}を起動できませんでした。VRXはSteamから起動するため、Steamとゲームがインストールされて\
     いるか確認してください。",
);
const ALREADY_OPEN: Words = words("{} is already open", "{}はすでに開いています");
const SENT: Words = words("Sent to your open game", "起動中のゲームに送りました");
const NO_ANSWER: Words = words(
    "{} got the link but didn’t answer. Look there, or press Join again.",
    "{}にリンクを送りましたが、返事がありません。ゲームを確認するか、もう一度参加を押してください。",
);
const INVITED: Words = words(
    "Invite sent. Accept it in {}.",
    "招待を送りました。{}で承認してください。",
);
const NOT_INVITED: Words = words(
    "Couldn’t send the invite. Use Join to try again.",
    "招待を送れませんでした。もう一度参加を試してください。",
);
const NOWHERE: Words = words(
    "No longer joinable. They may have moved or gone offline.",
    "参加できなくなりました。移動したかオフラインになった可能性があります。",
);
const NO_ROOM: Words = words(
    "No longer joinable. The room may be full or closed.",
    "参加できなくなりました。ルームが満員か、閉じられた可能性があります。",
);
const OPENED: Words = words(
    "{} opened in the meantime, so nothing happened yet.",
    "その間に{}が起動したため、まだ何もしていません。",
);
const CLOSED: Words = words(
    "{} closed in the meantime, so nothing happened yet.",
    "その間に{}が終了したため、まだ何もしていません。",
);
const SWITCHED_OFF: Words = words(
    "Joining is turned off in Settings",
    "設定で参加が無効になっています",
);

/// How long the same Join does nothing again, and how long a game takes to show
/// up after it was started.
const SAME_AGAIN_AFTER: Duration = Duration::from_secs(3);
const STARTS_WITHIN: Duration = Duration::from_secs(20);
/// How long the computer and an open game have to answer.
pub const ANSWERS_WITHIN: Duration = Duration::from_secs(3);
/// When VRX stops waiting for the computer to say what became of a link. By then it
/// has long given up on the game.
const GIVES_UP_AFTER: Duration = Duration::from_secs(6);

/// What a Join does when the game is already open.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum OpenGame {
    /// The game goes there.
    Goes,
    /// The user gets an invite in the game, on platforms where that works.
    GetsInvite,
    /// VRX does not look whether it is open.
    Ignored,
}

impl OpenGame {
    pub const ALL: [Self; 3] = [Self::Goes, Self::GetsInvite, Self::Ignored];
}

/// Where a Join goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Destination {
    pub place: Place,
    pub lead: Lead,
}

/// What leads there. It can change before the user decides.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Lead {
    /// One of a world's rooms: what it is called, and how many are in it.
    Room { name: String, people: Option<u32> },
    /// A friend who is there.
    Friend { key: Key, name: String },
    /// The place itself, because friends are there. This is one of them.
    Together { key: Key, name: String },
    /// An invite by its id, and who sent it.
    Invite { id: String, from: String },
}

/// Where a [`Destination`] leads by now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Now {
    /// To the same place, as VRX knows it now.
    Same(Destination),
    /// To where the friend went.
    Moved(Destination),
    Nowhere,
}

impl Destination {
    /// To a friend, wherever they go.
    pub fn friend(friend: &Friend, place: &Place) -> Self {
        let (key, name) = (Key::of(friend), friend.name.clone());
        Self {
            place: place.clone(),
            lead: Lead::Friend { key, name },
        }
    }

    /// To where friends are together, as long as one of them is there.
    pub fn together(friend: &Friend, place: &Place) -> Self {
        let (key, name) = (Key::of(friend), friend.name.clone());
        Self {
            place: place.clone(),
            lead: Lead::Together { key, name },
        }
    }

    pub const fn platform(&self) -> Platform {
        self.place.access.platform
    }

    /// The friend who is there or who sent the invite. Empty for a room.
    pub fn who(&self) -> &str {
        match &self.lead {
            Lead::Room { .. } => "",
            Lead::Friend { name, .. } | Lead::Together { name, .. } => name,
            Lead::Invite { from, .. } => from,
        }
    }

    /// What to say when nothing leads there anymore.
    const fn gone(&self) -> Words {
        match self.lead {
            Lead::Room { .. } => NO_ROOM,
            Lead::Friend { .. } | Lead::Together { .. } | Lead::Invite { .. } => NOWHERE,
        }
    }

    pub fn now(&self, store: &Store, ui: &Ui) -> Now {
        match &self.lead {
            Lead::Room { name, .. } => {
                let world = Key::new(self.platform(), &self.place.world_id);
                let room = store.data.room(&world, &self.place.instance_id);
                let is_open = |room: &&vrx_core::Room| {
                    let door = store.data.door(&world, room);
                    room.access.can_be_joined() && matches!(door, Door::Open | Door::Unknown)
                };
                let Some(room) = room.filter(is_open) else {
                    return Now::Nowhere;
                };
                let lead = Lead::Room {
                    name: name.clone(),
                    people: room.people,
                };
                let place = self.place.clone();
                Now::Same(Self { place, lead })
            }
            Lead::Invite { id, .. } => {
                let mut inbox = store.data.inbox.iter();
                let is_it = inbox.any(|item| {
                    let is_invite = matches!(item.what, Request::Invite(_));
                    is_invite && item.platform == self.platform() && item.id == *id
                });
                if is_it {
                    Now::Same(self.clone())
                } else {
                    Now::Nowhere
                }
            }
            Lead::Friend { key, .. } => self.with(key, store),
            Lead::Together { key, .. } => match self.with(key, store) {
                Now::Same(to) => Now::Same(Self::together_with(to)),
                left @ (Now::Moved(_) | Now::Nowhere) => {
                    self.stand_in(store, ui).map_or(left, Now::Same)
                }
            },
        }
    }

    /// Where a friend is now.
    fn with(&self, key: &Key, store: &Store) -> Now {
        let friend = store.data.friend(key);
        let there = friend.and_then(|friend| Some((friend, friend.joinable_place()?)));
        match there {
            Some((friend, place)) if place.is_same_room(&self.place) => {
                Now::Same(Self::friend(friend, place))
            }
            Some((friend, place)) => Now::Moved(Self::friend(friend, place)),
            None => Now::Nowhere,
        }
    }

    fn together_with(to: Self) -> Self {
        let lead = match to.lead {
            Lead::Friend { key, name } => Lead::Together { key, name },
            lead @ (Lead::Room { .. } | Lead::Together { .. } | Lead::Invite { .. }) => lead,
        };
        Self { lead, ..to }
    }

    /// The same place because of another friend who is still there.
    fn stand_in(&self, store: &Store, ui: &Ui) -> Option<Self> {
        let world = Key::new(self.platform(), &self.place.world_id);
        let there = store.data.friends_at(&world, &self.place.instance_id, ui);
        let mut there = there.into_iter();
        let (friend, place) = there.find(|(friend, _)| friend.joinable_place().is_some())?;
        Some(Self::together(friend, place))
    }
}

/// How VRX starts games on this computer. Tests bring their own.
pub trait Computer: Send + Sync {
    /// Which of these games are open, each as many times as it is. `None` when the
    /// computer does not say. It can wait.
    fn open_games(&self, games: &[Game]) -> Option<Vec<Game>>;
    /// Whether a game is open. It can wait.
    fn is_open(&self, game: &Game) -> bool {
        let open = self.open_games(std::slice::from_ref(game));
        open.is_some_and(|open| !open.is_empty())
    }
    /// Gives a link to a game that is open, if `chance` is still there right before
    /// that. It can wait, but after [`ANSWERS_WITHIN`] it has let go of the game. Not
    /// every computer can.
    fn hand_over(&self, game: &Game, link: &str, chance: &Chance) -> Handed;
    /// Whether VRX can give links to open games at all.
    fn reaches_games(&self) -> bool;
    /// Opens a link with whatever the computer opens it with.
    fn open(&self, link: &str, cx: &App);
    /// Whether Steam is there to start a game. `true` when the computer does not say.
    fn has_steam(&self) -> bool;
    /// Whether VRX opens by itself when the user signs in to this computer. `None`
    /// when it cannot.
    fn starts_vrx(&self) -> Option<bool>;
    /// Makes it so, or not. `false` when that did not work.
    fn start_vrx(&self, starts: bool) -> bool;
    /// Lets the user pick a file. `None` when they do not.
    fn pick_file(&self, cx: &App) -> Task<Option<PathBuf>>;
    fn pick_folder(&self, cx: &App) -> Task<Option<PathBuf>>;
    /// Where apps and the user keep things.
    fn folders(&self) -> Option<Folders>;
    /// Lets the user say where a new file goes. This name is there already.
    fn save_as(&self, name: &str, cx: &App) -> Task<Option<PathBuf>>;
    /// Shows an alert, unless the user turned those of VRX off on the computer.
    fn alert(&self, alert: &Alert, cx: &App);
    /// Shows it in the user's headset, too. `false` when it did not get out.
    fn alert_in_vr(&self, alert: &Alert, stays_for: StaysFor) -> bool;
    /// Shows the file VRX writes its problems into. `false` when there is none.
    fn show_log(&self, cx: &App) -> bool;
    /// Which system it runs.
    fn system(&self) -> String;
    /// Whether the user asked it for less motion. It can wait.
    fn reduces_motion(&self) -> bool;
    /// What this VRX came onto the computer in. `None` for the program alone.
    fn came_as(&self) -> Option<Pack>;
    /// The same, and `None` also when a newer one cannot take its place.
    fn pack(&self) -> Option<Pack>;
    /// Does as much of that as it can while VRX runs, as
    /// [`Installed::prepare`](vrx_updates::Installed::prepare) says. It can wait.
    fn prepare(
        &self,
        file: &Path,
        packed: &Packed,
        goes_on: &dyn Fn() -> bool,
    ) -> Result<Option<PathBuf>, Trouble>;
    /// Does the rest, as the last thing that VRX does.
    fn install(&self, file: &Path, packed: &Packed, opens: bool) -> Result<(), Trouble>;
    /// Looks how much of it VRX uses.
    fn meter(&self) -> Meter;
}

/// What became of a link for an open game.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Handed {
    /// The game goes there.
    Took,
    /// The game never got it, or said no.
    Not,
    /// The game got it and did not answer. It may still go there.
    Silent,
}

/// The one chance to do something on another thread. Either that takes it, or
/// whoever waits calls it off, and both know which it was.
#[derive(Clone, Debug, Default)]
pub struct Chance(Arc<AtomicU8>);

impl Chance {
    const OPEN: u8 = 0;
    const TAKEN: u8 = 1;
    const OFF: u8 = 2;

    fn end(&self, as_what: u8) -> bool {
        let (then, now) = (Ordering::AcqRel, Ordering::Acquire);
        let ended = self.0.compare_exchange(Self::OPEN, as_what, then, now);
        ended.map_or_else(|before| before == as_what, |_| true)
    }

    /// Call it right before doing it. `false` when it is not to be done anymore.
    pub fn take(&self) -> bool {
        self.end(Self::TAKEN)
    }

    /// Returns whether it now never happens.
    pub fn call_off(&self) -> bool {
        self.end(Self::OFF)
    }
}

/// Calls it off when nobody waits anymore.
struct Waits(Chance);

impl Drop for Waits {
    fn drop(&mut self) {
        self.0.call_off();
    }
}

#[derive(Default)]
pub struct Play {
    /// What is starting on each platform: a Join, or just the game.
    joining: BTreeMap<Platform, Task<()>>,
    launching: BTreeMap<Platform, Task<()>>,
    /// Where the last Join went, and when a game was last started.
    joined: Option<(Place, Instant)>,
    started: BTreeMap<Platform, Instant>,
    /// Whether this platform's game was open when VRX last looked.
    open: Option<(Platform, bool)>,
    looking: Option<Task<()>>,
    /// Looks whether a game starts, while that ends do not disturb.
    watching: Option<(Quiet, Task<()>)>,
}

/// How often VRX looks whether a game was started.
const GAMES_AGAIN_AFTER: Duration = Duration::from_secs(20);

/// Ends do not disturb when a game starts that was not open when this began.
async fn end_quiet_with_a_game(cx: &mut AsyncApp) {
    // The ones that VRX looked for the last time and that were not open. Any other can have
    // been open for long, such as that of a platform that is on again.
    let mut closed: Vec<Game> = Vec::new();
    loop {
        let (games, look) = cx.update(|cx| {
            let store = Store::of(cx);
            let on = store.settings.platforms.iter();
            let adapters = on.filter_map(|platform| store.accounts.adapter(*platform));
            let games: Vec<Game> = adapters.map(|adapter| adapter.game()).collect();
            let computer = store.computer.clone();
            let look = away(cx, {
                let games = games.clone();
                move || computer.open_games(&games)
            });
            (games, look)
        });
        // An answer that does not come says nothing about what is open.
        if let Some(open) = look.await {
            if open.iter().any(|game| closed.contains(game)) {
                cx.update(|cx| Store::be_quiet(cx, None));
                return;
            }
            closed = games;
            closed.retain(|game| !open.contains(game));
        }
        cx.background_executor().timer(GAMES_AGAIN_AFTER).await;
    }
}

/// What a Join does with the game as it is right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ways {
    /// It starts the game.
    Starts,
    /// The open game goes there.
    Goes,
    /// The same, and if it does not take the link, the user gets an invite.
    GoesOrInvites,
    /// The user gets an invite in the open game.
    Invites,
}

impl Ways {
    fn with(game: &Game, is_open: bool, store: &Store) -> Self {
        let how = store.settings.open_game;
        if how == OpenGame::Ignored || !is_open {
            Self::Starts
        } else if game.pipe.is_none() {
            Self::Goes
        } else if how == OpenGame::GetsInvite || !store.computer.reaches_games() {
            Self::Invites
        } else {
            Self::GoesOrInvites
        }
    }
}

/// What the user expects of a Join before it happens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Promised {
    /// The question said that it does this.
    Does(Ways),
    /// There was no question, but how the game starts is one.
    NotHow,
    /// There was no question, and they want none.
    Nothing,
}

impl Promised {
    fn covers(self, ways: Ways) -> bool {
        match self {
            Self::Does(this) => this == ways,
            Self::NotHow => ways != Ways::Starts,
            Self::Nothing => true,
        }
    }
}

impl Play {
    /// Finds out whether a platform's game is open, for whoever asks about a Join.
    pub fn look(cx: &mut App, platform: Platform) {
        let store = Store::of(cx);
        let adapter = store.accounts.adapter(platform);
        let looks = store.settings.open_game != OpenGame::Ignored;
        let Some(game) = adapter.filter(|_| looks).map(|adapter| adapter.game()) else {
            return;
        };
        let look = cx.spawn(async move |cx| {
            let is_open = is_open(game, cx).await;
            cx.update(|cx| {
                Store::change(cx, |store| store.play.open = Some((platform, is_open)));
            });
        });
        let play = &mut cx.global_mut::<Store>().play;
        (play.open, play.looking) = (None, Some(look));
    }

    /// What a Join on this platform would do. `None` while VRX still looks.
    pub fn ways(store: &Store, platform: Platform) -> Option<Ways> {
        if store.settings.open_game == OpenGame::Ignored {
            return Some(Ways::Starts);
        }
        let (_, is_open) = store.play.open.filter(|(on, _)| *on == platform)?;
        let game = store.accounts.adapter(platform)?.game();
        Some(Ways::with(&game, is_open, store))
    }

    /// Looks for games that start, while do not disturb is on and ends with one.
    pub fn watch_for_games(cx: &mut App) {
        let store = Store::of(cx);
        let settings = &store.settings;
        let quiet = settings.quiet.filter(|_| settings.quiet_ends_with_game);
        let watched = store.play.watching.as_ref().map(|(quiet, _)| *quiet);
        if quiet == watched {
            return;
        }
        // Another length starts over: a game that was open before that is not new.
        let watching = quiet.map(|quiet| {
            let watch = cx.spawn(async |cx| end_quiet_with_a_game(cx).await);
            (quiet, watch)
        });
        cx.global_mut::<Store>().play.watching = watching;
    }

    pub fn is_busy(&self, platform: Platform) -> bool {
        self.joining.contains_key(&platform) || self.launching.contains_key(&platform)
    }

    /// Stops a Join that is under way, because its account is going.
    pub fn forget(&mut self, platform: Platform) {
        self.joining.remove(&platform);
    }

    /// Goes there, if it still leads there. Whoever calls it has asked the user,
    /// if they want that. A game can open or close after that. When a Join does something
    /// other than what was `promised` by now, it does nothing, and the question comes back.
    pub fn join(cx: &mut App, to: &Destination, in_vr: bool, promised: Promised) {
        let platform = to.platform();
        let now = cx.background_executor().now();
        let store = Store::of(cx);
        if !store.settings.allow_joining {
            return say(cx, SWITCHED_OFF, "");
        }
        let Now::Same(to) = to.now(store, cx.global::<Ui>()) else {
            return say(cx, to.gone(), "");
        };
        let is_repeated = store.play.joined.as_ref().is_some_and(|(place, at)| {
            place.is_same_room(&to.place) && now.duration_since(*at) < SAME_AGAIN_AFTER
        });
        if is_repeated || store.play.is_busy(platform) {
            return;
        }
        // Nobody is, while they are signing out.
        let Some((adapter, by)) = store.links.caller(platform, Urgency::Now) else {
            return;
        };
        let game = adapter.game();
        let link = adapter.join_link(&to.place, in_vr);
        let Some(link) = link.filter(|link| may_open(link, game.links)) else {
            return say(cx, to.gone(), "");
        };
        let how = store.settings.open_game;
        let place = to.place.clone();
        let trip = Trip { to, by, game, link };
        let joining = cx.spawn(async move |cx| {
            let is_open = how != OpenGame::Ignored && is_open(game, cx).await;
            let ways = cx.update(|cx| Ways::with(&game, is_open, Store::of(cx)));
            if !promised.covers(ways) {
                return cx.update(|cx| Self::ask_again(cx, trip.to, in_vr, promised, is_open));
            }
            let words = trip.deliver(ways, cx).await;
            cx.update(|cx| {
                cx.global_mut::<Store>().play.joining.remove(&platform);
                if let Some(words) = words {
                    say(cx, words, platform.info().name);
                }
                cx.refresh_windows();
            });
        });
        Store::change(cx, |store| {
            store.play.joined = Some((place, now));
            store.play.joining.insert(platform, joining);
        });
    }

    /// Asks about a Join that did not happen, now that VRX knows better.
    fn ask_again(cx: &mut App, to: Destination, in_vr: bool, promised: Promised, is_open: bool) {
        let platform = to.platform();
        let play = &mut cx.global_mut::<Store>().play;
        play.joining.remove(&platform);
        // It is not the same one again.
        play.joined = None;
        play.open = Some((platform, is_open));
        // The user went on to something else.
        if Store::of(cx).popup.is_none() {
            let explains = false;
            let question = Popup::Join {
                to,
                in_vr,
                explains,
            };
            Store::ask(cx, question);
        }
        if promised != Promised::NotHow {
            let words = if is_open { OPENED } else { CLOSED };
            say(cx, words, platform.info().name);
        }
        cx.refresh_windows();
    }

    /// Starts a game without going anywhere, the way Steam's own button does.
    pub fn launch(cx: &mut App, platform: Platform) {
        let store = Store::of(cx);
        let Some(adapter) = store.accounts.adapter(platform) else {
            return;
        };
        if store.play.is_busy(platform) {
            return;
        }
        let game = adapter.game();
        let launching = cx.spawn(async move |cx| {
            let is_open = is_open(game, cx).await;
            cx.update(|cx| {
                let now = cx.background_executor().now();
                let Store { play, computer, .. } = cx.global_mut::<Store>();
                play.launching.remove(&platform);
                let last = play.started.get(&platform);
                let is_starting = last.is_some_and(|at| now.duration_since(*at) < STARTS_WITHIN);
                let words = if is_open {
                    ALREADY_OPEN
                } else if is_starting {
                    STARTING
                } else if computer.has_steam() {
                    play.started.insert(platform, now);
                    let computer = computer.clone();
                    computer.open(&format!("{STEAM}{}", game.steam_app), cx);
                    STARTING
                } else {
                    NOT_STARTED
                };
                say(cx, words, platform.info().name);
            });
        });
        Store::change(cx, |store| {
            store.play.launching.insert(platform, launching);
        });
    }
}

/// Starts the game with this number, asking VR or desktop as the user set it up
/// there.
const STEAM: &str = "steam://rungameid/";

/// Whether a link is one that starts this game and nothing else. Links end up
/// with the computer, which would open anything.
fn may_open(link: &str, starts_with: &str) -> bool {
    let is_plain = |byte: u8| byte.is_ascii_graphic() && !br#""'`<>\^{|}"#.contains(&byte);
    link.starts_with(starts_with) && link.bytes().all(is_plain)
}

fn say(cx: &mut App, words: Words, name: &str) {
    let words = fill(cx.global::<Ui>().say(words), name);
    Store::say(cx, words);
}

/// `None` when it took too long.
async fn in_time<R: Send + Sync + 'static>(
    cx: &mut AsyncApp,
    within: Duration,
    job: impl FnOnce() -> R + Send + 'static,
) -> Option<R> {
    let (say, hear) = async_channel::bounded(1);
    let late = say.clone();
    let timer = cx.background_executor().timer(within);
    let work = cx.update(|cx| away(cx, job));
    let _late = cx.background_executor().spawn(async move {
        timer.await;
        late.try_send(None).ok();
    });
    let _work = cx.background_executor().spawn(async move {
        say.try_send(Some(work.await)).ok();
    });
    hear.recv().await.ok().flatten()
}

async fn is_open(game: Game, cx: &mut AsyncApp) -> bool {
    let computer = cx.update(|cx| Store::of(cx).computer.clone());
    let is_open = in_time(cx, ANSWERS_WITHIN, move || computer.is_open(&game)).await;
    is_open.unwrap_or(false)
}

/// A Join on its way.
#[derive(Clone)]
struct Trip {
    to: Destination,
    /// Whose Join it is. When they sign out, it stops.
    by: Caller,
    game: Game,
    link: String,
}

impl Trip {
    /// Whether it still makes sense. All of this takes a moment, and by then the
    /// user may be signed out, or the friend somewhere they hide.
    fn goes_on(&self, cx: &App) -> bool {
        let store = Store::of(cx);
        let is_same = || matches!(self.to.now(store, cx.global::<Ui>()), Now::Same(_));
        store.settings.allow_joining && !self.by.stop.is_stopped() && is_same()
    }

    /// Calls `off` as soon as it makes no sense anymore. Keep what it returns while
    /// that is of interest.
    fn watch(&self, cx: &mut App, off: impl Fn() + 'static) -> Subscription {
        let trip = self.clone();
        cx.observe_global::<Store>(move |cx| {
            if !trip.goes_on(cx) {
                off();
            }
        })
    }

    /// Brings the user there, and gives back what to tell them. `None` when nobody
    /// is there to hear it.
    async fn deliver(self, ways: Ways, cx: &mut AsyncApp) -> Option<Words> {
        match ways {
            Ways::Starts => Some(cx.update(|cx| self.open(STARTING, cx))),
            // An open game that has no other way takes the link like a closed one.
            Ways::Goes => Some(cx.update(|cx| self.open(SENT, cx))),
            Ways::GoesOrInvites => match self.hand_over(cx).await {
                Handed::Took => Some(SENT),
                // An invite now could bring them there twice.
                Handed::Silent => Some(NO_ANSWER),
                Handed::Not => self.invite(cx).await,
            },
            Ways::Invites => self.invite(cx).await,
        }
    }

    /// Has the computer open the link, and gives back what to say about it.
    fn open(&self, opened: Words, cx: &App) -> Words {
        if !self.goes_on(cx) {
            return self.to.gone();
        }
        Store::of(cx).computer.open(&self.link, cx);
        opened
    }

    /// Gives the link to the open game, unless it stops making sense before the
    /// game has it.
    async fn hand_over(&self, cx: &mut AsyncApp) -> Handed {
        let chance = Chance::default();
        let _waits = Waits(chance.clone());
        let ready = cx.update(|cx| {
            let chance = chance.clone();
            let watch = self.watch(cx, move || {
                chance.call_off();
            });
            let computer = Store::of(cx).computer.clone();
            self.goes_on(cx).then_some((computer, watch))
        });
        let Some((computer, _watch)) = ready else {
            return Handed::Not;
        };
        let (game, link, taken) = (self.game, self.link.clone(), chance.clone());
        let hands_over = move || computer.hand_over(&game, &link, &taken);
        let handed = in_time(cx, GIVES_UP_AFTER, hands_over).await;
        handed.unwrap_or_else(|| {
            if chance.call_off() {
                Handed::Not
            } else {
                Handed::Silent
            }
        })
    }

    /// Has the platform send an invite. That waits for its turn like everything
    /// else, and stops there if it makes no sense anymore.
    async fn invite(self, cx: &mut AsyncApp) -> Option<Words> {
        let gone = self.to.gone();
        let (say, hear) = async_channel::bounded(1);
        let is_sent = cx.update(|cx| {
            if !self.goes_on(cx) {
                return Some(false);
            }
            let stop = self.by.stop.part();
            let watch = self.watch(cx, {
                let stop = stop.clone();
                move || stop.now()
            });
            let platform = self.to.platform();
            let place = self.to.place;
            let is_sent = act(
                cx,
                platform,
                move |of, by| {
                    let by = Caller { stop, ..by.clone() };
                    of.invite_me(&by, &place)
                },
                move |_, outcome| {
                    drop(watch);
                    say.try_send(outcome).ok();
                },
            );
            is_sent.then_some(true)
        });
        match is_sent {
            Some(true) => {}
            Some(false) => return Some(gone),
            None => return Some(NOT_INVITED),
        }
        Some(match hear.recv().await.ok()? {
            Ok(()) => INVITED,
            Err(Problem::Stopped) => gone,
            Err(Problem::Unsure) => UNSURE,
            Err(_) => NOT_INVITED,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The game gets a link or an invite, never both, however long it takes.
    #[test]
    fn a_chance_is_either_taken_or_called_off() {
        let chance = Chance::default();
        assert!(chance.take());
        assert!(!chance.call_off(), "the game may have it");
        let chance = Chance::default();
        assert!(chance.call_off() && chance.call_off());
        assert!(!chance.take(), "nobody waits for it");
        let chance = Chance::default();
        drop(Waits(chance.clone()));
        assert!(!chance.take());
    }

    #[test]
    fn only_a_plain_link_to_the_game_is_opened() {
        let start = "game://join?";
        assert!(may_open("game://join?id=a:1~b(c)&x=%2B", start));
        for bad in [
            "game://other?id=a",
            "https://example.com/game://join?",
            "game://join?id=a b",
            "game://join?id=\"a",
            "game://join?id=a\n",
            "game://join?id=a|b",
            "game://join?id=ä",
        ] {
            assert!(!may_open(bad, start), "{bad}");
        }
    }
}
