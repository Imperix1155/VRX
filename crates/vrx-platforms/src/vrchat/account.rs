use base64::{Engine, prelude::BASE64_STANDARD};
use serde::{Deserialize, Serialize};
use ureq::http::StatusCode;
use vrx_core::Secret;
use zeroize::Zeroizing;

use super::{
    elsewhere::VRCX,
    rooms::KeptNames,
    wire::{
        API_BASE, APP_CODE, CURRENT_USER, EMAIL_CODE, NEEDS_EMAIL_CODE, PICTURE_HOSTS,
        USER_ID_PREFIX, cookie,
    },
};
use crate::{
    account::{
        Account, CodeFrom, Problem, Session, Step, Waiting, can_be_sent, fits_a_header, is_uuid,
    },
    adapter::SignIn,
    caller::Stop,
    connection::{Answer, Connection, Question, encoded},
    download::Downloads,
    elsewhere::Elsewhere,
    gate::Pace,
};

/// VRChat signs in with a name or email and a password, then often a code. Its
/// key is the `Cookie` header it wants to see from then on.
pub struct VrChat {
    pub(super) connection: Connection,
    pub(super) downloads: Downloads,
    pub(super) room_names: KeptNames,
}

/// Who is signed in, or which codes would do.
#[derive(Deserialize)]
#[serde(untagged)]
enum CurrentUser {
    #[serde(rename_all = "camelCase")]
    NeedsCode {
        requires_two_factor_auth: Vec<String>,
    },
    #[serde(rename_all = "camelCase")]
    SignedIn { id: String, display_name: String },
}

#[derive(Serialize)]
struct Code<'a> {
    code: &'a str,
}

#[derive(Deserialize)]
struct Verified {
    verified: bool,
}

impl VrChat {
    pub fn new() -> Self {
        Self::over(Connection::new(API_BASE, &[]))
    }

    pub(super) fn over(connection: Connection) -> Self {
        Self {
            connection,
            downloads: Downloads::new(PICTURE_HOSTS),
            room_names: KeptNames::default(),
        }
    }

    /// Asks whom this key belongs to.
    fn ask_who(&self, key: &Secret, pace: Option<Pace>, stop: &Stop) -> Result<Step, Problem> {
        let question = Question::get(CURRENT_USER).header("Cookie", copy(key));
        let question = match pace {
            Some(pace) => question.paced(pace),
            None => question,
        };
        let answer = self.connection.ask_about_sign_in(&question, stop)?;
        if answer.status == StatusCode::UNAUTHORIZED {
            return Err(Problem::Ended);
        }
        Self::step(&answer, key.clone())
    }

    /// What VRChat said about whoever holds this key.
    fn step(answer: &Answer, key: Secret) -> Result<Step, Problem> {
        match answer.read()? {
            CurrentUser::NeedsCode {
                requires_two_factor_auth: kinds,
            } => {
                let by_email = |kind: &String| kind.eq_ignore_ascii_case(NEEDS_EMAIL_CODE);
                let code_from = match kinds.as_slice() {
                    [] => return Err(Problem::Unexpected),
                    kinds if kinds.iter().any(by_email) => CodeFrom::Email,
                    _ => CodeFrom::App,
                };
                Ok(Step::NeedsCode(Waiting { code_from, key }))
            }
            CurrentUser::SignedIn { id, display_name } if is_user_id(&id) => {
                let account = Account {
                    id,
                    name: display_name,
                };
                Ok(Step::SignedIn(Session { account, key }))
            }
            CurrentUser::SignedIn { .. } => Err(Problem::Unexpected),
        }
    }
}

impl Default for VrChat {
    fn default() -> Self {
        Self::new()
    }
}

impl SignIn for VrChat {
    fn sign_in(&self, name: &str, password: &Secret, stop: &Stop) -> Result<Step, Problem> {
        if !can_be_sent(name) || !can_be_sent(password.reveal()) {
            return Err(Problem::WrongDetails);
        }
        let details = Zeroizing::new(format!(
            "{}:{}",
            encoded(name).as_str(),
            encoded(password.reveal()).as_str()
        ));
        let details = Zeroizing::new(BASE64_STANDARD.encode(details.as_bytes()));
        let details = Zeroizing::new(format!("Basic {}", details.as_str()));
        let question = Question::get(CURRENT_USER).header("Authorization", details);
        let question = question.paced(Pace::SignIn);
        let answer = self.connection.ask_about_sign_in(&question, stop)?;
        if answer.status == StatusCode::UNAUTHORIZED {
            return Err(Problem::WrongDetails);
        }
        let key = new_cookie(&answer, cookie::SESSION).ok_or(Problem::Unexpected)?;
        Self::step(&answer, key)
    }

