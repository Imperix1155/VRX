//! What VRX tells the user with the computer's own notifications: that friends come
//! and go, where they gather, and what comes into the inbox.
//!
//! Every alert is off until the user turns it on. None of them asks a platform for
//! anything: they only say what the live connection said.

use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    time::{Duration, Instant},
};

use gpui::{App, Task};
use serde::{Deserialize, Serialize};
use vrx_core::{Event, Happening, InboxItem, Platform, Presence, Request, UserStatus, Whereabouts};
use vrx_platforms::LooksUp;
use vrx_ui::{
    Ui,
    labels::{Words, words},
};

use crate::{
    data::{Entry, Key},
    link::Links,
    live::room,
    start::show_window,
    store::{Details, PageId, Store},
    words::sender,
};

/// At most this many alerts of one kind come from a platform in a while. What is
/// more than that is on the pages.
const AT_ONCE: usize = 3;
const FRIENDS_ALERT_AGAIN_AFTER: Duration = Duration::from_secs(10);
const INBOX_ALERTS_AGAIN_AFTER: Duration = Duration::from_secs(60);
/// What comes into the inbox right after VRX connected waited there already, on a
/// platform that repeats it.
pub const INBOX_SETTLES_FOR: Duration = Duration::from_secs(10);
/// How long an alert waits for the name of a world.
const NAMED_WITHIN: Duration = Duration::from_secs(10);

const ONLINE: Words = words("Friend Online", "フレンドがオンライン");
const CAME_ONLINE: Words = words("{name} came online", "{name}がオンラインになりました");
const WORLD: Words = words("Friend Joined a World", "フレンドがワールドに参加");
const JOINED: Words = words("{name} joined {world}", "{name}が{world}に参加しました");
const JOINED_A_WORLD: Words = words("{name} joined a world", "{name}がワールドに参加しました");
const OFFLINE: Words = words("Friend Offline", "フレンドがオフライン");
const WENT_OFFLINE: Words = words("{name} went offline", "{name}がオフラインになりました");
const GATHERING: Words = words("Friends Gathering", "フレンドが集まっています");
const ALONE: Words = words(
    "1 friend is in {world} — join them?",
    "{world}にフレンドが1人います — 参加しますか？",
);
const ALONE_SOMEWHERE: Words = words(
    "1 friend is in an instance — join them?",
    "フレンドが1人インスタンスにいます — 参加しますか？",
);
const TOGETHER: Words = words(
    "{count} friends are together in {world} — join them?",
    "{world}にフレンドが{count}人集まっています — 参加しますか？",
);
const TOGETHER_SOMEWHERE: Words = words(
    "{count} friends are in the same instance — join them?",
    "同じインスタンスにフレンドが{count}人集まっています — 参加しますか？",
);
const INVITE: Words = words("Invite", "招待");
const INVITED_TO: Words = words(
    "{name} invited you to {world}",
    "{name}から{world}への招待が届きました",
);
const INVITED: Words = words("{name} invited you", "{name}から招待が届きました");
const ASKS: Words = words("Invite Request", "招待リクエスト");
const ASKS_FOR_INVITE: Words = words(
    "{name} asked you for an invite",
    "{name}が招待を求めています",
);
const FRIEND_REQUEST: Words = words("Friend Request", "フレンドリクエスト");
const SENT_REQUEST: Words = words(
    "{name} sent you a friend request",
    "{name}からフレンドリクエストが届きました",
);
const TEST: Words = words("VRX", "VRX");
const TEST_WORKS_IN_VR: Words = words("Alerts in VR are working.", "VRでの通知が届いています。");
const SENT_TO_VR: Words = words(
    "Sent. Is XSOverlay open?",
    "送信しました。XSOverlayは起動中ですか？",
);
const NOT_SENT: Words = words("Couldn’t send.", "送信できませんでした。");
const TEST_WORKS: Words = words(
    "Alerts work. This is what they look like.",
    "通知は正常に動作しています。通知はこのように表示されます。",
);

/// What VRX can alert about. The settings hold these names.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum AlertKind {
    Online,
    World,
    Offline,
    Hot,
    /// An invite, or somebody who asks for one.
    Invite,
    FriendRequest,
}

impl AlertKind {
    /// The ones about what one friend does. Only these depend on who that is.
    pub const OF_A_FRIEND: [Self; 3] = [Self::Online, Self::World, Self::Offline];
    /// The ones that are the same whoever it is about.
    pub const OTHERS: [Self; 3] = [Self::Hot, Self::Invite, Self::FriendRequest];
}

/// Which friends alert the user.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum WhoAlerts {
    Everyone,
    Picked,
}

/// One alert, in words.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Alert {
    pub about: About,
    pub title: String,
    pub says: String,
}

/// What an alert is about, which is what pressing it opens. A newer alert about the
/// same takes the place of the older one.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum About {
    Friend(Key),
    /// An instance, by the name VRX has for it.
    Room(Platform, String),
    /// Something from this person.
    Inbox(Key),
    Nothing,
}

impl About {
    /// The same as one word, for the computer to keep.
    pub fn tag(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }

    pub fn of_tag(tag: &str) -> Option<Self> {
        serde_json::from_str(tag).ok()
    }
}

/// Puts each value where its name is. What a value says itself stays as it is.
fn say(ui: &Ui, words: Words, values: &[(&str, &str)]) -> String {
    let pieces = ui.say(words).split(['{', '}']).enumerate();
    let pieces = pieces.map(|(index, piece)| {
        // Every second one is the name of a value.
        let value = values.iter().find(|(name, _)| *name == piece);
        value
            .filter(|_| index % 2 == 1)
            .map_or(piece, |(_, value)| value)
    });
    pieces.collect()
}

/// Whether this friend can alert about this, when nothing mutes it.
pub fn can_alert(store: &Store, friend: &Key, kind: AlertKind) -> bool {
    let kept = store.kept(friend);
    let settings = &store.settings;
    let is_one = kept.is_picked || settings.who_alerts == WhoAlerts::Everyone;
    settings.alerts.contains(&kind) && is_one && !kept.alerts_off.contains(&kind)
}

/// Whether this friend alerts about this right now.
fn alerts(store: &Store, friend: &Key, kind: AlertKind) -> bool {
    can_alert(store, friend, kind) && (store.kept(friend).gets_through || !is_muted(store))
}

/// Whether something mutes every alert.
pub fn is_muted(store: &Store) -> bool {
    let quiet = store.settings.quiet;
    let says_so = |status| matches!(status, UserStatus::AskMe | UserStatus::Busy);
    quiet.is_some_and(|quiet| !quiet.is_over())
        || store.settings.quiet_with_status && store.links.my_statuses().any(says_so)
}

