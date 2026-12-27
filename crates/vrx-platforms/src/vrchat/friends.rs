use std::{
    collections::{HashMap, HashSet},
    convert::Infallible,
};

use serde::Deserialize;
use serde_json::Value;
use vrx_core::{Friend, InboxItem, Mark, Presence, Profile, Request, Secret, UserStatus};
use zeroize::Zeroizing;

use super::{
    VrChat,
    account::{is_user_id, old_cookie},
    fields::{LONG, NAME, SMALL, line, lines, picture},
    news::{is_notification_id, news},
    notes::note,
    person::person,
    presence::parse_status,
    wire::{
        CURRENT_USER, FRIENDS, LIVE_TOKEN, NOTIFICATIONS, PIPELINE_URL, USERS, answer, bucket,
        cookie,
    },
};
use crate::{
    account::Problem,
    adapter::{Friends, News, Roster},
    caller::Caller,
    connection::{Question, encoded},
    gate::Pace,
    limits::MAX_FRIENDS,
    socket::Closed,
};

/// How many friends VRChat sends at once.
const PAGE: usize = 100;
/// After this many pages in a row went wrong, the next one would too.
const BAD_PAGES: u32 = 3;
/// How many badges a profile shows, and how many VRX looks at.
const MOST_BADGES: usize = 8;
const BADGES_READ: usize = 64;

impl Friends for VrChat {
    fn friends(&self, by: &Caller) -> Result<Roster, Problem> {
        let me = self.ask(by, Question::get(CURRENT_USER))?.read()?;
        let mut everyone = Everyone::new(&me)?;
        for offline in [false, true] {
            let mut bad_pages = 0;
            for start in (0..MAX_FRIENDS).step_by(PAGE) {
                if everyone.friends.len() >= MAX_FRIENDS || bad_pages == BAD_PAGES {
                    break;
                }
                let path = format!("{FRIENDS}?offset={start}&n={PAGE}&offline={offline}");
                let page = self.ask(by, Question::get(path));
                match page.and_then(|page| page.read::<Vec<Value>>()) {
                    Ok(page) => {
                        let before = everyone.friends.len();
                        everyone.add(&page);
                        // One that brings nobody new is as good as none.
                        let is_bad = everyone.friends.len() == before;
                        bad_pages = if is_bad { bad_pages + 1 } else { 0 };
                        if page.len() < PAGE {
                            break;
                        }
                    }
                    Err(problem @ (Problem::Ended | Problem::Stopped)) => return Err(problem),
                    Err(Problem::TooManyRequests) => {
                        everyone.trouble = Some(Problem::TooManyRequests);
                        return everyone.roster();
                    }
                    Err(problem) => {
                        everyone.trouble = Some(problem);
                        bad_pages += 1;
                    }
                }
            }
        }
        everyone.roster()
    }

    fn listen(&self, by: &Caller, hear: &mut dyn FnMut(News)) -> Problem {
        let Err(problem) = self.listen_at(PIPELINE_URL, by, hear);
        problem
    }

    fn repeats_inbox(&self) -> bool {
        false
    }

    fn profile(&self, by: &Caller, person_id: &str) -> Result<Profile, Problem> {
        if !is_user_id(person_id) {
            return Err(Problem::Refused);
        }
        let path = format!("{USERS}/{}", encoded(person_id).as_str());
        let raw: Value = self.read(by, path)?;
        if raw["id"] != person_id {
            return Err(Problem::Unexpected);
        }
        Ok(Profile {
            about: lines(&raw["bio"], LONG),
            pronouns: line(&raw["pronouns"], NAME),
            rank: None,
            badges: badges(&raw["badges"]),
            is_blocked: None,
            note: note(&raw),
        })
    }

    fn answer(&self, by: &Caller, request: &InboxItem, accept: bool) -> Result<(), Problem> {
        if request.what != Request::Friend || !is_notification_id(&request.id) {
            return Err(Problem::Refused);
        }
        let how = if accept { answer::ACCEPT } else { answer::HIDE };
        let id = encoded(&request.id);
        let path = format!("{NOTIFICATIONS}/{}/{how}", id.as_str());
        self.change(by, Question::put(path).paced(Pace::Answer))
    }
}

/// The friends read so far.
struct Everyone<'a> {
    /// The ids of those who are around. Nobody else is.
    in_game: HashSet<&'a str>,
    active: HashSet<&'a str>,
    offline: HashSet<&'a str>,
    friends: Vec<Friend>,
    /// Where each of them is in `friends`.
    places: HashMap<String, usize>,
    /// Why somebody may be missing.
    trouble: Option<Problem>,
    /// The status the user has themselves.
    mine: Option<UserStatus>,
}

