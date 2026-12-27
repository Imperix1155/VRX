//! The user's choices, and the file they are kept in.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime},
};

use serde::{
    Deserialize, Deserializer, Serialize,
    de::{DeserializeOwned, Error},
};
use serde_json::Value;
use vrx_core::{ActivePlatforms, Platform};
use vrx_platforms::limits::WORLDS_LISTED;
use vrx_ui::{
    Mode, Ui,
    labels::{AccessWords, Language},
    tokens::{
        FROST_DEFAULT, FROST_LEAST, FROST_MOST, Fade, Glow, Share, WINDOW_HEIGHT, WINDOW_WIDTH,
    },
};
use vrx_updates::Channel;

use crate::{
    account_notes::Agreed,
    alerts::{AlertKind, WhoAlerts},
    backups::Every,
    data::{Key, Named},
    events::Kind,
    files,
    headset::StaysFor,
    history::KeepFor,
    linked::{Account, Kept, Linked},
    logbook,
    pages::Section,
    play::OpenGame,
    report,
    start::{IDENTITY, IS_RELEASED},
    store::PageId,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Theme {
    /// Whatever the computer uses.
    System,
    Dark,
    Light,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Motion {
    System,
    Full,
    Reduced,
}

/// What the Dashboard can show. `ALL` has the order it starts out in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum DashboardSection {
    /// How many friends are around. Always there.
    Numbers,
    Launch,
    Wearing,
    Invites,
    Popular,
    Hot,
}

/// Where a section is on the Dashboard: how much of a row it takes, after the ones
/// before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Block {
    pub section: DashboardSection,
    pub share: Share,
    /// It takes the room that is left in its row, too.
    #[serde(default = "yes")]
    pub fills: bool,
}

const fn yes() -> bool {
    true
}

impl Block {
    /// How VRX starts out: everything under each other.
    fn all() -> Vec<Self> {
        let full = |section| Self {
            section,
            share: Share::Full,
            fills: true,
        };
        DashboardSection::ALL.map(full).into()
    }
}

/// Moves one of the things that show to the place of another. What does not show
/// keeps its place.
pub fn moved<T: Clone + PartialEq>(all: &mut Vec<T>, shown: &[T], from: usize, to: usize) {
    let (Some(one), Some(other)) = (shown.get(from), shown.get(to)) else {
        return;
    };
    if one == other {
        return;
    }
    all.retain(|it| it != one);
    if let Some(at) = all.iter().position(|it| it == other) {
        all.insert(at + usize::from(from < to), one.clone());
    }
}

impl Settings {
    /// Moves a section of the Dashboard to the place of another one that shows.
    pub fn move_section(&mut self, shown: &[DashboardSection], from: usize, to: usize) {
        let mut order: Vec<_> = self.dashboard.iter().map(|block| block.section).collect();
        moved(&mut order, shown, from, to);
        let place = |block: &Block| order.iter().position(|it| *it == block.section);
        self.dashboard.sort_by_key(place);
    }
}

/// Everything in `all` once, in the order that was `saved`. What is new goes last.
fn in_order<T: Clone, Name: PartialEq>(saved: &[T], all: &[T], name: fn(&T) -> Name) -> Vec<T> {
    let mut order: Vec<T> = Vec::new();
    for one in saved.iter().chain(all) {
        let is_known = all.iter().any(|it| name(it) == name(one));
        if is_known && !order.iter().any(|it| name(it) == name(one)) {
            order.push(one.clone());
        }
    }
    order
}

impl DashboardSection {
    pub const ALL: [Self; 6] = [
        Self::Numbers,
        Self::Launch,
        Self::Wearing,
        Self::Invites,
        Self::Hot,
        Self::Popular,
    ];

    pub const fn can_be_hidden(self) -> bool {
        !matches!(self, Self::Numbers)
    }

    /// Whether it can have short cards in the place of pictures.
    pub const fn can_be_compact(self) -> bool {
        matches!(self, Self::Popular | Self::Hot)
    }
}

/// What VRX does when the user signs in to their computer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum WithComputer {
    Nothing,
    Opens,
    /// It only goes beside the clock.
    OpensInTray,
}

/// Whether a Join starts the game in VR, or in a window on the screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum JoinIn {
    /// The user says it at every Join.
    Ask,
    Vr,
    Desktop,
}

/// What to press on a friend's row for their details.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum FriendOpens {
    Card,
    Avatar,
}

/// The order of friends inside a section.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum FriendOrder {
    Name,
    Recent,
    World,
    Joinable,
}

/// What the user keeps about friends and worlds on one of their accounts. Another
/// account on this computer sees none of it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Personal {
    /// With what their cards show before a platform is asked.
    pub favorite_worlds: BTreeMap<Key, Named>,
    /// Friends with a star, and the ones who alert when only picked friends do.
    pub starred: BTreeSet<Key>,
    pub alerts: BTreeSet<Key>,
    /// What a friend does not alert about, though others do.
    #[serde(deserialize_with = "known_kinds")]
    pub alerts_off: BTreeMap<Key, BTreeSet<AlertKind>>,
    /// Friends who alert during do not disturb, too.
    pub gets_through: BTreeSet<Key>,
    pub notes: BTreeMap<Key, String>,
}

/// Leaves out what only a newer VRX knows. One such word would take all the others along.
fn known<'de, D, All>(saved: D) -> Result<All, D::Error>
where
    D: Deserializer<'de>,
    All: IntoIterator<Item: DeserializeOwned> + FromIterator<All::Item>,
{
    let saved = Vec::<Value>::deserialize(saved)?.into_iter();
    let known = saved.filter_map(|one| serde_json::from_value(one).ok());
    Ok(known.collect())
}

/// The same for each friend. Here it would take the notes and the stars along, too.
fn known_kinds<'de, D: Deserializer<'de>>(
    saved: D,
) -> Result<BTreeMap<Key, BTreeSet<AlertKind>>, D::Error> {
    let saved = BTreeMap::<Key, Value>::deserialize(saved)?.into_iter();
    let known = saved.map(|(friend, off)| Ok((friend, known(off).map_err(D::Error::custom)?)));
    known.collect()
}

impl Personal {
    /// Everyone and everything that something is kept about.
    fn everyone(&self) -> impl Iterator<Item = &Key> {
        let friends = [&self.starred, &self.alerts, &self.gets_through];
        let friends = friends.into_iter().flatten();
        let friends = friends.chain(self.alerts_off.keys());
        friends
            .chain(self.notes.keys())
            .chain(self.favorite_worlds.keys())
    }
}

/// The part of the settings that is about friends, and not about how VRX looks. It
/// goes into every backup, and what is kept about somebody is the same for all of their
/// accounts.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AboutFriends {
    personal: BTreeMap<Key, Personal>,
    linked: Vec<Linked>,
}

impl AboutFriends {
    /// The most it can say, in bytes. Ten thousand long notes are less. VRX has all of
    /// it in memory, and writes it whenever something changes. One note has no limit of
    /// its own here: becoming one person puts notes together, however long they are.
    pub const LARGEST: usize = 32 * 1024 * 1024;
    /// The most people with several accounts, and the most accounts of one.
    const LINKED_MOST: usize = 10_000;
    const ACCOUNTS_MOST: usize = 64;

    /// With `other` in the place of whatever is not known.
    #[must_use]
    pub fn known_or(self, known: Known, other: Self) -> Self {
        Self {
            personal: if known.personal {
                self.personal
            } else {
                other.personal
            },
            linked: if known.linked {
                self.linked
            } else {
                other.linked
            },
        }
    }

    /// What a backup says. `None` when that makes no sense, or is more than VRX could
    /// go on with. This can take a moment.
    pub fn read(written: &str) -> Option<Self> {
        if written.len() > Self::LARGEST {
            return None;
        }
        let mut this: Self = serde_json::from_str(written).ok()?;
        if !this.is_short() || !this.fits_together() {
            return None;
        }
        this.share();
        // That is longer now.
        (this.is_short() && this.written().len() <= Self::LARGEST).then_some(this)
    }

