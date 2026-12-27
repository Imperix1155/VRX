use std::collections::HashSet;

use serde_json::Value;
use vrx_core::{Access, AccessTier, Door, Mark, Place, Platform, Rating, Room, World};

use super::{
    ChilloutVr,
    ask::{change, read},
    fields::{
        about, count, each, guid, id, instance_name, is_instance_id, list, mark, name, picture, tag,
    },
    friends::someone,
    privacy::access_from_name,
    wire::{
        EXPLORE_INSTANCES, EXPLORE_WORLDS, INSTANCES, PLAYERS, SEARCH, SET_HOME, WORLDS, found,
        privacy_name, world_list,
    },
};
use crate::{
    account::Problem,
    adapter::{Found, Here, Known, LooksUp, WorldList, Worlds},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
    limits::WORLDS_LISTED,
};

/// Most people and worlds a search shows.
const MAX_FOUND: usize = 10;
/// How much of a search's answer VRX looks at.
const MAX_LOOKED_AT: usize = 200;
const MAX_ROOMS: usize = 100;
/// Most people VRX takes note of in an instance.
const MAX_HERE: usize = 200;
const MAX_TAGS: usize = 12;

impl Worlds for ChilloutVr {
    fn looks_up(&self) -> LooksUp {
        LooksUp::Instances
    }

    /// What the answer leaves out stays as `place` has it.
    fn look_up(&self, by: &Caller, place: &Place) -> Result<Known, Problem> {
        let path = instance_path(INSTANCES, &place.instance_id)?;
        let question = Question::get(path).optional().paced(Pace::LookUp);
        let raw = read(&self.connection, by, question)?;
        if !is_about(&raw, &place.instance_id) {
            return Err(Problem::Unexpected);
        }
        let world = &raw["world"];
        let named = name(&world["name"]);
        // Without its name, the world is as unknown as before: `place` may only have
        // what the room is called.
        let world_id = id(&world["id"]).filter(|_| named.is_some());
        Ok(Known {
            world_id: world_id.unwrap_or_else(|| place.world_id.clone()),
            world: named.unwrap_or_else(|| place.world.clone()),
            picture: picture(world, &["imageUrl"]),
            people: count(&raw["currentPlayerCount"]),
            here: here(&raw["members"]),
        })
    }

    fn worlds(&self, by: &Caller, which: WorldList) -> Result<Vec<World>, Problem> {
        let path = match which {
            WorldList::Popular => world_list::POPULAR,
            WorldList::New => world_list::NEW,
            WorldList::Updated => world_list::UPDATED,
        };
        let question = Question::get(path).paced(Pace::Look);
        let raw = read(&self.explore, by, question)?;
        let entries = list(&raw["entries"])?.iter().take(WORLDS_LISTED);
        Ok(each_once(each(entries, world)?.0))
    }

    fn world(&self, by: &Caller, world_id: &str) -> Result<World, Problem> {
        let world_id = guid(world_id).ok_or(Problem::Refused)?;
        let path = format!("{EXPLORE_WORLDS}/{}", encoded(&world_id).as_str());
        let question = Question::get(path).paced(Pace::Look);
        let raw = read(&self.explore, by, question)?;
        let mut world = world(&raw)
            .filter(|world| world.id == world_id)
            .ok_or(Problem::Unexpected)?;
        let instances = list(&raw["instances"])?;
        let is_readable = |room: &Value| room["id"].as_str().is_some_and(is_instance_id);
        world.has_more_rooms = instances.len() > MAX_ROOMS || !instances.iter().all(is_readable);
        world.rooms = rooms(instances);
        Ok(world)
    }

    /// `world_id` can be empty for a friend's place that was never looked up.
    fn room(&self, by: &Caller, world_id: &str, room_id: &str) -> Result<Room, Problem> {
        let world_id = match world_id {
            "" => None,
            some => Some(guid(some).ok_or(Problem::Refused)?),
        };
        let path = instance_path(EXPLORE_INSTANCES, room_id)?;
        // Nobody knows what ChilloutVR answers for a closed one.
        let question = Question::get(path).optional().paced(Pace::Look);
        let raw = read(&self.explore, by, question)?;
        let is_in = id(&raw["world"]["id"]).ok_or(Problem::Unexpected)?;
        if !is_about(&raw, room_id) || world_id.is_some_and(|world_id| world_id != is_in) {
            return Err(Problem::Unexpected);
        }
        Ok(room(&raw, room_id))
    }

