use serde_json::{Value, json};
use vrx_core::{Mark, Place, Platform, Presence, Rating, Room, World};

use super::{
    VrChat,
    fields::{LONG, NAME, SMALL, WIDE, count, each, id, is_id, line, lines, picture, time},
    location::{fits_a_link, group_of},
    own_path,
    person::person,
    rooms,
    wire::{
        AUTHOR_TAG_PREFIX, GROUP_ID_PREFIX, GROUPS, NEW_WORLDS, POPULAR_WORLDS, RATING,
        SEARCH_USERS, SEARCH_WORLDS, UPDATED_WORLDS, USERS, VISITS, WORLD_ID_PREFIX, WORLDS,
        rating,
    },
};
use crate::{
    account::Problem,
    adapter::{Found, Known, LooksUp, WorldList, Worlds},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
    limits::WORLDS_LISTED,
};

/// The most of each kind of thing a search found. VRChat is asked for as many.
const MOST_FOUND: usize = 10;
/// The most letters somebody can search for.
const LONGEST_SEARCH: usize = 64;
/// The most letters of a creator's name and of a tag, and the most tags.
const CREATOR: usize = 64;
const TAG: usize = 32;
const MOST_TAGS: usize = 12;

impl Worlds for VrChat {
    fn looks_up(&self) -> LooksUp {
        LooksUp::Worlds
    }

    fn look_up(&self, by: &Caller, place: &Place) -> Result<Known, Problem> {
        let raw: Value = self.look(by, world_path(&place.world_id)?, Pace::LookUp)?;
        if raw["id"] != place.world_id.as_str() {
            return Err(Problem::Unexpected);
        }
        Ok(Known {
            world_id: place.world_id.clone(),
            world: line(&raw["name"], NAME).ok_or(Problem::Unexpected)?,
            picture: world_picture(&raw),
            people: None,
            here: Vec::new(),
        })
    }

    fn worlds(&self, by: &Caller, list: WorldList) -> Result<Vec<World>, Problem> {
        let path = match list {
            WorldList::Popular => POPULAR_WORLDS,
            WorldList::New => NEW_WORLDS,
            WorldList::Updated => UPDATED_WORLDS,
        };
        let list: Vec<Value> = self.look(by, path.to_owned(), Pace::Look)?;
        Ok(each(&list, WORLDS_LISTED, world, |world| &world.id))
    }

    fn world(&self, by: &Caller, world_id: &str) -> Result<World, Problem> {
        let raw: Value = self.look(by, world_path(world_id)?, Pace::Look)?;
        let world = world(&raw).filter(|world| world.id == world_id);
        let (Some(world), Some(rooms)) = (world, raw["instances"].as_array()) else {
            return Err(Problem::Unexpected);
        };
        Ok(World {
            has_more_rooms: rooms.len() > rooms::MOST_ROOMS,
            rooms: rooms::public_rooms(world_id, rooms),
            ..world
        })
    }

    fn room(&self, by: &Caller, world_id: &str, room_id: &str) -> Result<Room, Problem> {
        if !fits_a_link(world_id, room_id) {
            return Err(Problem::Refused);
        }
        let path = format!("{}/{}", world_path(world_id)?, encoded(room_id).as_str());
        let raw: Value = self.look(by, path, Pace::Look)?;
        let room = rooms::room(&raw, world_id, room_id).ok_or(Problem::Unexpected)?;
        let vibes = self.vibes(by, &raw)?;
        Ok(Room { vibes, ..room })
    }

    fn host_id(&self, room_id: &str) -> Option<String> {
        group_of(room_id)
    }

    fn host(&self, by: &Caller, host_id: &str) -> Result<Mark, Problem> {
        if !is_id(GROUP_ID_PREFIX, host_id) {
            return Err(Problem::Refused);
        }
        let path = format!("{GROUPS}/{}", encoded(host_id).as_str());
        let raw: Value = self.look(by, path, Pace::Look)?;
        if raw["id"] != host_id {
            return Err(Problem::Unexpected);
        }
        Ok(Mark {
            name: line(&raw["name"], NAME).ok_or(Problem::Unexpected)?,
            picture: picture(&raw["iconUrl"], SMALL),
        })
    }

