//! What VRX can do on a platform.

use std::time::{Duration, Instant, SystemTime};

use jiff::tz::TimeZone;
use vrx_core::{
    Avatar, FavoriteChange, FavoriteWorld, Friend, Group, InGroup, InboxItem, Mark, MyChanges,
    MyProfile, Place, Profile, Rating, Room, Secret, UserStatus, World,
};

use crate::{
    account::{Problem, Session, Step, Waiting},
    caller::{Caller, Stop},
    elsewhere::Elsewhere,
    gate::Asked,
    limits::{INSTANCE_CACHE, WORLD_CACHE},
};

/// The user's friends, as one read of them says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Roster {
    pub friends: Vec<Friend>,
    /// Whether that is everyone. If not, someone missing may still be a friend.
    pub complete: bool,
    /// The ids of friends whom the platform names, but says nothing else about. They
    /// came online or went while the list was on its way, or their account is gone.
    pub only_named: Vec<String>,
    /// Whether it also says who is online and where. If not, only
    /// [`News::Online`] does.
    pub has_presence: bool,
    /// The status the user has themselves, if the same answer says it.
    pub mine: Option<UserStatus>,
}

/// What a live connection says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum News {
    /// The connection works. What happened before it is not in it.
    Connected,
    /// A friend came online just now. It has all there is to know about them.
    CameOnline(Friend),
    /// A friend went somewhere or left a world, with the same. They may have been
    /// online for long.
    Friend(Friend),
    /// A friend changed something about themselves. Where they are is not in it.
    Changed(Friend),
    Offline(String),
    Added(Friend),
    Removed(String),
    /// Everyone who is online by their id, and where, as far as they show it.
    /// Everybody else is offline.
    Online(Vec<(String, Option<Place>)>),
    /// Somebody is online, and where, as far as they show it. The rest about them
    /// is not in it.
    Here(String, Option<Place>),
    /// The list of friends is another one now, but the platform did not say how.
    OtherFriends,
    Inbox(InboxItem),
    /// Something in the inbox was answered or taken back.
    InboxGone(String),
    InboxEmpty,
    /// The user has this status themselves now.
    Mine(UserStatus),
}

/// What a platform needs to be told to look up where somebody is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LooksUp {
    Worlds,
    Instances,
}

impl LooksUp {
    /// Two places with the same key get the same answer.
    pub fn key(self, place: &Place) -> &str {
        match self {
            Self::Worlds => &place.world_id,
            Self::Instances => &place.instance_id,
        }
    }

    pub const fn stays_fresh(self) -> Duration {
        match self {
            Self::Worlds => WORLD_CACHE,
            Self::Instances => INSTANCE_CACHE,
        }
    }
}

/// What a platform says about a place.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Known {
    pub world_id: String,
    pub world: String,
    /// The address of the world's picture.
    pub picture: Option<String>,
    /// How many people are in the instance, when that is what was asked about.
    pub people: Option<u32>,
    /// Who they are, when the platform says it.
    pub here: Vec<Here>,
}

/// Somebody who is in an instance.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Here {
    pub id: String,
    pub name: String,
}

/// The lists of worlds a platform makes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum WorldList {
    Popular,
    New,
    Updated,
}

/// What a search found.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Found {
    /// Friends and others alike. A search does not say who is online.
    pub people: Vec<Friend>,
    pub worlds: Vec<World>,
}

/// The first ones of a list that can be longer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Few<T> {
    pub first: Vec<T>,
    pub is_all: bool,
}

/// The game itself, on this computer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Game {
    /// Its number on Steam.
    pub steam_app: u32,
    /// What its process is called.
    pub process: &'static str,
    /// Every link it opens begins with this.
    pub links: &'static str,
    /// Where a running game takes links on Windows, when it has such a place.
    pub pipe: Option<&'static str>,
}

