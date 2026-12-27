use std::collections::BTreeSet;

use serde_json::{Value, json};
use vrx_core::{Group, World};

use super::{
    VrChat,
    account::is_user_id,
    belongings::group,
    fields::few,
    wire::{BLOCK, FRIEND_REQUEST, FRIENDS, MODERATIONS, UNMODERATE, USER, USERS, WORLDS_OF},
    worlds::world,
};
use crate::{
    account::Problem,
    adapter::{Few, People},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
    limits::OF_A_PERSON,
};

/// How much of the list of moderations VRX reads.
const MOST_MODERATIONS: usize = 20_000;

impl People for VrChat {
    fn befriend(&self, by: &Caller, person_id: &str) -> Result<(), Problem> {
        let id = somebody_else(by, person_id)?;
        let path = format!("{USER}/{}{FRIEND_REQUEST}", encoded(id).as_str());
        self.change(by, Question::post(path).paced(Pace::Answer))
    }

    fn unfriend(&self, by: &Caller, person_id: &str) -> Result<(), Problem> {
        let id = somebody_else(by, person_id)?;
        let path = format!("{FRIENDS}/{}", encoded(id).as_str());
        self.change(by, Question::delete(path).paced(Pace::Part))
    }

    fn block(&self, by: &Caller, person_id: &str, block: bool) -> Result<(), Problem> {
        let id = somebody_else(by, person_id)?;
        let question = if block {
            Question::post(MODERATIONS)
        } else {
            Question::put(UNMODERATE)
        };
        let question = question.body(&json!({ "moderated": id, "type": BLOCK }))?;
        self.change(by, question.paced(Pace::Part))
    }

    /// The whole list, as VRCX asks for it.
    fn blocked(&self, by: &Caller) -> Result<Few<String>, Problem> {
        let all: Vec<Value> = self.read(by, MODERATIONS.to_owned())?;
        let blocks = all.iter().take(MOST_MODERATIONS);
        let blocks = blocks.filter(|raw| raw["type"] == BLOCK);
        let ids = blocks.filter_map(|raw| raw["targetUserId"].as_str());
        let ids: BTreeSet<&str> = ids.collect();
        Ok(Few {
            first: ids.into_iter().map(str::to_owned).collect(),
            is_all: all.len() <= MOST_MODERATIONS,
        })
    }

    fn worlds_of(&self, by: &Caller, person_id: &str) -> Result<Few<World>, Problem> {
        let id = encoded(user(person_id)?);
        let path = format!("{WORLDS_OF}{}", id.as_str());
        let list: Vec<Value> = self.look(by, path, Pace::Look)?;
        let few = few(&list, OF_A_PERSON, world, |world| &world.id);
        Ok(Few {
            // VRChat was asked for no more, so there can be others.
            is_all: few.is_all && list.len() < OF_A_PERSON,
            ..few
        })
    }

    fn groups_of(&self, by: &Caller, person_id: &str) -> Result<Few<Group>, Problem> {
        let id = encoded(user(person_id)?);
        let list: Vec<Value> = self.read(by, format!("{USERS}/{}/groups", id.as_str()))?;
        Ok(few(&list, OF_A_PERSON, |raw| group(raw, None), |it| &it.id))
    }
}

fn user(id: &str) -> Result<&str, Problem> {
    is_user_id(id).then_some(id).ok_or(Problem::Refused)
}

/// Nobody can block or befriend themselves.
pub fn somebody_else<'a>(by: &Caller, id: &'a str) -> Result<&'a str, Problem> {
    user(id).and_then(|id| {
        let is_other = id != by.session.account.id;
        is_other.then_some(id).ok_or(Problem::Refused)
    })
}

#[cfg(test)]
mod tests {
    use super::{super::at, *};
    use crate::pretend::{Pretend, caller, reply};

    const NOVA: &str = "usr_00000000-0000-4000-8000-000000000002";
    const SAM: &str = "usr_00000000-0000-4000-8000-000000000003";

    type Change = fn(&VrChat, &Caller, &str) -> Result<(), Problem>;

    /// Everything that changes something about somebody, and what it sends.
    fn changes() -> [(Change, String, Value); 4] {
        let block = json!({ "moderated": NOVA, "type": "block" });
        [
            (
                |vrchat, by, id| vrchat.befriend(by, id),
                format!("POST /user/{NOVA}/friendRequest HTTP/1.1"),
                Value::Null,
            ),
            (
                |vrchat, by, id| vrchat.unfriend(by, id),
                format!("DELETE /auth/user/friends/{NOVA} HTTP/1.1"),
                Value::Null,
            ),
            (
                |vrchat, by, id| vrchat.block(by, id, true),
                "POST /auth/user/playermoderations HTTP/1.1".into(),
                block.clone(),
            ),
            (
                |vrchat, by, id| vrchat.block(by, id, false),
                "PUT /auth/user/unplayermoderate HTTP/1.1".into(),
                block,
            ),
        ]
    }