    fn search(&self, by: &Caller, words: &str) -> Result<Found, Problem> {
        let words: Vec<&str> = words.split_whitespace().collect();
        let words = words.join(" ");
        if words.is_empty() || words.chars().count() > LONGEST_SEARCH {
            return Err(Problem::Refused);
        }
        let look_in = |list: &str| {
            let path = format!("{list}{}", encoded(&words).as_str());
            Question::get(path).optional()
        };
        let people = look_in(SEARCH_USERS).paced(Pace::Search);
        let people: Vec<Value> = self.ask(by, people)?.read()?;
        let worlds: Vec<Value> = self.ask(by, look_in(SEARCH_WORLDS))?.read()?;
        let someone = |raw: &Value| person(raw, Presence::Offline);
        Ok(Found {
            people: each(&people, MOST_FOUND, someone, |person| &person.id),
            worlds: each(&worlds, MOST_FOUND, world, |world| &world.id),
        })
    }

    fn players(&self, by: &Caller) -> Result<u32, Problem> {
        let players: Value = self.read(by, VISITS.to_owned())?;
        count(&players).ok_or(Problem::Unexpected)
    }

    fn set_home(&self, by: &Caller, world_id: &str) -> Result<(), Problem> {
        world_path(world_id)?;
        let question = Question::put(own_path(by, USERS)?);
        let question = question.body(&json!({ "homeLocation": world_id }))?;
        self.change(by, question.paced(Pace::Home))
    }

    fn rating(&self, by: &Caller, world_id: &str) -> Result<Option<Rating>, Problem> {
        let raw: Value = self.look(by, world_path(world_id)? + RATING, Pace::Look)?;
        rated(&raw)
    }

    fn rate(
        &self,
        by: &Caller,
        world_id: &str,
        rating: Option<Rating>,
    ) -> Result<Option<Rating>, Problem> {
        let path = world_path(world_id)? + RATING;
        let rate = |value: &str| Question::put(path.clone()).body(&json!({ "value": value }));
        let question = match rating {
            Some(Rating::Like) => rate(rating::LIKE)?,
            Some(Rating::Dislike) => rate(rating::DISLIKE)?,
            None => Question::delete(path),
        };
        let answer = self.ask(by, question.optional().paced(Pace::Rate))?;
        // It worked, but this does not say what it is now.
        let now = answer.read().and_then(|raw: Value| rated(&raw));
        now.map_err(|_| Problem::Unsure)
    }
}

/// The rating a world has. Without the field, VRX does not know whether there is one.
fn rated(raw: &Value) -> Result<Option<Rating>, Problem> {
    match raw.get("value") {
        Some(Value::Null) => Ok(None),
        Some(value) if value == rating::LIKE => Ok(Some(Rating::Like)),
        Some(value) if value == rating::DISLIKE => Ok(Some(Rating::Dislike)),
        Some(_) | None => Err(Problem::Unexpected),
    }
}

fn world_path(world_id: &str) -> Result<String, Problem> {
    let path = || format!("{WORLDS}/{}", encoded(world_id).as_str());
    let is_world = is_id(WORLD_ID_PREFIX, world_id);
    is_world.then(path).ok_or(Problem::Refused)
}

/// A world without its rooms. Lists leave out much of the rest too.
pub fn world(raw: &Value) -> Option<World> {
    let name = line(&raw["name"], NAME)?;
    Some(World {
        name,
        ..nameless(raw)?
    })
}

/// The same without its name, for where it is of interest without one.
pub fn nameless(raw: &Value) -> Option<World> {
    Some(World {
        platform: Platform::VrChat,
        id: id(&raw["id"], WORLD_ID_PREFIX)?,
        name: String::new(),
        picture: world_picture(raw),
        creator: line(&raw["authorName"], CREATOR),
        about: lines(&raw["description"], LONG),
        tags: author_tags(&raw["tags"]),
        capacity: count(&raw["capacity"]).filter(|people| *people > 0),
        people: count(&raw["occupants"]),
        published: time(&raw["publicationDate"]),
        updated: time(&raw["updated_at"]),
        rooms: Vec::new(),
        has_more_rooms: false,
    })
}

