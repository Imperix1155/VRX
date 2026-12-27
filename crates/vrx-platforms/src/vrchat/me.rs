use serde_json::{Map, Value};
use vrx_core::{MyChanges, MyProfile, MyStatus, UserStatus};

use super::{
    VrChat,
    fields::own_text,
    own_path,
    presence::parse_status,
    wire::{PROFILE, USERS, status},
};
use crate::{
    account::Problem,
    adapter::{Me, Saved},
    caller::Caller,
    connection::Question,
    gate::Pace,
};

impl Me for VrChat {
    /// From the same place as VRCX. The user's own record no longer has all of it.
    fn me(&self, by: &Caller) -> Result<MyProfile, Problem> {
        let raw: Value = self.read(by, format!("{}?asSelf=true", own_path(by, PROFILE)?))?;
        let is_mine = raw["id"] == by.session.account.id.as_str();
        // Taking a missing one for empty could make the user save that.
        let has_about = raw.get("bio").is_some();
        if !is_mine || !has_about {
            return Err(Problem::Unexpected);
        }
        let is = parse_status(raw["status"].as_str());
        Ok(MyProfile {
            about: own_text(&raw["bio"])?,
            pronouns: own_text(&raw["pronouns"])?,
            status: Some(MyStatus {
                is: is.filter(|is| UserStatus::CHOICES.contains(is)),
                says: own_text(&raw["statusDescription"])?,
            }),
        })
    }

    /// The text about oneself is in another place than the rest.
    fn change_me(&self, by: &Caller, changes: &MyChanges) -> Saved {
        let status = match changes.status.map(status_name).transpose() {
            Ok(status) => status,
            Err(problem) => return Saved::not(problem),
        };
        let about = MyChanges {
            about: changes.about.clone(),
            ..MyChanges::default()
        };
        let user = changes.clone().without(&about);
        Saved::part_by_part([user, about], |part, before| {
            let (place, body) = match &part.about {
                Some(about) => (PROFILE, body([("bio", Some(about))])),
                None => {
                    let user = body([
                        ("pronouns", part.pronouns.as_deref()),
                        ("status", status),
                        ("statusDescription", part.says.as_deref()),
                    ]);
                    (USERS, user)
                }
            };
            let question = Question::put(own_path(by, place)?).body(&body)?;
            self.change(by, question.paced(Pace::of_profile(before)))
        })
    }
}

fn status_name(status: UserStatus) -> Result<&'static str, Problem> {
    Ok(match status {
        UserStatus::JoinMe => status::JOIN_ME,
        UserStatus::Online => status::ACTIVE,
        UserStatus::AskMe => status::ASK_ME,
        UserStatus::Busy => status::BUSY,
        UserStatus::Other => return Err(Problem::Refused),
    })
}