    #[test]
    fn a_change_about_somebody_is_sent_once() {
        for (change, line, body) in changes() {
            for (status, expected) in [
                (200, Ok(())),
                (302, Err(Problem::Unsure)),
                (401, Err(Problem::Ended)),
                (404, Err(Problem::Refused)),
                (429, Err(Problem::TooManyRequests)),
                (500, Err(Problem::Unsure)),
            ] {
                let platform = Pretend::answering([reply(status, "{}"), reply(200, "{}")]);
                assert_eq!(change(&at(&platform), &caller(), NOVA), expected);
                let asked = platform.asked();
                assert_eq!(asked.len(), 1, "{line} {status}");
                assert_eq!((&asked[0].line, &asked[0].body), (&line, &body));
                assert_eq!(asked[0].header("cookie"), Some("key"));
                if body.is_null() {
                    assert_eq!(asked[0].header("content-length"), Some("0"));
                }
            }
        }
    }

    #[test]
    fn nobody_unknown_and_not_the_user_themselves_is_asked_about() {
        let platform = Pretend::answering([]);
        let vrchat = at(&platform);
        let mut by = caller();
        by.session.account.id = NOVA.into();
        for (change, ..) in changes() {
            for id in ["", "usr_1/../x", "../auth", NOVA] {
                assert_eq!(change(&vrchat, &by, id), Err(Problem::Refused), "{id}");
            }
        }
        for id in ["", "../auth", "usr_1?a=b"] {
            assert_eq!(vrchat.worlds_of(&by, id), Err(Problem::Refused));
            assert_eq!(vrchat.groups_of(&by, id), Err(Problem::Refused));
        }
        assert!(platform.asked().is_empty());
    }

    #[test]
    fn only_blocks_count_as_blocks() {
        let list = json!([
            { "type": "block", "targetUserId": SAM },
            { "type": "mute", "targetUserId": NOVA },
            { "type": "block", "targetUserId": SAM },
            { "type": "block", "targetUserId": 7 },
            { "targetUserId": NOVA },
            4,
        ]);
        let platform = Pretend::answering([reply(200, &list.to_string()), reply(200, "{}")]);
        let vrchat = at(&platform);
        let expected = Few {
            first: vec![SAM.to_owned()],
            is_all: true,
        };
        assert_eq!(vrchat.blocked(&caller()), Ok(expected));
        assert_eq!(vrchat.blocked(&caller()), Err(Problem::Unexpected));
        let line = "GET /auth/user/playermoderations HTTP/1.1";
        assert_eq!(platform.asked()[0].line, line);

        let long = vec![json!({ "type": "mute" }); MOST_MODERATIONS + 1];
        let platform = Pretend::answering([reply(200, &Value::from(long).to_string())]);
        assert!(!at(&platform).blocked(&caller()).expect("a list").is_all);
    }

    #[test]
    fn a_persons_worlds_are_the_first_few() {
        let harbor = |number: usize| {
            let id = format!("wrld_00000000-0000-4000-8000-{number:012}");
            json!({ "id": id, "name": "Harbor" })
        };
        for (count, is_all) in [(0, true), (OF_A_PERSON - 1, true), (OF_A_PERSON, false)] {
            let list: Value = (0..count).map(harbor).collect();
            let platform = Pretend::answering([reply(200, &list.to_string())]);
            let worlds = at(&platform).worlds_of(&caller(), NOVA).expect("a list");
            assert_eq!((worlds.first.len(), worlds.is_all), (count, is_all));
            let line = format!(
                "GET /worlds?releaseStatus=public&sort=updated&order=descending\
                 &n={OF_A_PERSON}&userId={NOVA} HTTP/1.1"
            );
            assert_eq!(platform.asked()[0].line, line);
        }
        // Whatever cannot be read is missing.
        let list = json!([harbor(1), harbor(1), { "id": "bad", "name": "Bad" }]);
        let platform = Pretend::answering([reply(200, &list.to_string())]);
        let worlds = at(&platform).worlds_of(&caller(), NOVA).expect("a list");
        assert_eq!((worlds.first.len(), worlds.is_all), (1, false));
    }

    #[test]
    fn a_persons_groups_are_not_the_users() {
        let club = |number: usize| {
            let id = format!("grp_00000000-0000-4000-8000-{number:012}");
            json!({ "id": "gmem_1", "groupId": id, "name": "Harbor", "ownerId": NOVA })
        };
        let list: Value = (0..=OF_A_PERSON).map(club).collect();
        let platform = Pretend::answering([reply(200, &list.to_string())]);
        let mut by = caller();
        by.session.account.id = NOVA.into();
        let groups = at(&platform).groups_of(&by, SAM).expect("a list");
        assert_eq!((groups.first.len(), groups.is_all), (OF_A_PERSON, false));
        assert!(groups.first.iter().all(|group| !group.owned));
        let line = format!("GET /users/{SAM}/groups HTTP/1.1");
        assert_eq!(platform.asked()[0].line, line);
    }
}
