//! What VRX knows about people and places, and how pages look things up in it.

use std::{
    cell::RefCell,
    collections::{BTreeMap, BTreeSet, HashMap, VecDeque},
    fmt, mem,
    rc::Rc,
    time::{Duration, Instant, SystemTime},
};

use serde::{Deserialize, Serialize};
use vrx_core::{
    Access, Avatar, Door, Event, Friend, Group, Happening, InboxItem, Mark, MyProfile, Person,
    Place, Platform, Profile, Rating, Request, Room, Whereabouts, World,
};
use vrx_platforms::{Few, Found, Known, LooksUp, WorldList};
use vrx_ui::Ui;

use crate::{favorites::GameFavorites, linked::Linked, words::COMMA};

/// The most that friends did which stays in memory. The file has the rest.
const ENTRIES_MOST: usize = 3000;
/// The most the inbox holds from one platform, and how much of what the user hid there VRX
/// remembers.
const INBOX_MOST: usize = 100;
const HIDDEN_MOST: usize = 200;
/// How long nothing brings back what the user answered. After that the same person can ask
/// again, and on some platforms it looks the same.
const ANSWERED_FOR: Duration = Duration::from_secs(60);

/// Names one thing on one platform. A platform's own id is only unique there.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Key(String);

impl Key {
    pub fn new(platform: Platform, id: &str) -> Self {
        Self(format!("{}:{id}", platform.info().acronym))
    }

    pub fn of(friend: &Friend) -> Self {
        Self::new(friend.platform, &friend.id)
    }

    /// The platform and its own id. `None` for a platform this VRX does not
    /// know, which a settings file can hold.
    pub fn split(&self) -> Option<(Platform, &str)> {
        let (acronym, id) = self.0.split_once(':')?;
        let mut all = Platform::ALL.iter();
        let platform = all.find(|one| one.info().acronym == acronym)?;
        Some((*platform, id))
    }

    /// What stands for the platform, also when this VRX does not know it.
    pub fn platform(&self) -> Option<&str> {
        let (acronym, id) = self.0.split_once(':')?;
        (!acronym.is_empty() && !id.is_empty()).then_some(acronym)
    }

    pub fn is_on(&self, platform: Platform) -> bool {
        self.split().is_some_and(|(on, _)| on == platform)
    }
}

impl fmt::Display for Key {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(&self.0)
    }
}

/// Something a friend did, as VRX lists it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    /// Whatever happened later has a higher number, on every platform.
    pub id: i64,
    pub event: Event,
    /// While its world has no name yet: what the platform has to be asked about
    /// to learn it, as in [`LooksUp::key`]. It is never saved.
    pub nameless: Option<String>,
}

/// A world's name and picture, without the rest.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Named {
    pub name: String,
    pub picture: Option<String>,
}

/// Everyone from the platforms that are showing, put together once for all the
/// pages that ask.
struct Everyone {
    shown: Vec<Platform>,
    people: Rc<[Person]>,
}

/// What a platform said about an instance itself.
pub struct Said {
    room: Room,
    /// The number of the question.
    sent: u64,
    /// Too long ago to say how it is now.
    pub is_old: bool,
}

/// What came with the rooms that a world listed.
struct RoomList {
    /// The number of the question.
    sent: u64,
    /// The ones that were on the list before.
    closed: BTreeSet<String>,
}

/// Brings a room in line with what its world says about it now, which is less than
/// the room itself does.
fn bring_up_to_date(known: &mut Room, listed: &Room) {
    let says_nothing = listed.door == Door::Unknown && listed.people.is_none();
    if !says_nothing && (listed.door != Door::Unknown || known.door != Door::Shut) {
        known.door = listed.door;
    }
    known.people = listed.people.or(known.people);
    known.capacity = listed.capacity.or(known.capacity);
}

/// Puts accounts together the way the user wants to see them.
fn one_person(linked: Option<&Linked>, accounts: Vec<Friend>) -> Option<Person> {
    let person = Person::new(accounts)?;
    let Some(linked) = linked else {
        return Some(person);
    };
    let person = person
        .called(linked.name.clone())
        .with_both_pictures(linked.both_pictures);
    let first = linked.friends().next().and_then(Key::split);
    Some(match first {
        Some((platform, _)) => person.led_by(platform),
        None => person,
    })
}

#[derive(Default)]
pub struct Data {
    friends: BTreeMap<Key, Friend>,
    /// Friends who are the same person, with the accounts that are signed in.
    linked: Vec<Linked>,
    /// What the user has as a favorite in the games.
    favorites: GameFavorites,
    everyone: RefCell<Option<Everyone>>,
    /// Goes up whenever a friend, a link or a favorite changes.
    version: u64,

    /// Newest first.
    pub events: VecDeque<Entry>,
    /// The last thing of each friend that is no longer among those.
    let_go: HashMap<Key, Event>,
    /// Where a platform's entries end here, though older ones are on file.
    pub goes_on: BTreeMap<Platform, i64>,
    /// Newest first.
    pub inbox: Vec<InboxItem>,
    /// The ids of what the user hid in there, the oldest first. A platform can say again
    /// what waits, and that does not bring it back.
    hidden: BTreeMap<Platform, VecDeque<String>>,
    /// What the user answered just now, and when.
    answered: Vec<(Platform, String, Instant)>,
    /// The ids of what the user has seen in there. It may have waited for longer than what came
    /// before it, so when it was sent says nothing.
    seen: BTreeSet<(Platform, String)>,
    /// Where more waited than fits in there.
    waits_for_more: BTreeSet<Platform>,

    pub worlds: BTreeMap<Key, World>,
    /// What a platform's lists of worlds have in them, in its order.
    pub lists: BTreeMap<(Platform, WorldList), Vec<Key>>,
    /// All there is to know about an instance, by its world and its own id.
    pub rooms: BTreeMap<(Key, String), Said>,
    /// The groups that rooms belong to, where the room itself does not say more than the
    /// id of one.
    pub hosts: BTreeMap<Key, Mark>,
    /// What came with the rooms that a world listed last.
    room_lists: BTreeMap<Key, RoomList>,
    /// Answers about places, by what was asked, as in [`LooksUp::key`].
    looked_up: HashMap<Key, Known>,
    named: HashMap<Key, Named>,

    pub profiles: BTreeMap<Key, Profile>,
    /// Everybody the user blocks, by the platform's own ids. Only on a platform where a
    /// profile does not say it.
    pub blocked: BTreeMap<Platform, Few<String>>,
    /// The worlds that somebody made, and the groups they show.
    pub worlds_of: BTreeMap<Key, Few<Key>>,
    pub groups_of: BTreeMap<Key, Few<Group>>,
    /// What the user thinks of a world.
    pub ratings: BTreeMap<Key, Option<Rating>>,
    /// What the user says about themselves.
    pub me: BTreeMap<Platform, MyProfile>,
    pub groups: BTreeMap<Platform, Few<Group>>,
    /// The ones the user uploaded.
    pub avatars: BTreeMap<Platform, Few<Avatar>>,
    /// The one the user has on.
    pub worn: BTreeMap<Platform, Avatar>,
    /// All a platform says about one, where the two above leave something out.
    more_about: BTreeMap<Key, Avatar>,
    /// What searches found, by the words.
    pub found: BTreeMap<(Platform, String), Found>,
    /// How many people are playing.
    pub players: BTreeMap<Platform, u32>,
}