    /// Whether there are not too many linked accounts, and the notes are not too long
    /// once each account of a person has the notes of the others.
    fn is_short(&self) -> bool {
        let note = |one: &Account| {
            let mine = self.personal.get(&one.mine);
            mine.and_then(|mine| mine.notes.get(&one.friend))
                .map_or("", String::as_str)
        };
        let shared = self.linked.iter().map(|linked| {
            let notes: BTreeSet<&str> = linked.accounts.iter().map(note).collect();
            let note: usize = notes.into_iter().map(str::len).sum();
            note * linked.accounts.len()
        });
        let mut linked = self.linked.iter();
        self.linked.len() <= Self::LINKED_MOST
            && linked.all(|linked| linked.accounts.len() <= Self::ACCOUNTS_MOST)
            && shared.sum::<usize>() <= Self::LARGEST
    }

    /// Gives all accounts of a person what is kept about any of them.
    fn share(&mut self) {
        for linked in &self.linked {
            let mine = |one: &Account| self.personal.get(&one.mine);
            let kept = linked.accounts.iter();
            let kept = kept.filter_map(|one| Some(mine(one)?.kept(&one.friend)));
            let kept = kept.reduce(Kept::with).unwrap_or_default();
            if kept == Kept::default() {
                continue;
            }
            for one in &linked.accounts {
                let mine = self.personal.entry(one.mine.clone()).or_default();
                mine.keep(&one.friend, kept.clone());
            }
        }
    }

    /// Whether everyone is a friend on the platform of the account they are kept for,
    /// and nobody is two people, or somebody twice for the same account. A platform this
    /// VRX does not know counts like others.
    fn fits_together(&self) -> bool {
        let is_beside = |mine: &Key, friend: &Key| {
            let platform = mine.platform();
            platform.is_some() && platform == friend.platform()
        };
        let mut seen = BTreeSet::new();
        let mut accounts = self.linked.iter().flat_map(|linked| &linked.accounts);
        let is_one_each = |linked: &Linked| {
            let mine: BTreeSet<_> = linked.accounts.iter().map(|one| &one.mine).collect();
            mine.len() > 1 && mine.len() == linked.accounts.len()
        };
        self.personal
            .iter()
            .all(|(mine, kept)| kept.everyone().all(|friend| is_beside(mine, friend)))
            && self.linked.iter().all(is_one_each)
            && accounts.all(|one| {
                is_beside(&one.mine, &one.friend) && seen.insert((&one.mine, &one.friend))
            })
    }

    pub fn written(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
}

/// The history was damaged, and a new one began. That stays here until a backup brings the
/// history back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BeganAnew {
    /// What the damaged file is called now.
    pub file: String,
    /// The user closed the notice about it.
    pub is_seen: bool,
}

/// Do not disturb is on, until this time or until it is turned off.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Quiet {
    pub until: Option<SystemTime>,
    /// How long the user picked.
    pub hours: Option<u64>,
}

impl Quiet {
    /// From now on for this many hours, or until it is turned off.
    pub fn lasting(hours: Option<u64>) -> Self {
        let length = hours.map(|hours| Duration::from_secs(hours * 60 * 60));
        let until = length.map(|length| SystemTime::now() + length);
        Self { until, hours }
    }

    pub fn is_over(self) -> bool {
        self.until.is_some_and(|until| until <= SystemTime::now())
    }
}

/// Where the window was.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WindowPlace {
    /// The system's own name for the screen.
    pub screen: String,
    /// Its corner, from the corner of that screen.
    pub left: f32,
    pub top: f32,
    pub fills_screen: bool,
}

/// The file holds these names, so renaming one forgets that choice.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    pub theme: Theme,
    pub glow: Glow,
    /// How much the user's own background picture fades.
    pub fade: Fade,
    pub frost: u8,
    pub motion: Motion,
    pub language: Language,
    pub access_words: AccessWords,
    /// The platforms that are on. None when VRX could not read which ones were: it signs
    /// in nowhere until the user turns one on.
    pub platforms: Vec<Platform>,
    /// The one platform that the pages show things from. `None` is all of them.
    pub only: Option<Platform>,
    pub friend_order: FriendOrder,
    /// What the Activity page shows.
    pub activity: Kind,
    /// Sections of the friends list that are folded away, and groups of favorites in it.
    pub folded: BTreeSet<String>,
    /// Favorites who are offline are unfolded there.
    pub offline_favorites: bool,
    /// How many friends make an instance hot.
    pub hot_least: u32,
    /// Off, no Join does anything.
    pub allow_joining: bool,
    pub ask_before_joining: bool,
    pub open_game: OpenGame,
    /// For platforms where a Join says it.
    pub join_in: JoinIn,
    /// The list of friends is read once an hour. Off, only the user's own press reads it
    /// again, and a new connection.
    pub reads_friends: bool,
    /// What opens a friend's details.
    pub friend_opens: FriendOpens,
    /// The star has the favorites in the games, too.
    pub game_favorites: bool,
    /// Notes go to the user's accounts, too.
    pub account_notes: bool,
    pub keep_for: KeepFor,
    /// How many worlds each list on Explore shows.
    pub worlds_most: u32,
    /// Says how many people are playing, under the number of friends.
    pub show_players: bool,
    /// The sidebar's pages in the user's order. Settings is always the last one.
    #[serde(deserialize_with = "known")]
    pub pages: Vec<PageId>,
    #[serde(deserialize_with = "known")]
    pub dashboard: Vec<Block>,
    /// Sections with short cards in the place of pictures.
    #[serde(deserialize_with = "known")]
    pub compact: BTreeSet<DashboardSection>,
    /// Pages the sidebar leaves out, and sections the Dashboard does.
    #[serde(deserialize_with = "known")]
    pub hidden_pages: BTreeSet<PageId>,
    #[serde(deserialize_with = "known")]
    pub hidden_sections: BTreeSet<DashboardSection>,
    /// The other mouse button offers to arrange them.
    pub quick_reorder: bool,
    /// The sidebar has a button for do not disturb.
    pub quiet_button: bool,
    /// The Dashboard leaves out sections with nothing in them.
    pub hides_empty: bool,
    /// What VRX alerts about, and which friends do.
    #[serde(deserialize_with = "known")]
    pub alerts: BTreeSet<AlertKind>,
    pub who_alerts: WhoAlerts,
    /// The user's headset shows them, too, and each one this long.
    pub alerts_in_vr: bool,
    pub in_vr_for: StaysFor,
    pub quiet: Option<Quiet>,
    /// Do not disturb goes off when a game starts.
    pub quiet_ends_with_game: bool,
    /// Alerts are also muted while the user's own status says so.
    pub quiet_with_status: bool,
    /// By account, as in [`Owner::key`](crate::history::Owner::key).
    pub personal: BTreeMap<Key, Personal>,
    /// Friends who are the same person on several platforms.
    pub linked: Vec<Linked>,
    /// By account and friend, what the note in VRX and the one on the account said when
    /// they were the same the last time. No backup has it: it is about the account.
    pub agreed_notes: BTreeMap<Key, BTreeMap<Key, Agreed>>,
    pub with_computer: WithComputer,
    /// A newer VRX comes and takes this one's place by itself.
    pub updates_itself: bool,
    /// How early the user wants a newer one. It begins with the one that this VRX came
    /// from, or whoever came along with an early one would get no other.
    pub channel: Channel,
    /// VRX makes backups by itself.
    pub backs_up: bool,
    pub backup_every: Every,
    pub backups_kept: u32,
    /// Where they go. `None` is VRX's own folder.
    pub backup_folder: Option<PathBuf>,
    /// Tells its backups from those of another VRX in the same folder. 0 is none yet.
    pub backup_mark: u32,
    /// The history that VRX goes on with is not the one from before.
    pub history_began_anew: Option<BeganAnew>,
    /// The user went through the first-time setup, or did not want to.
    pub is_set_up: bool,
    /// The restore that these settings are from, or newer than. 0 is none yet.
    pub restored: u64,
    /// The window's width and height.
    pub window: (f32, f32),
    pub window_at: Option<WindowPlace>,
}

impl Settings {
    /// Whether the sidebar has this page.
    pub fn shows(&self, page: PageId) -> bool {
        !self.hidden_pages.contains(&page)
    }

