//! Reads the live messages.

use std::time::SystemTime;

use serde_json::Value;
use vrx_core::{Access, Friend, InboxItem, Place, Platform, Presence, Request};

use super::{
    account::is_user_id,
    fields::{NAME, line, time},
    location::{fits_a_link, place},
    person::person,
    presence::parse_status,
    wire::{event, notification, state},
};
use crate::adapter::News;

/// What a live message says. `None` for what VRX does not need or cannot read.
pub fn news(text: &str) -> Option<News> {
    let mut message: Value = serde_json::from_str(text).ok()?;
    // Asking for a field that can be changed panics when there cannot be one.
    let content = message.get_mut("content").map(Value::take);
    let content = unpacked(content.unwrap_or_default());
    match message["type"].as_str()? {
        event::FRIEND_ONLINE => about(&content, Presence::InGame).map(News::CameOnline),
        event::FRIEND_LOCATION => about(&content, Presence::InGame).map(News::Friend),
        event::FRIEND_ACTIVE => about(&content, Presence::Active).map(News::Friend),
        // It does not say whether they are online, so do not read that from it.
        event::FRIEND_UPDATE => about(&content, Presence::Offline).map(News::Changed),
        event::FRIEND_ADD => {
            let presence = match content["user"]["state"].as_str() {
                Some(state::ONLINE) => Presence::InGame,
                Some(state::OFFLINE) => Presence::Offline,
                _ => Presence::Active,
            };
            about(&content, presence).map(News::Added)
        }
        event::FRIEND_OFFLINE => person_id(&content).map(News::Offline),
        event::FRIEND_DELETE => person_id(&content).map(News::Removed),
        event::NOTIFICATION => inbox_item(&content).map(News::Inbox),
        event::HIDE_NOTIFICATION | event::RESPONSE_NOTIFICATION => {
            let answered = content.get("notificationId").unwrap_or(&content);
            notification_id(answered).map(News::InboxGone)
        }
        event::CLEAR_NOTIFICATION => Some(News::InboxEmpty),
        event::USER_UPDATE => parse_status(content["user"]["status"].as_str()).map(News::Mine),
        _ => None,
    }
}

/// Most content is JSON inside of a text. Some is a bare id, which stays one.
fn unpacked(content: Value) -> Value {
    let inside = content.as_str().map(serde_json::from_str);
    match inside {
        Some(Ok(inside)) => inside,
        Some(Err(_)) | None => content,
    }
}

/// The friend a message is about.
fn about(content: &Value, presence: Presence) -> Option<Friend> {
    let mut friend = person(&content["user"], presence)?;
    // It names them twice. Two different people make no sense.
    if said_id(content).is_some_and(|id| id != friend.id) {
        return None;
    }
    // This one is newer than the one that belongs to the user.
    if presence == Presence::InGame
        && let Some(location) = content.get("location")
    {
        friend.move_to(location.as_str().and_then(place));
    }
    Some(friend)
}

/// Not every message spells it the same.
fn said_id(content: &Value) -> Option<&str> {
    let ids = ["userId", "userid"].into_iter();
    ids.map(|field| &content[field]).find_map(Value::as_str)
}

fn person_id(content: &Value) -> Option<String> {
    let id = said_id(content).filter(|id| is_user_id(id))?;
    Some(id.to_owned())
}

/// An id that can go into a request later.
pub fn is_notification_id(id: &str) -> bool {
    let simple = |byte: u8| byte.is_ascii_alphanumeric() || b"_:.-".contains(&byte);
    (1..=128).contains(&id.len()) && id.bytes().all(simple)
}

fn notification_id(value: &Value) -> Option<String> {
    let id = value.as_str().filter(|id| is_notification_id(id))?;
    Some(id.to_owned())
}