/// An instance with friends in it.
pub struct HotRoom<'a> {
    pub place: &'a Place,
    /// By name.
    pub friends: Vec<(&'a Friend, &'a str)>,
}

impl HotRoom<'_> {
    pub fn platform(&self) -> Platform {
        self.place.access.platform
    }

    pub fn world(&self) -> Key {
        Key::new(self.platform(), &self.place.world_id)
    }

    /// Everyone's name, with commas.
    pub fn names(&self, ui: &Ui) -> String {
        let names: Vec<&str> = self.friends.iter().map(|(_, name)| *name).collect();
        names.join(ui.say(COMMA))
    }
}

impl Data {
    pub const fn friends(&self) -> &BTreeMap<Key, Friend> {
        &self.friends
    }

    /// For whoever changes a friend: pages see it the next time they draw.
    pub fn friends_mut(&mut self) -> &mut BTreeMap<Key, Friend> {
        self.changed();
        &mut self.friends
    }

    pub const fn favorites(&self) -> &GameFavorites {
        &self.favorites
    }

    /// The same for whoever changes them as [`Data::friends_mut`] for friends.
    pub fn favorites_mut(&mut self) -> &mut GameFavorites {
        self.changed();
        &mut self.favorites
    }

    /// Says which friends are the same person.
    pub fn link(&mut self, linked: Vec<Linked>) {
        if self.linked != linked {
            self.changed();
            self.linked = linked;
        }
    }

    pub fn everyone_linked(&self) -> &[Linked] {
        &self.linked
    }

    pub fn linked(&self, key: &Key) -> Option<&Linked> {
        self.linked.iter().find(|linked| linked.has(key))
    }

    /// Every account of whoever has this one.
    pub fn accounts_with<'a>(&'a self, key: &'a Key) -> Vec<&'a Key> {
        let linked = self.linked(key);
        linked.map_or_else(|| vec![key], |linked| linked.friends().collect())
    }

    /// What VRX calls this friend: what the user picked, or `name`.
    pub fn name_of<'a>(&'a self, key: &Key, name: &'a str) -> &'a str {
        let picked = self.linked(key).and_then(|linked| linked.name.as_deref());
        picked.unwrap_or(name)
    }

    /// The names that the user picked for linked friends.
    pub fn picked_names(&self) -> HashMap<Key, String> {
        let named = self.linked.iter().filter_map(|linked| {
            let name = linked.name.as_ref()?;
            Some(linked.friends().map(|one| (one.clone(), name.clone())))
        });
        named.flatten().collect()
    }

    fn changed(&mut self) {
        self.version += 1;
        *self.everyone.get_mut() = None;
    }

    /// Another number whenever a friend changed, for a page that keeps a list.
    pub const fn version(&self) -> u64 {
        self.version
    }

    /// Everyone from the platforms that are showing. A linked person is one
    /// person, with the accounts that are showing.
    pub fn people(&self, ui: &Ui) -> Rc<[Person]> {
        let shown: Vec<Platform> = ui.platforms.iter().filter(|one| ui.shows(*one)).collect();
        let mut everyone = self.everyone.borrow_mut();
        if let Some(everyone) = everyone.as_ref().filter(|it| it.shown == shown) {
            return everyone.people.clone();
        }
        let linked = self.linked.iter().enumerate();
        let linked: HashMap<&Key, usize> = linked
            .flat_map(|(index, linked)| linked.friends().map(move |key| (key, index)))
            .collect();
        let mut people: Vec<(Option<&Linked>, Vec<Friend>)> = Vec::new();
        let mut places: HashMap<usize, usize> = HashMap::new();
        for (key, friend) in &self.friends {
            if !shown.contains(&friend.platform) {
                continue;
            }
            let link = linked.get(key);
            match link.and_then(|link| places.get(link)) {
                Some(&index) => people[index].1.push(friend.clone()),
                None => {
                    places.extend(link.map(|link| (*link, people.len())));
                    let linked = link.and_then(|link| self.linked.get(*link));
                    people.push((linked, vec![friend.clone()]));
                }
            }
        }
        let people = people.into_iter();
        let people = people.filter_map(|(linked, accounts)| one_person(linked, accounts));
        let people: Rc<[Person]> = people.collect();
        *everyone = Some(Everyone {
            shown,
            people: people.clone(),
        });
        people
    }

    /// The person with this account, with every account whose platform is on.
    pub fn person(&self, key: &Key, ui: &Ui) -> Option<Person> {
        let accounts = self.accounts_with(key).into_iter();
        let accounts = accounts.filter_map(|key| self.friends.get(key));
        let accounts = accounts.filter(|friend| ui.platforms.contains(friend.platform));
        one_person(self.linked(key), accounts.cloned().collect())
    }

    pub fn friend(&self, key: &Key) -> Option<&Friend> {
        self.friends.get(key)
    }

    /// Somebody a search found who is not a friend. Whether they are online is not
    /// known.
    pub fn stranger(&self, key: &Key) -> Option<&Friend> {
        let mut found = self.found.values().flat_map(|found| &found.people);
        found.find(|person| Key::of(person) == *key)
    }

    /// Everything VRX was told about a world, when it was asked for.
    pub fn world(&self, key: &Key) -> Option<&World> {
        self.worlds.get(key)
    }

    pub fn world_name(&self, key: &Key) -> Option<&str> {
        let whole = self.worlds.get(key).map(|world| world.name.as_str());
        whole.or_else(|| self.named.get(key).map(|named| named.name.as_str()))
    }

    /// The address of a world's picture.
    pub fn world_picture(&self, key: &Key) -> Option<&str> {
        let whole = self
            .worlds
            .get(key)
            .and_then(|world| world.picture.as_deref());
        whole.or_else(|| self.named.get(key)?.picture.as_deref())
    }

    /// Whether the user blocks somebody. `None` when VRX cannot tell.
    pub fn is_blocked(&self, who: &Key) -> Option<bool> {
        let says = |profile: &Profile| profile.is_blocked;
        self.profiles.get(who).and_then(says).or_else(|| {
            let (platform, id) = who.split()?;
            let blocked = self.blocked.get(&platform)?;
            let is_in = blocked.first.iter().any(|one| one == id);
            (is_in || blocked.is_all).then_some(is_in)
        })
    }

    /// The user blocked somebody just now, or stopped that.
    pub fn block(&mut self, who: &Key, block: bool) {
        let profile = self.profiles.get_mut(who);
        if let Some(says) = profile.and_then(|profile| profile.is_blocked.as_mut()) {
            *says = block;
        }
        let Some((platform, id)) = who.split() else {
            return;
        };
        if let Some(blocked) = self.blocked.get_mut(&platform) {
            blocked.first.retain(|one| one != id);
            blocked.first.extend(block.then(|| id.to_owned()));
        }
    }