    /// The pages in the sidebar that can be moved.
    pub fn shown_pages(&self) -> Vec<PageId> {
        let shown = self.pages.iter().filter(|page| self.shows(**page));
        shown.copied().collect()
    }

    /// Puts the sidebar and the Dashboard back in the order they came in.
    pub fn reset_order(&mut self) {
        let new = Self::default();
        (self.pages, self.dashboard) = (new.pages, new.dashboard);
        self.compact = new.compact;
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::System,
            glow: Glow::Standard,
            fade: Fade::Medium,
            frost: FROST_DEFAULT,
            motion: Motion::System,
            language: Language::English,
            access_words: AccessWords::Of(Platform::ALL[0]),
            platforms: Platform::ALL.to_vec(),
            only: None,
            friend_order: FriendOrder::Name,
            activity: Kind::All,
            folded: BTreeSet::from([Section::Offline.key()]),
            offline_favorites: false,
            hot_least: HOT_USUAL,
            allow_joining: true,
            ask_before_joining: true,
            open_game: OpenGame::Goes,
            join_in: JoinIn::Ask,
            reads_friends: true,
            friend_opens: FriendOpens::Card,
            game_favorites: true,
            account_notes: true,
            keep_for: KeepFor::Quarter,
            worlds_most: 6,
            show_players: true,
            pages: PageId::MOVABLE.into(),
            dashboard: Block::all(),
            compact: BTreeSet::from([DashboardSection::Popular]),
            hidden_pages: BTreeSet::new(),
            hidden_sections: BTreeSet::new(),
            quick_reorder: true,
            quiet_button: true,
            hides_empty: true,
            alerts: BTreeSet::new(),
            who_alerts: WhoAlerts::Everyone,
            alerts_in_vr: false,
            in_vr_for: StaysFor::Medium,
            quiet: None,
            quiet_ends_with_game: false,
            quiet_with_status: false,
            personal: BTreeMap::new(),
            linked: Vec::new(),
            agreed_notes: BTreeMap::new(),
            with_computer: WithComputer::Nothing,
            updates_itself: false,
            channel: report::VERSION
                .parse()
                .map_or(Channel::Stable, |running| Channel::of(&running)),
            backs_up: false,
            backup_every: Every::Day,
            backups_kept: 5,
            backup_folder: None,
            backup_mark: 0,
            history_began_anew: None,
            is_set_up: false,
            restored: 0,
            window: (WINDOW_WIDTH, WINDOW_HEIGHT),
            window_at: None,
        }
    }
}

/// The fewest and most friends that can be asked of a hot instance.
pub const HOT_FEWEST: u32 = 1;
pub const HOT_MOST: u32 = 10;
/// How many it takes until the user picks another number.
pub const HOT_USUAL: u32 = 2;
/// The fewest and most backups that VRX keeps by itself.
pub const BACKUPS_FEWEST: u32 = 1;
pub const BACKUPS_MOST: u32 = 20;
/// The fewest and most worlds a list on Explore can show.
pub const WORLDS_FEWEST: u32 = 2;
pub const WORLDS_MOST: u32 = WORLDS_LISTED as u32;

impl Settings {
    /// Reads a settings file. A choice that no longer makes sense goes back to
    /// how VRX starts out, and leaves the others alone.
    pub fn read(saved: &str) -> Self {
        Self::read_well(saved).0
    }

    /// For when VRX could not read what the user chose. They may have turned a platform
    /// off, so none is on. No note goes anywhere either, and nothing that is saved gets too
    /// old.
    pub fn lost() -> Self {
        Self {
            platforms: Vec::new(),
            account_notes: false,
            keep_for: KeepFor::Forever,
            ..Self::default()
        }
    }

    /// The same, and what it says about friends.
    fn read_well(saved: &str) -> (Self, Known) {
        let Ok(Value::Object(saved)) = serde_json::from_str(saved) else {
            return (Self::lost(), Known::default());
        };
        // Whoever has settings from before there was a setup needs none.
        let mut settings = Self {
            is_set_up: true,
            ..Self::default()
        };
        let mut said = BTreeSet::new();
        let has_notes_choice = saved.contains_key("account_notes");
        for (name, value) in saved {
            let Ok(mut tried) = serde_json::to_value(&settings) else {
                break;
            };
            tried[&name] = value;
            if let Ok(tried) = serde_json::from_value(tried) {
                settings = tried;
                said.insert(name);
            }
        }
        settings.frost = settings.frost.clamp(FROST_LEAST, FROST_MOST);
        settings.hot_least = settings.hot_least.clamp(HOT_FEWEST, HOT_MOST);
        settings.pages = in_order(&settings.pages, &PageId::MOVABLE, |page| *page);
        settings.dashboard = in_order(&settings.dashboard, &Block::all(), |it| it.section);
        settings.worlds_most = settings.worlds_most.clamp(WORLDS_FEWEST, WORLDS_MOST);
        settings.backups_kept = settings.backups_kept.clamp(BACKUPS_FEWEST, BACKUPS_MOST);
        if !said.contains("platforms") {
            settings.platforms = Self::lost().platforms;
        }
        if !said.contains("keep_for") {
            settings.keep_for = Self::lost().keep_for;
        }
        settings.account_notes &= !has_notes_choice || said.contains("account_notes");
        if !said.contains("personal") {
            // Without the notes, it would look as if the user took them away.
            settings.agreed_notes.clear();
        }
        // Each of them once, or VRX would sign in there twice.
        let platforms = Platform::ALL.iter().copied();
        settings.platforms = platforms
            .filter(|platform| settings.platforms.contains(platform))
            .collect();
        let known = Known {
            personal: said.contains("personal"),
            linked: said.contains("linked"),
        };
        (settings, known)
    }

    pub fn about_friends(&self) -> AboutFriends {
        AboutFriends {
            personal: self.personal.clone(),
            linked: self.linked.clone(),
        }
    }

    /// Puts what a backup says in the place of that. What the user changed about friends
    /// and worlds since `before`, when a copy was made of all this, stays.
    pub fn keep_about_friends(&mut self, kept: AboutFriends, before: &AboutFriends) {
        let now = self.about_friends();
        let people: BTreeSet<_> = before.linked.iter().map(Linked::who).collect();
        let new = now.linked.iter();
        let new = new.filter(|linked| !people.contains(&linked.who()));
        let new: BTreeSet<&Account> = new.flat_map(|linked| &linked.accounts).collect();
        // Becoming one person changes what is kept about each account, and nobody typed
        // that. So it is as if they had been one person before.
        let mut before_linked = Self {
            personal: before.personal.clone(),
            linked: before.linked.clone(),
            ..Self::default()
        };
        before_linked.follow_linked(&before.linked, &now.linked);
        (self.personal, self.linked) = (kept.personal, kept.linked);
        // These are other notes now, and older ones than on the accounts.
        self.agreed_notes.clear();
        self.follow_linked(&before.linked, &now.linked);
        let before = before_linked.about_friends();
        let nothing = Personal::default();
        let mine: BTreeSet<&Key> = now.personal.keys().chain(before.personal.keys()).collect();
        for mine in mine {
            let of = |all: &AboutFriends| all.personal.get(mine).cloned();
            let (now, before) = (of(&now), of(&before));
            let now = now.as_ref().unwrap_or(&nothing);
            let before = before.as_ref().unwrap_or(&nothing);
            for one in now.everyone().chain(before.everyone()) {
                let (is, was) = (now.kept(one), before.kept(one));
                if is != was {
                    let one = Account {
                        mine: mine.clone(),
                        friend: one.clone(),
                    };
                    let is_new = new.contains(&one);
                    self.keep(&one, |it| {
                        if is_new {
                            it.follow_after_linking(&was, is);
                        } else {
                            it.follow(&was, is);
                        }
                    });
                }
                let world = now.favorite_worlds.get(one);
                if world.is_some() == before.favorite_worlds.contains_key(one) {
                    continue;
                }
                self.change_personal(mine, |mine| {
                    mine.favorite_worlds.remove(one);
                    let world = world.map(|world| (one.clone(), world.clone()));
                    mine.favorite_worlds.extend(world);
                });
            }
        }
    }

