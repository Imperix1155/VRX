//! Puts together what one account's live connection says and what its list of
//! friends says, and notes what friends did.
//!
//! The two overlap: something can happen while the list is on its way. Whatever
//! was heard after VRX asked for the list is newer than the list.

use std::{
    collections::{HashMap, HashSet},
    mem,
    time::SystemTime,
};

use vrx_core::{
    Event, Friend, Happening, InboxItem, Place, Platform, Presence, UserStatus, Visit, Whereabouts,
};
use vrx_platforms::{Here, LooksUp, News, Roster};

use crate::data::{Data, Key};

/// How many lists in a row a friend has to be missing from before VRX says that
/// they are gone.
const LISTS_WITHOUT: u32 = 2;

/// Something that happened, before it is in the list of them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Happened {
    pub event: Event,
    /// As in [`Entry::nameless`](crate::data::Entry::nameless).
    pub nameless: Option<String>,
}

/// A friend as VRX last saw them on the list, for noticing who is new, gone or
/// has another name, also after VRX was closed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listed {
    pub id: String,
    /// Empty for somebody the platform only named so far.
    pub name: String,
    /// How many lists in a row they were missing from.
    pub missed: u32,
}

/// What the connection said about a friend last.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Last {
    /// How they are.
    Here,
    /// That they went offline.
    Left,
}

/// What a friend changed about themselves. Where they are is not in it.
struct Change {
    heard: u64,
    friend: Friend,
    /// Not every change says the status again. This is the last one that did, and when.
    status: Option<(u64, UserStatus)>,
}

pub struct Live {
    platform: Platform,
    looks_up: LooksUp,
    /// The user's own id. Where everyone is can have them in it, too.
    me: String,
    /// Goes up with everything the connection says.
    heard: u64,
    /// When each friend was last heard about, and what.
    about: HashMap<String, (u64, Last)>,
    /// What friends changed about themselves since the last list.
    changed: HashMap<String, Change>,
    /// Friends about whom nobody said how they are since VRX connected, so what VRX has
    /// of them may be old.
    unsure: HashSet<String>,
    /// Who is no friend anymore, and when VRX heard so. A platform may still say where
    /// they went, and that must not bring them back: only the list does, or being added.
    removed: HashMap<String, u64>,
    /// Whom the user put into other groups of favorites, and when.
    regrouped: HashMap<String, u64>,
    /// Everyone who is online, on a platform where only the connection says it.
    online: Option<HashMap<String, Option<Place>>>,
    /// The connection ended after it said that, so nobody knows anymore where they are.
    is_cut_off: bool,
    /// What was true already when VRX connected is not news. Only a platform that
    /// says who is online all at once has something to catch up on.
    catching_up: bool,
    /// Whether the list says who is online, once it was read.
    list_has_presence: Option<bool>,
    /// Whether the platform said since VRX connected where everyone is.
    knows_rooms: bool,
    /// The status the user has themselves, on a platform that says it.
    pub mine: Option<UserStatus>,
    /// When the connection said that.
    mine_heard: u64,
    /// The instance each friend was last seen in. Between two worlds a platform
    /// names none, and coming back to the same one is not a move.
    seen_in: HashMap<String, String>,
    listed: HashMap<String, Listed>,
    /// The user has no friends, as far as VRX knows. So the first one whom the platform
    /// itself calls new is news. Being on a list proves nothing: the empty list can
    /// have been the mistake.
    has_nobody: bool,
    /// Whose friend request the user accepted, until VRX has them as a friend. They are new,
    /// whatever the lists said before.
    accepted: HashSet<String>,
    /// When the platform said that the list is another one now, if VRX has not read a whole
    /// one with somebody in it since. Nothing else makes an empty list believable.
    has_changed: Option<u64>,
    /// Who was online without being on any list so far. A list that still leaves
    /// them out is not read again for them.
    strangers: HashSet<String>,

    /// What friends did. Whoever takes it leaves it empty, as with the rest.
    pub happened: Vec<Happened>,
    /// What came into the inbox.
    pub arrived: Vec<InboxItem>,
    /// Places VRX does not know the world of. The newest is last.
    pub unknown: Vec<Place>,
    /// Friends to save as they are listed now, and the ones to forget.
    pub to_save: Vec<Listed>,
    pub to_forget: Vec<String>,
    /// The list of friends has to be read again.
    pub wants_list: bool,
}

impl Live {
    /// `me` is the user's own id, and `listed` is what an earlier VRX saved.
    pub fn new(platform: Platform, looks_up: LooksUp, me: &str, listed: Vec<Listed>) -> Self {
        let listed = listed.into_iter().map(|one| (one.id.clone(), one));
        Self {
            platform,
            looks_up,
            me: me.to_owned(),
            heard: 0,
            about: HashMap::new(),
            changed: HashMap::new(),
            unsure: HashSet::new(),
            removed: HashMap::new(),
            regrouped: HashMap::new(),
            online: None,
            is_cut_off: false,
            catching_up: true,
            list_has_presence: None,
            knows_rooms: false,
            mine: None,
            mine_heard: 0,
            seen_in: HashMap::new(),
            listed: listed.collect(),
            has_nobody: false,
            accepted: HashSet::new(),
            has_changed: None,
            strangers: HashSet::new(),
            happened: Vec::new(),
            arrived: Vec::new(),
            unknown: Vec::new(),
            to_save: Vec::new(),
            to_forget: Vec::new(),
            wants_list: false,
        }
    }

    /// Ask for this right before asking for the list of friends, and hand it to
    /// [`Live::read`] with the answer.
    pub const fn now(&self) -> u64 {
        self.heard
    }

    /// VRX knows better than any list from before now which groups of favorites this
    /// friend is in.
    pub fn regrouped(&mut self, id: &str) {
        self.heard += 1;
        self.regrouped.insert(id.to_owned(), self.heard);
    }

    /// The user accepted a friend request, and VRX does not have them as a friend yet.
    pub fn accepted(&mut self, id: &str) {
        self.accepted.insert(id.to_owned());
    }

    /// The status the user has, if the connection said it after `asked`, which is what
    /// [`Live::now`] said.
    pub fn mine_since(&self, asked: u64) -> Option<UserStatus> {
        self.mine.filter(|_| self.mine_heard > asked)
    }

    /// Everyone who is a friend, as far as VRX knows.
    pub fn listed(&self) -> Vec<Listed> {
        self.listed.values().cloned().collect()
    }

    /// Whether what the connection says about friends just happened. Until the list was
    /// read, or everyone who is online was named, it may have been so for long.
    pub fn hears_news(&self) -> bool {
        self.list_has_presence
            .is_some_and(|has_presence| has_presence || !self.catching_up)
    }

    /// Whether the list says who is online and where. Otherwise only the connection does.
    pub fn list_says_who_is_online(&self) -> bool {
        self.list_has_presence == Some(true)
    }

    /// Whether anything said so far who is online. Without that, everybody looks offline.
    pub fn saw_who_is_online(&self) -> bool {
        self.list_says_who_is_online() || self.online.is_some()
    }

    /// Whether that is still so, and VRX knows where they are, too.
    pub fn sees_who_is_online(&self) -> bool {
        self.list_says_who_is_online() || self.online.is_some() && !self.is_cut_off
    }

    /// Whether friends still are where VRX saw them last. While there was no
    /// connection, any of them may have gone.
    pub fn knows_rooms(&self) -> bool {
        self.knows_rooms && self.hears_news()
    }

    /// Where the user is, and which friends are there too. `None` when the connection
    /// does not say where everyone is.
    pub fn my_room(&self, data: &Data) -> Option<(Option<Place>, Vec<Here>)> {
        let online = self.online.as_ref().filter(|_| self.knows_rooms)?;
        let Some(mut mine) = online.get(&self.me).cloned().flatten() else {
            return Some((None, Vec::new()));
        };
        data.fill_in(&mut mine, self.looks_up);
        let is_here = |place: &Place| place.instance_id == mine.instance_id;
        let here = online
            .iter()
            .filter(|(id, place)| **id != self.me && place.as_ref().is_some_and(is_here));
        let here = here.map(|(id, _)| Here {
            id: id.clone(),
            name: data
                .friend(&self.key(id))
                .map(|friend| friend.name.clone())
                .unwrap_or_default(),
        });
        let here = here.collect();
        Some((Some(mine), here))
    }

    /// The user's own place, where the connection says it.
    fn my_place(&self) -> Option<&Place> {
        let online = self.online.as_ref().filter(|_| self.knows_rooms)?;
        online.get(&self.me)?.as_ref()
    }