    /// One of the user's own groups.
    pub fn my_group(&self, key: &Key) -> Option<&Group> {
        let (platform, id) = key.split()?;
        let mut groups = self.groups.get(&platform)?.first.iter();
        groups.find(|group| group.id == id)
    }

    /// The same, or one that somebody else shows.
    pub fn group(&self, key: &Key) -> Option<&Group> {
        let is_it = |group: &&Group| Key::new(group.platform, &group.id) == *key;
        self.my_group(key).or_else(|| {
            let groups = self.groups_of.values();
            groups.flat_map(|groups| &groups.first).find(is_it)
        })
    }

    pub fn avatar(&self, key: &Key) -> Option<&Avatar> {
        let (platform, id) = key.split()?;
        let uploads = self.avatars.get(&platform).into_iter();
        let uploads = uploads.flat_map(|avatars| &avatars.first);
        let mut all = uploads.chain(self.worn.get(&platform));
        all.find(|avatar| avatar.id == id)
    }

    pub fn is_worn(&self, avatar: &Avatar) -> bool {
        let worn = self.worn.get(&avatar.platform);
        worn.is_some_and(|worn| worn.id == avatar.id)
    }

    /// What the platform said about an instance itself, or about it as one of
    /// its world's.
    pub fn room(&self, world: &Key, room: &str) -> Option<&Room> {
        let asked = self.rooms.get(&(world.clone(), room.to_owned()));
        asked.map(|said| &said.room).or_else(|| {
            let mut rooms = self.worlds.get(world)?.rooms.iter();
            rooms.find(|one| one.id == room)
        })
    }

    /// The rooms of a world that anyone can visit, and whether those are all of them, as
    /// far as VRX knows now. Of some rooms it only has the id until it asks about them, and
    /// that does not say who they are for.
    pub fn public_rooms(&self, key: &Key) -> (Vec<&Room>, bool) {
        let Some(world) = self.world(key) else {
            return (Vec::new(), false);
        };
        let rooms = world.rooms.iter();
        let rooms = rooms.map(|room| self.room(key, &room.id).unwrap_or(room));
        let public = rooms.filter(|room| room.access.is_public()).collect();
        let is_known = |listed: &Room| {
            let said = self.rooms.get(&(key.clone(), listed.id.clone()));
            listed.access.access != Access::Unknown || said.is_some_and(|said| !said.is_old)
        };
        let is_all = !world.has_more_rooms && world.rooms.iter().all(is_known);
        (public, is_all)
    }

    /// How many people are in a world now. Where only its rooms say that, it is how many
    /// are in the public ones, once VRX knows all of those.
    pub fn people_in(&self, key: &Key) -> Option<u32> {
        self.world(key)?.people.or_else(|| {
            let (rooms, is_all) = self.public_rooms(key);
            let mut rooms = rooms.iter().filter(|_| is_all);
            let first = rooms.next()?.people?;
            rooms.try_fold(first, |sum, room| sum.checked_add(room.people?))
        })
    }

    /// How many people fit into a room.
    pub fn capacity(&self, world: &Key, room: &Room) -> Option<u32> {
        room.capacity.or_else(|| self.world(world)?.capacity)
    }

    /// Whether one gets into a room, counting the people in it when the platform
    /// does not say.
    pub fn door(&self, world: &Key, room: &Room) -> Door {
        let is_full = room.people.zip(self.capacity(world, room));
        let is_full = is_full.is_some_and(|(people, capacity)| people >= capacity);
        match room.door {
            Door::Unknown if is_full => Door::Full,
            door @ (Door::Unknown | Door::Open | Door::Full | Door::Shut) => door,
        }
    }

    /// How many people are in the instance a friend is in, if anyone said.
    pub fn people_at(&self, place: &Place) -> Option<u32> {
        let platform = place.access.platform;
        let world = Key::new(platform, &place.world_id);
        let room = self.room(&world, &place.instance_id);
        room.and_then(|room| room.people).or_else(|| {
            let instance = Key::new(platform, &place.instance_id);
            self.looked_up.get(&instance)?.people
        })
    }

    /// Friends from platforms that are on who can be seen in this instance, by
    /// name.
    pub fn friends_at(&self, world: &Key, room: &str, ui: &Ui) -> Vec<(&Friend, &Place)> {
        let Some((platform, world_id)) = world.split() else {
            return Vec::new();
        };
        let friends = self.friends.values();
        let on = friends.filter(|one| one.platform == platform && ui.platforms.contains(platform));
        let seen = on.filter_map(|friend| match friend.whereabouts() {
            Whereabouts::At(place) => Some((friend, place)),
            Whereabouts::Private | Whereabouts::Nowhere => None,
        });
        // A platform can say which instance it is before it says of what world.
        let is_there = |(_, place): &(&Friend, &Place)| {
            place.instance_id == room && (world_id.is_empty() || place.world_id == world_id)
        };
        let mut there: Vec<_> = seen.filter(is_there).collect();
        there.sort_by_cached_key(|(friend, _)| friend.name.to_lowercase());
        there
    }

