use std::collections::HashSet;

use serde_json::Value;
use vrx_core::{Group, World};

use super::{
    ChilloutVr,
    ask::read,
    belongings::groups,
    fields::{each, guid, list},
    wire::{USERS, request_type},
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

/// The changes go out over the live connection, like answers to friend requests.
impl People for ChilloutVr {
    fn befriend(&self, by: &Caller, person_id: &str) -> Result<(), Problem> {
        self.say_about(by, person_id, request_type::ADD_FRIEND, Pace::Answer)
    }

    fn unfriend(&self, by: &Caller, person_id: &str) -> Result<(), Problem> {
        self.say_about(by, person_id, request_type::UNFRIEND, Pace::Part)
    }

    fn block(&self, by: &Caller, person_id: &str, block: bool) -> Result<(), Problem> {
        let what = if block {
            request_type::BLOCK
        } else {
            request_type::UNBLOCK
        };
        self.say_about(by, person_id, what, Pace::Part)
    }

    /// Everybody's profile says it.
    fn blocked(&self, _by: &Caller) -> Result<Few<String>, Problem> {
        Err(Problem::Refused)
    }

    fn worlds_of(&self, by: &Caller, person_id: &str) -> Result<Few<World>, Problem> {
        let question = Question::get(path(person_id, "worlds")?).paced(Pace::Look);
        let raw = read(&self.connection, by, question)?;
        let (mut worlds, all_good) = each(list(&raw)?, world)?;
        let mut seen = HashSet::new();
        worlds.retain(|world| seen.insert(world.id.clone()));
        let is_all = all_good && worlds.len() <= OF_A_PERSON;
        worlds.truncate(OF_A_PERSON);
        Ok(Few {
            first: worlds,
            is_all,
        })
    }

    fn groups_of(&self, by: &Caller, person_id: &str) -> Result<Few<Group>, Problem> {
        let question = Question::get(path(person_id, "groups")?);
        let raw: Value = read(&self.connection, by, question)?;
        let mut groups = groups(&raw, OF_A_PERSON)?;
        // They are somebody else's.
        for group in &mut groups.first {
            group.owned = false;
        }
        Ok(groups)
    }
}

fn path(person_id: &str, what: &str) -> Result<String, Problem> {
    let id = guid(person_id).ok_or(Problem::Refused)?;
    Ok(format!("{USERS}/{}/{what}", encoded(&id).as_str()))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::{
        chilloutvr::samples::{CAFE, HARBOR, ROBIN, answer, mica},
        pretend::Pretend,
    };

    #[test]
    fn somebodys_worlds_and_groups_are_the_first_few() {
        let one = |number: usize| {
            let id = format!("ABCDEF00-0000-4000-8000-{number:012}");
            json!({ "id": id, "name": "Harbor", "image": "https://files.abidata.io/a.png" })
        };
        for (count, is_all) in [(0, true), (OF_A_PERSON, true), (OF_A_PERSON + 1, false)] {
            let list: Value = (0..count).map(one).collect();
            let groups = json!({ "owned": list, "member": [] });
            let platform = Pretend::answering([answer(&list), answer(&groups)]);
            let adapter = ChilloutVr::for_test(&platform.address);
            let few = count.min(OF_A_PERSON);
            let worlds = adapter.worlds_of(&mica(), ROBIN).expect("a list");
            assert_eq!((worlds.first.len(), worlds.is_all), (few, is_all));
            assert!(worlds.first.iter().all(|world| world.picture.is_some()));
            let groups = adapter.groups_of(&mica(), ROBIN).expect("a list");
            assert_eq!((groups.first.len(), groups.is_all), (few, is_all));
            assert!(groups.first.iter().all(|group| !group.owned));
            let asked = platform.asked();
            for (asked, what) in asked.iter().zip(["worlds", "groups"]) {
                assert_eq!(asked.line, format!("GET /users/{ROBIN}/{what} HTTP/1.1"));
            }
        }
    }

    #[test]
    fn what_cannot_be_read_is_missing_and_said() {
        let list = json!([
            { "id": HARBOR, "name": "Harbor" }, { "id": HARBOR, "name": "Twice" },
            { "id": CAFE, "name": " " },
        ]);
        let platform = Pretend::answering([answer(&list), answer(&json!({}))]);
        let adapter = ChilloutVr::for_test(&platform.address);
        let worlds = adapter.worlds_of(&mica(), ROBIN).expect("a list");
        assert_eq!((worlds.first.len(), worlds.is_all), (1, false));
        let worlds = adapter.worlds_of(&mica(), ROBIN);
        assert_eq!(worlds, Err(Problem::Unexpected));
    }

    #[test]
    fn nobody_is_asked_about_without_a_real_id() {
        let adapter = ChilloutVr::for_test("http://127.0.0.1:1");
        let refused = Err(Problem::Refused);
        for id in ["", "robin", "../users"] {
            assert_eq!(adapter.befriend(&mica(), id), refused);
            assert_eq!(adapter.unfriend(&mica(), id), refused);
            assert_eq!(adapter.block(&mica(), id, true), refused);
            assert_eq!(adapter.worlds_of(&mica(), id), Err(Problem::Refused));
            assert_eq!(adapter.groups_of(&mica(), id), Err(Problem::Refused));
        }
        assert_eq!(adapter.blocked(&mica()), Err(Problem::Refused));
        // It needs the live connection.
        assert_eq!(adapter.befriend(&mica(), ROBIN), Err(Problem::Offline));
    }
}