    fn enter_code(&self, waiting: &Waiting, code: &str, stop: &Stop) -> Result<Secret, Problem> {
        let code = typed_code(code);
        if !can_be_sent(&code) {
            return Err(Problem::WrongCode);
        }
        let path = match waiting.code_from {
            CodeFrom::App => APP_CODE,
            CodeFrom::Email => EMAIL_CODE,
        };
        let question = Question::post(path).body(&Code { code: &code })?;
        let question = question.header("Cookie", copy(&waiting.key));
        let question = question.paced(Pace::Code);
        let answer = self.connection.ask_about_sign_in(&question, stop)?;
        if !answer.status.is_success() || !answer.read::<Verified>().is_ok_and(|it| it.verified) {
            return Err(Problem::WrongCode);
        }
        // Only the session of the old key may stay. Its second factor is over.
        let session = new_cookie(&answer, cookie::SESSION)
            .or_else(|| old_cookie(&waiting.key, cookie::SESSION))
            .ok_or(Problem::Unexpected)?;
        Ok(match new_cookie(&answer, cookie::SECOND_FACTOR) {
            Some(second) => Secret::new(format!("{}; {}", session.reveal(), second.reveal())),
            None => session,
        })
    }

    fn check(&self, saved: &Session, stop: &Stop) -> Result<Step, Problem> {
        self.ask_who(&saved.key, None, stop)
    }

    fn elsewhere(&self) -> Option<Elsewhere> {
        Some(VRCX)
    }

    fn sign_in_with(&self, found: &Session, stop: &Stop) -> Result<Step, Problem> {
        self.ask_who(&found.key, Some(Pace::SignIn), stop)
    }
}

/// A code without what people put between its parts, as in "123 456" and "123-456".
/// With Japanese input on, digits come out wide and a dash becomes a long vowel mark.
fn typed_code(code: &str) -> String {
    let narrow = |letter: char| match letter {
        '０'..='９' => char::from_u32(u32::from(letter) - u32::from('０') + u32::from('0')),
        '-' | '\u{2010}'..='\u{2015}' | '\u{2212}' | '－' | 'ー' | 'ｰ' => None,
        _ => (!letter.is_whitespace()).then_some(letter),
    };
    code.chars().filter_map(narrow).collect()
}

pub(super) fn copy(key: &Secret) -> Zeroizing<String> {
    Zeroizing::new(key.reveal().to_owned())
}

/// `name=value` of a cookie the answer sets.
fn new_cookie(answer: &Answer, name: &str) -> Option<Secret> {
    let value = answer.cookie(name).filter(|value| fits_a_header(value))?;
    Some(Secret::new(format!("{name}={value}")))
}

/// `name=value` of a cookie in a key.
pub(super) fn old_cookie(key: &Secret, name: &str) -> Option<Secret> {
    let mut cookies = key.reveal().split(';').map(str::trim);
    let cookie = cookies.find(|cookie| cookie.split('=').next() == Some(name))?;
    Some(Secret::new(cookie))
}