/// The big one, because the small one looks blurry on a card.
fn world_picture(raw: &Value) -> Option<String> {
    let big = picture(&raw["imageUrl"], WIDE);
    big.or_else(|| picture(&raw["thumbnailImageUrl"], SMALL))
}

/// The tags the creator chose. The others are VRChat's own and say nothing to
/// people.
fn author_tags(tags: &Value) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for tag in tags.as_array().into_iter().flatten() {
        let tag = tag
            .as_str()
            .and_then(|tag| tag.strip_prefix(AUTHOR_TAG_PREFIX));
        let tag = tag.and_then(|tag| line(&tag.replace('_', " ").into(), TAG));
        let Some(tag) = tag else {
            continue;
        };
        let is_new = |other: &String| other.to_lowercase() != tag.to_lowercase();
        if kept.len() < MOST_TAGS && kept.iter().all(is_new) {
            kept.push(tag);
        }
    }
    kept
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, SystemTime};

    use serde_json::json;
    use vrx_core::{AccessTier, Door};

    use super::{super::at, *};
    use crate::pretend::{Pretend, Reply, caller, reply};

    const ID: &str = "wrld_00000000-0000-4000-8000-000000000001";
    const OTHER: &str = "wrld_00000000-0000-4000-8000-000000000002";
    const USER: &str = "usr_00000000-0000-4000-8000-000000000003";

    fn answer(body: &Value) -> Reply {
        reply(200, &body.to_string())
    }

    fn place(world_id: &str) -> Place {
        Place {
            world_id: world_id.into(),
            world: String::new(),
            instance_id: "1".into(),
            access: AccessTier::Public.on(Platform::VrChat),
        }
    }

    fn harbor() -> Value {
        json!({
            "id": ID, "name": " Harbor ", "authorName": "Maker", "description": "Calm.\nWet.",
            "capacity": 32, "occupants": 40, "thumbnailImageUrl": "https://files.vrchat.cloud/a.png",
            "tags": ["author_tag_late_night", "system_approved", "author_tag_Late_Night", 4],
            "publicationDate": "1970-01-01T00:00:10.000Z", "updated_at": "none",
        })
    }

    #[test]
    fn a_place_gets_its_name() {
        let platform = Pretend::answering([answer(&harbor())]);
        let known = Known {
            world_id: ID.into(),
            world: "Harbor".into(),
            picture: Some("https://files.vrchat.cloud/a.png".into()),
            people: None,
            here: Vec::new(),
        };
        assert_eq!(at(&platform).look_up(&caller(), &place(ID)), Ok(known));
        let asked = platform.asked();
        assert_eq!(asked[0].line, format!("GET /worlds/{ID} HTTP/1.1"));
        assert_eq!(asked[0].header("cookie"), Some("key"));
        // An answer about another world is none.
        let platform = Pretend::answering([answer(&harbor())]);
        let other = at(&platform).look_up(&caller(), &place(OTHER));
        assert_eq!(other, Err(Problem::Unexpected));
    }

    #[test]
    fn worlds_without_a_name_do_not_stop_vrx_from_asking_more() {
        let broken = || [500, 500, 500, 404, 200].map(|status| reply(status, "{}"));
        let platform = Pretend::answering(broken());
        let vrchat = at(&platform);
        let answers = broken().map(|_| vrchat.look_up(&caller(), &place(ID)));
        let down = Err(Problem::ServiceDown);
        assert_eq!(
            answers,
            [
                down.clone(),
                down.clone(),
                down,
                Err(Problem::Refused),
                Err(Problem::Unexpected),
            ]
        );
    }

    #[test]
    fn an_id_that_makes_no_sense_is_never_sent() {
        let platform = Pretend::answering([]);
        let vrchat = at(&platform);
        let by = caller();
        for id in ["", "wrld_a", "wrld_../auth", USER, &format!("{ID}/x")] {
            assert_eq!(vrchat.look_up(&by, &place(id)), Err(Problem::Refused));
            assert_eq!(vrchat.world(&by, id), Err(Problem::Refused));
            assert_eq!(vrchat.set_home(&by, id), Err(Problem::Refused));
            assert_eq!(vrchat.rating(&by, id), Err(Problem::Refused));
            assert_eq!(vrchat.rate(&by, id, None), Err(Problem::Refused));
            assert_eq!(vrchat.room(&by, id, "1"), Err(Problem::Refused));
        }
        for room in ["", "1/2", "1?a=b", "~1", "1 2"] {
            assert_eq!(vrchat.room(&by, ID, room), Err(Problem::Refused));
        }
        for words in ["", "  ", &"a".repeat(65)] {
            assert_eq!(vrchat.search(&by, words), Err(Problem::Refused));
        }
        assert!(platform.asked().is_empty());
    }

    #[test]
    fn a_home_and_a_rating_are_sent_once() {
        type Change = fn(&VrChat) -> Result<(), Problem>;
        let rating = format!("/worlds/{ID}/rating HTTP/1.1");
        let changes: [(Change, String, Value); 4] = [
            (
                |vrchat| vrchat.set_home(&caller(), ID),
                "PUT /users/me HTTP/1.1".into(),
                json!({ "homeLocation": ID }),
            ),
            (
                |vrchat| vrchat.rate(&caller(), ID, Some(Rating::Like)).map(drop),
                format!("PUT {rating}"),
                json!({ "value": "like" }),
            ),
            (
                |vrchat| {
                    let rated = vrchat.rate(&caller(), ID, Some(Rating::Dislike));
                    rated.map(drop)
                },
                format!("PUT {rating}"),
                json!({ "value": "dislike" }),
            ),
            (
                |vrchat| vrchat.rate(&caller(), ID, None).map(drop),
                format!("DELETE {rating}"),
                Value::Null,
            ),
        ];
        for (change, line, body) in changes {
            for (status, expected) in [
                (200, Ok(())),
                (403, Err(Problem::Refused)),
                (500, Err(Problem::Unsure)),
            ] {
                let said = r#"{"value":null}"#;
                let platform = Pretend::answering([reply(status, said), reply(200, said)]);
                assert_eq!(change(&at(&platform)), expected);
                let asked = platform.asked();
                assert_eq!(asked.len(), 1);
                assert_eq!((&asked[0].line, &asked[0].body), (&line, &body));
            }
        }
    }

    #[test]
    fn a_rating_that_vrx_cannot_read_is_not_none() {
        for (raw, expected) in [
            (json!({ "value": "like" }), Ok(Some(Rating::Like))),
            (
                json!({ "value": "dislike", "more": 1 }),
                Ok(Some(Rating::Dislike)),
            ),
            (json!({ "value": null }), Ok(None)),
            (json!({ "value": "meh" }), Err(Problem::Unexpected)),
            (json!({}), Err(Problem::Unexpected)),
            (json!([]), Err(Problem::Unexpected)),
        ] {
            let platform = Pretend::answering([answer(&raw), answer(&raw)]);
            let vrchat = at(&platform);
            assert_eq!(vrchat.rating(&caller(), ID), expected, "{raw}");
            // It answers a new rating with the one that counts, whatever was asked for.
            let rated = vrchat.rate(&caller(), ID, Some(Rating::Like));
            assert_eq!(rated, expected.map_err(|_| Problem::Unsure), "{raw}");
            let asked = platform.asked().into_iter().map(|asked| asked.line);
            let line = |method| format!("{method} /worlds/{ID}/rating HTTP/1.1");
            assert!(asked.eq([line("GET"), line("PUT")]));
        }
    }

    #[test]
    fn every_list_has_its_own_question() {
        for (list, asked) in [
            (WorldList::Popular, "/worlds/active?n=12"),
            (
                WorldList::New,
                "/worlds?sort=publicationDate&order=descending&tag=system_approved&n=12",
            ),
            (
                WorldList::Updated,
                "/worlds?sort=updated&order=descending&tag=system_approved&n=12",
            ),
        ] {
            let platform = Pretend::answering([answer(&json!([harbor()]))]);
            let worlds = at(&platform).worlds(&caller(), list).expect("a list");
            assert_eq!(worlds.len(), 1);
            assert_eq!(platform.asked()[0].line, format!("GET {asked} HTTP/1.1"));
            assert!(asked.ends_with(&format!("n={WORLDS_LISTED}")));
        }
    }

    #[test]
    fn a_list_keeps_what_can_be_read() {
        let list = json!([
            harbor(), harbor(), { "id": OTHER, "name": "  " }, { "id": "bad", "name": "Bad" },
            4, { "id": OTHER, "name": "Bare", "capacity": 0, "occupants": -1, "tags": "x" },
        ]);
        let platform = Pretend::answering([answer(&list)]);
        let worlds = at(&platform).worlds(&caller(), WorldList::Popular);
        let harbor = World {
            platform: Platform::VrChat,
            id: ID.into(),
            name: "Harbor".into(),
            picture: Some("https://files.vrchat.cloud/a.png".into()),
            creator: Some("Maker".into()),
            about: Some("Calm.\nWet.".into()),
            tags: vec!["late night".into()],
            capacity: Some(32),
            people: Some(40),
            published: Some(SystemTime::UNIX_EPOCH + Duration::from_secs(10)),
            updated: None,
            rooms: Vec::new(),
            has_more_rooms: false,
        };
        let bare = World {
            id: OTHER.into(),
            name: "Bare".into(),
            picture: None,
            creator: None,
            about: None,
            tags: Vec::new(),
            capacity: None,
            people: None,
            published: None,
            ..harbor.clone()
        };
        assert_eq!(worlds, Ok(vec![harbor, bare]));
    }

    #[test]
    fn what_is_no_list_is_not_an_empty_one() {
        for body in ["{}", "null", "<html>"] {
            let platform = Pretend::answering([reply(200, body)]);
            let worlds = at(&platform).worlds(&caller(), WorldList::Popular);
            assert_eq!(worlds, Err(Problem::Unexpected));
        }
    }

    #[test]
    fn a_world_comes_with_its_public_rooms() {
        let mut raw = harbor();
        raw["instances"] = json!([["1~region(us)", 4, {}], ["2~friends(usr_x)", 4, {}]]);
        let platform = Pretend::answering([answer(&raw)]);
        let world = at(&platform).world(&caller(), ID).expect("a world");
        assert_eq!(world.people, Some(40));
        assert_eq!(world.rooms.len(), 1);
        assert_eq!(world.rooms[0].region.as_deref(), Some("us"));
        assert_eq!(world.rooms[0].people, Some(4));
        assert_eq!(platform.asked().len(), 1);
        assert!(!world.has_more_rooms);
        raw["instances"] = json!(vec![json!(["1", 4, {}]); rooms::MOST_ROOMS + 1]);
        let platform = Pretend::answering([answer(&raw)]);
        let world = at(&platform).world(&caller(), ID).expect("a world");
        assert!(world.has_more_rooms);
    }

    #[test]
    fn a_world_that_is_another_one_or_has_no_rooms_to_list_is_not_shown() {
        let no_rooms = harbor();
        let mut other = harbor();
        other["id"] = OTHER.into();
        other["instances"] = json!([]);
        for raw in [no_rooms, other, json!([])] {
            let platform = Pretend::answering([answer(&raw)]);
            let world = at(&platform).world(&caller(), ID);
            assert_eq!(world, Err(Problem::Unexpected));
        }
    }

    #[test]
    fn the_group_of_a_room_has_a_name_and_a_small_picture() {
        let group = "grp_00000000-0000-4000-8000-00000000000b";
        let file = "file_00000000-0000-4000-8000-00000000000a";
        let icon = format!("https://api.vrchat.cloud/api/1/file/{file}/1/file");
        let about = |id: &str| json!({ "id": id, "name": " Harbor ", "iconUrl": icon });
        let platform = Pretend::answering([answer(&about(group)), answer(&about("grp_other"))]);
        let vrchat = at(&platform);
        let id = vrchat.host_id(&format!("1~group({group})~groupAccessType(plus)"));
        assert_eq!(id.as_deref(), Some(group));
        let harbor = Mark {
            name: "Harbor".into(),
            picture: Some(format!("https://api.vrchat.cloud/api/1/image/{file}/1/256")),
        };
        assert_eq!(vrchat.host(&caller(), group), Ok(harbor));
        assert_eq!(vrchat.host(&caller(), group), Err(Problem::Unexpected));
        for nobody in ["", "../auth", "grp_x"] {
            assert_eq!(vrchat.host(&caller(), nobody), Err(Problem::Refused));
            assert_eq!(vrchat.host_id(&format!("1~group({nobody})")), None);
        }
        assert_eq!(vrchat.host_id("1~region(us)"), None);
        let asked = platform.asked();
        assert_eq!(asked.len(), 2);
        assert_eq!(asked[0].line, format!("GET /groups/{group} HTTP/1.1"));
    }

    #[test]
    fn a_room_a_friend_is_in_can_be_read_too() {
        let id = "5~private(usr_x)~region(eu)";
        let raw = json!({
            "worldId": ID, "instanceId": id, "n_users": 3, "capacity": 8, "categoryId": "icat_1",
        });
        let names = json!({ "categories": [{ "id": "icat_1", "name": "Hangout" }], "vibes": [] });
        let platform = Pretend::answering([answer(&raw), answer(&names)]);
        let room = at(&platform).room(&caller(), ID, id).expect("a room");
        assert_eq!(room.access, AccessTier::Invite.on(Platform::VrChat));
        assert_eq!((room.door, room.people), (Door::Shut, Some(3)));
        assert_eq!(room.vibes, ["Hangout"]);
        assert_eq!(
            platform.asked()[0].line,
            format!("GET /worlds/{ID}/5~private(usr_x)~region(eu) HTTP/1.1")
        );
    }

    #[test]
    fn a_room_loads_without_the_names_but_not_without_an_answer() {
        let raw = json!({ "worldId": ID, "instanceId": "1", "vibeIds": ["ivib_1"] });
        let platform = Pretend::answering([answer(&raw), reply(500, "")]);
        let room = at(&platform).room(&caller(), ID, "1").expect("a room");
        assert!(room.vibes.is_empty());
        for (reply, problem) in [
            (answer(&json!({ "worldId": ID })), Problem::Unexpected),
            (reply(404, "{}"), Problem::Refused),
            (reply(401, "{}"), Problem::Ended),
        ] {
            let platform = Pretend::answering([reply]);
            assert_eq!(at(&platform).room(&caller(), ID, "1"), Err(problem));
        }
    }

    #[test]
    fn a_search_finds_people_and_worlds() {
        let people = json!([
            { "id": USER, "displayName": "Nova", "status": "busy", "location": "wrld_a:1" },
            { "id": "usr_bad", "displayName": "Bad" },
        ]);
        let platform = Pretend::answering([answer(&people), answer(&json!([harbor()]))]);
        let found = at(&platform).search(&caller(), "  late   ミカ& ");
        let found = found.expect("something");
        assert_eq!((found.people.len(), found.worlds.len()), (1, 1));
        let mut nova = found.people[0].clone();
        assert_eq!(
            (nova.name.as_str(), nova.presence),
            ("Nova", Presence::Offline)
        );
        assert_eq!(nova.place_mut(), None);
        let asked = platform.asked();
        let words = "late%20%E3%83%9F%E3%82%AB%26";
        assert_eq!(
            asked[0].line,
            format!("GET /users?n=10&search={words} HTTP/1.1")
        );
        assert!(
            asked[1]
                .line
                .starts_with("GET /worlds?sort=relevance&tag=system_approved")
        );
        assert!(asked[1].line.contains(words));
    }

    #[test]
    fn half_a_search_is_none() {
        let platform = Pretend::answering([answer(&json!([])), reply(429, "")]);
        let found = at(&platform).search(&caller(), "nova");
        assert_eq!(found, Err(Problem::TooManyRequests));
        let platform = Pretend::answering([answer(&json!({})), answer(&json!([]))]);
        let found = at(&platform).search(&caller(), "nova");
        assert_eq!(found, Err(Problem::Unexpected));
        assert_eq!(platform.asked().len(), 1);
    }

    #[test]
    fn the_number_of_players_is_a_number() {
        for (body, expected) in [
            ("81234", Ok(81234)),
            ("-1", Err(Problem::Unexpected)),
            (r#""81234""#, Err(Problem::Unexpected)),
            ("{}", Err(Problem::Unexpected)),
        ] {
            let platform = Pretend::answering([reply(200, body)]);
            assert_eq!(at(&platform).players(&caller()), expected, "{body}");
        }
    }
}
