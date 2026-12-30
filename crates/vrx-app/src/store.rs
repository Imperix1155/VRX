//! Everything the app knows, in one place.

use std::{
    cmp::Reverse,
    collections::BTreeSet,
    io,
    sync::Arc,
    time::{Duration, SystemTime},
};

use async_channel::Receiver;
use gpui::{
    AnyWindowHandle, App, AppContext, BorrowAppContext, ClipboardItem, Entity, Global, Pixels,
    Point, Task,
};
use serde::{Deserialize, Serialize};
use vrx_core::{Feature, Mark, Platform};
use vrx_platforms::WorldList;
use vrx_ui::{
    Mode, Ui,
    labels::{Words, words},
};

use crate::{
    account_notes::{self, AccountNotes},
    accounts::Accounts,
    acts::{Acts, Parting},
    arrange,
    asks::Asks,
    background::Background,
    backups::{Backup, Backups},
    data::{Data, Entry, Key},
    events::Kind,
    history::{Facts, History, KeepFor, PAGE, Unsettled, Wanted},
    link::{Links, oldest_kept},
    linked::{Account, Kept},
    logbook,
    my_profile::EditProfile,
    pictures::Pictures,
    play::{Computer, Destination, Play, Promised},
    settings::{
        BeganAnew, JoinIn, Known, Loaded, Motion, Personal, Quiet, Settings, SettingsFile,
        WindowPlace, WithComputer,
    },
    tray::{Tray, Wish},
    undone::{self, Undone},
    updates::Updates,
};

const COPIED: Words = words("Copied", "コピーしました");

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum PageId {
    Dashboard,
    Friends,
    Hot,
    Activity,
    Inbox,
    Explore,
    Search,
    Groups,
    Avatars,
    Settings,
}

impl PageId {
    /// In the sidebar's order.
    pub const ALL: [Self; 10] = [
        Self::Dashboard,
        Self::Friends,
        Self::Hot,
        Self::Activity,
        Self::Inbox,
        Self::Explore,
        Self::Search,
        Self::Groups,
        Self::Avatars,
        Self::Settings,
    ];

    /// The same without Settings, which always comes last.
    pub const MOVABLE: [Self; 9] = [
        Self::Dashboard,
        Self::Friends,
        Self::Hot,
        Self::Activity,
        Self::Inbox,
        Self::Explore,
        Self::Search,
        Self::Groups,
        Self::Avatars,
    ];

    /// The Dashboard, Friends and Settings are always in the sidebar.
    pub const fn can_be_hidden(self) -> bool {
        !matches!(self, Self::Dashboard | Self::Friends | Self::Settings)
    }
}

/// The parts of the Settings page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SettingsTab {
    Appearance,
    Dashboard,
    Behavior,
    Notifications,
    Accounts,
    About,
}

/// What is open beside or over the page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Details {
    /// A friend.
    Person(Key),
    /// Somebody else, whom a search found.
    Stranger(Key),
    World(Key),
    /// One instance of a world.
    Room {
        world: Key,
        room: String,
    },
    Group(Key),
    Avatar(Key),
}

/// A question or an answer in the middle of the window.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Popup {
    /// Asks before a Join, and whether to go in VR or in a window.
    Join {
        to: Destination,
        in_vr: bool,
        /// What "More info" says is there, too.
        explains: bool,
    },
    /// A linked person's accounts.
    Identities(Key),
    /// What the history has about a friend. `None` until the file has answered.
    History {
        of: Key,
        told: Option<Told>,
        /// Shows every earlier name, not only the latest.
        all_names: bool,
    },
    /// Asks before activity of this kind is forgotten.
    ClearActivity(Kind),
    /// How long activity is kept. `shorter` is a choice that deletes some, so it
    /// has to be confirmed.
    KeepActivity {
        shorter: Option<KeepFor>,
    },
    /// The backups there are, to restore one.
    Backups,
    /// Asks before one takes the place of everything there is. `None` is a file that
    /// the user picks after that.
    Restore(Option<Backup>),
    /// Asks before a saved sign-in is forgotten.
    SignOut(Platform),
    /// Asks before the user unfriends, blocks or unblocks somebody.
    Part {
        who: Key,
        name: String,
        how: Parting,
    },
    /// Asks before a world takes the place of the user's home world.
    SetHome {
        world: Key,
        name: String,
    },
    /// Changes what the user says about themselves on a platform.
    EditProfile(Platform),
    About,
    /// What is in VRX that others made.
    Licenses,
}

/// What the user can unfold in somebody's details. VRX only asks for it then.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Part {
    /// The worlds they made.
    Worlds,
    /// The groups they show.
    Groups,
    /// Unfriending and blocking them.
    Parting,
}

/// What the history says about a friend.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Told {
    /// What they did, newest first.
    pub entries: Vec<Entry>,
    /// Since when they are one, for each of their accounts.
    pub facts: Vec<(Platform, Facts)>,
    /// The file did not say everything.
    pub is_partial: bool,
}

