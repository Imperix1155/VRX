//! Reads the instances of a world.

use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use serde_json::Value;
use vrx_core::{AccessTier, Door, Mark, Platform, PolicySpace, Room};

use super::{
    VrChat,
    fields::{NAME, count, line},
    location::{is_age_gated, open_to_strangers, parse_location},
    wire::{INSTANCE_OPTIONS, group_access, instance_type},
};
use crate::{account::Problem, caller::Caller};

/// How many instances of a world VRX looks at.
pub const MOST_ROOMS: usize = 100;
/// The most letters of what whoever opened a room wrote about it.
const TITLE: usize = 80;
const ABOUT: usize = 280;

/// How long the names of kinds and moods are kept, and how long VRX waits when
/// VRChat did not say them.
const NAMES_CACHE: Duration = Duration::from_secs(24 * 60 * 60);
const NAMES_AGAIN_AFTER: Duration = Duration::from_secs(60);
/// The most names of each, and letters in one.
const MOST_NAMES: usize = 48;
const LONGEST_NAME: usize = 40;
/// How many moods a room can have.
const MOST_VIBES: usize = 3;

/// A room of which only the id is known.
fn known_by_id(world_id: &str, id: &str) -> Option<Room> {
    let location = parse_location(&format!("{world_id}:{id}"))?;
    Some(Room {
        id: location.instance_id,
        access: location.access.on(Platform::VrChat),
        door: Door::Unknown,
        people: None,
        capacity: None,
        title: None,
        about: None,
        group: None,
        language: None,
        vibes: Vec::new(),
        region: location.region,
    })
}

/// The rooms of a world that anyone can visit. Each is a list: its id, how many
/// people are in it, and more that VRX does not need.
pub fn public_rooms(world_id: &str, instances: &[Value]) -> Vec<Room> {
    let mut rooms: Vec<Room> = Vec::new();
    for instance in instances.iter().take(MOST_ROOMS) {
        let id = instance[0].as_str();
        let id = id.filter(|id| open_to_strangers(id).is_some());
        let Some(mut room) = id.and_then(|id| known_by_id(world_id, id)) else {
            continue;
        };
        if rooms.iter().all(|other| other.id != room.id) {
            room.people = count(&instance[1]);
            rooms.push(room);
        }
    }
    rooms
}

/// One room as VRChat describes it, without its [`VrChat::vibes`]. `None` when
/// it is about another one.
pub fn room(raw: &Value, world_id: &str, id: &str) -> Option<Room> {
    let location = format!("{world_id}:{id}");
    let agrees = |field: &str, allowed: &[&str]| {
        let said = raw.get(field);
        said.is_none_or(|said| said.as_str().is_some_and(|said| allowed.contains(&said)))
    };
    let is_this_one = raw["worldId"] == world_id
        && raw["instanceId"] == id
        && agrees("id", &[id, &location])
        && agrees("location", &[&location]);
    if !is_this_one {
        return None;
    }
    let room = known_by_id(world_id, id)?;
    Some(Room {
        door: door(raw, &room),
        people: count(&raw["n_users"]).or_else(|| count(&raw["userCount"])),
        capacity: count(&raw["capacity"]),
        title: line(&raw["displayName"], TITLE),
        about: line(&raw["description"], ABOUT),
        group: line(&raw["groupName"], NAME).map(|name| Mark {
            name,
            picture: None,
        }),
        language: raw["dominantLanguage"].as_str().and_then(language),
        region: line(&raw["region"], NAME).or(room.region),
        ..room
    })
}

/// Whether a stranger can walk in. It takes every one of these answers to say
/// yes, and one is enough to say no.
fn door(raw: &Value, room: &Room) -> Door {
    let says = |field: &str, answer: bool| raw[field].as_bool() == Some(answer);
    let ends = ["closedAt", "hardClose"].map(|field| raw.get(field));
    let is_shut = room.access.policy_space() == PolicySpace::Private
        || is_age_gated(&room.id)
        || says("roleRestricted", true)
        || says("ageGate", true)
        || says("active", false)
        || ends.iter().flatten().any(|end| !end.is_null());
    if says("full", true) {
        return Door::Full;
    }
    if is_shut {
        return Door::Shut;
    }
    let access = open_to_strangers(&room.id);
    let is_open = access.is_some()
        && access == said_access(raw)
        && says("active", true)
        && says("full", false)
        && says("hasCapacityForYou", true)
        && says("roleRestricted", false)
        && says("ageGate", false)
        && ends.iter().all(Option::is_some);
    if is_open { Door::Open } else { Door::Unknown }
}