    pub fn my_instance(&self) -> Option<&str> {
        self.my_place().map(|place| place.instance_id.as_str())
    }

    /// The same if VRX does not know which world that is.
    pub fn mine_unknown(&self, data: &Data) -> Option<&Place> {
        let mine = self.my_place()?;
        (!data.knows(mine, self.looks_up)).then_some(mine)
    }

    fn key(&self, id: &str) -> Key {
        Key::new(self.platform, id)
    }

    /// Takes in one thing the connection said.
    pub fn hear(&mut self, data: &mut Data, news: News) {
        self.heard += 1;
        match news {
            News::Connected => {
                self.catching_up = true;
                self.knows_rooms = false;
                // What the last connection said may not be true anymore.
                self.online = None;
                let known = data.friends().values();
                let known = known.filter(|friend| friend.platform == self.platform);
                self.unsure = known.map(|friend| friend.id.clone()).collect();
                self.wants_list = true;
            }
            News::CameOnline(friend) | News::Friend(friend)
                if self.removed.contains_key(&friend.id) => {}
            News::CameOnline(friend) => self.is_here(data, friend, Presence::Offline),
            News::Friend(friend) => self.is_here(data, friend, Presence::InGame),
            News::Changed(friend) => {
                let before = self.changed.remove(&friend.id);
                let status = friend.status.map(|status| (self.heard, status));
                let change = Change {
                    heard: self.heard,
                    friend: friend.clone(),
                    status: status.or_else(|| before?.status),
                };
                self.changed.insert(friend.id.clone(), change);
                if let Some(before) = data.friend(&Key::of(&friend)) {
                    let friend = changed(friend, before);
                    self.rename(&friend, false);
                    self.put(data, friend, false);
                }
            }
            News::Offline(id) => {
                self.heard_about(&id, Last::Left);
                if let Some(online) = &mut self.online {
                    online.remove(&id);
                }
                let gone = |friend: &Friend| {
                    let mut friend = friend.clone();
                    leave(&mut friend);
                    friend
                };
                if let Some(friend) = data.friend(&self.key(&id)).map(gone) {
                    self.put(data, friend, false);
                }
            }
            News::Added(friend) => {
                self.removed.remove(&friend.id);
                data.is_friend_now(&Key::of(&friend));
                self.heard_about(&friend.id, Last::Here);
                if self.has_nobody && data.friend(&Key::of(&friend)).is_none() {
                    // The next whole list is still the first one with somebody in it, so
                    // whoever the empty one left out by mistake is not new on that.
                    self.happen(&friend.id, &friend.name, Happening::Added, None);
                } else {
                    self.rename(&friend, true);
                }
                self.accepted.remove(&friend.id);
                self.put(data, friend, false);
            }
            News::Removed(id) => {
                self.removed.insert(id.clone(), self.heard);
                self.unlist(&id);
                data.friends_mut().remove(&self.key(&id));
                self.seen_in.remove(&id);
            }
            News::Online(online) => {
                self.is_online(data, online);
                self.catching_up = false;
                self.knows_rooms = true;
            }
            News::Here(id, place) => {
                match data.friend(&self.key(&id)).cloned() {
                    Some(mut friend) => {
                        self.heard_about(&id, Last::Here);
                        be(&mut friend, Some(&place));
                        self.put(data, friend, self.catching_up);
                    }
                    None => self.is_stranger(&id),
                }
                self.online.get_or_insert_default().insert(id, place);
            }
            News::OtherFriends => {
                self.wants_list = true;
                self.has_changed = Some(self.heard);
            }
            News::Inbox(item) => {
                if data.receive(item.clone()) {
                    self.arrived.push(item);
                }
            }
            News::InboxGone(id) => {
                let is_it = |one: &InboxItem| one.platform == self.platform && one.id == id;
                data.inbox.retain(|one| !is_it(one));
            }
            News::InboxEmpty => data.inbox.retain(|one| one.platform != self.platform),
            News::Mine(status) => (self.mine, self.mine_heard) = (Some(status), self.heard),
        }
    }

    /// The connection ended. Where only it says who is online, nobody knows now
    /// where they are. The next one says it again.
    pub fn cut_off(&mut self, data: &mut Data) {
        let Some(online) = &mut self.online else {
            return;
        };
        for place in online.values_mut() {
            *place = None;
        }
        self.is_cut_off = true;
        self.forget_places(data);
    }

    /// Nobody can be joined until the platform says again where they are.
    pub fn forget_places(&self, data: &mut Data) {
        let friends = data.friends_mut().values_mut();
        for friend in friends.filter(|friend| friend.platform == self.platform) {
            friend.lose();
        }
    }

    /// The connection says how a friend is now. `before` is how they were until then, if
    /// VRX only knows that from before it connected: nobody comes online just by moving.
    fn is_here(&mut self, data: &mut Data, friend: Friend, before: Presence) {
        if self.unsure.contains(&friend.id)
            && let Some(known) = data.friends_mut().get_mut(&Key::of(&friend))
        {
            known.presence = before;
        }
        self.heard_about(&friend.id, Last::Here);
        self.rename(&friend, false);
        self.put(data, friend, false);
    }

    fn heard_about(&mut self, id: &str, last: Last) {
        self.unsure.remove(id);
        self.about.insert(id.to_owned(), (self.heard, last));
    }

    /// What the connection said about somebody after VRX `asked` for the list.
    fn since(&self, asked: u64, id: &str) -> Option<Last> {
        let (heard, last) = self.about.get(id)?;
        (*heard > asked).then_some(*last)
    }

    /// Somebody is online whom VRX has no name for. The list has it, and the first one is
    /// on its way anyway.
    fn is_stranger(&mut self, id: &str) {
        if self.list_has_presence.is_some() && id != self.me && !self.removed.contains_key(id) {
            self.wants_list |= self.strangers.insert(id.to_owned());
        }
    }

    /// Everyone in `online` is, and nobody else.
    fn is_online(&mut self, data: &mut Data, online: Vec<(String, Option<Place>)>) {
        let online: HashMap<String, Option<Place>> = online.into_iter().collect();
        let theirs = data.friends().values();
        let friends: Vec<Friend> = theirs
            .filter(|friend| friend.platform == self.platform)
            .filter_map(|friend| {
                let mut after = friend.clone();
                be(&mut after, online.get(&friend.id));
                if let Some(place) = after.place_mut() {
                    data.fill_in(place, self.looks_up);
                }
                (after != *friend).then_some(after)
            })
            .collect();
        for friend in friends {
            self.put(data, friend, self.catching_up);
        }
        for id in online.keys() {
            if data.friend(&self.key(id)).is_some() {
                self.heard_about(id, Last::Here);
            } else {
                self.is_stranger(id);
            }
        }
        // Everybody else is offline.
        self.unsure.clear();
        (self.online, self.is_cut_off) = (Some(online), false);
    }