/// Where the user is in the first-time setup.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SetupStep {
    Welcome,
    SignIn,
    Pages,
    Dashboard,
    Alerts,
    Look,
    /// Shows what was chosen.
    Done,
}

/// A few choices that are open beside the button for them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choosing {
    /// How long do not disturb lasts.
    Quiet,
    /// What the friend whose details are open alerts about.
    Alerts,
    /// The groups of favorites for the friend or the world whose details are open.
    Favorites,
    /// Whether to arrange the sidebar and the Dashboard.
    Order,
}

/// Something said for a moment at the bottom of the window.
pub struct Said {
    pub words: String,
    _goes: Task<()>,
}

pub struct Store {
    pub data: Data,
    pub accounts: Accounts,
    pub links: Links,
    pub asks: Asks,
    pub acts: Acts,
    pub account_notes: AccountNotes,
    pub play: Play,
    pub history: History,
    pub pictures: Pictures,
    pub background: Background,
    pub backups: Backups,
    pub updates: Updates,
    pub computer: Arc<dyn Computer>,
    /// The icon beside the clock, on a computer that has a place for it.
    pub tray: Option<Tray>,
    /// Runs while the icon is missing and may still come. It ends in what VRX does without
    /// one.
    pub misses_icon: Task<()>,
    /// What the icon and a second VRX ask for. Closed once VRX ends.
    pub wishes: Option<Receiver<Wish>>,
    /// VRX goes on without its window while there is an icon.
    pub window: Option<AnyWindowHandle>,
    /// The window is minimized, or something covers all of it.
    pub is_put_away: bool,
    /// The user ends VRX, and what was not saved yet comes first.
    pub leaving: Option<Task<()>>,
    /// What the user knows is [not done](undone), and whether VRX stays open only for that.
    pub told: BTreeSet<Undone>,
    pub stays_for_that: bool,
    pub settings: Settings,
    /// Shows in the place of every page.
    pub setup: Option<SetupStep>,
    pub page: PageId,
    pub tab: SettingsTab,
    /// The list that Explore shows. `None` is the user's favorites.
    pub list: Option<WorldList>,
    /// What was searched for last. Typing alone searches nothing, because each
    /// search is a question to every platform.
    pub searching: Option<String>,
    /// What the user looks for on Friends. It is still there when they come back.
    pub friend_search: String,
    pub details: Option<Details>,
    /// What is unfolded in the details, for each account in them.
    unfolded: BTreeSet<(Key, Part)>,
    pub popup: Option<Popup>,
    /// The popup in which the user changes their profile. What they typed is still there
    /// when the window closes and opens again, and goes with the popup.
    pub editing: Option<Entity<EditProfile>>,
    pub said: Option<Said>,
    pub choosing: Option<Choosing>,
    /// Where the pointer asked for it, and on which section of the Dashboard.
    pub asked_at: Point<Pixels>,
    pub asked_about: Option<arrange::PointedAt>,
    /// The user is moving pages and sections around.
    pub arranging: bool,
    /// The settings could not be written to their file.
    pub save_failed: bool,
    /// VRX could not read all of its settings, and began with new ones there. This file has
    /// the old ones.
    pub lost_settings: Option<String>,
    /// The computer would not let VRX open with it, or stop that.
    pub start_refused: bool,
    /// The computer's own theme, and whether it asks for less motion.
    pub system_mode: Mode,
    /// What the bar at the top of the window is on Windows.
    pub title_bar: Mode,
    pub system_reduces_motion: bool,
    /// Which change took over the settings of a backup, and from which restore they are.
    /// Until that is in their file, the history keeps them.
    unsettled: Option<(u64, u64)>,
    file: Option<SettingsFile>,
    /// What the settings said about friends when VRX started.
    pub known: Known,
    /// Nothing is saved until VRX knows whether it was cut off in the middle of a
    /// restore. New settings would look as if the user had deleted everything.
    is_holding: bool,
    /// How many times the settings changed. It numbers their saves.
    changes: u64,
    /// A save that is about to happen. A newer one takes its place.
    saving: Task<()>,
    /// What a friend did is on its way from the file. Only the last one asked for
    /// arrives.
    looking_back: Task<()>,
}

impl Global for Store {}

/// How long changes gather before they are written.
const SAVE_AFTER: Duration = Duration::from_secs(1);
/// How long something said stays.
const SAID_FOR: Duration = Duration::from_secs(5);

/// What a VRX is made of: the real one, or one that pretends.
pub struct Parts {
    pub accounts: Accounts,
    pub history: History,
    pub pictures: Pictures,
    pub background: Background,
    pub backups: Backups,
    pub updates: Updates,
    pub computer: Arc<dyn Computer>,
    pub loaded: Loaded,
    /// Without one, no setting is ever saved.
    pub file: Option<SettingsFile>,
}