/// Something that waits for the user. Other notifications are for the game.
fn inbox_item(raw: &Value) -> Option<InboxItem> {
    let what = match raw["type"].as_str()? {
        notification::FRIEND_REQUEST => Request::Friend,
        notification::REQUEST_INVITE => Request::AsksForInvite,
        notification::INVITE => Request::Invite(invite(&unpacked(raw["details"].clone()))),
        _ => return None,
    };
    let from_id = raw["senderUserId"].as_str().filter(|id| is_user_id(id))?;
    // A clock that is ahead must not keep it on top forever.
    let now = SystemTime::now();
    let at = time(&raw["created_at"]).map_or(now, |at| at.min(now));
    Some(InboxItem {
        platform: Platform::VrChat,
        id: notification_id(&raw["id"])?,
        from: line(&raw["senderUsername"], NAME).unwrap_or_default(),
        from_id: from_id.to_owned(),
        what,
        at,
    })
}

/// Where an invite leads. `worldId` is a whole location, despite its name.
/// Without a good one, the name of the world is better than nothing.
fn invite(details: &Value) -> Option<Place> {
    let world = line(&details["worldName"], NAME);
    let place = details["worldId"].as_str().and_then(place);
    match place.filter(|place| fits_a_link(&place.world_id, &place.instance_id)) {
        Some(place) => Some(Place {
            world: world.unwrap_or_default(),
            ..place
        }),
        None => Some(Place {
            world: world?,
            world_id: String::new(),
            instance_id: String::new(),
            access: Access::Unknown.on(Platform::VrChat),
        }),
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use serde_json::json;
    use vrx_core::{AccessTier, UserStatus, Whereabouts};

    use super::*;

    const ID: &str = "usr_00000000-0000-4000-8000-000000000002";
    const OTHER: &str = "usr_00000000-0000-4000-8000-000000000003";

    /// A message as VRChat packs it: JSON inside of JSON.
    fn message(kind: &str, content: &Value) -> Option<News> {
        news(&json!({ "type": kind, "content": content.to_string() }).to_string())
    }

    fn nova() -> Value {
        json!({ "id": ID, "displayName": "Nova", "status": "join me", "location": "wrld_old:1" })
    }

    fn place_of(friend: &Friend) -> Option<(&str, &str)> {
        match friend.whereabouts() {
            Whereabouts::At(place) => Some((&place.world_id, &place.instance_id)),
            Whereabouts::Private | Whereabouts::Nowhere => None,
        }
    }

    #[test]
    fn a_friend_who_moves_is_where_the_message_says() {
        for kind in ["friend-online", "friend-location"] {
            for (location, expected) in [
                (
                    json!("wrld_new:2~region(eu)"),
                    Some(("wrld_new", "2~region(eu)")),
                ),
                (json!("traveling"), None),
                (json!("private"), None),
                (json!(null), None),
            ] {
                let content = json!({ "userId": ID, "location": location, "user": nova() });
                let friend = match message(kind, &content) {
                    Some(News::CameOnline(friend)) if kind == "friend-online" => friend,
                    Some(News::Friend(friend)) if kind == "friend-location" => friend,
                    other => panic!("no friend but {other:?}"),
                };
                assert_eq!(friend.presence, Presence::InGame);
                assert_eq!(friend.status, Some(UserStatus::JoinMe));
                assert_eq!(place_of(&friend), expected);
            }
        }
        let content = json!({ "userId": ID, "user": nova() });
        let Some(News::CameOnline(friend)) = message("friend-online", &content) else {
            panic!("no friend");
        };
        assert_eq!(place_of(&friend), Some(("wrld_old", "1")));
    }

    #[test]
    fn content_can_come_packed_or_not() {
        let content = json!({ "userId": ID, "user": nova() });
        let packed = message("friend-online", &content);
        let plain = news(&json!({ "type": "friend-online", "content": content }).to_string());
        assert!(packed.is_some());
        assert_eq!(packed, plain);
    }

    #[test]
    fn whoever_is_on_the_website_is_in_no_world() {
        let content = json!({ "userid": ID, "location": "wrld_new:2", "user": nova() });
        let Some(News::Friend(mut friend)) = message("friend-active", &content) else {
            panic!("no friend");
        };
        assert_eq!(friend.presence, Presence::Active);
        assert_eq!(friend.place_mut(), None);
    }

    #[test]
    fn a_change_says_nothing_about_where_they_are() {
        let content = json!({ "userId": ID, "user": nova() });
        let Some(News::Changed(mut friend)) = message("friend-update", &content) else {
            panic!("no change");
        };
        assert_eq!(friend.name, "Nova");
        assert_eq!(friend.place_mut(), None);
    }

    #[test]
    fn the_users_own_status_is_news_when_it_says_one() {
        let changed = |status: Value| {
            let content = json!({ "userId": ID, "user": { "id": ID, "status": status } });
            message("user-update", &content)
        };
        assert_eq!(
            changed(json!("ask me")),
            Some(News::Mine(UserStatus::AskMe))
        );
        for nothing in [json!(null), json!("offline"), json!(4)] {
            assert_eq!(changed(nothing), None);
        }
    }

    #[test]
    fn a_new_friend_is_where_their_state_says() {
        for (state, expected) in [
            (json!("online"), Presence::InGame),
            (json!("active"), Presence::Active),
            (json!("offline"), Presence::Offline),
            (json!("asleep"), Presence::Active),
            (json!(null), Presence::Active),
        ] {
            let mut user = nova();
            user["state"] = state;
            let content = json!({ "userId": ID, "user": user });
            let Some(News::Added(friend)) = message("friend-add", &content) else {
                panic!("no friend");
            };
            assert_eq!(friend.presence, expected);
            assert_eq!(place_of(&friend).is_some(), expected == Presence::InGame);
        }
    }

    #[test]
    fn whoever_leaves_is_named_by_their_id() {
        let content = json!({ "userId": ID });
        let offline = message("friend-offline", &content);
        assert_eq!(offline, Some(News::Offline(ID.into())));
        let removed = message("friend-delete", &content);
        assert_eq!(removed, Some(News::Removed(ID.into())));
    }

    #[test]
    fn a_message_that_makes_no_sense_is_dropped() {
        for text in [
            "",
            "hello",
            "null",
            "[]",
            "4",
            "{}",
            r#"{"type":4,"content":"{}"}"#,
            r#"{"type":"friend-online"}"#,
            r#"{"type":"friend-online","content":"{broken"}"#,
            r#"{"type":"friend-online","content":"[]"}"#,
            r#"{"type":"friend-offline","content":"\"usr_1\""}"#,
            r#"{"type":"friend-offline","content":"{\"userId\":\"a/b\"}"}"#,
            r#"{"type":"notification","content":"null"}"#,
            r#"{"type":"hide-notification","content":"not 1"}"#,
            r#"{"type":"hide-notification","content":"7"}"#,
            r#"{"type":"response-notification","content":"{\"id\":\"not_1\"}"}"#,
        ] {
            assert_eq!(news(text), None, "{text}");
        }
        let two_people = json!({ "userId": OTHER, "user": nova() });
        assert_eq!(message("friend-online", &two_people), None);
    }

    #[test]
    fn what_vrx_does_not_need_is_dropped() {
        let content = json!({ "userId": ID, "user": nova(), "id": "not_1" });
        for kind in [
            "user-location",
            "content-refresh",
            "see-notification",
            "notification-v2",
            "something-new",
        ] {
            assert_eq!(message(kind, &content), None, "{kind}");
        }
    }

    fn inbox(changes: &Value) -> Option<InboxItem> {
        let mut raw = json!({
            "id": "not_1", "type": "invite", "senderUserId": ID, "senderUsername": "Nova",
            "created_at": "1970-01-01T00:00:10.000Z",
        });
        for (name, value) in changes.as_object().expect("some fields") {
            raw[name] = value.clone();
        }
        let news = message("notification", &raw)?;
        let News::Inbox(item) = news else {
            panic!("{news:?}");
        };
        Some(item)
    }

    #[test]
    fn requests_reach_the_inbox() {
        for (kind, what) in [
            ("friendRequest", Request::Friend),
            ("requestInvite", Request::AsksForInvite),
            ("invite", Request::Invite(None)),
        ] {
            let expected = InboxItem {
                platform: Platform::VrChat,
                id: "not_1".into(),
                from: "Nova".into(),
                from_id: ID.into(),
                what,
                at: SystemTime::UNIX_EPOCH + Duration::from_secs(10),
            };
            assert_eq!(inbox(&json!({ "type": kind })), Some(expected));
        }
        for odd in [
            json!({ "type": "votetokick" }),
            json!({ "type": null }),
            json!({ "id": "not 1" }),
            json!({ "id": "a".repeat(129) }),
            json!({ "senderUserId": "a/b" }),
        ] {
            assert_eq!(inbox(&odd), None, "{odd}");
        }
        let nameless = inbox(&json!({ "senderUsername": null })).expect("an invite");
        assert_eq!(nameless.from, "");
    }

    #[test]
    fn what_has_no_time_or_one_to_come_is_from_now() {
        let before = SystemTime::now();
        for odd in [json!(null), json!("soon"), json!("9000-01-01T00:00:00Z")] {
            let item = inbox(&json!({ "created_at": odd })).expect("an invite");
            assert!(item.at >= before && item.at <= SystemTime::now(), "{odd}");
        }
    }

    #[test]
    fn an_invite_leads_somewhere_only_when_it_says_exactly_where() {
        let place = |details: Value| {
            let item = inbox(&json!({ "details": details })).expect("an invite");
            let Request::Invite(place) = item.what else {
                panic!("{:?}", item.what);
            };
            place
        };
        let harbor = Place {
            world_id: "wrld_abc".into(),
            world: "Harbor".into(),
            instance_id: "77~private(usr_x)".into(),
            access: AccessTier::Invite.on(Platform::VrChat),
        };
        let details = json!({ "worldId": "wrld_abc:77~private(usr_x)", "worldName": "Harbor" });
        assert_eq!(place(details.to_string().into()), Some(harbor.clone()));
        assert_eq!(place(details), Some(harbor.clone()));

        let only_name = Place {
            world_id: String::new(),
            world: "Harbor".into(),
            instance_id: String::new(),
            access: Access::Unknown.on(Platform::VrChat),
        };
        for bad in [
            json!(null),
            json!(42),
            json!("wrld_abc"),
            json!("wrld_abc:"),
            json!("private:123"),
            json!("wrld_abc:12 3"),
            json!("wrld_abc:123&x=1"),
            json!("wrld_a/b:123"),
        ] {
            let named = place(json!({ "worldId": bad, "worldName": "Harbor" }));
            assert_eq!(named, Some(only_name.clone()), "{bad}");
            assert_eq!(place(json!({ "worldId": bad, "worldName": " " })), None);
        }
        assert_eq!(place(json!("{broken")), None);
        let unnamed = place(json!({ "worldId": "wrld_abc:77~private(usr_x)" }));
        let nameless = Place {
            world: String::new(),
            ..harbor
        };
        assert_eq!(unnamed, Some(nameless));
    }

    #[test]
    fn what_was_answered_elsewhere_leaves_the_inbox() {
        let gone = Some(News::InboxGone("not_1".into()));
        // This one is not packed.
        let hidden = news(r#"{"type":"hide-notification","content":"not_1"}"#);
        assert_eq!(hidden, gone);
        let packed = message("hide-notification", &json!("not_1"));
        assert_eq!(packed, gone);
        let response = json!({ "notificationId": "not_1", "responseId": "not_2" });
        assert_eq!(message("response-notification", &response), gone);
        for text in [
            r#"{"type":"clear-notification"}"#,
            r#"{"type":"clear-notification","content":""}"#,
            r#"{"type":"clear-notification","content":null}"#,
        ] {
            assert_eq!(news(text), Some(News::InboxEmpty));
        }
    }
}