/// Whether instances that get hot alert the user right now.
fn tells_hot(store: &Store) -> bool {
    store.settings.alerts.contains(&AlertKind::Hot) && !is_muted(store)
}

/// When something happened lately, so that it does not happen too often.
#[derive(Default)]
struct Lately(VecDeque<Instant>);

impl Lately {
    /// Whether there is room for one more. If so, it counts.
    fn takes(&mut self, now: Instant, again_after: Duration) -> bool {
        self.0
            .retain(|at| now.saturating_duration_since(*at) < again_after);
        let has_room = self.0.len() < AT_ONCE;
        if has_room {
            self.0.push_back(now);
        }
        has_room
    }
}

/// A friend in a world that has no name yet.
struct Unnamed {
    friend: Key,
    name: String,
    /// The instance, as [`room`] names it.
    room: String,
    /// They came online with it.
    came_online: bool,
    since: Instant,
    _gives_up: Task<()>,
}

/// An instance that got hot, until the user hears about it or friends went on.
struct NewlyHot {
    /// The instance, as [`room`] names it.
    room: String,
    since: Instant,
    _gives_up: Task<()>,
}

/// What one account's alerts depend on. It goes with its link.
#[derive(Default)]
pub struct Watch {
    inbox_repeats_since: Option<Instant>,
    lately: BTreeMap<AlertKind, Lately>,
    inbox_lately: Lately,
    /// Who sent something to the inbox lately.
    senders: HashMap<String, Instant>,
    /// The instance each friend was seen in last, as long as they are in the game.
    seen_in: HashMap<String, String>,
    /// The instances with enough friends in them.
    hot: HashSet<String>,
    newly_hot: Vec<NewlyHot>,
    unnamed: Vec<Unnamed>,
}

/// What came in at once.
pub struct New<'a> {
    pub entries: &'a [Entry],
    pub inbox: Vec<InboxItem>,
    pub fresh: Fresh,
}

/// Which of it just happened. The rest is only what VRX learns now, and may have been
/// so for hours.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Fresh {
    /// What friends did.
    pub news: bool,
    /// Who is in an instance together. That depends on friends who did nothing, too.
    pub rooms: bool,
}

/// Alerts about what came in, as far as the user wants that. Call it after the data
/// has it, always, so that it is known what is new the next time.
pub fn tell(cx: &mut App, platform: Platform, new: New<'_>) {
    let now = cx.background_executor().now();
    let Some(mut watch) = Links::take_watch(cx, platform) else {
        return;
    };
    let ui = cx.global::<Ui>();
    let store = Store::of(cx);
    let mut alerts = Vec::new();
    let entries = if new.fresh.news { new.entries } else { &[] };
    for did in what_changed(entries) {
        // Whatever waited to be said about them is older.
        let friend = Key::new(platform, &did.event.friend_id);
        watch.unnamed.retain(|one| one.friend != friend);
        match watch.friend_did(&did, now, store, ui) {
            Told::Now(alert) => alerts.push(alert),
            Told::WhenNamed(mut unnamed) => {
                unnamed._gives_up = gives_up(cx, platform);
                watch.unnamed.push(unnamed);
            }
            Told::Nothing => {}
        }
    }
    for room in watch.gathered(platform, new.fresh, store) {
        // One that waits already gets no more time.
        if !watch.newly_hot.iter().any(|one| one.room == room) {
            watch.newly_hot.push(NewlyHot {
                room,
                since: now,
                _gives_up: gives_up(cx, platform),
            });
        }
    }
    alerts.extend(watch.tell_hot(platform, now, store, ui));
    let items = new.inbox.iter();
    alerts.extend(items.filter_map(|item| watch.arrived(item, now, store, ui)));
    Links::give_watch(cx, platform, watch);
    for alert in alerts {
        show(cx, &alert);
    }
}

/// What waits for the name of a world looks again when that would have come by now.
fn gives_up(cx: &App, platform: Platform) -> Task<()> {
    cx.spawn(async move |cx| {
        cx.background_executor().timer(NAMED_WITHIN).await;
        cx.update(|cx| tell_named(cx, platform));
    })
}

/// Alerts about friends whose world has a name now, or will not get one.
pub fn tell_named(cx: &mut App, platform: Platform) {
    let now = cx.background_executor().now();
    let Some(mut watch) = Links::take_watch(cx, platform) else {
        return;
    };
    let ui = cx.global::<Ui>();
    let store = Store::of(cx);
    let mut alerts = Vec::new();
    for unnamed in std::mem::take(&mut watch.unnamed) {
        match unnamed.look_again(now, store, ui) {
            None => watch.unnamed.push(unnamed),
            Some(Some((kind, alert))) if watch.takes(kind, now) => alerts.push(alert),
            Some(_) => {}
        }
    }
    alerts.extend(watch.tell_hot(platform, now, store, ui));
    Links::give_watch(cx, platform, watch);
    for alert in alerts {
        show(cx, &alert);
    }
}

/// What a friend did, out of everything that came in at once.
struct Did<'a> {
    /// The last thing.
    event: &'a Event,
    /// They were offline before all of it.
    was_offline: bool,
}

/// Who came, moved or went. Whatever came at once is one thing, so that somebody who
/// goes through two worlds only alerts about where they are.
fn what_changed(entries: &[Entry]) -> Vec<Did<'_>> {
    let mut all: Vec<Did<'_>> = Vec::new();
    for Entry { event, .. } in entries {
        let was_offline = match &event.what {
            Happening::Online(_) => true,
            Happening::World(_) | Happening::Offline => false,
            Happening::Renamed(_) | Happening::Added | Happening::Removed => continue,
        };
        let is_theirs = |did: &Did<'_>| did.event.friend_id == event.friend_id;
        let before = all
            .iter()
            .position(is_theirs)
            .map(|index| all.remove(index));
        all.push(Did {
            event,
            was_offline: before.map_or(was_offline, |before| before.was_offline),
        });
    }
    all
}

/// What becomes of something a friend did.
enum Told {
    Now(Alert),
    WhenNamed(Unnamed),
    Nothing,
}

impl Watch {
    /// A new connection is about to say what waits in the inbox already.
    pub fn hears_inbox_again(&mut self, now: Instant) {
        self.inbox_repeats_since = Some(now);
    }

    fn takes(&mut self, kind: AlertKind, now: Instant) -> bool {
        let lately = self.lately.entry(kind).or_default();
        lately.takes(now, FRIENDS_ALERT_AGAIN_AFTER)
    }