impl Store {
    pub fn new(parts: Parts) -> Self {
        let Parts {
            accounts,
            history,
            pictures,
            background,
            backups,
            mut updates,
            computer,
            loaded,
            file,
        } = parts;
        let Loaded {
            settings,
            known,
            unread,
        } = loaded;
        updates.begin_with(settings.channel, settings.updates_itself);
        Self {
            data: Data::default(),
            accounts,
            links: Links::default(),
            asks: Asks::default(),
            acts: Acts::default(),
            account_notes: AccountNotes::default(),
            play: Play::default(),
            history,
            pictures,
            background,
            backups,
            updates,
            computer,
            tray: None,
            misses_icon: Task::ready(()),
            wishes: None,
            window: None,
            is_put_away: false,
            leaving: None,
            told: BTreeSet::new(),
            stays_for_that: false,
            setup: (!settings.is_set_up).then_some(SetupStep::Welcome),
            settings,
            page: PageId::Dashboard,
            tab: SettingsTab::Appearance,
            list: Some(WorldList::Popular),
            searching: None,
            friend_search: String::new(),
            details: None,
            unfolded: BTreeSet::new(),
            popup: None,
            editing: None,
            said: None,
            choosing: None,
            asked_at: Point::default(),
            asked_about: None,
            arranging: false,
            save_failed: false,
            lost_settings: unread,
            known,
            is_holding: false,
            start_refused: false,
            system_mode: Mode::Dark,
            title_bar: Mode::Dark,
            system_reduces_motion: false,
            unsettled: None,
            file,
            changes: 0,
            saving: Task::ready(()),
            looking_back: Task::ready(()),
        }
    }

    pub fn of(cx: &App) -> &Self {
        cx.global::<Self>()
    }

    /// Whether the window is there and not put away.
    pub const fn is_seen(&self) -> bool {
        self.window.is_some() && !self.is_put_away
    }

    /// Changes something and redraws every window.
    pub fn change(cx: &mut App, change: impl FnOnce(&mut Self)) {
        cx.update_global(|store: &mut Self, _| change(store));
        cx.refresh_windows();
    }

    /// The same for a change of what is on screen, which may need something new
    /// from the platforms.
    pub fn show(cx: &mut App, change: impl FnOnce(&mut Self)) {
        Self::change(cx, change);
        Asks::look_after(cx);
    }

    pub fn go(cx: &mut App, page: PageId) {
        Self::show(cx, |store| {
            if store.page != page {
                store.asks.turn_page();
            }
            store.page = page;
            store.close_details();
            store.searching = None;
            store.leave_setup();
        });
    }

    /// Goes to a step of the first-time setup. `None` ends it, and VRX opens.
    pub fn set_up(cx: &mut App, step: Option<SetupStep>) {
        if step.is_none() {
            Self::change_settings(cx, |settings| settings.is_set_up = true);
            Self::go(cx, PageId::Dashboard);
        }
        Self::show(cx, |store| {
            store.close_details();
            store.close_popup();
            store.arranging = false;
            // Everything on the page behind it comes on screen after that.
            store.asks.turn_page();
            store.setup = step;
        });
    }

    /// Whoever went through the setup before can go somewhere else in the middle of it.
    fn leave_setup(&mut self) {
        if self.settings.is_set_up {
            self.setup = None;
        }
    }

    /// Where the user signs in.
    pub fn go_to_accounts(cx: &mut App) {
        Self::go_to(cx, SettingsTab::Accounts);
    }

    /// Opens one part of the settings.
    pub fn go_to(cx: &mut App, tab: SettingsTab) {
        Self::go(cx, PageId::Settings);
        Self::change(cx, |store| store.tab = tab);
    }

    /// Nothing opens over the setup of somebody who sees VRX for the first time.
    pub fn open(cx: &mut App, details: Details) {
        Self::show(cx, |store| {
            store.leave_setup();
            if store.setup.is_none() {
                store.close_details();
                store.details = Some(details);
                store.choosing = None;
            }
        });
    }

    /// Unfolds a part of somebody's details, or folds it away.
    pub fn unfold(cx: &mut App, who: Key, part: Part) {
        Self::show(cx, |store| {
            let which = (who, part);
            if !store.unfolded.remove(&which) {
                store.unfolded.insert(which);
            }
        });
    }

    /// The group a room belongs to, by the id that its name can be asked for with.
    pub fn host_id(&self, platform: Platform, room: &str) -> Option<String> {
        self.accounts.adapter(platform)?.host_id(room)
    }

    /// The group a room belongs to, as far as VRX knows it.
    pub fn host(&self, world: &Key, room: &str) -> Option<&Mark> {
        let said = (self.data.room(world, room)).and_then(|room| room.group.as_ref());
        said.or_else(|| {
            let (platform, _) = world.split()?;
            let id = self.host_id(platform, room)?;
            self.data.hosts.get(&Key::new(platform, &id))
        })
    }

    pub fn is_unfolded(&self, who: &Key, part: Part) -> bool {
        self.unfolded.contains(&(who.clone(), part))
    }