/// What a game writes down about where the user is, in a file on this computer.
#[derive(Clone, Copy, Debug)]
pub struct GameLog {
    /// Where its files can be, from the user's own folder. The first one that is there
    /// counts.
    pub folders: &'static [&'static str],
    /// Whether a file there with this name is one of them. The newest name is last in
    /// the alphabet.
    pub is_file: fn(&str) -> bool,
    /// What a line says that was written on a clock in this zone. `None` when it does
    /// not even say when that was.
    pub read: fn(&str, &TimeZone) -> Option<LogLine>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LogLine {
    pub at: SystemTime,
    /// When the clocks were set back that night, the same time came once more. Which of
    /// the two it was, only the lines before it say.
    pub or_later: Option<SystemTime>,
    /// `None` when that is nothing VRX wants to know.
    pub what: Option<Logged>,
}

/// What a line in a [`GameLog`] says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Logged {
    /// Who signed in to the game, by their id.
    User(String),
    /// The name of the world that the next room is in.
    World(String),
    /// The user went to this room.
    Entered(String),
    /// Somebody came into the room, or was there already. The user is one of them.
    Came {
        id: String,
        name: String,
    },
    Went(String),
    /// The user left the room.
    Left,
    /// The user closed the game.
    Closed,
}

/// Another app that keeps a history of the platform on this computer.
#[derive(Clone, Copy, Debug)]
pub struct OtherApp {
    pub name: &'static str,
    /// Its file, from where this computer keeps what apps save.
    pub file: &'static str,
    /// Names a room as VRX does. `None` when it is none.
    pub room: fn(&str) -> Option<String>,
}

/// What VRX can do on a platform: all of the traits below. Each platform has a
/// file for each of them.
///
/// Everything that takes a [`Caller`] or a password waits for the platform, so
/// call it away from the window. Nothing is ever sent twice.
///
/// [`Problem::Ended`] means that the sign-in does not work anymore. Whoever gets
/// it asks [`SignIn::check`] once, which has the last word.
pub trait Adapter:
    SignIn + Friends + People + Notes + Worlds + Favorites + Belongings + Me + Play + Counts
{
}

impl<T: SignIn + Friends + People + Notes + Worlds + Favorites + Belongings + Me + Play + Counts>
    Adapter for T
{
}

pub trait Counts: Send + Sync {
    /// How many requests went to the platform within the last hour, whatever for. Pictures
    /// count only when the platform hands them out at its own address.
    fn asked(&self) -> Asked;

    /// What time it was by the platform's clock at its last answer, and when that came. The
    /// clock of the computer can be wrong.
    fn time(&self) -> Option<(Instant, SystemTime)>;
}

/// Whatever still waits in line when `stop` says that nobody needs it anymore does not go out,
/// and is [`Problem::Stopped`]. What is out already goes on to its end: the answer can have a
/// new key.
pub trait SignIn: Send + Sync {
    /// `name` is what the platform's own sign-in asks for: a name or an email.
    fn sign_in(&self, name: &str, password: &Secret, stop: &Stop) -> Result<Step, Problem>;

    /// Hands in the code a sign-in waits for. A code works once, so keep the key
    /// it gives, whatever happens next. [`SignIn::check`] says whose it is.
    fn enter_code(&self, waiting: &Waiting, code: &str, stop: &Stop) -> Result<Secret, Problem>;

    /// Asks whether a sign-in still works, and who that is. [`Problem::Ended`] is
    /// the only answer that means it does not.
    fn check(&self, saved: &Session, stop: &Stop) -> Result<Step, Problem>;

    /// Another program on this computer that keeps a sign-in, too. It is only read when
    /// the user presses for it.
    fn elsewhere(&self) -> Option<Elsewhere>;

    /// Signs in with what was found there. Only after the user pressed for it.
    /// [`Problem::Ended`] means that it does not work anymore.
    fn sign_in_with(&self, found: &Session, stop: &Stop) -> Result<Step, Problem>;
}

pub trait Friends: Send + Sync {
    /// Reads the list of friends. When something goes wrong halfway, it is what
    /// was read so far.
    fn friends(&self, by: &Caller) -> Result<Roster, Problem>;

    /// Opens the live connection and passes on what it says, until it ends or is
    /// stopped. It returns why. Connecting again is up to the caller.
    fn listen(&self, by: &Caller, hear: &mut dyn FnMut(News)) -> Problem;

    /// Whether a new connection may say again what waits in the inbox already.
    fn repeats_inbox(&self) -> bool;

    fn profile(&self, by: &Caller, person_id: &str) -> Result<Profile, Problem>;