    /// Instances with at least `least` friends in them, the busiest first. Only
    /// friends whose place can be seen count.
    pub fn hot_rooms(&self, ui: &Ui, least: u32) -> Vec<HotRoom<'_>> {
        let mut rooms: BTreeMap<_, HotRoom<'_>> = BTreeMap::new();
        for friend in self.friends.values().filter(|one| ui.shows(one.platform)) {
            let Whereabouts::At(place) = friend.whereabouts() else {
                continue;
            };
            let which = (friend.platform, &place.world_id, &place.instance_id);
            let room = rooms.entry(which).or_insert_with(|| HotRoom {
                place,
                friends: Vec::new(),
            });
            let name = self.name_of(&Key::of(friend), &friend.name);
            room.friends.push((friend, name));
        }
        let mut rooms: Vec<_> = rooms
            .into_values()
            .filter(|room| room.friends.len() >= least as usize)
            .collect();
        for room in &mut rooms {
            room.friends
                .sort_by_cached_key(|(_, name)| name.to_lowercase());
        }
        rooms.sort_by_key(|room| std::cmp::Reverse(room.friends.len()));
        rooms
    }

    /// Lists what friends did just now, the oldest first in `entries`.
    pub fn note(&mut self, entries: Vec<Entry>) {
        for entry in entries {
            self.events.push_front(entry);
        }
        while self.events.len() > ENTRIES_MOST {
            let Some(last) = self.events.pop_back() else {
                return;
            };
            let Entry { id, event, .. } = last;
            let platform = event.platform;
            let mut left = self.events.iter().rev();
            let oldest = left.find(|entry| entry.event.platform == platform);
            let oldest = oldest.map_or(id + 1, |entry| entry.id);
            self.goes_on.insert(platform, oldest);
            // Whatever goes later is newer.
            let who = Key::new(platform, &event.friend_id);
            self.let_go.insert(who, event);
        }
    }

    /// When friends last did something, as far as the memory goes back.
    pub fn last_times(&self) -> HashMap<(Platform, &str), SystemTime> {
        let mut last = HashMap::new();
        // The newest is first, so that one stays.
        let events = self.events.iter().map(|entry| &entry.event);
        for event in events.chain(self.let_go.values()) {
            let who = (event.platform, event.friend_id.as_str());
            last.entry(who).or_insert(event.at);
        }
        last
    }

    /// Adds entries from the file. `goes_on` says that there are older ones.
    pub fn remember(&mut self, platform: Platform, entries: Vec<Entry>, goes_on: bool) {
        match entries.last().filter(|_| goes_on) {
            Some(oldest) => self.goes_on.insert(platform, oldest.id),
            None => self.goes_on.remove(&platform),
        };
        self.events.extend(entries);
        let events = self.events.make_contiguous();
        events.sort_by_key(|entry| std::cmp::Reverse(entry.id));
        let mut last = None;
        self.events
            .retain(|entry| last.replace(entry.id) != Some(entry.id));
    }

    /// Forgets some of what friends did.
    pub fn clear(&mut self, is_gone: impl Fn(&Event) -> bool) {
        self.events.retain(|entry| !is_gone(&entry.event));
        self.let_go.retain(|_, event| !is_gone(event));
    }

    /// Something came into the inbox. Gives back whether it is new.
    pub fn receive(&mut self, item: InboxItem) -> bool {
        let (platform, id) = (item.platform, &item.id);
        let hidden = self.hidden.get(&platform);
        let is_hidden = hidden.is_some_and(|hidden| hidden.contains(id));
        let mut answered = self.answered.iter();
        let is_answered = answered.any(|(on, one, _)| *on == platform && one == id);
        let is_same = |one: &InboxItem| one.platform == platform && one.id == *id;
        if is_hidden || is_answered || self.inbox.iter().any(is_same) {
            return false;
        }
        // Of the same kind only the newest from somebody counts: an older invite leads to
        // where they were before.
        let kind = mem::discriminant(&item.what);
        let is_alike = |one: &InboxItem| {
            let is_theirs = one.platform == platform && one.from_id == item.from_id;
            is_theirs && mem::discriminant(&one.what) == kind
        };
        let mut alike = self.inbox.iter().filter(|one| is_alike(one));
        if alike.any(|one| one.at > item.at) {
            self.hide(&item);
            return false;
        }
        let alike = self.inbox.iter().filter(|one| is_alike(one));
        for older in alike.cloned().collect::<Vec<_>>() {
            self.hide(&older);
        }
        let place = self.inbox.partition_point(|one| one.at > item.at);
        self.inbox.insert(place, item);
        let before = self.inbox.len();
        let mut room = INBOX_MOST;
        self.inbox.retain(|one| {
            let is_ours = one.platform == platform;
            let stays = !is_ours || room > 0;
            room = room.saturating_sub(usize::from(is_ours));
            stays
        });
        if self.inbox.len() < before {
            self.waits_for_more.insert(platform);
        }
        true
    }

    fn take_out(&mut self, item: &InboxItem) {
        let is_it = |one: &InboxItem| one.platform == item.platform && one.id == item.id;
        self.inbox.retain(|one| !is_it(one));
    }

    /// Takes something out of the inbox for good. The platform hears nothing of it.
    pub fn hide(&mut self, item: &InboxItem) {
        self.take_out(item);
        let hidden = self.hidden.entry(item.platform).or_default();
        hidden.push_back(item.id.clone());
        if hidden.len() > HIDDEN_MOST {
            hidden.pop_front();
        }
    }

    /// The same with everything that is showing.
    pub fn hide_inbox(&mut self, ui: &Ui) {
        for item in self.waiting(ui).cloned().collect::<Vec<_>>() {
            self.hide(&item);
        }
    }

    /// The platform took the user's answer.
    pub fn answered(&mut self, item: &InboxItem, now: Instant) {
        self.take_out(item);
        let answered = (item.platform, item.id.clone(), now);
        self.answered.push(answered);
    }

    /// Whoever was answered a while ago can ask again.
    pub fn forget_answered(&mut self, now: Instant) {
        let is_new = |at: Instant| now.saturating_duration_since(at) < ANSWERED_FOR;
        self.answered.retain(|(_, _, at)| is_new(*at));
    }

    /// Somebody is a friend, so nothing is left of their request to be one.
    pub fn is_friend_now(&mut self, who: &Key) {
        let Some((platform, id)) = who.split() else {
            return;
        };
        let is_theirs = |one: &InboxItem| one.platform == platform && one.from_id == id;
        self.inbox
            .retain(|one| one.what != Request::Friend || !is_theirs(one));
    }

    /// What waits in the inbox, from the platforms that are showing.
    pub fn waiting(&self, ui: &Ui) -> impl Iterator<Item = &InboxItem> {
        self.inbox.iter().filter(|item| ui.shows(item.platform))
    }

    /// Nothing waits there anymore.
    pub fn empty_inbox(&mut self, platform: Platform) {
        self.inbox.retain(|one| one.platform != platform);
        self.waits_for_more.remove(&platform);
    }

    /// Whether more waited on a platform than the inbox has. Nobody knows whether it still does.
    pub fn waits_for_more(&self, platform: Platform) -> bool {
        self.waits_for_more.contains(&platform)
    }

    /// How many of those the user has not seen yet.
    pub fn new_in_inbox(&self, ui: &Ui) -> usize {
        let id = |item: &InboxItem| (item.platform, item.id.clone());
        let is_new = |item: &&InboxItem| !self.seen.contains(&id(item));
        self.waiting(ui).filter(is_new).count()
    }

    /// The user looks at everything that is showing.
    pub fn see_inbox(&mut self, ui: &Ui) {
        let id = |item: &InboxItem| (item.platform, item.id.clone());
        let there: BTreeSet<_> = self.inbox.iter().map(id).collect();
        self.seen.retain(|one| there.contains(one));
        let seen: Vec<_> = self.waiting(ui).map(id).collect();
        self.seen.extend(seen);
    }

    /// Whether VRX has asked about this place already.
    pub fn knows(&self, place: &Place, looks_up: LooksUp) -> bool {
        let key = Key::new(place.access.platform, looks_up.key(place));
        self.looked_up.contains_key(&key)
    }

    /// Whether anybody still has to know what world this is: a friend who is there, or
    /// something a friend did there.
    pub fn needs(&self, platform: Platform, asked: &str, by: LooksUp) -> bool {
        let is_there = |friend: &Friend| match friend.whereabouts() {
            Whereabouts::At(place) => friend.platform == platform && by.key(place) == asked,
            Whereabouts::Private | Whereabouts::Nowhere => false,
        };
        let is_it = |entry: &Entry| {
            entry.event.platform == platform && entry.nameless.as_deref() == Some(asked)
        };
        self.friends.values().any(is_there) || self.events.iter().any(is_it)
    }

    /// Writes down what VRX learned about a place earlier.
    pub fn fill_in(&self, place: &mut Place, looks_up: LooksUp) {
        let key = Key::new(place.access.platform, looks_up.key(place));
        if let Some(known) = self.looked_up.get(&key) {
            place.world_id.clone_from(&known.world_id);
            place.world.clone_from(&known.world);
        }
    }

    /// Takes in what a platform says about a place that `asked` names, and gives
    /// back the entries whose world has a name now.
    pub fn learn(
        &mut self,
        platform: Platform,
        asked: &str,
        known: Known,
        by: LooksUp,
    ) -> Vec<i64> {
        self.name_world(
            platform,
            &known.world_id,
            &known.world,
            known.picture.clone(),
        );
        let about = Key::new(platform, asked);
        if self.looked_up.get(&about) == Some(&known) {
            return Vec::new();
        }
        let friends = self.friends.values_mut();
        for friend in friends.filter(|one| one.platform == platform) {
            if let Some(place) = friend.place_mut().filter(|place| by.key(place) == asked) {
                place.world_id.clone_from(&known.world_id);
                place.world.clone_from(&known.world);
            }
        }
        self.changed();
        let mut named = Vec::new();
        // It may not say which world that is.
        let is_named = !known.world_id.is_empty();
        for entry in self.events.iter_mut().filter(|_| is_named) {
            let is_it =
                entry.event.platform == platform && entry.nameless.as_deref() == Some(asked);
            if !is_it {
                continue;
            }
            if let Happening::Online(Some(visit)) | Happening::World(visit) = &mut entry.event.what
            {
                visit.world_id.clone_from(&known.world_id);
                visit.world.clone_from(&known.world);
                entry.nameless = None;
                named.push(entry.id);
            }
        }
        self.looked_up.insert(about, known);
        named
    }

    /// Remembers a world's name and picture.
    pub fn name_world(
        &mut self,
        platform: Platform,
        world_id: &str,
        name: &str,
        picture: Option<String>,
    ) {
        if world_id.is_empty() || name.is_empty() {
            return;
        }
        let name = name.to_owned();
        let named = Named { name, picture };
        self.named.insert(Key::new(platform, world_id), named);
    }

    /// Takes in a world from a list or a search, which say less about it than its
    /// own details do.
    pub fn list_world(&mut self, mut world: World) -> Key {
        let key = Key::new(world.platform, &world.id);
        if let Some(before) = self.worlds.remove(&key) {
            world.picture = world.picture.or(before.picture);
            world.creator = world.creator.or(before.creator);
            world.about = world.about.or(before.about);
            world.capacity = world.capacity.or(before.capacity);
            world.people = world.people.or(before.people);
            world.published = world.published.or(before.published);
            world.updated = world.updated.or(before.updated);
            if world.tags.is_empty() {
                world.tags = before.tags;
            }
            if world.rooms.is_empty() {
                world.rooms = before.rooms;
                world.has_more_rooms = before.has_more_rooms;
            }
        }
        self.worlds.insert(key.clone(), world);
        key
    }

    /// Takes in all a platform says about a world, with the rooms it has now. `sent`
    /// is the number of the question: what was asked earlier is older.
    pub fn open_world(&mut self, world: World, sent: u64) {
        let key = Key::new(world.platform, &world.id);
        let (rooms, has_more) = (world.rooms.clone(), world.has_more_rooms);
        let picture = world.picture.clone();
        self.name_world(world.platform, &world.id, &world.name, picture);
        let before = self.worlds.get(&key);
        let before = before.map_or(&[][..], |world| &world.rooms);
        // Some rooms are never listed. One that was and is not anymore is closed.
        let is_closed = |id: &String| !has_more && !rooms.iter().any(|room| room.id == *id);
        let closed = before.iter().map(|room| &room.id);
        let closed: BTreeSet<String> = closed.filter(|id| is_closed(id)).cloned().collect();
        self.rooms.retain(|(of, id), said| {
            if *of != key || said.sent > sent {
                return true;
            }
            if let Some(room) = rooms.iter().find(|room| room.id == *id) {
                bring_up_to_date(&mut said.room, room);
            }
            !closed.contains(id)
        });
        self.room_lists.insert(key, RoomList { sent, closed });
        let key = self.list_world(world);
        if let Some(world) = self.worlds.get_mut(&key) {
            (world.rooms, world.has_more_rooms) = (rooms, has_more);
        }
    }

    /// Takes in what a platform says about the room `id` of a world, if its world
    /// did not say something newer.
    pub fn open_room(&mut self, world: &Key, id: String, mut room: Room, sent: u64) {
        let newer = self.room_lists.get(world).filter(|list| list.sent > sent);
        if let Some(list) = newer {
            if list.closed.contains(&id) {
                return;
            }
            let rooms = self.worlds.get(world).into_iter();
            let mut rooms = rooms.flat_map(|world| &world.rooms);
            if let Some(listed) = rooms.find(|room| room.id == id) {
                bring_up_to_date(&mut room, listed);
            }
        }
        let said = Said {
            room,
            sent,
            is_old: false,
        };
        self.rooms.insert((world.clone(), id), said);
    }

    /// Takes in all a platform says about one of the user's avatars.
    pub fn open_avatar(&mut self, avatar: Avatar) {
        let worn = self.worn.get_mut(&avatar.platform);
        let uploads = self.avatars.get_mut(&avatar.platform).into_iter();
        let uploads = uploads.flat_map(|avatars| &mut avatars.first);
        let known = worn.into_iter().chain(uploads);
        for known in known.filter(|known| known.id == avatar.id) {
            known.clone_from(&avatar);
        }
        let key = Key::new(avatar.platform, &avatar.id);
        self.more_about.insert(key, avatar);
    }

    /// The avatars that the user uploaded, as a list has them.
    pub fn list_avatars(&mut self, platform: Platform, mut avatars: Few<Avatar>) {
        for avatar in &mut avatars.first {
            self.add_what_is_known(avatar);
        }
        self.avatars.insert(platform, avatars);
    }

    /// The avatar that the user has on, if any.
    pub fn wear(&mut self, platform: Platform, worn: Option<Avatar>) {
        self.worn.remove(&platform);
        if let Some(mut worn) = worn {
            self.add_what_is_known(&mut worn);
            self.worn.insert(platform, worn);
        }
    }

    /// Nobody asks twice about an avatar, so what a list leaves out comes from the first time.
    fn add_what_is_known(&self, avatar: &mut Avatar) {
        let Some(more) = self.more_about.get(&Key::new(avatar.platform, &avatar.id)) else {
            return;
        };
        let Avatar {
            platform: _,
            id: _,
            name: _,
            picture,
            about,
            public,
            creator,
            uploaded,
            updated,
        } = more.clone();
        avatar.picture = avatar.picture.take().or(picture);
        avatar.about = avatar.about.take().or(about);
        avatar.public = avatar.public.or(public);
        avatar.creator = avatar.creator.take().or(creator);
        avatar.uploaded = avatar.uploaded.or(uploaded);
        avatar.updated = avatar.updated.or(updated);
    }

    /// Forgets everything that came with an account, for when it is not signed in
    /// anymore.
    pub fn forget(&mut self, platform: Platform) {
        self.changed();
        self.friends.retain(|_, friend| friend.platform != platform);
        self.favorites.forget(platform);
        self.events.retain(|entry| entry.event.platform != platform);
        self.let_go.retain(|who, _| !who.is_on(platform));
        self.goes_on.remove(&platform);
        self.empty_inbox(platform);
        self.hidden.remove(&platform);
        self.answered.retain(|(on, _, _)| *on != platform);
        self.seen.retain(|(on, _)| *on != platform);
        self.worlds.retain(|_, world| world.platform != platform);
        self.lists.retain(|(on, _), _| *on != platform);
        self.rooms.retain(|(world, _), _| !world.is_on(platform));
        self.hosts.retain(|key, _| !key.is_on(platform));
        self.room_lists.retain(|world, _| !world.is_on(platform));
        self.looked_up.retain(|key, _| !key.is_on(platform));
        self.named.retain(|key, _| !key.is_on(platform));
        self.profiles.retain(|key, _| !key.is_on(platform));
        self.blocked.remove(&platform);
        self.worlds_of.retain(|key, _| !key.is_on(platform));
        self.groups_of.retain(|key, _| !key.is_on(platform));
        self.ratings.retain(|key, _| !key.is_on(platform));
        self.me.remove(&platform);
        self.groups.remove(&platform);
        self.avatars.remove(&platform);
        self.worn.remove(&platform);
        self.more_about.retain(|key, _| !key.is_on(platform));
        self.found.retain(|(on, _), _| *on != platform);
        self.players.remove(&platform);
    }
}