    /// A room says all of it itself.
    fn host_id(&self, _room_id: &str) -> Option<String> {
        None
    }

    fn host(&self, _by: &Caller, _host_id: &str) -> Result<Mark, Problem> {
        Err(Problem::Refused)
    }

    fn search(&self, by: &Caller, words: &str) -> Result<Found, Problem> {
        let words = words.trim();
        // As a step of a path these mean something else.
        if ["", ".", ".."].contains(&words) {
            return Ok(Found::default());
        }
        let path = format!("{SEARCH}/{}", encoded(words).as_str());
        let question = Question::get(path).paced(Pace::Search);
        found(&read(&self.connection, by, question)?)
    }

    fn players(&self, by: &Caller) -> Result<u32, Problem> {
        let raw = read(&self.explore, by, Question::get(PLAYERS))?;
        count(&raw["usersOnline"]["overall"]).ok_or(Problem::Unexpected)
    }

    fn set_home(&self, by: &Caller, world_id: &str) -> Result<(), Problem> {
        let id = guid(world_id).ok_or(Problem::Refused)?;
        let path = format!("{WORLDS}/{}{SET_HOME}", encoded(&id).as_str());
        change(&self.connection, by, Question::get(path).paced(Pace::Home))
    }

    /// Nobody rates worlds in ChilloutVR.
    fn rating(&self, _by: &Caller, _world_id: &str) -> Result<Option<Rating>, Problem> {
        Err(Problem::Refused)
    }

    fn rate(
        &self,
        _by: &Caller,
        _world_id: &str,
        _rating: Option<Rating>,
    ) -> Result<Option<Rating>, Problem> {
        Err(Problem::Refused)
    }
}

/// Who is in an instance. What cannot be read is left out.
fn here(raw: &Value) -> Vec<Here> {
    let members = raw.as_array().into_iter().flatten().take(MAX_HERE);
    let one = |member: &Value| {
        Some(Here {
            id: id(&member["id"])?,
            name: name(&member["name"])?,
        })
    };
    members.filter_map(one).collect()
}

fn instance_path(before: &str, instance_id: &str) -> Result<String, Problem> {
    if !is_instance_id(instance_id) {
        return Err(Problem::Refused);
    }
    Ok(format!("{before}/{}", encoded(instance_id).as_str()))
}

/// Whether an answer is about the instance VRX asked about.
fn is_about(raw: &Value, instance_id: &str) -> bool {
    let id = raw["id"].as_str();
    id.is_some_and(|id| id.eq_ignore_ascii_case(instance_id))
}

/// A list says less than the world's own page, and neither says how many people
/// are in it or fit in it.
pub fn world(raw: &Value) -> Option<World> {
    let name = name(&raw["name"])?;
    Some(World {
        name,
        ..nameless(raw)?
    })
}

/// The same without its name, for where it is of interest without one.
pub fn nameless(raw: &Value) -> Option<World> {
    Some(World {
        platform: Platform::ChilloutVr,
        id: id(&raw["id"])?,
        name: String::new(),
        picture: picture(raw, &["imageUrl", "image", "thumbnailUrl"]),
        creator: name(&raw["author"]["name"]),
        about: about(&raw["description"]),
        tags: tags(&raw["tags"]),
        capacity: None,
        people: None,
        published: None,
        updated: None,
        rooms: Vec::new(),
        has_more_rooms: false,
    })
}

fn tags(raw: &Value) -> Vec<String> {
    let mut seen = HashSet::new();
    let tags = raw.as_array().into_iter().flatten().filter_map(tag);
    let tags = tags.filter(|tag| seen.insert(tag.to_lowercase()));
    tags.take(MAX_TAGS).collect()
}

fn each_once(mut worlds: Vec<World>) -> Vec<World> {
    let mut seen = HashSet::new();
    worlds.retain(|world| seen.insert(world.id.clone()));
    worlds
}