    /// Accepts or declines a friend request. Only after the user pressed for it.
    fn answer(&self, by: &Caller, request: &InboxItem, accept: bool) -> Result<(), Problem>;
}

/// Everything that changes something here happens only after the user pressed for it,
/// about one person, and never about the user themselves.
pub trait People: Send + Sync {
    /// Asks somebody to be a friend.
    fn befriend(&self, by: &Caller, person_id: &str) -> Result<(), Problem>;

    fn unfriend(&self, by: &Caller, person_id: &str) -> Result<(), Problem>;

    /// Blocks somebody, or stops that.
    fn block(&self, by: &Caller, person_id: &str, block: bool) -> Result<(), Problem>;

    /// The ids of everybody the user blocks. A platform where each profile says it
    /// has no such list.
    fn blocked(&self, by: &Caller) -> Result<Few<String>, Problem>;

    /// The public worlds somebody made.
    fn worlds_of(&self, by: &Caller, person_id: &str) -> Result<Few<World>, Problem>;

    /// The groups somebody shows. The user owns none of them here.
    fn groups_of(&self, by: &Caller, person_id: &str) -> Result<Few<Group>, Problem>;
}

/// The note that the user's account keeps about somebody. A profile says it.
pub trait Notes: Send + Sync {
    /// The most letters one can have, as [`MyProfile::length`] counts them. `None` when
    /// the platform sets no limit that VRX knows of.
    fn longest_note(&self) -> Option<usize>;

    /// A note without anything that the platform changes by itself. Two notes are the
    /// same when this is the same.
    fn noted(&self, note: &str) -> String;

    /// Puts a note in the place of the one that is there. An empty one takes it away.
    /// Only after the user wrote it.
    fn write_note(&self, by: &Caller, person_id: &str, note: &str) -> Result<(), Problem>;
}

/// The favorites the user has in the game.
pub trait Favorites: Send + Sync {
    fn favorites(&self, by: &Caller) -> Result<vrx_core::Favorites, Problem>;

    /// The worlds that are in these groups of worlds, in the platform's own order. There
    /// can be more. `groups` are the ids.
    fn favorite_worlds(
        &self,
        by: &Caller,
        groups: &[String],
    ) -> Result<Vec<FavoriteWorld>, Problem>;

    /// Whether a change begins with looking at the friend or the world itself, because
    /// the platform takes all the groups of something at once.
    fn reads_before_change(&self) -> bool;

    /// Puts something into a group, or takes it out. Only after the user pressed for
    /// it.
    fn change_favorite(&self, by: &Caller, change: &FavoriteChange) -> Result<Regrouped, Problem>;
}

/// What became of a change to the favorites.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Regrouped {
    /// It is in these groups now.
    To(Vec<InGroup>),
    /// The platform did not say which groups it is in, so nothing was changed.
    Unread(Problem),
}

pub trait Worlds: Send + Sync {
    fn looks_up(&self) -> LooksUp;

    /// Which world a place is in.
    fn look_up(&self, by: &Caller, place: &Place) -> Result<Known, Problem>;

    /// The first few public worlds of a list. Their rooms are not in it.
    fn worlds(&self, by: &Caller, list: WorldList) -> Result<Vec<World>, Problem>;

    /// A world with the public instances it has now. What only
    /// [`Worlds::room`] says is missing in those.
    fn world(&self, by: &Caller, world_id: &str) -> Result<World, Problem>;

    fn room(&self, by: &Caller, world_id: &str, room_id: &str) -> Result<Room, Problem>;

    /// The id of the group a room belongs to, where only [`Worlds::host`] says which one
    /// that is.
    fn host_id(&self, room_id: &str) -> Option<String>;

    /// The group that has this id.
    fn host(&self, by: &Caller, host_id: &str) -> Result<Mark, Problem>;

    /// `words` has at least two letters, or one that is a word.
    fn search(&self, by: &Caller, words: &str) -> Result<Found, Problem>;

    /// How many people are playing.
    fn players(&self, by: &Caller) -> Result<u32, Problem>;

    /// Makes a world the one that the game starts in. Only after the user pressed for
    /// it.
    fn set_home(&self, by: &Caller, world_id: &str) -> Result<(), Problem>;

