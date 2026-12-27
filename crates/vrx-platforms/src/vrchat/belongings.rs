use serde_json::Value;
use vrx_core::{Avatar, Group, Platform};

use super::{
    VrChat,
    fields::{LONG, NAME, SMALL, WIDE, count, few, id, is_id, line, lines, picture, time},
    own_path,
    wire::{
        API_HOST, API_PATH, AVATAR_ID_PREFIX, AVATARS, GROUP_ID_PREFIX, OWN_AVATARS, PICTURE_PATHS,
        USERS, release,
    },
};
use crate::{
    account::Problem,
    adapter::{Belongings, Few},
    caller::Caller,
    connection::{Question, encoded},
    download::safe,
    gate::Pace,
    limits::LARGEST_PICTURE,
};

const MOST_GROUPS: usize = 200;
const MOST_AVATARS: usize = 500;
/// How many avatars VRChat sends at once.
const PAGE: usize = 100;

impl Belongings for VrChat {
    fn groups(&self, by: &Caller) -> Result<Few<Group>, Problem> {
        let me = &by.session.account.id;
        let groups: Vec<Value> = self.read(by, own_path(by, USERS)? + "/groups")?;
        let read = |raw: &Value| group(raw, Some(me));
        Ok(few(&groups, MOST_GROUPS, read, |group| &group.id))
    }

    fn avatars(&self, by: &Caller) -> Result<Few<Avatar>, Problem> {
        let mut avatars: Vec<Value> = Vec::new();
        // Only a page with room left on it says that nothing comes after it.
        let mut is_end = false;
        for start in (0..MOST_AVATARS).step_by(PAGE) {
            let page: Vec<Value> = self.read(by, format!("{OWN_AVATARS}{start}"))?;
            is_end = page.len() < PAGE;
            avatars.extend(page);
            if is_end {
                break;
            }
        }
        let mut avatars = few(&avatars, MOST_AVATARS, avatar, |avatar| &avatar.id);
        avatars.is_all &= is_end;
        Ok(avatars)
    }

    fn worn(&self, by: &Caller) -> Result<Option<Avatar>, Problem> {
        let raw: Value = self.read(by, own_path(by, USERS)? + "/avatar")?;
        if raw.is_null() {
            return Ok(None);
        }
        // Not being able to read it does not mean that there is none.
        avatar(&raw).map(Some).ok_or(Problem::Unexpected)
    }

    /// The lists have everything already.
    fn has_more_about_avatars(&self) -> bool {
        false
    }

    fn avatar(&self, by: &Caller, avatar_id: &str) -> Result<Avatar, Problem> {
        let raw: Value = self.read(by, avatar_path(avatar_id)?)?;
        let avatar = avatar(&raw).filter(|avatar| avatar.id == avatar_id);
        avatar.ok_or(Problem::Unexpected)
    }

    fn wear(&self, by: &Caller, avatar_id: &str) -> Result<(), Problem> {
        let path = format!("{}/select", avatar_path(avatar_id)?);
        self.change(by, Question::put(path).paced(Pace::Wear))
    }

    /// Most pictures are behind the sign-in. VRChat then sends VRX on to where
    /// the picture is, and the key must not come along.
    fn picture(&self, by: &Caller, address: &str) -> Result<Vec<u8>, Problem> {
        let uri = safe(address).ok_or(Problem::Refused)?;
        if uri.host() != Some(API_HOST) {
            return self.downloads.get(by, address);
        }
        let path = uri.path_and_query().map(|path| path.as_str());
        let path = path.and_then(|path| path.strip_prefix(API_PATH));
        let is_picture = |path: &&str| PICTURE_PATHS.iter().any(|all| path.starts_with(all));
        let path = path.filter(is_picture);
        let question = Question::get(path.ok_or(Problem::Refused)?.to_owned());
        let answer = self.ask(by, question.paced(Pace::Picture))?;
        if let Some(next) = answer.leads_to() {
            // Back to where it came from would be a circle.
            let is_elsewhere = safe(next).is_some_and(|next| next.host() != Some(API_HOST));
            if !is_elsewhere {
                return Err(Problem::Refused);
            }
            return self.downloads.follow(by, next);
        }
        let worked = answer.status.is_success();
        let picture = answer.bytes();
        let fits = picture.len() as u64 <= LARGEST_PICTURE;
        (worked && fits)
            .then_some(picture)
            .ok_or(Problem::Unexpected)
    }
}