#[cfg(test)]
mod tests {
    use vrx_core::{AccessTier, ActivePlatforms, Presence, UserStatus};
    use vrx_ui::labels::Language;

    use super::*;
    use crate::sample::sample;

    const PLATFORM: Platform = Platform::ALL[0];

    fn item(id: &str, from: &str, what: Request, second: u64) -> InboxItem {
        InboxItem {
            platform: PLATFORM,
            id: id.into(),
            from: from.into(),
            from_id: from.into(),
            what,
            at: SystemTime::UNIX_EPOCH + Duration::from_secs(second),
        }
    }

    fn ids(data: &Data) -> Vec<&str> {
        data.inbox.iter().map(|item| item.id.as_str()).collect()
    }

    /// VRX asks about an avatar once, and the lists come again and again.
    #[test]
    fn a_new_list_keeps_what_is_known_about_an_avatar() {
        let listed = |id: &str| Avatar {
            platform: PLATFORM,
            id: id.into(),
            name: id.to_uppercase(),
            picture: None,
            about: None,
            public: None,
            creator: None,
            uploaded: None,
            updated: None,
        };
        let list = || Few {
            first: ["fox", "boat"].map(listed).into(),
            is_all: true,
        };
        let mut data = Data::default();
        data.list_avatars(PLATFORM, list());
        data.open_avatar(Avatar {
            name: "an older name".into(),
            creator: Some("Mica".into()),
            public: Some(true),
            ..listed("fox")
        });
        let about = |data: &Data, id: &str| {
            let avatar = data.avatar(&Key::new(PLATFORM, id)).unwrap();
            (avatar.name.clone(), avatar.creator.clone(), avatar.public)
        };
        data.list_avatars(PLATFORM, list());
        let fox = ("FOX".to_owned(), Some("Mica".to_owned()), Some(true));
        assert_eq!(about(&data, "fox"), fox);
        assert_eq!(about(&data, "boat"), ("BOAT".to_owned(), None, None));

        // The same for the one that is worn, also after another one was.
        data.avatars.clear();
        for id in ["boat", "fox"] {
            data.wear(PLATFORM, Some(listed(id)));
        }
        assert_eq!(about(&data, "fox"), fox);

        data.forget(PLATFORM);
        data.wear(PLATFORM, Some(listed("fox")));
        assert_eq!(about(&data, "fox").1, None);
    }

