use std::collections::BTreeMap;

use serde_json::Value;
use vrx_core::{FavoriteKind, Friend, InboxItem, Platform, Presence, Profile, Request};

use super::{
    ChilloutVr,
    ask::read,
    favorites::categories,
    fields::{about, each, guid, id, list, mark, name, picture},
    notes::note,
    wire::{FRIENDS, NO_BADGE, USERS, request_type},
};
use crate::{
    account::Problem,
    adapter::{Friends, News, Roster},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
    limits::MAX_FRIENDS,
};

impl ChilloutVr {
    /// All ChilloutVR says about someone, who can be the user.
    pub(super) fn user(&self, by: &Caller, user_id: &str) -> Result<Value, Problem> {
        let user_id = guid(user_id).ok_or(Problem::Refused)?;
        let path = format!("{USERS}/{}", encoded(&user_id).as_str());
        let user = read(&self.connection, by, Question::get(path))?;
        if id(&user["id"]) != Some(user_id) {
            return Err(Problem::Unexpected);
        }
        Ok(user)
    }
}

impl Friends for ChilloutVr {
    fn friends(&self, by: &Caller) -> Result<Roster, Problem> {
        roster(&read(&self.connection, by, Question::get(FRIENDS))?)
    }

    fn listen(&self, by: &Caller, hear: &mut dyn FnMut(News)) -> Problem {
        self.stay_on_the_line(by, hear)
    }

    fn repeats_inbox(&self) -> bool {
        true
    }

    fn profile(&self, by: &Caller, person_id: &str) -> Result<Profile, Problem> {
        let user = self.user(by, person_id)?;
        let badge = mark(&user["featuredBadge"]);
        Ok(Profile {
            about: about(&user["profileBio"]),
            pronouns: name(&user["profilePronouns"]),
            rank: name(&user["rank"]),
            badges: badge.filter(|it| it.name != NO_BADGE).into_iter().collect(),
            is_blocked: user["isBlocked"].as_bool(),
            note: note(&user),
        })
    }

    /// ChilloutVR takes these over the live connection and never replies. An
    /// accepted friend shows up as [`News::OtherFriends`].
    fn answer(&self, by: &Caller, request: &InboxItem, accept: bool) -> Result<(), Problem> {
        match &request.what {
            Request::Friend => {}
            Request::Invite(_) | Request::AsksForInvite => return Err(Problem::Refused),
        }
        let answer = if accept {
            request_type::ACCEPT_FRIEND
        } else {
            request_type::DECLINE_FRIEND
        };
        self.say_about(by, &request.from_id, answer, Pace::Answer)
    }
}

fn roster(raw: &Value) -> Result<Roster, Problem> {
    let records = list(raw)?;
    let (friends, all_good) = each(records.iter().take(MAX_FRIENDS), someone)?;
    // Someone who is in it twice is one friend, as the later record says.
    let friends = friends.into_iter().map(|it| (it.id.clone(), it));
    let friends: BTreeMap<String, Friend> = friends.collect();
    Ok(Roster {
        friends: friends.into_values().collect(),
        complete: all_good && records.len() <= MAX_FRIENDS,
        only_named: Vec::new(),
        has_presence: false,
        mine: None,
    })
}

/// Somebody, from a list that does not say who is online.
pub(super) fn someone(raw: &Value) -> Option<Friend> {
    let (id, name) = (id(&raw["id"])?, name(&raw["name"])?);
    let mut someone = Friend::new(Platform::ChilloutVr, id, name, Presence::Offline);
    someone.picture = picture(raw, &["imageUrl", "image"]);
    someone.favorite_groups = categories(raw, FavoriteKind::Friend);
    Some(someone)
}

#[cfg(test)]
mod tests {
    use std::time::SystemTime;

    use serde_json::json;
    use vrx_core::Mark;

    use super::*;
    use crate::{
        chilloutvr::samples::{ME, ROBIN, SAM, answer, mica},
        pretend::{Pretend, reply},
    };

    const PICTURE: &str = "https://files.chilloutvr.net/robin.png";

    fn friends(data: &Value) -> Result<Roster, Problem> {
        let platform = Pretend::answering([answer(data)]);
        ChilloutVr::for_test(&platform.address).friends(&mica())
    }

    fn profile(data: &Value) -> Result<Profile, Problem> {
        let platform = Pretend::answering([answer(data)]);
        ChilloutVr::for_test(&platform.address).profile(&mica(), ROBIN)
    }

