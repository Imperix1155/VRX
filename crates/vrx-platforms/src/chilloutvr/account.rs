use serde::{Deserialize, Serialize};
use ureq::http::StatusCode;
use vrx_core::Secret;

use super::{
    elsewhere::GAME,
    live::Line,
    wire::{API_BASE, EXPLORE_BASE, HEADERS, PICTURE_HOSTS, SIGN_IN, SOCKET_URL, auth_type},
};
use crate::{
    account::{Account, Problem, Session, Step, Waiting, can_be_sent, fits_a_header, is_uuid},
    adapter,
    caller::Stop,
    connection::{Connection, Question},
    download::Downloads,
    elsewhere::Elsewhere,
    gate::Pace,
};

/// ChilloutVR signs in with an email and a password, and never asks for a code.
/// Its key is the access key it hands out, which takes the password's place.
pub struct ChilloutVr {
    pub(super) connection: Connection,
    /// The same platform, where it keeps its lists of worlds.
    pub(super) explore: Connection,
    pub(super) pictures: Downloads,
    pub(super) line: Line,
}

#[derive(Serialize)]
#[serde(rename_all = "PascalCase")]
struct SignIn<'a> {
    auth_type: u8,
    username: &'a str,
    password: &'a str,
}

#[derive(Deserialize)]
struct Envelope {
    data: SignedIn,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignedIn {
    username: String,
    access_key: Secret,
    user_id: String,
}

fn with_key(session: &Session) -> SignIn<'_> {
    SignIn {
        auth_type: auth_type::KEY,
        username: &session.account.name,
        password: session.key.reveal(),
    }
}

impl ChilloutVr {
    pub fn new() -> Self {
        Self::with(Connection::new(API_BASE, HEADERS), EXPLORE_BASE, SOCKET_URL)
    }

    fn with(connection: Connection, explore: &str, live: &str) -> Self {
        Self {
            explore: connection.beside(explore),
            connection,
            pictures: Downloads::new(PICTURE_HOSTS),
            line: Line::new(live),
        }
    }

    /// Everything it asks goes to a pretend platform on this computer.
    #[cfg(test)]
    pub(super) fn for_test(address: &str) -> Self {
        let live = address.replacen("http", "ws", 1);
        Self::with(Connection::for_test(address, HEADERS), address, &live)
    }

    /// Every kind of sign-in is the same request. `no` is what a "no" means.
    fn ask(
        &self,
        sign_in: &SignIn<'_>,
        pace: Option<Pace>,
        no: Problem,
        stop: &Stop,
    ) -> Result<Step, Problem> {
        let question = Question::post(SIGN_IN).body(sign_in)?;
        let question = match pace {
            Some(pace) => question.paced(pace),
            None => question,
        };
        let answer = self.connection.ask_about_sign_in(&question, stop)?;
        if [StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN].contains(&answer.status) {
            return Err(no);
        }
        let SignedIn {
            username,
            access_key,
            user_id,
        } = answer.read::<Envelope>()?.data;
        let usable = is_uuid(&user_id) && fits_a_header(&username);
        if !usable || !fits_a_header(access_key.reveal()) {
            return Err(Problem::Unexpected);
        }
        let account = Account {
            id: user_id.to_ascii_lowercase(),
            name: username,
        };
        Ok(Step::SignedIn(Session {
            account,
            key: access_key,
        }))
    }
}

impl Default for ChilloutVr {
    fn default() -> Self {
        Self::new()
    }
}

impl adapter::SignIn for ChilloutVr {
    fn sign_in(&self, name: &str, password: &Secret, stop: &Stop) -> Result<Step, Problem> {
        if !can_be_sent(name) || !can_be_sent(password.reveal()) {
            return Err(Problem::WrongDetails);
        }
        let sign_in = SignIn {
            auth_type: auth_type::PASSWORD,
            username: name,
            password: password.reveal(),
        };
        self.ask(&sign_in, Some(Pace::SignIn), Problem::WrongDetails, stop)
    }

    fn enter_code(&self, _: &Waiting, _code: &str, _: &Stop) -> Result<Secret, Problem> {
        Err(Problem::Unexpected)
    }

    /// The answer can hold a new key, and then the old one stops working.
    fn check(&self, saved: &Session, stop: &Stop) -> Result<Step, Problem> {
        self.ask(&with_key(saved), None, Problem::Ended, stop)
    }

    fn elsewhere(&self) -> Option<Elsewhere> {
        Some(GAME)
    }