    /// Changes what the user keeps on one of their accounts.
    pub fn change_personal(&mut self, account: &Key, change: impl FnOnce(&mut Personal)) {
        let mut mine = self.personal.remove(account).unwrap_or_default();
        change(&mut mine);
        if mine != Personal::default() {
            self.personal.insert(account.clone(), mine);
        }
    }

    /// What VRX and the account said about a friend when it was the same the last time.
    /// Empty when it never was.
    pub fn agreed_note(&self, one: &Account) -> Agreed {
        let mine = self.agreed_notes.get(&one.mine);
        let agreed = mine.and_then(|mine| mine.get(&one.friend));
        agreed.cloned().unwrap_or_default()
    }

    pub fn agree_on_note(&mut self, one: &Account, agreed: Agreed) {
        let mine = self.agreed_notes.entry(one.mine.clone()).or_default();
        if agreed == Agreed::default() {
            mine.remove(&one.friend);
        } else {
            mine.insert(one.friend.clone(), agreed);
        }
        if mine.is_empty() {
            self.agreed_notes.remove(&one.mine);
        }
    }

    /// Puts this section before the other one, and leaves the rest where they are.
    pub fn put_first(&mut self, section: DashboardSection, other: DashboardSection) {
        let mut blocks = self.dashboard.iter();
        let first = blocks.position(|block| [section, other].contains(&block.section));
        let place = self.dashboard.iter().position(|it| it.section == section);
        if let Some((first, place)) = first.zip(place) {
            self.dashboard.swap(first, place);
        }
    }

    /// Hands the choices to the pieces on screen. `system` is the computer's
    /// own theme.
    pub fn apply(&self, ui: &mut Ui, system: Mode) {
        ui.mode = match self.theme {
            Theme::System => system,
            Theme::Dark => Mode::Dark,
            Theme::Light => Mode::Light,
        };
        ui.glow = self.glow;
        ui.fade = self.fade;
        ui.frost = self.frost;
        ui.language = self.language;
        let platforms = ActivePlatforms::new(&self.platforms).unwrap_or(ActivePlatforms::all());
        // The words of a platform that is off have no place.
        ui.access_words = match self.access_words {
            AccessWords::Of(platform) if platforms.contains(platform) => self.access_words,
            AccessWords::Of(_) | AccessWords::PerPlatform => AccessWords::PerPlatform,
        };
        ui.only = self.only;
        ui.set_platforms(platforms);
    }
}

/// VRX's own folder. VRX 1 has one called `vrx`, which stays as it is, and a preview
/// has another one than VRX.
pub fn settings_folder() -> Option<PathBuf> {
    let name = if IS_RELEASED { IDENTITY } else { "vrx-rs-test" };
    Some(dirs::data_dir()?.join(name))
}

/// Which kind of settings file this VRX writes. A change that an older VRX could not read,
/// or would leave out of the file, needs a higher number. The tests have a list of what
/// each of them can say, and fail when something is missing there.
const FORMAT: u64 = 1;

/// The settings file.
#[derive(Serialize)]
struct Written<'a> {
    format: u64,
    #[serde(flatten)]
    settings: &'a Settings,
}

/// How many files that VRX could not read it keeps.
const UNREAD_MOST: usize = 100;

/// What VRX starts with.
#[derive(Debug, Default, PartialEq)]
pub struct Loaded {
    pub settings: Settings,
    pub known: Known,
    /// The name of a file that has everything, when VRX could not read all of it.
    pub unread: Option<String>,
}

impl Loaded {
    /// Without a file. The setup begins in the language of the computer.
    pub fn for_somebody_new() -> Self {
        let language = Language::first_of(sys_locale::get_locales());
        Self {
            settings: Settings {
                language: language.unwrap_or(Language::English),
                ..Settings::default()
            },
            ..Self::default()
        }
    }
}

impl From<Settings> for Loaded {
    fn from(settings: Settings) -> Self {
        Self {
            settings,
            known: Known {
                personal: true,
                linked: true,
            },
            unread: None,
        }
    }
}

/// Which parts of [`AboutFriends`] the settings said something about. Nothing kept is
/// something else than nothing said.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Known {
    personal: bool,
    linked: bool,
}

impl Known {
    pub fn is_all(self) -> bool {
        self.personal && self.linked
    }
}

/// The file the settings are in. Only one VRX at a time has it, and it writes
/// them in the order they were made.
#[derive(Clone)]
pub struct SettingsFile {
    path: PathBuf,
    /// The number of the newest save that was written.
    written: Arc<Mutex<u64>>,
    /// There is one that VRX could not read, and it has no second name yet.
    is_in_danger: Arc<AtomicBool>,
    /// A newer VRX wrote it, and this one would leave out what it does not know.
    is_newer: Arc<AtomicBool>,
    /// Held as long as this VRX runs. The system lets go of it after a crash.
    _ours: Arc<File>,
}

impl SettingsFile {
    /// Fails when another VRX has the folder open, or it cannot be written to.
    pub fn open(folder: &Path) -> io::Result<Self> {
        files::make_folder(folder)?;
        // Another VRX may have it, so nothing in it changes.
        let ours = files::private()
            .create(true)
            .truncate(false)
            .open(folder.join("in-use"))?;
        ours.try_lock()?;
        // On a disk that knows nothing of this, it stays as it is.
        files::close(folder).ok();
        Ok(Self {
            path: folder.join("settings.json"),
            written: Arc::default(),
            is_in_danger: Arc::default(),
            is_newer: Arc::default(),
            _ours: Arc::new(ours),
        })
    }

    /// What VRX starts with. What it cannot read gets a second name, so that it stays
    /// when VRX saves something new.
    pub fn load(&self) -> Loaded {
        let saved = fs::read_to_string(&self.path).and_then(|saved| {
            let said: serde_json::Map<String, Value> = serde_json::from_str(&saved)?;
            Ok((saved, said))
        });
        let error = match saved {
            Ok((saved, said)) => {
                let format = said.get("format").and_then(Value::as_u64);
                let is_newer = format.is_some_and(|format| format > FORMAT);
                self.is_newer.store(is_newer, Ordering::Release);
                let (settings, known) = Settings::read_well(&saved);
                let lost = |name, is_known: bool| !is_known && said.contains_key(name);
                let is_lost = lost("personal", known.personal) || lost("linked", known.linked);
                return Loaded {
                    settings,
                    known,
                    unread: (is_lost && !is_newer).then(|| self.put_aside()).flatten(),
                };
            }
            Err(error) => error,
        };
        if error.kind() == io::ErrorKind::NotFound {
            return Loaded::for_somebody_new();
        }
        logbook::write_why("The settings could not be read", &error);
        Loaded {
            settings: Settings::lost(),
            known: Known::default(),
            unread: self.put_aside(),
        }
    }

    /// Whether these are the settings of a newer VRX, so that nothing is saved.
    pub fn is_newer(&self) -> bool {
        self.is_newer.load(Ordering::Acquire)
    }

    /// Keeps what VRX cannot read, now or before it saves something else.
    fn put_aside(&self) -> Option<String> {
        let unread = self.keep_unread().ok();
        self.is_in_danger.store(unread.is_none(), Ordering::Release);
        unread
    }

    /// Gives what VRX cannot read a name that nothing else has, and says which. It also
    /// keeps the one it has.
    fn keep_unread(&self) -> io::Result<String> {
        let damaged = fs::read(&self.path);
        for number in 1..UNREAD_MOST {
            let name = match number {
                1 => "settings.unread.json".to_owned(),
                _ => format!("settings.unread-{number}.json"),
            };
            let kept = self.path.with_file_name(&name);
            // It can be there from the last time, when VRX saved nothing after that.
            let is_the_same =
                |damaged: &Vec<u8>| fs::read(&kept).is_ok_and(|kept| kept == *damaged);
            if damaged.as_ref().is_ok_and(is_the_same) {
                return Ok(name);
            }
            // Not every disk can give a file two names.
            let copy = |error| match &damaged {
                Ok(damaged) => files::put_new(&kept, |file| file.write_all(damaged)),
                Err(_) => Err(error),
            };
            if kept.symlink_metadata().is_err()
                && fs::hard_link(&self.path, &kept).or_else(copy).is_ok()
            {
                files::keep_name(&kept)?;
                return Ok(name);
            }
        }
        Err(io::ErrorKind::AlreadyExists.into())
    }