/// New ids are `usr_` and a UUID. Old accounts have a few letters and digits.
pub(super) fn is_user_id(id: &str) -> bool {
    match id.strip_prefix(USER_ID_PREFIX) {
        Some(rest) => is_uuid(rest) && !rest.bytes().any(|byte| byte.is_ascii_uppercase()),
        None => {
            let simple = |byte: u8| byte.is_ascii_alphanumeric() || b"_-".contains(&byte);
            (1..=64).contains(&id.len()) && id.bytes().all(simple)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{super::at, *};
    use crate::pretend::{Asked, Pretend, Reply, reply};

    const USER: &str = r#"{"id":"usr_00000000-0000-4000-8000-000000000001","displayName":"Mica","status":"active","friends":[]}"#;
    const NEEDS_APP: &str = r#"{"requiresTwoFactorAuth":["totp","otp"]}"#;
    const NEEDS_EMAIL: &str = r#"{"requiresTwoFactorAuth":["emailOtp"]}"#;

    fn with_cookie(body: &str) -> Reply {
        reply(200, body).with("Set-Cookie", "auth=authcookie_1; Path=/; HttpOnly")
    }

    fn mica(key: &str) -> Session {
        Session {
            account: Account {
                id: "usr_00000000-0000-4000-8000-000000000001".into(),
                name: "Mica".into(),
            },
            key: Secret::new(key),
        }
    }

    fn waiting(code_from: CodeFrom, key: &str) -> Waiting {
        Waiting {
            code_from,
            key: Secret::new(key),
        }
    }

    fn sign_in(replies: impl IntoIterator<Item = Reply>) -> (Result<Step, Problem>, Vec<Asked>) {
        let platform = Pretend::answering(replies);
        let step = at(&platform).sign_in("mica", &Secret::new("pass"), &Stop::default());
        (step, platform.asked())
    }

    #[test]
    fn a_password_is_enough_without_a_second_factor() {
        let (step, asked) = sign_in([with_cookie(USER)]);
        assert_eq!(step, Ok(Step::SignedIn(mica("auth=authcookie_1"))));
        assert_eq!(asked[0].line, "GET /auth/user HTTP/1.1");
        assert_eq!(asked[0].header("authorization"), Some("Basic bWljYTpwYXNz"));
        assert_eq!(asked[0].header("cookie"), None);
    }

    #[test]
    fn what_cannot_be_right_is_never_sent() {
        let platform = Pretend::answering([]);
        let vrchat = at(&platform);
        for (name, password) in [
            ("", "pass"),
            ("mica", ""),
            ("mi\nca", "pass"),
            ("mica", "a\0"),
        ] {
            let step = vrchat.sign_in(name, &Secret::new(password), &Stop::default());
            assert_eq!(step, Err(Problem::WrongDetails));
        }
        let waiting = waiting(CodeFrom::App, "auth=a");
        for code in ["", "  ", "12\u{0}456"] {
            assert_eq!(
                vrchat.enter_code(&waiting, code, &Stop::default()),
                Err(Problem::WrongCode)
            );
        }
    }

    #[test]
    fn a_failed_sign_in_says_why_and_is_not_sent_again() {
        for (status, problem) in [
            (401, Problem::WrongDetails),
            (429, Problem::TooManyRequests),
            (500, Problem::ServiceDown),
            (403, Problem::Unexpected),
            (302, Problem::Unexpected),
        ] {
            let (step, asked) = sign_in([reply(status, USER), with_cookie(USER)]);
            assert_eq!(step, Err(problem), "{status}");
            assert_eq!(asked.len(), 1);
        }
    }

    #[test]
    fn an_answer_that_makes_no_sense_signs_nobody_in() {
        let no_cookie = reply(200, USER);
        let odd_cookie = reply(200, USER).with("Set-Cookie", "auth=\u{e9}; Path=/");
        let replies = [
            no_cookie,
            odd_cookie,
            with_cookie("<html>"),
            with_cookie("[]"),
            with_cookie(r#"{"requiresTwoFactorAuth":[]}"#),
            with_cookie(r#"{"id":"usr_wrong","displayName":"Mica"}"#),
        ];
        for reply in replies {
            assert_eq!(sign_in([reply]).0, Err(Problem::Unexpected));
        }
    }

    #[test]
    fn it_says_where_the_code_comes_from() {
        for (body, code_from) in [(NEEDS_APP, CodeFrom::App), (NEEDS_EMAIL, CodeFrom::Email)] {
            let (step, _) = sign_in([with_cookie(body)]);
            let expected = waiting(code_from, "auth=authcookie_1");
            assert_eq!(step, Ok(Step::NeedsCode(expected)));
        }
    }

    #[test]
    fn a_right_code_gives_a_key_that_says_whose_it_is() {
        let verified = reply(200, r#"{"verified":true}"#)
            .with("Set-Cookie", "twoFactorAuth=second; Path=/; HttpOnly");
        let platform = Pretend::answering([verified, reply(200, USER)]);
        // Its old second factor ran out. Only the new one may be sent.
        let waiting = waiting(CodeFrom::App, "auth=a; twoFactorAuth=old");
        let vrchat = at(&platform);
        let key = vrchat
            .enter_code(&waiting, "１２３ー４５６", &Stop::default())
            .expect("a key");
        let nobody_yet = Session {
            account: Account::default(),
            key,
        };
        let step = vrchat.check(&nobody_yet, &Stop::default());
        let signed_in = Step::SignedIn(mica("auth=a; twoFactorAuth=second"));
        assert_eq!(step, Ok(signed_in));
        let asked = platform.asked();
        assert_eq!(
            asked[0].line,
            "POST /auth/twofactorauth/totp/verify HTTP/1.1"
        );
        assert_eq!(asked[0].body, serde_json::json!({ "code": "123456" }));
        assert_eq!(asked[0].header("cookie"), Some("auth=a; twoFactorAuth=old"));
        assert_eq!(
            asked[1].header("cookie"),
            Some("auth=a; twoFactorAuth=second")
        );
    }

    #[test]
    fn a_code_is_right_however_it_is_typed() {
        for typed in [
            " 123 456 ",
            "123-456",
            "１２３\u{3000}４５６",
            "１２３ー４５６",
            "123\u{2013}456",
            "123\u{2212}456",
            "１２３－４５６",
            "123ｰ456",
        ] {
            assert_eq!(typed_code(typed), "123456", "{typed}");
        }
        assert_eq!(typed_code("12a"), "12a");
        assert_eq!(typed_code(" - "), "");
    }

    #[test]
    fn a_code_from_an_email_goes_elsewhere() {
        let platform = Pretend::answering([reply(400, "{}")]);
        let waiting = waiting(CodeFrom::Email, "auth=a");
        let key = at(&platform).enter_code(&waiting, "123456", &Stop::default());
        assert_eq!(key, Err(Problem::WrongCode));
        assert!(platform.asked()[0].line.contains("/emailotp/verify"));
    }

    #[test]
    fn a_wrong_code_and_a_broken_platform_are_told_apart() {
        for (reply, problem) in [
            (reply(200, r#"{"verified":false}"#), Problem::WrongCode),
            (reply(200, "{}"), Problem::WrongCode),
            (reply(400, ""), Problem::WrongCode),
            (reply(502, ""), Problem::ServiceDown),
            (reply(429, ""), Problem::TooManyRequests),
        ] {
            let platform = Pretend::answering([reply]);
            let waiting = waiting(CodeFrom::App, "auth=a");
            let key = at(&platform).enter_code(&waiting, "123456", &Stop::default());
            assert_eq!(key, Err(problem));
        }
    }

    #[test]
    fn a_key_from_elsewhere_can_need_a_code() {
        let replies = [reply(200, USER), reply(200, NEEDS_APP), reply(401, "")];
        let platform = Pretend::answering(replies);
        let vrchat = at(&platform);
        let found = Session {
            account: Account::default(),
            key: Secret::new("auth=a; twoFactorAuth=b"),
        };
        let step = vrchat.sign_in_with(&found, &Stop::default());
        let key = "auth=a; twoFactorAuth=b";
        assert_eq!(step, Ok(Step::SignedIn(mica(key))));
        let step = vrchat.sign_in_with(&found, &Stop::default());
        assert_eq!(step, Ok(Step::NeedsCode(waiting(CodeFrom::App, key))));
        assert_eq!(
            vrchat.sign_in_with(&found, &Stop::default()),
            Err(Problem::Ended)
        );
        let asked = &platform.asked()[0];
        assert_eq!(asked.line, "GET /auth/user HTTP/1.1");
        assert_eq!(asked.header("cookie"), Some(key));
        assert_eq!(asked.header("authorization"), None);
    }

    #[test]
    fn a_saved_sign_in_ends_only_when_vrchat_says_so() {
        let saved = mica("auth=a");
        let renamed = Session {
            account: Account {
                name: "Mica2".into(),
                ..saved.account.clone()
            },
            ..saved.clone()
        };
        let still_waiting = waiting(CodeFrom::App, "auth=a");
        for (reply, expected) in [
            (
                reply(200, &USER.replace("Mica", "Mica2")),
                Ok(Step::SignedIn(renamed)),
            ),
            (reply(200, NEEDS_APP), Ok(Step::NeedsCode(still_waiting))),
            (reply(401, "{}"), Err(Problem::Ended)),
            (reply(403, "{}"), Err(Problem::Unexpected)),
            (reply(503, ""), Err(Problem::ServiceDown)),
            (reply(200, "<html>"), Err(Problem::Unexpected)),
        ] {
            let platform = Pretend::answering([reply]);
            assert_eq!(at(&platform).check(&saved, &Stop::default()), expected);
            assert_eq!(platform.asked()[0].header("cookie"), Some("auth=a"));
        }
    }

    #[test]
    fn old_accounts_have_short_ids() {
        for id in [
            "usr_00000000-0000-4000-8000-000000000001",
            "8JoV9XEdpo",
            "a",
        ] {
            assert!(is_user_id(id), "{id}");
        }
        let long = "a".repeat(65);
        let shouted = "usr_ABCDEF00-0000-4000-8000-000000000001";
        for id in ["", "usr_", "usr_short", "a b", "a/b", &long, shouted] {
            assert!(!is_user_id(id), "{id}");
        }
    }
}