    fn friend_did(&mut self, did: &Did<'_>, now: Instant, store: &Store, ui: &Ui) -> Told {
        let event = did.event;
        let friend = Key::new(event.platform, &event.friend_id);
        let name = store.data.name_of(&friend, &event.name).to_owned();
        let mut tells = |kind| alerts(store, &friend, kind) && self.takes(kind, now);
        if event.what == Happening::Offline {
            if did.was_offline || !tells(AlertKind::Offline) {
                return Told::Nothing;
            }
            let alert = about_friend(friend, OFFLINE, WENT_OFFLINE, &name, "", ui);
            return Told::Now(alert);
        }
        // Where they are now, and only if they show it now: that can be another
        // place than what happened first says. It says that they are online, too.
        match room_of(store, &friend) {
            Some((room, "")) if alerts(store, &friend, AlertKind::World) => {
                return Told::WhenNamed(Unnamed {
                    friend,
                    name,
                    room,
                    came_online: did.was_offline,
                    since: now,
                    _gives_up: Task::ready(()),
                });
            }
            Some((_, world)) if !world.is_empty() && tells(AlertKind::World) => {
                return Told::Now(joined(friend, &name, world, ui));
            }
            Some(_) | None => {}
        }
        if did.was_offline && tells(AlertKind::Online) {
            Told::Now(came(friend, &name, ui))
        } else {
            Told::Nothing
        }
    }

    /// Looks where friends are now, and gives back the instances that just got hot, if the
    /// user wants to hear about that.
    fn gathered(&mut self, platform: Platform, fresh: Fresh, store: &Store) -> Vec<String> {
        struct Gathering {
            friends: u32,
            /// Somebody in it was somewhere else before.
            somebody_came: bool,
        }
        let Some(looks_up) = store.links.looks_up(platform) else {
            return Vec::new();
        };
        let friends = store.data.friends().values();
        let mut rooms: BTreeMap<String, Gathering> = BTreeMap::new();
        let mut seen_in = HashMap::new();
        for friend in friends.filter(|friend| friend.platform == platform) {
            let before = self.seen_in.remove(&friend.id);
            let Whereabouts::At(place) = friend.whereabouts() else {
                // Between two worlds they are nowhere for a moment.
                let is_on_the_way = friend.presence == Presence::InGame;
                let before = before.filter(|_| is_on_the_way);
                seen_in.extend(before.map(|room| (friend.id.clone(), room)));
                continue;
            };
            let room = room(place, looks_up);
            let came = before.as_ref() != Some(&room);
            seen_in.insert(friend.id.clone(), room.clone());
            let gathering = rooms.entry(room).or_insert(Gathering {
                friends: 0,
                somebody_came: false,
            });
            gathering.friends += 1;
            gathering.somebody_came |= came;
        }
        self.seen_in = seen_in;
        rooms.retain(|_, gathering| gathering.friends >= store.settings.hot_least);
        let hot = rooms.keys().cloned().collect();
        let before = std::mem::replace(&mut self.hot, hot);
        if !fresh.rooms || !tells_hot(store) {
            return Vec::new();
        }
        let new = rooms.into_iter().filter(|(room, gathering)| {
            // The same friends back in the same room are nothing new.
            gathering.somebody_came && !before.contains(room)
        });
        new.map(|(room, _)| room).collect()
    }

    /// Alerts about instances that got hot, as soon as their world has a name, or when it
    /// will not get one. How many friends are there is counted now.
    fn tell_hot(&mut self, platform: Platform, now: Instant, store: &Store, ui: &Ui) -> Vec<Alert> {
        let mut alerts = Vec::new();
        for one in std::mem::take(&mut self.newly_hot) {
            let friends = store.data.friends().keys();
            let places = friends.filter(|key| key.is_on(platform));
            let places = places.filter_map(|key| room_of(store, key));
            let here = places.filter(|(room, _)| *room == one.room);
            let worlds: Vec<&str> = here.map(|(_, world)| world).collect();
            let world = worlds.iter().find(|world| !world.is_empty());
            let is_hot = u32::try_from(worlds.len()).is_ok_and(|it| it >= store.settings.hot_least);
            let gave_up = now.saturating_duration_since(one.since) >= NAMED_WITHIN;
            if !gave_up && (world.is_none() || !is_hot) {
                // Somebody can be between two worlds for a moment.
                self.newly_hot.push(one);
                continue;
            }
            if !is_hot || !tells_hot(store) || !self.takes(AlertKind::Hot, now) {
                continue;
            }
            let says = match (worlds.len(), world) {
                (1, None) => ALONE_SOMEWHERE,
                (1, Some(_)) => ALONE,
                (_, None) => TOGETHER_SOMEWHERE,
                (_, Some(_)) => TOGETHER,
            };
            let world = world.copied().unwrap_or_default();
            let count = worlds.len().to_string();
            alerts.push(Alert {
                about: About::Room(platform, one.room),
                title: ui.say(GATHERING).to_owned(),
                says: say(ui, says, &[("count", &count), ("world", world)]),
            });
        }
        alerts
    }

    fn arrived(&mut self, item: &InboxItem, now: Instant, store: &Store, ui: &Ui) -> Option<Alert> {
        let passed = |since: Instant| now.saturating_duration_since(since);
        let settles = |since| passed(since) < INBOX_SETTLES_FOR;
        if self.inbox_repeats_since.is_some_and(settles) {
            return None;
        }
        let kind = match item.what {
            Request::Friend => AlertKind::FriendRequest,
            Request::Invite(_) | Request::AsksForInvite => AlertKind::Invite,
        };
        if !store.settings.alerts.contains(&kind) || is_muted(store) {
            return None;
        }
        self.senders
            .retain(|_, at| passed(*at) < INBOX_ALERTS_AGAIN_AFTER);
        if self.senders.contains_key(&item.from_id)
            || !self.inbox_lately.takes(now, INBOX_ALERTS_AGAIN_AFTER)
        {
            return None;
        }
        self.senders.insert(item.from_id.clone(), now);
        let world = match &item.what {
            Request::Invite(Some(place)) => place.world_name().unwrap_or_default(),
            Request::Invite(None) | Request::Friend | Request::AsksForInvite => "",
        };
        let (title, says) = match item.what {
            Request::Friend => (FRIEND_REQUEST, SENT_REQUEST),
            Request::AsksForInvite => (ASKS, ASKS_FOR_INVITE),
            Request::Invite(_) if world.is_empty() => (INVITE, INVITED),
            Request::Invite(_) => (INVITE, INVITED_TO),
        };
        let name = sender(ui, store, item);
        Some(Alert {
            about: About::Inbox(Key::new(item.platform, &item.from_id)),
            title: ui.say(title).to_owned(),
            says: say(ui, says, &[("name", name), ("world", world)]),
        })
    }
}