impl<'a> Everyone<'a> {
    /// `me` is the signed-in user, who knows where their friends are. Without all
    /// three lists, nobody can tell who is offline and who is only missing.
    fn new(me: &'a Value) -> Result<Self, Problem> {
        let ids = |bucket: &str| -> Option<HashSet<&'a str>> {
            let ids = me[bucket].as_array()?.iter();
            ids.map(Value::as_str).collect()
        };
        let buckets = (
            ids(bucket::ONLINE),
            ids(bucket::ACTIVE),
            ids(bucket::OFFLINE),
        );
        let (Some(in_game), Some(active), Some(offline)) = buckets else {
            // The second factor ran out: VRChat answers, but only with this.
            let wants_code = me["requiresTwoFactorAuth"].is_array();
            return Err(if wants_code {
                Problem::Ended
            } else {
                Problem::Unexpected
            });
        };
        Ok(Self {
            in_game,
            active,
            offline,
            friends: Vec::new(),
            places: HashMap::new(),
            trouble: None,
            mine: parse_status(me["status"].as_str()),
        })
    }

    fn presence(&self, raw: &Value) -> Presence {
        let id = raw["id"].as_str().unwrap_or_default();
        if self.in_game.contains(id) {
            Presence::InGame
        } else if self.active.contains(id) {
            Presence::Active
        } else {
            Presence::Offline
        }
    }

    fn add(&mut self, page: &[Value]) {
        for raw in page {
            let Some(friend) = person(raw, self.presence(raw)) else {
                self.trouble = Some(Problem::Unexpected);
                continue;
            };
            if let Some(place) = self.places.get(&friend.id) {
                // The pages moved while VRX read them, so it may have missed
                // someone else. What it read last is newer.
                self.friends[*place] = friend;
                self.trouble = Some(Problem::Unexpected);
            } else if self.friends.len() < MAX_FRIENDS {
                self.places.insert(friend.id.clone(), self.friends.len());
                self.friends.push(friend);
            }
        }
    }

    /// The friends who are in no page. Whoever comes online while VRX reads leaves the
    /// pages that are still to come, and somebody else moves up between two of them. That
    /// does not make the list a bad one: VRChat also names accounts that are gone, and
    /// those never come.
    fn only_named(&self) -> Vec<String> {
        let named = [&self.in_game, &self.active, &self.offline];
        let named = named.into_iter().flatten();
        let mut missing: Vec<String> = named
            .filter(|id| is_user_id(id) && !self.places.contains_key(**id))
            .map(|id| (*id).to_owned())
            .collect();
        missing.sort_unstable();
        missing.dedup();
        missing.truncate(MAX_FRIENDS);
        missing
    }

    fn roster(self) -> Result<Roster, Problem> {
        let only_named = self.only_named();
        // Pages with nobody in them are wrong when VRChat itself names several.
        let is_wrong = self.friends.is_empty() && only_named.len() > 1;
        match self.trouble.or(is_wrong.then_some(Problem::Unexpected)) {
            Some(problem) if self.friends.is_empty() => Err(problem),
            trouble => Ok(Roster {
                complete: trouble.is_none() && self.friends.len() < MAX_FRIENDS,
                only_named,
                friends: self.friends,
                has_presence: true,
                mine: self.mine,
            }),
        }
    }
}

/// The badges somebody shows, those they put first before others.
fn badges(raw: &Value) -> Vec<Mark> {
    let raw = raw.as_array().into_iter().flatten().take(BADGES_READ);
    let mut shown: Vec<&Value> = raw.filter(|badge| badge["hidden"] != true).collect();
    shown.sort_by_key(|badge| badge["showcased"] != true);
    let badge = |badge: &Value| {
        Some(Mark {
            name: line(&badge["badgeName"], NAME)?,
            picture: picture(&badge["badgeImageUrl"], SMALL),
        })
    };
    shown
        .into_iter()
        .filter_map(badge)
        .take(MOST_BADGES)
        .collect()
}

#[derive(Deserialize)]
struct Token {
    token: Secret,
}

