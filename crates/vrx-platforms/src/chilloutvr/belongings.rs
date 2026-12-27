use std::collections::HashSet;

use serde_json::Value;
use vrx_core::{Avatar, Group, Platform};

use super::{
    ChilloutVr,
    ask::{change, read},
    fields::{about, count, each, guid, id, list, name, picture, time},
    wire::{AVATARS, GROUPS, NO_BANNER, OWN_AVATARS, WEAR},
};
use crate::{
    account::Problem,
    adapter::{Belongings, Few},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
};

/// Most groups and avatars VRX shows.
const MAX_GROUPS: usize = 200;
const MAX_AVATARS: usize = 500;

impl Belongings for ChilloutVr {
    fn groups(&self, by: &Caller) -> Result<Few<Group>, Problem> {
        let raw = read(&self.connection, by, Question::get(GROUPS))?;
        groups(&raw, MAX_GROUPS)
    }

    fn avatars(&self, by: &Caller) -> Result<Few<Avatar>, Problem> {
        let raw = read(&self.connection, by, Question::get(AVATARS))?;
        own_avatars(&raw, &by.session.account.id)
    }

    fn worn(&self, by: &Caller) -> Result<Option<Avatar>, Problem> {
        let user = self.user(by, &by.session.account.id)?;
        let worn = &user["avatar"];
        if worn.is_null() {
            return Ok(None);
        }
        // One that cannot be read is not the same as none.
        avatar(worn).map(Some).ok_or(Problem::Unexpected)
    }

    fn has_more_about_avatars(&self) -> bool {
        true
    }

    fn avatar(&self, by: &Caller, avatar_id: &str) -> Result<Avatar, Problem> {
        let path = avatar_path(avatar_id)?;
        let raw = read(&self.connection, by, Question::get(path))?;
        avatar(&raw)
            .filter(|avatar| Some(&avatar.id) == guid(avatar_id).as_ref())
            .ok_or(Problem::Unexpected)
    }

    fn wear(&self, by: &Caller, avatar_id: &str) -> Result<(), Problem> {
        let path = avatar_path(avatar_id)? + WEAR;
        let question = Question::get(path).paced(Pace::Wear);
        change(&self.connection, by, question)
    }

    fn picture(&self, by: &Caller, address: &str) -> Result<Vec<u8>, Problem> {
        self.pictures.get(by, address)
    }
}

fn avatar_path(avatar_id: &str) -> Result<String, Problem> {
    let id = guid(avatar_id).ok_or(Problem::Refused)?;
    Ok(format!("{AVATARS}/{}", encoded(&id).as_str()))
}

/// The groups in one of these answers: the user's own, or somebody else's.
pub fn groups(raw: &Value, most: usize) -> Result<Few<Group>, Problem> {
    let (owned, member) = (raw["owned"].as_array(), raw["member"].as_array());
    if owned.is_none() && member.is_none() {
        return Err(Problem::Unexpected);
    }
    let owned = owned.into_iter().flatten().map(|record| (record, true));
    let member = member.into_iter().flatten().map(|record| (record, false));
    let read = |(record, owned)| group(record, owned);
    let (mut groups, all_good) = each(owned.chain(member), read)?;
    // A group of the user's own can be in both lists.
    let mut seen = HashSet::new();
    groups.retain(|group| seen.insert(group.id.clone()));
    let is_all = all_good && groups.len() <= most;
    groups.truncate(most);
    Ok(Few {
        first: groups,
        is_all,
    })
}

fn group(raw: &Value, owned: bool) -> Option<Group> {
    let banner = picture(raw, &["banner"]);
    Some(Group {
        platform: Platform::ChilloutVr,
        id: id(&raw["id"])?,
        name: name(&raw["name"])?,
        code: name(&raw["tag"]),
        icon: picture(raw, &["image", "imageUrl"]),
        picture: banner.filter(|address| !address.contains(NO_BANNER)),
        about: about(&raw["description"]),
        members: count(&raw["memberCount"]),
        owned,
    })
}

/// The list also has avatars others shared with the user, and favorites.
fn own_avatars(raw: &Value, user_id: &str) -> Result<Few<Avatar>, Problem> {
    let is_own = |avatar: &&Value| match avatar["authorGuid"].as_str() {
        Some(author) => author.trim().eq_ignore_ascii_case(user_id),
        None => {
            let categories = avatar["categories"].as_array();
            categories.is_some_and(|all| all.iter().any(|it| it == OWN_AVATARS))
        }
    };
    let (mut avatars, all_good) = each(list(raw)?.iter().filter(is_own), avatar)?;
    let is_all = all_good && avatars.len() <= MAX_AVATARS;
    avatars.truncate(MAX_AVATARS);
    Ok(Few {
        first: avatars,
        is_all,
    })
}