/// Who may join by what VRChat says beside the id, if that is anyone.
fn said_access(raw: &Value) -> Option<AccessTier> {
    let for_whom = &raw["groupAccessType"];
    match raw["type"].as_str()? {
        instance_type::PUBLIC if for_whom.is_null() => Some(AccessTier::Public),
        instance_type::GROUP if for_whom == group_access::PUBLIC => Some(AccessTier::GroupPublic),
        _ => None,
    }
}

/// `text` when it is written like a language: `en` or `pt-BR`.
fn language(text: &str) -> Option<String> {
    let text = text.trim();
    let mut parts = text.split('-');
    let first = parts.next()?;
    let is_language = matches!(first.len(), 2 | 3 | 5..=8)
        && first.bytes().all(|byte| byte.is_ascii_alphabetic())
        && text.len() <= NAME
        && parts.all(|part| {
            (1..=8).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_alphanumeric())
        });
    is_language.then(|| text.to_owned())
}

/// What VRChat calls the kinds and moods of rooms, by their ids.
#[derive(Default)]
struct Names {
    kinds: HashMap<String, String>,
    vibes: HashMap<String, String>,
}

impl Names {
    fn read(raw: &Value) -> Option<Self> {
        Some(Self {
            kinds: named(raw["categories"].as_array()?, "name"),
            vibes: named(raw["vibes"].as_array()?, "title"),
        })
    }

    /// The kind of a room, then its moods. The one it shows the world is first.
    fn of(&self, room: &Value) -> Vec<String> {
        let ids: Vec<&str> = vibe_ids(room).collect();
        let shown = room["displayVibeId"].as_str().filter(|id| ids.contains(id));
        let mut vibes: Vec<&str> = shown.into_iter().collect();
        for id in ids {
            if !vibes.contains(&id) {
                vibes.push(id);
            }
        }
        let kind = room["categoryId"].as_str();
        let kind = kind.and_then(|id| self.kinds.get(id));
        let vibes = vibes.into_iter().take(MOST_VIBES);
        let vibes = vibes.filter_map(|id| self.vibes.get(id));
        kind.into_iter().chain(vibes).cloned().collect()
    }
}

fn vibe_ids(room: &Value) -> impl Iterator<Item = &str> {
    let ids = room["vibeIds"].as_array().into_iter().flatten();
    ids.take(MOST_NAMES).filter_map(Value::as_str)
}

fn named(rows: &[Value], name: &str) -> HashMap<String, String> {
    let rows = rows.iter().take(MOST_NAMES);
    let rows = rows.filter(|row| row["deleted"] != true);
    rows.filter_map(|row| Some((line(&row["id"], NAME)?, line(&row[name], LONGEST_NAME)?)))
        .collect()
}

/// The names as one account got them.
struct Kept {
    account: String,
    until: Instant,
    names: Names,
}

/// Remembers the names, so that VRX asks for them once.
#[derive(Default)]
pub struct KeptNames(Mutex<Option<Kept>>);