    /// Some platforms say again and again what waits.
    #[test]
    fn what_the_user_hid_or_answered_does_not_come_back() {
        let ui = Ui::default();
        let mut data = Data::default();
        let request = |second| item("mica", "mica", Request::Friend, second);
        let invite = |id: &str, second| item(id, "iris", Request::Invite(None), second);
        assert!(data.receive(request(1)) && data.receive(invite("one", 1)));
        assert!(!data.receive(request(2)), "it is there already");
        data.hide(&invite("one", 1));
        assert!(!data.receive(invite("one", 3)));
        // Another one is new, and hiding everything hides that, too.
        assert!(data.receive(invite("two", 4)));
        data.hide_inbox(&ui);
        assert!(!data.receive(request(5)) && !data.receive(invite("two", 5)));
        assert!(ids(&data).is_empty());

        // Whoever was answered can ask again after a while, and it looks the same.
        let now = Instant::now();
        let rin = item("rin", "rin", Request::Friend, 1);
        assert!(data.receive(rin.clone()));
        data.answered(&rin, now);
        data.forget_answered(now + ANSWERED_FOR / 2);
        assert!(!data.receive(rin.clone()));
        data.forget_answered(now + ANSWERED_FOR);
        assert!(data.receive(rin));

        // Another account knows nothing of it.
        data.forget(PLATFORM);
        assert!(data.receive(request(6)));
        for id in 0..=HIDDEN_MOST {
            data.hide(&item(&id.to_string(), "sam", Request::Friend, 1));
        }
        assert_eq!(data.hidden[&PLATFORM].len(), HIDDEN_MOST);
    }

    #[test]
    fn only_the_newest_of_a_kind_from_somebody_waits() {
        let mut data = Data::default();
        let invite = |id: &str, from: &str, second| item(id, from, Request::Invite(None), second);
        assert!(data.receive(invite("one", "iris", 1)));
        assert!(data.receive(invite("two", "iris", 2)));
        assert!(data.receive(invite("three", "mica", 3)));
        assert!(data.receive(item("four", "iris", Request::AsksForInvite, 4)));
        assert_eq!(ids(&data), ["four", "three", "two"]);
        // All of them again, and one that took its time.
        for (id, second) in [("one", 5), ("two", 5), ("late", 1)] {
            assert!(!data.receive(invite(id, "iris", second)), "{id}");
        }
        assert_eq!(ids(&data), ["four", "three", "two"]);
    }

    /// A list that goes on says who is blocked, but not who is not.
    #[test]
    fn whoever_is_blocked_is_known_from_a_list_or_a_profile() {
        let [one, other] = ["one", "other"].map(|id| Key::new(PLATFORM, id));
        let mut data = Data::default();
        assert_eq!(data.is_blocked(&one), None);
        for (is_all, others) in [(true, Some(false)), (false, None)] {
            let first = vec!["one".to_owned()];
            data.blocked.insert(PLATFORM, Few { first, is_all });
            assert_eq!(data.is_blocked(&one), Some(true));
            assert_eq!(data.is_blocked(&other), others);
        }
        data.block(&other, true);
        data.block(&other, true);
        data.block(&one, false);
        assert_eq!(data.blocked[&PLATFORM].first, ["other"]);

        let profile = |is_blocked| Profile {
            is_blocked,
            ..Profile::default()
        };
        data.profiles.insert(one.clone(), profile(Some(false)));
        data.profiles.insert(other.clone(), profile(None));
        data.block(&one, true);
        data.block(&other, false);
        assert_eq!(data.is_blocked(&one), Some(true));
        assert_eq!(data.profiles[&other].is_blocked, None);
    }