fn avatar(raw: &Value) -> Option<Avatar> {
    Some(Avatar {
        platform: Platform::ChilloutVr,
        id: id(&raw["id"])?,
        name: name(&raw["name"])?,
        picture: picture(raw, &["imageUrl"]),
        about: about(&raw["description"]),
        public: raw["isPublished"].as_bool(),
        creator: name(&raw["author"]["name"]),
        uploaded: time(&raw["uploadedAt"]),
        updated: time(&raw["updatedAt"]),
    })
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, SystemTime};

    use serde_json::json;

    use super::*;
    use crate::{
        chilloutvr::samples::{CAFE, HARBOR, ME, ROBIN, answer, mica},
        pretend::{Pretend, reply},
    };

    const BOAT: &str = HARBOR;
    const PICTURE: &str = "https://files.abidata.io/a.png";

    fn answering(data: &Value) -> (Pretend, ChilloutVr) {
        let platform = Pretend::answering([answer(data)]);
        let adapter = ChilloutVr::for_test(&platform.address);
        (platform, adapter)
    }

    fn boat(public: Option<bool>) -> Avatar {
        Avatar {
            platform: Platform::ChilloutVr,
            id: BOAT.into(),
            name: "Boat".into(),
            picture: Some(PICTURE.into()),
            about: Some("It floats.".into()),
            public,
            creator: None,
            uploaded: None,
            updated: None,
        }
    }

    fn raw_boat() -> Value {
        json!({
            "id": BOAT.to_uppercase(),
            "name": "Boat",
            "description": "It floats.",
            "imageUrl": PICTURE,
        })
    }

    #[test]
    fn groups_say_whose_they_are() {
        let sailors = json!({
            "id": HARBOR,
            "tag": "SAIL",
            "name": "Sailors",
            "description": "We sail.",
            "memberCount": 3,
            "image": PICTURE,
            "banner": "https://files.abidata.io/banner.png",
        });
        let bakers = json!({
            "id": CAFE,
            "name": "Bakers",
            "banner": format!("https://files.abidata.io{NO_BANNER}"),
        });
        let (platform, adapter) = answering(&json!({
            "owned": [sailors],
            "member": [bakers, { "id": HARBOR, "name": "Sailors" }, 7],
        }));
        let sailors = Group {
            platform: Platform::ChilloutVr,
            id: HARBOR.into(),
            name: "Sailors".into(),
            code: Some("SAIL".into()),
            icon: Some(PICTURE.into()),
            picture: Some("https://files.abidata.io/banner.png".into()),
            about: Some("We sail.".into()),
            members: Some(3),
            owned: true,
        };
        let bakers = Group {
            platform: Platform::ChilloutVr,
            id: CAFE.into(),
            name: "Bakers".into(),
            code: None,
            icon: None,
            picture: None,
            about: None,
            members: None,
            owned: false,
        };
        let groups = adapter.groups(&mica()).expect("groups");
        assert_eq!(groups.first, [sailors, bakers]);
        // One could not be read.
        assert!(!groups.is_all);
        assert_eq!(platform.asked()[0].line, "GET /groups HTTP/1.1");
    }

    #[test]
    fn being_in_no_group_is_not_the_same_as_no_answer() {
        let nothing = Few {
            first: vec![],
            is_all: true,
        };
        let groups = |raw: &Value| groups(raw, MAX_GROUPS);
        assert_eq!(
            groups(&json!({ "owned": [], "member": [] })),
            Ok(nothing.clone())
        );
        assert_eq!(groups(&json!({ "member": [] })), Ok(nothing));
        for nonsense in [json!([]), json!({}), json!({ "owned": [{ "id": "x" }] })] {
            assert_eq!(groups(&nonsense), Err(Problem::Unexpected), "{nonsense}");
        }
    }

    #[test]
    fn only_avatars_the_user_uploaded_are_theirs() {
        let mut own = raw_boat();
        own["authorGuid"] = json!(ME.to_uppercase());
        let (platform, adapter) = answering(&json!([
            { "id": ROBIN, "name": "Shared", "authorGuid": ROBIN, "categories": ["avtrmine"] },
            own,
            { "id": CAFE, "name": "Kite", "categories": ["avtrmine"] },
            { "id": ROBIN, "name": "Favorite", "categories": ["avtrfavourites"] },
            { "id": "bad", "name": "Bad", "authorGuid": ME },
            7,
        ]));
        let avatars = adapter.avatars(&mica()).expect("avatars");
        // One of the user's own could not be read.
        assert!(!avatars.is_all);
        let avatars = avatars.first;
        assert_eq!(avatars.len(), 2);
        assert_eq!(avatars[0], boat(None));
        assert_eq!(avatars[1].name, "Kite");
        assert_eq!(platform.asked()[0].line, "GET /avatars HTTP/1.1");
    }

    #[test]
    fn a_list_of_avatars_that_makes_no_sense_is_no_answer() {
        let nothing = Few {
            first: vec![],
            is_all: true,
        };
        assert_eq!(own_avatars(&json!([]), ME), Ok(nothing));
        for nonsense in [json!({}), json!([{ "id": "bad", "authorGuid": ME }])] {
            let avatars = own_avatars(&nonsense, ME);
            assert_eq!(avatars, Err(Problem::Unexpected), "{nonsense}");
        }
        for (more, is_all) in [(0, true), (1, false)] {
            let one = json!({ "id": BOAT, "name": "Boat", "authorGuid": ME });
            let many = vec![one; MAX_AVATARS + more];
            let avatars = own_avatars(&many.into(), ME).expect("avatars");
            assert_eq!((avatars.first.len(), avatars.is_all), (MAX_AVATARS, is_all));
        }
    }

    #[test]
    fn the_worn_avatar_is_with_the_user() {
        let (platform, adapter) = answering(&json!({ "id": ME, "avatar": raw_boat() }));
        assert_eq!(adapter.worn(&mica()), Ok(Some(boat(None))));
        let line = format!("GET /users/{ME} HTTP/1.1");
        assert_eq!(platform.asked()[0].line, line);
        for (user, expected) in [
            (json!({ "id": ME }), Ok(None)),
            (json!({ "id": ME, "avatar": null }), Ok(None)),
            (
                json!({ "id": ME, "avatar": { "id": "x" } }),
                Err(Problem::Unexpected),
            ),
            (json!({ "id": ROBIN }), Err(Problem::Unexpected)),
        ] {
            let (_platform, adapter) = answering(&user);
            assert_eq!(adapter.worn(&mica()), expected, "{user}");
        }
    }

    #[test]
    fn its_own_page_says_whether_an_avatar_is_public() {
        for public in [Some(true), Some(false), None] {
            let mut raw = raw_boat();
            raw["isPublished"] = json!(public);
            let (platform, adapter) = answering(&raw);
            assert_eq!(adapter.avatar(&mica(), BOAT), Ok(boat(public)));
            let line = format!("GET /avatars/{BOAT} HTTP/1.1");
            assert_eq!(platform.asked()[0].line, line);
        }
        let mut raw = raw_boat();
        raw["author"] = json!({ "id": ROBIN, "name": " Robin " });
        raw["uploadedAt"] = json!("1970-01-01T00:00:10");
        raw["updatedAt"] = json!("1970-01-01T01:00:20.5+01:00");
        let (_platform, adapter) = answering(&raw);
        let at = |seconds| Some(SystemTime::UNIX_EPOCH + Duration::from_secs_f64(seconds));
        let full = Avatar {
            creator: Some("Robin".into()),
            uploaded: at(10.0),
            updated: at(20.5),
            ..boat(None)
        };
        assert_eq!(adapter.avatar(&mica(), BOAT), Ok(full));
        let (_platform, adapter) = answering(&raw_boat());
        let other = adapter.avatar(&mica(), CAFE);
        assert_eq!(other, Err(Problem::Unexpected));
    }

    #[test]
    fn wearing_an_avatar_is_asked_once() {
        for (status, expected) in [
            (200, Ok(())),
            (302, Err(Problem::Unsure)),
            (401, Err(Problem::Ended)),
            (403, Err(Problem::Refused)),
            (500, Err(Problem::Unsure)),
        ] {
            let platform = Pretend::answering([reply(status, ""), reply(200, "")]);
            let adapter = ChilloutVr::for_test(&platform.address);
            assert_eq!(adapter.wear(&mica(), BOAT), expected, "{status}");
            let asked = platform.asked();
            assert_eq!(asked.len(), 1);
            let line = format!("GET /avatars/{BOAT}/switchAvatar HTTP/1.1");
            assert_eq!(asked[0].line, line);
            assert_eq!(asked[0].header("accesskey"), Some("key"));
        }
    }

    #[test]
    fn an_avatar_that_cannot_exist_is_never_asked_about() {
        let adapter = ChilloutVr::for_test("http://127.0.0.1:1");
        for bad in ["", "boat", "../users"] {
            assert_eq!(adapter.avatar(&mica(), bad), Err(Problem::Refused));
            assert_eq!(adapter.wear(&mica(), bad), Err(Problem::Refused));
        }
    }

    #[test]
    fn pictures_come_from_chilloutvr_only() {
        let adapter = ChilloutVr::for_test("http://127.0.0.1:1");
        for elsewhere in [
            "https://example.com/a.png",
            "http://files.chilloutvr.net/a.png",
        ] {
            let picture = adapter.picture(&mica(), elsewhere);
            assert_eq!(picture, Err(Problem::Refused), "{elsewhere}");
        }
    }
}
