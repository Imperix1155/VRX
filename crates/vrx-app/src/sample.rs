//! Invented friends, worlds and messages, from `assets/sample.json`. Only the
//! pretend platform has them.

use std::{
    collections::HashMap,
    fmt::Debug,
    time::{Duration, SystemTime},
};

use anyhow::{Context, Result, anyhow};
use serde::Deserialize;
use vrx_core::{
    Access, AccessTier, Avatar, Door, Event, FavoriteGroup, FavoriteKind, Favorites, Friend, Group,
    Happening, InGroup, InboxItem, Mark, Place, Platform, Presence, Profile, Request, Room,
    TrustRank, UserStatus, Visit, World,
};

use crate::{
    data::Key,
    linked::Account,
    pretend::{SOMEONE, session},
    settings::Settings,
};

const SAMPLE: &str = include_str!("../assets/sample.json");
const WORLD: &str = include_str!("../assets/world.svg");
const AVATAR: &str = include_str!("../assets/avatar.svg");
const EMBLEM: &str = include_str!("../assets/emblem.svg");

/// Everything invented, as the platforms would say it.
#[derive(Default)]
pub struct Sample {
    pub friends: Vec<Friend>,
    pub profiles: HashMap<Key, Profile>,
    /// People who are not friends.
    pub strangers: Vec<Friend>,
    pub worlds: Vec<World>,
    pub groups: Vec<Group>,
    pub avatars: Vec<Avatar>,
    pub worn: HashMap<Platform, Avatar>,
    /// Newest first.
    pub events: Vec<Event>,
    pub inbox: Vec<InboxItem>,
    pub players: HashMap<Platform, u32>,
    pub favorites: HashMap<Platform, Favorites>,
    /// The groups that worlds are in.
    pub favorite_worlds: HashMap<Key, Vec<InGroup>>,
    /// Drawings, by the address of the picture.
    pub pictures: HashMap<String, String>,
    /// With stars, notes and who is the same person in them.
    pub settings: Settings,
}

pub fn sample() -> Result<Sample> {
    let written: Written = serde_json::from_str(SAMPLE).context("sample.json")?;
    written.build()
}

/// Finds the value whose name in the code is `name`.
fn named<T: Copy + Debug>(all: &[T], name: &str) -> Result<T> {
    let found = all.iter().find(|one| format!("{one:?}") == name);
    found
        .copied()
        .ok_or_else(|| anyhow!("nothing is called {name}"))
}

fn platform(acronym: &str) -> Result<Platform> {
    let found = Platform::ALL
        .iter()
        .find(|one| one.info().acronym == acronym);
    found
        .copied()
        .ok_or_else(|| anyhow!("no platform {acronym}"))
}

fn svg(template: &str, colors: &[String]) -> String {
    let mut picture = template.to_owned();
    for (place, color) in ["{first}", "{second}", "{third}"].iter().zip(colors) {
        picture = picture.replace(place, color);
    }
    picture
}

/// Where a picture would be, if there were such a platform.
fn address(kind: &str, id: &str) -> String {
    format!("https://pictures.invalid/{kind}/{id}")
}

/// A picture of a group or a badge.
fn icon(icon: &WrittenIcon) -> String {
    let drawing = EMBLEM.replace("{mark}", mark(&icon.mark));
    svg(&drawing, std::slice::from_ref(&icon.color))
}

/// In minutes.
const DAY: u64 = 24 * 60;

fn ago(minutes: u64) -> SystemTime {
    SystemTime::now() - Duration::from_secs(minutes * 60)
}

#[derive(Deserialize)]
struct Written {
    players: HashMap<String, u32>,
    links: Vec<[String; 2]>,
    starred: Vec<String>,
    favorites: Vec<WrittenFavorites>,
    worlds: Vec<WrittenWorld>,
    friends: Vec<WrittenFriend>,
    activity: Vec<WrittenEvent>,
    inbox: Vec<WrittenRequest>,
    groups: Vec<WrittenGroup>,
    avatars: Vec<WrittenAvatar>,
    people: Vec<WrittenStranger>,
}

#[derive(Deserialize)]
struct WrittenWorld {
    platform: String,
    id: String,
    name: String,
    people: Option<u32>,
    colors: Vec<String>,
    creator: Option<String>,
    capacity: Option<u32>,
    about: Option<String>,
    tags: Vec<String>,
    published_days_ago: u64,
    updated_days_ago: u64,
    rooms: Vec<WrittenRoom>,
}

#[derive(Deserialize)]
struct WrittenRoom {
    id: String,
    access: String,
    people: Option<u32>,
    title: Option<String>,
    about: Option<String>,
    group: Option<WrittenMark>,
    language: Option<String>,
    #[serde(default)]
    vibes: Vec<String>,
    region: Option<String>,
}