    /// Whatever was typed in it goes with it. Says whether there was one.
    fn close_popup(&mut self) -> bool {
        self.editing = None;
        self.popup.take().is_some()
    }

    /// Closes whatever is on top.
    pub fn close_top(cx: &mut App) {
        Self::show(cx, |store| {
            if store.choosing.take().is_none() && !store.close_popup() {
                store.close_details();
            }
        });
    }

    /// The same, and ends moving things around when nothing is on top.
    pub fn escape(cx: &mut App) {
        let store = Self::of(cx);
        if store.holds_typed(cx) {
            return;
        }
        let is_open = store.choosing.is_some() || store.popup.is_some() || store.details.is_some();
        if is_open {
            Self::close_top(cx);
        } else {
            Self::arrange(cx, false);
        }
    }

    /// Whether the popup that is open has something in it that would be lost.
    fn holds_typed(&self, cx: &App) -> bool {
        let is_open = matches!(self.popup, Some(Popup::EditProfile(_)));
        let mut editing = self.editing.iter().filter(|_| is_open);
        editing.any(|popup| !popup.read(cx).can_go(cx))
    }

    pub fn ask(cx: &mut App, popup: Popup) {
        Self::show(cx, |store| {
            store.close_popup();
            store.popup = Some(popup);
        });
    }

    /// Turns do not disturb on or off.
    pub fn be_quiet(cx: &mut App, quiet: Option<Quiet>) {
        Self::choose(cx, None);
        Self::change_settings(cx, |settings| settings.quiet = quiet);
    }

    /// Opens a few choices, or closes them.
    pub fn choose(cx: &mut App, choosing: Option<Choosing>) {
        Self::change(cx, |store| store.choosing = choosing);
    }

    /// Shows only things from this platform on every page, or from all of them.
    pub fn show_only(cx: &mut App, only: Option<Platform>) {
        Self::change_settings(cx, |settings| settings.only = only);
    }

    /// Offers to move things around, where the pointer is, and to change the section it
    /// is on.
    pub fn offer_order(cx: &mut App, at: Point<Pixels>, about: Option<arrange::PointedAt>) {
        if !Self::of(cx).settings.quick_reorder {
            return;
        }
        Self::change(cx, |store| {
            store.asked_at = at;
            store.asked_about = about;
            store.choosing = Some(Choosing::Order);
        });
    }

    /// Starts moving things around, or ends it.
    pub fn arrange(cx: &mut App, arranging: bool) {
        Self::show(cx, |store| {
            store.choosing = None;
            store.arranging = arranging;
            if arranging {
                store.close_details();
            }
        });
    }

    /// Says something for a moment.
    pub fn say(cx: &mut App, words: impl Into<String>) {
        let goes = cx.spawn(async move |cx| {
            cx.background_executor().timer(SAID_FOR).await;
            cx.update(|cx| Self::change(cx, |store| store.said = None));
        });
        let said = Said {
            words: words.into(),
            _goes: goes,
        };
        Self::change(cx, |store| store.said = Some(said));
    }

    /// Puts words where the user can paste them from.
    pub fn copy(cx: &mut App, words: String) {
        cx.write_to_clipboard(ClipboardItem::new_string(words));
        let copied = cx.global::<Ui>().say(COPIED);
        Self::say(cx, copied);
    }

    /// The computer may open VRX although the settings do not say so: they are new, and what
    /// VRX 1 left there opens this one, too. What the computer does counts.
    pub fn follow_computer(cx: &mut App) {
        let store = Self::of(cx);
        let knows = store.settings.with_computer != WithComputer::Nothing;
        if !knows && store.computer.starts_vrx() == Some(true) {
            Self::change_settings(cx, |settings| settings.with_computer = WithComputer::Opens);
        }
    }

    /// Whether VRX opens with the computer from now on, and how.
    pub fn start_with_computer(cx: &mut App, how: WithComputer) {
        let starts = how != WithComputer::Nothing;
        let computer = Self::of(cx).computer.clone();
        let worked = computer.start_vrx(starts);
        cx.global_mut::<Self>().start_refused = !worked;
        // What did not work leaves things as they were.
        Self::change_settings(cx, |settings| {
            if worked {
                settings.with_computer = how;
            }
        });
    }

    /// Goes to a world, asking first when the user wants that.
    pub fn join(cx: &mut App, to: Destination) {
        let settings = &Self::of(cx).settings;
        let can_ask = to.platform().supports(Feature::LaunchMode);
        let asks_mode = can_ask && settings.join_in == JoinIn::Ask;
        let in_vr = settings.join_in == JoinIn::Vr;
        if settings.ask_before_joining && settings.allow_joining {
            Play::look(cx, to.platform());
            let explains = false;
            Self::ask(
                cx,
                Popup::Join {
                    to,
                    in_vr,
                    explains,
                },
            );
        } else {
            let promised = if asks_mode {
                Promised::NotHow
            } else {
                Promised::Nothing
            };
            Play::join(cx, &to, in_vr, promised);
        }
    }