    /// Takes in the list of friends. `asked` is what [`Live::now`] said when VRX
    /// asked for it.
    pub fn read(&mut self, data: &mut Data, roster: Roster, asked: u64) {
        self.list_has_presence = Some(roster.has_presence);
        if self.mine_heard <= asked {
            self.mine = roster.mine.or(self.mine);
        }
        let is_first = self.listed.is_empty();
        let is_empty = roster.friends.is_empty();
        // What was heard before is in the list.
        let mut changes = mem::take(&mut self.changed);
        changes.retain(|_, change| change.heard > asked);
        let mut present = HashSet::new();
        for mut friend in roster.friends {
            if self.removed.get(&friend.id).is_some_and(|at| *at > asked) {
                continue;
            }
            self.removed.remove(&friend.id);
            let since = self.since(asked, &friend.id);
            let regrouped = self.regrouped.get(&friend.id);
            if let Some(known) = data.friend(&Key::of(&friend))
                && regrouped.is_some_and(|at| *at > asked)
            {
                friend.favorite_groups.clone_from(&known.favorite_groups);
            }
            present.insert(friend.id.clone());
            self.unsure.remove(&friend.id);
            data.is_friend_now(&Key::of(&friend));
            match data.friend(&Key::of(&friend)) {
                Some(_) | None if !roster.has_presence => {
                    let online = self.online.as_ref().and_then(|all| all.get(&friend.id));
                    be(&mut friend, online);
                    if self.is_cut_off {
                        friend.lose();
                    }
                }
                Some(live) if since.is_some() => {
                    // The connection never says this, so only the list knows.
                    let groups = friend.favorite_groups.take();
                    friend = live.clone();
                    friend.favorite_groups = groups;
                }
                live => {
                    if let Some(live) = live {
                        keep_status(&mut friend, live);
                    }
                    if since == Some(Last::Left) {
                        friend.presence = Presence::Offline;
                    }
                }
            }
            let last = self.about.get(&friend.id).map(|(heard, _)| *heard);
            let is_newer = |heard: u64| heard > asked && last < Some(heard);
            let change = changes.get(&friend.id);
            if let Some(change) = change.filter(|change| is_newer(change.heard)) {
                friend = changed(change.friend.clone(), &friend);
                // It can be one that hides where they are.
                let status = change.status.filter(|(heard, _)| is_newer(*heard));
                friend.status = status.map(|(_, status)| status).or(friend.status);
            }
            if friend.presence == Presence::Offline {
                leave(&mut friend);
            }
            if !is_first {
                self.rename(&friend, true);
            } else if roster.complete {
                // Without an earlier list nobody else is new. One with gaps is none: whoever
                // is missing from it would be new the next time.
                if self.accepted.contains(&friend.id) {
                    self.happen(&friend.id, &friend.name, Happening::Added, None);
                }
                self.list(&friend);
            }
            if let Some(place) = friend.place_mut() {
                data.fill_in(place, self.looks_up);
            }
            self.remember_place(&mut friend);
            self.want(data, &friend);
            data.friends_mut().insert(Key::of(&friend), friend);
        }
        if roster.has_presence {
            self.knows_rooms = true;
            // Whoever nobody named can be anywhere by now.
            for id in &self.unsure {
                if let Some(friend) = data.friends_mut().get_mut(&self.key(id)) {
                    friend.lose();
                }
            }
        }
        // Whoever the platform still names is a friend, although it says nothing else about
        // them. On the next list they would be new otherwise.
        for id in roster.only_named {
            if self.removed.get(&id).is_some_and(|at| *at > asked) {
                continue;
            }
            if is_first && roster.complete {
                self.list_named(data, &id);
            }
            present.insert(id);
        }
        // Whoever was heard about since then is not missing either.
        let about = self.about.iter().filter(|(_, (heard, _))| *heard > asked);
        present.extend(about.map(|(id, _)| id.clone()));
        present.extend(changes.into_keys());
        // Only lists in a row count, so whoever is still a friend begins anew. One with gaps
        // can say that, too, but not who is missing.
        for id in &present {
            if let Some(listed) = self.listed.get_mut(id).filter(|one| one.missed > 0) {
                listed.missed = 0;
                self.to_save.push(listed.clone());
            }
        }
        if !roster.complete {
            return;
        }
        // A platform that is not itself can answer with nobody. That nobody is left of
        // several is not believed at all, and of one only if the platform said more.
        let is_believed = !is_empty || self.has_changed.is_some() && self.listed.len() == 1;
        let missing = self.listed.keys().filter(|id| !present.contains(*id));
        let missing: Vec<String> = missing.filter(|_| is_believed).cloned().collect();
        self.has_nobody = is_empty && self.listed.is_empty();
        let changed = self.has_changed.take();
        self.has_changed = changed.filter(|at| is_empty || *at > asked);
        for id in missing {
            let Some(listed) = self.listed.get_mut(&id) else {
                continue;
            };
            listed.missed += 1;
            if listed.missed >= LISTS_WITHOUT {
                // What the connection still has to say about them does not bring them
                // back either.
                self.removed.insert(id.clone(), asked);
                self.unlist(&id);
            } else {
                self.to_save.push(listed.clone());
            }
        }
        // Whoever is missing for the first time may only be left out by mistake. But
        // until that is clear, nobody can join them.
        data.friends_mut().retain(|_, friend| {
            let id = &friend.id;
            let is_ours = friend.platform == self.platform;
            if !is_ours || present.contains(id) {
                return true;
            }
            let stays = self.listed.contains_key(id);
            friend.lose();
            stays
        });
    }

    /// Puts a friend as they are now in the place of how they were. `silently`
    /// notes nothing.
    fn put(&mut self, data: &mut Data, mut friend: Friend, silently: bool) {
        if let Some(place) = friend.place_mut() {
            data.fill_in(place, self.looks_up);
        }
        let key = Key::of(&friend);
        let was = data.friend(&key).map(|before| {
            fill_gaps(&mut friend, before);
            before.presence
        });
        if friend.presence == Presence::Offline {
            leave(&mut friend);
        }
        if let Some(was) = was.filter(|_| !silently) {
            self.note(was, &mut friend);
        }
        self.remember_place(&mut friend);
        self.want(data, &friend);
        data.friends_mut().insert(key, friend);
    }

    /// Which instance it is, for telling a move from staying.
    fn room(&self, friend: &mut Friend) -> Option<String> {
        Some(room(friend.place_mut()?, self.looks_up))
    }

    /// Notes what a friend did, now that they are like this and were `was`. A
    /// place they hide is in none of it.
    fn note(&mut self, was: Presence, friend: &mut Friend) {
        let room = self.room(friend);
        let visit = match friend.whereabouts() {
            Whereabouts::At(place) => Some((Visit::from(place), self.looks_up.key(place))),
            Whereabouts::Private | Whereabouts::Nowhere => None,
        };
        let is_nameless = |(visit, _): &&(Visit, &str)| visit.world.is_empty();
        let nameless = visit.as_ref().filter(is_nameless);
        let nameless = nameless.map(|(_, key)| (*key).to_owned());
        let visit = visit.map(|(visit, _)| visit);
        let what = match (was, friend.presence) {
            (Presence::Offline, Presence::Offline) => return,
            (Presence::Offline, _) => Happening::Online(visit),
            (_, Presence::Offline) => Happening::Offline,
            (_, Presence::Active) => return,
            (_, Presence::InGame) => {
                let Some(visit) = visit.filter(|_| self.seen_in.get(&friend.id) != room.as_ref())
                else {
                    return;
                };
                Happening::World(visit)
            }
        };
        let nameless = match what {
            Happening::Offline => None,
            Happening::Online(_)
            | Happening::World(_)
            | Happening::Renamed(_)
            | Happening::Added
            | Happening::Removed => nameless,
        };
        self.happen(&friend.id, &friend.name, what, nameless);
    }

    fn happen(&mut self, id: &str, name: &str, what: Happening, nameless: Option<String>) {
        if name.trim().is_empty() {
            return;
        }
        let event = Event {
            platform: self.platform,
            friend_id: id.to_owned(),
            name: name.to_owned(),
            what,
            at: SystemTime::now(),
        };
        self.happened.push(Happened { event, nameless });
    }

    fn remember_place(&mut self, friend: &mut Friend) {
        match friend.presence {
            Presence::InGame => {
                if let Some(room) = self.room(friend) {
                    self.seen_in.insert(friend.id.clone(), room);
                }
            }
            Presence::Active | Presence::Offline => {
                self.seen_in.remove(&friend.id);
            }
        }
    }

    /// Notes that VRX does not know the world a friend is in, if they show it.
    fn want(&mut self, data: &Data, friend: &Friend) {
        let Whereabouts::At(place) = friend.whereabouts() else {
            return;
        };
        if !data.knows(place, self.looks_up) {
            self.unknown.push(place.clone());
        }
    }

    fn list(&mut self, friend: &Friend) {
        if !friend.name.trim().is_empty() {
            self.list_as(&friend.id, &friend.name);
        }
    }

    /// Lists somebody whom the platform only named. Their name comes with the next news
    /// about them, unless that was there already.
    fn list_named(&mut self, data: &Data, id: &str) {
        let known = data.friend(&self.key(id));
        self.list_as(id, known.map_or("", |friend| &friend.name));
    }

    fn list_as(&mut self, id: &str, name: &str) {
        let listed = Listed {
            id: id.to_owned(),
            name: name.to_owned(),
            missed: 0,
        };
        self.accepted.remove(id);
        self.to_save.push(listed.clone());
        self.listed.insert(id.to_owned(), listed);
    }

    /// Notices a new name, and a new friend when `adds` says that this is the
    /// platform's word on who is one.
    fn rename(&mut self, friend: &Friend, adds: bool) {
        // Before the first list, nobody can be new.
        if self.listed.is_empty() || friend.name.trim().is_empty() {
            return;
        }
        match self.listed.get(&friend.id) {
            Some(listed) if listed.name == friend.name && listed.missed == 0 => return,
            Some(listed) if listed.name == friend.name || listed.name.is_empty() => {}
            Some(listed) => {
                let before = Happening::Renamed(listed.name.clone());
                self.happen(&friend.id, &friend.name, before, None);
            }
            None if adds => self.happen(&friend.id, &friend.name, Happening::Added, None),
            None => return,
        }
        self.list(friend);
    }