fn avatar_path(avatar_id: &str) -> Result<String, Problem> {
    let path = || format!("{AVATARS}/{}", encoded(avatar_id).as_str());
    let is_avatar = is_id(AVATAR_ID_PREFIX, avatar_id);
    is_avatar.then(path).ok_or(Problem::Refused)
}

fn avatar(raw: &Value) -> Option<Avatar> {
    // The small one looks blurry on a card.
    let big = picture(&raw["imageUrl"], WIDE);
    Some(Avatar {
        platform: Platform::VrChat,
        id: id(&raw["id"], AVATAR_ID_PREFIX)?,
        name: line(&raw["name"], NAME)?,
        picture: big.or_else(|| picture(&raw["thumbnailImageUrl"], SMALL)),
        about: lines(&raw["description"], LONG),
        public: match raw["releaseStatus"].as_str() {
            Some(release::PUBLIC) => Some(true),
            Some(release::PRIVATE) => Some(false),
            _ => None,
        },
        creator: line(&raw["authorName"], NAME),
        uploaded: time(&raw["created_at"]),
        updated: time(&raw["updated_at"]),
    })
}

/// A group somebody is in. Its `id` can be that of the membership. Whether it is owned
/// is only of interest for `me`.
pub fn group(raw: &Value, me: Option<&str>) -> Option<Group> {
    let code = line(&raw["shortCode"], NAME);
    let code = code.map(|code| match line(&raw["discriminator"], NAME) {
        Some(number) => format!("{code}.{number}"),
        None => code,
    });
    let group_id = id(&raw["groupId"], GROUP_ID_PREFIX);
    Some(Group {
        platform: Platform::VrChat,
        id: group_id.or_else(|| id(&raw["id"], GROUP_ID_PREFIX))?,
        name: line(&raw["name"], NAME)?,
        code,
        icon: picture(&raw["iconUrl"], SMALL),
        picture: picture(&raw["bannerUrl"], WIDE),
        about: lines(&raw["description"], LONG),
        members: count(&raw["memberCount"]),
        owned: me.is_some_and(|me| raw["ownerId"] == me),
    })
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, SystemTime};

    use serde_json::json;

    use super::{super::at, *};
    use crate::{
        limits::FAILURES_IN_A_ROW,
        pretend::{Pretend, Reply, caller, reply},
    };

    const AVATAR: &str = "avtr_00000000-0000-4000-8000-000000000004";
    const GROUP: &str = "grp_00000000-0000-4000-8000-000000000005";
    const FILE: &str = "file_00000000-0000-4000-8000-00000000000a";

    fn answer(body: &Value) -> Reply {
        reply(200, &body.to_string())
    }

    fn fox() -> Value {
        json!({
            "id": AVATAR, "name": "Fox", "description": "Red.", "releaseStatus": "private",
            "thumbnailImageUrl": "https://files.vrchat.cloud/fox.png", "authorName": "Mica",
            "created_at": "1970-01-01T00:00:10.000Z", "updated_at": "none",
        })
    }

    fn fox_read() -> Avatar {
        Avatar {
            platform: Platform::VrChat,
            id: AVATAR.into(),
            name: "Fox".into(),
            picture: Some("https://files.vrchat.cloud/fox.png".into()),
            about: Some("Red.".into()),
            public: Some(false),
            creator: Some("Mica".into()),
            uploaded: Some(SystemTime::UNIX_EPOCH + Duration::from_secs(10)),
            updated: None,
        }
    }

    #[test]
    fn groups_come_with_small_pictures_and_who_owns_them() {
        let file = format!("https://api.vrchat.cloud/api/1/file/{FILE}/1/file");
        let groups = json!([
            {
                "id": "gmem_1", "groupId": GROUP, "name": "Harbor", "shortCode": "HARB",
                "discriminator": "1234", "description": "Calm.", "iconUrl": file,
                "bannerUrl": file, "memberCount": 12, "ownerId": "me",
            },
            { "groupId": GROUP, "name": "Twice" },
            { "groupId": "grp_bad", "name": "Bad" },
            { "id": GROUP.replace('5', "6"), "name": "Bare", "ownerId": "you", "shortCode": "B" },
        ]);
        let platform = Pretend::answering([answer(&groups)]);
        let groups = at(&platform).groups(&caller()).expect("a list");
        let picture = |width| format!("https://api.vrchat.cloud/api/1/image/{FILE}/1/{width}");
        let harbor = Group {
            platform: Platform::VrChat,
            id: GROUP.into(),
            name: "Harbor".into(),
            code: Some("HARB.1234".into()),
            icon: Some(picture(256)),
            picture: Some(picture(1024)),
            about: Some("Calm.".into()),
            members: Some(12),
            owned: true,
        };
        // One could not be read.
        assert!(!groups.is_all);
        let groups = groups.first;
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0], harbor);
        assert_eq!(groups[1].code.as_deref(), Some("B"));
        assert!(!groups[1].owned);
        assert_eq!(platform.asked()[0].line, "GET /users/me/groups HTTP/1.1");
    }

    #[test]
    fn nobody_is_asked_about_without_a_real_id() {
        let platform = Pretend::answering([]);
        let vrchat = at(&platform);
        let mut by = caller();
        by.session.account.id = "../auth".into();
        assert_eq!(vrchat.groups(&by), Err(Problem::Refused));
        assert_eq!(vrchat.worn(&by), Err(Problem::Refused));
        for id in ["", "avtr_1", "avtr_../../auth", GROUP] {
            assert_eq!(vrchat.avatar(&by, id), Err(Problem::Refused));
            assert_eq!(vrchat.wear(&by, id), Err(Problem::Refused));
        }
        assert!(platform.asked().is_empty());
    }

    /// As many avatars as VRChat sends at once, all of them different.
    fn full_page(page: usize) -> Reply {
        let avatar = |number| {
            let id = format!("avtr_00000000-0000-4000-8000-{:012}", page * PAGE + number);
            json!({ "id": id, "name": "Fox" })
        };
        answer(&(0..PAGE).map(avatar).collect())
    }

    #[test]
    fn avatars_are_read_page_by_page_up_to_a_limit() {
        let platform = Pretend::answering([full_page(0), answer(&json!([fox(), 4, fox()]))]);
        let avatars = at(&platform).avatars(&caller()).expect("a list");
        // The fox is one of the first page.
        assert_eq!(avatars.first.len(), PAGE);
        // One could not be read.
        assert!(!avatars.is_all);
        let asked = platform.asked();
        assert_eq!(asked.len(), 2);
        assert!(asked[0].line.contains("n=100&offset=0 "));
        assert!(asked[1].line.contains("n=100&offset=100 "));

        let platform = Pretend::answering([full_page(0), answer(&json!([fox()]))]);
        assert!(at(&platform).avatars(&caller()).expect("a list").is_all);

        let platform = Pretend::answering((0..6).map(full_page));
        let avatars = at(&platform).avatars(&caller()).expect("a list");
        assert_eq!(avatars.first.len(), MOST_AVATARS);
        assert!(!avatars.is_all);
        assert_eq!(platform.asked().len(), 5);
    }

    #[test]
    fn a_page_that_fails_ends_the_list() {
        for (reply, problem) in [
            (reply(429, ""), Problem::TooManyRequests),
            (reply(401, "{}"), Problem::Ended),
            (reply(200, "{}"), Problem::Unexpected),
        ] {
            let platform = Pretend::answering([full_page(0), reply, full_page(1)]);
            assert_eq!(at(&platform).avatars(&caller()), Err(problem));
            assert_eq!(platform.asked().len(), 2);
        }
    }

    #[test]
    fn what_the_user_wears_can_be_nothing_but_not_nonsense() {
        for (body, expected) in [
            (fox(), Ok(Some(fox_read()))),
            (json!(null), Ok(None)),
            (json!({ "id": AVATAR }), Err(Problem::Unexpected)),
        ] {
            let platform = Pretend::answering([answer(&body)]);
            assert_eq!(at(&platform).worn(&caller()), expected);
            assert_eq!(platform.asked()[0].line, "GET /users/me/avatar HTTP/1.1");
        }
    }

    #[test]
    fn an_avatar_is_the_one_that_was_asked_for() {
        let platform = Pretend::answering([answer(&fox()), answer(&fox())]);
        let vrchat = at(&platform);
        assert_eq!(vrchat.avatar(&caller(), AVATAR), Ok(fox_read()));
        let other = AVATAR.replace('4', "5");
        assert_eq!(vrchat.avatar(&caller(), &other), Err(Problem::Unexpected));
        let line = format!("GET /avatars/{AVATAR} HTTP/1.1");
        assert_eq!(platform.asked()[0].line, line);
    }

    #[test]
    fn only_a_word_vrx_knows_says_who_can_wear_it() {
        for (status, expected) in [
            (json!("public"), Some(true)),
            (json!("private"), Some(false)),
            (json!("hidden"), None),
            (json!(null), None),
        ] {
            let mut raw = fox();
            raw["releaseStatus"] = status;
            assert_eq!(avatar(&raw).and_then(|avatar| avatar.public), expected);
        }
    }

    #[test]
    fn putting_an_avatar_on_is_sent_once() {
        for (status, expected) in [
            (200, Ok(())),
            (404, Err(Problem::Refused)),
            (500, Err(Problem::Unsure)),
        ] {
            let platform = Pretend::answering([reply(status, "{}"), reply(200, "{}")]);
            assert_eq!(at(&platform).wear(&caller(), AVATAR), expected);
            let asked = platform.asked();
            assert_eq!(asked.len(), 1);
            let line = format!("PUT /avatars/{AVATAR}/select HTTP/1.1");
            assert_eq!(asked[0].line, line);
            assert_eq!(asked[0].header("content-length"), Some("0"));
            assert_eq!(asked[0].header("transfer-encoding"), None);
        }
    }

    const PICTURE: &str = "https://api.vrchat.cloud/api/1/image/file_1/1/256";

    #[test]
    fn a_picture_behind_the_sign_in_is_asked_for_with_it() {
        let platform = Pretend::answering([reply(200, "picture")]);
        let picture = at(&platform).picture(&caller(), PICTURE);
        assert_eq!(picture, Ok(b"picture".to_vec()));
        let asked = platform.asked();
        assert_eq!(asked[0].line, "GET /image/file_1/1/256 HTTP/1.1");
        assert_eq!(asked[0].header("cookie"), Some("key"));
    }

    #[test]
    fn a_picture_is_followed_only_to_a_safe_place() {
        let elsewhere = Pretend::answering([reply(200, "picture")]);
        for next in [
            elsewhere.address.as_str(),
            "/image/other",
            "https://127.0.0.1/a.png",
            PICTURE,
        ] {
            let redirect = reply(302, "").with("Location", next);
            let platform = Pretend::answering([redirect, reply(200, "picture")]);
            let picture = at(&platform).picture(&caller(), PICTURE);
            assert_eq!(picture, Err(Problem::Refused), "{next}");
            assert_eq!(platform.asked().len(), 1);
        }
        assert!(elsewhere.asked().is_empty());
    }

    #[test]
    fn a_picture_that_leads_nowhere_or_is_too_big_is_none() {
        let huge = "a".repeat(LARGEST_PICTURE as usize + 1);
        for (reply, problem) in [
            (reply(302, ""), Problem::Unexpected),
            (reply(200, &huge), Problem::Unexpected),
            (reply(404, ""), Problem::Refused),
            (reply(401, ""), Problem::Ended),
        ] {
            let platform = Pretend::answering([reply]);
            let picture = at(&platform).picture(&caller(), PICTURE);
            assert_eq!(picture, Err(problem));
        }
    }

    /// VRChat's pictures can be in trouble while the rest of it works.
    #[test]
    fn pictures_that_fail_stop_nothing_else() {
        let lost = [reply(502, ""), Reply::silence(), reply(503, "")];
        let after = [reply(200, "null"), reply(200, "{}"), reply(429, "")];
        let platform = Pretend::answering(lost.into_iter().chain(after));
        let vrchat = at(&platform);
        for _ in 0..FAILURES_IN_A_ROW {
            assert!(vrchat.picture(&caller(), PICTURE).is_err());
        }
        assert_eq!(vrchat.worn(&caller()), Ok(None));
        assert_eq!(vrchat.wear(&caller(), AVATAR), Ok(()));
        // What VRChat asks for counts all the same.
        let too_many = Err(Problem::TooManyRequests);
        assert_eq!(vrchat.picture(&caller(), PICTURE), too_many);
        assert_eq!(vrchat.worn(&caller()), Err(Problem::TooManyRequests));
        assert_eq!(platform.asked().len(), 6);
    }

    #[test]
    fn the_key_goes_nowhere_but_to_vrchat() {
        let platform = Pretend::answering([]);
        let vrchat = at(&platform);
        for address in [
            "https://example.com/a.png",
            "https://api.vrchat.cloud.example.com/api/1/image/a",
            "https://api.vrchat.cloud@example.com/api/1/image/a",
            "http://api.vrchat.cloud/api/1/image/a",
            "https://api.vrchat.cloud:8443/api/1/image/a",
            "https://api.vrchat.cloud/other/image/a",
            "https://api.vrchat.cloud/api/12/image/a",
            "",
        ] {
            let picture = vrchat.picture(&caller(), address);
            assert_eq!(picture, Err(Problem::Refused), "{address}");
        }
        assert!(platform.asked().is_empty());
    }
}