impl VrChat {
    /// What opens the live connection. If VRChat does not give out a token, the
    /// key itself does as well.
    fn live_token(&self, by: &Caller) -> Result<Zeroizing<String>, Problem> {
        let question = Question::get(LIVE_TOKEN).optional();
        let answer = self.ask(by, question);
        match answer.and_then(|answer| answer.read::<Token>()) {
            Ok(Token { token }) if !token.is_empty() => Ok(encoded(token.reveal())),
            Err(problem @ (Problem::Ended | Problem::Stopped)) => Err(problem),
            Ok(_) | Err(_) => {
                let key = old_cookie(&by.session.key, cookie::SESSION);
                let key = key.as_ref().and_then(|key| key.reveal().split_once('='));
                key.map(|(_, key)| encoded(key)).ok_or(Problem::Ended)
            }
        }
    }

    /// Listens until something ends it, and says what.
    fn listen_at(
        &self,
        address: &str,
        by: &Caller,
        hear: &mut dyn FnMut(News),
    ) -> Result<Infallible, Problem> {
        let token = self.live_token(by)?;
        let address = Zeroizing::new(format!("{address}?authToken={}", token.as_str()));
        let mut socket = self.connection.open_socket(by, &address, &[])?;
        hear(News::Connected);
        while !by.stop.is_stopped() {
            let text = socket.hear().map_err(|Closed| Problem::Offline)?;
            if let Some(news) = text.and_then(|text| news(&text)) {
                hear(news);
            }
        }
        Err(Problem::Stopped)
    }
}

#[cfg(test)]
mod tests {
    use std::{net::TcpListener, sync::mpsc, thread, time::SystemTime};

    use serde_json::json;
    use tungstenite::{Message, handshake::server};
    use vrx_core::Platform;

    use super::{super::at, *};
    use crate::pretend::{Asked, Pretend, Reply, caller, reply};

    fn id(number: usize) -> String {
        format!("usr_00000000-0000-4000-8000-{number:012}")
    }

    fn someone(number: usize) -> Value {
        json!({ "id": id(number), "displayName": format!("Friend {number}") })
    }

    fn answer(body: &Value) -> Reply {
        reply(200, &body.to_string())
    }

    fn page(numbers: impl IntoIterator<Item = usize>) -> Reply {
        answer(&numbers.into_iter().map(someone).collect())
    }

    fn me() -> Reply {
        answer(&json!({
            "id": "me", "onlineFriends": [id(1)], "activeFriends": [id(2)], "offlineFriends": [],
            "status": "busy",
        }))
    }

    fn read(replies: impl IntoIterator<Item = Reply>) -> (Result<Roster, Problem>, Vec<Asked>) {
        let platform = Pretend::answering(replies);
        let roster = at(&platform).friends(&caller());
        (roster, platform.asked())
    }

    #[test]
    fn everyone_is_read_and_is_where_the_user_says() {
        let mut online = someone(1);
        online["location"] = "wrld_a:1".into();
        // The website is not a world.
        let mut active = someone(2);
        active["location"] = "wrld_a:1".into();
        let (roster, asked) = read([me(), answer(&json!([online, active])), page([3])]);
        let mut roster = roster.expect("a list");
        assert!(roster.complete && roster.has_presence);
        assert_eq!(roster.mine, Some(UserStatus::Busy));
        let found: Vec<_> = roster
            .friends
            .iter_mut()
            .map(|friend| (friend.presence, friend.place_mut().is_some()))
            .collect();
        assert_eq!(
            found,
            [
                (Presence::InGame, true),
                (Presence::Active, false),
                (Presence::Offline, false),
            ]
        );
        let lines: Vec<&str> = asked.iter().map(|asked| asked.line.as_str()).collect();
        assert_eq!(
            lines,
            [
                "GET /auth/user HTTP/1.1",
                "GET /auth/user/friends?offset=0&n=100&offline=false HTTP/1.1",
                "GET /auth/user/friends?offset=0&n=100&offline=true HTTP/1.1",
            ]
        );
        assert!(
            asked
                .iter()
                .all(|asked| asked.header("cookie") == Some("key"))
        );
    }

    #[test]
    fn a_full_page_is_followed_by_another_one() {
        let (roster, asked) = read([me(), page(0..100), page(100..101), page([])]);
        let roster = roster.expect("a list");
        assert_eq!((roster.friends.len(), roster.complete), (101, true));
        assert!(asked[2].line.contains("offset=100&n=100&offline=false"));
    }

    /// The user of whom VRChat says that these are friends, and offline.
    fn me_with(offline: impl IntoIterator<Item = usize>) -> Reply {
        let offline: Vec<String> = offline.into_iter().map(id).collect();
        answer(&json!({
            "id": "me", "onlineFriends": [], "activeFriends": [], "offlineFriends": offline,
        }))
    }