impl VrChat {
    /// The kind and the moods of a room, by name. VRChat sends only their ids with
    /// it. A room is fine without them.
    pub fn vibes(&self, by: &Caller, room: &Value) -> Result<Vec<String>, Problem> {
        if !room["categoryId"].is_string() && vibe_ids(room).next().is_none() {
            return Ok(Vec::new());
        }
        // Several rooms load at once. The others wait here for the first one's
        // answer.
        let kept = self.room_names.0.lock();
        let mut kept = kept.unwrap_or_else(PoisonError::into_inner);
        let account = &by.session.account.id;
        let now = Instant::now();
        if let Some(kept) = kept.as_ref()
            && kept.account == *account
            && now < kept.until
        {
            return Ok(kept.names.of(room));
        }
        let answer: Result<Value, Problem> = self.read(by, INSTANCE_OPTIONS.to_owned());
        if let Err(problem @ (Problem::Ended | Problem::Stopped)) = answer {
            return Err(problem);
        }
        let names = answer.ok().and_then(|raw| Names::read(&raw));
        let stays = if names.is_some() {
            NAMES_CACHE
        } else {
            NAMES_AGAIN_AFTER
        };
        let names = names.unwrap_or_default();
        let vibes = names.of(room);
        *kept = Some(Kept {
            account: account.clone(),
            until: now + stays,
            names,
        });
        Ok(vibes)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{super::at, *};
    use crate::pretend::{Pretend, caller, reply};

    const WORLD: &str = "wrld_00000000-0000-4000-8000-000000000001";
    const PUBLIC: &str = "123~region(us)";
    const GROUP: &str = "7~group(grp_00000000-0000-4000-8000-00000000000b)~groupAccessType(public)";

    /// A room anyone can walk into, but for `changes`.
    fn open(id: &str, changes: &Value) -> Value {
        let mut raw = json!({
            "id": format!("{WORLD}:{id}"), "worldId": WORLD, "instanceId": id,
            "type": "public", "active": true, "full": false, "hasCapacityForYou": true,
            "roleRestricted": false, "ageGate": false, "closedAt": null, "hardClose": null,
        });
        for (name, value) in changes.as_object().expect("some fields") {
            raw[name] = value.clone();
        }
        raw
    }

    fn door_of(id: &str, changes: &Value) -> Door {
        let room = room(&open(id, changes), WORLD, id);
        room.expect("a room").door
    }

    #[test]
    fn a_world_lists_the_rooms_anyone_can_visit() {
        let instances = json!([
            [PUBLIC, 4, { "english": ["somebody"] }],
            [GROUP, 3],
            [PUBLIC, 9, {}],
            ["5~private(usr_x)", 8, {}],
            ["6~future(foo)", 8, {}],
            ["8", -1, {}],
            [], "9", null, { "0": "9" }, [9, 9],
        ]);
        let rooms = public_rooms(WORLD, instances.as_array().expect("a list"));
        let rooms: Vec<_> = rooms
            .iter()
            .map(|room| (room.id.as_str(), room.people, room.door))
            .collect();
        assert_eq!(
            rooms,
            [
                (PUBLIC, Some(4), Door::Unknown),
                (GROUP, Some(3), Door::Unknown),
                ("8", None, Door::Unknown),
            ]
        );
    }

    #[test]
    fn only_so_many_rooms_are_looked_at() {
        let many: Vec<Value> = (0..150).map(|id| json!([id.to_string(), 1, {}])).collect();
        assert_eq!(public_rooms(WORLD, &many).len(), MOST_ROOMS);
    }

    #[test]
    fn everything_about_a_room_is_read() {
        let raw = open(
            PUBLIC,
            &json!({
                "n_users": 25, "userCount": 22, "capacity": 50, "region": "use",
                "displayName": "  Friday\n lobby \u{0}", "description": "Bring a chair.",
                "groupName": "Harbor", "dominantLanguage": " pt-BR ", "ownerId": "usr_x",
            }),
        );
        let expected = Room {
            id: PUBLIC.into(),
            access: AccessTier::Public.on(Platform::VrChat),
            door: Door::Open,
            people: Some(25),
            capacity: Some(50),
            title: Some("Friday lobby".into()),
            about: Some("Bring a chair.".into()),
            group: Some(Mark {
                name: "Harbor".into(),
                picture: None,
            }),
            language: Some("pt-BR".into()),
            vibes: Vec::new(),
            region: Some("use".into()),
        };
        assert_eq!(room(&raw, WORLD, PUBLIC), Some(expected));
        let raw = open(PUBLIC, &json!({ "n_users": -1, "userCount": 22 }));
        let room = room(&raw, WORLD, PUBLIC).expect("a room");
        assert_eq!(
            (room.people, room.region.as_deref()),
            (Some(22), Some("us"))
        );
    }

    #[test]
    fn an_answer_about_another_room_is_not_this_one() {
        for other in [
            json!({ "worldId": "wrld_x" }),
            json!({ "instanceId": "1" }),
            json!({ "id": "1" }),
            json!({ "id": null }),
            json!({ "location": PUBLIC }),
        ] {
            assert_eq!(room(&open(PUBLIC, &other), WORLD, PUBLIC), None, "{other}");
        }
        assert_eq!(room(&json!([]), WORLD, PUBLIC), None);
        let short = json!({ "id": PUBLIC, "location": format!("{WORLD}:{PUBLIC}") });
        assert!(room(&open(PUBLIC, &short), WORLD, PUBLIC).is_some());
    }

    #[test]
    fn a_door_is_open_only_when_everything_says_so() {
        assert_eq!(door_of(PUBLIC, &json!({})), Door::Open);
        let group = json!({ "type": "group", "groupAccessType": "public" });
        assert_eq!(door_of(GROUP, &group), Door::Open);
        for (doubt, expected) in [
            (json!({ "full": true }), Door::Full),
            (json!({ "full": true, "active": false }), Door::Full),
            (json!({ "active": false }), Door::Shut),
            (json!({ "roleRestricted": true }), Door::Shut),
            (json!({ "ageGate": true }), Door::Shut),
            (json!({ "closedAt": "2026-09-10T00:00:00Z" }), Door::Shut),
            (json!({ "hardClose": "2026-09-10T00:00:00Z" }), Door::Shut),
            (json!({ "hasCapacityForYou": false }), Door::Unknown),
            (json!({ "active": "true" }), Door::Unknown),
            (json!({ "type": "friends" }), Door::Unknown),
            (json!({ "type": null }), Door::Unknown),
            (json!({ "groupAccessType": "members" }), Door::Unknown),
            (group, Door::Unknown),
        ] {
            assert_eq!(door_of(PUBLIC, &doubt), expected, "{doubt}");
        }
    }

    #[test]
    fn what_vrchat_does_not_say_about_a_door_stays_unknown() {
        for field in [
            "type",
            "active",
            "full",
            "hasCapacityForYou",
            "roleRestricted",
            "ageGate",
            "closedAt",
            "hardClose",
        ] {
            let mut raw = open(PUBLIC, &json!({}));
            raw.as_object_mut().expect("some fields").remove(field);
            let room = room(&raw, WORLD, PUBLIC).expect("a room");
            assert_eq!(room.door, Door::Unknown, "{field}");
        }
    }

    #[test]
    fn a_room_that_is_not_for_everyone_is_shut() {
        for (id, access) in [
            ("1~friends(usr_x)", AccessTier::Friends),
            ("1~private(usr_x)~canRequestInvite", AccessTier::InvitePlus),
            (
                "1~group(grp_x)~groupAccessType(plus)",
                AccessTier::GroupPlus,
            ),
            ("1~ageGate", AccessTier::Public),
        ] {
            let room = room(&open(id, &json!({})), WORLD, id).expect("a room");
            assert_eq!(room.access, access.on(Platform::VrChat), "{id}");
            assert_eq!(room.door, Door::Shut, "{id}");
        }
        // A tag VRX does not know could mean anything.
        assert_eq!(door_of("1~future(foo)", &json!({})), Door::Unknown);
    }

    #[test]
    fn a_language_is_written_like_one() {
        for good in ["en", "pt-BR", "zh-Hant-TW", "cmn"] {
            assert_eq!(language(good).as_deref(), Some(good));
        }
        for bad in ["", "e", "en_US", "engl", "en-", "en-waytoolong", "日本"] {
            assert_eq!(language(bad), None, "{bad}");
        }
    }

    const NAMES: &str = r#"{
        "categories": [{ "id": "icat_1", "name": "Hangout" }, { "id": "icat_2" }],
        "vibes": [
            { "id": "ivib_1", "title": "cozy" }, { "id": "ivib_2", "title": " adventure " },
            { "id": "ivib_3", "title": "old", "deleted": true }, "odd", { "title": "no id" }
        ]
    }"#;