#[derive(Deserialize)]
struct WrittenFriend {
    platform: String,
    id: String,
    name: String,
    presence: String,
    status: Option<String>,
    says: Option<String>,
    world: Option<String>,
    room: Option<String>,
    access: Option<String>,
    rank: Option<String>,
    note: Option<String>,
    /// What the user's account says, which may be something else.
    account_note: Option<String>,
    about: Option<String>,
    pronouns: Option<String>,
    /// What the platform calls them there.
    called: Option<String>,
    #[serde(default)]
    badges: Vec<WrittenMark>,
}

/// A group of favorites, and the ids of what is in it.
#[derive(Deserialize)]
struct WrittenFavorites {
    platform: String,
    kind: String,
    id: String,
    name: Option<String>,
    holds: Option<u32>,
    has: Vec<String>,
}

#[derive(Deserialize)]
struct WrittenEvent {
    platform: String,
    friend: String,
    name: String,
    kind: String,
    world: Option<String>,
    before: Option<String>,
    minutes_ago: u64,
}

#[derive(Deserialize)]
struct WrittenRequest {
    platform: String,
    id: String,
    from: String,
    friend: Option<String>,
    kind: String,
    world: Option<String>,
    minutes_ago: u64,
}

#[derive(Deserialize)]
struct WrittenGroup {
    platform: String,
    id: String,
    name: String,
    code: Option<String>,
    about: Option<String>,
    members: Option<u32>,
    #[serde(default)]
    owner: bool,
    icon: Option<WrittenIcon>,
    banner: Option<Vec<String>>,
}

/// The group of a room, or a badge.
#[derive(Deserialize)]
struct WrittenMark {
    name: String,
    icon: Option<WrittenIcon>,
}

#[derive(Deserialize)]
struct WrittenIcon {
    color: String,
    mark: String,
}

#[derive(Deserialize)]
struct WrittenAvatar {
    platform: String,
    id: String,
    name: String,
    colors: Vec<String>,
    about: Option<String>,
    #[serde(default)]
    public: bool,
    #[serde(default)]
    worn: bool,
}

#[derive(Deserialize)]
struct WrittenStranger {
    platform: String,
    id: String,
    name: String,
}

/// This friend, as whoever is signed in from the start has them.
fn account(friend: Key) -> Account {
    let mine = session(SOMEONE, "").account.id;
    let mine = friend
        .split()
        .map(|(platform, _)| Key::new(platform, &mine));
    Account {
        mine: mine.unwrap_or_else(|| friend.clone()),
        friend,
    }
}

impl Written {
    fn build(self) -> Result<Sample> {
        let mut made = Sample::default();
        made.settings.is_set_up = true;
        for one in Platform::ALL {
            let players = self.players.get(one.info().acronym);
            made.players.extend(players.map(|count| (*one, *count)));
        }
        for world in self.worlds {
            let picture = address("world", &world.id);
            let drawing = svg(WORLD, &world.colors);
            made.pictures.insert(picture.clone(), drawing);
            made.draw(world.rooms.iter().filter_map(|room| room.group.as_ref()));
            made.worlds.push(world.build(picture)?);
        }
        for mut friend in self.friends {
            let note = friend.note.take();
            made.draw(&friend.badges);
            let badges = std::mem::take(&mut friend.badges);
            let profile = Profile {
                about: friend.about.take(),
                pronouns: friend.pronouns.take(),
                rank: friend.called.take(),
                badges: badges.into_iter().map(WrittenMark::build).collect(),
                is_blocked: None,
                note: friend.account_note.take(),
            };
            let friend = friend.build()?;
            let key = Key::of(&friend);
            if let Some(note) = note {
                made.settings
                    .keep(&account(key.clone()), |kept| kept.note = note);
            }
            made.profiles.insert(key, profile);
            made.friends.push(friend);
        }
        // The sample's ids say which platform they are from only here.
        let key = |id: &String| {
            let friend = made.friends.iter().find(|friend| friend.id == *id);
            friend.map(Key::of).ok_or_else(|| anyhow!("no friend {id}"))
        };
        for [one, other] in &self.links {
            let (one, other) = (account(key(one)?), account(key(other)?));
            made.settings.link(&one, &other);
        }
        for one in &self.starred {
            let one = account(key(one)?);
            made.settings.keep(&one, |kept| kept.is_starred = true);
        }

        for group in self.favorites {
            made.add(group)?;
        }
        for group in self.groups {
            let banner = group.banner.map(|colors| {
                let picture = address("banner", &group.id);
                made.pictures.insert(picture.clone(), svg(WORLD, &colors));
                picture
            });
            let icon = group.icon.map(|drawing| {
                let picture = address("icon", &group.id);
                made.pictures.insert(picture.clone(), icon(&drawing));
                picture
            });
            made.groups.push(Group {
                platform: platform(&group.platform)?,
                id: group.id,
                name: group.name,
                code: group.code,
                icon,
                picture: banner,
                about: group.about,
                members: group.members,
                owned: group.owner,
            });
        }
        for (index, avatar) in (1..).zip(self.avatars) {
            let picture = address("avatar", &avatar.id);
            let drawing = svg(AVATAR, &avatar.colors);
            made.pictures.insert(picture.clone(), drawing);
            let made_avatar = Avatar {
                platform: platform(&avatar.platform)?,
                id: avatar.id,
                name: avatar.name,
                picture: Some(picture),
                about: avatar.about,
                public: Some(avatar.public),
                creator: Some(SOMEONE.to_owned()),
                uploaded: Some(ago(index * 90 * DAY)),
                updated: Some(ago(index * 8 * DAY)),
            };
            if avatar.worn {
                made.worn.insert(made_avatar.platform, made_avatar.clone());
            }
            made.avatars.push(made_avatar);
        }
        let events = self.activity.into_iter().map(WrittenEvent::build);
        made.events = events.collect::<Result<_>>()?;
        let inbox = self.inbox.into_iter().map(WrittenRequest::build);
        made.inbox = inbox.collect::<Result<_>>()?;
        for one in self.people {
            let platform = platform(&one.platform)?;
            let stranger = Friend::new(platform, one.id, one.name, Presence::Offline);
            let about = Some("Always on the way to somewhere else.".into());
            let profile = Profile {
                about,
                ..Profile::default()
            };
            made.profiles.insert(Key::of(&stranger), profile);
            made.strangers.push(stranger);
        }
        Ok(made)
    }
}