    /// Everyone from the sample.
    fn data() -> Data {
        let sample = sample().unwrap();
        let mut data = Data::default();
        for friend in sample.friends {
            data.friends_mut().insert(Key::of(&friend), friend);
        }
        data.link(sample.settings.linked);
        data
    }

    fn one(platform: Platform) -> Ui {
        Ui {
            platforms: ActivePlatforms::new(&[platform]).unwrap(),
            ..Ui::default()
        }
    }

    #[test]
    fn a_linked_person_is_one_person() {
        let mut data = data();
        let ui = Ui::default();
        let more = data.linked.iter().map(|linked| linked.accounts.len() - 1);
        let more: usize = more.sum();
        assert!(more > 0);
        assert_eq!(data.people(&ui).len(), data.friends().len() - more);
        let mut linked = data.linked.clone();
        for key in linked[0].friends() {
            assert!(data.person(key, &ui).unwrap().is_linked());
            // With one platform on, they are who they are there.
            let there = one(key.split().unwrap().0);
            assert!(!data.person(key, &there).unwrap().is_linked());
        }
        // One name on every page.
        linked[0].name = Some("Nyx again".into());
        data.link(linked.clone());
        assert!(data.people(&ui).iter().any(|one| one.name() == "Nyx again"));
        let hot = data.hot_rooms(&ui, 1);
        assert!(hot.iter().any(|room| room.names(&ui).contains("Nyx again")));
    }

    #[test]
    fn only_friends_who_show_where_they_are_make_a_place_hot() {
        let mut data = data();
        let ui = Ui::default();
        let hot = data.hot_rooms(&ui, 2);
        assert!(hot.is_sorted_by_key(|room| std::cmp::Reverse(room.friends.len())));
        let first = hot.first().unwrap();
        let japanese = Ui {
            language: Language::Japanese,
            ..Ui::default()
        };
        assert!(first.names(&ui).contains(", ") && first.names(&japanese).contains('、'));
        let (count, hides) = (first.friends.len(), Key::of(first.friends[0].0));
        let place = first.place.clone();
        let friends = data.friends_mut();
        friends.get_mut(&hides).unwrap().status = Some(UserStatus::Busy);
        let world = Key::new(place.access.platform, &place.world_id);
        let there = data.friends_at(&world, &place.instance_id, &ui);
        assert_eq!(there.len(), count - 1);
        assert!(there.iter().all(|(friend, _)| Key::of(friend) != hides));
        assert!(data.hot_rooms(&ui, 100).is_empty());
    }

    /// Some platforms only say it for each room, and only the public ones count. Until VRX
    /// knows all of them, it does not say a number.
    #[test]
    fn the_rooms_say_how_many_people_are_in_their_world() {
        let mut world = sample().unwrap().worlds.swap_remove(0);
        let key = Key::new(world.platform, &world.id);
        let answers = std::mem::take(&mut world.rooms);
        let [first, second, third] = answers.as_slice() else {
            panic!("other rooms than before");
        };
        world.people = None;
        world.rooms = answers.clone();
        for room in &mut world.rooms {
            (room.people, room.access.access) = (None, Access::Unknown);
        }
        let mut data = Data::default();
        let ids = |data: &Data| -> (Vec<String>, bool) {
            let (rooms, is_all) = data.public_rooms(&key);
            (rooms.iter().map(|room| room.id.clone()).collect(), is_all)
        };
        assert_eq!((ids(&data), data.people_in(&key)), ((vec![], false), None));
        data.open_world(world.clone(), 1);
        assert_eq!((ids(&data), data.people_in(&key)), ((vec![], false), None));
        data.open_room(&key, first.id.clone(), first.clone(), 2);
        data.open_room(&key, second.id.clone(), second.clone(), 2);
        let both = vec![first.id.clone(), second.id.clone()];
        assert_eq!((ids(&data), data.people_in(&key)), ((both, false), None));

        // Nobody knows who may go into the third, but VRX asked.
        let mut secret = third.clone();
        secret.access.access = Access::Unknown;
        data.open_room(&key, third.id.clone(), secret, 2);
        let sum = first.people.unwrap() + second.people.unwrap();
        assert!(ids(&data).1);
        assert_eq!(data.people_in(&key), Some(sum));

        // What one of them said a while ago is no number of now.
        let which = (key.clone(), second.id.clone());
        data.rooms.get_mut(&which).unwrap().is_old = true;
        let both = vec![first.id.clone(), second.id.clone()];
        assert_eq!((ids(&data), data.people_in(&key)), ((both, false), None));
        data.open_room(&key, second.id.clone(), second.clone(), 2);
        assert_eq!(data.people_in(&key), Some(sum));

        world.has_more_rooms = true;
        data.open_world(world, 3);
        assert_eq!((ids(&data).1, data.people_in(&key)), (false, None));
    }

    #[test]
    fn everything_of_an_account_goes_with_it() {
        let sample = sample().unwrap();
        let mut data = data();
        for world in sample.worlds {
            data.open_world(world, 1);
        }
        data.inbox = sample.inbox;
        let entries = (0..).zip(sample.events);
        data.note(
            entries
                .map(|(id, event)| Entry {
                    id,
                    event,
                    nameless: None,
                })
                .collect(),
        );
        data.forget(PLATFORM);
        let there = one(PLATFORM);
        assert!(data.people(&there).is_empty());
        assert_eq!(data.waiting(&there).count(), 0);
        assert!(!data.worlds.keys().any(|key| key.is_on(PLATFORM)));
        assert!(!data.named.keys().any(|key| key.is_on(PLATFORM)));
        assert!(
            data.events
                .iter()
                .all(|entry| entry.event.platform != PLATFORM)
        );
        assert!(!data.friends().is_empty() && !data.events.is_empty());
    }

    /// One friend does so much that the memory lets go of what another one did.
    #[test]
    fn the_last_time_of_a_friend_stays_until_it_is_deleted() {
        let did = |id: i64, who: &str| Entry {
            id,
            event: Event {
                platform: PLATFORM,
                friend_id: who.into(),
                name: who.into(),
                what: Happening::Offline,
                at: SystemTime::UNIX_EPOCH + Duration::from_secs(id.unsigned_abs()),
            },
            nameless: None,
        };
        let full = || {
            let most = i64::try_from(ENTRIES_MOST).unwrap();
            let mut data = Data::default();
            data.note(vec![did(1, "quiet"), did(2, "quiet")]);
            data.note((3..=most + 2).map(|id| did(id, "busy")).collect());
            assert!(data.events.iter().all(|one| one.event.friend_id == "busy"));
            data
        };
        let of_quiet = |data: &Data| data.last_times().get(&(PLATFORM, "quiet")).copied();
        let mut data = full();
        assert_eq!(of_quiet(&data), Some(did(2, "quiet").event.at));
        data.note(vec![did(9_999, "quiet")]);
        assert_eq!(of_quiet(&data), Some(did(9_999, "quiet").event.at));
        for delete in [
            |data: &mut Data| data.clear(|_| true),
            |data: &mut Data| data.forget(PLATFORM),
        ] {
            let mut data = full();
            delete(&mut data);
            assert_eq!(of_quiet(&data), None);
        }
    }