    #[test]
    fn everyone_is_offline_until_the_live_connection_says_so() {
        let platform = Pretend::answering([answer(&json!([
            { "id": format!(" {} ", ROBIN.to_uppercase()), "name": "Robin", "imageUrl": PICTURE },
            { "id": SAM, "name": "Sam", "imageUrl": 7, "categories": ["frndonline"] },
        ]))]);
        let roster = ChilloutVr::for_test(&platform.address).friends(&mica());
        let someone = |id: &str, name: &str| {
            Friend::new(
                Platform::ChilloutVr,
                id.into(),
                name.into(),
                Presence::Offline,
            )
        };
        let mut robin = someone(ROBIN, "Robin");
        robin.picture = Some(PICTURE.into());
        // ChilloutVR said it of Sam: that is no group of the user's own.
        let mut sam = someone(SAM, "Sam");
        sam.favorite_groups = Some(Vec::new());
        let expected = Roster {
            friends: vec![robin, sam],
            complete: true,
            only_named: Vec::new(),
            has_presence: false,
            mine: None,
        };
        assert_eq!(roster, Ok(expected));
        let asked = platform.asked();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].line, "GET /friends HTTP/1.1");
        assert_eq!(asked[0].header("username"), Some("Mica"));
        assert_eq!(asked[0].header("accesskey"), Some("key"));
        assert_eq!(asked[0].header("platform"), Some("pc_standalone"));
    }

    #[test]
    fn a_bad_record_is_left_out_and_said() {
        let good = json!({ "id": ROBIN, "name": "Robin" });
        for bad in [
            json!(null),
            json!({ "id": SAM }),
            json!({ "id": "sam", "name": "Sam" }),
            json!({ "id": SAM, "name": " " }),
        ] {
            let roster = friends(&json!([bad, good])).expect("a roster");
            assert_eq!(roster.friends.len(), 1, "{bad}");
            assert!(!roster.complete);
            assert_eq!(friends(&json!([bad])), Err(Problem::Unexpected), "{bad}");
        }
    }

    #[test]
    fn having_no_friends_is_an_answer() {
        let roster = friends(&json!([])).expect("a roster");
        assert!(roster.friends.is_empty() && roster.complete);
        for nonsense in [json!(null), json!({ "friends": [] })] {
            assert_eq!(friends(&nonsense), Err(Problem::Unexpected));
        }
    }

    #[test]
    fn the_later_record_of_a_friend_counts() {
        let twice = json!([
            { "id": ROBIN, "name": "Rob" },
            { "id": ROBIN.to_uppercase(), "name": "Robin" },
        ]);
        let roster = friends(&twice).expect("a roster");
        assert_eq!(roster.friends.len(), 1);
        assert_eq!(roster.friends[0].name, "Robin");
        assert!(roster.complete);
    }

    #[test]
    fn a_list_of_friends_ends_somewhere() {
        let friend = |index| {
            let id = format!("abcdef00-0000-4000-8000-{index:012}");
            json!({ "id": id, "name": "Robin" })
        };
        let many: Vec<Value> = (0..=MAX_FRIENDS).map(friend).collect();
        let roster = friends(&many.into()).expect("a roster");
        assert_eq!(roster.friends.len(), MAX_FRIENDS);
        assert!(!roster.complete);
    }

    #[test]
    fn a_no_is_passed_on() {
        for (status, problem) in [
            (401, Problem::Ended),
            (403, Problem::Refused),
            (404, Problem::Refused),
            (429, Problem::TooManyRequests),
            (500, Problem::ServiceDown),
        ] {
            let platform = Pretend::answering([reply(status, "")]);
            let adapter = ChilloutVr::for_test(&platform.address);
            assert_eq!(adapter.friends(&mica()), Err(problem), "{status}");
        }
    }

    #[test]
    fn a_profile_has_what_somebody_wrote() {
        let platform = Pretend::answering([answer(&json!({
            "id": ROBIN.to_uppercase(),
            "name": "Robin",
            "profileBio": "Hi!\nI build boats.",
            "profilePronouns": "they/them",
            "rank": " Community  Guide ",
            "featuredBadge": { "name": "Alpha", "image": PICTURE },
            "isBlocked": false,
            "note": "Ask about the boat.",
        }))]);
        let adapter = ChilloutVr::for_test(&platform.address);
        let expected = Profile {
            about: Some("Hi!\nI build boats.".into()),
            pronouns: Some("they/them".into()),
            rank: Some("Community Guide".into()),
            badges: vec![Mark {
                name: "Alpha".into(),
                picture: Some(PICTURE.into()),
            }],
            is_blocked: Some(false),
            note: Some("Ask about the boat.".into()),
        };
        assert_eq!(adapter.profile(&mica(), ROBIN), Ok(expected));
        let line = format!("GET /users/{ROBIN} HTTP/1.1");
        assert_eq!(platform.asked()[0].line, line);
    }

    #[test]
    fn a_profile_can_be_empty_but_not_somebody_elses() {
        let nothing = json!({
            "id": ROBIN,
            "profileBio": "",
            "profilePronouns": 7,
            "rank": " ",
            "featuredBadge": { "name": "No badge featured" },
            "isBlocked": "no",
        });
        assert_eq!(profile(&nothing), Ok(Profile::default()));
        for nonsense in [json!({ "id": SAM }), json!({}), json!([])] {
            assert_eq!(profile(&nonsense), Err(Problem::Unexpected));
        }
    }

    #[test]
    fn an_id_that_cannot_be_right_is_never_asked_about() {
        let platform = Pretend::answering([]);
        let adapter = ChilloutVr::for_test(&platform.address);
        for bad in ["", "robin", "../friends"] {
            assert_eq!(adapter.profile(&mica(), bad), Err(Problem::Refused));
        }
    }

    #[test]
    fn only_a_friend_request_of_somebody_else_can_be_answered() {
        let request = |from_id: &str, what| InboxItem {
            platform: Platform::ChilloutVr,
            id: from_id.into(),
            from: "Robin".into(),
            from_id: from_id.into(),
            what,
            at: SystemTime::UNIX_EPOCH,
        };
        let adapter = ChilloutVr::for_test("http://127.0.0.1:1");
        for wrong in [
            request(ROBIN, Request::Invite(None)),
            request(ROBIN, Request::AsksForInvite),
            request("robin", Request::Friend),
            request(ME, Request::Friend),
        ] {
            let answered = adapter.answer(&mica(), &wrong, true);
            assert_eq!(answered, Err(Problem::Refused));
        }
    }
}