    /// Asks to join the first friend who can be joined, for a picture of the
    /// question.
    #[cfg(feature = "pretend")]
    pub fn join_first_friend(cx: &mut App) {
        let friends = Self::of(cx).data.friends().values();
        let joinable = friends
            .filter_map(|friend| Some(Destination::friend(friend, friend.joinable_place()?)))
            .next();
        if let Some(destination) = joinable {
            Self::join(cx, destination);
        }
    }

    /// Shows what a friend did, on all of their accounts.
    pub fn show_history(cx: &mut App, of: Key) {
        let store = Self::of(cx);
        let person = store.data.person(&of, cx.global::<Ui>());
        let accounts: Vec<Key> = match person {
            Some(person) => person.accounts().iter().map(Key::of).collect(),
            None => vec![of.clone()],
        };
        let owners: Vec<_> = accounts.iter().map(|key| store.keeper(key)).collect();
        let on_file = accounts.iter().filter_map(|key| {
            let (platform, id) = key.split()?;
            let owner = store.links.owner(platform)?;
            let wanted = Wanted {
                friend: Some(id.to_owned()),
                ..Wanted::default()
            };
            let facts = store.history.facts(cx, &owner, id);
            Some((
                platform,
                store.history.entries(cx, &owner, wanted, PAGE),
                facts,
            ))
        });
        let on_file: Vec<_> = on_file.collect();
        let deletions = store.history.deletions();
        let popup = Popup::History {
            of: of.clone(),
            told: None,
            all_names: false,
        };
        Self::ask(cx, popup);
        let looking_back = cx.spawn(async move |cx| {
            let mut found = Told::default();
            for (platform, entries, facts) in on_file {
                match (entries.await, facts.await) {
                    (Some(entries), Some(facts)) => {
                        found.entries.extend(entries);
                        found.facts.push((platform, facts));
                    }
                    (entries, _) => {
                        found.entries.extend(entries.into_iter().flatten());
                        found.is_partial = true;
                    }
                }
            }
            cx.update(|cx| {
                let store = Self::of(cx);
                if store.history.deletions() != deletions {
                    // Some of these may be deleted by now.
                    let is_open = |popup: &Popup| matches!(popup, Popup::History { of: open, .. } if *open == of);
                    if store.popup.as_ref().is_some_and(is_open) {
                        Self::show_history(cx, of);
                    }
                    return;
                }
                Self::change(cx, |store| {
                    // Somebody else may be signed in by now.
                    if !accounts.iter().map(|key| store.keeper(key)).eq(owners) {
                        return;
                    }
                    let is_theirs = |entry: &&Entry| {
                        let event = &entry.event;
                        accounts.contains(&Key::new(event.platform, &event.friend_id))
                    };
                    // What is not saved is only here.
                    let entries = &mut found.entries;
                    entries.extend(store.data.events.iter().filter(is_theirs).cloned());
                    entries.sort_by_key(|entry| Reverse(entry.id));
                    entries.dedup_by_key(|entry| entry.id);
                    match &mut store.popup {
                        Some(Popup::History { of: open, told, .. }) if *open == of => {
                            *told = Some(found);
                        }
                        Some(_) | None => {}
                    }
                });
            });
        });
        cx.global_mut::<Self>().looking_back = looking_back;
    }

    /// Closes the details, with what is open in them.
    pub fn close_details(&mut self) {
        self.details = None;
        self.asks.leave_world();
        self.unfolded.clear();
        if matches!(self.choosing, Some(Choosing::Alerts | Choosing::Favorites)) {
            self.choosing = None;
        }
    }

    /// Whether something is open over the page.
    pub fn is_covered(&self) -> bool {
        self.popup.is_some() || self.details.is_some() || self.choosing.is_some()
    }

    /// Closes what is open about somebody's account, because it is going.
    pub fn close_of(&mut self, platform: Platform) {
        let is_theirs = |key: &Key| {
            let accounts = self.data.accounts_with(key);
            accounts.iter().any(|key| key.is_on(platform))
        };
        let closes = match &self.details {
            Some(Details::Person(key)) => is_theirs(key),
            Some(
                Details::Stranger(key)
                | Details::World(key)
                | Details::Room { world: key, .. }
                | Details::Group(key)
                | Details::Avatar(key),
            ) => key.is_on(platform),
            None => false,
        };
        let closes_popup = match &self.popup {
            Some(Popup::Join { to, .. }) => to.platform() == platform,
            Some(Popup::Identities(key) | Popup::History { of: key, .. }) => is_theirs(key),
            Some(Popup::Part { who: key, .. } | Popup::SetHome { world: key, .. }) => {
                key.is_on(platform)
            }
            Some(Popup::EditProfile(on)) => *on == platform,
            Some(
                Popup::ClearActivity(_)
                | Popup::KeepActivity { .. }
                | Popup::Backups
                | Popup::Restore(_)
                | Popup::SignOut(_)
                | Popup::About
                | Popup::Licenses,
            )
            | None => false,
        };
        if closes {
            self.close_details();
        }
        if closes_popup {
            self.close_popup();
        }
    }