    fn unlist(&mut self, id: &str) {
        if let Some(listed) = self.listed.remove(id) {
            self.happen(id, &listed.name, Happening::Removed, None);
            self.to_forget.push(listed.id);
            self.has_nobody = self.listed.is_empty();
        }
    }
}

/// Names an instance. Where the platform looks up instances, a place may not say
/// yet which world it is in.
pub fn room(place: &Place, looks_up: LooksUp) -> String {
    match looks_up {
        LooksUp::Worlds => format!("{}:{}", place.world_id, place.instance_id),
        LooksUp::Instances => place.instance_id.clone(),
    }
}

/// News can leave out somebody's status. It did not change then, and it may be
/// one that hides where they are.
const fn keep_status(friend: &mut Friend, before: &Friend) {
    match friend.presence {
        Presence::InGame | Presence::Active if friend.status.is_none() => {
            friend.status = before.status;
        }
        Presence::InGame | Presence::Active | Presence::Offline => {}
    }
}

/// What the news leaves out is as before.
fn fill_gaps(friend: &mut Friend, before: &Friend) {
    if friend.name.trim().is_empty() {
        friend.name.clone_from(&before.name);
    }
    if friend.picture.is_none() {
        friend.picture.clone_from(&before.picture);
    }
    if friend.favorite_groups.is_none() {
        let groups = &before.favorite_groups;
        friend.favorite_groups.clone_from(groups);
    }
    friend.trust = friend.trust.or(before.trust);
    keep_status(friend, before);
}

/// A friend who changed something about themselves. Where they are is not in that.
fn changed(mut friend: Friend, before: &Friend) -> Friend {
    friend.presence = before.presence;
    friend.stay_as(before);
    fill_gaps(&mut friend, before);
    friend
}

/// Makes a friend offline. What they wrote as their status goes with it.
fn leave(friend: &mut Friend) {
    friend.presence = Presence::Offline;
    friend.status = None;
    friend.says = None;
    friend.move_to(None);
}

/// Where a list of everyone online says that a friend is. `None` is not in it.
fn be(friend: &mut Friend, online: Option<&Option<Place>>) {
    match online {
        Some(place) => {
            friend.presence = Presence::InGame;
            friend.move_to(place.clone());
        }
        None => leave(friend),
    }
}

#[cfg(test)]
mod tests {
    use vrx_core::{AccessTier, Request, UserStatus};
    use vrx_platforms::Known;

    use super::*;

    const PLATFORM: Platform = Platform::ALL[0];

    fn place(world: &str, instance: &str) -> Option<Place> {
        Some(Place {
            world_id: world.into(),
            world: String::new(),
            instance_id: instance.into(),
            access: AccessTier::Public.on(PLATFORM),
        })
    }

    fn friend(id: &str, presence: Presence, place: Option<Place>) -> Friend {
        let mut friend = Friend::new(PLATFORM, id.into(), format!("Name of {id}"), presence);
        friend.status = (presence != Presence::Offline).then_some(UserStatus::Online);
        friend.in_place(place)
    }

    fn roster(friends: Vec<Friend>) -> Roster {
        Roster {
            friends,
            complete: true,
            only_named: Vec::new(),
            has_presence: true,
            mine: None,
        }
    }

    /// Someone who read the list once: Mica is offline, Iris is in a world.
    fn start(looks_up: LooksUp) -> (Live, Data) {
        let (mut live, mut data) = (
            Live::new(PLATFORM, looks_up, "me", Vec::new()),
            Data::default(),
        );
        live.hear(&mut data, News::Connected);
        let friends = vec![
            friend("mica", Presence::Offline, None),
            friend("iris", Presence::InGame, place("harbor", "1")),
        ];
        let asked = live.now();
        live.read(&mut data, roster(friends), asked);
        assert_eq!(live.happened, []);
        (live, data)
    }

    fn done(live: &mut Live) -> Vec<Happening> {
        let happened = live.happened.drain(..);
        happened.map(|one| one.event.what).collect()
    }

    fn visit(world: &str) -> Visit {
        Visit {
            world_id: world.into(),
            world: String::new(),
        }
    }