/// A world only has the ids of its rooms. Each room says the rest itself.
fn rooms(raw: &[Value]) -> Vec<Room> {
    let mut seen = HashSet::new();
    let ids = raw.iter().take(MAX_ROOMS);
    let ids = ids.filter_map(|room| room["id"].as_str());
    let ids = ids.filter(|id| is_instance_id(id) && seen.insert(*id));
    ids.map(|id| Room {
        id: id.to_owned(),
        access: Access::Unknown.on(Platform::ChilloutVr),
        door: Door::Unknown,
        people: None,
        capacity: None,
        title: None,
        about: None,
        group: None,
        language: None,
        vibes: Vec::new(),
        region: None,
    })
    .collect()
}

fn room(raw: &Value, room_id: &str) -> Room {
    let (access, door) = who_may_join(raw);
    // Most rooms are just called like their world.
    let title = instance_name(&raw["name"]);
    let title = title.filter(|title| Some(title) != name(&raw["world"]["name"]).as_ref());
    Room {
        id: room_id.to_owned(),
        access: access.on(Platform::ChilloutVr),
        door,
        people: count(&raw["currentPlayerCount"]),
        capacity: count(&raw["maxPlayer"]).filter(|people| *people > 0),
        title,
        about: None,
        group: mark(&raw["group"]),
        language: None,
        vibes: Vec::new(),
        region: name(&raw["region"]),
    }
}

/// ChilloutVR says it in one field or in two, and then both have to agree. It
/// lets people into full rooms, so an open door is never [`Door::Full`].
fn who_may_join(raw: &Value) -> (Access, Door) {
    let fields = ["instanceSettingPrivacy", "privacy"];
    let said = fields.iter().filter_map(|field| raw.get(field));
    let said: Vec<&str> = said.map(|it| it.as_str().unwrap_or_default()).collect();
    let all: Vec<Access> = said.iter().map(|name| access_from_name(name)).collect();
    let access = match all.as_slice() {
        [one] => *one,
        [one, other] if one == other => *one,
        _ => Access::Unknown,
    };
    let is_open = access != Access::Unknown && said.iter().all(|name| is_plainly_public(name));
    let is_shut = !all.is_empty() && all.iter().all(|access| is_private(*access));
    let door = if is_open {
        Door::Open
    } else if is_shut {
        Door::Shut
    } else {
        Door::Unknown
    };
    (access, door)
}

/// Whether it is one of the two names for a room everybody may walk into, letter
/// by letter. Something that only looks like one opens no door.
fn is_plainly_public(name: &str) -> bool {
    let names = [privacy_name::PUBLIC, privacy_name::GROUP_PUBLIC];
    names.iter().any(|it| it.eq_ignore_ascii_case(name))
}

fn is_private(access: Access) -> bool {
    match access {
        Access::Tier(AccessTier::Public | AccessTier::GroupPublic)
        | Access::OfflineInstance
        | Access::Unknown => false,
        Access::Tier(_) => true,
    }
}