    /// Closes what is open about a friend who is not one anymore. Whoever only went
    /// offline stays open.
    pub fn close_gone(&mut self, ui: &Ui) {
        let is_gone = |key: &Key| self.data.person(key, ui).is_none();
        let closes = matches!(&self.details, Some(Details::Person(key)) if is_gone(key));
        let closes_popup = self.friend_in_popup().is_some_and(is_gone);
        if closes {
            self.close_details();
        }
        if closes_popup {
            self.close_popup();
        }
    }

    /// Whom the popup is about, if it is about a friend.
    fn friend_in_popup(&self) -> Option<&Key> {
        match self.popup.as_ref()? {
            Popup::Identities(key)
            | Popup::History { of: key, .. }
            | Popup::Part {
                who: key,
                how: Parting::Unfriend,
                ..
            } => Some(key),
            Popup::Part { .. }
            | Popup::SetHome { .. }
            | Popup::EditProfile(_)
            | Popup::Join { .. }
            | Popup::ClearActivity(_)
            | Popup::KeepActivity { .. }
            | Popup::Backups
            | Popup::Restore(_)
            | Popup::SignOut(_)
            | Popup::About
            | Popup::Licenses => None,
        }
    }

    /// The account that the user keeps things about this friend or world on.
    /// `None` when nobody is signed in there.
    pub fn keeper(&self, key: &Key) -> Option<Key> {
        let (platform, _) = key.split()?;
        Some(self.links.owner(platform)?.key())
    }

    /// Whether this is the user's own account.
    pub fn is_me(&self, who: &Key) -> bool {
        self.keeper(who).as_ref() == Some(who)
    }

    /// What the user keeps on an account. `None` when that is nothing yet.
    pub fn personal(&self, account: &Key) -> Option<&Personal> {
        self.settings.personal.get(account)
    }

    /// This friend, as the user has them. `None` when nobody is signed in there.
    pub fn account_of(&self, friend: &Key) -> Option<Account> {
        Some(Account {
            mine: self.keeper(friend)?,
            friend: friend.clone(),
        })
    }

    /// What the user keeps about a friend, whichever of their accounts it is.
    pub fn kept(&self, friend: &Key) -> Kept {
        let account = self.account_of(friend);
        let kept = account.map(|account| self.settings.kept(&account));
        kept.unwrap_or_default()
    }

    /// Changes that, and saves it.
    pub fn keep(cx: &mut App, account: &Account, change: impl FnOnce(&mut Kept)) {
        Self::change_settings(cx, |settings| settings.keep(account, change));
    }

    /// Whether this friend has a star in VRX.
    pub fn is_starred(&self, friend: &Key) -> bool {
        let mine = self.keeper(friend).and_then(|it| self.personal(&it));
        mine.is_some_and(|mine| mine.starred.contains(friend))
    }

    /// Makes friends one person who are that, with the accounts that are signed in
    /// now.
    pub fn put_together(&mut self) {
        let is_in =
            |account: &Account| self.keeper(&account.friend).as_ref() == Some(&account.mine);
        let linked = self.settings.linked.iter().cloned();
        let linked = linked.filter_map(|mut linked| {
            linked.accounts.retain(is_in);
            (linked.accounts.len() > 1).then_some(linked)
        });
        let linked = linked.collect();
        self.data.link(linked);
    }

    /// Everyone with a star in VRX on the platforms that are on.
    pub fn starred(&self, ui: &Ui) -> BTreeSet<Key> {
        let owners = ui.platforms.iter();
        let owners = owners.filter_map(|platform| self.links.owner(platform));
        let mine = owners.filter_map(|owner| self.personal(&owner.key()));
        mine.flat_map(|mine| mine.starred.iter().cloned()).collect()
    }

    /// Changes what the user keeps on an account, and saves it.
    pub fn change_personal(cx: &mut App, account: &Key, change: impl FnOnce(&mut Personal)) {
        Self::change_settings(cx, |settings| settings.change_personal(account, change));
    }

    /// Forgets activity of one kind on the platforms that are showing, also from
    /// the file.
    pub fn clear_activity(cx: &mut App, kind: Kind) {
        let ui = cx.global::<Ui>().clone();
        // What it still would bring in would be there again.
        Self::of(cx).backups.stop_bringing();
        Self::change(cx, |store| {
            let last = store.links.next_number();
            for platform in ui.platforms.iter().filter(|one| ui.shows(*one)) {
                match store.links.owner(platform) {
                    Some(owner) if kind == Kind::Rooms => store.history.clear_stays(&owner),
                    Some(owner) => store.history.clear(&owner, last, |what| kind.has(what)),
                    None => {}
                }
            }
            let data = &mut store.data;
            data.clear(|event| ui.shows(event.platform) && kind.has(&event.what));
        });
        Self::catch_up(cx);
    }