/// Only what there is something to say about.
fn body<const N: usize>(fields: [(&str, Option<&str>); N]) -> Map<String, Value> {
    let fields = fields.into_iter();
    let said = fields.filter_map(|(name, text)| Some((name.to_owned(), text?.into())));
    said.collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{super::at, *};
    use crate::pretend::{Pretend, caller, reply};

    fn read(raw: &Value) -> Result<MyProfile, Problem> {
        let platform = Pretend::answering([reply(200, &raw.to_string())]);
        let me = at(&platform).me(&caller());
        let line = "GET /profile/me?asSelf=true HTTP/1.1";
        assert_eq!(platform.asked()[0].line, line);
        me
    }

    #[test]
    fn my_profile_is_what_i_wrote() {
        let raw = json!({
            "id": "me", "bio": " Hi!\nI build boats.", "pronouns": null, "status": "join me",
            "statusDescription": "Sailing",
        });
        let expected = MyProfile {
            about: "Hi!\nI build boats.".into(),
            pronouns: String::new(),
            status: Some(MyStatus {
                is: Some(UserStatus::JoinMe),
                says: "Sailing".into(),
            }),
        };
        assert_eq!(read(&raw), Ok(expected));
    }

    #[test]
    fn a_profile_that_leaves_something_out_is_none_to_change() {
        for raw in [
            json!({ "id": "you", "bio": "Hi!" }),
            json!({ "bio": "Hi!" }),
            json!({ "id": "me" }),
            json!({ "id": "me", "bio": 7 }),
            json!({ "id": "me", "bio": "", "pronouns": [] }),
            json!({ "id": "me", "bio": "", "statusDescription": {} }),
        ] {
            assert_eq!(read(&raw), Err(Problem::Unexpected), "{raw}");
        }
        // A status that VRX does not know is not one it can put back.
        for status in ["offline", "sleeping", ""] {
            let raw = json!({ "id": "me", "bio": null, "status": status });
            let me = read(&raw).expect("a profile");
            assert_eq!(me.status, Some(MyStatus::default()));
        }
    }

    #[test]
    fn only_what_changed_is_sent_and_only_once() {
        let about = MyChanges {
            about: Some("Hi!\n".into()),
            ..MyChanges::default()
        };
        let status = MyChanges {
            status: Some(UserStatus::Busy),
            says: Some(String::new()),
            ..MyChanges::default()
        };
        let everything = MyChanges {
            about: about.about.clone(),
            pronouns: Some("they/them".into()),
            ..status.clone()
        };
        let (users, profile) = ("PUT /users/me HTTP/1.1", "PUT /profile/me HTTP/1.1");
        for (changes, expected) in [
            (MyChanges::default(), vec![]),
            (about, vec![(profile, json!({ "bio": "Hi!\n" }))]),
            (
                status,
                vec![(users, json!({ "status": "busy", "statusDescription": "" }))],
            ),
            (
                everything,
                vec![
                    (
                        users,
                        json!({
                            "pronouns": "they/them", "status": "busy", "statusDescription": "",
                        }),
                    ),
                    (profile, json!({ "bio": "Hi!\n" })),
                ],
            ),
        ] {
            let platform = Pretend::answering([reply(200, "{}"), reply(200, "{}")]);
            let done = Saved {
                done: changes.clone(),
                ..Saved::default()
            };
            assert_eq!(at(&platform).change_me(&caller(), &changes), done);
            let asked = platform.asked();
            let asked = asked.iter().map(|it| (it.line.as_str(), it.body.clone()));
            assert_eq!(asked.collect::<Vec<_>>(), expected);
        }
    }

    #[test]
    fn a_change_that_fails_ends_the_others() {
        let changes = MyChanges {
            about: Some("Hi!".into()),
            pronouns: Some("they/them".into()),
            ..MyChanges::default()
        };
        let platform = Pretend::answering([reply(400, "{}"), reply(200, "{}")]);
        let changed = at(&platform).change_me(&caller(), &changes);
        assert_eq!(changed, Saved::not(Problem::Refused));
        assert_eq!(platform.asked().len(), 1);

        // It says which half happened, and which one may have.
        let about = MyChanges {
            about: changes.about.clone(),
            ..MyChanges::default()
        };
        for (status, problem, unsure) in [
            (400, Problem::Refused, MyChanges::default()),
            (503, Problem::Unsure, about.clone()),
        ] {
            let platform = Pretend::answering([reply(200, "{}"), reply(status, "{}")]);
            let changed = at(&platform).change_me(&caller(), &changes);
            let expected = Saved {
                done: changes.clone().without(&about),
                unsure,
                problem: Some(problem),
            };
            assert_eq!(changed, expected);
        }

        let platform = Pretend::answering([]);
        let unknown = MyChanges {
            status: Some(UserStatus::Other),
            ..changes
        };
        let vrchat = at(&platform);
        let changed = vrchat.change_me(&caller(), &unknown);
        assert_eq!(changed, Saved::not(Problem::Refused));
        let mut by = caller();
        by.session.account.id = "../auth".into();
        assert_eq!(vrchat.me(&by), Err(Problem::Refused));
        assert!(platform.asked().is_empty());
    }
}