fn found(raw: &Value) -> Result<Found, Problem> {
    let records = &list(raw)?;
    let of_type = |wanted: &'static str| {
        let is_wanted = move |record: &&Value| {
            let this = record["type"].as_str();
            this.is_some_and(|this| this.eq_ignore_ascii_case(wanted))
        };
        records.iter().take(MAX_LOOKED_AT).filter(is_wanted)
    };
    let mut seen = HashSet::new();
    let people = of_type(found::PERSON).filter_map(someone);
    let people = people.filter(|person| seen.insert(person.id.clone()));
    let mut worlds = each_once(of_type(found::WORLD).filter_map(world).collect());
    worlds.truncate(MAX_FOUND);
    Ok(Found {
        people: people.take(MAX_FOUND).collect(),
        worlds,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::{
        chilloutvr::samples::{
            CAFE, HARBOR, INSTANCE, INSTANCE_IN_PATH, OTHER_INSTANCE, ROBIN, SAM, answer, mica,
        },
        limits::FAILURES_IN_A_ROW,
        pretend::{Pretend, reply},
    };

    const PICTURE: &str = "https://files.chilloutvr.net/harbor.png";

    fn answering(data: &Value) -> (Pretend, ChilloutVr) {
        let platform = Pretend::answering([answer(data)]);
        let adapter = ChilloutVr::for_test(&platform.address);
        (platform, adapter)
    }

    fn place() -> Place {
        Place {
            world_id: String::new(),
            world: "Harbor".into(),
            instance_id: INSTANCE.into(),
            access: Access::Tier(AccessTier::Friends).on(Platform::ChilloutVr),
        }
    }

    fn harbor() -> World {
        World {
            platform: Platform::ChilloutVr,
            id: HARBOR.into(),
            name: "Harbor".into(),
            picture: Some(PICTURE.into()),
            creator: None,
            about: None,
            tags: Vec::new(),
            capacity: None,
            people: None,
            published: None,
            updated: None,
            rooms: Vec::new(),
            has_more_rooms: false,
        }
    }

    /// Asks for a room that ChilloutVR says this about.
    fn ask_room(more: &Value) -> Result<Room, Problem> {
        let mut raw = json!({ "id": INSTANCE, "world": { "id": HARBOR, "name": "Harbor" } });
        for (name, value) in more.as_object().expect("fields") {
            raw[name] = value.clone();
        }
        let (_platform, adapter) = answering(&raw);
        adapter.room(&mica(), HARBOR, INSTANCE)
    }

    fn joining(more: &Value) -> (Access, Door) {
        let room = ask_room(more).expect("a room");
        (room.access.access, room.door)
    }

    #[test]
    fn a_home_is_asked_for_once() {
        for (status, expected) in [
            (200, Ok(())),
            (404, Err(Problem::Refused)),
            (500, Err(Problem::Unsure)),
        ] {
            let platform = Pretend::answering([reply(status, ""), reply(200, "")]);
            let adapter = ChilloutVr::for_test(&platform.address);
            assert_eq!(adapter.set_home(&mica(), HARBOR), expected);
            let asked = platform.asked();
            assert_eq!(asked.len(), 1);
            let line = format!("GET /worlds/{HARBOR}/sethome HTTP/1.1");
            assert_eq!(asked[0].line, line);
            assert_eq!(asked[0].header("accesskey"), Some("key"));
        }
        let adapter = ChilloutVr::for_test("http://127.0.0.1:1");
        assert_eq!(adapter.set_home(&mica(), "../x"), Err(Problem::Refused));
        assert_eq!(adapter.rating(&mica(), HARBOR), Err(Problem::Refused));
        let rated = adapter.rate(&mica(), HARBOR, Some(Rating::Like));
        assert_eq!(rated, Err(Problem::Refused));
    }

    #[test]
    fn an_instance_says_which_world_it_is_of() {
        let (platform, adapter) = answering(&json!({
            "id": INSTANCE,
            "name": "Movie Night (#1)",
            "world": { "id": HARBOR.to_uppercase(), "name": "Old Harbor", "imageUrl": PICTURE },
            "currentPlayerCount": 7,
            "members": [{ "id": ROBIN.to_uppercase(), "name": " Robin " }, { "id": SAM }, 7],
        }));
        let known = Known {
            world_id: HARBOR.into(),
            world: "Old Harbor".into(),
            picture: Some(PICTURE.into()),
            people: Some(7),
            here: vec![Here {
                id: ROBIN.into(),
                name: "Robin".into(),
            }],
        };
        assert_eq!(adapter.look_up(&mica(), &place()), Ok(known));
        let line = format!("GET /instances/{INSTANCE_IN_PATH} HTTP/1.1");
        assert_eq!(platform.asked()[0].line, line);
    }

    #[test]
    fn what_an_instance_leaves_out_stays_as_it_was() {
        for world in [json!(null), json!("Harbor"), json!({ "id": 7, "name": "" })] {
            let raw = json!({ "id": INSTANCE, "world": world, "currentPlayerCount": -1 });
            let (_platform, adapter) = answering(&raw);
            let known = Known {
                world_id: String::new(),
                world: "Harbor".into(),
                picture: None,
                people: None,
                here: Vec::new(),
            };
            assert_eq!(adapter.look_up(&mica(), &place()), Ok(known), "{world}");
        }
        for nonsense in [json!({}), json!([]), json!({ "id": OTHER_INSTANCE })] {
            let (_platform, adapter) = answering(&nonsense);
            let known = adapter.look_up(&mica(), &place());
            assert_eq!(known, Err(Problem::Unexpected), "{nonsense}");
        }
    }

    #[test]
    fn instances_that_fail_do_not_stop_everything_else() {
        let fails = FAILURES_IN_A_ROW * 2;
        let replies = (0..fails).map(|_| reply(500, ""));
        let count = [answer(&json!({ "usersOnline": { "overall": 47 } }))];
        let platform = Pretend::answering(replies.chain(count));
        let adapter = ChilloutVr::for_test(&platform.address);
        for _ in 0..FAILURES_IN_A_ROW {
            let known = adapter.look_up(&mica(), &place());
            assert_eq!(known, Err(Problem::ServiceDown));
            let room = adapter.room(&mica(), HARBOR, INSTANCE);
            assert_eq!(room, Err(Problem::ServiceDown));
        }
        assert_eq!(adapter.players(&mica()), Ok(47));
        let last = platform.asked().pop().expect("a request");
        assert_eq!(last.line, "GET /1/public/userstats HTTP/1.1");
        assert_eq!(last.header("accesskey"), Some("key"));
    }

    #[test]
    fn an_id_that_cannot_be_right_is_never_asked_about() {
        let adapter = ChilloutVr::for_test("http://127.0.0.1:1");
        let nowhere = Place {
            instance_id: "i+abc/../friends".into(),
            ..place()
        };
        let by = mica();
        assert_eq!(adapter.look_up(&by, &nowhere), Err(Problem::Refused));
        assert_eq!(adapter.world(&by, "../friends"), Err(Problem::Refused));
        assert_eq!(adapter.world(&by, ""), Err(Problem::Refused));
        assert_eq!(adapter.room(&by, HARBOR, "i+abc"), Err(Problem::Refused));
        assert_eq!(adapter.room(&by, "x", INSTANCE), Err(Problem::Refused));
    }

    #[test]
    fn each_list_of_worlds_has_its_own_address() {
        for (which, path) in [
            (
                WorldList::Popular,
                "wrldactive?page=0&sort=Default&direction=Ascending",
            ),
            (
                WorldList::New,
                "wrldnew?page=0&sort=Default&direction=Ascending",
            ),
            (
                WorldList::Updated,
                "wrldrecentlyupdated?page=0&sort=Default&direction=Ascending",
            ),
        ] {
            let (platform, adapter) = answering(&json!({ "entries": [
                { "id": HARBOR, "name": "Harbor", "thumbnailUrl": PICTURE, "playerCount": 900 },
                { "id": HARBOR, "name": "Again" },
                { "id": CAFE, "name": " " },
            ]}));
            assert_eq!(adapter.worlds(&mica(), which), Ok(vec![harbor()]));
            let asked = platform.asked();
            let line = format!("GET /2/worlds/list/{path} HTTP/1.1");
            assert_eq!(asked[0].line, line);
            assert_eq!(asked[0].header("username"), Some("Mica"));
        }
    }

    #[test]
    fn a_list_of_worlds_is_short_and_makes_sense() {
        let entry = |index| {
            let id = format!("abcdef00-0000-4000-8000-{index:012}");
            json!({ "id": id, "name": "Harbor" })
        };
        let many: Vec<Value> = (0..=WORLDS_LISTED).map(entry).collect();
        for (entries, expected) in [
            (json!(many), Ok(WORLDS_LISTED)),
            (json!([]), Ok(0)),
            (json!([7]), Err(Problem::Unexpected)),
            (json!(null), Err(Problem::Unexpected)),
        ] {
            let (_platform, adapter) = answering(&json!({ "entries": entries }));
            let worlds = adapter.worlds(&mica(), WorldList::New);
            assert_eq!(worlds.map(|worlds| worlds.len()), expected);
        }
    }

    #[test]
    fn a_world_knows_its_rooms_only_by_their_ids() {
        let (platform, adapter) = answering(&json!({
            "id": HARBOR,
            "name": "Harbor",
            "imageUrl": PICTURE,
            "author": { "name": "Robin" },
            "description": "A quiet place.\nBring friends.",
            "tags": ["Chill", "chill", 7, "", "Music"],
            "maxPlayer": 40,
            "instances": [{ "id": INSTANCE }, { "id": INSTANCE }, { "id": "x" }, 7],
        }));
        let room = Room {
            id: INSTANCE.into(),
            access: Access::Unknown.on(Platform::ChilloutVr),
            door: Door::Unknown,
            people: None,
            capacity: None,
            title: None,
            about: None,
            group: None,
            language: None,
            vibes: Vec::new(),
            region: None,
        };
        let expected = World {
            creator: Some("Robin".into()),
            about: Some("A quiet place.\nBring friends.".into()),
            tags: vec!["Chill".into(), "Music".into()],
            rooms: vec![room],
            // Two of them cannot be read.
            has_more_rooms: true,
            ..harbor()
        };
        assert_eq!(adapter.world(&mica(), HARBOR), Ok(expected));
        let line = format!("GET /1/worlds/{HARBOR} HTTP/1.1");
        assert_eq!(platform.asked()[0].line, line);
    }

    #[test]
    fn a_world_says_when_it_has_too_many_rooms() {
        for (many, has_more) in [(MAX_ROOMS, false), (MAX_ROOMS + 1, true)] {
            let instances = vec![json!({ "id": INSTANCE }); many];
            let world = json!({ "id": HARBOR, "name": "Harbor", "instances": instances });
            let (_platform, adapter) = answering(&world);
            let world = adapter.world(&mica(), HARBOR).expect("a world");
            assert_eq!(world.has_more_rooms, has_more);
        }
    }

    #[test]
    fn another_world_or_half_of_one_is_no_answer() {
        for nonsense in [
            json!({ "id": CAFE, "name": "Cafe", "instances": [] }),
            json!({ "id": HARBOR, "instances": [] }),
            json!({ "id": HARBOR, "name": "Harbor" }),
            json!(null),
        ] {
            let (_platform, adapter) = answering(&nonsense);
            let world = adapter.world(&mica(), HARBOR);
            assert_eq!(world, Err(Problem::Unexpected), "{nonsense}");
        }
        let platform = Pretend::answering([reply(404, "")]);
        let adapter = ChilloutVr::for_test(&platform.address);
        assert_eq!(adapter.world(&mica(), HARBOR), Err(Problem::Refused));
    }

    #[test]
    fn a_public_room_is_open_even_when_it_is_full() {
        let room = ask_room(&json!({
            "name": "Movie Night (#1)",
            "instanceSettingPrivacy": "Public",
            "privacy": "PUBLIC",
            "currentPlayerCount": 7,
            "maxPlayer": 7,
            "region": "eu",
            "group": { "name": "Sailors", "image": PICTURE },
        }));
        let expected = Room {
            id: INSTANCE.into(),
            access: Access::Tier(AccessTier::Public).on(Platform::ChilloutVr),
            door: Door::Open,
            people: Some(7),
            capacity: Some(7),
            title: Some("Movie Night".into()),
            about: None,
            group: Some(Mark {
                name: "Sailors".into(),
                picture: Some(PICTURE.into()),
            }),
            language: None,
            vibes: Vec::new(),
            region: Some("eu".into()),
        };
        assert_eq!(room, Ok(expected));
        let plain = ask_room(&json!({ "name": "Harbor (#1)", "maxPlayer": 0 }));
        let plain = plain.expect("a room");
        assert_eq!((plain.title, plain.capacity), (None, None));
    }

    #[test]
    fn only_what_chilloutvr_plainly_says_opens_a_door() {
        let tier = Access::Tier;
        for (more, expected) in [
            (
                json!({ "privacy": "GroupPublic" }),
                (tier(AccessTier::GroupPublic), Door::Open),
            ),
            (
                json!({ "instanceSettingPrivacy": "Friends" }),
                (tier(AccessTier::Friends), Door::Shut),
            ),
            (
                json!({ "instanceSettingPrivacy": "GroupPlus", "privacy": "GroupsPlus" }),
                (tier(AccessTier::GroupPlus), Door::Shut),
            ),
            // Both say it is not public, so it is not.
            (
                json!({ "instanceSettingPrivacy": "Friends", "privacy": "Group" }),
                (Access::Unknown, Door::Shut),
            ),
            (
                json!({ "instanceSettingPrivacy": "Public", "privacy": "GroupPublic" }),
                (Access::Unknown, Door::Unknown),
            ),
            (
                json!({ "instanceSettingPrivacy": "Public", "privacy": "Friends" }),
                (Access::Unknown, Door::Unknown),
            ),
            (
                json!({ "instanceSettingPrivacy": "Public", "privacy": 0 }),
                (Access::Unknown, Door::Unknown),
            ),
            (
                json!({ "instanceSettingPrivacy": "GroupsPublic" }),
                (tier(AccessTier::GroupPublic), Door::Unknown),
            ),
            (
                json!({ "instanceSettingPrivacy": " Public" }),
                (tier(AccessTier::Public), Door::Unknown),
            ),
            (
                json!({ "instanceSettingPrivacy": 2 }),
                (Access::Unknown, Door::Unknown),
            ),
            (
                json!({ "privacy": "Everyone" }),
                (Access::Unknown, Door::Unknown),
            ),
            (json!({}), (Access::Unknown, Door::Unknown)),
        ] {
            assert_eq!(joining(&more), expected, "{more}");
        }
    }

    #[test]
    fn a_room_is_the_one_that_was_asked_about() {
        for wrong in [
            json!({ "id": OTHER_INSTANCE, "privacy": "Public" }),
            json!({ "world": { "id": CAFE }, "privacy": "Public" }),
            json!({ "world": null, "privacy": "Public" }),
        ] {
            assert_eq!(ask_room(&wrong), Err(Problem::Unexpected), "{wrong}");
        }
    }

    #[test]
    fn a_friends_room_can_be_read_before_its_world_is_known() {
        let (platform, adapter) = answering(&json!({
            "id": INSTANCE,
            "world": { "id": HARBOR },
            "instanceSettingPrivacy": "Friends",
        }));
        let room = adapter.room(&mica(), "", INSTANCE).expect("a room");
        assert_eq!(room.door, Door::Shut);
        let line = format!("GET /1/instances/{INSTANCE_IN_PATH} HTTP/1.1");
        assert_eq!(platform.asked()[0].line, line);
    }

    #[test]
    fn a_search_keeps_people_and_worlds() {
        let (platform, adapter) = answering(&json!([
            { "type": "user", "id": ROBIN, "name": "Robin" },
            { "type": "avatar", "id": CAFE, "name": "An avatar" },
            { "type": "World", "id": HARBOR, "name": "Harbor", "imageUrl": PICTURE },
            { "type": "prop", "id": CAFE, "name": "A prop" },
            { "type": "user", "id": ROBIN, "name": "Again" },
            { "type": "world", "id": "bad", "name": "Bad" },
            { "id": CAFE, "name": "Nothing" },
        ]));
        let found = adapter.search(&mica(), " ro/bin? ").expect("an answer");
        assert_eq!(found.people.len(), 1);
        assert_eq!(found.people[0].name, "Robin");
        assert_eq!(found.worlds, [harbor()]);
        assert_eq!(platform.asked()[0].line, "GET /search/ro%2Fbin%3F HTTP/1.1");
    }

    #[test]
    fn a_search_that_cannot_be_a_path_finds_nothing() {
        let adapter = ChilloutVr::for_test("http://127.0.0.1:1");
        for words in ["", " ", ".", " .. "] {
            assert_eq!(adapter.search(&mica(), words), Ok(Found::default()));
        }
        let (_platform, adapter) = answering(&json!({ "users": [] }));
        let found = adapter.search(&mica(), "robin");
        assert_eq!(found, Err(Problem::Unexpected));
    }

    #[test]
    fn a_count_of_players_that_makes_no_sense_is_no_answer() {
        for nonsense in [json!(null), json!({ "usersOnline": { "overall": "47" } })] {
            let (_platform, adapter) = answering(&nonsense);
            let players = adapter.players(&mica());
            assert_eq!(players, Err(Problem::Unexpected), "{nonsense}");
        }
    }
}