    /// Tries again what could not be written to the history, and shows how that
    /// went.
    pub fn catch_up(cx: &App) {
        let tried = Self::of(cx).history.finish(cx);
        cx.spawn(async move |cx| {
            tried.await;
            cx.refresh();
        })
        .detach();
    }

    /// Changes how long activity is kept, and deletes what is older.
    pub fn keep_for(cx: &mut App, keep: KeepFor) {
        let store = Self::of(cx);
        let was_nothing = store.settings.keep_for == KeepFor::Session;
        if was_nothing {
            // Nothing from before is there, so it begins with what VRX has now.
            store.history.tidy(KeepFor::Session);
        }
        let is_shorter = keep.deletes(store.settings.keep_for);
        Self::change_settings(cx, |settings| settings.keep_for = keep);
        if is_shorter {
            // What it still would bring in may be too old now.
            Self::of(cx).backups.stop_bringing();
        }
        if keep == KeepFor::Session {
            // From here on it only has what happens until VRX closes.
            let data = &mut cx.global_mut::<Self>().data;
            data.clear(|_| true);
            data.goes_on.clear();
        }
        Self::tidy(cx);
        if was_nothing {
            Links::save_friends(cx);
            Links::save_entries(cx);
        }
        Links::follow_rooms(cx, Some(SystemTime::now()));
        Self::catch_up(cx);
        cx.refresh_windows();
    }

    /// While nothing is kept, nothing from before is to be seen, also when VRX was cut off
    /// before it deleted that. Goes before whatever reads the history.
    pub fn keep_nothing_from_before(cx: &App) {
        let store = Self::of(cx);
        if store.settings.keep_for == KeepFor::Session {
            store.history.tidy(KeepFor::Session);
        }
    }

    /// Hears of it when the history is damaged and VRX begins a new one.
    pub fn watch_history(cx: &App) {
        let set_aside = Self::of(cx).history.set_aside();
        cx.spawn(async move |cx| {
            while let Ok(file) = set_aside.recv().await {
                cx.update(|cx| Self::begin_history_anew(cx, file));
            }
        })
        .detach();
    }

    /// Says that the old history is in this `file` now, until the user has seen it, and
    /// gives the new one what VRX knows. Without its friends, the next start would find that
    /// everybody is new.
    fn begin_history_anew(cx: &mut App, file: String) {
        Self::of(cx).history.everything_changed();
        Backups::leave_the_old(cx);
        Self::change_settings(cx, |settings| {
            let is_seen = false;
            settings.history_began_anew = Some(BeganAnew { file, is_seen });
        });
        Links::save_friends(cx);
        Links::save_entries(cx);
        Links::follow_rooms_anew(cx, Some(SystemTime::now()));
    }

    /// What time it is, as whoever answered VRX last says it: a platform or GitHub.
    pub fn time(&self) -> Option<SystemTime> {
        let said = self.accounts.time().into_iter().chain(self.updates.time());
        let (at, said) = said.max_by_key(|(at, _)| *at)?;
        said.checked_add(at.elapsed())
    }

    /// Forgets what is too old to keep. This computer's clock can be wrong without anybody
    /// knowing, so it has no say in that.
    pub fn tidy(cx: &mut App) {
        let store = Self::of(cx);
        if store.settings.keep_for == KeepFor::Session {
            // Everything is too old, whatever time it is.
            return Self::tidy_by(cx, None);
        }
        let by = store.history.time_by(SystemTime::now(), store.time());
        cx.spawn(async move |cx| {
            let by = by.await;
            cx.update(|cx| Self::tidy_by(cx, by));
        })
        .detach();
    }

    fn tidy_by(cx: &mut App, by: Option<SystemTime>) {
        let store = Self::of(cx);
        let keep = store.settings.keep_for;
        store.history.tidy_by(keep, by);
        if let Some(oldest) = by.and_then(|by| oldest_kept(keep, by)) {
            let data = &mut cx.global_mut::<Self>().data;
            data.clear(|event| event.at < oldest);
        }
        Pictures::tidy(cx);
        Asks::tidy(cx);
        cx.refresh_windows();
    }

    /// Changes a setting, shows it and saves it.
    pub fn change_settings(cx: &mut App, change: impl FnOnce(&mut Settings)) {
        let switched = cx.update_global(|store: &mut Self, _| {
            let platforms = store.settings.platforms.clone();
            change(&mut store.settings);
            store.changes += 1;
            store.put_together();
            let switched = store.settings.platforms != platforms;
            if switched {
                // What is open may be from a platform that is off now.
                store.close_details();
                store.close_popup();
                store.backups.ended = None;
                // Nobody sees the filter while one platform is on, so a choice from before
                // that would come back as a surprise.
                let now = &store.settings.platforms;
                let stays =
                    |only: &Platform| now.contains(only) && now.len() > 1 && platforms.len() > 1;
                store.settings.only = store.settings.only.filter(stays);
            }
            switched
        });
        if switched {
            Accounts::follow_switches(cx);
        }
        account_notes::follow_settings(cx);
        Self::show_settings(cx);
        Self::save_soon(cx);
        Asks::look_after(cx);
        Play::watch_for_games(cx);
        Updates::follow_settings(cx);
    }