    /// What the user thinks of a world, where that is possible.
    fn rating(&self, by: &Caller, world_id: &str) -> Result<Option<Rating>, Problem>;

    /// Rates a world, or takes that back, and gives back the rating it has now. Only
    /// after the user pressed for it.
    fn rate(
        &self,
        by: &Caller,
        world_id: &str,
        rating: Option<Rating>,
    ) -> Result<Option<Rating>, Problem>;
}

pub trait Belongings: Send + Sync {
    /// The groups the user is in.
    fn groups(&self, by: &Caller) -> Result<Few<Group>, Problem>;

    /// The avatars the user uploaded.
    fn avatars(&self, by: &Caller) -> Result<Few<Avatar>, Problem>;

    /// The one the user has on.
    fn worn(&self, by: &Caller) -> Result<Option<Avatar>, Problem>;

    /// Whether [`Belongings::avatar`] says more about one than the list it is on.
    fn has_more_about_avatars(&self) -> bool;

    /// All there is to know about one of [`Belongings::avatars`].
    fn avatar(&self, by: &Caller, avatar_id: &str) -> Result<Avatar, Problem>;

    /// Puts an avatar on. Only after the user pressed for it.
    fn wear(&self, by: &Caller, avatar_id: &str) -> Result<(), Problem>;

    /// The bytes of a picture. `address` is one this platform sent. One that
    /// leads anywhere but to its own hosts is [`Problem::Refused`].
    fn picture(&self, by: &Caller, address: &str) -> Result<Vec<u8>, Problem>;
}

/// How far a change of the user's own profile got. What is in neither of the two did not
/// happen: the platform said no to it, or it never went out.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Saved {
    pub done: MyChanges,
    /// It went out, and the platform did not say whether it did this.
    pub unsure: MyChanges,
    /// Why not all of it is done.
    pub problem: Option<Problem>,
}

impl Saved {
    /// Nothing of it happened.
    pub fn not(problem: Problem) -> Self {
        Self {
            problem: Some(problem),
            ..Self::default()
        }
    }

    /// Sends the parts of a change one after the other, until one does not work. `send`
    /// also gets how many there were before.
    pub(crate) fn part_by_part(
        parts: impl IntoIterator<Item = MyChanges>,
        mut send: impl FnMut(&MyChanges, usize) -> Result<(), Problem>,
    ) -> Self {
        let mut saved = Self::default();
        let parts = parts.into_iter().filter(|part| !part.is_empty());
        for (before, part) in parts.enumerate() {
            if let Err(problem) = send(&part, before) {
                saved.problem = Some(problem);
                if problem == Problem::Unsure {
                    saved.unsure = part;
                }
                break;
            }
            saved.done = saved.done.and(part);
        }
        saved
    }
}

/// What the user says about themselves.
pub trait Me: Send + Sync {
    fn me(&self, by: &Caller) -> Result<MyProfile, Problem>;

    /// Changes that, and nothing else. Only after the user pressed for it.
    fn change_me(&self, by: &Caller, changes: &MyChanges) -> Saved;
}

/// What a link for somebody else leads to, by the ids the platform gave.
#[derive(Clone, Copy, Debug)]
pub enum LinkTo<'a> {
    Person(&'a str),
    World(&'a str),
    Room { world: &'a str, room: &'a str },
}

pub trait Play: Send + Sync {
    fn game(&self) -> Game;

    /// Where the game says which rooms the user is in. `None` when it does not.
    fn log(&self) -> Option<GameLog>;

    /// Whose history of the platform the user can bring along.
    fn other_app(&self) -> Option<OtherApp>;

    /// A link the user can give to somebody else, when VRX is sure that these are
    /// ids. VRX itself never opens it.
    fn link_to(&self, what: LinkTo<'_>) -> Option<String>;

    /// The link that opens the game in this instance, when VRX is sure that it is
    /// one. A game that decides itself ignores `in_vr`.
    fn join_link(&self, place: &Place, in_vr: bool) -> Option<String>;

    /// Asks the platform to invite the user themselves, which a running game then
    /// shows. Only after the user pressed Join.
    fn invite_me(&self, by: &Caller, place: &Place) -> Result<(), Problem>;
}