impl WrittenMark {
    fn build(self) -> Mark {
        let picture = self.icon.map(|_| address("mark", &self.name));
        Mark {
            name: self.name,
            picture,
        }
    }
}

impl Sample {
    /// Adds the pictures of badges or of the groups that rooms belong to.
    fn draw<'a>(&mut self, marks: impl IntoIterator<Item = &'a WrittenMark>) {
        for one in marks {
            let drawing = one.icon.as_ref().map(icon);
            let drawing = drawing.map(|drawing| (address("mark", &one.name), drawing));
            self.pictures.extend(drawing);
        }
    }

    /// Adds a group of favorites. Real platforms say in two ways which friends are in
    /// them: the first one here with the groups, the others with each friend.
    fn add(&mut self, group: WrittenFavorites) -> Result<()> {
        let platform = platform(&group.platform)?;
        let kind = named(&[FavoriteKind::Friend, FavoriteKind::World], &group.kind)?;
        let is_first = platform == Platform::ALL[0];
        let favorites = self.favorites.entry(platform).or_insert_with(|| Favorites {
            one_group_each: is_first,
            ..Favorites::default()
        });
        for id in group.has {
            let key = Key::new(platform, &id);
            let in_group = InGroup {
                group: group.id.clone(),
                entry: None,
            };
            match kind {
                FavoriteKind::World => self.favorite_worlds.entry(key).or_default().push(in_group),
                FavoriteKind::Friend if is_first => {
                    favorites.friends.entry(id).or_default().push(in_group);
                }
                FavoriteKind::Friend => {
                    let mut friends = self.friends.iter_mut();
                    let friend = friends.find(|friend| Key::of(friend) == key);
                    let friend = friend.with_context(|| format!("no friend {id}"))?;
                    let groups = friend.favorite_groups.get_or_insert_default();
                    groups.push(group.id.clone());
                }
            }
        }
        favorites.groups.push(FavoriteGroup {
            kind,
            id: group.id,
            name: group.name,
            holds: group.holds,
        });
        Ok(())
    }
}

/// A group icon's drawing.
fn mark(name: &str) -> &'static str {
    match name {
        "lantern" => {
            r#"<path d="M98 70h60M108 70v-14h40v14M92 86h72l-10 104h-52z"/><path d="M128 120v38"/>"#
        }
        "globe" => {
            r#"<circle cx="128" cy="128" r="70"/><path d="M58 128h140M128 58c-34 40-34 100 0 140M128 58c34 40 34 100 0 140"/>"#
        }
        "anvil" => {
            r#"<path d="M60 96h120c0 28-18 40-44 44v26h28v24H92v-24h28v-26c-34-4-60-18-60-44z"/>"#
        }
        _ => r#"<path d="M164 70a70 70 0 1 0 22 104 56 56 0 0 1-22-104z"/>"#,
    }
}