    /// Keeps where the window is. Nothing on screen depends on it.
    pub fn remember_window(cx: &mut App, size: (f32, f32), at: Option<WindowPlace>) {
        let store = cx.global_mut::<Self>();
        let settings = &mut store.settings;
        if settings.window == size && settings.window_at == at {
            return;
        }
        (settings.window, settings.window_at) = (size, at);
        store.changes += 1;
        Self::save_soon(cx);
    }

    /// Hands the settings to the pieces on screen.
    pub fn show_settings(cx: &mut App) {
        let store = Self::of(cx);
        let (settings, system) = (store.settings.clone(), store.system_mode);
        let reduce = match settings.motion {
            Motion::System => store.system_reduces_motion,
            Motion::Full => false,
            Motion::Reduced => true,
        };
        cx.set_reduce_motion(reduce);
        Ui::change(cx, |ui| settings.apply(ui, system));
    }

    /// Saves in a moment, so typing a note does not write a file per letter.
    fn save_soon(cx: &mut App) {
        let saving = cx.spawn(async move |cx| {
            cx.background_executor().timer(SAVE_AFTER).await;
            cx.update(Self::save).await;
        });
        cx.global_mut::<Self>().saving = saving;
    }

    /// Where the settings go from now on. The sample has no file by itself.
    #[cfg(feature = "pretend")]
    pub fn saves_to(&mut self, file: Option<SettingsFile>) {
        self.file = file;
    }

    /// Writes the settings as they are now, and says whether that worked. A VRX that
    /// has no file has them all the same.
    pub fn save(cx: &mut App) -> Task<bool> {
        let store = Self::of(cx);
        let Some(file) = store.file.clone() else {
            return Task::ready(true);
        };
        if store.is_holding {
            return Task::ready(false);
        }
        let (settings, number) = (store.settings.clone(), store.changes);
        let save = cx.background_spawn(async move { file.save(&settings, number) });
        cx.spawn(async move |cx| {
            let saved = save.await;
            cx.update(|cx| Self::has_saved(cx, saved, number))
        })
    }

    /// Goes on after that, and says whether it worked. When it did not, the log says why,
    /// once until it works again.
    fn has_saved(cx: &mut App, saved: io::Result<()>, number: u64) -> bool {
        let has_failed = saved.is_err();
        if Self::of(cx).save_failed != has_failed {
            Self::change(cx, |store| store.save_failed = has_failed);
            if let Err(error) = saved {
                logbook::write_why("The settings could not be saved", &error);
            }
        }
        if !has_failed {
            undone::forget(cx.global_mut::<Self>(), Undone::Settings);
            Self::settle(cx, number);
        }
        !has_failed
    }

    /// Whether a newer VRX saved the settings. This one keeps its hands off that file.
    pub fn has_newer_settings(&self) -> bool {
        self.file.as_ref().is_some_and(SettingsFile::is_newer)
    }

    /// Saves nothing from now on, or goes on with it.
    pub fn hold_saves(cx: &mut App, hold: bool) {
        let store = cx.global_mut::<Self>();
        store.is_holding = hold;
        if !hold && store.changes > 0 {
            Self::save_soon(cx);
        }
    }

    /// The history can forget the settings of a backup once they are in their own file.
    fn settle(cx: &mut App, saved: u64) {
        let store = cx.global_mut::<Self>();
        let is_saved = store.unsettled.take_if(|(change, _)| *change <= saved);
        if let Some((_, number)) = is_saved {
            store.history.settled(number);
        }
    }

    /// Goes on with what the settings of a backup say about friends.
    pub fn take_over(cx: &mut App, left: Unsettled) {
        // Whoever is open may be linked with others now. Nobody pressed to see those,
        // so that would ask the platforms about them for nothing.
        let store = cx.global_mut::<Self>();
        store.close_details();
        if store.friend_in_popup().is_some() {
            store.close_popup();
        }
        let number = left.number;
        Self::change_settings(cx, |all| {
            all.keep_about_friends(left.settings, &left.before);
            all.restored = number;
        });
        let store = cx.global_mut::<Self>();
        store.unsettled = Some((store.changes, number));
    }

    /// Saves everything that is not saved yet, for when VRX closes. Done when the history
    /// is, too.
    pub fn finish(cx: &mut App) -> Task<Option<()>> {
        Self::save_now(cx);
        Self::of(cx).history.finish(cx)
    }

    /// Saves the settings that are not saved yet.
    pub fn save_now(cx: &mut App) {
        let store = Self::of(cx);
        if store.is_holding {
            return;
        }
        let changes = store.changes;
        let save = |file: &SettingsFile| file.save(&store.settings, changes);
        if let Some(saved) = store.file.as_ref().map(save) {
            Self::has_saved(cx, saved, changes);
        }
    }
}