    #[test]
    fn nobody_is_a_complete_list_too() {
        let (roster, _) = read([me_with([]), page([]), page([])]);
        let roster = roster.expect("a list");
        assert!(roster.friends.is_empty() && roster.complete);
        // The one friend there is can be an account that is gone. Several are not.
        let (roster, _) = read([me_with([1]), page([]), page([])]);
        assert_eq!(roster.expect("a list").only_named, [id(1)]);
        let (roster, _) = read([me(), page([]), page([])]);
        assert_eq!(roster, Err(Problem::Unexpected));
    }

    /// The fifth comes online after the first page, so everyone behind them moves up.
    #[test]
    fn whoever_slips_between_two_pages_is_named_all_the_same() {
        let offline = [page(0..100), page(101..201), page(201..250)];
        let all = [me_with(0..250), page([])].into_iter().chain(offline);
        let (roster, _) = read(all);
        let roster = roster.expect("a list");
        assert_eq!((roster.friends.len(), roster.complete), (249, true));
        assert_eq!(roster.only_named, [id(100)]);
        let (roster, _) = read([me(), page([1]), page([])]);
        let roster = roster.expect("a list");
        assert!(roster.complete);
        assert_eq!(roster.only_named, [id(2)]);
    }

    #[test]
    fn without_all_three_lists_nobody_is_called_offline() {
        for (body, problem) in [
            (
                json!({ "onlineFriends": [], "activeFriends": [] }),
                Problem::Unexpected,
            ),
            (
                json!({ "onlineFriends": [], "activeFriends": [], "offlineFriends": null }),
                Problem::Unexpected,
            ),
            (
                json!({ "onlineFriends": [4], "activeFriends": [], "offlineFriends": [] }),
                Problem::Unexpected,
            ),
            (json!([]), Problem::Unexpected),
            (json!({ "requiresTwoFactorAuth": ["totp"] }), Problem::Ended),
        ] {
            let (roster, asked) = read([answer(&body), page([1])]);
            assert_eq!(roster, Err(problem), "{body}");
            assert_eq!(asked.len(), 1);
        }
    }

    #[test]
    fn one_bad_friend_does_not_take_the_others_along() {
        let list = json!([someone(1), 4, { "id": id(2) }, someone(3)]);
        let (roster, _) = read([me(), answer(&list), page([])]);
        let roster = roster.expect("a list");
        assert_eq!((roster.friends.len(), roster.complete), (2, false));
        let (roster, _) = read([me(), answer(&json!([4])), page([])]);
        assert_eq!(roster, Err(Problem::Unexpected));
    }

    #[test]
    fn someone_who_is_there_twice_counts_once_and_as_read_last() {
        let mut later = someone(1);
        later["displayName"] = "Later".into();
        let (roster, _) = read([me(), page([1, 3]), answer(&json!([later]))]);
        let roster = roster.expect("a list");
        assert_eq!((roster.friends.len(), roster.complete), (2, false));
        assert_eq!(roster.friends[0].name, "Later");
    }

    #[test]
    fn a_page_that_fails_is_left_out() {
        let (roster, asked) = read([me(), reply(500, ""), page([1]), page([2])]);
        let roster = roster.expect("a list");
        assert_eq!((roster.friends.len(), roster.complete), (2, false));
        assert!(asked[2].line.contains("offset=100&n=100&offline=false"));
    }

    #[test]
    fn after_a_few_bad_pages_the_rest_is_not_tried() {
        // They are bad, but VRChat answers, so it is not left alone.
        let bad = || (0..3).map(|_| reply(200, "{}"));
        let (roster, asked) = read([me()].into_iter().chain(bad()).chain([page([2])]));
        assert_eq!(roster.map(|roster| roster.friends.len()), Ok(1));
        assert_eq!(asked.len(), 5);
        assert!(asked[4].line.contains("offset=0&n=100&offline=true"));
        let (roster, asked) = read([me()].into_iter().chain(bad()).chain(bad()));
        assert_eq!(roster, Err(Problem::Unexpected));
        assert_eq!(asked.len(), 7);
    }