impl Unnamed {
    /// `None` while it still waits, and then the alert if there is one.
    fn look_again(
        &self,
        now: Instant,
        store: &Store,
        ui: &Ui,
    ) -> Option<Option<(AlertKind, Alert)>> {
        let Some(friend) = store.data.friend(&self.friend) else {
            return Some(None);
        };
        let gave_up = now.saturating_duration_since(self.since) >= NAMED_WITHIN;
        let alert = |kind, alert: &dyn Fn() -> Alert| {
            alerts(store, &self.friend, kind).then(|| (kind, alert()))
        };
        Some(match room_of(store, &self.friend) {
            Some((room, "")) if room == self.room && !gave_up => return None,
            Some((room, world)) if room == self.room => alert(AlertKind::World, &|| {
                joined(self.friend.clone(), &self.name, world, ui)
            }),
            // Wherever they went is an alert of its own.
            Some(_) => None,
            None if self.came_online && friend.presence != Presence::Offline => {
                alert(AlertKind::Online, &|| {
                    came(self.friend.clone(), &self.name, ui)
                })
            }
            None => None,
        })
    }
}

/// The instance a friend shows that they are in, and its world's name. That is empty
/// until VRX has it.
fn room_of<'a>(store: &'a Store, friend: &Key) -> Option<(String, &'a str)> {
    let friend = store.data.friend(friend)?;
    let looks_up: LooksUp = store.links.looks_up(friend.platform)?;
    match friend.whereabouts() {
        Whereabouts::At(place) => {
            let world = place.world_name().unwrap_or_default();
            Some((room(place, looks_up), world))
        }
        Whereabouts::Private | Whereabouts::Nowhere => None,
    }
}

fn about_friend(friend: Key, title: Words, says: Words, name: &str, world: &str, ui: &Ui) -> Alert {
    Alert {
        about: About::Friend(friend),
        title: ui.say(title).to_owned(),
        says: say(ui, says, &[("name", name), ("world", world)]),
    }
}

fn came(friend: Key, name: &str, ui: &Ui) -> Alert {
    about_friend(friend, ONLINE, CAME_ONLINE, name, "", ui)
}

fn joined(friend: Key, name: &str, world: &str, ui: &Ui) -> Alert {
    let says = if world.is_empty() {
        JOINED_A_WORLD
    } else {
        JOINED
    };
    about_friend(friend, WORLD, says, name, world, ui)
}

fn show(cx: &App, alert: &Alert) {
    let Store {
        computer, settings, ..
    } = Store::of(cx);
    computer.alert(alert, cx);
    if settings.alerts_in_vr {
        computer.alert_in_vr(alert, settings.in_vr_for);
    }
}

/// Shows an alert because the user wants to see one. Nothing mutes it.
pub fn show_test(cx: &App) {
    let ui = cx.global::<Ui>();
    let alert = Alert {
        about: About::Nothing,
        title: ui.say(TEST).to_owned(),
        says: ui.say(TEST_WORKS).to_owned(),
    };
    Store::of(cx).computer.alert(&alert, cx);
}

/// The same in the user's headset. XSOverlay does not answer, so VRX can only say
/// that it was sent.
pub fn show_test_in_vr(cx: &mut App) {
    let ui = cx.global::<Ui>();
    let alert = Alert {
        about: About::Nothing,
        title: "VRX".into(),
        says: ui.say(TEST_WORKS_IN_VR).to_owned(),
    };
    let Store {
        computer, settings, ..
    } = Store::of(cx);
    let is_sent = computer.alert_in_vr(&alert, settings.in_vr_for);
    let says = ui.say(if is_sent { SENT_TO_VR } else { NOT_SENT });
    Store::say(cx, says);
}

/// The user pressed an alert. Whatever it was about may be gone by now.
pub fn pressed(cx: &mut App, about: &About) {
    show_window(cx);
    let is_on = |platform: Platform| cx.global::<Ui>().platforms.contains(platform);
    match about {
        About::Friend(friend) => {
            let store = Store::of(cx);
            if store.data.person(friend, cx.global::<Ui>()).is_some() {
                Store::open(cx, Details::Person(friend.clone()));
            }
        }
        About::Room(platform, _) if is_on(*platform) => {
            stop_hiding(cx, *platform);
            Store::go(cx, PageId::Hot);
        }
        About::Inbox(from) => {
            if let Some((platform, _)) = from.split().filter(|(platform, _)| is_on(*platform)) {
                stop_hiding(cx, platform);
                Store::go(cx, PageId::Inbox);
            }
        }
        About::Room(..) | About::Nothing => {}
    }
}