impl WrittenWorld {
    fn build(self, picture: String) -> Result<World> {
        let platform = platform(&self.platform)?;
        let capacity = self.capacity;
        let room = |room: WrittenRoom| {
            let tier = named(&AccessTier::ALL, &room.access)?;
            let is_full = room.people.is_some() && room.people == capacity;
            let door = match tier {
                AccessTier::Public | AccessTier::GroupPublic if is_full => Door::Full,
                AccessTier::Public | AccessTier::GroupPublic => Door::Open,
                AccessTier::FriendsPlus
                | AccessTier::Friends
                | AccessTier::InvitePlus
                | AccessTier::Invite
                | AccessTier::GroupPlus
                | AccessTier::Group => Door::Shut,
            };
            Ok(Room {
                id: room.id,
                access: tier.on(platform),
                door,
                people: room.people,
                capacity,
                title: room.title,
                about: room.about,
                group: room.group.map(WrittenMark::build),
                language: room.language,
                vibes: room.vibes,
                region: room.region,
            })
        };
        Ok(World {
            platform,
            id: self.id,
            name: self.name,
            picture: Some(picture),
            creator: self.creator,
            about: self.about,
            tags: self.tags,
            capacity,
            people: self.people,
            published: Some(ago(self.published_days_ago * DAY)),
            updated: Some(ago(self.updated_days_ago * DAY)),
            rooms: self.rooms.into_iter().map(room).collect::<Result<_>>()?,
            has_more_rooms: false,
        })
    }
}

impl WrittenFriend {
    fn build(self) -> Result<Friend> {
        let platform = platform(&self.platform)?;
        let presence = [Presence::InGame, Presence::Active, Presence::Offline];
        let statuses = [
            UserStatus::JoinMe,
            UserStatus::Online,
            UserStatus::AskMe,
            UserStatus::Busy,
        ];
        let presence = named(&presence, &self.presence)?;
        let status = self.status.map(|status| named(&statuses, &status));
        let trust = self.rank.map(|rank| named(&TrustRank::ALL, &rank));
        let place = match (self.world, self.room, self.access) {
            (Some(world_id), Some(instance_id), Some(access)) => Some(Place {
                world_id,
                // VRX has to look it up.
                world: String::new(),
                instance_id,
                access: named(&AccessTier::ALL, &access)?.on(platform),
            }),
            _ => None,
        };
        let mut friend = Friend::new(platform, self.id, self.name, presence).in_place(place);
        friend.status = status.transpose()?;
        friend.says = self.says;
        friend.trust = trust.transpose()?;
        Ok(friend)
    }
}

/// A world that only its name is known of.
fn visit(world: String) -> Visit {
    Visit {
        world_id: String::new(),
        world,
    }
}

impl WrittenEvent {
    fn build(self) -> Result<Event> {
        let what = match (self.kind.as_str(), self.world, self.before) {
            ("Online", world, _) => Happening::Online(world.map(visit)),
            ("Offline", ..) => Happening::Offline,
            ("World", Some(world), _) => Happening::World(visit(world)),
            ("Renamed", _, Some(before)) => Happening::Renamed(before),
            ("Added", ..) => Happening::Added,
            ("Removed", ..) => Happening::Removed,
            (kind, ..) => return Err(anyhow!("no event is called {kind}")),
        };
        Ok(Event {
            platform: platform(&self.platform)?,
            friend_id: self.friend,
            name: self.name,
            what,
            at: ago(self.minutes_ago),
        })
    }
}

impl WrittenRequest {
    fn build(self) -> Result<InboxItem> {
        let platform = platform(&self.platform)?;
        let place = |world| Place {
            world_id: "somewhere".into(),
            world,
            instance_id: "invited".into(),
            access: Access::Unknown.on(platform),
        };
        let what = match self.kind.as_str() {
            "FriendRequest" => Request::Friend,
            "Invite" => Request::Invite(self.world.map(place)),
            "InviteRequest" => Request::AsksForInvite,
            kind => return Err(anyhow!("no request is called {kind}")),
        };
        Ok(InboxItem {
            platform,
            from_id: self.friend.unwrap_or_else(|| format!("from-{}", self.id)),
            id: self.id,
            from: self.from,
            what,
            at: ago(self.minutes_ago),
        })
    }
}

#[cfg(test)]
mod tests {
    use vrx_core::Feature;

    use super::*;

    #[test]
    fn the_sample_loads_and_every_platform_has_some_of_it() {
        let made = sample().unwrap();
        for platform in Platform::ALL {
            assert!(made.friends.iter().any(|one| one.platform == *platform));
            assert!(made.worlds.iter().any(|one| one.platform == *platform));
            assert!(made.groups.iter().any(|one| one.platform == *platform));
            assert!(made.avatars.iter().any(|one| one.platform == *platform));
            assert!(made.worn.contains_key(platform));
            let has_favorites = made.favorites.contains_key(platform);
            assert!(has_favorites || !platform.supports(Feature::Favorites));
        }
        let mut kept = made.settings.personal.values();
        assert!(kept.any(|mine| !mine.starred.is_empty() && !mine.notes.is_empty()));
        assert!(!made.settings.linked.is_empty() && !made.events.is_empty());
    }
}