    fn sign_in_with(&self, found: &Session, stop: &Stop) -> Result<Step, Problem> {
        self.ask(&with_key(found), Some(Pace::SignIn), Problem::Ended, stop)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::adapter::SignIn as _;
    use crate::pretend::{Pretend, reply};

    const USER: &str = r#"{"message":"","data":{"username":"Mica","accessKey":"key-2","userId":"ABCDEF00-0000-4000-8000-000000000001","currentAvatar":"x"}}"#;

    fn at(platform: &Pretend) -> ChilloutVr {
        ChilloutVr::for_test(&platform.address)
    }

    fn mica(key: &str) -> Session {
        Session {
            account: Account {
                id: "abcdef00-0000-4000-8000-000000000001".into(),
                name: "Mica".into(),
            },
            key: Secret::new(key),
        }
    }

    #[test]
    fn an_email_and_a_password_are_enough() {
        let platform = Pretend::answering([reply(200, USER)]);
        let step =
            at(&platform).sign_in("mica@example.com", &Secret::new("pass"), &Stop::default());
        assert_eq!(step, Ok(Step::SignedIn(mica("key-2"))));
        let asked = &platform.asked()[0];
        assert_eq!(asked.line, "POST /users/auth HTTP/1.1");
        assert_eq!(
            asked.body,
            json!({ "AuthType": 2, "Username": "mica@example.com", "Password": "pass" })
        );
        assert_eq!(asked.header("platform"), Some("pc_standalone"));
        assert_eq!(asked.header("compatibleversions"), Some("0,1,2"));
        assert_eq!(asked.header("maturecontentdlc"), Some("false"));
        assert_eq!(asked.header("content-type"), Some("application/json"));
    }

    #[test]
    fn a_failed_sign_in_says_why_and_is_not_sent_again() {
        for (status, problem) in [
            (401, Problem::WrongDetails),
            (403, Problem::WrongDetails),
            (429, Problem::TooManyRequests),
            (500, Problem::ServiceDown),
            (404, Problem::Unexpected),
        ] {
            let platform = Pretend::answering([reply(status, USER), reply(200, USER)]);
            let step =
                at(&platform).sign_in("mica@example.com", &Secret::new("pass"), &Stop::default());
            assert_eq!(step, Err(problem), "{status}");
            assert_eq!(platform.asked().len(), 1);
        }
    }

    #[test]
    fn what_cannot_be_right_is_never_sent() {
        let platform = Pretend::answering([]);
        for (name, password) in [("", "pass"), ("mica", " "), ("mi\rca", "pass")] {
            let step = at(&platform).sign_in(name, &Secret::new(password), &Stop::default());
            assert_eq!(step, Err(Problem::WrongDetails));
        }
    }

    #[test]
    fn an_answer_that_makes_no_sense_signs_nobody_in() {
        let bodies = [
            "".to_owned(),
            "{}".to_owned(),
            USER.replace("Mica", ""),
            USER.replace("key-2", "ミカ"),
            USER.replace("ABCDEF00", "ABC"),
        ];
        for body in bodies {
            let platform = Pretend::answering([reply(200, &body)]);
            let step =
                at(&platform).sign_in("mica@example.com", &Secret::new("pass"), &Stop::default());
            assert_eq!(step, Err(Problem::Unexpected), "{body}");
        }
    }

    #[test]
    fn a_saved_sign_in_can_get_a_new_key() {
        let platform = Pretend::answering([reply(200, USER)]);
        let step = at(&platform).check(&mica("key-1"), &Stop::default());
        assert_eq!(step, Ok(Step::SignedIn(mica("key-2"))));
        assert_eq!(
            platform.asked()[0].body,
            json!({ "AuthType": 1, "Username": "Mica", "Password": "key-1" })
        );
    }

    #[test]
    fn a_key_from_elsewhere_signs_in_like_a_password() {
        let platform = Pretend::answering([reply(200, USER), reply(401, "")]);
        let chilloutvr = at(&platform);
        let found = Session {
            account: Account {
                id: String::new(),
                name: "Mica".into(),
            },
            key: Secret::new("key-1"),
        };
        let step = chilloutvr.sign_in_with(&found, &Stop::default());
        assert_eq!(step, Ok(Step::SignedIn(mica("key-2"))));
        assert_eq!(
            platform.asked()[0].body,
            json!({ "AuthType": 1, "Username": "Mica", "Password": "key-1" })
        );
        assert_eq!(
            chilloutvr.sign_in_with(&found, &Stop::default()),
            Err(Problem::Ended)
        );
    }

    #[test]
    fn a_saved_sign_in_ends_only_when_chilloutvr_says_so() {
        for (status, problem) in [
            (401, Problem::Ended),
            (403, Problem::Ended),
            (429, Problem::TooManyRequests),
            (502, Problem::ServiceDown),
        ] {
            let platform = Pretend::answering([reply(status, "")]);
            assert_eq!(
                at(&platform).check(&mica("key-1"), &Stop::default()),
                Err(problem)
            );
        }
    }
}