/// Clears the filter at the top of the pages, if it leaves this platform out.
fn stop_hiding(cx: &mut App, platform: Platform) {
    if !cx.global::<Ui>().shows(platform) {
        Store::show_only(cx, None);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    };

    use gpui::TestAppContext;
    use vrx_core::{AccessTier, Friend, InboxItem, Place, Secret};
    use vrx_platforms::{News, Problem};

    use super::*;
    use crate::{
        accounts::Accounts,
        link::{cut_off, hear},
        linked::Kept,
        pretend::{self, PretendComputer},
        settings::Quiet,
        start::set_up_sample,
    };

    const PLATFORM: Platform = Platform::ALL[0];
    const HERE: Presence = Presence::InGame;

    struct Vrx {
        cx: TestAppContext,
        computer: Arc<PretendComputer>,
    }

    impl Drop for Vrx {
        /// What waits for the history has to end before the threads of a test do.
        fn drop(&mut self) {
            self.cx.update(|cx| {
                for window in cx.windows() {
                    window
                        .update(cx, |_, window, _| window.remove_window())
                        .ok();
                }
            });
            self.cx.run_until_parked();
            self.cx.update(|cx| drop(cx.remove_global::<Store>()));
            self.cx.run_until_parked();
        }
    }

    impl Vrx {
        /// Connected for a while, with these alerts on and friends of its own.
        fn with(kinds: impl IntoIterator<Item = AlertKind>) -> Self {
            let cx = TestAppContext::single();
            let (_, computer) = cx.update(|cx| set_up_sample(cx, true)).unwrap();
            cx.run_until_parked();
            let vrx = Self { cx, computer };
            vrx.set(|settings| {
                settings.alerts = kinds.into_iter().collect();
                settings.hot_least = 2;
            });
            let friends = ["ash", "bo", "cy", "di", "eve"];
            vrx.hear(friends.map(|name| News::Added(friend(name, Presence::Offline))));
            vrx.wait(60);
            assert_eq!(vrx.said(), [""; 0]);
            vrx
        }

        fn hear(&self, news: impl IntoIterator<Item = News>) {
            let news = news.into_iter().collect();
            self.cx.update(|cx| hear(cx, PLATFORM, news));
            self.cx.run_until_parked();
        }

        /// A friend is somewhere now.
        fn goes(&self, name: &str, place: Option<Place>) {
            self.hear([News::Friend(friend(name, HERE).in_place(place))]);
        }

        fn set(&self, change: impl FnOnce(&mut crate::settings::Settings)) {
            self.cx.update(|cx| Store::change_settings(cx, change));
        }

        /// Changes what the user keeps about a friend.
        fn keep(&self, name: &str, change: impl FnOnce(&mut Kept)) {
            let key = Key::new(PLATFORM, name);
            self.cx.update(|cx| {
                let account = Store::of(cx).account_of(&key).unwrap();
                Store::keep(cx, &account, change);
            });
        }

        fn wait(&self, seconds: u64) {
            self.cx
                .executor()
                .advance_clock(Duration::from_secs(seconds));
            self.cx.run_until_parked();
        }

        /// What the alerts since the last time said.
        fn said(&self) -> Vec<String> {
            let alerts = self.computer.alerts().into_iter();
            alerts.map(|alert| alert.says).collect()
        }
    }

    fn friend(name: &str, presence: Presence) -> Friend {
        let mut friend = Friend::new(PLATFORM, name.into(), name.into(), presence);
        friend.status = (presence != Presence::Offline).then_some(UserStatus::Online);
        friend
    }

    /// A room of a world that the sample has.
    fn room(name: &str) -> Option<Place> {
        world("wrld-aurora", name)
    }

    /// One that the platform knows, and VRX not yet.
    fn unknown_world(vrx: &Vrx) -> Option<Place> {
        let sample = crate::sample::sample().unwrap();
        let worlds = sample.worlds.iter().filter(|it| it.platform == PLATFORM);
        let mut places = worlds.map(|it| world(&it.id, "new"));
        vrx.cx.read(|cx| {
            let data = &Store::of(cx).data;
            let is_new = |place: &Option<Place>| {
                place
                    .as_ref()
                    .is_some_and(|it| !data.knows(it, LooksUp::Worlds))
            };
            places.find(is_new).unwrap()
        })
    }

    fn world(id: &str, room: &str) -> Option<Place> {
        Some(Place {
            world_id: id.into(),
            world: String::new(),
            instance_id: room.into(),
            access: AccessTier::Public.on(PLATFORM),
        })
    }

    fn item(id: &str, from: &str, what: Request) -> News {
        News::Inbox(InboxItem {
            platform: PLATFORM,
            id: id.into(),
            from: from.into(),
            from_id: from.into(),
            what,
            at: std::time::SystemTime::now(),
        })
    }

    #[test]
    fn nothing_alerts_until_the_user_wants_it() {
        let vrx = Vrx::with([]);
        vrx.goes("ash", room("a"));
        vrx.goes("bo", room("a"));
        vrx.hear([
            News::Offline("ash".into()),
            item("1", "cy", Request::Friend),
        ]);
        assert_eq!(vrx.said(), [""; 0]);
    }

    #[test]
    fn friends_who_come_move_and_go_alert_once() {
        let vrx = Vrx::with(AlertKind::OF_A_FRIEND);
        vrx.goes("ash", None);
        assert_eq!(vrx.said(), ["ash came online"]);
        vrx.goes("ash", room("a"));
        assert_eq!(vrx.said(), ["ash joined Aurora Transit Lounge"]);
        vrx.goes("ash", room("a"));
        assert_eq!(vrx.said(), [""; 0]);
        vrx.hear([News::Offline("ash".into()), News::Offline("ash".into())]);
        assert_eq!(vrx.said(), ["ash went offline"]);
        // Where they came online says both.
        vrx.goes("bo", room("a"));
        assert_eq!(vrx.said(), ["bo joined Aurora Transit Lounge"]);
        vrx.set(|settings| {
            settings.alerts.remove(&AlertKind::World);
        });
        vrx.goes("cy", room("a"));
        assert_eq!(vrx.said(), ["cy came online"]);
    }

    #[test]
    fn the_headset_gets_the_same_alerts_when_it_is_on() {
        let vrx = Vrx::with([AlertKind::Online]);
        vrx.goes("ash", None);
        assert!(vrx.computer.alerts_in_vr().is_empty());
        vrx.set(|settings| settings.alerts_in_vr = true);
        vrx.said();
        vrx.goes("bo", None);
        let in_vr = vrx.computer.alerts_in_vr();
        assert_eq!(in_vr, vrx.computer.alerts());
        assert_eq!(in_vr[0].says, "bo came online");
        // What mutes the one mutes the other.
        vrx.set(|settings| settings.quiet = Some(Quiet::lasting(None)));
        vrx.goes("cy", None);
        assert!(vrx.computer.alerts_in_vr().is_empty());
    }

    #[test]
    fn a_hidden_place_is_in_no_alert() {
        let vrx = Vrx::with(AlertKind::OF_A_FRIEND.into_iter().chain([AlertKind::Hot]));
        for (name, status) in [
            ("ash", UserStatus::AskMe),
            ("bo", UserStatus::Busy),
            ("cy", UserStatus::Other),
        ] {
            let mut hidden = friend(name, HERE).in_place(room("a"));
            hidden.status = Some(status);
            vrx.hear([News::Friend(hidden)]);
            assert_eq!(vrx.said(), [format!("{name} came online")]);
            vrx.wait(20);
        }
    }

    #[test]
    fn a_world_without_a_name_is_waited_for() {
        let vrx = Vrx::with(AlertKind::OF_A_FRIEND);
        // No platform knows it, so its name never comes.
        vrx.goes("ash", world("wrld-nowhere", "a"));
        assert_eq!(vrx.said(), [""; 0]);
        vrx.wait(5);
        assert_eq!(vrx.said(), [""; 0]);
        vrx.wait(5);
        assert_eq!(vrx.said(), ["ash joined a world"]);
        // Whoever goes on in the meantime was not there.
        vrx.goes("ash", world("wrld-nowhere", "b"));
        vrx.goes("ash", room("a"));
        vrx.wait(20);
        assert_eq!(vrx.said(), ["ash joined Aurora Transit Lounge"]);
        // Whoever comes back there was gone in the meantime.
        vrx.goes("ash", world("wrld-nowhere", "b"));
        vrx.goes("ash", room("a"));
        vrx.wait(5);
        vrx.goes("ash", world("wrld-nowhere", "b"));
        vrx.said();
        vrx.wait(6);
        assert_eq!(vrx.said(), [""; 0]);
        vrx.wait(20);
        assert_eq!(vrx.said(), ["ash joined a world"]);
        // Whoever hides came online all the same.
        vrx.goes("bo", world("wrld-nowhere", "a"));
        vrx.goes("bo", None);
        vrx.wait(20);
        assert_eq!(vrx.said(), ["bo came online"]);
        vrx.goes("cy", world("wrld-nowhere", "a"));
        vrx.hear([News::Offline("cy".into())]);
        vrx.wait(20);
        assert_eq!(vrx.said(), ["cy went offline"]);
    }

    #[test]
    fn the_user_picks_who_alerts() {
        let vrx = Vrx::with(AlertKind::OF_A_FRIEND);
        vrx.set(|settings| settings.who_alerts = WhoAlerts::Picked);
        vrx.keep("ash", |ash| ash.is_picked = true);
        vrx.goes("ash", None);
        vrx.goes("bo", None);
        assert_eq!(vrx.said(), ["ash came online"]);
        vrx.keep("ash", |ash| {
            ash.alerts_off.insert(AlertKind::Offline);
        });
        vrx.hear([News::Offline("ash".into())]);
        assert_eq!(vrx.said(), [""; 0]);
        // What one friend turned off is off for everyone's alerts, too.
        vrx.set(|settings| settings.who_alerts = WhoAlerts::Everyone);
        vrx.wait(20);
        vrx.goes("ash", None);
        vrx.hear([News::Offline("ash".into()), News::Offline("bo".into())]);
        assert_eq!(vrx.said(), ["ash came online", "bo went offline"]);
        vrx.keep("ash", |ash| ash.alerts_off.clear());
    }

    #[test]
    fn do_not_disturb_mutes_all_but_who_gets_through() {
        let everything = AlertKind::OF_A_FRIEND.into_iter().chain(AlertKind::OTHERS);
        let vrx = Vrx::with(everything);
        vrx.keep("ash", |ash| ash.gets_through = true);
        vrx.set(|settings| settings.quiet = Some(Quiet::lasting(None)));
        vrx.goes("ash", room("a"));
        vrx.goes("bo", room("a"));
        vrx.hear([item("1", "cy", Request::Friend)]);
        assert_eq!(vrx.said(), ["ash joined Aurora Transit Lounge"]);
        // Who gets through does not turn on what is off.
        vrx.set(|settings| {
            settings.alerts.remove(&AlertKind::Offline);
        });
        vrx.hear([News::Offline("ash".into())]);
        assert_eq!(vrx.said(), [""; 0]);
        // One that is over mutes nothing, also before VRX tidied it away.
        vrx.set(|settings| {
            settings.quiet = Some(Quiet {
                until: Some(std::time::SystemTime::UNIX_EPOCH),
                hours: Some(1),
            });
        });
        vrx.goes("di", None);
        assert_eq!(vrx.said(), ["di came online"]);
    }

    #[test]
    fn the_users_own_status_can_mute() {
        let vrx = Vrx::with([AlertKind::Online]);
        vrx.hear([News::Mine(UserStatus::Busy)]);
        vrx.goes("ash", None);
        assert_eq!(vrx.said(), ["ash came online"], "not unless they want it");
        vrx.set(|settings| settings.quiet_with_status = true);
        vrx.goes("bo", None);
        vrx.hear([News::Mine(UserStatus::AskMe)]);
        vrx.goes("cy", None);
        assert_eq!(vrx.said(), [""; 0]);
        vrx.hear([News::Mine(UserStatus::JoinMe)]);
        vrx.goes("di", None);
        assert_eq!(vrx.said(), ["di came online"]);
    }

    #[test]
    fn many_at_once_do_not_flood_the_screen() {
        let vrx = Vrx::with([AlertKind::Online]);
        for name in ["ash", "bo", "cy", "di"] {
            vrx.goes(name, None);
        }
        assert_eq!(vrx.said().len(), AT_ONCE);
        vrx.wait(11);
        vrx.goes("eve", None);
        assert_eq!(vrx.said(), ["eve came online"]);
        // Those that waited for a name come at once, too.
        vrx.set(|settings| {
            settings.alerts.insert(AlertKind::World);
        });
        for name in ["ash", "bo", "cy", "di"] {
            vrx.goes(name, world("wrld-nowhere", "a"));
        }
        vrx.wait(11);
        assert_eq!(vrx.said().len(), AT_ONCE);
    }

    #[test]
    fn friends_who_gather_alert_when_somebody_comes() {
        let vrx = Vrx::with([AlertKind::Hot]);
        let together =
            |count| format!("{count} friends are together in Aurora Transit Lounge — join them?");
        vrx.goes("ash", room("a"));
        assert_eq!(vrx.said(), [""; 0]);
        vrx.goes("bo", room("a"));
        assert_eq!(vrx.said(), [together(2)]);
        vrx.goes("cy", room("a"));
        assert_eq!(vrx.said(), [""; 0], "it was hot already");
        // Out for a moment and back is nothing new.
        for name in ["bo", "cy"] {
            vrx.goes(name, None);
        }
        for name in ["bo", "cy"] {
            vrx.goes(name, room("a"));
        }
        assert_eq!(vrx.said(), [""; 0]);
        // Neither is another number in the settings.
        vrx.set(|settings| settings.hot_least = 4);
        vrx.goes("di", None);
        vrx.set(|settings| settings.hot_least = 3);
        vrx.goes("di", None);
        assert_eq!(vrx.said(), [""; 0]);
        vrx.goes("bo", room("b"));
        vrx.goes("di", room("a"));
        assert_eq!(vrx.said(), [together(3)]);
        // Whoever was gone comes back for real.
        vrx.wait(20);
        vrx.hear([News::Offline("di".into())]);
        vrx.goes("di", room("a"));
        assert_eq!(vrx.said(), [together(3)]);
    }

    /// Whoever opened an instance can call it what they want.
    #[test]
    fn what_a_room_is_called_is_in_no_alert() {
        let vrx = Vrx::with([AlertKind::World, AlertKind::Hot, AlertKind::Invite]);
        let called = |instance: &str| {
            let mut place = world("", instance);
            place.as_mut().unwrap().world = "Movie night".into();
            place
        };
        vrx.goes("ash", called("a"));
        assert_eq!(vrx.said(), [""; 0]);
        vrx.wait(10);
        assert_eq!(vrx.said(), ["ash joined a world"]);
        vrx.goes("bo", called("a"));
        assert_eq!(vrx.said(), [""; 0]);
        vrx.wait(10);
        let mut said = vrx.said();
        said.sort();
        let together = "2 friends are in the same instance — join them?";
        assert_eq!(said, [together, "bo joined a world"]);
        vrx.hear([item("invite", "cy", Request::Invite(called("a")))]);
        assert_eq!(vrx.said(), ["cy invited you"]);
    }

    /// Two friends at once in a world that VRX has not looked up yet. Their platform knows
    /// it, so its name comes in a moment.
    #[test]
    fn a_hot_instance_waits_for_the_name_of_its_world() {
        let goes = |vrx: &Vrx, names: &[&str], place: Option<Place>| {
            let there = names.iter();
            vrx.hear(there.map(|name| News::Friend(friend(name, HERE).in_place(place.clone()))));
        };
        let nameless = |count: &str| format!("{count} — join them?");
        for (least, who, says) in [
            (1, &["ash"][..], "1 friend is in"),
            (2, &["ash", "bo"], "2 friends are together in"),
        ] {
            let vrx = Vrx::with([AlertKind::Hot]);
            vrx.set(|settings| settings.hot_least = least);
            // The pretend platform answers at once.
            goes(&vrx, who, unknown_world(&vrx));
            let said = vrx.said();
            assert_eq!(said.len(), 1, "{said:?}");
            assert!(said[0].starts_with(says), "{said:?}");
            vrx.wait(20);
            assert_eq!(vrx.said(), [""; 0]);
        }

        // A name that never comes. More friends come in the meantime, and one goes for a
        // moment.
        let vrx = Vrx::with([AlertKind::Hot]);
        let nowhere = || world("wrld-nowhere", "a");
        goes(&vrx, &["ash", "bo"], nowhere());
        vrx.wait(3);
        goes(&vrx, &["ash", "bo"], None);
        vrx.wait(3);
        goes(&vrx, &["ash", "bo", "cy"], nowhere());
        assert_eq!(vrx.said(), [""; 0]);
        vrx.wait(4);
        assert_eq!(vrx.said(), [nameless("3 friends are in the same instance")]);
        // Whoever went on before that is no reason for an alert.
        goes(&vrx, &["di", "eve"], world("wrld-nowhere", "b"));
        goes(&vrx, &["eve"], room("c"));
        vrx.wait(20);
        assert_eq!(vrx.said(), [""; 0]);
        // Neither is one while the user does not want to hear anything.
        goes(&vrx, &["di", "eve"], world("wrld-nowhere", "d"));
        vrx.set(|settings| settings.quiet = Some(Quiet::lasting(None)));
        vrx.wait(20);
        assert_eq!(vrx.said(), [""; 0]);
    }

    /// They may have been online for hours, since VRX was gone.
    #[test]
    fn nobody_comes_online_by_moving_after_a_break() {
        let vrx = Vrx::with(AlertKind::OF_A_FRIEND);
        // The list has just come, so it takes a while until the next.
        vrx.hear([News::Connected]);
        vrx.goes("ash", None);
        assert_eq!(vrx.said(), [""; 0]);
        vrx.goes("bo", room("a"));
        assert_eq!(vrx.said(), ["bo joined Aurora Transit Lounge"]);
        vrx.hear([News::CameOnline(friend("cy", HERE))]);
        assert_eq!(vrx.said(), ["cy came online"]);
    }

    /// Nobody sees VRX, and the list of friends comes without a part of it.
    #[test]
    fn friends_who_gather_alert_also_after_a_list_with_gaps() {
        let vrx = Vrx::with([AlertKind::Hot]);
        vrx.cx.update(|cx| Accounts::sign_out(cx, PLATFORM));
        vrx.cx.run_until_parked();
        let key = Secret::new(pretend::GAPS);
        vrx.cx
            .update(|cx| Accounts::sign_in(cx, PLATFORM, "Rin".into(), key));
        vrx.cx.run_until_parked();
        vrx.hear(["ash", "bo"].map(|name| News::Added(friend(name, Presence::Offline))));
        vrx.goes("ash", room("z"));
        vrx.goes("bo", room("z"));
        let together = "2 friends are together in Aurora Transit Lounge — join them?";
        assert_eq!(vrx.said(), [together]);
    }

    /// Whoever wants to know at one friend hears about one friend.
    #[test]
    fn one_friend_can_be_enough() {
        let vrx = Vrx::with([AlertKind::Hot]);
        vrx.set(|settings| settings.hot_least = 1);
        vrx.goes("ash", room("a"));
        assert_eq!(
            vrx.said(),
            ["1 friend is in Aurora Transit Lounge — join them?"]
        );
    }

    /// After a new connection VRX learns where everyone is. None of that is news.
    #[test]
    fn what_vrx_only_learns_is_no_alert() {
        let vrx = Vrx::with(AlertKind::OF_A_FRIEND.into_iter().chain([AlertKind::Hot]));
        let is_there = |name: &str| (name.to_owned(), room("z"));
        vrx.hear([
            News::Connected,
            News::Online(vec![is_there("ash"), is_there("bo")]),
            News::Added(friend("fay", HERE).in_place(room("z"))),
        ]);
        assert_eq!(vrx.said(), [""; 0]);
        vrx.wait(120);
        assert_eq!(vrx.said(), [""; 0]);
    }

    /// What friends do right after it is news, however long VRX waits for the list. But
    /// who else is in a room is not known until then.
    #[test]
    fn a_break_in_the_line_loses_no_alert() {
        let vrx = Vrx::with([AlertKind::World, AlertKind::Hot]);
        for _ in 0..8 {
            vrx.hear(["ash", "bo"].map(|name| News::Added(friend(name, Presence::Offline))));
            vrx.goes("ash", room("a"));
            vrx.said();
            vrx.cx.update(|cx| {
                let lasted = Duration::from_secs(60);
                cut_off(cx, PLATFORM, Problem::Offline, lasted);
            });
            vrx.wait(200);
            vrx.hear([News::Connected]);
        }
        vrx.goes("bo", room("a"));
        assert_eq!(vrx.said(), ["bo joined Aurora Transit Lounge"]);
        vrx.wait(60 * 60);
        // The list of the pretend platform does not have them.
        vrx.hear(["cy", "di"].map(|name| News::Added(friend(name, Presence::Offline))));
        vrx.goes("cy", room("b"));
        vrx.goes("di", room("b"));
        let together = "2 friends are together in Aurora Transit Lounge — join them?";
        assert!(vrx.said().iter().any(|says| says == together));
    }

    /// Some platforms say again what waits.
    #[test]
    fn an_inbox_that_is_repeated_is_no_alert() {
        for &platform in Platform::ALL {
            let vrx = Vrx::with([AlertKind::FriendRequest]);
            let adapter = |cx: &App| Store::of(cx).accounts.adapter(platform);
            let repeats = vrx.cx.read(adapter).unwrap().repeats_inbox();
            let hear = |id: &str, connects: bool| {
                let News::Inbox(mut item) = item(id, id, Request::Friend) else {
                    unreachable!();
                };
                item.platform = platform;
                let connected = connects.then_some(News::Connected);
                let news = connected.into_iter().chain([News::Inbox(item)]).collect();
                vrx.cx.update(|cx| hear(cx, platform, news));
                vrx.said().len()
            };
            assert_eq!(hear("one", true), usize::from(!repeats));
            assert_eq!(hear("one", true), 0);
            vrx.wait(11);
            assert_eq!(hear("two", false), 1);
        }
    }

    #[test]
    fn what_comes_at_once_is_one_thing() {
        let everything = AlertKind::OF_A_FRIEND.into_iter().chain([AlertKind::Hot]);
        let vrx = Vrx::with(everything);
        let ash = |place| News::Friend(friend("ash", HERE).in_place(place));
        // Only where they are in the end counts.
        vrx.hear([
            ash(world("wrld-nowhere", "x")),
            ash(world("wrld-nowhere", "y")),
            ash(room("a")),
        ]);
        assert_eq!(vrx.said(), ["ash joined Aurora Transit Lounge"]);
        vrx.wait(20);
        assert_eq!(vrx.said(), [""; 0]);
        // They hide it before anybody was told.
        let mut hidden = friend("bo", HERE).in_place(room("a"));
        hidden.status = Some(UserStatus::AskMe);
        vrx.hear([
            News::Friend(friend("bo", HERE).in_place(room("a"))),
            News::Changed(hidden),
        ]);
        assert_eq!(vrx.said(), ["bo came online"]);
        // Neither came nor went.
        vrx.hear([News::Friend(friend("cy", HERE)), News::Offline("cy".into())]);
        assert_eq!(vrx.said(), [""; 0]);
    }

    #[test]
    fn whoever_signs_out_hears_nothing_more() {
        let vrx = Vrx::with([AlertKind::World]);
        vrx.goes("ash", world("wrld-nowhere", "a"));
        let pause = |cx: &mut App| cx.global_mut::<Store>().links.pause(PLATFORM);
        vrx.cx.update(pause);
        vrx.wait(20);
        assert_eq!(vrx.said(), [""; 0]);
    }

    #[test]
    fn only_what_is_still_in_the_inbox_alerts() {
        let vrx = Vrx::with([AlertKind::Invite, AlertKind::FriendRequest]);
        let invite = |id: &str, world: &str| {
            let mut place = room(id).unwrap();
            place.world = world.into();
            item(id, "ash", Request::Invite(Some(place)))
        };
        // The newer one leads to where they are now.
        vrx.hear([invite("one", "Old Harbor"), invite("two", "Aurora")]);
        assert_eq!(vrx.said(), ["ash invited you to Aurora"]);
        let request = item("three", "bo", Request::Friend);
        vrx.hear([request, News::InboxGone("three".into())]);
        assert_eq!(vrx.said(), [""; 0]);
        // It counts for nothing, so the next one alerts.
        vrx.hear([item("four", "bo", Request::Friend)]);
        assert_eq!(vrx.said(), ["bo sent you a friend request"]);
    }

    #[test]
    fn the_inbox_alerts_once_for_each_sender() {
        let vrx = Vrx::with([AlertKind::Invite, AlertKind::FriendRequest]);
        let mut somewhere = room("a");
        if let Some(place) = &mut somewhere {
            place.world = "Harbor {name}".into();
        }
        vrx.hear([
            item("1", "ash", Request::Invite(somewhere)),
            item("2", "ash", Request::AsksForInvite),
            item("3", "bo", Request::AsksForInvite),
        ]);
        let expected = [
            "ash invited you to Harbor {name}",
            "bo asked you for an invite",
        ];
        assert_eq!(vrx.said(), expected);
        vrx.wait(61);
        let nameless = |id: &str, from: &str, what| {
            let News::Inbox(mut item) = item(id, from, what) else {
                unreachable!();
            };
            item.from.clear();
            News::Inbox(item)
        };
        vrx.hear([
            nameless("4", "stranger", Request::Friend),
            nameless("5", "ash", Request::Invite(None)),
        ]);
        let expected = ["Someone sent you a friend request", "ash invited you"];
        assert_eq!(vrx.said(), expected);
    }

    #[test]
    fn a_pressed_alert_opens_what_it_is_about() {
        let vrx = Vrx::with([]);
        let press = |about: &About| {
            let about = About::of_tag(&about.tag()).unwrap();
            vrx.cx.update(|cx| pressed(cx, &about));
        };
        let friend = Key::new(PLATFORM, "ash");
        press(&About::Friend(friend.clone()));
        let read = |cx: &App| (Store::of(cx).page, Store::of(cx).details.clone());
        let details = Some(Details::Person(friend.clone()));
        assert_eq!(vrx.cx.read(read), (PageId::Dashboard, details));
        assert_eq!(vrx.cx.read(|cx| cx.windows().len()), 1);
        press(&About::Inbox(friend));
        assert_eq!(vrx.cx.read(read), (PageId::Inbox, None));
        let last = Platform::ALL[Platform::ALL.len() - 1];
        vrx.cx
            .update(|cx| Ui::change(cx, |ui| ui.only = Some(PLATFORM)));
        press(&About::Room(last, "a".into()));
        assert_eq!(vrx.cx.read(read), (PageId::Hot, None));
        assert!(vrx.cx.read(|cx| cx.global::<Ui>().shows(last)));
        // Somebody who is no friend anymore has no details.
        press(&About::Friend(Key::new(PLATFORM, "nobody")));
        assert_eq!(vrx.cx.read(read), (PageId::Hot, None));
        assert_eq!(About::of_tag("something else"), None);
    }

    #[test]
    fn a_game_that_starts_ends_do_not_disturb() {
        let vrx = Vrx::with([]);
        let turn = |switch: &AtomicBool, on| switch.store(on, Ordering::Relaxed);
        let open = |is_open| turn(&vrx.computer.is_open, is_open);
        let is_quiet = || vrx.cx.read(|cx| Store::of(cx).settings.quiet.is_some());
        vrx.set(|settings| settings.quiet = Some(Quiet::lasting(None)));
        open(true);
        vrx.wait(60);
        assert!(is_quiet(), "not unless they want it");
        // One that is open already starts nothing.
        vrx.set(|settings| settings.quiet_ends_with_game = true);
        vrx.wait(60);
        assert!(is_quiet());
        // Neither does one that was there all along when the computer did not say.
        turn(&vrx.computer.says_nothing, true);
        vrx.wait(60);
        turn(&vrx.computer.says_nothing, false);
        vrx.wait(60);
        assert!(is_quiet());
        // Nor one whose platform was off for a while.
        for on in [&Platform::ALL[1..], Platform::ALL] {
            vrx.set(|settings| settings.platforms = on.to_vec());
            vrx.wait(60);
            assert!(is_quiet(), "{on:?}");
        }
        // Nor one that was open before the user picked another length.
        open(false);
        vrx.wait(60);
        open(true);
        vrx.set(|settings| settings.quiet = Some(Quiet::lasting(Some(3))));
        vrx.wait(60);
        assert!(is_quiet());
        open(false);
        vrx.wait(60);
        open(true);
        vrx.wait(60);
        assert!(!is_quiet());
    }
}
