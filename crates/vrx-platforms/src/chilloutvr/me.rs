use vrx_core::{MyChanges, MyProfile};

use super::{
    ChilloutVr,
    ask::change,
    fields::own_text,
    wire::{MYSELF, my_field},
};
use crate::{
    account::Problem,
    adapter::{Me, Saved},
    caller::Caller,
    connection::Question,
    gate::Pace,
};

/// Nobody has a status here.
impl Me for ChilloutVr {
    fn me(&self, by: &Caller) -> Result<MyProfile, Problem> {
        let user = self.user(by, &by.session.account.id)?;
        Ok(MyProfile {
            about: own_text(&user["profileBio"])?,
            pronouns: own_text(&user["profilePronouns"])?,
            status: None,
        })
    }

    fn change_me(&self, by: &Caller, changes: &MyChanges) -> Saved {
        if changes.status.is_some() || changes.says.is_some() {
            return Saved::not(Problem::Refused);
        }
        let about = MyChanges {
            about: changes.about.clone(),
            ..MyChanges::default()
        };
        let pronouns = changes.clone().without(&about);
        Saved::part_by_part([about, pronouns], |part, before| {
            let about = part.about.as_ref().map(|text| (my_field::ABOUT, text));
            let pronouns = part.pronouns.as_ref();
            let pronouns = pronouns.map(|text| (my_field::PRONOUNS, text));
            let (field, text) = about.or(pronouns).ok_or(Problem::Unexpected)?;
            let question = Question::post(MYSELF).form(field, text);
            let question = question.paced(Pace::of_profile(before));
            change(&self.connection, by, question)
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vrx_core::UserStatus;

    use super::*;
    use crate::{
        chilloutvr::samples::{ME, ROBIN, answer, mica},
        pretend::{Pretend, reply},
    };

    #[test]
    fn my_profile_is_what_i_wrote() {
        for (raw, expected) in [
            (
                json!({ "id": ME, "profileBio": " Hi! ", "profilePronouns": null }),
                Ok(MyProfile {
                    about: "Hi!".into(),
                    ..MyProfile::default()
                }),
            ),
            (
                json!({ "id": ME, "profileBio": 7 }),
                Err(Problem::Unexpected),
            ),
            (json!({ "id": ROBIN }), Err(Problem::Unexpected)),
        ] {
            let platform = Pretend::answering([answer(&raw)]);
            let adapter = ChilloutVr::for_test(&platform.address);
            assert_eq!(adapter.me(&mica()), expected);
            assert_eq!(
                platform.asked()[0].line,
                format!("GET /users/{ME} HTTP/1.1")
            );
        }
    }

    #[test]
    fn each_field_is_a_form_of_its_own() {
        let both = MyChanges {
            about: Some("Hi!".into()),
            pronouns: Some(String::new()),
            ..MyChanges::default()
        };
        let done = Saved {
            done: both.clone(),
            ..Saved::default()
        };
        for (first, expected, sent) in [
            (200, done, vec!["ProfileBio", "ProfilePronouns"]),
            (400, Saved::not(Problem::Refused), vec!["ProfileBio"]),
        ] {
            let platform = Pretend::answering([reply(first, ""), reply(200, "")]);
            let adapter = ChilloutVr::for_test(&platform.address);
            assert_eq!(adapter.change_me(&mica(), &both), expected);
            let asked = platform.asked();
            assert_eq!(asked.len(), sent.len());
            for (asked, field) in asked.iter().zip(sent) {
                assert_eq!(asked.line, "POST /users/self HTTP/1.1");
                assert!(asked.text.contains(&format!("name=\"{field}\"")));
                assert_eq!(asked.header("accesskey"), Some("key"));
            }
        }
    }

    #[test]
    fn there_is_no_status_to_change() {
        let changes = MyChanges {
            about: Some("Hi!".into()),
            status: Some(UserStatus::Busy),
            ..MyChanges::default()
        };
        let platform = Pretend::answering([]);
        let adapter = ChilloutVr::for_test(&platform.address);
        let changed = adapter.change_me(&mica(), &changes);
        assert_eq!(changed, Saved::not(Problem::Refused));
        let nothing = adapter.change_me(&mica(), &MyChanges::default());
        assert_eq!(nothing, Saved::default());
        assert!(platform.asked().is_empty());
    }
}