    /// A platform that says which instance it is, and only later of what world.
    #[test]
    fn a_name_reaches_everything_that_waits_for_it() {
        let nameless = Place {
            world_id: String::new(),
            world: String::new(),
            instance_id: "room-1".into(),
            access: AccessTier::Public.on(PLATFORM),
        };
        let friend = Friend::new(PLATFORM, "mica".into(), "Mica".into(), Presence::InGame);
        let mut friend = friend.in_place(Some(nameless.clone()));
        friend.status = Some(UserStatus::Online);
        let key = Key::of(&friend);
        let mut data = Data::default();
        data.friends_mut().insert(key.clone(), friend);
        let event = Event {
            platform: PLATFORM,
            friend_id: "mica".into(),
            name: "Mica".into(),
            what: Happening::World(vrx_core::Visit {
                world_id: String::new(),
                world: String::new(),
            }),
            at: std::time::SystemTime::now(),
        };
        data.note(vec![Entry {
            id: 7,
            event,
            nameless: Some("room-1".into()),
        }]);
        let by = LooksUp::Instances;
        assert!(!data.knows(&nameless, by));
        let known = Known {
            world_id: "harbor".into(),
            world: "Harbor".into(),
            picture: None,
            people: Some(4),
            here: Vec::new(),
        };
        assert_eq!(data.learn(PLATFORM, "room-1", known.clone(), by), [7]);
        assert_eq!(data.learn(PLATFORM, "room-1", known, by), Vec::<i64>::new());
        assert!(data.knows(&nameless, by));
        let place = data.friend(&key).unwrap().joinable_place().unwrap().clone();
        assert_eq!(
            (place.world.as_str(), place.world_id.as_str()),
            ("Harbor", "harbor")
        );
        assert_eq!(data.people_at(&place), Some(4));
        assert_eq!(
            data.world_name(&Key::new(PLATFORM, "harbor")),
            Some("Harbor")
        );
        let Happening::World(visit) = &data.events[0].event.what else {
            panic!("it is about a world");
        };
        assert_eq!(visit.world, "Harbor");
    }

    /// A room was asked about while it was open. Then the world says something else.
    #[test]
    fn the_newest_word_on_a_room_counts() {
        let mut world = sample().unwrap().worlds.swap_remove(0);
        world.rooms.truncate(1);
        world.capacity = Some(20);
        let mut room = world.rooms[0].clone();
        (room.door, room.people, room.capacity) = (Door::Unknown, Some(3), None);
        let key = Key::new(world.platform, &world.id);
        let door = |data: &Data, id: &str| Some(data.door(&key, data.room(&key, id)?));
        let mut data = Data::default();
        let mut sent = 0;
        let mut says = |data: &mut Data, rooms: &[Room]| {
            sent += 10;
            world.rooms = rooms.to_vec();
            data.open_world(world.clone(), sent);
        };
        says(&mut data, std::slice::from_ref(&room));
        let asked = Room {
            door: Door::Open,
            title: Some("Tea".into()),
            ..room.clone()
        };
        let private = Room {
            id: "never listed".into(),
            ..asked.clone()
        };
        for one in [&asked, &private] {
            data.open_room(&key, one.id.clone(), one.clone(), 11);
        }
        assert_eq!(door(&data, &room.id), Some(Door::Open));

        room.people = Some(20);
        says(&mut data, std::slice::from_ref(&room));
        assert_eq!(door(&data, &room.id), Some(Door::Full));
        let title = |data: &Data| data.room(&key, &room.id).unwrap().title.clone();
        assert_eq!(title(&data).as_deref(), Some("Tea"), "nothing else is lost");
        // The answer to an earlier question comes late.
        data.open_room(&key, room.id.clone(), asked.clone(), 19);
        assert_eq!(door(&data, &room.id), Some(Door::Full));
        assert_eq!(title(&data).as_deref(), Some("Tea"));
        // Saying nothing about it changes nothing.
        let silent = Room {
            people: None,
            ..room.clone()
        };
        says(&mut data, &[silent]);
        assert_eq!(door(&data, &room.id), Some(Door::Full));
        // The world does not know for whom it is closed.
        let shut = Room {
            door: Door::Shut,
            ..asked.clone()
        };
        data.open_room(&key, room.id.clone(), shut, 31);
        room.people = Some(2);
        says(&mut data, std::slice::from_ref(&room));
        assert_eq!(door(&data, &room.id), Some(Door::Shut));

        says(&mut data, &[]);
        assert_eq!(door(&data, &room.id), None, "it is closed");
        assert_eq!(door(&data, &private.id), Some(Door::Open));
        data.open_room(&key, room.id.clone(), asked.clone(), 49);
        assert_eq!(door(&data, &room.id), None, "that was before");
        data.open_room(&key, room.id.clone(), asked.clone(), 51);
        assert_eq!(door(&data, &room.id), Some(Door::Open));
    }

    /// The answers of a room and its world pass each other.
    #[test]
    fn a_room_keeps_what_is_newer_or_only_not_listed() {
        let mut world = sample().unwrap().worlds.swap_remove(0);
        world.rooms.truncate(1);
        let key = Key::new(world.platform, &world.id);
        let mut data = Data::default();
        data.open_world(world.clone(), 1);
        let mut full = world.rooms[0].clone();
        (full.door, full.people) = (Door::Full, Some(20));
        data.open_room(&key, full.id.clone(), full.clone(), 3);
        let mut before = world.clone();
        (before.rooms[0].door, before.rooms[0].people) = (Door::Open, Some(1));
        data.open_world(before, 2);
        let door = |data: &Data| Some(data.door(&key, data.room(&key, &full.id)?));
        assert_eq!(door(&data), Some(Door::Full), "the room was asked later");
        // A world with too many rooms does not say which ones closed.
        let crowded = World {
            rooms: Vec::new(),
            has_more_rooms: true,
            ..world
        };
        data.open_world(crowded, 4);
        assert_eq!(door(&data), Some(Door::Full));
    }

    #[test]
    fn a_short_answer_does_not_wipe_a_long_one() {
        let world = sample().unwrap().worlds.swap_remove(0);
        let short = World {
            creator: None,
            about: None,
            tags: Vec::new(),
            rooms: Vec::new(),
            people: Some(99),
            ..world.clone()
        };
        let mut data = Data::default();
        data.open_world(world.clone(), 1);
        let key = data.list_world(short.clone());
        let known = data.world(&key).unwrap();
        assert_eq!(
            (&known.creator, &known.rooms),
            (&world.creator, &world.rooms)
        );
        assert_eq!(known.people, Some(99));
        // Its own details do say when every room is gone.
        data.open_world(short, 2);
        assert!(data.world(&key).unwrap().rooms.is_empty());
    }
}