    #[test]
    fn too_many_requests_ends_the_list_where_it_is() {
        let (roster, asked) = read([me(), page([1]), reply(429, ""), page([2])]);
        let roster = roster.expect("a list");
        assert_eq!((roster.friends.len(), roster.complete), (1, false));
        assert_eq!(asked.len(), 3);
        let (roster, asked) = read([me(), reply(429, ""), page([2])]);
        assert_eq!(roster, Err(Problem::TooManyRequests));
        assert_eq!(asked.len(), 2);
    }

    #[test]
    fn a_sign_in_that_ends_halfway_always_comes_out() {
        for replies in [
            vec![reply(401, "{}")],
            vec![me(), reply(401, "{}")],
            vec![me(), page([1]), reply(401, "{}")],
        ] {
            assert_eq!(read(replies).0, Err(Problem::Ended));
        }
    }

    #[test]
    fn there_is_an_end_to_every_list() {
        // As many as VRX reads, and one more page that it must not ask for.
        let pages = (0..=MAX_FRIENDS / PAGE).map(|number| page(number * PAGE..(number + 1) * PAGE));
        let (roster, asked) = read([me()].into_iter().chain(pages));
        let roster = roster.expect("a list");
        assert_eq!(
            (roster.friends.len(), roster.complete),
            (MAX_FRIENDS, false)
        );
        assert_eq!(asked.len(), 1 + MAX_FRIENDS / PAGE);
    }

    fn profile(raw: &Value) -> Result<Profile, Problem> {
        at(&Pretend::answering([answer(raw)])).profile(&caller(), &id(1))
    }

    const PICTURE: &str = "https://assets.vrchat.com/badges/first.png";

    #[test]
    fn a_profile_shows_what_somebody_put_first() {
        let badge = |name: &str| json!({ "badgeName": name });
        let mut raw = someone(1);
        raw["bio"] = "Hello.\n\nBye.".into();
        raw["pronouns"] = " she/her ".into();
        raw["badges"] = json!([
            badge("One"), { "badgeName": "Hidden", "hidden": true, "showcased": true },
            { "badgeName": "First", "showcased": true, "badgeImageUrl": PICTURE },
            4, badge(" "), { "badgeName": "Two", "badgeImageUrl": "no address" },
        ]);
        let mark = |name: &str, picture: Option<&str>| Mark {
            name: name.into(),
            picture: picture.map(str::to_owned),
        };
        let expected = Profile {
            about: Some("Hello.\n\nBye.".into()),
            pronouns: Some("she/her".into()),
            rank: None,
            badges: vec![
                mark("First", Some(PICTURE)),
                mark("One", None),
                mark("Two", None),
            ],
            is_blocked: None,
            note: None,
        };
        assert_eq!(profile(&raw), Ok(expected));
        raw["badges"] = (0..20).map(|number| badge(&number.to_string())).collect();
        assert_eq!(profile(&raw).map(|it| it.badges.len()), Ok(MOST_BADGES));
        assert_eq!(profile(&someone(1)), Ok(Profile::default()));
    }

    #[test]
    fn a_profile_of_someone_else_is_not_theirs() {
        assert_eq!(profile(&someone(2)), Err(Problem::Unexpected));
        assert_eq!(profile(&json!([])), Err(Problem::Unexpected));
        let platform = Pretend::answering([reply(404, "{}")]);
        let vrchat = at(&platform);
        assert_eq!(vrchat.profile(&caller(), "a/../b"), Err(Problem::Refused));
        assert!(platform.asked().is_empty());
        assert_eq!(vrchat.profile(&caller(), &id(1)), Err(Problem::Refused));
        let line = format!("GET /users/{} HTTP/1.1", id(1));
        assert_eq!(platform.asked()[0].line, line);
    }

    fn request(id: &str, what: Request) -> InboxItem {
        InboxItem {
            platform: Platform::VrChat,
            id: id.into(),
            from: "Nova".into(),
            from_id: self::id(1),
            what,
            at: SystemTime::now(),
        }
    }

    #[test]
    fn a_friend_request_is_answered_once() {
        for (accept, how) in [(true, "accept"), (false, "hide")] {
            let platform = Pretend::answering([reply(200, "{}")]);
            let request = request("not_1", Request::Friend);
            assert_eq!(at(&platform).answer(&caller(), &request, accept), Ok(()));
            let line = format!("PUT /auth/user/notifications/not_1/{how} HTTP/1.1");
            assert_eq!(platform.asked()[0].line, line);
        }
        for (status, problem) in [
            (404, Problem::Refused),
            (401, Problem::Ended),
            (500, Problem::Unsure),
        ] {
            let platform = Pretend::answering([reply(status, "{}"), reply(200, "{}")]);
            let request = request("not_1", Request::Friend);
            assert_eq!(
                at(&platform).answer(&caller(), &request, true),
                Err(problem)
            );
            assert_eq!(platform.asked().len(), 1);
        }
    }