    fn with_vibes() -> Value {
        json!({
            "categoryId": "icat_1", "displayVibeId": "ivib_2",
            "vibeIds": ["ivib_1", 4, "ivib_2", "ivib_1", "ivib_3", "ivib_9"],
        })
    }

    #[test]
    fn kinds_and_moods_get_their_names_and_vrchat_is_asked_once() {
        let platform = Pretend::answering([reply(200, NAMES), reply(200, NAMES)]);
        let vrchat = at(&platform);
        let mut by = caller();
        for _ in 0..3 {
            let vibes = vrchat.vibes(&by, &with_vibes());
            assert_eq!(
                vibes,
                Ok(vec!["Hangout".into(), "adventure".into(), "cozy".into()])
            );
        }
        assert_eq!(platform.asked().len(), 1);
        assert_eq!(platform.asked()[0].line, "GET /instanceOptions HTTP/1.1");
        // Someone else can get other names.
        by.session.account.id = "other".into();
        assert!(vrchat.vibes(&by, &with_vibes()).is_ok());
        assert_eq!(platform.asked().len(), 2);
    }

    #[test]
    fn a_room_without_kind_or_mood_asks_nothing() {
        let platform = Pretend::answering([]);
        let vrchat = at(&platform);
        for room in [
            json!({}),
            json!({ "categoryId": null, "vibeIds": [], "displayVibeId": "ivib_1" }),
            json!({ "categoryId": {}, "vibeIds": "ivib_1" }),
        ] {
            assert_eq!(vrchat.vibes(&caller(), &room), Ok(Vec::new()));
        }
        assert!(platform.asked().is_empty());
    }

    #[test]
    fn without_the_names_a_room_has_none_and_vrchat_gets_a_break() {
        for broken in [
            reply(500, ""),
            reply(403, "{}"),
            reply(429, ""),
            reply(200, "[]"),
            reply(200, r#"{"categories":[],"vibes":null}"#),
        ] {
            let platform = Pretend::answering([broken, reply(200, NAMES)]);
            let vrchat = at(&platform);
            for _ in 0..2 {
                assert_eq!(vrchat.vibes(&caller(), &with_vibes()), Ok(Vec::new()));
            }
            assert_eq!(platform.asked().len(), 1);
        }
        let platform = Pretend::answering([reply(401, "{}")]);
        let vibes = at(&platform).vibes(&caller(), &with_vibes());
        assert_eq!(vibes, Err(Problem::Ended));
    }
}