    /// Writes the settings, unless newer ones are already in the file. Later
    /// changes have a higher `number`. Replaces the file in one step, so a crash
    /// halfway leaves the old one.
    pub fn save(&self, settings: &Settings, number: u64) -> io::Result<()> {
        let mut written = self.written.lock().unwrap_or_else(PoisonError::into_inner);
        if number <= *written {
            return Ok(());
        }
        if self.is_newer() {
            return Err(io::ErrorKind::Unsupported.into());
        }
        let format = FORMAT;
        let settings = Written { format, settings };
        // A name of its own each time would fill the folder up with what crashes leave.
        let unfinished = self.path.with_extension("new");
        let mut file = files::empty(&unfinished)?;
        file.write_all(&serde_json::to_vec_pretty(&settings)?)?;
        file.sync_all()?;
        drop(file);
        if self.is_in_danger.load(Ordering::Acquire) {
            self.keep_unread()?;
            self.is_in_danger.store(false, Ordering::Release);
        }
        fs::rename(unfinished, &self.path)?;
        files::keep_name(&self.path)?;
        *written = number;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_vrx_no_longer_knows_does_not_lose_the_others() {
        let saved = r#"{"theme": "Light", "glow": "Sparkling", "gone": 3, "frost": 250}"#;
        let settings = Settings::read(saved);
        assert_eq!(settings.theme, Theme::Light);
        assert_eq!(settings.glow, Settings::default().glow);
        assert_eq!(settings.frost, FROST_MOST);
        assert_eq!(Settings::read("not a file"), Settings::lost());
        // Whoever chose something before there was a setup needs none.
        assert!(settings.is_set_up && !Settings::default().is_set_up);
        assert!(!Settings::read(r#"{"is_set_up": false}"#).is_set_up);
    }

    /// A newer VRX has more alerts, pages and sections. Without them, the others stay as
    /// the user chose them.
    #[test]
    fn one_unknown_word_does_not_take_the_others_along() {
        let settings = Settings::read(
            r#"{
            "alerts": ["Online", "Birthday", "Hot"],
            "pages": ["Inbox", "Calendar", "Friends"],
            "hidden_pages": ["Calendar", "Search"],
            "dashboard": [
                {"section": "Hot", "share": "Half"},
                {"section": "Calendar", "share": "Full"},
                {"section": "Numbers", "share": "Third"}
            ],
            "hidden_sections": ["Launch", "Calendar"],
            "compact": ["Calendar", "Hot"]
        }"#,
        );
        assert_eq!(settings.alerts, [AlertKind::Online, AlertKind::Hot].into());
        assert_eq!(settings.pages[..2], [PageId::Inbox, PageId::Friends]);
        assert_eq!(settings.pages.len(), PageId::MOVABLE.len());
        assert_eq!(settings.hidden_pages, [PageId::Search].into());
        let first = settings.dashboard[..2].iter();
        let first: Vec<_> = first.map(|block| (block.section, block.share)).collect();
        let expected = [
            (DashboardSection::Hot, Share::Half),
            (DashboardSection::Numbers, Share::Third),
        ];
        assert_eq!(first, expected);
        assert_eq!(settings.hidden_sections, [DashboardSection::Launch].into());
        assert_eq!(settings.compact, [DashboardSection::Hot].into());
    }

    /// What a file of each format can say that the ones before it could not: the first
    /// list is format 1. After a colon are the words that something can be.
    const SAID: [&str; FORMAT as usize] = ["
        access_words.Of account_notes agreed_notes agreed_notes.is_unheard
        agreed_notes.note alerts_in_vr allow_joining ask_before_joining backs_up
        backup_folder backup_mark backups_kept compact dashboard dashboard.fills folded
        frost game_favorites hidden_pages hidden_sections hides_empty
        history_began_anew history_began_anew.file history_began_anew.is_seen hot_least
        is_set_up linked linked.accounts linked.accounts.friend linked.accounts.mine
        linked.both_pictures linked.name offline_favorites personal personal.alerts
        personal.alerts_off personal.favorite_worlds personal.favorite_worlds.name
        personal.favorite_worlds.picture personal.gets_through personal.notes
        personal.starred quick_reorder quiet quiet.hours quiet.until
        quiet.until.nanos_since_epoch quiet.until.secs_since_epoch quiet_button
        quiet_ends_with_game quiet_with_status reads_friends restored show_players
        updates_itself window window_at window_at.fills_screen window_at.left
        window_at.screen window_at.top worlds_most
        access_words: Of PerPlatform
        activity: All Friends Offline Online Rooms Worlds
        alerts: FriendRequest Hot Invite Offline Online World
        backup_every: Day ThreeDays Week
        channel: Beta Dev Stable
        dashboard.section: Hot Invites Launch Numbers Popular Wearing
        dashboard.share: Full Half Third TwoThirds
        fade: High Low Medium
        friend_opens: Avatar Card
        friend_order: Joinable Name Recent World
        glow: Muted Off Standard Vivid
        in_vr_for: Long Medium Short
        join_in: Ask Desktop Vr
        keep_for: Forever Month Quarter Session Year
        language: English Japanese
        motion: Full Reduced System
        only: ChilloutVr VrChat
        open_game: GetsInvite Goes Ignored
        pages: Activity Avatars Dashboard Explore Friends Groups Hot Inbox Search Settings
        platforms: ChilloutVr VrChat
        theme: Dark Light System
        who_alerts: Everyone Picked
        with_computer: Nothing Opens OpensInTray
    "];

    /// The words of an enum, which only the complaint about another word lists.
    fn words_in(complaint: &serde_json::Error) -> Vec<String> {
        let complaint = complaint.to_string();
        if !complaint.starts_with("unknown variant") {
            return Vec::new();
        }
        let words = complaint.split('`').skip(1).step_by(2);
        // The first one is what it complains about.
        words.skip(1).map(str::to_owned).collect()
    }

    fn words_of<T: DeserializeOwned>() -> Vec<String> {
        let unknown = serde_json::from_value::<T>("?".into());
        unknown.err().iter().flat_map(words_in).collect()
    }

    /// The names of everything in there, except the user's own accounts and friends.
    fn names_in(value: &Value, within: &str, names: &mut BTreeSet<String>) {
        match value {
            Value::Object(all) => {
                for (name, value) in all {
                    if name.contains(':') {
                        names_in(value, within, names);
                        continue;
                    }
                    let name = format!("{within}{name}");
                    names_in(value, &format!("{name}."), names);
                    names.insert(name);
                }
            }
            Value::Array(all) => all.iter().for_each(|one| names_in(one, within, names)),
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
        }
    }

    /// Settings with something in every place that can be empty.
    fn full() -> Settings {
        let [iris, mica] = [0, 1].map(|platform| Account {
            mine: Key::new(Platform::ALL[platform], "me"),
            friend: Key::new(Platform::ALL[platform], "iris"),
        });
        let mut settings = Settings {
            quiet: Some(Quiet::lasting(Some(1))),
            history_began_anew: Some(BeganAnew {
                file: String::new(),
                is_seen: false,
            }),
            window_at: Some(WindowPlace {
                screen: String::new(),
                left: 0.0,
                top: 0.0,
                fills_screen: false,
            }),
            ..Settings::default()
        };
        settings.link(&iris, &mica);
        let agreed = Agreed {
            is_unheard: true,
            ..Agreed::default()
        };
        settings.agree_on_note(&iris, agreed);
        settings.change_personal(&iris.mine, |mine| {
            let named = Named {
                name: String::new(),
                picture: None,
            };
            mine.favorite_worlds.insert(iris.friend.clone(), named);
        });
        settings
    }

    /// An older VRX would leave out what it does not know, and only the format tells it.
    #[test]
    fn whatever_is_new_in_the_file_has_a_format() {
        let settings = serde_json::to_value(full()).unwrap();
        let mut names = BTreeSet::new();
        names_in(&settings, "", &mut names);
        let mut add = |name: &str, words: Vec<String>| {
            names.extend(words.iter().map(|word| format!("{name}: {word}")));
        };
        for name in settings.as_object().unwrap().keys() {
            for unknown in [Value::from("?"), Value::from(vec!["?"])] {
                let mut tried = settings.clone();
                tried[name] = unknown;
                let read = serde_json::from_value::<Settings>(tried);
                add(name, read.err().iter().flat_map(words_in).collect());
            }
        }
        // Reading these does not complain.
        add("alerts", words_of::<AlertKind>());
        add("pages", words_of::<PageId>());
        add("dashboard.section", words_of::<DashboardSection>());
        add("dashboard.share", words_of::<Share>());

        let mut said = BTreeSet::new();
        for line in SAID.iter().flat_map(|said| said.lines()) {
            let Some((name, words)) = line.trim().split_once(':') else {
                said.extend(line.split_whitespace().map(str::to_owned));
                continue;
            };
            said.insert(name.to_owned());
            said.extend(
                words
                    .split_whitespace()
                    .map(|word| format!("{name}: {word}")),
            );
        }
        let new: Vec<_> = names.difference(&said).collect();
        let gone: Vec<_> = said.difference(&names).collect();
        assert!(
            new.is_empty() && gone.is_empty(),
            "The settings file changed. New: {new:#?}. Gone: {gone:#?}. Once a VRX with \
             format {FORMAT} is out, what is new needs a higher FORMAT and a list of its own \
             in SAID. Until then it goes into the last list."
        );
    }

    /// One of them may have been off, and then nothing asks it anything.
    #[test]
    fn no_platform_is_on_when_vrx_cannot_read_which_were() {
        let on = |platforms: &str| {
            let saved = format!(r#"{{"platforms": {platforms}, "frost": 90}}"#);
            let settings = Settings::read(&saved);
            assert_eq!(settings.frost, 90);
            settings.platforms
        };
        let last = Platform::ALL[Platform::ALL.len() - 1];
        let name = serde_json::to_string(&last).unwrap();
        assert_eq!(on(&format!("[{name}]")), [last]);
        assert_eq!(on(&format!("[{name}, {name}]")), [last]);
        for unknown in [&format!("[{name}, \"Elsewhere\"]"), "7", "null", "[]"] {
            assert_eq!(on(unknown), [], "{unknown}");
        }
        assert_eq!(Settings::read("{}").platforms, []);
    }

    /// How long is the one choice that deletes something, a minute after VRX starts.
    #[test]
    fn nothing_gets_too_old_when_vrx_cannot_read_how_long_to_keep_it() {
        for unknown in [
            r#"{"keep_for": "Forever","#,
            r#"{"keep_for": "Decade"}"#,
            "{}",
        ] {
            assert_eq!(Settings::read(unknown).keep_for, KeepFor::Forever);
        }
        let year = Settings::read(r#"{"keep_for": "Year"}"#);
        assert_eq!(year.keep_for, KeepFor::Year);
    }

    #[test]
    fn everything_has_one_place_whatever_was_saved() {
        let saved = r#"{
            "pages": ["Settings", "Inbox", "Friends", "Inbox"],
            "dashboard": [{"section": "Hot", "share": "Half"}, {"section": "Hot", "share": "Full"}]
        }"#;
        let settings = Settings::read(saved);
        assert_eq!(settings.pages.len(), PageId::MOVABLE.len());
        assert_eq!(
            settings.pages[..3],
            [PageId::Inbox, PageId::Friends, PageId::Dashboard]
        );
        let hot = Block {
            section: DashboardSection::Hot,
            share: Share::Half,
            fills: true,
        };
        assert_eq!(settings.dashboard.len(), DashboardSection::ALL.len());
        assert_eq!(settings.dashboard[0], hot);
        assert_eq!(settings.dashboard[1].section, DashboardSection::Numbers);
    }

    #[test]
    fn the_filter_is_the_same_the_next_time() {
        let only = Platform::ALL.last().copied();
        let mut settings = Settings {
            only,
            ..Settings::default()
        };
        let saved = serde_json::to_string(&settings).unwrap();
        settings = Settings::read(&saved);
        let mut ui = Ui::default();
        settings.apply(&mut ui, Mode::Dark);
        assert_eq!(ui.only, only);
        // It lets go of a platform that is off.
        settings.platforms = vec![Platform::ALL[0]];
        settings.apply(&mut ui, Mode::Dark);
        assert_eq!(ui.only, None);
    }

    #[test]
    fn one_section_can_go_before_another() {
        let [hot, popular] = [DashboardSection::Hot, DashboardSection::Popular];
        let order = |settings: &Settings| {
            let sections = settings.dashboard.iter().map(|block| block.section);
            sections.collect::<Vec<_>>()
        };
        let mut settings = Settings::default();
        let before = order(&settings);
        settings.put_first(hot, popular);
        assert_eq!(order(&settings), before);
        settings.put_first(popular, hot);
        let mut after = before.clone();
        after.swap(4, 5);
        assert_eq!((before[4], before[5]), (hot, popular));
        assert_eq!(order(&settings), after);
    }

    #[test]
    fn what_does_not_show_keeps_its_place() {
        let order = |from, to| {
            let mut all = vec!['a', 'b', 'c', 'd', 'e'];
            // Not showing: b.
            moved(&mut all, &['a', 'c', 'd', 'e'], from, to);
            all.into_iter().collect::<String>()
        };
        assert_eq!(order(0, 1), "bcade");
        assert_eq!(order(3, 0), "eabcd");
        assert_eq!(order(2, 1), "abdce");
        assert_eq!(order(1, 1), "abcde");
        assert_eq!(order(1, 9), "abcde");
    }

    /// After that it is what the settings say. A file from before they said it means English.
    fn the_first_start_is_in_the_language_of_the_computer(folder: &Path) {
        let file = SettingsFile::open(folder).unwrap();
        let language = Language::first_of(sys_locale::get_locales());
        let first = file.load().settings;
        assert_eq!(first.language, language.unwrap_or(Language::English));
        assert!(!first.is_set_up);
        for (saved, language) in [
            (r#"{ "language": "Japanese" }"#, Language::Japanese),
            (r#"{ "theme": "Dark" }"#, Language::English),
        ] {
            fs::write(folder.join("settings.json"), saved).unwrap();
            assert_eq!(file.load().settings.language, language);
        }
    }

    /// An older VRX reads the notes in them, and writes nothing over them.
    fn the_settings_of_a_newer_vrx_stay(folder: &Path) {
        let there = folder.join("settings.json");
        let iris = Account {
            mine: Key::new(Platform::ALL[0], "me"),
            friend: Key::new(Platform::ALL[0], "iris"),
        };
        let mut settings = Settings::default();
        settings.keep(&iris, |kept| {
            kept.note = "Hello".into();
            kept.alerts_off = [AlertKind::Online, AlertKind::World].into();
        });
        let file = SettingsFile::open(folder).unwrap();
        file.save(&settings, 1).unwrap();
        let written = fs::read_to_string(&there).unwrap();
        // Only a newer VRX alerts about this.
        let more = written.replace("\"World\"", "\"Birthday\"");
        let format = |number: u64| format!("\"format\": {number},");
        let newer = more.replace(&format(FORMAT), &(format(FORMAT + 1) + " \"new\": 3,"));
        assert!(more != written && newer != more);
        fs::write(&there, &newer).unwrap();
        let loaded = file.load();
        let kept = loaded.settings.kept(&iris);
        assert_eq!(kept.note, "Hello");
        assert_eq!(kept.alerts_off, [AlertKind::Online].into());
        assert!(loaded.known.is_all() && loaded.unread.is_none());
        assert!(file.is_newer() && file.save(&settings, 2).is_err());
        assert_eq!(fs::read_to_string(&there).unwrap(), newer);

        // Its own it saves again.
        fs::write(&there, &written).unwrap();
        assert_eq!(file.load(), settings.clone().into());
        file.save(&settings, 3).unwrap();
    }

    fn notes_that_cannot_be_read_get_a_second_name(folder: &Path) {
        for (part, name) in [
            ("personal", "settings.unread.json"),
            ("linked", "settings.unread-2.json"),
        ] {
            let file = SettingsFile::open(folder).unwrap();
            let damaged = format!(r#"{{"{part}": 7, "platforms": [], "frost": 90}}"#);
            fs::write(folder.join("settings.json"), &damaged).unwrap();
            let loaded = file.load();
            assert_eq!(loaded.settings.frost, 90);
            assert_eq!(loaded.unread.as_deref(), Some(name));
            file.save(&loaded.settings, 1).unwrap();
            assert_eq!(file.load().unread, None);
            assert_eq!(fs::read_to_string(folder.join(name)).unwrap(), damaged);
        }
    }

    #[test]
    fn what_is_saved_comes_back_and_the_newest_wins() {
        let folder = std::env::temp_dir().join(format!("vrx-settings-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("in-use"), "1").unwrap();
        let file = SettingsFile::open(&folder).unwrap();
        let mut settings = Settings::default();
        let [me, someone] = ["me", "someone"].map(|id| Key::new(Platform::ALL[0], id));
        let mine = settings.personal.entry(me).or_default();
        mine.starred.insert(someone.clone());
        mine.notes.insert(someone, "Hello".into());
        for (number, frost) in [(1, 90), (2, 110)] {
            settings.frost = frost;
            file.save(&settings, number).unwrap();
            assert_eq!(file.load(), settings.clone().into());
        }
        // A slow save that was started earlier.
        file.save(&Settings::default(), 1).unwrap();
        assert_eq!(file.load(), settings.into());

        assert!(SettingsFile::open(&folder).is_err(), "two have the file");
        let in_use = fs::metadata(folder.join("in-use")).unwrap();
        assert_eq!(in_use.len(), 1, "opening it changes nothing in it");
        drop(file);
        the_first_start_is_in_the_language_of_the_computer(&folder.join("first"));
        the_settings_of_a_newer_vrx_stay(&folder.join("newer"));
        notes_that_cannot_be_read_get_a_second_name(&folder.join("notes"));

        // Nothing is written over what VRX could not read, over what it could not read
        // before that, or over what somebody else put there.
        let there = folder.join("settings.json");
        let damaged = [
            (&b"{\"theme\": "[..], "settings.unread.json"),
            (b"\xff\xfe", "settings.unread-2.json"),
            (b"", "settings.unread-4.json"),
        ];
        let other = folder.join("settings.unread-3.json");
        fs::create_dir(&other).unwrap();
        for (broken, name) in damaged {
            fs::write(&there, broken).unwrap();
            // VRX is cut off before it saves anything, and starts again.
            for _ in 0..2 {
                let loaded = SettingsFile::open(&folder).unwrap().load();
                assert_eq!(loaded.settings, Settings::lost());
                assert!(!loaded.known.is_all());
                assert_eq!(loaded.unread.as_deref(), Some(name));
                assert_eq!(fs::read(&there).unwrap(), broken, "it is still there");
            }
            let file = SettingsFile::open(&folder).unwrap();
            file.load();
            file.save(&Settings::default(), 1).unwrap();
            file.save(&Settings::default(), 2).unwrap();
            assert_eq!(file.load(), Settings::default().into());
        }
        for (broken, name) in damaged {
            assert_eq!(fs::read(folder.join(name)).unwrap(), broken);
        }

        // Without a second name for it, nothing is saved.
        for number in 5..UNREAD_MOST {
            fs::create_dir(folder.join(format!("settings.unread-{number}.json"))).unwrap();
        }
        fs::write(&there, "more damage").unwrap();
        let file = SettingsFile::open(&folder).unwrap();
        assert_eq!(file.load().unread, None);
        assert!(file.save(&Settings::default(), 1).is_err());
        assert_eq!(fs::read(&there).unwrap(), b"more damage");
        fs::remove_dir(&other).unwrap();
        file.save(&Settings::default(), 2).unwrap();
        assert_eq!(fs::read(&other).unwrap(), b"more damage");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn what_the_user_does_during_a_restore_stays() {
        let mine = Key::new(Platform::ALL[0], "me");
        let account = |friend: &str| Account {
            mine: mine.clone(),
            friend: Key::new(Platform::ALL[0], friend),
        };
        let [iris, mica, rin] = ["iris", "mica", "rin"].map(account);
        let note = |settings: &mut Settings, of: &Account, note: &str| {
            settings.keep(of, |kept| kept.note = note.into());
        };
        let mut backup = Settings::default();
        for one in [&iris, &mica, &rin] {
            note(&mut backup, one, "old");
        }
        let mut settings = Settings::default();
        for one in [&iris, &mica, &rin] {
            note(&mut settings, one, "before");
        }
        let before = settings.about_friends();
        note(&mut settings, &mica, "new");
        settings.keep(&rin, |kept| kept.is_starred = true);
        let world = Key::new(Platform::ALL[0], "harbor");
        settings.change_personal(&mine, |mine| {
            let named = Named {
                name: "Harbor".into(),
                picture: None,
            };
            mine.favorite_worlds.insert(world.clone(), named);
        });
        settings.keep_about_friends(backup.about_friends(), &before);
        assert_eq!(settings.kept(&iris).note, "old");
        assert_eq!(settings.kept(&mica).note, "new");
        let kept = settings.kept(&rin);
        assert!(kept.is_starred && kept.note == "old");
        assert!(
            settings.personal[&mine]
                .favorite_worlds
                .contains_key(&world)
        );
        settings.keep_about_friends(backup.about_friends(), &settings.about_friends());
        assert_eq!(settings.about_friends(), backup.about_friends());
    }

    /// Who is one person, how they show, and what they alert about.
    #[test]
    fn what_the_user_does_to_linked_friends_during_a_restore_stays() {
        let account = |platform: usize, friend: &str| Account {
            mine: Key::new(Platform::ALL[platform], "me"),
            friend: Key::new(Platform::ALL[platform], friend),
        };
        let person = |friend: &str| [0, 1].map(|platform| account(platform, friend));
        let [iris, mica, rin, sol] = ["iris", "mica", "rin", "sol"].map(person);
        let mut backup = Settings::default();
        for (person, name) in [(&iris, "I"), (&mica, "M"), (&rin, "R")] {
            backup.link(&person[0], &person[1]);
            backup.change_linked(&person[0], |linked| linked.name = Some(name.into()));
        }
        backup.keep(&iris[0], |kept| {
            kept.alerts_off = [AlertKind::Online, AlertKind::Offline].into();
        });
        let mut settings = Settings::default();
        for person in [&iris, &mica, &rin] {
            settings.link(&person[0], &person[1]);
        }
        settings.keep(&iris[0], |kept| {
            kept.alerts_off = [AlertKind::Offline].into()
        });
        let before = settings.about_friends();
        settings.change_linked(&iris[0], |linked| linked.both_pictures = true);
        settings.change_linked(&mica[0], |linked| {
            linked.name = Some("Tea friend".into());
            linked.lead_with(Platform::ALL[1]);
        });
        settings.unlink(&rin[0]);
        settings.link(&sol[0], &sol[1]);
        settings.keep(&iris[1], |kept| kept.alerts_off = [AlertKind::World].into());
        settings.keep_about_friends(backup.about_friends(), &before);

        let of = |one: &Account| settings.linked_with(one).cloned();
        let iris_now = of(&iris[0]).unwrap();
        assert!(iris_now.both_pictures && iris_now.name.as_deref() == Some("I"));
        assert_eq!(iris_now.accounts, iris);
        let mica_now = of(&mica[0]).unwrap();
        assert!(!mica_now.both_pictures && mica_now.accounts[0] == mica[1]);
        assert_eq!(mica_now.name.as_deref(), Some("Tea friend"));
        assert_eq!(of(&rin[0]), None);
        assert_eq!(of(&sol[1]).unwrap().accounts, sol);
        // On again since: what was off before. The other one is from the backup.
        for one in &iris {
            let off = settings.kept(one).alerts_off;
            assert_eq!(off, [AlertKind::Online, AlertKind::World].into());
        }
    }

    /// Becoming one person puts two notes together, and that is not something the user
    /// wrote in place of what the backup says.
    #[test]
    fn a_link_made_during_a_restore_keeps_the_notes_of_the_backup() {
        let [one, other] = [0, 1].map(|platform| Account {
            mine: Key::new(Platform::ALL[platform], "me"),
            friend: Key::new(Platform::ALL[platform], "iris"),
        });
        let with = |notes: [&str; 2]| {
            let mut settings = Settings::default();
            for (account, note) in [&one, &other].into_iter().zip(notes) {
                settings.keep(account, |kept| kept.note = note.into());
            }
            settings
        };
        let backup = with(["Boats", "Tea\n\nDogs"]).about_friends();
        for (typed, expected) in [
            (None, "Boats\n\nTea\n\nDogs"),
            (Some("Cars\n\nDogs\n\nHats"), "Boats\n\nDogs\n\nHats"),
        ] {
            let mut settings = with(["Cars", "Tea"]);
            let before = settings.about_friends();
            settings.link(&one, &other);
            settings.change_linked(&one, |linked| linked.lead_with(Platform::ALL[1]));
            if let Some(typed) = typed {
                settings.keep(&one, |kept| kept.note = typed.into());
            }
            settings.keep_about_friends(backup.clone(), &before);
            assert!(
                settings
                    .linked_with(&one)
                    .unwrap()
                    .accounts
                    .contains(&other)
            );
            for account in [&one, &other] {
                let note = settings.kept(account).note;
                let parts = |note: &str| -> BTreeSet<String> {
                    note.split("\n\n").map(str::to_owned).collect()
                };
                assert_eq!(parts(&note), parts(expected), "{note}");
            }
        }
    }

    #[test]
    fn a_name_for_somebody_the_backup_does_not_link_stays() {
        let [one, other] = [0, 1].map(|platform| Account {
            mine: Key::new(Platform::ALL[platform], "me"),
            friend: Key::new(Platform::ALL[platform], "iris"),
        });
        let mut settings = Settings::default();
        settings.link(&one, &other);
        let before = settings.about_friends();
        let backup = AboutFriends::default();
        settings.change_linked(&one, |linked| linked.name = Some("Tea friend".into()));
        let mut unchanged = settings.clone();
        settings.keep_about_friends(backup.clone(), &before);
        let linked = settings.linked_with(&other).unwrap();
        assert_eq!(linked.name.as_deref(), Some("Tea friend"));
        let before = unchanged.about_friends();
        unchanged.keep_about_friends(backup, &before);
        assert_eq!(unchanged.linked, []);
    }

    /// Settings that are damaged say nothing. That is not the same as keeping nothing.
    #[test]
    fn vrx_knows_whether_its_settings_say_anything_about_friends() {
        let known = |saved: &str| Settings::read_well(saved).1;
        let whole = serde_json::to_string(&Settings::default()).unwrap();
        assert!(known(&whole).is_all());
        for nothing in [&whole[..whole.len() - 1], "", "{}"] {
            assert_eq!(known(nothing), Known::default());
        }
        let half = known(&whole.replace("\"linked\":[]", "\"linked\":7"));
        assert!(half.personal && !half.linked);
        assert!(known(&whole.replace("\"frost\":", "\"gone\":")).is_all());
    }

    #[test]
    fn a_backup_with_more_than_anybody_has_is_none() {
        let key = |platform: usize, id: usize| Key::new(Platform::ALL[platform], &id.to_string());
        let account = |platform, mine, friend| Account {
            mine: key(platform, mine),
            friend: key(platform, friend),
        };
        let person = |accounts| Linked {
            accounts,
            name: None,
            both_pictures: false,
        };
        let reads = |about: &AboutFriends| AboutFriends::read(&about.written()).is_some();
        let note = |length: usize| {
            let mut settings = Settings::default();
            settings.keep(&account(0, 0, 0), |kept| kept.note = "a".repeat(length));
            settings.about_friends()
        };
        // Longer than anybody types, but notes that come together get longer.
        assert!(reads(&note(AboutFriends::LARGEST / 2)));
        assert!(!reads(&note(AboutFriends::LARGEST)));

        // As many as there can be do not take long either.
        let pairs = |count: usize| {
            let pairs = (0..count).map(|one| person([0, 1].map(|on| account(on, 0, one)).into()));
            let mut about = AboutFriends {
                linked: pairs.collect(),
                ..AboutFriends::default()
            };
            let mine = about.personal.entry(key(0, 0)).or_default();
            for one in 0..count {
                mine.notes.insert(key(0, one), one.to_string());
            }
            about
        };
        let most = pairs(AboutFriends::LINKED_MOST);
        let read = AboutFriends::read(&most.written()).unwrap();
        assert_eq!(read.personal[&key(1, 0)].notes.len(), most.linked.len());
        assert!(!reads(&pairs(AboutFriends::LINKED_MOST + 1)));

        // Every account of this person would have the notes of all the others.
        let wide = |accounts: usize, people: usize| {
            let mut about = AboutFriends::default();
            for one in 0..people {
                let accounts: Vec<_> = (0..accounts).map(|mine| account(0, mine, one)).collect();
                for one in &accounts {
                    let mine = about.personal.entry(one.mine.clone()).or_default();
                    let note = one.mine.to_string().repeat(100);
                    mine.notes.insert(one.friend.clone(), note);
                }
                about.linked.push(person(accounts));
            }
            about
        };
        assert!(reads(&wide(AboutFriends::ACCOUNTS_MOST, 2)));
        assert!(!reads(&wide(AboutFriends::ACCOUNTS_MOST + 1, 2)));
        assert!(!reads(&wide(AboutFriends::ACCOUNTS_MOST, 20)));
    }

    #[test]
    fn a_person_in_a_backup_is_one_friend_of_each_account() {
        let account = |mine: &str, friend: &str| Account {
            mine: Key::new(Platform::ALL[0], mine),
            friend: Key::new(Platform::ALL[0], friend),
        };
        let linked = |accounts: [Account; 2]| {
            let mut settings = Settings::default();
            settings.keep(&accounts[0], |kept| kept.note = "one".into());
            settings.keep(&accounts[1], |kept| kept.is_starred = true);
            settings.linked.push(Linked {
                accounts: accounts.into(),
                name: None,
                both_pictures: false,
            });
            settings.about_friends()
        };
        let twice = linked([account("me", "iris"), account("me", "mica")]);
        assert_eq!(AboutFriends::read(&twice.written()), None);
        let [one, other] = [account("me", "iris"), account("also me", "iris")];
        let fits = linked([one.clone(), other.clone()]);
        let read = AboutFriends::read(&fits.written()).unwrap();
        // Everything about them is the same from now on, and nothing is lost.
        let mut settings = Settings::default();
        settings.keep_about_friends(read, &AboutFriends::default());
        let kept = settings.kept(&one);
        assert!(kept.note == "one" && kept.is_starred);
        assert_eq!(settings.kept(&other), kept);
    }

    #[test]
    fn the_words_of_a_platform_that_is_off_are_not_used() {
        let (first, last) = ActivePlatforms::all().ends();
        let settings = |platforms: &[Platform]| Settings {
            access_words: AccessWords::Of(last),
            platforms: platforms.to_vec(),
            ..Settings::default()
        };
        let mut ui = Ui::default();
        settings(&[first]).apply(&mut ui, Mode::Dark);
        assert_eq!(ui.access_words, AccessWords::PerPlatform);
        settings(&[first, last]).apply(&mut ui, Mode::Dark);
        assert_eq!(ui.access_words, AccessWords::Of(last));
    }

    #[test]
    fn every_vrx_has_a_folder_of_its_own() {
        let folder = settings_folder().unwrap();
        let name = folder.file_name().unwrap();
        // Neither Windows nor macOS tells capitals apart.
        assert!(!name.eq_ignore_ascii_case("vrx"));
        assert_eq!(name == "com.imperix.vrx", IS_RELEASED);
    }
}