    #[test]
    fn what_is_no_friend_request_is_not_answered() {
        let platform = Pretend::answering([]);
        for request in [
            request("not_1", Request::AsksForInvite),
            request("not_1", Request::Invite(None)),
            request("not/1", Request::Friend),
            request("", Request::Friend),
        ] {
            let answer = at(&platform).answer(&caller(), &request, true);
            assert_eq!(answer, Err(Problem::Refused));
        }
        assert!(platform.asked().is_empty());
    }

    /// The live side of the platform: it says `messages` to whoever connects, then
    /// hangs up if it should. It passes on what it was asked for.
    fn live(messages: &[String], hangs_up: bool) -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let address = format!("ws://{}/", listener.local_addr().expect("an address"));
        let (asked, was_asked) = mpsc::channel();
        let messages = messages.to_vec();
        thread::spawn(move || {
            let (stream, _) = listener.accept().expect("a connection");
            let note = |request: &server::Request, response: server::Response| {
                asked.send(request.uri().to_string()).ok();
                Ok(response)
            };
            let mut socket = tungstenite::accept_hdr(stream, note).expect("a handshake");
            for message in messages {
                socket.send(Message::text(message)).expect("it is open");
            }
            if hangs_up {
                socket.close(None).ok();
            }
            while socket.read().is_ok() {}
        });
        (address, was_asked)
    }

    fn offline(number: usize) -> String {
        let content = json!({ "userId": id(number) }).to_string();
        json!({ "type": "friend-offline", "content": content }).to_string()
    }

    fn signed_in() -> Caller {
        let mut by = caller();
        by.session.key = Secret::new("auth=raw=1; twoFactorAuth=second");
        by
    }

    fn listen(vrchat: &VrChat, address: &str, by: &Caller) -> (Problem, Vec<News>) {
        let mut heard = Vec::new();
        let Err(problem) = vrchat.listen_at(address, by, &mut |news| heard.push(news));
        (problem, heard)
    }

    #[test]
    fn live_messages_are_passed_on_until_the_connection_closes() {
        let platform = Pretend::answering([reply(200, r#"{"ok":true,"token":"a&b"}"#)]);
        let messages = [offline(1), "nonsense".into(), offline(2)];
        let (address, was_asked) = live(&messages, true);
        let (problem, heard) = listen(&at(&platform), &address, &signed_in());
        assert_eq!(problem, Problem::Offline);
        let expected = [News::Connected, News::Offline(id(1)), News::Offline(id(2))];
        assert_eq!(heard, expected);
        assert_eq!(was_asked.recv().as_deref(), Ok("/?authToken=a%26b"));
        assert_eq!(platform.asked()[0].line, "GET /auth HTTP/1.1");
    }

    #[test]
    fn listening_ends_when_nobody_wants_it_anymore() {
        let platform = Pretend::answering([reply(200, r#"{"token":"a"}"#)]);
        let (address, _asked) = live(&[], false);
        let by = signed_in();
        let mut hear = |news| {
            assert_eq!(news, News::Connected);
            by.stop.now();
        };
        let ended = at(&platform).listen_at(&address, &by, &mut hear);
        assert_eq!(ended, Err(Problem::Stopped));
    }

    #[test]
    fn without_a_token_the_key_opens_the_connection() {
        for reply in [
            reply(500, ""),
            reply(403, "{}"),
            reply(200, "{}"),
            reply(200, r#"{"token":""}"#),
        ] {
            let platform = Pretend::answering([reply]);
            let (address, was_asked) = live(&[], true);
            let (problem, heard) = listen(&at(&platform), &address, &signed_in());
            assert_eq!((problem, heard), (Problem::Offline, vec![News::Connected]));
            assert_eq!(was_asked.recv().as_deref(), Ok("/?authToken=raw%3D1"));
        }
    }

    #[test]
    fn a_sign_in_that_ended_opens_nothing() {
        let platform = Pretend::answering([reply(401, "{}")]);
        let (address, was_asked) = live(&[], true);
        let (problem, heard) = listen(&at(&platform), &address, &signed_in());
        assert_eq!((problem, heard), (Problem::Ended, Vec::new()));
        assert!(was_asked.try_recv().is_err());
    }
}