    #[test]
    fn coming_online_moving_and_leaving_are_noted_once() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let mut say = |live: &mut Live, news| live.hear(&mut data, news);
        let mica = |place| News::Friend(friend("mica", Presence::InGame, place));
        say(&mut live, mica(place("harbor", "1")));
        assert_eq!(done(&mut live), [Happening::Online(Some(visit("harbor")))]);
        // The same place again, between worlds, and back.
        say(&mut live, mica(place("harbor", "1")));
        say(&mut live, mica(None));
        say(&mut live, mica(place("harbor", "1")));
        assert_eq!(done(&mut live), []);
        say(&mut live, mica(None));
        say(&mut live, mica(place("garden", "1")));
        assert_eq!(done(&mut live), [Happening::World(visit("garden"))]);
        say(&mut live, News::Offline("mica".into()));
        say(&mut live, News::Offline("mica".into()));
        assert_eq!(done(&mut live), [Happening::Offline]);
    }

    #[test]
    fn a_hidden_place_is_in_nothing_that_is_noted() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        live.unknown.clear();
        for world in ["harbor", "garden"] {
            let mut mica = friend("mica", Presence::InGame, place(world, "1"));
            mica.status = Some(UserStatus::AskMe);
            live.hear(&mut data, News::Friend(mica));
        }
        assert_eq!(done(&mut live), [Happening::Online(None)]);
        assert_eq!(live.unknown, [], "VRX does not ask about it either");
    }

    /// The message about a move can leave out the status.
    #[test]
    fn a_status_stays_until_there_is_another_one() {
        for hides in [UserStatus::AskMe, UserStatus::Busy, UserStatus::Other] {
            let (mut live, mut data) = start(LooksUp::Worlds);
            live.unknown.clear();
            let with = |status, world| {
                let mut iris = friend("iris", Presence::InGame, place(world, "1"));
                iris.status = status;
                iris
            };
            live.hear(&mut data, News::Changed(with(Some(hides), "")));
            live.hear(&mut data, News::Friend(with(None, "garden")));
            let iris = Key::new(PLATFORM, "iris");
            assert_eq!(data.friend(&iris).unwrap().status, Some(hides));
            let asked = live.now();
            let mica = friend("mica", Presence::Offline, None);
            let list = roster(vec![mica, with(None, "garden")]);
            live.read(&mut data, list, asked);
            assert_eq!(data.friend(&iris).unwrap().joinable_place(), None);
            assert!(data.hot_rooms(&vrx_ui::Ui::default(), 1).is_empty());
            assert_eq!(done(&mut live), []);
            assert_eq!(live.unknown, []);
            // When they say so themselves, everyone may see it again.
            live.hear(
                &mut data,
                News::Friend(with(Some(UserStatus::Online), "pier")),
            );
            assert_eq!(done(&mut live), [Happening::World(visit("pier"))]);
        }
        // Nobody knows how they are, so nobody may see where.
        let (mut live, mut data) = start(LooksUp::Worlds);
        let mut mica = friend("mica", Presence::InGame, place("garden", "1"));
        mica.status = None;
        live.hear(&mut data, News::Friend(mica));
        assert_eq!(done(&mut live), [Happening::Online(None)]);
    }

    #[test]
    fn what_was_heard_after_the_question_beats_the_list() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let asked = live.now();
        let online = friend("mica", Presence::InGame, place("harbor", "1"));
        live.hear(&mut data, News::Friend(online));
        live.hear(
            &mut data,
            News::Added(friend("rin", Presence::Offline, None)),
        );
        let mut late = friend("mica", Presence::Offline, None);
        late.favorite_groups = Some(vec!["Close friends".into()]);
        let iris = friend("iris", Presence::Offline, None);
        live.read(&mut data, roster(vec![late, iris]), asked);
        let get = |id: &str| data.friend(&Key::new(PLATFORM, id)).cloned();
        let mica = get("mica").unwrap();
        assert_eq!(mica.presence, Presence::InGame);
        assert_eq!(mica.favorite_groups, Some(vec!["Close friends".into()]));
        assert_eq!(get("iris").unwrap().presence, Presence::Offline);
        assert!(get("rin").is_some(), "the list was too old to have them");
    }

    /// Where they are is not in a change, and the list is newer about that.
    #[test]
    fn a_change_while_the_list_is_on_its_way_is_about_the_rest() {
        let changed = |id: &str, status| {
            let mut friend = friend(id, Presence::Offline, None);
            friend.name = "New name".into();
            friend.status = status;
            friend.says = Some("Busy day".into());
            News::Changed(friend)
        };
        let lists = || {
            roster(vec![
                friend("iris", Presence::InGame, place("garden", "7")),
                friend("mica", Presence::Offline, None),
                friend("rin", Presence::InGame, place("pier", "1")),
            ])
        };
        let look = |data: &Data, id: &str| {
            let friend = data.friend(&Key::new(PLATFORM, id)).unwrap();
            let world = friend.joinable_place().map(|it| it.world_id.clone());
            let world = world.unwrap_or_default();
            (friend.name.clone(), friend.status, world)
        };
        let (join_me, ask_me) = (Some(UserStatus::JoinMe), Some(UserStatus::AskMe));
        let new = |status, world: &str| ("New name".to_owned(), status, world.to_owned());

        let (mut live, mut data) = start(LooksUp::Worlds);
        live.hear(&mut data, News::Connected);
        let asked = live.now();
        // VRX does not know Rin yet.
        for (id, status) in [("iris", join_me), ("mica", join_me), ("rin", ask_me)] {
            live.hear(&mut data, changed(id, status));
        }
        live.read(&mut data, lists(), asked);
        assert_eq!(look(&data, "iris"), new(join_me, "garden"));
        assert_eq!(look(&data, "rin"), new(ask_me, ""));
        assert_eq!(look(&data, "mica"), new(None, ""), "still offline");
        let mica = data.friend(&Key::new(PLATFORM, "mica")).unwrap();
        assert_eq!(mica.says, None);

        // What the connection says about where they are is newer, before a change and
        // after it.
        for moves_first in [true, false] {
            let asked = live.now();
            let mut moves = friend("iris", Presence::InGame, place("harbor", "3"));
            moves.name = "Newest".into();
            let mut news = vec![News::Friend(moves), changed("iris", ask_me)];
            if !moves_first {
                news.reverse();
            }
            for news in news {
                live.hear(&mut data, news);
            }
            live.read(&mut data, lists(), asked);
            let expected = if moves_first {
                new(ask_me, "")
            } else {
                ("Newest".into(), Some(UserStatus::Online), "harbor".into())
            };
            assert_eq!(look(&data, "iris"), expected);
        }
        // The next list knows it all.
        let asked = live.now();
        live.read(&mut data, lists(), asked);
        let (name, _, world) = look(&data, "iris");
        assert_eq!((name.as_str(), world.as_str()), ("Name of iris", "garden"));
    }

    /// The last thing heard about them left their status out. The one from before that counts
    /// if it is newer than the list, also on the first list of all.
    #[test]
    fn a_change_without_a_status_shows_nobody_who_hides() {
        let changes = |name: &str, status| {
            let mut change = friend("iris", Presence::Offline, None);
            change.name = name.into();
            change.status = status;
            News::Changed(change)
        };
        let nobody = Live::new(PLATFORM, LooksUp::Worlds, "me", Vec::new());
        for (mut live, mut data) in [(nobody, Data::default()), start(LooksUp::Worlds)] {
            for hides_in_list in [false, true] {
                live.hear(&mut data, News::Connected);
                let (shows, hides) = (UserStatus::Online, UserStatus::AskMe);
                let (said, listed) = if hides_in_list {
                    (shows, hides)
                } else {
                    (hides, shows)
                };
                let before = live.now();
                live.hear(&mut data, changes("Iris", Some(said)));
                let asked = if hides_in_list { live.now() } else { before };
                live.hear(&mut data, changes("Iris II", None));
                let mut iris = friend("iris", Presence::InGame, place("garden", "7"));
                iris.status = Some(listed);
                live.read(&mut data, roster(vec![iris]), asked);
                let iris = data.friend(&Key::new(PLATFORM, "iris")).unwrap();
                assert_eq!(iris.name, "Iris II");
                assert_eq!(iris.status, Some(hides), "in the list: {hides_in_list}");
                assert_eq!(iris.whereabouts(), Whereabouts::Private);
            }
        }
    }

    /// A list with gaps says nothing about who was a friend before.
    #[test]
    fn whoever_a_first_list_leaves_out_is_not_new_on_the_next() {
        let (mut live, mut data) = (
            Live::new(PLATFORM, LooksUp::Worlds, "me", Vec::new()),
            Data::default(),
        );
        live.hear(&mut data, News::Connected);
        let all = ["mica", "iris", "rin"].map(|id| friend(id, Presence::Offline, None));
        for count in [1, 2, 3] {
            let list = Roster {
                complete: count == 3,
                ..roster(all[..count].to_vec())
            };
            let asked = live.now();
            live.read(&mut data, list, asked);
            assert_eq!(data.friends().len(), count);
            assert_eq!(done(&mut live), []);
        }
        assert_eq!(live.to_save.len(), 3);
        let asked = live.now();
        let kai = friend("kai", Presence::Offline, None);
        live.read(&mut data, roster([&all[..], &[kai]].concat()), asked);
        assert_eq!(done(&mut live), [Happening::Added]);
    }

    /// While there was no connection, friends came online whom VRX still has as offline.
    #[test]
    fn nobody_comes_online_by_moving_after_a_break() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let ids = ["mica", "kai", "rin", "sam"];
        let friends = ids.map(|id| friend(id, Presence::Offline, None));
        let iris = friend("iris", Presence::InGame, place("harbor", "1"));
        let asked = live.now();
        live.read(&mut data, roster([&friends[..], &[iris]].concat()), asked);
        done(&mut live);

        live.hear(&mut data, News::Connected);
        let mut hear = |news| {
            live.hear(&mut data, news);
            done(&mut live)
        };
        let is_in = |id: &str, place| friend(id, Presence::InGame, place);
        assert_eq!(hear(News::Friend(is_in("mica", None))), []);
        let moved = hear(News::Friend(is_in("kai", place("pier", "1"))));
        assert_eq!(moved, [Happening::World(visit("pier"))]);
        let website = friend("sam", Presence::Active, None);
        assert_eq!(hear(News::Friend(website)), []);
        // The platform's own word counts, also about somebody who was online before.
        let came = hear(News::CameOnline(is_in("rin", None)));
        assert_eq!(came, [Happening::Online(None)]);
        let came = hear(News::CameOnline(is_in("iris", place("harbor", "1"))));
        assert_eq!(came, [Happening::Online(Some(visit("harbor")))]);
        // From then on VRX knows how they are.
        assert_eq!(hear(News::CameOnline(is_in("rin", None))), []);
        assert_eq!(hear(News::Offline("mica".into())), [Happening::Offline]);
        let came = hear(News::Friend(is_in("mica", None)));
        assert_eq!(came, [Happening::Online(None)]);
    }

    /// Some records can never be read, and then no list is ever whole.
    #[test]
    fn after_a_list_with_gaps_nobody_stays_where_they_were_before_the_break() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let kai = friend("kai", Presence::InGame, place("harbor", "1"));
        live.hear(&mut data, News::Added(kai));
        live.hear(&mut data, News::Connected);
        assert!(!live.knows_rooms());
        let kai = friend("kai", Presence::InGame, place("pier", "2"));
        live.hear(&mut data, News::Friend(kai));
        let list = Roster {
            complete: false,
            ..roster(vec![friend("mica", Presence::InGame, place("pier", "2"))])
        };
        let asked = live.now();
        live.read(&mut data, list, asked);
        assert!(live.knows_rooms());
        let is_there = |id: &str| {
            let friend = data.friend(&Key::new(PLATFORM, id)).unwrap();
            friend.joinable_place().is_some()
        };
        assert!(is_there("kai") && is_there("mica"));
        assert!(!is_there("iris"), "nobody said anything about her");
    }

    #[test]
    fn whoever_is_offline_has_no_status() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let says = |presence| {
            let mut mica = friend("mica", presence, None);
            mica.status = Some(UserStatus::Online);
            mica.says = Some("Come and hang out".into());
            mica
        };
        let mica = |data: &Data| {
            let mica = data.friend(&Key::new(PLATFORM, "mica")).unwrap();
            (mica.status, mica.says.clone())
        };
        let asked = live.now();
        live.read(&mut data, roster(vec![says(Presence::Active)]), asked);
        assert!(mica(&data).1.is_some());
        live.read(&mut data, roster(vec![says(Presence::Offline)]), asked);
        assert_eq!(mica(&data), (None, None));
        live.hear(&mut data, News::Changed(says(Presence::Offline)));
        assert_eq!(mica(&data), (None, None));
    }

    /// Not every platform says that a request was accepted in the game.
    #[test]
    fn a_request_goes_when_they_are_a_friend() {
        let request = |from: &str, what| {
            News::Inbox(InboxItem {
                platform: PLATFORM,
                id: format!("{from} {what:?}"),
                from: from.into(),
                from_id: from.into(),
                what,
                at: SystemTime::now(),
            })
        };
        let (mut live, mut data) = start(LooksUp::Worlds);
        for from in ["kai", "rin", "sam"] {
            live.hear(&mut data, request(from, Request::Friend));
        }
        live.hear(&mut data, request("kai", Request::AsksForInvite));
        let kai = || friend("kai", Presence::Offline, None);
        live.hear(&mut data, News::Added(kai()));
        let from = |data: &Data| {
            let mut from: Vec<_> = data.inbox.iter().map(|it| it.from_id.clone()).collect();
            from.sort();
            from
        };
        assert_eq!(
            from(&data),
            ["kai", "rin", "sam"],
            "only the invite is left"
        );
        let asked = live.now();
        let rin = friend("rin", Presence::Offline, None);
        live.read(&mut data, roster(vec![kai(), rin]), asked);
        assert_eq!(from(&data), ["kai", "sam"]);
    }

    #[test]
    fn a_list_from_before_brings_nobody_back() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let asked = live.now();
        live.hear(&mut data, News::Removed("iris".into()));
        live.hear(&mut data, News::Offline("rin".into()));
        assert_eq!(done(&mut live), [Happening::Removed]);
        let all = ["mica", "iris", "rin"];
        let all = all.map(|id| friend(id, Presence::Active, None));
        live.read(&mut data, roster(all.to_vec()), asked);
        assert_eq!(done(&mut live), [Happening::Added], "that is Rin");
        assert!(data.friend(&Key::new(PLATFORM, "iris")).is_none());
        let rin = data.friend(&Key::new(PLATFORM, "rin")).unwrap();
        assert_eq!(rin.presence, Presence::Offline, "Rin just left");
    }

    /// A platform can still say where somebody went after that.
    #[test]
    fn a_late_message_brings_nobody_back() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let iris = || friend("iris", Presence::InGame, place("harbor", "2"));
        let is_there = |data: &Data| data.friend(&Key::new(PLATFORM, "iris")).is_some();
        live.wants_list = false;
        let asked = live.now();
        live.hear(&mut data, News::Removed("iris".into()));
        for late in [
            News::Friend(iris()),
            News::Offline("iris".into()),
            News::Friend(iris()),
            News::Here("iris".into(), place("harbor", "2")),
        ] {
            live.hear(&mut data, late);
            assert!(!is_there(&data));
        }
        assert!(!live.wants_list, "nobody new is there");
        live.read(&mut data, roster(vec![iris()]), asked);
        assert!(!is_there(&data), "that list is older");

        // Friends again, and what is said about them counts again.
        live.hear(&mut data, News::Added(iris()));
        live.hear(&mut data, News::Friend(iris()));
        assert!(is_there(&data));
        live.hear(&mut data, News::Removed("iris".into()));
        let asked = live.now();
        live.read(&mut data, roster(vec![iris()]), asked);
        assert!(is_there(&data));
        live.hear(&mut data, News::Offline("iris".into()));
        live.hear(&mut data, News::Friend(iris()));
        let is_online = data.friend(&Key::new(PLATFORM, "iris")).unwrap().presence;
        assert_eq!(is_online, Presence::InGame);
    }

    /// A platform that is not itself can answer that way as often as VRX asks.
    #[test]
    fn an_empty_list_takes_no_friends_away() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let can_be_joined = |data: &Data| {
            let mut friends = data.friends().values();
            friends.any(|friend| friend.joinable_place().is_some())
        };
        assert!(can_be_joined(&data));
        live.to_save.clear();
        // Not even when the list is another one now.
        for news in [News::Connected, News::Connected, News::OtherFriends] {
            live.hear(&mut data, news);
            let asked = live.now();
            live.read(&mut data, roster(Vec::new()), asked);
            assert_eq!(data.friends().len(), 2);
            assert!(!can_be_joined(&data), "nobody knows where they are");
        }
        let both = ["mica", "iris"].map(|id| friend(id, Presence::Offline, None));
        let asked = live.now();
        live.read(&mut data, roster(both.to_vec()), asked);
        assert_eq!(done(&mut live), []);
        assert!(live.to_forget.is_empty() && live.to_save.is_empty());
    }

    #[test]
    fn the_only_friend_is_gone_when_the_platform_said_that_something_changed() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        live.hear(&mut data, News::Removed("iris".into()));
        assert_eq!(done(&mut live), [Happening::Removed]);
        let mut nobody = |live: &mut Live, says_so: bool| {
            if says_so {
                live.hear(&mut data, News::OtherFriends);
            }
            let asked = live.now();
            live.read(&mut data, roster(Vec::new()), asked);
            (data.friends().len(), done(live))
        };
        for _ in 0..3 {
            assert_eq!(nobody(&mut live, false), (1, vec![]));
        }
        assert_eq!(nobody(&mut live, true), (1, vec![]), "it has to come twice");
        assert_eq!(nobody(&mut live, false), (0, vec![Happening::Removed]));
        // If that was a mistake after all, it does not become a new friend as well.
        live.hear(&mut data, News::OtherFriends);
        let asked = live.now();
        let mica = friend("mica", Presence::Offline, None);
        live.read(&mut data, roster(vec![mica]), asked);
        assert_eq!((data.friends().len(), done(&mut live)), (1, vec![]));
    }

    #[test]
    fn the_first_friends_are_new() {
        let someone = |id: &str| friend(id, Presence::Offline, None);
        let begin = |lists: usize| {
            let (mut live, mut data) = (
                Live::new(PLATFORM, LooksUp::Worlds, "me", Vec::new()),
                Data::default(),
            );
            live.hear(&mut data, News::Connected);
            for _ in 0..lists {
                live.read(&mut data, roster(Vec::new()), 1);
            }
            (live, data)
        };
        // The platform says it itself.
        let (mut live, mut data) = begin(1);
        for id in ["mica", "iris", "iris"] {
            live.hear(&mut data, News::Added(someone(id)));
        }
        assert_eq!(done(&mut live), [Happening::Added, Happening::Added]);
        let both = vec![someone("mica"), someone("iris")];
        let asked = live.now();
        live.read(&mut data, roster(both.clone()), asked);
        assert_eq!(done(&mut live), [], "that is old news");
        let asked = live.now();
        let three = [both.clone(), vec![someone("rin")]].concat();
        live.read(&mut data, roster(three), asked);
        assert_eq!(done(&mut live), [Happening::Added]);

        // It only says that something changed. The empty list can have been a mistake, so
        // whoever is on the next one is new only when the user accepted them.
        for (friends, accepts, new) in [
            (vec![someone("mica")], None, vec![]),
            (both.clone(), None, vec![]),
            (vec![someone("mica")], Some("mica"), vec!["mica"]),
            (both, Some("iris"), vec!["iris"]),
        ] {
            let (mut live, mut data) = begin(2);
            if let Some(id) = accepts {
                live.accepted(id);
            }
            for _ in 0..2 {
                live.hear(&mut data, News::OtherFriends);
                let asked = live.now();
                live.read(&mut data, roster(friends.clone()), asked);
            }
            let added = |one: &Happened| one.event.what == Happening::Added;
            assert!(live.happened.iter().all(added));
            let noted = live.happened.iter().map(|one| one.event.friend_id.as_str());
            assert_eq!(noted.collect::<Vec<_>>(), new);
        }
        // Before any list, nobody can say who is new.
        let (mut live, mut data) = begin(0);
        live.hear(&mut data, News::Added(someone("mica")));
        assert_eq!(done(&mut live), []);
    }

    /// Kai is between two pages, and Rin came online while VRX read them.
    #[test]
    fn whoever_is_only_named_is_a_friend_all_along() {
        let someone = |id: &str| friend(id, Presence::Offline, None);
        let named = |friends: Vec<Friend>, only: &[&str]| Roster {
            only_named: only.iter().map(|id| (*id).to_owned()).collect(),
            ..roster(friends)
        };
        let (mut live, mut data) = (
            Live::new(PLATFORM, LooksUp::Worlds, "me", Vec::new()),
            Data::default(),
        );
        live.hear(&mut data, News::Connected);
        let asked = live.now();
        let rin = friend("rin", Presence::InGame, place("harbor", "1"));
        live.hear(&mut data, News::Friend(rin));
        let first = named(vec![someone("mica")], &["kai", "rin", "gone"]);
        live.read(&mut data, first, asked);
        assert_eq!(live.to_save.len(), 4);

        // The next list says who Kai is.
        let all = vec![someone("mica"), someone("kai"), someone("rin")];
        let asked = live.now();
        live.read(&mut data, named(all, &["gone"]), asked);
        assert_eq!(done(&mut live), []);
        let listed = |live: &Live, id: &str| live.listed.get(id).map(|one| one.name.clone());
        assert_eq!(listed(&live, "kai").as_deref(), Some("Name of kai"));
        assert_eq!(listed(&live, "gone").as_deref(), Some(""));

        // Skipped once more, she is neither gone nor somewhere else.
        let kai = friend("kai", Presence::InGame, place("pier", "2"));
        live.hear(&mut data, News::Friend(kai));
        done(&mut live);
        for _ in 0..LISTS_WITHOUT {
            let asked = live.now();
            let without = named(vec![someone("mica"), someone("rin")], &["kai"]);
            live.read(&mut data, without, asked);
            let kai = data.friend(&Key::new(PLATFORM, "kai")).unwrap();
            assert!(kai.joinable_place().is_some());
        }
        // Nobody ever knew who the one is whom the platform names no more.
        assert_eq!(done(&mut live), []);
        assert_eq!(live.to_forget, ["gone"]);
    }

    /// Whoever is missing from the list for good stays away, until a list or being added
    /// brings them back.
    #[test]
    fn who_was_left_out_for_good_is_not_brought_back_by_a_late_message() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let iris = || friend("iris", Presence::InGame, place("harbor", "2"));
        let is_there = |data: &Data| data.friend(&Key::new(PLATFORM, "iris")).is_some();
        for _ in 0..LISTS_WITHOUT {
            let asked = live.now();
            let only_mica = vec![friend("mica", Presence::Offline, None)];
            live.read(&mut data, roster(only_mica), asked);
        }
        assert!(!is_there(&data));
        live.hear(&mut data, News::Friend(iris()));
        assert!(!is_there(&data));
        let asked = live.now();
        live.read(&mut data, roster(vec![iris()]), asked);
        assert!(is_there(&data));
    }

    #[test]
    fn someone_is_gone_after_two_whole_lists_without_them() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let only_mica = |complete| Roster {
            complete,
            ..roster(vec![friend("mica", Presence::Offline, None)])
        };
        let iris = Key::new(PLATFORM, "iris");
        let mut read = |live: &mut Live, complete| {
            let asked = live.now();
            live.read(&mut data, only_mica(complete), asked);
            let iris = data.friend(&iris)?;
            Some(iris.joinable_place().is_some())
        };
        for _ in 0..3 {
            assert_eq!(
                read(&mut live, false),
                Some(true),
                "half a list is no proof"
            );
        }
        assert_eq!(read(&mut live, true), Some(false), "but who knows where");
        assert_eq!(done(&mut live), []);
        assert_eq!(read(&mut live, true), None);
        assert_eq!(done(&mut live), [Happening::Removed]);
        assert_eq!(live.to_forget, ["iris"]);
    }

    /// In between, a list only named her, or VRX heard about her while it was on its way.
    /// One with gaps can say that as well.
    #[test]
    fn only_lists_in_a_row_say_that_someone_is_gone() {
        for (is_named, complete) in [(true, true), (true, false), (false, true), (false, false)] {
            let (mut live, mut data) = start(LooksUp::Worlds);
            let mut read = |live: &mut Live, says_iris: bool| {
                let mut roster = roster(vec![friend("mica", Presence::Offline, None)]);
                roster.complete = complete || !says_iris;
                let asked = live.now();
                if says_iris && is_named {
                    roster.only_named.push("iris".into());
                } else if says_iris {
                    live.hear(&mut data, News::Offline("iris".into()));
                }
                live.read(&mut data, roster, asked);
            };
            let is_gone = |live: &mut Live| done(live).contains(&Happening::Removed);
            for says_iris in [false, true, false] {
                read(&mut live, says_iris);
            }
            assert!(!is_gone(&mut live), "named: {is_named}, whole: {complete}");
            let missed = live.to_save.iter().map(|one| one.missed);
            assert!(missed.eq([0, 0, 1, 0, 1]), "it is saved, too");
            read(&mut live, false);
            assert!(is_gone(&mut live), "named: {is_named}, whole: {complete}");
        }
    }

    #[test]
    fn names_and_friends_that_changed_while_vrx_was_closed_are_noted() {
        let listed = |id: &str, name: &str, missed| Listed {
            id: id.into(),
            name: name.into(),
            missed,
        };
        let before = vec![
            listed("mica", "Old name", 0),
            listed("gone", "Someone", LISTS_WITHOUT - 1),
        ];
        let (mut live, mut data) = (
            Live::new(PLATFORM, LooksUp::Worlds, "me", before),
            Data::default(),
        );
        let friends = vec![
            friend("mica", Presence::Offline, None),
            friend("rin", Presence::Offline, None),
        ];
        live.read(&mut data, roster(friends), 0);
        let renamed = Happening::Renamed("Old name".into());
        assert_eq!(
            done(&mut live),
            [renamed, Happening::Added, Happening::Removed]
        );
    }

    /// The platform says who is online all at once, and never on the list.
    #[test]
    fn everyone_online_at_once() {
        let mut all = Platform::ALL.iter();
        let platform = *all.find(|one| !one.lets_hide()).unwrap();
        let place = |world: &str, instance: &str| {
            let mut place = place(world, instance);
            place.as_mut().unwrap().access.platform = platform;
            place
        };
        let looks_up = LooksUp::Instances;
        let (mut live, mut data) = (
            Live::new(platform, looks_up, "me", Vec::new()),
            Data::default(),
        );
        live.hear(&mut data, News::Connected);
        let online = |ids: &[&str]| {
            let all = ids.iter();
            News::Online(all.map(|id| ((*id).to_owned(), place("", "1"))).collect())
        };
        // Before the list, and before VRX knows any name.
        live.hear(&mut data, online(&["mica"]));
        let all = ["mica", "iris"].map(|id| {
            let mut friend = friend(id, Presence::Offline, None);
            friend.platform = platform;
            friend
        });
        let list = Roster {
            has_presence: false,
            mine: None,
            ..roster(all.to_vec())
        };
        live.wants_list = false;
        let asked = live.now();
        live.read(&mut data, list.clone(), asked);
        let presence = |data: &Data, id: &str| {
            let friend = data.friend(&Key::new(platform, id));
            friend.unwrap().presence
        };
        assert_eq!(presence(&data, "mica"), Presence::InGame);
        assert_eq!(presence(&data, "iris"), Presence::Offline);
        live.hear(&mut data, online(&["iris"]));
        let mut noted = done(&mut live);
        noted.sort_by_key(|what| *what == Happening::Offline);
        let nowhere_yet = Happening::Online(Some(visit("")));
        assert_eq!(noted, [nowhere_yet, Happening::Offline]);
        assert!(!live.wants_list);

        // After a break, who is online now is not news.
        live.hear(&mut data, News::Connected);
        live.hear(&mut data, online(&["mica", "somebody else"]));
        assert_eq!(done(&mut live), []);
        assert!(live.wants_list, "somebody has no name yet");
        // The list says nothing about who is online, so it changes none of it.
        let asked = live.now();
        live.read(&mut data, list.clone(), asked);
        assert_eq!(presence(&data, "mica"), Presence::InGame);

        // From then on only what changes.
        live.wants_list = false;
        live.hear(&mut data, News::Here("iris".into(), place("", "2")));
        live.hear(&mut data, News::Offline("mica".into()));
        live.hear(&mut data, News::Here("somebody else".into(), None));
        let nowhere_yet = Happening::Online(Some(visit("")));
        assert_eq!(done(&mut live), [nowhere_yet, Happening::Offline]);
        assert!(!live.wants_list, "it did not have them");
        let asked = live.now();
        live.read(&mut data, list.clone(), asked);
        assert_eq!(presence(&data, "iris"), Presence::InGame);
        assert_eq!(presence(&data, "mica"), Presence::Offline);

        // Between two connections, nobody knows where they are, whatever the list
        // brings.
        let can_be_joined = |data: &Data| {
            let mut friends = data.friends().values();
            friends.any(|friend| friend.joinable_place().is_some())
        };
        assert!(can_be_joined(&data));
        // What the connection says while a list is on its way is newer.
        let asked = live.now();
        live.hear(&mut data, News::Here("iris".into(), place("", "3")));
        let without_iris = Roster {
            friends: vec![all[0].clone()],
            ..list.clone()
        };
        live.read(&mut data, without_iris.clone(), asked);
        assert!(can_be_joined(&data));
        let asked = live.now();
        live.read(&mut data, without_iris, asked);
        assert!(!can_be_joined(&data), "this list is");
        done(&mut live);
        live.read(&mut data, list.clone(), asked);
        assert!(can_be_joined(&data));

        live.cut_off(&mut data);
        let hides = |data: &Data| {
            let mut friends = data.friends().values();
            friends.any(|friend| friend.whereabouts() == Whereabouts::Private)
        };
        assert!(!hides(&data));
        let asked = live.now();
        live.read(&mut data, list.clone(), asked);
        assert_eq!(presence(&data, "iris"), Presence::InGame);
        assert!(!can_be_joined(&data));
        assert!(!hides(&data), "nobody knows where they are, that is all");
        assert_eq!(done(&mut live), []);

        // A new connection that says nothing leaves nobody where they were.
        live.hear(&mut data, News::Connected);
        let asked = live.now();
        live.read(&mut data, list, asked);
        assert_eq!(presence(&data, "iris"), Presence::Offline);

        // One that says who is there without a room says that they hide it.
        live.hear(&mut data, News::Online(vec![("iris".into(), None)]));
        assert!(hides(&data));
    }

    /// The list that is on its way has everyone's name.
    #[test]
    fn who_is_online_before_the_first_list_is_no_reason_for_another_one() {
        let listed = |id: &str| Listed {
            id: id.into(),
            name: format!("Name of {id}"),
            missed: 0,
        };
        let before = vec![listed("mica"), listed("iris")];
        let (mut live, mut data) = (
            Live::new(PLATFORM, LooksUp::Instances, "me", before),
            Data::default(),
        );
        live.hear(&mut data, News::Connected);
        // VRX asks for it now.
        live.wants_list = false;
        let asked = live.now();
        let online = ["mica", "somebody new"].map(|id| (id.to_owned(), None));
        live.hear(&mut data, News::Online(online.to_vec()));
        assert!(!live.wants_list);
        let all = ["mica", "iris", "somebody new"];
        let list = Roster {
            has_presence: false,
            ..roster(all.map(|id| friend(id, Presence::Offline, None)).to_vec())
        };
        live.read(&mut data, list, asked);
        assert!(!live.wants_list);
        assert_eq!(done(&mut live), [Happening::Added]);
        live.hear(&mut data, News::Here("somebody else".into(), None));
        assert!(live.wants_list, "that list did not have them");
    }

    #[test]
    fn the_users_own_room_and_who_is_in_it() {
        let (mut live, mut data) = start(LooksUp::Instances);
        assert_eq!(live.my_room(&data), None, "nobody said where everyone is");
        live.unknown.clear();
        live.wants_list = false;
        let everyone = ["me", "mica", "iris"].into_iter().zip(["7", "7", "8"]);
        let everyone = everyone.map(|(id, instance)| (id.to_owned(), place("", instance)));
        live.hear(&mut data, News::Online(everyone.collect()));
        let mica = Here {
            id: "mica".into(),
            name: "Name of mica".into(),
        };
        let mine = |live: &Live, data: &Data| {
            let (place, here) = live.my_room(data).unwrap();
            (place.map(|place| place.instance_id), here)
        };
        assert_eq!(mine(&live, &data), (Some("7".into()), vec![mica]));
        assert!(!live.wants_list, "the user is no stranger");
        assert_eq!(live.my_instance(), Some("7"));
        assert_eq!(live.mine_unknown(&data), place("", "7").as_ref());
        assert!(!live.unknown.contains(&place("", "7").unwrap()));

        live.hear(&mut data, News::Here("me".into(), None));
        assert_eq!(mine(&live, &data), (None, Vec::new()));
        live.cut_off(&mut data);
        live.hear(&mut data, News::Connected);
        assert_eq!(live.my_room(&data), None, "it has to say it again");
    }

    #[test]
    fn a_world_gets_its_name_later() {
        let (mut live, mut data) = start(LooksUp::Instances);
        assert_eq!(live.unknown.len(), 1);
        live.hear(
            &mut data,
            News::Friend(friend("mica", Presence::InGame, place("", "7"))),
        );
        let happened = live.happened.pop().unwrap();
        assert_eq!(happened.nameless.as_deref(), Some("7"));
        data.events.push_front(crate::data::Entry {
            id: 5,
            event: happened.event,
            nameless: happened.nameless,
        });
        let known = Known {
            world_id: "harbor".into(),
            world: "Harbor".into(),
            picture: None,
            people: Some(3),
            here: Vec::new(),
        };
        let named = data.learn(PLATFORM, "7", known, LooksUp::Instances);
        assert_eq!(named, [5]);
        let harbor = Visit {
            world_id: "harbor".into(),
            world: "Harbor".into(),
        };
        assert_eq!(data.events[0].event.what, Happening::Online(Some(harbor)));
        let mica = data.friend(&Key::new(PLATFORM, "mica")).unwrap();
        let place = mica.joinable_place().unwrap();
        assert_eq!(place.world, "Harbor");
        assert_eq!(data.people_at(place), Some(3));
        // Whoever comes there next is somewhere VRX knows.
        live.unknown.clear();
        let iris = friend("iris", Presence::InGame, place_seven());
        live.hear(&mut data, News::Friend(iris));
        assert_eq!(live.unknown, []);
    }

    /// Whoever opened an instance can call it what they want.
    #[test]
    fn what_a_room_is_called_is_not_its_worlds_name() {
        let (mut live, mut data) = start(LooksUp::Instances);
        let mut seven = place_seven();
        seven.as_mut().unwrap().world = "Movie night".into();
        let mica = friend("mica", Presence::InGame, seven);
        live.hear(&mut data, News::Friend(mica));
        let happened = live.happened.pop().unwrap();
        assert_eq!(happened.event.what, Happening::Online(Some(visit(""))));
        assert_eq!(happened.nameless.as_deref(), Some("7"));
        data.events.push_front(crate::data::Entry {
            id: 5,
            event: happened.event,
            nameless: happened.nameless,
        });
        // The platform may not say which world it is.
        let mut known = Known {
            world_id: String::new(),
            world: "Movie night".into(),
            picture: None,
            people: None,
            here: Vec::new(),
        };
        let named = data.learn(PLATFORM, "7", known.clone(), LooksUp::Instances);
        assert!(named.is_empty());
        (known.world_id, known.world) = ("harbor".into(), "Harbor".into());
        assert_eq!(data.learn(PLATFORM, "7", known, LooksUp::Instances), [5]);
        let harbor = Visit {
            world_id: "harbor".into(),
            world: "Harbor".into(),
        };
        assert_eq!(data.events[0].event.what, Happening::Online(Some(harbor)));
    }

    fn place_seven() -> Option<Place> {
        place("", "7")
    }

    /// The user can put a friend into another group while the list is on its way.
    #[test]
    fn a_list_from_before_does_not_undo_a_favorite() {
        let (mut live, mut data) = start(LooksUp::Worlds);
        let mica = Key::new(PLATFORM, "mica");
        let lists = |group: &str| {
            let mut mica = friend("mica", Presence::Offline, None);
            mica.favorite_groups = Some(vec![group.into()]);
            roster(vec![mica, friend("iris", Presence::Offline, None)])
        };
        let groups = |data: &Data| data.friend(&mica).unwrap().favorite_groups.clone();
        let is_in = |group: &str| Some(vec![group.to_owned()]);
        let asked = live.now();
        live.read(&mut data, lists("old"), asked);
        assert_eq!(groups(&data), is_in("old"));

        let asked = live.now();
        let friends = data.friends_mut();
        friends.get_mut(&mica).unwrap().favorite_groups = is_in("new");
        live.regrouped("mica");
        live.read(&mut data, lists("old"), asked);
        assert_eq!(groups(&data), is_in("new"));
        // The next one knows it, or what the user did in the game since.
        let asked = live.now();
        live.read(&mut data, lists("newest"), asked);
        assert_eq!(groups(&data), is_in("newest"));
    }
}
